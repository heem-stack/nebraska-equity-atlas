#!/usr/bin/env node
/**
 * build-downloads-catalog.mjs -- brings public/data/downloads_meta.json (the /downloads catalog) up to
 * date WITHOUT discarding its curated legacy entries (names, descriptions, vintages, sources):
 *
 *   node scripts/data-pull/wiring/build-downloads-catalog.mjs [--dry-run]
 *
 *  1. legacy part  (domainFiles + indicators[] from the hand-curated catalog)
 *       - drops domainFiles entries whose file is missing or has 0 rows (e.g. the 10 acs_allrace_zcta_* files
 *         emptied by data-integrity's supersession fixes)
 *       - re-counts every legacy indicator's rows from the files that still exist; an indicator with 0 rows
 *         left is removed; others get the true count
 *  2. shard part   (everything served from public/data/geo_shards, i.e. the registered newer pipeline)
 *       - one catalog entry per indicator id: name = indicator_registry.json label (the SAME label source
 *         /results and the registry use), description = registry definition, vintage/source from the
 *         registry, rowCount and years from the shards, plus the geography levels it is published at
 *       - ids already present in the legacy part are merged (row counts added, `levels` filled in)
 *  3. writes totals; `shardLevels` documents what the per-geography export can serve.
 * Idempotent: shard-derived entries carry pipeline:'shard' and are rebuilt from scratch on every run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const writeRetry = (file, text) => { // temp file + rename, retrying while Windows has the target locked (a truncating write fails with UNKNOWN there)
  const tmp = `${file}.${process.pid}.tmp`;
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); return; }
    catch (e) { if (i >= 30 || !['EPERM', 'EBUSY', 'EACCES', 'UNKNOWN'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); }
  }
};
const dry = process.argv.includes('--dry-run');
const rd = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));

const FOLDED_COPY_IDS = (() => { try { const t = fs.readFileSync(path.join(ROOT, 'lib', 'fold-copies.generated.ts'), 'utf8'); const m = /FOLDED_COPY_IDS[^=]*=\s*(\{[\s\S]*?\n\})/.exec(t); return m ? JSON.parse(m[1]) : {}; } catch { return {}; } })();
const meta = rd('downloads_meta.json');
const registry = rd('indicator_registry.json').indicators;

// ---- 1. legacy part
const before = { files: Object.values(meta.domainFiles).flat().length, indicators: meta.indicators.length, rows: meta.totalRows };
meta.indicators = meta.indicators.filter((i) => i.pipeline !== 'shard');
// `levels` is what the shards hold for an id, set again below on every run; a legacy entry must not keep the levels of an earlier run (an id that left the shards would still look servable by place)
for (const i of meta.indicators) { delete i.levels; delete i.published; }
// Files that must be downloadable but are not served through shards (institution-level rows have no atlas geography):
// College Scorecard institutions carry 5 registry ids (net price, debt, earnings, completion) at geography_level 'institution'.
const EXTRA_DOMAIN_FILES = { education: ['/data/geo_indicators_education_college_scorecard_institutions_2012_2023.json'] };
for (const [d, fs_] of Object.entries(EXTRA_DOMAIN_FILES)) {
  meta.domainFiles[d] = [...new Set([...(meta.domainFiles[d] ?? []), ...fs_])];
}
const counts = new Map(); // `${file}|${id}` -> n
const rowsByFile = new Map();
const droppedFiles = [];
for (const [domain, files] of Object.entries(meta.domainFiles)) {
  const keep = [];
  for (const f of files) {
    const p = path.join(DATA, f.replace(/^\/data\//, ''));
    if (!fs.existsSync(p)) { droppedFiles.push(`${f} (missing)`); continue; }
    if (!rowsByFile.has(f)) {
      let rows; try { rows = rd(f.replace(/^\/data\//, '')); } catch { rows = []; }
      if (!Array.isArray(rows)) rows = [];
      rowsByFile.set(f, rows.length);
      // Release 2: rows a legacy file only keeps as COPIES of rows now in the shards are not counted again (the shard entry carries them)
      const copyIds = new Set(FOLDED_COPY_IDS[f] ?? []);
      for (const r of rows) { const id = r.indicator_id ?? r.indicator ?? ''; if (copyIds.has(id)) continue; const k = `${f}|${id}`; counts.set(k, (counts.get(k) ?? 0) + 1); }
    }
    if (rowsByFile.get(f) === 0) { droppedFiles.push(`${f} (0 rows)`); continue; }
    keep.push(f);
  }
  meta.domainFiles[domain] = keep;
  if (!keep.length) delete meta.domainFiles[domain];
}
const removedIds = []; let recounted = 0, keptUnmapped = 0;
const globalCount = new Map(); // id -> rows across EVERY surviving listed file (domain-agnostic)
for (const [k, n] of counts) { const id = k.slice(k.indexOf('|') + 1); globalCount.set(id, (globalCount.get(id) ?? 0) + n); }
meta.indicators = meta.indicators.filter((i) => {
  const files = meta.domainFiles[i.domain] ?? [];
  const n = files.reduce((s, f) => s + (counts.get(`${f}|${i.id}`) ?? 0), 0);
  if (n > 0) { if (n !== i.rowCount) { recounted++; i.rowCount = n; } return true; }
  // not found under its own domain's file list: the client's per-row domain rules (getRowDomain) may place
  // it there, so only remove it when NO surviving catalog file carries the id at all
  // (its rowCount is re-counted too: left stale it kept the shard rows merged into it by the previous run, and the catalog grew on every run)
  if ((globalCount.get(i.id) ?? 0) > 0) { keptUnmapped++; i.rowCount = globalCount.get(i.id); return true; }
  removedIds.push(`${i.domain}|${i.id}`); return false;
});

// ---- 1a. NEW ids appearing inside legacy files (e.g. data-integrity split nea_economics_quarterly_employment_qwi out of
// nea_economics_quarterly_earnings_qwi): the export filters rows by catalog membership, so an id without a catalog entry
// would silently vanish from Downloads. Add one entry per such id under the domain whose file list carries it.
{
  const have = new Set(meta.indicators.map((i) => i.id));
  const fresh = new Map(); // id -> { domain, n }
  for (const [domain, files] of Object.entries(meta.domainFiles)) {
    for (const f of files) {
      for (const [k, n] of counts) {
        if (!k.startsWith(f + '|')) continue;
        const id = k.slice(f.length + 1);
        if (!id || have.has(id) || !registry[id]) continue; // registry-backed ids only; unregistered stay out
        const e = fresh.get(id) ?? { domain, n: 0 };
        if (e.domain === domain) e.n += n;
        fresh.set(id, e);
      }
    }
  }
  for (const [id, e] of fresh) {
    const reg = registry[id];
    meta.indicators.push({ id, domain: e.domain, rowCount: e.n, name: reg.label || id, description: reg.definition || reg.label || id, vintage: reg.vintage || '', source: reg.source && !/[\/{}]|\.json|\.csv/.test(reg.source) ? reg.source : 'Compiled by the Nebraska Equity Atlas from public sources', unit: reg.unit || '', pipeline: 'legacy' });
  }
  console.log(`new registry ids found inside legacy files and added to the catalog: ${fresh.size}`, [...fresh.keys()].slice(0, 6));
}

// ---- 1b. reader-facing source text for legacy entries: many carry internal table/path names
// ('acs_api.acs5_2023_ne_mhi_tenure_racebasis', 'dl_brfss_pooled_2021_2025_ne_by_race_r9',
// 'procedure data/trackC/Civic/cps_voting_table04b_2024.xlsx'). The original goes to `source_detail`.
const RAW_SOURCE = /acs_api\.|cx__|\bdl_|\bsrc_|procedure data|\.xlsx|\.csv|\.json|[a-z0-9]+_[a-z0-9]+_[a-z0-9]+/i;
function readerSource(raw, id) {
  const t = `${raw} ${id}`;
  if (/brfss/i.test(t)) return 'CDC Behavioral Risk Factor Surveillance System (BRFSS)';
  if (/cps_voting|\bcps\b/i.test(t)) return 'U.S. Census Bureau, Current Population Survey';
  if (/census_acs|acs_api|\bacs5?_/i.test(t)) return 'U.S. Census Bureau, American Community Survey (ACS)';
  if (/cms_/i.test(t)) return 'Centers for Medicare & Medicaid Services';
  if (/nea_|trackc_nea|national equity atlas/i.test(t)) return 'National Equity Atlas (PolicyLink and USC Equity Research Institute)';
  return 'Compiled by the Nebraska Equity Atlas from public sources';
}
let cleanedSources = 0;
for (const i of meta.indicators) {
  if (i.pipeline === 'shard' || !i.source || !RAW_SOURCE.test(i.source)) continue;
  i.source_detail = i.source_detail ?? i.source;
  i.source = readerSource(i.source, i.id);
  cleanedSources++;
}
console.log(`legacy sources rewritten to reader-facing text: ${cleanedSources}`);

// ---- 2. shard part
const byId = new Map(); // id -> {rows, years:Set, levels:Map, domain}
const shardLevels = {};
const pubByRace = {}; // id -> level -> race_group -> rows with a numeric, non-suppressed value (public/data/published_by_race.json; read with suppression_summary.json)
const SH = path.join(DATA, 'geo_shards');
for (const level of ['state', 'county', 'place', 'zcta', 'tract', 'region']) { // region = pooled rural/urban areas (rural_pool:<key>)
  if (!fs.existsSync(path.join(SH, level))) continue;
  let lvRows = 0;
  for (const f of fs.readdirSync(path.join(SH, level))) {
    const s = JSON.parse(fs.readFileSync(path.join(SH, level, f), 'utf8'));
    const perInd = new Map();
    for (const [i, ri, y, v, sup] of s.rows) {
      const e = perInd.get(i) ?? { n: 0, p: 0, years: new Set() }; e.n++; if (typeof v === 'number' && !sup) { e.p++; const rg = s.race[ri][0] || 'unknown'; const m = ((pubByRace[s.ind[i][0]] ??= {})[level] ??= {}); m[rg] = (m[rg] ?? 0) + 1; }
      if (y) e.years.add(Number(y)); perInd.set(i, e); lvRows++;
    }
    for (const [i, e] of perInd) {
      const id = s.ind[i][0];
      const t = byId.get(id) ?? { rows: 0, years: new Set(), levels: {}, published: {}, domain: s.ind[i][2], label: s.ind[i][1], unit: s.ind[i][3] };
      t.rows += e.n; e.years.forEach((y) => t.years.add(y)); t.levels[level] = (t.levels[level] ?? 0) + e.n; if (e.p) t.published[level] = (t.published[level] ?? 0) + e.p; // published = rows with a numeric, non-suppressed value (Compare picker, page-coverage gate)
      byId.set(id, t);
    }
  }
  shardLevels[level] = lvRows;
}
// Fallback source text when the registry has none (prefix of the indicator id -> reader-facing source)
const SOURCE_BY_PREFIX = [
  [/^hud_qct/, 'U.S. Department of Housing and Urban Development, Qualified Census Tracts'],
  [/^dec_pl/, 'U.S. Census Bureau, 2010 and 2020 Decennial Census (P.L. 94-171)'],
  [/^pep_/, 'U.S. Census Bureau, Population Estimates Program'],
  [/^saipe_/, 'U.S. Census Bureau, Small Area Income and Poverty Estimates (SAIPE)'],
  [/^sahie_|^health_sahie/, 'U.S. Census Bureau, Small Area Health Insurance Estimates (SAHIE)'],
  [/^qwi_/, 'U.S. Census Bureau, Quarterly Workforce Indicators (QWI)'],
  [/^cbp_|^nonemployer_/, 'U.S. Census Bureau, County Business Patterns and Nonemployer Statistics'],
  [/^abs_/, 'U.S. Census Bureau, Annual Business Survey (ABS)'],
  [/^nea_cj_fbi|^nea_cj_hate|^nea_cj_shr/, 'FBI Crime Data Explorer (UCR/NIBRS)'],
  [/^nea_cj_bjs/, 'U.S. Bureau of Justice Statistics'],
  [/^nea_cj_gq/, 'U.S. Census Bureau, Decennial Census group quarters'],
  [/^nea_cj_oa/, 'Opportunity Insights, Opportunity Atlas'],
  [/^nea_civ_eac|eavs/, 'U.S. Election Assistance Commission, Election Administration and Voting Survey'],
  [/^nea_civ_cps/, 'U.S. Census Bureau, Current Population Survey voting supplement'],
  [/scorecard/, 'U.S. Department of Education, College Scorecard'],
  [/^acs|^nea_civ/, 'U.S. Census Bureau, American Community Survey (ACS)'],
];
const sourceFor = (id, reg) => (reg.source && !/[\/{}]|\.json|\.csv|api\.data\.gov/.test(reg.source) ? reg.source : (SOURCE_BY_PREFIX.find(([rx]) => rx.test(id)) ?? [null, reg.source || ''])[1]);
let added = 0, merged = 0, foldedLegacy = 0;
for (const [id, t] of byId) {
  const reg = registry[id] ?? {};
  // the catalog domain MUST equal the rows' own domain: downloads-client matches `${row.domain}|${indicator_id}`
  const domain = t.domain ?? reg.domain ?? 'other';
  const ys = [...t.years].sort((a, b) => a - b);
  const vintage = reg.vintage || (ys.length ? (ys.length === 1 ? String(ys[0]) : `${ys[0]}-${ys[ys.length - 1]}`) : '');
  let existing = meta.indicators.find((i) => i.id === id && i.domain === domain);
  if (existing) { existing.rowCount += t.rows; existing.levels = t.levels; existing.published = t.published; merged++; }
  else {
    existing = {
      id, domain, rowCount: t.rows,
      name: reg.label || t.label || id,
      description: reg.definition || reg.label || t.label || id,
      vintage, source: sourceFor(id, reg), data_year: ys.length ? ys[ys.length - 1] : undefined,
      unit: reg.unit || t.unit || '', levels: t.levels, published: t.published, pipeline: 'shard',
    };
    meta.indicators.push(existing);
    added++;
  }
  // Release 2 (fold): an id can keep a few rows in a whole legacy file (United States / metro / school rows that no per-place shard can hold) under the
  // legacy file's own domain tag. One catalog row per indicator: the legacy entry is folded into this one, its row count added and its tag kept in
  // `alsoDomains` so the export (which matches rows on `${row.domain}|${id}`) still finds those rows.
  const sameId = meta.indicators.filter((i) => i !== existing && i.id === id && i.pipeline !== 'shard');
  if (sameId.length) {
    existing.alsoDomains = [...new Set([...(existing.alsoDomains ?? []), ...sameId.map((i) => i.domain)])].filter((d) => d !== existing.domain).sort();
    existing.rowCount += sameId.reduce((n, i) => n + i.rowCount, 0);
    meta.indicators = meta.indicators.filter((i) => !sameId.includes(i));
    foldedLegacy += sameId.length;
  }
}
// ---- 3b. single label source: public/data/indicator_labels.json (data-integrity; copied from indicator_registry.json).
// Every catalog entry gets the reader-facing label, the unit TEXT (u), the registry unit CODE (x) and decimals (d).
// Producer row strings ('percent', 'dollars', 'persons_per_household') are never used for display.
const L = rd('indicator_labels.json').labels;
let labelled = 0; const unlabelled = [];
for (const i of meta.indicators) {
  const l = L[i.id];
  if (!l) { unlabelled.push(i.id); i.legacy = true; i.registry_backed = false; continue; } // curated legacy entry, not in indicator_registry.json (data-integrity decision)
  delete i.legacy; i.registry_backed = true;
  i.name = l.l; i.unit = l.u; i.unit_code = l.x; i.decimals = l.d; labelled++;
}
meta.indicators.sort((a, b) => a.id.localeCompare(b.id));
meta.totalIndicators = meta.indicators.length;
meta.totalRows = meta.indicators.reduce((s, i) => s + i.rowCount, 0);
// one domain list for the whole site: the registry's canonical domain wins over the legacy catalog tag (zcta/other/geographic ...)
meta.totalDomains = new Set(meta.indicators.map((i) => i.canonical_domain ?? (registry[i.id]?.domain || i.domain))).size;
meta.shardLevels = shardLevels;
meta.shardGeos = Object.fromEntries(['state', 'county', 'place', 'zcta', 'tract', 'region'].filter((l) => fs.existsSync(path.join(SH, l))).map((l) => [l, fs.readdirSync(path.join(SH, l)).filter((f) => !(l === 'state' && f !== '31.json')).length])); // state parts (31.<part>.json) are not geographies
fs.writeFileSync(path.join(DATA, 'published_by_race.json'), JSON.stringify({ note: 'rows with a numeric, non-suppressed value in the served shards, per indicator x level x race_group; suppressed-only rows are counted in suppression_summary.json; a cell in neither was not collected or not published', ids: pubByRace }));
console.log(`published_by_race.json: ${Object.keys(pubByRace).length} indicators`);
meta.generatedAt = new Date().toISOString();

console.log(`legacy: files ${before.files} -> ${Object.values(meta.domainFiles).flat().length} (dropped ${droppedFiles.length}); indicators ${before.indicators} -> kept ${meta.indicators.filter((i) => i.pipeline !== 'shard').length - merged} (removed ${removedIds.length}, recounted ${recounted}, kept-unmapped ${keptUnmapped})`);
console.log(`shards: ${byId.size} indicator ids, added ${added}, merged into legacy ${merged}, legacy entries folded into their shard entry ${foldedLegacy}; shard rows by level`, shardLevels);
console.log(`labels: ${labelled} of ${meta.indicators.length} catalog entries use indicator_labels.json; ${unlabelled.length} have no label entry (kept curated legacy name)`, unlabelled.slice(0, 12));
console.log(`catalog: ${meta.totalIndicators} indicators, ${meta.totalRows.toLocaleString()} rows (was ${before.indicators} indicators, ${before.rows.toLocaleString()} rows), ${meta.totalDomains} domains`);
if (droppedFiles.length) console.log('dropped files:\n  ' + droppedFiles.join('\n  '));
if (removedIds.length) console.log('removed legacy ids (no rows left):', removedIds.slice(0, 40).join(', '), removedIds.length > 40 ? `... +${removedIds.length - 40}` : '');
// ---- 3c. canonical domain for every entry (display, tabs, counts). `domain` stays the technical tag the client matches rows
// on (`${row.domain}|${id}`); `canonical_domain` is the registry domain (or the aliased legacy tag), always one of the 14 slugs
// of public/data/domains_meta.json. Aliases mirror lib/data-guards.ts DOMAIN_ALIASES.
{
  const CAN = new Set(rd('domains_meta.json').map((d) => d.domain));
  const ALIAS = { workforce: 'workforce_development', justice: 'criminal_justice', demographic: 'demographics', population: 'demographics', civic_engagement: 'civic', housing_infrastructure: 'housing' };
  const canon = (x) => { const t = String(x ?? '').trim().toLowerCase(); return ALIAS[t] ?? t; };
  const off = [];
  for (const i of meta.indicators) {
    let c = canon(registry[i.id]?.domain || i.domain);
    if (!CAN.has(c)) { off.push(`${i.domain}|${i.id}`); c = 'demographics'; }
    i.canonical_domain = c;
  }
  meta.canonicalDomains = [...CAN].filter((c) => meta.indicators.some((i) => i.canonical_domain === c));
  meta.totalDomains = meta.canonicalDomains.length;
  // ---- one definition of "indicators" site-wide: lib/data-guards.ts indicatorCount(registry) = distinct registry ids that are
  // not superseded and not hidden. The catalog still lists superseded ids (their rows stay downloadable); they are not counted.
  meta.indicatorHeadline = Object.values(registry).filter((m) => m && !m.supersededBy && !m.hidden).length;
  meta.legacyCount = meta.indicators.filter((i) => i.legacy).length; // curated legacy series with no registry entry: listed, never added into the headline
  const extraFiles = new Set(Object.values(EXTRA_DOMAIN_FILES).flat());
  const outsideExtra = new Set();
  for (const [k] of counts) { const f = k.slice(0, k.indexOf('|')); if (!extraFiles.has(f)) outsideExtra.add(k.slice(k.indexOf('|') + 1)); }
  meta.downloadOnlyCount = [...new Set([...counts.keys()].filter((k) => extraFiles.has(k.slice(0, k.indexOf('|')))).map((k) => k.slice(k.indexOf('|') + 1)))]
    .filter((id) => id && registry[id] && !outsideExtra.has(id) && !byId.has(id)).length; // served nowhere else: download-only
  if (off.length) console.log(`entries with a non-canonical domain forced to demographics: ${off.length}`, off.slice(0, 6));
}
if (!dry) { writeRetry(path.join(DATA, 'downloads_meta.json'), JSON.stringify(meta)); console.log('wrote public/data/downloads_meta.json'); }
if (!dry) { const { spawnSync } = await import('node:child_process'); spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-home-stats.mjs')], { stdio: 'inherit' }); }
