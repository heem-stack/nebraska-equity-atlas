#!/usr/bin/env node
/**
 * build-p2-corrections.mjs -- p2-integrate (R-2). Turns the p2-pulls staged precision files
 * (<notes>/fix-reports/moe-repull/p2/<family>/<series>.p2v1.json: rows [level, geo id, year, race, value, moe, numerator, denominator, moe_basis, ...])
 * into ONE keyed corrections file for the fix engine (action apply_corrections on the registered row files; never a second source file).
 *
 *   node scripts/data-pull/wiring/build-p2-corrections.mjs [--write] [--families acs,acs-legacy,abs,hmda,dec-dhc]
 *
 * Per (series, served file) pair of p2/inventory/series-file-map.json, for every served row of the series:
 *  - ENGINE-FAITHFUL KEYS: the fix engine matches apply_corrections on the ORIGINAL row (saved original + append_rows) but earlier mutating rules (map_field, apply_corrections,
 *    set ...) can change a row's race or id before the value is shown. So each file is read as the engine does (saved original, else the live file), the other mutating rules
 *    are replayed in memory, the staged cell is matched on the MUTATED row (what is served) and the correction is keyed on the ORIGINAL row (what the engine matches).
 *  - staged cell = same level, geography id, year, race (the staged files carry no `measure`, so every measure variant of a matched cell is corrected)
 *  - the cell is folded only when the served value REPRODUCES the staged API value at the served precision (half a unit of the less precise of the two)
 *  - only fields the served row does NOT already carry are set (an existing margin is never overwritten; a disagreement is listed)
 *  - numerator and denominator are set only when the counts reproduce the served value (percent, fraction, per-1000, per-100k or the count itself); else only the margin is set
 *  - a cell whose value does not reproduce gets nothing and is listed (never a guessed margin)
 * Writes scripts/data-quality/fix-keys/p2-precision-v1.json (Row = [indicator_id, level, geo id, race, year, measure, {fields}]) and, to --report-dir,
 * the rule list (id, file, cells) for fixes.json plus every list of cells that were not folded. Never edits public/data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normRow, rowsOf } from '../../data-quality/lib.mjs';
import { applyRules, RULES_BY_FILE, BACKUP_DIR } from '../../data-quality/apply-fixes.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const NOTES = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports';
const P2 = arg('p2-dir', `${NOTES}/moe-repull/p2`);
const REPORT = arg('report-dir', `${NOTES}/p2-integrate`);
const FAMILIES = (arg('families', 'acs,acs-legacy,abs,hmda,dec-dhc')).split(',');
const WRITE = process.argv.includes('--write');
const FIELDS = ['moe', 'moe_basis', 'numerator', 'denominator'];
const dec = (v) => { const s = String(v); if (/e/i.test(s)) return 6; const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const reproduces = (served, api) => typeof served === 'number' && typeof api === 'number' && Math.abs(served - api) <= 0.5 * 10 ** -Math.min(dec(served), dec(api)) + 1e-9;

// ---- staged cells: series -> Map(key -> {value, moe, numerator, denominator, moe_basis})
const staged = new Map(); const stagedFile = new Map();
for (const fam of FAMILIES) {
  const dir = path.join(P2, fam); if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter((x) => /\.p2v1b?\.json$/.test(x)).sort()) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); const id = j.series;
    const ix = Object.fromEntries(j.fields.map((n, i) => [n, i])); const m = staged.get(id) ?? new Map();
    for (const r of j.rows) {
      const g = (k) => r[ix[k]]; const cell = { value: g('value') };
      for (const k of ['moe', 'numerator', 'denominator']) if (typeof g(k) === 'number' && Number.isFinite(g(k))) cell[k] = g(k);
      if (g('moe_basis')) cell.moe_basis = g('moe_basis');
      m.set(`${g('geography_level')}:${g('geography_id')}|${g('year')}|${g('race_group')}`, cell);
    }
    staged.set(id, m); stagedFile.set(id, `${fam}/${f}`);
  }
}
// series -> served files: the per-series inventory (<series>.cells.json `files`) is authoritative; series-file-map.json only fills gaps
const where = JSON.parse(fs.readFileSync(path.join(P2, 'inventory', 'series-file-map.json'), 'utf8'));
for (const f of fs.readdirSync(path.join(P2, 'inventory')).filter((x) => x.endsWith('.cells.json'))) {
  const c = JSON.parse(fs.readFileSync(path.join(P2, 'inventory', f), 'utf8')); if (c.id && Array.isArray(c.files) && c.files.length) where[c.id] = c.files;
}
// R-2 finding: p2-pulls' inventory read ONE file per series, but five ABS series are also served from geo_indicators_econdev_abs_state_county_place_2017_2024.json (and the NAEP ones from the t1/t2 files).
// The files that actually SERVE a series are the `src` of its shard rows, so the series -> files map is completed from the served geography shards (county, place, state, core and parts).
{
  const SH = path.join(ROOT, 'public', 'data', 'geo_shards'); const want = new Set(staged.keys()); const served = new Map();
  for (const lvl of fs.readdirSync(SH, { withFileTypes: true }).filter((d) => d.isDirectory())) for (const f of fs.readdirSync(path.join(SH, lvl.name)).filter((x) => x.endsWith('.json') && !/-parts\.json$/.test(x))) {
    const j = JSON.parse(fs.readFileSync(path.join(SH, lvl.name, f), 'utf8')); if (!Array.isArray(j.rows)) continue;
    for (const row of j.rows) { const ind = j.ind[row[0]]; if (!want.has(ind[0])) continue; const src = String(j.src[ind[4]]).replace(/^\/data\//, ''); (served.get(ind[0]) ?? served.set(ind[0], new Set()).get(ind[0])).add(src); }
  }
  let extra = 0; for (const [id, set] of served) { const have = new Set(where[id] ?? []); for (const f of set) if (!have.has(f) && fs.existsSync(path.join(ROOT, 'public', 'data', f))) { (where[id] ??= []).push(f); extra++; } }
  console.log(`series -> served files completed from the shards: +${extra} file links`);
}
const out = new Map(); const lists = { valueMismatch: [], existingMoeDiffers: [], identityFailed: [], noServedCell: [] };
const perSeries = new Map();
const idHolds = (n, d, v) => d > 0 && [100, 1, 1000, 100000].some((s) => Math.abs(s * n / d - v) <= 0.5 * 10 ** -dec(v) + 1e-9 + (dec(v) > 5 ? 1e-6 : 0));
const LOCK = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', 'fixes.lock.json'), 'utf8')).files;
const MUT = new Set(['apply_corrections', 'set_template', 'set', 'prefix_field', 'split_indicator_by_label', 'map_value', 'split_by_field', 'split_collapsing_dims', 'fix_geo_level', 'map_field']);
const byFile = new Map();
for (const [id] of staged) { const files = where[id]; if (!files) { lists.noServedCell.push([id, 'series not in inventory']); continue; } for (const fn of files) { if (!byFile.has(fn)) byFile.set(fn, new Set()); byFile.get(fn).add(id); } }
const matchedKeys = new Map(); // series -> Set(staged keys matched)
for (const [fn, idset] of [...byFile].sort()) {
  const all = RULES_BY_FILE.get(fn) ?? [];
  const src = LOCK[fn] ? path.join(BACKUP_DIR, fn) : path.join(ROOT, 'public', 'data', fn);
  const rows0 = rowsOf(JSON.parse(fs.readFileSync(src, 'utf8').replace(/^\uFEFF/, '')));
  const inputRows = applyRules(rows0.slice(), all.filter((r) => r.action === 'append_rows')).out; // what the engine sees as ORIGINAL rows
  const mutated = applyRules(inputRows.slice(), all.filter((r) => MUT.has(r.action) && r.correctionsFile !== 'fix-keys/p2-precision-v1.json')).out; // index-aligned: mutating rules never drop rows
  if (mutated.length !== inputRows.length) throw new Error(`${fn}: mutating replay changed the row count (${inputRows.length} -> ${mutated.length})`);
  for (let i = 0; i < inputRows.length; i++) {
    const n0 = normRow(inputRows[i]); const raw = mutated[i]; const n = normRow(raw);
    if (!idset.has(n.ind) || n0.ind !== n.ind) continue; // a row whose indicator id is renamed by a rule is not matched (listed through noServedCell)
    const id = n.ind; const m = staged.get(id); const st = perSeries.get(id) ?? perSeries.set(id, { staged: m.size, served: 0, folded: 0, mismatch: 0, hadMoe: 0, identityFailed: 0 }).get(id); st.served++;
    let cell = null; let key = null;
    for (const c of [`${n.geo.level}:${n.geo.id}`, ...(n.geo.level === 'place' && raw.place_fips ? [`place:${raw.place_fips}`] : [])]) { const k = `${c}|${n.yearRaw}|${n.race.race}`; if (m.has(k)) { cell = m.get(k); key = k; break; } }
    if (!cell) continue;
    (matchedKeys.get(id) ?? matchedKeys.set(id, new Set()).get(id)).add(key);
    if (!reproduces(n.value, cell.value)) { st.mismatch++; lists.valueMismatch.push([id, fn, key, n.value, cell.value]); continue; }
    const set = {};
    if (typeof cell.moe === 'number') {
      if (typeof raw.moe === 'number') { st.hadMoe++; if (Math.abs(raw.moe - cell.moe) > 1e-6 + 0.005 * Math.abs(cell.moe)) lists.existingMoeDiffers.push([id, fn, key, raw.moe, cell.moe]); }
      else { set.moe = cell.moe; if (cell.moe_basis) set.moe_basis = cell.moe_basis; }
    }
    if (typeof cell.numerator === 'number' && typeof raw.numerator === 'number' && typeof raw.denominator === 'number') { st.countsAlready = (st.countsAlready ?? 0) + 1; if (raw.numerator !== cell.numerator || raw.denominator !== cell.denominator) { st.countsDiffer = (st.countsDiffer ?? 0) + 1; lists.countsDiffer = [...(lists.countsDiffer ?? []), [id, fn, key, raw.numerator, raw.denominator, cell.numerator, cell.denominator]]; } }
    // counts are set when the row lacks the numerator (a row that already carries a denominator, as the 356 DHC rows do, keeps it only when it equals the staged one: otherwise nothing is set and the cell is listed)
    if (typeof cell.numerator === 'number' && typeof cell.denominator === 'number' && typeof raw.numerator !== 'number' && (typeof raw.denominator !== 'number' || raw.denominator === cell.denominator)) {
      if (idHolds(cell.numerator, cell.denominator, n.value) || (cell.denominator === 1 && Math.abs(cell.numerator - n.value) < 1e-9)) { set.numerator = cell.numerator; set.denominator = cell.denominator; }
      else { st.identityFailed++; lists.identityFailed.push([id, fn, key, n.value, cell.numerator, cell.denominator]); }
    }
    if (!Object.keys(set).length) continue;
    const ck = [n0.ind, n0.geo.level, n0.geo.id, n0.race.race, String(n0.yearRaw), n0.measure].join('|');
    if (!out.has(ck)) out.set(ck, [n0.ind, n0.geo.level, n0.geo.id, n0.race.race, String(n0.yearRaw), n0.measure, set]); else Object.assign(out.get(ck)[6], set);
  }
}
for (const [id, m] of staged) for (const k of m.keys()) if (!(matchedKeys.get(id)?.has(k))) lists.noServedCell.push([id, k]);
// rules: cells per (id, file) = rows the ENGINE will match (replayed with the engine's own key), so expected_rows equals what apply-fixes counts
const final = [];
for (const [fn, idset] of [...byFile].sort()) {
  const all = RULES_BY_FILE.get(fn) ?? [];
  const src = LOCK[fn] ? path.join(BACKUP_DIR, fn) : path.join(ROOT, 'public', 'data', fn);
  const inputRows = applyRules(rowsOf(JSON.parse(fs.readFileSync(src, 'utf8').replace(/^\uFEFF/, ''))).slice(), all.filter((r) => r.action === 'append_rows')).out;
  const cnt = new Map();
  for (const raw of inputRows) { const n = normRow(raw); if (!idset.has(n.ind)) continue; if (out.has([n.ind, n.geo.level, n.geo.id, n.race.race, String(n.yearRaw), n.measure].join('|'))) cnt.set(n.ind, (cnt.get(n.ind) ?? 0) + 1); }
  for (const [id, c] of cnt) final.push({ id, file: fn, cells: c });
}
for (const [id, st] of perSeries) st.folded = [...out.keys()].filter((k) => k.startsWith(id + '|')).length;
console.log('series staged', staged.size, 'correction rows', out.size, 'rules', final.length, 'rule cells', final.reduce((a, r) => a + r.cells, 0));
console.log('value mismatch', lists.valueMismatch.length, 'existing moe differs', lists.existingMoeDiffers.length, 'identity failed (counts withheld)', lists.identityFailed.length, 'staged cells with no served cell', lists.noServedCell.length);
if (WRITE) {
  fs.mkdirSync(REPORT, { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'scripts', 'data-quality', 'fix-keys', 'p2-precision-v1.json'), JSON.stringify({ _doc: 'p2-integrate (R-2): Census API margins (90 percent), numerator and denominator staged by p2-pulls (ACS 1- and 5-year, ACS legacy ids, ABS and SBO 2012, HMDA, Decennial DHC) folded onto the served rows by apply_corrections, only where the served value reproduces the API value and the row lacks the field. Row = [indicator_id, level, geo id, race, year, measure, {fields to set}].', rows: [...out.values()] }) + '\n');
  fs.writeFileSync(path.join(REPORT, 'p2-fold-rules.json'), JSON.stringify(final, null, 1));
  fs.writeFileSync(path.join(REPORT, 'p2-fold-not-folded.json'), JSON.stringify({ valueMismatch: lists.valueMismatch, existingMoeDiffers: lists.existingMoeDiffers, countsDiffer: lists.countsDiffer ?? [], identityFailed: lists.identityFailed, noServedCell: lists.noServedCell, perSeries: Object.fromEntries(perSeries) }));
  console.log('written');
}
