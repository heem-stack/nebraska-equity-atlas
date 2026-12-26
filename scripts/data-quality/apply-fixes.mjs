#!/usr/bin/env node
/**
 * Applies scripts/data-quality/fixes.json to public/data -- reversibly and idempotently.
 *
 *   node scripts/data-quality/apply-fixes.mjs            apply (or re-apply after editing fixes.json)
 *   node scripts/data-quality/apply-fixes.mjs --dry      print per-rule row counts, write nothing
 *   node scripts/data-quality/apply-fixes.mjs --revert   restore every touched file to its saved original
 *
 * Why in-place data edits (preference (d) in the task): every consumer reads these static files directly
 * (/results wiring, /analyze loaders, downloads, SEO pages), so a wiring-level exclude in one component
 * would leave the bad rows live everywhere else.
 *
 * Safety:
 *  - the FIRST time a file is touched its exact bytes are copied to the originals dir (default:
 *    <session notes>/dq-originals, override with DQ_BACKUP_DIR) and sha256 + counts go to fixes.lock.json.
 *    Tracked files are also recoverable from git:  git show HEAD:public/data/<file>
 *  - rules are always applied to the ORIGINAL rows, never to an already-fixed file, so re-running is a no-op
 *  - if the file on disk is neither the original nor our last output (someone else changed it), the file is
 *    skipped with a warning (use --force to rebase onto the new content)
 *
 * Rule shape (fixes.json):
 *   { id, file, action: 'remove'|'scale'|'drop_conflicting_keys', match?: {...}, factor?, where?, reason, evidence, class }
 *   match: indicator_id, measure, race (canonical slug), geoLevel, year, valueEq, valueGt, valueLt, labelContains,
 *          rowIndexFile (remove only: fix-keys/<file>.json { file, count, indices } = 0-based positions in the ORIGINAL file; written by fold-legacy.mjs)
 *   where (remove): 'race_unmapped' | 'race_missing' | 'year_bad' | 'geo_orphan'
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, __dirname, normRow, rowsOf } from './lib.mjs';
import { YEAR_MIN, YEAR_MAX, STATS, zeroPctHighMoe } from './standard.mjs';
import { rangeViolation, perOf } from './sanity.mjs';
import { extractWiring } from '../audits/extract-wiring.mjs';

// importable: fold-legacy.mjs reuses applyRules() so the fold sees exactly the rows that survive the other rules
const IS_MAIN = !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const REVERT = argv.includes('--revert');
const FORCE = argv.includes('--force');
const FIXES = path.join(__dirname, 'fixes.json');
const LOCK = path.join(__dirname, 'fixes.lock.json');
const BACKUP_DIR = process.env.DQ_BACKUP_DIR ?? 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/dq-originals';

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const ENGINE_SHA = sha(fs.readFileSync(new URL(import.meta.url)));
const REGISTRY_SHA = (() => { try { return sha(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'))); } catch { return 'none'; } })();
const rawRules = JSON.parse(fs.readFileSync(FIXES, 'utf8')).rules;
const REGISTRY = (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators; } catch { return {}; } })();
// file:'*' means the LEGACY wired files only (urls hard-wired in components/results-client.tsx). Files registered through lib/data-registry.ts
// (data-pull sessions' new, sharded, already-validated files) are owned by their producers and are NEVER rewritten here.
const LEGACY_URLS = new Set([...fs.readFileSync(path.join(DATA_DIR, '..', '..', 'components', 'results-client.tsx'), 'utf8').matchAll(/url:\s*'(\/data\/[^']+\.json)'/g)].map((m) => m[1]));
const REGISTRY_URLS = new Set([...fs.readFileSync(path.join(DATA_DIR, '..', '..', 'lib', 'data-registry.ts'), 'utf8').matchAll(/url:\s*'(\/data\/[^']+\.json)'/g)].map((m) => m[1]));
const WIRED_FILES = extractWiring().filter((w) => LEGACY_URLS.has(w.url) && !REGISTRY_URLS.has(w.url)).map((w) => w.url.replace(/^\/data\//, '')).filter((f) => fs.existsSync(path.join(DATA_DIR, f)));
// file:'*' expands to every wired row file (new unwired files from other sessions are never touched)
// includeRegistered:true (F97 only, coordinator decision 2026-12-21) also expands '*' over the producer-owned REGISTERED row files; the change is content-only
// (flag fields), reversible through the saved originals, and wiring rebuilds shards afterwards. Other '*' rules still touch legacy files only.
const REGISTERED_FILES = extractWiring().filter((w) => REGISTRY_URLS.has(w.url)).map((w) => w.url.replace(/^\/data\//, '')).filter((f) => /^geo_indicators_/.test(f) && fs.existsSync(path.join(DATA_DIR, f)));
const rules = rawRules.flatMap((r) => (r.file === '*' ? (r.includeRegistered ? [...WIRED_FILES, ...REGISTERED_FILES] : WIRED_FILES).map((f) => ({ ...r, file: f, id: r.id })) : [r]));
const lock = fs.existsSync(LOCK) ? JSON.parse(fs.readFileSync(LOCK, 'utf8')) : { files: {} };
const byFile = new Map();
for (const r of rules) { if (!byFile.has(r.file)) byFile.set(r.file, []); byFile.get(r.file).push(r); }

const SUPP = new Set(['*', 'n/a', 'na', 's', 'd', '-', '--', 'x', 'null', '(x)', '**', 'nan']);
const PERIOD = /^(FY)?\d{4}[-–]\d{2,4}$/;
const yearOk = (n) => (/^\d{4}$/.test(String(n.yearRaw ?? '').trim()) && n.year >= YEAR_MIN && n.year <= YEAR_MAX) || PERIOD.test(String(n.yearRaw ?? ''));

const CELL_KEYS = new Map(); // keysFile -> { indicator_id: Set('level:geo|year|race') }
const CORRECTIONS = new Map();
function correctionsFor(file, ind) {
  const ck = `${file}|${ind ?? ''}`;
  if (!CORRECTIONS.has(ck)) { const j = JSON.parse(fs.readFileSync(path.join(__dirname, file), 'utf8')); const m = new Map(); for (const [i, lv, id, rc, yr, ms, set] of j.rows) if (ind == null || i === ind) m.set([i, lv, id, rc, yr, ms].join('|'), set); CORRECTIONS.set(ck, m); }
  return CORRECTIONS.get(ck);
}
function cellKeySet(file, ind) {
  if (!CELL_KEYS.has(file)) { const j = JSON.parse(fs.readFileSync(path.join(__dirname, file), 'utf8')); CELL_KEYS.set(file, Object.fromEntries(Object.entries(j).filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k, new Set(v)]))); }
  return CELL_KEYS.get(file)[ind] ?? new Set();
}
function matches(raw, n, m = {}, where) {
  // cellKeys: remove/flag only the listed cells ("level:geo|year|race", same key as label-dup-groups.mjs / supersession-pair.mjs: place rows by place_fips when present)
  if (m.cellKeys != null) { const k = `${n.geo.level}:${n.geo.level === 'place' && raw.place_fips ? raw.place_fips : n.geo.id}|${n.year}|${n.race.race}`; if (!cellKeySet(m.cellKeys.file, n.ind).has(k)) return false; }
  if (m.indicator_id != null && n.ind !== m.indicator_id) return false;
  if (m.indicatorIn != null && !m.indicatorIn.includes(n.ind)) return false;
  if (m.indicatorNotIn != null && m.indicatorNotIn.includes(n.ind)) return false;
  if (m.indicator_prefix != null && !n.ind.startsWith(m.indicator_prefix)) return false;
  if (m.measure != null && n.measure !== m.measure) return false;
  if (m.race != null && n.race.race !== m.race) return false;
  if (m.geoLevel != null && n.geo.level !== m.geoLevel) return false;
  if (m.year != null && String(n.yearRaw) !== String(m.year)) return false;
  if (m.valueEq != null && n.value !== m.valueEq) return false;
  if (m.valueGt != null && !(n.value != null && n.value > m.valueGt)) return false;
  if (m.valueLt != null && !(n.value != null && n.value < m.valueLt)) return false;
  if (m.labelContains != null && !String(raw.indicator ?? raw.label ?? '').includes(m.labelContains)) return false;
  if (m.rawRace != null && String(n.race.raw).toLowerCase() !== String(m.rawRace).toLowerCase()) return false;
  if (m.rawRaceRe != null && !new RegExp(m.rawRaceRe, 'i').test(String(n.race.raw))) return false;
  if (m.geoRawType != null && String(raw.geo_type ?? raw.geography_level) !== String(m.geoRawType)) return false;
  if (m.field != null && String(raw[m.field] ?? '') !== String(m.fieldEq ?? '')) return false;
  if (m.fieldIn != null && !m.fieldIn.values.map(String).includes(String(raw[m.fieldIn.field] ?? ''))) return false;
  if (m.fieldStartsWith != null && !String(raw[m.fieldStartsWith.field] ?? '').startsWith(m.fieldStartsWith.prefix)) return false;
  if (m.fieldLength != null && String(raw[m.fieldLength.field] ?? '').length !== m.fieldLength.length) return false;
  if (m.isProxy && raw.is_proxy !== true) return false;
  if (m.nullValue && n.value !== null) return false;
  if (m.fieldIn != null && !m.fieldIn.values.map(String).includes(String(raw[m.fieldIn.field] ?? ''))) return false;
  if (m.nonNumeric) { const t = typeof raw.value === 'string' ? raw.value.trim().toLowerCase() : ''; if (!(t !== '' && Number.isNaN(Number(t)) && !SUPP.has(t))) return false; }
  if (where === 'race_unmapped' && !(n.race.raw && !n.race.race)) return false;
  if (where === 'race_missing' && n.race.raw) return false;
  if (where === 'year_bad' && yearOk(n)) return false;
  if (where === 'geo_orphan' && n.geo.resolves !== false) return false;
  return true;
}

const slugVal = (v) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').split('_').slice(0, 6).join('_') || 'x';

export { byFile as RULES_BY_FILE, LOCK as LOCK_PATH, BACKUP_DIR };
const ROW_INDEX_SETS = new Map();
/** fix-keys/<file>.json { file, count, indices } -> Set of original row positions (cached) */
export function rowIndexSet(rel) {
  if (!ROW_INDEX_SETS.has(rel)) { const j = JSON.parse(fs.readFileSync(path.join(__dirname, rel), 'utf8')); ROW_INDEX_SETS.set(rel, { set: new Set(j.indices), count: j.count ?? j.indices.length }); }
  return ROW_INDEX_SETS.get(rel);
}

/** every key a rule's `match` may carry: the keys matches() reads, rowIndexFile (read by the remove pass) and manifestSha (a staleness stamp of fold manifests, never matched).
 *  An unsupported key USED TO BE IGNORED, so a rule such as {indicator_id, raceth: '04'} silently matched EVERY row of the indicator (F-RC-1..6 first run, 2026-12-25: three whole series removed). It is a hard error now. */
const MATCH_KEYS = new Set([...matches.toString().matchAll(/\bm\.(\w+)/g)].map((x) => x[1]).concat(['rowIndexFile', 'manifestSha']));
export function assertMatchKeys(fileRules) {
  for (const r of fileRules) {
    if (!r.match || typeof r.match !== 'object') continue;
    const bad = Object.keys(r.match).filter((k) => !MATCH_KEYS.has(k));
    if (bad.length) throw new Error(`${r.id}: unsupported match key(s) ${bad.join(', ')} (supported: ${[...MATCH_KEYS].sort().join(', ')}); an ignored key would make the rule match every row`);
  }
}
/** a rule that declares expected_rows (exact) or max_rows (ceiling) must match exactly / at most that many rows; anything else is an over- or under-match and stops the run */
export function assertRowGuards(fileRules, counts) {
  for (const r of fileRules) {
    if (r.expected_rows != null && counts[r.id] !== r.expected_rows) throw new Error(`${r.id}: matched ${counts[r.id]} rows but declares expected_rows ${r.expected_rows}`);
    if (r.max_rows != null && counts[r.id] > r.max_rows) throw new Error(`${r.id}: matched ${counts[r.id]} rows, more than its declared max_rows ${r.max_rows}`);
  }
}

export function applyRules(rowsIn, fileRules) {
  assertMatchKeys(fileRules);
  const counts = Object.fromEntries(fileRules.map((r) => [r.id, 0]));
  const rows = rowsIn.slice();
  // append_rows: rows the source publishes but the file never carried (a keyed replacement cannot add them). Added before every other pass, so all later rules see them like any row.
  for (const r of fileRules.filter((x) => x.action === 'append_rows')) {
    const add = JSON.parse(fs.readFileSync(path.join(__dirname, r.rowsFile), 'utf8')).rows.filter((x) => x.file === r.file).map((x) => x.row);
    for (const row of add) { rows.push(row); counts[r.id]++; }
  }
  const MUTATING = new Set(['apply_corrections', 'set_template', 'set', 'prefix_field', 'split_indicator_by_label', 'map_value', 'split_by_field', 'split_collapsing_dims', 'fix_geo_level', 'map_field']);
  // pass 1: row-mutating actions (ids/geo codes/fields), matched against the ORIGINAL rows
  const norm0 = rows.map(normRow);
  // rows the total-stratum rule will drop are ignored by the dimension analysis below
  const totalRules = fileRules.filter((x) => x.action === 'keep_total_strata');
  const strataDropped = (i) => totalRules.some((r) => Object.entries(r.totals).some(([f, t]) => rows[i][f] !== undefined && rows[i][f] !== null && String(rows[i][f]) !== t));
  for (const r of fileRules.filter((x) => MUTATING.has(x.action))) {
    if (r.action === 'split_collapsing_dims') {
      // rows that differ ONLY in extra dimension fields (grade, education level, survey question, number-vs-percent ...) share one display key.
      // Find, per indicator, the fields that actually vary inside such collisions, then fold their values into `measure` -- lossless, unique keys.
      const nz = rows.map(normRow); // analyse the rows as already mutated by earlier rules (e.g. agecat01 split)
      const groups = new Map();
      for (let i = 0; i < rows.length; i++) {
        if (strataDropped(i) || !nz[i].dims) continue;
        const n = nz[i]; const k = `${n.ind}|${n.measure}|${n.geo.level}:${n.geo.id}|${n.year}|${n.race.race ?? n.race.raw}`;
        if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i);
      }
      const fieldsByInd = new Map();
      for (const idx of groups.values()) {
        if (idx.length < 2) continue;
        const keys = new Set(idx.flatMap((i) => Object.keys(nz[i].dimsObj)));
        for (const f of keys) {
          if (new Set(idx.map((i) => String(nz[i].dimsObj[f]))).size > 1) { const ind = nz[idx[0]].ind; if (!fieldsByInd.has(ind)) fieldsByInd.set(ind, new Set()); fieldsByInd.get(ind).add(f); }
        }
      }
      for (let i = 0; i < rows.length; i++) {
        const fs_ = fieldsByInd.get(nz[i].ind);
        if (!fs_ || strataDropped(i)) continue;
        const suffix = [...fs_].sort().filter((f) => rows[i][f] !== undefined && rows[i][f] !== null).map((f) => `${f}_${slugVal(rows[i][f])}`).join('__');
        if (!suffix) continue;
        rows[i] = { ...rows[i], measure: rows[i].measure ? `${rows[i].measure}__${suffix}` : suffix };
        counts[r.id]++;
      }
      continue;
    }
    if (r.action === 'apply_corrections') {
      // keyed replacement of fields from a generated corrections file (fix-keys/*.json: rows [indicator_id, level, geoId, race, year, measure, {fields}]); reversible like every rule
      // (the saved original is restored first). Matched on the ORIGINAL row key, so a correction never depends on another rule's output.
      const map = correctionsFor(r.correctionsFile, r.indicator_id);
      for (let i = 0; i < rows.length; i++) { const n = norm0[i]; const c = map.get([n.ind, n.geo.level, n.geo.id, n.race.race, String(n.yearRaw), n.measure].join('|')); if (c) { rows[i] = { ...rows[i], ...c }; counts[r.id]++; } }
      continue;
    }
    const slug = (t) => String(t).toLowerCase().replace(/\(.*$/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').split('_').slice(0, 6).join('_');
    for (let i = 0; i < rows.length; i++) {
      if (!matches(rows[i], norm0[i], r.match)) continue;
      if (r.action === 'set_template') rows[i] = { ...rows[i], [r.field]: r.template.replace(/\$\{(\w+)\}/g, (_, k) => String(rows[i][k] ?? '').replace(/, NE$/, '')) };
      else if (r.action === 'set') rows[i] = { ...rows[i], [r.field]: r.value };
      else if (r.action === 'prefix_field') rows[i] = { ...rows[i], [r.field]: r.prefix + String(rows[i][r.field]) };
      else if (r.action === 'map_field') {
        // relabel a text field by an exact map (e.g. raceth_label 'Asian NH' -> 'Asian alone'); values not in the map are left alone
        const cur = rows[i][r.field]; const to = r.map[String(cur)]; if (to === undefined) continue;
        rows[i] = { ...rows[i], [r.field]: to };
      }
      else if (r.action === 'fix_geo_level') {
        // legacy files: geo_type '5'/'05' (county subdivision) on a whole-county row ("<X> County", 17-digit code '05...<county FIPS>') -> geo_type '04' (county), code '04...'
        const code = String(rows[i].geo_code_long ?? ''); const nm = String(rows[i].GEO_NAME ?? rows[i].geography_name ?? '');
        if (!/^05\d{15}$/.test(code) || !/\bCounty\b/.test(nm) || !['5', '05'].includes(String(rows[i].geo_type))) continue;
        rows[i] = { ...rows[i], geo_type: '04', geo_code_long: '04' + code.slice(2) };
      }
      else if (r.action === 'split_by_field') {
        const fv = rows[i][r.field];
        if (fv === undefined || fv === null) continue;
        const suffix = `${r.field}_${slugVal(fv)}`;
        rows[i] = { ...rows[i], measure: rows[i].measure ? `${rows[i].measure}__${suffix}` : suffix };
      }
      else if (r.action === 'map_value') { const mv = r.map[String(rows[i].value).trim()]; if (mv === undefined) continue; rows[i] = { ...rows[i], value: mv }; }
      else rows[i] = { ...rows[i], indicator_id: `${norm0[i].ind}__${slug(rows[i].indicator ?? rows[i].label ?? '')}` };
      counts[r.id]++;
    }
  }
  // pass 2: removals / scaling against the mutated rows
  const norm = rows.map(normRow);
  const drop = new Array(rows.length).fill(false);
  const scaled = new Array(rows.length).fill(null);
  const flagged = new Array(rows.length).fill(null);
  const nulled = new Array(rows.length).fill(false);
  let normalizeTypes = false;
  const key = (n) => `${n.ind}|${n.measure}|${n.geo.level}:${n.geo.id}|${n.year}|${n.race.race ?? n.race.raw}|${n.dims}`;
  const NH = /((^|[^a-z])nh($|[^a-z])|non-?\s?hispanic|not hispanic)/i;
  const groupByKey = (r) => {
    const seen = new Map();
    for (let i = 0; i < rows.length; i++) { if (drop[i] || !matches(rows[i], norm[i], r.match)) continue; const k = key(norm[i]); if (!seen.has(k)) seen.set(k, []); seen.get(k).push(i); }
    return seen;
  };
  for (const r of fileRules) {
    if (MUTATING.has(r.action)) continue;
    if (r.action === 'remove') {
      const ix = r.match?.rowIndexFile ? rowIndexSet(r.match.rowIndexFile) : null;
      for (let i = 0; i < rows.length; i++) if (!drop[i] && (!ix || ix.set.has(i)) && matches(rows[i], norm[i], r.match, r.where)) { drop[i] = true; counts[r.id]++; }
      // a fold manifest names positions in the original file: if the file or the other rules changed, a position may now be a different row
      if (ix && counts[r.id] !== ix.count) throw new Error(`${r.id}: row-index manifest ${r.match.rowIndexFile} names ${ix.count} rows but ${counts[r.id]} matched (stale manifest: re-run scripts/data-quality/fold-legacy.mjs)`);
    } else if (r.action === 'scale') {
      for (let i = 0; i < rows.length; i++) if (!drop[i] && scaled[i] == null && typeof rows[i].value === 'number' && matches(rows[i], norm[i], r.match)) { scaled[i] = r.factor; counts[r.id]++; }
    } else if (r.action === 'flag_small_cells') {
      // reversible: values are KEPT, rows get suppressed:true + reason, which the app already honours (mapRaw isSuppressed)
      const SMALL_LEVELS = new Set(['county', 'place', 'zcta', 'tract', 'county_subdivision', 'school', 'district']);
      // an exact 0 is only anomalous where zeros are RARE for that indicator; where >= 30% of values are 0 the zero is a real
      // observed rate (e.g. expulsion rate 0%), so only exact 100s are flagged there
      const zeroStat = new Map();
      for (let i = 0; i < rows.length; i++) { if (norm[i].value === null) continue; const k = norm[i].ind + '|' + norm[i].measure; const z = zeroStat.get(k) ?? { n: 0, z: 0 }; z.n++; if (norm[i].value === 0) z.z++; zeroStat.set(k, z); }
      const zeroCommon = (n) => { const z = zeroStat.get(n.ind + '|' + n.measure); return z && z.z / z.n >= 0.3; };
      for (let i = 0; i < rows.length; i++) {
        const n = norm[i]; const raw = rows[i];
        if (drop[i] || n.value === null || raw.suppressed === true || raw.suppressed === 1) continue;
        const meta = REGISTRY[n.ind]; const m = meta ? { ...meta, ...(meta.measures?.[n.measure] ?? {}) } : null;
        let reason = null;
        if (n.den !== undefined && n.den < STATS.MIN_DENOMINATOR && m && ['percent_0_100', 'proportion', 'rate_per_100k', 'rate'].includes(m.unit)) reason = `denominator ${n.den} < ${STATS.MIN_DENOMINATOR}`;
        else if (m && SMALL_LEVELS.has(n.geo.level) && (n.race.race !== 'all' || ['place', 'zcta', 'tract', 'school', 'district'].includes(n.geo.level))) {
          if (m.unit === 'percent_0_100' && ((n.value === 0 && !zeroCommon(n)) || n.value === 100)) reason = 'exact 0/100 rate in a small geography/group (small-cell artifact)';
          else if (m.unit === 'proportion' && ((n.value === 0 && !zeroCommon(n)) || n.value === 1) && m.kind === 'share') reason = 'exact 0/1 share in a small geography/group (small-cell artifact)';
        }
        if (reason) { flagged[i] = reason; counts[r.id]++; }
      }
    } else if (r.action === 'flag_zero_pct_high_moe') {
      // F97 (data-standard section 6): a percent estimate of exactly 0 with MOE > STATS.ZERO_PCT_MAX_MOE_PTS points is statistically
      // uninformative (CV undefined at 0; ACS zero-count MOE ~9-15 people over a universe < 100). Value is KEPT, row gets suppressed:true + reason high_moe.
      for (let i = 0; i < rows.length; i++) {
        const n = norm[i]; const raw = rows[i];
        if (drop[i] || n.value !== 0 || raw.suppressed === true || raw.suppressed === 1 || flagged[i]) continue;
        const meta = REGISTRY[n.ind]; const unit = meta ? (meta.measures?.[n.measure]?.unit ?? meta.unit) : undefined;
        if (zeroPctHighMoe(n.value, n.moe, unit)) { flagged[i] = 'high_moe'; counts[r.id]++; }
      }
    } else if (r.action === 'keep_total_strata') {
      // rows of a stratified IPUMS/OG Atlas slice (poverty status, firm type, industry, occupation, transport mode, sex, immigrant
      // status ...) share one display key with the total row; the app cannot show strata, so only the total stratum is served
      for (let i = 0; i < rows.length; i++) {
        if (drop[i]) continue;
        for (const [f, total] of Object.entries(r.totals)) {
          if (rows[i][f] !== undefined && rows[i][f] !== null && String(rows[i][f]) !== total) { drop[i] = true; counts[r.id]++; break; }
        }
      }
    } else if (r.action === 'flag_small_universe') {
      // evidence-based small-n suppression: county x race universe (and MOE) from the Census API (scripts/data-quality/universe/*)
      const cache = {};
      const U = (name, year) => { const k = `${name}-${year}`; if (!(k in cache)) { try { cache[k] = JSON.parse(fs.readFileSync(path.join(__dirname, 'universe', `${k}.json`), 'utf8')); } catch { cache[k] = null; } } return cache[k]; };
      for (let i = 0; i < rows.length; i++) {
        if (drop[i] || !matches(rows[i], norm[i], r.match) || norm[i].value === null) continue;
        // county rows, or city rows that are county proxies (proxy_source 'county_<fips>')
        const gid = norm[i].geo.level === 'county' ? norm[i].geo.id : (/^county_(\d{5})$/.exec(String(rows[i].proxy_source ?? ''))?.[1] ?? null);
        if (!gid) continue;
        const u = U(r.universe, norm[i].year)?.[gid]?.[norm[i].race.race];
        if (!u) continue;
        const cv = u.e > 0 ? (u.m / 1.645) / u.e : null;
        if (u.n < STATS.MIN_DENOMINATOR) { flagged[i] = `universe ${u.n} < ${STATS.MIN_DENOMINATOR} (ACS ${r.universe})`; counts[r.id]++; }
        else if (cv !== null && cv > STATS.MAX_CV && r.useCv) { flagged[i] = `ACS CV ${cv.toFixed(2)} > ${STATS.MAX_CV} (${r.universe})`; counts[r.id]++; }
      }
    } else if (r.action === 'flag_rows') {
      // reversible review flag: the value is KEPT, the row gets suppressed:true + the reason (pages and exports hide it; the raw value stays for the owner)
      for (let i = 0; i < rows.length; i++) if (!drop[i] && !(rows[i].suppressed === true) && matches(rows[i], norm[i], r.match)) { flagged[i] = r.reasonText ?? 'data_quality_review'; counts[r.id]++; }
    } else if (r.action === 'suppress_rows') {
      // value -> null + suppressed:true + reason (original value is in the saved original, never invented)
      for (let i = 0; i < rows.length; i++) if (!drop[i] && matches(rows[i], norm[i], r.match)) { flagged[i] = r.reasonText ?? 'suppressed'; nulled[i] = true; counts[r.id]++; }
    } else if (r.action === 'suppress_out_of_range') {
      // value -> null + suppressed + reason when it lies outside the REGISTRY unit's definitional range (percent 0-100, proportion 0-1, rate per N, ...).
      // The raw value is kept as raw_value_suppressed for the owner; nothing is invented. Sanity class VALUE_RANGE (sanity.mjs rangeViolation) is the detector.
      for (let i = 0; i < rows.length; i++) {
        if (drop[i] || !matches(rows[i], norm[i], r.match) || norm[i].value === null) continue;
        const ent = REGISTRY[norm[i].ind]; const mm = ent ? { ...ent, ...(ent.measures?.[norm[i].measure] ?? {}) } : null;
        const per = mm?.per ? perOf(mm.per) : null;
        const why = mm?.unit ? rangeViolation(norm[i].value, mm.unit, { signed: !!mm.signed, per }) : null;
        if (why) { flagged[i] = r.reasonText ?? 'value_out_of_range_for_unit'; nulled[i] = true; counts[r.id]++; }
      }
    } else if (r.action === 'normalize_types') {
      normalizeTypes = true; // applied in the final pass below
    } else if (r.action === 'drop_null_dupes') {
      for (const idx of groupByKey(r).values()) {
        if (idx.length < 2 || !idx.some((i) => norm[i].value !== null) || !idx.some((i) => norm[i].value === null)) continue;
        for (const i of idx) if (norm[i].value === null) { drop[i] = true; counts[r.id]++; }
      }
    } else if (r.action === 'drop_identical_rows') {
      // exact duplicates: same key (indicator, measure, geography, year, race, extra dimensions) AND byte-identical row content -> keep the first, drop the rest
      for (const idx of groupByKey(r).values()) {
        if (idx.length < 2) continue;
        // r.byKeyValue: duplicates are rows whose NORMALIZED key and value are equal even when the spelling differs (raceth 'total' vs '00', geo_type '02' vs '2'); default: byte-identical rows only
        const seenRow = new Set();
        for (const i of idx) { const sig = r.byKeyValue ? JSON.stringify(norm[i].value) : JSON.stringify(rows[i]); if (seenRow.has(sig)) { drop[i] = true; counts[r.id]++; } else seenRow.add(sig); }
      }
    } else if (r.action === 'drop_conflicting_keys') {
      for (const idx of groupByKey(r).values()) {
        if (idx.length < 2 || new Set(idx.map((i) => norm[i].value)).size < 2) continue;
        for (const i of idx) { drop[i] = true; counts[r.id]++; }
      }
    } else if (r.action === 'prefer_nh') {
      // when an inclusive-of-Hispanic and a non-Hispanic variant of the same race collide on one key, keep the non-Hispanic one
      for (const idx of groupByKey(r).values()) {
        if (idx.length < 2 || new Set(idx.map((i) => norm[i].value)).size < 2) continue;
        const nh = idx.filter((i) => NH.test([norm[i].race.raw, rows[i].race_group, rows[i].raceth].join(' ')));
        if (nh.length && nh.length < idx.length) for (const i of idx) if (!nh.includes(i)) { drop[i] = true; counts[r.id]++; }
      }
    } else if (r.action === 'append_rows') { /* applied before pass 1 */
    } else throw new Error(`unknown action ${r.action} (${r.id})`);
  }
  assertRowGuards(fileRules, counts);
  const out = [];
  const keep = [];
  for (let i = 0; i < rows.length; i++) {
    if (drop[i]) continue;
    keep.push(i);
    let row = scaled[i] != null ? { ...rows[i], value: Math.round(rows[i].value * scaled[i] * 1e6) / 1e6 } : rows[i];
    if (flagged[i]) row = { ...row, suppressed: true, suppression_reason: flagged[i] };
    if (nulled[i]) row = { ...row, value: null };
    if (normalizeTypes) {
      // JSON strings that are plain numbers become numbers (value; 4-digit year); text such as '*' and period tags stay untouched
      if (typeof row.value === 'string' && row.value.trim() !== '' && Number.isFinite(Number(row.value))) row = { ...row, value: Number(row.value) };
      if (typeof row.year === 'string' && /^\d{4}$/.test(row.year)) row = { ...row, year: Number(row.year) };
    }
    out.push(row);
  }
  return { out, counts, keep };
}

function serialize(origText, rows, wrapKey) {
  const bom = origText.charCodeAt(0) === 0xfeff;
  const body = bom ? origText.slice(1) : origText;
  const pretty = /^\s*\[\s*\n\s+\{/.test(body) || /^\s*\{\s*\n\s+"/.test(body);
  const json = JSON.stringify(wrapKey ? { ...JSON.parse(body), [wrapKey]: rows } : rows, null, pretty ? 2 : undefined);
  return json + (/\n$/.test(origText) ? '\n' : '');
}

if (IS_MAIN) {
fs.mkdirSync(BACKUP_DIR, { recursive: true });
const report = [];
let rulesHashAll = sha(Buffer.from(JSON.stringify(rules)));
for (const [file, fileRules] of byFile) {
  const full = path.join(DATA_DIR, file);
  if (!fs.existsSync(full) && fileRules.every((r) => r.fileDeletedAfter)) { report.push({ file, status: 'file-deleted' }); console.log(`file-deleted ${file} (rules kept as evidence: ${fileRules.map((r) => r.id).join(',')})`); continue; }
  const cur = fs.readFileSync(full);
  const curSha = sha(cur);
  const L = lock.files[file];
  const backup = path.join(BACKUP_DIR, file.replace(/[\\/]/g, '__'));
  const rulesHash = sha(Buffer.from(JSON.stringify(fileRules) + ENGINE_SHA + (fileRules.some((r) => r.action === 'flag_small_cells' || r.action === 'flag_zero_pct_high_moe') ? REGISTRY_SHA : '')));
  let origBuf;
  if (L) {
    if (curSha === L.originalSha) origBuf = cur;
    else if (curSha === L.fixedSha) {
      if (L.rulesHash === rulesHash && !REVERT) { report.push({ file, status: 'up-to-date' }); continue; }
      origBuf = fs.readFileSync(backup);
    } else if (FORCE) origBuf = cur;
    else { report.push({ file, status: 'SKIPPED: file changed outside apply-fixes (use --force to rebase)' }); continue; }
    if (REVERT) {
      if (!DRY) { fs.writeFileSync(full, fs.readFileSync(backup)); delete lock.files[file]; }
      report.push({ file, status: 'reverted' });
      continue;
    }
  } else {
    if (REVERT) { report.push({ file, status: 'nothing to revert' }); continue; }
    origBuf = cur;
  }
  const origText = origBuf.toString('utf8');
  const parsed = JSON.parse(origText.charCodeAt(0) === 0xfeff ? origText.slice(1) : origText);
  const rows = rowsOf(parsed);
  const wrapKey = Array.isArray(parsed) ? null : Object.keys(parsed).find((k) => Array.isArray(parsed[k]));
  const before = rows.length;
  const { out, counts } = applyRules(rows.slice(), fileRules);
  // no rule changed anything in this file: leave the producer's exact bytes alone (re-serialising would change the file hash for nothing).
  // If an earlier run had fixed it, put the original bytes back and drop the lock entry.
  const noEffect = Object.values(counts).every((v) => !v) && out.length === before && !fileRules.some((r) => r.action === 'normalize_types');
  if (noEffect) {
    if (DRY) { report.push({ file, status: 'dry-run', before, after: out.length, removed: 0, perRule: counts }); continue; }
    if (L && curSha !== L.originalSha) { fs.writeFileSync(full + '.tmp', origBuf); fs.renameSync(full + '.tmp', full); delete lock.files[file]; report.push({ file, status: 'restored-original', before, after: out.length, removed: 0, perRule: counts }); }
    else report.push({ file, status: 'unchanged', before, after: out.length, removed: 0, perRule: counts });
    continue;
  }
  report.push({ file, status: DRY ? 'dry-run' : 'applied', before, after: out.length, removed: before - out.length, perRule: counts });
  if (DRY) continue;
  if (!L || FORCE) fs.writeFileSync(backup, origBuf);
  const text = serialize(origText, out, wrapKey);
  fs.writeFileSync(full + '.tmp', text);
  fs.renameSync(full + '.tmp', full);
  lock.files[file] = {
    originalSha: L && !FORCE ? L.originalSha : sha(origBuf), fixedSha: sha(Buffer.from(text)), rulesHash, backup,
    rowsBefore: before, rowsAfter: out.length, appliedAt: new Date().toISOString(), perRule: counts,
  };
}
if (!DRY) fs.writeFileSync(LOCK, JSON.stringify(lock, null, 1) + '\n');
for (const r of report) console.log(`${r.status.padEnd(12)} ${r.file}${r.before != null ? `  ${r.before} -> ${r.after} rows (-${r.removed})  ${JSON.stringify(r.perRule)}` : ''}`);
}
