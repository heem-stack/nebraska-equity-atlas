#!/usr/bin/env node
/**
 * census-verify / run.mjs  -  independent verification of the Census-derived statistics the site serves.
 *
 *   node scripts/audits/census-verify/run.mjs [--families=hde,hsi,civic,econ] [--levels=state,county,place,zcta,tract]
 *        [--years=2010,2014,2019,2024 | all] [--tables=B25003,...] [--ids=acs5_...] [--out=<dir>] [--extract-only] [--no-extract] [--phase=<name>] [--resume] [--changed-only] [--extract-tag=<dir tag>]
 *
 * Needs CENSUS_API_KEY in the environment or in .env.local (read in-process; never printed). Caches raw key-free responses under
 * C:\Users\meeha\gate-scratch\stat-verify\stat-census\cache  (override with CENSUS_VERIFY_SCRATCH).
 * Outputs (under <out>, default <scratch>/out): ledger.jsonl (every non-match with a root cause), counts.json, coverage.json, provenance.json.
 * The CSV ledger / summary for the team are produced by report.mjs from those files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH, ROOT, stats, redact } from './lib/census-client.mjs';
import { loadAllSpecs, RACE_TO_LETTER, LETTER_TO_RACE } from './lib/specs.mjs';
import { groupLabels, pullGroup, resolveSpec, hintFailures, checkLetters, clearMem } from './lib/api.mjs';
import { evaluate, sumVars, linesOf } from './lib/eval.mjs';
import { classify } from './lib/classify.mjs';
import { extract, loadExtract, extractedYears, LEVELS, changedSinceGreen } from './lib/served.mjs';
import { perfEnd } from './lib/perf.mjs';
import { whiteDefinition } from './lib/white.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const flag = (n) => process.argv.includes(`--${n}`);
const FAMILIES = arg('families', 'hde,hsi,civic').split(',');
const LVLS = arg('levels', LEVELS.join(',')).split(',');
const YEARS_ARG = arg('years', '2010,2014,2019,2024');
const TABLES = arg('tables', '') ? arg('tables', '').split(',') : null;
const IDS = arg('ids', '') ? arg('ids', '').split(',') : null;
const XTAG = arg('extract-tag', 'all_specs');
const OUT = arg('out', path.join(SCRATCH, 'out', arg('phase', 'acs') + (flag('changed-only') ? '-delta' : '')));   // a -delta phase checks only shards changed since the last green run; the full run stays authoritative
fs.mkdirSync(OUT, { recursive: true });

const bridge = (() => {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
  const byGid = new Map(); const byFips = new Map();
  for (const p of j) { byGid.set(p.city_id, p); byFips.set(p.place_fips, p); }
  return { byGid, byFips };
})();

const PIPELINE_STEP = {
  hde: 'scripts/data-pull/_shared-hde/engine.mjs (runTable/evalIndicator) -> apply-fixes -> build-geo-shards',
  hsi: 'scripts/data-pull/health_social_infra/acs_engine.py + assemble.py -> apply-fixes -> build-geo-shards',
  civic: 'scripts/data-pull/justice/05_census_acs_civic.py + 07c_build_civic_acs_grid.py -> build-geo-shards',
  econ: 'scripts/data-pull/economics/acs_race_core.py -> apply-fixes -> build-geo-shards',
  hde1: 'scripts/data-pull/_shared-hde/engine.mjs (ACS_SURVEY=acs1) -> build-geo-shards',
  econ1: 'scripts/data-pull/economics (ACS_DATASET=acs1) -> build-geo-shards',
};
const FIX = {
  unit_scale_percent_fraction_rate: 'rescale at the emitting generator (or fixes.json scale entry) so value is the unit the registry declares; regenerate shards',
  margin_of_error_or_suppression_sentinel_leaked_as_value: 'null the cell and mark suppressed with reason api_no_estimate; add sentinel guard to the generator',
  served_value_but_api_has_no_estimate: 'remove the value (null + suppression_reason) or flag the series unverified; locate the non-Census source of the number',
  vintage_year_label_off_by_one: 'correct the year/period label at the generator; regenerate shards',
  wrong_race_code_or_race_overlap: 'fix the race-letter mapping at the generator; regenerate',
  white_alone_vs_white_non_hispanic: 'use iteration H (White alone, not Hispanic) for race white and label the basis',
  wrong_variable_or_universe_or_denominator: 'correct numerator/denominator lines in the generator spec',
  derived_aggregate_not_equal_to_api_value: 'recompute the aggregate from the API cells (never average rates); regenerate',
  unexplained_numeric_difference: 'investigate: stale cached file or merge/dedup error; re-pull the vintage and regenerate',
  served_null_unsuppressed_api_has_value: 'serve the API value or add an explicit suppression reason',
  duplicate_rows_disagree_merge_dedup: 'dedupe on (indicator, geo, race, year) keeping the verified source; regenerate shards',
  top_or_bottom_coded_median_served_as_measured: 'flag the value top/bottom-coded in the UI and registry',
  geography_id_mismatch: 'correct the place/ZCTA id mapping (place_bridge) and regenerate',
};

const years = YEARS_ARG === 'all' ? null : YEARS_ARG.split(',');
const t0 = Date.now();
const specsEvery = await loadAllSpecs();
const specsAll = specsEvery.filter((s) => (FAMILIES.includes(s.family) || (FAMILIES.includes('cfg') && s._config)) && (!TABLES || TABLES.includes(s.table)) && (!IDS || IDS.includes(s.id)));
const idSet = new Set(specsAll.map((s) => s.id));
console.log(`specs: ${specsAll.length} (${[...new Set(specsAll.map((s) => s.family))].join(',')}), indicator ids ${idSet.size}, tables ${new Set(specsAll.map((s) => s.table)).size}`);

if (!flag('no-extract')) {
  const ex = extract(new Set(specsEvery.map((s) => s.id)), { levels: LVLS, tag: XTAG });
  console.log('extract:', JSON.stringify(ex));
  if (flag('extract-only')) process.exit(0);
}

const CHANGED = flag('changed-only') ? changedSinceGreen(XTAG) : null;
if (flag('changed-only') && !CHANGED) console.log('no green mark yet: running everything');
const EMIT_MOE = flag('emit-moe');
const moeFile = path.join(OUT, 'moe-patch.jsonl');
const notPatchedFile = path.join(OUT, 'moe-notpatched.jsonl');
const ledgerFile = path.join(OUT, 'ledger.jsonl');
const countsFile = path.join(OUT, 'counts.json');
const provFile = path.join(OUT, 'provenance.json');
const doneFile = path.join(OUT, 'done.json');
const RESUME = flag('resume') && fs.existsSync(doneFile) && fs.existsSync(countsFile);   // --resume: keep the finished (level, year) items of this phase and only run the rest
if (!RESUME && fs.existsSync(ledgerFile)) fs.unlinkSync(ledgerFile);
if (EMIT_MOE && !RESUME && fs.existsSync(moeFile)) fs.unlinkSync(moeFile);
if (EMIT_MOE && !RESUME && fs.existsSync(notPatchedFile)) fs.unlinkSync(notPatchedFile);   // each phase writes its own out dir; a rerun of a phase replaces it (report.mjs merges all phases)
const counts = RESUME ? JSON.parse(fs.readFileSync(countsFile, 'utf8')) : { coverageByRace: {}, coverageSamples: {}, cells: {}, coverageMissing: {}, moeOff: {}, notPublished: {}, specUnresolved: {}, unmappedPlaces: {}, placeNameMismatch: {}, placeIdRecoded: {} };
const prov = RESUME && fs.existsSync(provFile) ? JSON.parse(fs.readFileSync(provFile, 'utf8')) : { letters: {}, specs: {}, hintFailures: [] };
const DONE = new Set(RESUME ? JSON.parse(fs.readFileSync(doneFile, 'utf8')) : []);

const bump = (o, k, f = 1) => { o[k] = (o[k] || 0) + f; };
const EMPTY = new Map();
function groupsHaveGid(groups, gid) { return Object.values(groups).some((g) => g && g.status === 'ok' && g.rows.has(gid)); }
const nameMaps = new WeakMap();
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');
function nameMapFor(groups) {
  if (nameMaps.has(groups)) return nameMaps.get(groups);
  const m = new Map();
  const g = Object.values(groups).find((x) => x && x.status === 'ok');
  if (g) for (const [gid, r] of g.rows) { const k = shortPlace(r.name); (m.get(k) ?? m.set(k, []).get(k)).push(gid); }
  nameMaps.set(groups, m);
  return m;
}
const rowsOf = (g) => (g && g.status === 'ok' ? g.rows : EMPTY);
const LEDGER_STATUS = new Set(['mismatch', 'coverage_gap']);

/** race 'all' truth sources */
function truthVars(spec, race, gid, groups, ctx = {}) {
  // returns { vars, source, specOverride? } or null
  if (race === 'all') {
    if (spec.mode === 'all') return rowsOf(groups.base).get(gid) ? { vars: groups.base.rows.get(gid).vars, source: 'base' } : null;
    if (spec.allTable && rowsOf(groups.allBase).get(gid)) return { vars: groups.allBase.rows.get(gid).vars, source: 'allBase' };
    if (spec.kind === 'median') return rowsOf(groups.base).get(gid) ? { vars: groups.base.rows.get(gid).vars, source: 'base' } : null;
    const recs = 'ABCDEFG'.split('').map((L) => rowsOf(groups[L]).get(gid)?.vars);
    const lines = linesOf(spec);
    if (recs.every(Boolean)) {
      const sv = sumVars(recs, lines);
      if (lines.every((n) => sv[n] && sv[n].E !== null)) return { vars: sv, source: 'sumAG' };
    }
    // a race table is missing or carries a null cell (typical of ACS 1-year small groups): fall back to the Census all-race base table
    const b = rowsOf(groups.base).get(gid);
    if (!b) return null;
    if (spec.baseMap) return { vars: b.vars, source: 'base_map', specOverride: { ...spec, num: spec.baseMap.num, den: spec.baseMap.den, denMinus: spec.baseMap.denMinus || [] } };
    if (ctx.baseCompat && ctx.baseCompat(spec)) return { vars: b.vars, source: 'base_fallback' };
    return null;
  }
  const L = (spec.raceLetters && spec.raceLetters[race]) || RACE_TO_LETTER[race];
  if (!L || spec.mode === 'all') return null;
  const rec = rowsOf(groups[L]).get(gid);
  return rec ? { vars: rec.vars, source: L } : null;
}

function suppressRule(spec, res) {
  if (!res) return null;
  if (spec.kind === 'rate') return res.den !== undefined && res.den < 100 ? 'low_n' : null;
  if (spec.kind === 'median') return res.coded || (res.moe !== null && res.value > 0 && (res.moe / 1.645) / res.value > 0.4 ? 'high_moe' : null);
  return null;
}

async function compareTable(level, year, tableId, specs, served) {
  const survey = specs[0].survey || 'acs5';
  const needIter = specs.some((s) => s.mode === 'iter');
  const needBase = specs.some((s) => s.mode !== 'iter' || s.kind === 'median' || s.allTable) || needIter;
  const letters = needIter || specs.some((s) => s.mode === 'sumAG') ? 'ABCDEFGHI'.split('') : [];
  const groups = {};
  for (const L of letters) groups[L] = await pullGroup(year, survey, tableId + L, level);
  if (needBase) groups.base = await pullGroup(year, survey, tableId, level);
  const allTable = specs.find((s) => s.allTable)?.allTable;
  if (allTable) groups.allBase = await pullGroup(year, survey, allTable, level);
  const published = Object.values(groups).filter((g) => g.status === 'ok').length;
  if (published === 0) bump(counts.notPublished, `${tableId}|${level}|${year}`);

  // provenance (once per table-year): letters + resolved lines/labels
  const pk = `${tableId}|${survey}|${year}`;
  if (!prov.letters[pk] && needIter) prov.letters[pk] = await checkLetters(year, survey, tableId);
  const labelsBase = (await groupLabels(year, survey, needIter ? tableId + 'H' : tableId)) || (await groupLabels(year, survey, tableId)) || (await groupLabels(year, survey, tableId + 'B'));
  if (!labelsBase) {
    bump(counts.notPublished, `${tableId}|${level}|${year}|no_metadata`);
    for (const spec0 of specs) { const n = (served.get(spec0.id) || []).filter((r) => specsFor(spec0.id, r.race) === spec0).length; if (n) bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|served_but_spec_unresolved`, n); }
    return;
  }
  const labelsAll = allTable ? await groupLabels(year, survey, allTable) : null;
  const labelsPlainBase = needIter ? await groupLabels(year, survey, tableId) : null;
  const ctx = { baseCompat: (sp) => !!labelsPlainBase && linesOf(sp).every((n) => labelsBase[n] !== undefined && labelsBase[n] === labelsPlainBase[n]) };

  for (const spec0 of specs) {
    const rows = served.get(spec0.id) || [];
    const labels = labelsBase;
    let spec = resolveSpec(spec0, labels);
    if (!spec) { bump(counts.specUnresolved, `${spec0.id}|${year}`); { const n = rows.filter((r) => specsFor(spec0.id, r.race) === spec0).length; if (n) bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|served_but_spec_unresolved`, n); } continue; }
    if (spec0.allTable && labelsAll) { const sAll = resolveSpec(spec0, labelsAll); spec = { ...spec, _allSpec: sAll }; }
    const hf = hintFailures(spec0, labels);
    const pkey = `${spec0.id}|${spec0.table}|${spec0.mode}|${survey}`;
    if (!prov.specs[pkey]) prov.specs[pkey] = { id: spec0.id, family: spec0.family, table: spec0.table, mode: spec0.mode, kind: spec0.kind, years: {} };
    if (!prov.specs[pkey].years[year]) {
      const lab = (xs) => (xs || []).map((n) => ({ line: n, label: labels[n] ?? null }));
      prov.specs[pkey].years[year] = { num: lab(spec.num), den: lab(spec.den), denMinus: lab(spec.denMinus), vars: lab(spec.vars), var: spec.var ? lab([spec.var]) : undefined, hintFailures: hf };
    }
    if (hf.length) prov.hintFailures.push({ id: spec0.id, table: spec0.table, year, failures: hf });

    const wantRace = (r) => (r === 'all' ? spec0.mode !== 'iter' || true : spec0.mode === 'iter');
    const seen = new Set();
    const byKey = new Map();
    for (const r of rows) {
      // choose the spec that owns this (id, race): 'all' rows -> an 'all'/'sumAG' spec if one exists for the id, else the iter spec; other races -> iter
      const owner = specsFor(spec0.id, r.race);
      if (owner !== spec0) continue;
      const k = `${r.gid}|${r.race}`;
      (byKey.get(k) ?? byKey.set(k, []).get(k)).push(r);
    }

    for (const [k, dup] of byKey) {
      const [gidServed, race] = k.split('|');
      let gidApi = gidServed;
      if (level === 'place') {
        const b = bridge.byGid.get(gidServed);
        if (!b) { bump(counts.unmappedPlaces, gidServed); continue; }
        gidApi = b.place_fips;
        // Census recodes some place FIPS between vintages (e.g. Inland CDP 3124055 in 2010, 3124005 from 2020): when the bridge id is absent from
        // this vintage, resolve by the API's own place NAME (the pipeline keys rows by the vintage's name). Counted, never silent.
        if (!groupsHaveGid(groups, gidApi)) {
          const alt = nameMapFor(groups).get(b.name);
          if (alt && alt.length === 1) { gidApi = alt[0]; bump(counts.placeIdRecoded, `${b.place_fips}->${alt[0]}|${year}`); }
        }
      }
      const tv = truthVars(spec, race, gidApi, groups, ctx);
            let apiRes = null; let apiNull = false;
      if (tv) {
        const useSpec = tv.specOverride ?? (tv.source === 'allBase' && spec._allSpec ? spec._allSpec : spec);
        apiRes = evaluate(useSpec, tv.vars);
        if (apiRes && apiRes.zeroDen) { apiRes = { value: null, zeroDen: true }; }
      }
      // sentinel in a needed cell
      let sentinelApi = false;
      if (tv && !apiRes) {
        const lines = linesOf(spec);
        sentinelApi = lines.some((n) => tv.vars[n] && (tv.vars[n].Esentinel !== undefined));
      }
      const api = {
        value: apiRes && apiRes.value !== undefined ? apiRes.value : null, moe: apiRes?.moe ?? null, den: apiRes?.den ?? null, kind: spec0.kind,
        coded: apiRes?.coded ?? null, tolAbs: spec0.kind === 'ratio' || spec0.unit === 'index' ? 0.00051 : undefined, suppressByRule: suppressRule(spec0, apiRes), sentinel: sentinelApi,
      };
      const groupGone = !tv;   // the API does not publish this geography/group for this vintage

      // primary served row (first; duplicates are checked below)
      const first = dup[0];
      let served1 = { value: first.value, suppressed: first.s > 0, reason: first.why };
      // alternatives for diagnosis (other races, White alone incl. Hispanic)
      const alts = [];
      if (api.value !== null || first.value !== null) {
        if (race !== 'all' && spec0.mode === 'iter') {
          for (const L of 'ABCDEFGHI') {
            if (LETTER_TO_RACE[L] === race) continue;
            const r2 = rowsOf(groups[L]).get(gidApi);
            if (!r2) continue;
            const e2 = evaluate(spec, r2.vars);
            if (e2 && e2.value !== undefined) alts.push({ label: L === 'A' ? (race === 'white' ? 'white_alone_incl_hispanic' : 'race:white_alone') : `race:${LETTER_TO_RACE[L]}`, value: e2.value });
          }
        }
      }
      let verdict;
      if (groupGone && first.value !== null) verdict = { status: 'mismatch', root_cause: 'served_value_but_api_has_no_estimate', severity: 'critical', abs_diff: null, rel_diff: null, note: 'api does not publish this geography/group in this vintage' };
      else if (groupGone) verdict = { status: 'match', root_cause: 'match', severity: 'info' };
      else verdict = classify({ served: served1, api, alts });
      verdict.api = api;

      // duplicates
      if (dup.length > 1) {
        const vals = dup.map((d) => d.value).filter((v) => v !== null);
        if (vals.length > 1 && Math.max(...vals) - Math.min(...vals) > 0.0051) {
          writeLedger({ spec: spec0, level, gid: gidServed, race, year, served: first.value, api, v: { status: 'mismatch', root_cause: 'duplicate_rows_disagree_merge_dedup', severity: 'high', abs_diff: Math.max(...vals) - Math.min(...vals), rel_diff: null, note: `${dup.length} rows: ${vals.join(' / ')} (files: ${[...new Set(dup.map((d) => d.src))].join(', ')})` }, src: dup.map((d) => d.src).join('|') });
        }
        bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|duplicate_key`, dup.length - 1);
      }

      // aggregation check: the all-race value built by summing race tables A..G must equal the Census all-race base table whenever the layouts match
      if (race === 'all' && spec0.mode === 'iter' && tv && tv.source === 'sumAG' && spec0.kind !== 'median' && labelsPlainBase && rowsOf(groups.base).get(gidApi)) {
        const lines = linesOf(spec);
        if (lines.every((n) => labelsBase[n] !== undefined && labelsBase[n] === labelsPlainBase[n])) {
          const b = evaluate(spec, rowsOf(groups.base).get(gidApi).vars);
          if (b && b.value !== undefined && b.value !== null && api.value !== null && Math.abs(b.value - api.value) > 0.0051 + 1e-9) {
            const dd = Math.abs(b.value - api.value);
            bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|_agg_diff`);
            writeLedger({ spec: spec0, level, gid: gidServed, race, year, served: first.value, api: { value: b.value, moe: b.moe }, v: { status: 'mismatch', root_cause: 'derived_aggregate_not_equal_to_api_value', severity: dd > 1 ? 'high' : 'medium', abs_diff: dd, rel_diff: b.value ? dd / Math.abs(b.value) : null, note: `sum of race tables A..G = ${api.value.toFixed(4)} but all-race base table ${tableId} = ${b.value.toFixed(4)}` }, src: first.src });
          }
        }
      }
      bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|${verdict.status}`);
      bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|_n`);
      if (first.moe !== null && api.moe !== null && api.value !== null && first.value !== null) {
        const d = Math.abs(first.moe - api.moe);
        if (d > 0.05 && d / Math.max(api.moe, 1e-9) > 0.05) bump(counts.moeOff, `${tv && tv.source === 'sumAG' ? 'ALL_RACE_SUM_OF_TABLES|' : ''}${spec0.id}|${level}|${year}`);   // all-race MOE built by quadrature from the race tables differs from the Census base-table MOE: reported separately
      }
      if (EMIT_MOE && first.value !== null && first.s === 0) {   // moe re-pull (moe-repull.mjs): a reconciled cell whose served row has no moe gets the API's estimate + margin of error as a staged patch
        let okv = verdict.status === 'match' || verdict.status === 'rounding';
        // the legacy files label either of two valid White definitions 'white': White alone (iteration A, includes Hispanic) or White alone, not Hispanic (H, the keeper's). A cell is reconciled when its value equals EITHER;
        // the letter is recorded (white_definition) so the definition is never silent.
        let whiteDef = null; let apiW = null;
        if (race === 'white' && spec0.mode === 'iter') {
          const res = {}; const vals = {};
          for (const L of ['H', 'A']) { const rec = rowsOf(groups[L]).get(gidApi); res[L] = rec ? evaluate(spec, rec.vars) : null; vals[L] = res[L] && res[L].value !== undefined ? res[L].value : null; }
          whiteDef = whiteDefinition(first.value, vals);   // lib/white.mjs: H or A (or both), never another letter; recorded on every white cell
          if (whiteDef) { okv = true; apiW = res[whiteDef === 'A' ? 'A' : 'H']; }
        }
        if (first.moe !== null && first.moe !== undefined) bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|moe_already`);
        else if (!okv) { bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|moe_not_patched_${verdict.status}`); fs.appendFileSync(notPatchedFile, JSON.stringify({ indicator_id: spec0.id, geo_level: level, geo_id: gidServed, year: Number(first.extra?.y ?? year), year_key: year, race, served_value: first.value, api_value: api.value, root_cause: verdict.root_cause, status: verdict.status, source_file: first.src, table: spec0.table, survey }) + '\n'); }
        else if (!(apiW ? Number.isFinite(apiW.moe) : (api.moe !== null && api.moe !== undefined && Number.isFinite(api.moe)))) bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|moe_api_null`);
        else {
          bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|moe_patched`);
          // moe_basis: published = the table's own M value (medians, single-line counts); handbook_derived = proportion / ratio / multi-line sum built from published M values with the ACS handbook formulas
          //   (approximate: ignores the covariance between cells); quadrature_approx = an all-race value built by summing the race-ALONE tables A..G (a partition: mutually exclusive, together exhaustive;
          //   H = White non-Hispanic and I = Hispanic overlap A..G and are never summed) with root-sum-of-squares, only when no all-race base table of the same layout exists. Never presented as published.
          const useSpec2 = tv?.specOverride ?? spec;
          let moeOut = apiW ? apiW.moe : api.moe; let numOut = apiW ? (apiW.num ?? null) : (apiRes?.num ?? null); let denOut = apiW ? (apiW.den ?? null) : (apiRes?.den ?? null); let basis;
          const derived = !(useSpec2.kind === 'median' || (useSpec2.kind === 'count' && (useSpec2.vars || []).length === 1));
          basis = derived ? 'handbook_derived' : 'published';
          if (tv && tv.source === 'sumAG') {
            const b = rowsOf(groups.base).get(gidApi);
            const bv = b && ctx.baseCompat && ctx.baseCompat(spec) ? evaluate(spec, b.vars) : null;
            if (bv && bv.value !== undefined && bv.value !== null && api.value !== null && Math.abs(bv.value - api.value) <= 1e-6 * Math.max(1, Math.abs(api.value)) && Number.isFinite(bv.moe)) {
              moeOut = bv.moe; numOut = bv.num ?? numOut; denOut = bv.den ?? denOut; bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|moe_from_base_table`);
            } else { basis = 'quadrature_approx'; bump(counts.cells, `${spec0.family}|${spec0.id}|${level}|${year}|moe_quadrature_approx`); }
          }
          fs.appendFileSync(moeFile, JSON.stringify({ series: spec0.id, level, gid: gidServed, year: first.extra?.y ?? year, year_key: year, race, value: first.value, api_value: apiW ? apiW.value : api.value, moe: moeOut, moe_level: 90, num: numOut, den: denOut, moe_basis: basis, white_definition: whiteDef, truth: tv ? tv.source : null, status: verdict.status, table: spec0.table, survey, family: spec0.family, src: first.src }) + '\n');
        }
      }
      if (LEDGER_STATUS.has(verdict.status)) writeLedger({ spec: spec0, level, gid: gidServed, race, year, served: first.value, api, v: verdict, src: first.src });
      seen.add(`${gidApi}|${race}`);
    }

    // API cells that are not served (coverage)
    const races = spec0.mode === 'iter' ? [...Object.values(LETTER_TO_RACE), ...(specsFor(spec0.id, 'all') === spec0 ? ['all'] : [])] : ['all'];   // 'all' rows owned by a sibling all-race spec are counted there
    const gids = new Set();
    for (const g of Object.values(groups)) if (g.status === 'ok') for (const k2 of g.rows.keys()) gids.add(k2);
    let missing = 0;
    for (const gid of gids) for (const race of races) {
      const kk = `${gid}|${race}`;
      if (seen.has(kk)) continue;
      const tv = truthVars(spec, race, gid, groups, ctx);
      if (!tv) continue;
      const res = evaluate(tv.specOverride ?? spec, tv.vars);
      if (res && res.value !== undefined && res.value !== null && !suppressRule(spec0, res)) {
        missing++;
        bump(counts.coverageByRace, `${spec0.id}|${level}|${race}`);
        const sk = `${spec0.id}|${level}|${year}`;
        const arr = (counts.coverageSamples[sk] ??= []);
        if (arr.length < 3) arr.push(`${gid}|${race}|${res.value.toFixed ? res.value.toFixed(2) : res.value}`);
      }
    }
    if (missing) bump(counts.coverageMissing, `${spec0.id}|${level}|${year}`, missing);
  }
}

const specIndex = new Map();
for (const s of specsAll) { const a = specIndex.get(s.id) ?? []; a.push(s); specIndex.set(s.id, a); }
function specsFor(id, race) {
  const a = specIndex.get(id) || [];
  if (race === 'all') return a.find((s) => s.mode === 'all' || s.mode === 'sumAG') || a.find((s) => s.mode === 'iter') || null;
  return a.find((s) => s.mode === 'iter') || null;
}

function writeLedger({ spec, level, gid, race, year, served, api, v, src }) {
  const rec = {
    series_id: `${spec.family}:${spec.table}:${spec.mode}`, indicator_id: spec.id, geo_level: level, geo_id: gid, race, year: Number(year),
    served_value: served, api_value: api.value, api_moe: api.moe, abs_diff: v.abs_diff, rel_diff: v.rel_diff, root_cause: v.root_cause, severity: v.severity,
    pipeline_step: PIPELINE_STEP[spec.family] || '', proposed_fix: FIX[v.root_cause] || '', note: v.note || '', source_file: src || '', status: v.status,
  };
  fs.appendFileSync(ledgerFile, JSON.stringify(rec) + '\n');
}

for (const level of LVLS) {
  const have = extractedYears(level, XTAG);
  const ys = (years ? have.filter((y) => years.includes(y)) : have);
  for (const year of ys) {
    if (DONE.has(`${level}|${year}`)) { console.log(`skip ${level} ${year} (done in an earlier run of this phase)`); continue; }
    const served = await loadExtract(level, year, XTAG);
    if (CHANGED) { const set = CHANGED[level]; for (const [id, arr] of served) { const f = set ? arr.filter((r) => set.has(r.gid)) : []; if (f.length) served.set(id, f); else served.delete(id); } }
    if (!served.size) continue;
    const byTable = new Map();
    for (const [id] of served) for (const s of specIndex.get(id) || []) { if (s.levels && !s.levels.includes(level)) continue; if (s.years && (Number(String(year).slice(-4)) < s.years[0] || Number(String(year).slice(-4)) > s.years[1])) continue; const tk = s.table + '|' + (s.survey || 'acs5'); const a = byTable.get(tk) ?? []; if (!a.includes(s)) a.push(s); byTable.set(tk, a); }
    for (const [tk, specs] of byTable) {
      const tableId = tk.split('|')[0];
      try { await compareTable(level, year, tableId, specs, served); }
      catch (e) { console.error(`ERROR ${tableId} ${level} ${year}: ${redact(e.message)}`); bump(counts.notPublished, `ERROR|${tableId}|${level}|${year}`); }
      clearMem();
    }
    fs.writeFileSync(countsFile, JSON.stringify(counts));
    fs.writeFileSync(provFile, JSON.stringify(prov));
    DONE.add(`${level}|${year}`); fs.writeFileSync(doneFile, JSON.stringify([...DONE]));
    console.log(`done ${level} ${year}  live=${stats.live} cached=${stats.cached} nf=${stats.notFound} retries=${stats.retries}  ${Math.round((Date.now() - t0) / 1000)}s`);
  }
}
fs.writeFileSync(countsFile, JSON.stringify(counts));
fs.writeFileSync(provFile, JSON.stringify(prov));
console.log('finished', Math.round((Date.now() - t0) / 1000), 's', JSON.stringify(stats));
perfEnd(OUT, arg('phase', 'acs'), { levels: LVLS.join(','), years: YEARS_ARG, changedOnly: flag('changed-only') });
