#!/usr/bin/env node
/**
 * Writes public/data/rei_inputs.json: EXACTLY what feeds the Racial Equity Index, rebuilt from the CURRENT indicator files
 * (never from a frozen snapshot of already-computed ratios, which is what v1 did: it read a copy of rei_scores.json saved
 * outside the repo, so no data correction could ever reach the score). Re-run this, then build-rei-scores.mjs, after every
 * data change.
 *
 *   node scripts/data-quality/build-rei-inputs.mjs
 *
 * One cell = geography x indicator x vintage. Every group value in a cell comes from the same year. Where several source
 * files carry the same cell, the registry's file order decides the value, a denominator is taken from whichever copy has
 * one, and a cell value flagged suppressed in ANY copy is treated as suppressed. Race comes from each row's primary label
 * (never from the numeric raceth code, which means different groups in different files). Method: rei-method.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ROOT, readJson } from './lib.mjs';
import os from 'node:os';
import { ACS_INDICATORS, readAcsGeo, shardFilesFor, reiCrosswalk, isPooledArea } from './rei-acs-shards.mjs';
import { hashFiles, storedHash, cost, wantsForce } from './rei-build-util.mjs';
import { createRequire } from 'node:module';
import { METHOD_VERSION, REFERENCE_RACE, COMPARISON_RACES, MIN_DENOMINATOR, MIN_GROUPS, MIN_INDICATORS, MIN_DOMAINS, MIN_VINTAGE_END, DENOMINATOR_POLICY, requireDenominatorFor, DOMAIN_MAP, raceOfLabel, scoreCell, writeFileRetry } from './rei-method.mjs';

/** The indicator ids the index may use (frozen list: changing it changes what the index means). Each must still pass the registry gate below. */
export const REI_INDICATORS = [
  'algebra1_enrollment', 'algebra2_enrollment', 'ap_enrollment', 'biology_enrollment', 'calculus_enrollment', 'chemistry_enrollment',
  'computer_science_enrollment', 'dual_enrollment', 'geometry_enrollment', 'physics_enrollment', 'sat_act',
  'expulsion_rate', 'grade_retention', 'iss_suspension', 'law_referral', 'oos_suspension_1', 'oos_suspension_multiple',
  'restraint_seclusion', 'school_arrest', 'specialed_oos_suspension',
  'mortgage_denial_rate', 'severe_housing_burden',
  // the legacy ACS ids homeownership_rate, poverty_rate, unemployment_rate, median_household_income, per_capita_income are SUPERSEDED by the shard series
  // below (same ACS tables, with margins of error, group populations and every vintage 2010-latest; the legacy unemployment White was White alone incl. Hispanic)
  ...ACS_INDICATORS,
  'current_smoking', 'diabetes_prevalence', 'fair_poor_health', 'heart_disease', 'homicide', 'infant_mortality', 'no_personal_doctor',
  'no_physical_activity', 'obesity_prevalence', 'poor_mental_health', 'stroke', 'suicide', 'unintentional_injury', 'uninsured_rate',
  'arrest_given_stop', 'arrest_given_stop_jailed', 'jail_rate', 'jail_rate_vera', 'juvenile_placement_rate', 'juvenile_placement_rate_ojjdp', 'search_rate',
];
export const SOURCE_FILES = [
  'geo_indicators_county_allrace', 'geo_indicators_economics_r1_allrace', 'geo_indicators_education_r1_allrace', 'geo_indicators_education_allrace_v2',
  'geo_indicators_fold_education', 'geo_indicators_fold_health', 'geo_indicators_fold_housing', 'geo_indicators_fold_criminal_justice',
  'geo_indicators_health_chronic_allrace', 'geo_indicators_health_r1_allrace', 'geo_indicators_social_justice_r1_allrace',
  // geo_indicators_city / geo_city_data (the 115-city v1 source) are no longer read: places and ZIP codes come from their shards below, with margins of error and group populations
];
/**
 * Indicators held OUT of the index until their race comparison is valid (evidence in rei-held.md of the stat-rei report). A held id is listed in
 * rei_inputs.json `heldIndicators` with its reason; removing it from this map puts it back in.
 */
export const HELD = {
  heart_disease: 'crude death rate (deaths / person-years, registry: 16.9k deaths over 7.51M person-years), not age-adjusted: Hispanic 27.3 vs White 224.7 per 100,000 reflects age structure, not health',
  stroke: 'crude death rate, not age-adjusted (same source and construction as heart_disease)',
  suicide: 'crude death rate, not age-adjusted (same source and construction as heart_disease)',
  unintentional_injury: 'crude death rate, not age-adjusted (same source and construction as heart_disease)',
  homicide: 'crude death rate, not age-adjusted (same source and construction as heart_disease)',
  no_personal_doctor: 'registry F108: r1 values not comparable with BRFSS, under review until re-pulled (Asian 91.2 vs White 14.4)',
  no_physical_activity: 'registry F108: r1 values not comparable with BRFSS, under review until re-pulled',
  current_smoking: 'registry F108: r1 values not comparable with BRFSS, under review until re-pulled',
  diabetes_prevalence: 'state values 70-92 percent for adults is implausible for a prevalence (about 10 percent in BRFSS/PLACES): the series looks like a complement or another measure; unverified',
  poor_mental_health: 'stat-apidata: not the BRFSS 14+ days definition (2023 rows 59-67, 2025 White 28.86); the verified alternative brfss.14_days_mental_health_not_good_past_30 is a different id and is not wired into the index',
  juvenile_placement_rate: 'stat-apidata: unverifiable (no API, no lineage); disagrees about 20x with juvenile_placement_rate_ojjdp (Black 50.42 vs 1029 per 100,000), so the two cannot both be right',
  juvenile_placement_rate_ojjdp: 'stat-apidata: unverifiable (OJJDP EZACJRP has no API); disagrees about 20x with juvenile_placement_rate',
  uninsured_rate: 'source not identifiable in the registry (basis unverified); Latino 48.9 percent and a 2020 vintage are not corroborated by ACS S2701',
};
/**
 * Where the White reference is known to be on a different basis than the other ACS indicators (stat-census, api.census.gov, Nebraska 2022):
 * homeownership and poverty use White alone NOT Hispanic (iteration H: 70.76, 8.30); unemployment uses White alone INCLUDING Hispanic (C23002A: 2.6059, vs 2.5469 for NH).
 * Recorded per indicator so the basis is never implied to be uniform; the effect on a parity score is small (about 2 percent of the White rate).
 */
const REFERENCE_BASIS_NOTE = {
  unemployment_rate: 'White alone, INCLUDING Hispanic (ACS C23002A); the other ACS indicators in the index use White alone non-Hispanic (iteration H)',
};
const UNITS_NOT_COMPARABLE = ['count', 'ratio', 'index', 'zscore', 'quintile', 'percentile', 'percent_change'];

export function geoIdOf(r) {
  for (const k of ['geography_id', 'geo_id', 'geo_code_long']) {
    const v = r[k];
    if (v == null || v === '') continue;
    const s = String(v).trim();
    if (s === '31' || /^31\d{3}$/.test(s)) return { id: s, type: s === '31' ? 'state' : 'county' };
    if (/^city:/i.test(s)) return { id: s.replace(/^city:/i, '').trim(), type: 'city' };
  }
  const lvl = String(r.geography_level ?? r.geo_type ?? '').toLowerCase();
  if (lvl === 'city') { const n = r.geography_name ?? r.geo_id; return n ? { id: String(n).replace(/^city:/i, '').trim(), type: 'city' } : null; }
  return null;
}
export const raceLabelOf = (r) => r.race_group ?? r.race_name ?? r.race_label ?? r.raceth_label;

/** sort key for a vintage label: [end year, span years] ('2018-2022' -> [2022,5], '2023-24' -> [2024,2], '2022' -> [2022,1]) */
export function yearKey(y) {
  const s = String(y);
  const m = s.match(/^(\d{4})-(\d{2,4})$/);
  if (m) { const a = +m[1]; const b = m[2].length === 2 ? Math.floor(a / 100) * 100 + +m[2] : +m[2]; return [b, b - a + 1]; }
  const n = parseInt(s, 10);
  return [Number.isFinite(n) ? n : 0, 1];
}
const cmpYearDesc = (a, b) => { const x = yearKey(a), y = yearKey(b); return y[0] - x[0] || y[1] - x[1]; };

/** the site's reliability standard (lib/reliability.ts, single implementation): bundled from the TypeScript at run time, as scripts/audits/reliability/audit.mjs does */
function loadReliability() {
  const req = createRequire(import.meta.url);
  const out = path.join(os.tmpdir(), `rei-reliability-${process.pid}.cjs`);
  req('esbuild').buildSync({ entryPoints: [path.join(ROOT, 'lib', 'reliability.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent' });
  const mod = req(out);
  try { fs.unlinkSync(out); } catch { /* ignore */ }
  return mod;
}

async function main() {
  const t0 = Date.now();
  const REL = loadReliability();
  const reg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators;
  const crosswalk = reiCrosswalk(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'geo_crosswalk.json'), 'utf8')));
  const placeName = new Map(crosswalk.filter((g) => g.geography_type === 'place').map((g) => [g.geography_id, g.name.replace(/, NE$/, '')]));
  const zctaName = new Map(crosswalk.filter((g) => g.geography_type === 'zcta').map((g) => [g.geography_id, g.name]));
  const countyName = new Map(crosswalk.filter((g) => g.geography_type === 'county').map((g) => [g.geography_id, g.name.replace(/, NE$/, '')]));
  // REI_INPUT_GEOS=31,31055 limits the (slow) ACS shard reading to those geographies: the tests use it to check reproducibility without reading 1,200 shards
  const onlyGeos = process.env.REI_INPUT_GEOS ? new Set(process.env.REI_INPUT_GEOS.split(',')) : null;
  const outDir = process.env.REI_OUT_DIR ?? DATA_DIR;
  // incremental: skip the whole run when nothing it reads has changed since the output was written (content hash; --force or REI_FORCE=1 overrides)
  const shardFiles = [['state', '31'], ...[...countyName.keys()].map((c) => ['county', c]), ...[...placeName.keys()].map((c) => ['place', c]), ...[...zctaName.keys()].map((c) => ['zcta', c])].flatMap(([t, i]) => shardFilesFor(DATA_DIR, t, i));
  const inputHash = hashFiles([
    ...SOURCE_FILES.map((f) => path.join(DATA_DIR, f + '.json')), path.join(DATA_DIR, 'indicator_registry.json'), path.join(DATA_DIR, 'geo_crosswalk.json'), ...shardFiles,
    ...['rei-method.mjs', 'build-rei-inputs.mjs', 'rei-acs-shards.mjs', 'rei-build-util.mjs'].map((f) => path.join(ROOT, 'scripts', 'data-quality', f)), path.join(ROOT, 'lib', 'reliability.ts'), path.join(ROOT, 'lib', 'data-standard-constants.json'),
  ]);
  if (process.argv.includes('--hash-only')) { console.log(JSON.stringify({ inputHash })); return; }
  if (!onlyGeos && !wantsForce() && storedHash(path.join(outDir, 'rei_inputs.json')) === inputHash) { console.log(JSON.stringify({ upToDate: true, inputHash, ...cost('rei_inputs (skipped, hash unchanged)', t0) })); return; }

  const indicators = {}; const excluded = {};
  for (const id of REI_INDICATORS) {
    const m = reg[id];
    let why = null;
    if (HELD[id]) why = 'held: ' + HELD[id];
    else if (!m) why = 'not in the indicator registry';
    else if (isPooledArea(m)) why = 'registry: pooled area series, never an input';
    else if (m.comparableAcrossRaces !== true) why = 'registry: not comparable across race groups';
    else if (m.composition || m.hidden) why = 'registry: composition or hidden';
    else if (UNITS_NOT_COMPARABLE.includes(m.unit)) why = `unit ${m.unit} is not a rate or level`;
    else if (m.direction !== 'higher_better' && m.direction !== 'lower_better') why = `registry direction is ${m.direction ?? 'missing'}`;
    else if (!DOMAIN_MAP[m.domain]) why = `domain ${m.domain} has no REI domain`;
    if (why) { excluded[id] = why; continue; }
    indicators[id] = { label: m.label ?? id, registryDomain: m.domain, domain: DOMAIN_MAP[m.domain], unit: m.unit, direction: m.direction, raceBasis: m.race_basis ?? null, referenceBasis: REFERENCE_BASIS_NOTE[id] ?? `White as defined by the source (registry race basis: ${m.race_basis ?? 'unverified'})`, files: m.files ?? [] };
  }
  /** the legacy-file ids above are read from SOURCE_FILES, the ACS ids from the shards (see below) */
  const filePriority = (id) => { const f = (reg[id]?.files ?? []).map((x) => x.replace(/\.json$/, '')); return (file) => { const i = f.indexOf(file); return i < 0 ? 99 : i; }; };

  // cell store: geo -> indicator -> year -> race -> merged {v, n, supp, file, prio}
  const store = new Map();
  const diag = { unmappedLabels: {}, conflicts: 0, conflictExamples: [], sources: [] };
  for (const f of SOURCE_FILES) {
    const j = readJson(path.join(DATA_DIR, f + '.json')).json;
    const rows = Array.isArray(j) ? j : (j.rows ?? j.data ?? []);
    let used = 0;
    for (const r of rows) {
      const ind = r.indicator_id;
      if (!indicators[ind]) continue;
      const g = geoIdOf(r); if (!g) continue;
      const race = raceOfLabel(raceLabelOf(r));
      if (race == null) { const k = String(raceLabelOf(r)); diag.unmappedLabels[k] = (diag.unmappedLabels[k] ?? 0) + 1; continue; }
      if (race !== REFERENCE_RACE && !COMPARISON_RACES.includes(race)) continue;
      const supp = !!r.suppressed || r.value == null;
      const n = Number.isFinite(r.denominator) ? r.denominator : null;
      const key = g.type + '|' + g.id;
      const byInd = store.get(key) ?? { id: g.id, type: g.type, inds: new Map() }; store.set(key, byInd);
      const byYear = byInd.inds.get(ind) ?? new Map(); byInd.inds.set(ind, byYear);
      const y = String(r.year);
      const byRace = byYear.get(y) ?? new Map(); byYear.set(y, byRace);
      const prio = filePriority(ind)(f);
      const v = r.value == null ? null : +r.value;
      const copies = byRace.get(race) ?? []; byRace.set(race, copies);
      copies.push({ v, n, supp, file: f, prio });
      used++;
    }
    diag.sources.push({ file: f + '.json', rows: rows.length, usedRows: used });
  }

  // ACS 5-year race series from the shards (state + 93 counties): every vintage 2010-latest enters the store; the usual newest-vintage-that-scores rule picks one.
  // Value = published estimate, n = group population (ACS B01001 by race, same geography and year), m = published 90 percent margin of error.
  {
    let used = 0;
    const geoList = [['state', '31'], ...[...countyName.keys()].map((cid) => ['county', cid]), ...[...placeName.keys()].map((pid) => ['place', pid]), ...[...zctaName.keys()].map((zid) => ['zcta', zid])].filter(([, gid]) => !onlyGeos || onlyGeos.has(gid));
    for (const [type, gid] of geoList) {
      const sh = readAcsGeo(DATA_DIR, type, gid, diag); if (!sh) continue;
      const key = type + '|' + gid; const byInd = store.get(key) ?? { id: gid, type, inds: new Map() }; store.set(key, byInd);
      for (const [ind, byYear] of Object.entries(sh)) {
        if (!indicators[ind]) continue;
        const iy = byInd.inds.get(ind) ?? new Map(); byInd.inds.set(ind, iy);
        for (const [year, byRace] of Object.entries(byYear)) {
          const label = `${+year - 4}-${year}`; const br = iy.get(label) ?? new Map(); iy.set(label, br);
          for (const [race, c] of Object.entries(byRace)) { const list = br.get(race) ?? []; br.set(race, list); list.push({ v: c.v, n: c.pop ?? null, m: c.moe ?? null, supp: false, file: 'acs_shards', prio: 0 }); used++; }
        }
      }
    }
    diag.sources.push({ file: 'geo_shards/<state|county|place|zcta> ACS 5-year race series', rows: used, usedRows: used });
  }

  /** one value per (cell, race): the registry-first copy supplies the value; another copy lends its denominator only when it AGREES with that value (within 1%): a disagreeing copy measures a different population (for example r1 "Mixed/other" vs CRDC "Multiracial NH"), so its n is not borrowed. A copy flagged suppressed always lends the flag (the conservative direction). */
  function resolveCopies(copies, ctx) {
    const usable = copies.filter((c) => c.v != null).sort((x, y) => x.prio - y.prio);
    if (!usable.length) return { v: null, n: null, supp: true, file: copies[0].file };
    const p = { ...usable[0] };
    for (const c of copies) {
      if (c === usable[0]) continue;
      const agree = c.v != null && Math.abs(c.v - p.v) <= 0.01 * Math.max(Math.abs(c.v), Math.abs(p.v), 1e-9);
      // a copy flagged suppressed carries a placeholder value (0), so it cannot 'agree': its flag is still lent (the conservative direction)
      if (c.supp) { p.supp = true; continue; }
      if (c.v != null && !agree) { diag.conflicts++; if (diag.conflictExamples.length < 25) diag.conflictExamples.push({ ...ctx, a: [p.file, p.v], b: [c.file, c.v] }); continue; }
      if (p.n == null && c.n != null) p.n = c.n;
    }
    return p;
  }

  const geos = {}; const diagnostics = { cellsKept: 0, cellsBelowMinimum: 0 };
  for (const { id, type, inds } of store.values()) {
    if (type === 'county' && !countyName.has(id)) continue;
    const cells = {};
    for (const [ind, byYear] of inds) {
      const years = [...byYear.keys()].sort(cmpYearDesc);
      let pick = null, first = null;
      for (const y of years) {
        if (yearKey(y)[0] < MIN_VINTAGE_END) continue;
        const byRace = byYear.get(y);
        const ctx = { geo: type + '|' + id, ind, year: y };
        const wc = byRace.get(REFERENCE_RACE);
        if (!wc) continue;
        const lvl = type === 'city' ? 'place' : type; const ireg = reg[ind]; const fam = REL.inferSourceFamily(ireg?.source ?? null);
        const flag = (c, race) => { // the standard's verdict: derived === false -> `u` (kept in the file so the reason is visible)
          if (c.s || c.v == null) return c;
          const res = REL.classifyReliability({ value: c.v, moe: c.m ?? null, unit: ireg?.unit, source_family: fam, geography_level: lvl, race, year: y, n_denominator: c.m != null ? null : (c.n ?? null), group_population: c.n ?? null, suppressed: false });
          if (!REL.usagePolicy(res, { level: lvl, unit: ireg?.unit, race }).derived) c.u = res.status;
          return c;
        };
        const cell = { year: y, ref: flag(toCell(resolveCopies(wc, { ...ctx, race: REFERENCE_RACE })), REFERENCE_RACE), groups: {} };
        for (const race of COMPARISON_RACES) { const gc = byRace.get(race); if (gc) cell.groups[race] = flag(toCell(resolveCopies(gc, { ...ctx, race })), race); }
        first ??= cell;
        if (scoreCell(cell, indicators[ind].direction, { requireDenominator: requireDenominatorFor(type) }).ok) { pick = cell; break; }
      }
      const cell = pick ?? first;
      if (!cell) continue;
      cell.sources = [...new Set([cell.ref, ...Object.values(cell.groups)].map((g) => g.f))].sort();
      for (const g of [cell.ref, ...Object.values(cell.groups)]) delete g.f;
      cells[ind] = cell;
      diagnostics[pick ? 'cellsKept' : 'cellsBelowMinimum']++;
    }
    if (!Object.keys(cells).length) continue;
    geos[id] = { type, name: type === 'state' ? 'Nebraska' : type === 'county' ? countyName.get(id) : type === 'place' ? (placeName.get(id) ?? id) : type === 'zcta' ? (zctaName.get(id) ?? id) : id, cells };
  }
  function toCell(g) { const o = { v: g.v == null ? null : g.v, f: g.file }; if (g.n != null) o.n = g.n; if (g.m != null) o.m = g.m; if (g.supp) o.s = 1; return o; }

  const doc = {
    schemaVersion: 2, generatedBy: 'scripts/data-quality/build-rei-inputs.mjs', methodVersion: METHOD_VERSION, inputHash,
    definition: {
      reference: 'White value in the same geography, indicator and year (as the source defines White; see each indicator\'s referenceBasis)',
      comparisonGroups: COMPARISON_RACES, direction: 'applied: higher_better -> v/R, lower_better -> R/v, parity = 100 * min(1, that)',
      thresholds: { MIN_DENOMINATOR, MIN_GROUPS, MIN_INDICATORS, MIN_DOMAINS, MIN_VINTAGE_END },
      denominatorPolicy: DENOMINATOR_POLICY,
      cell: 'v = group value, n = denominator where a source copy publishes one, s = 1 when any source copy flags the value suppressed, m = published 90 percent margin of error (ACS shard series), u = the reliability standard (lib/reliability.ts) forbids deriving from it (its status), f = source file the value came from',
    },
    indicators, heldIndicators: excluded, diagnostics: { ...diagnostics, ...diag, geographies: Object.keys(geos).length },
    geos,
  };
  fs.mkdirSync(outDir, { recursive: true });
  await writeFileRetry(fs, path.join(outDir, 'rei_inputs.json'), JSON.stringify(doc) + '\n');
  const byType = {}; for (const g of Object.values(geos)) byType[g.type] = (byType[g.type] ?? 0) + 1;
  console.log(JSON.stringify({ cost: cost('rei_inputs', t0), indicators: Object.keys(indicators).length, excluded, geographies: byType, ...diagnostics, conflicts: diag.conflicts, unmappedLabels: Object.keys(diag.unmappedLabels).length }, null, 1));
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('build-rei-inputs.mjs')) main();
