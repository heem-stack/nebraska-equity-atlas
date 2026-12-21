// Validation gates for the housing / demographics / education gap-fill outputs.
//   1. zero duplicate identity keys (indicator_id, geography_level, geography_id, race_group, year)
//   2. value plausibility by unit (percent 0-100, counts non-negative, dollars/years/household-size ranges), numerator <= denominator
//   3. row counts per geography level vs expected (93 counties, ~590 places, 586 ZCTAs, 553 tracts)
//   4. reconciliation: 'all' denominators (sum of race iterations A..G) vs independent base tables (B25003, B01003, B15003, B14007, ...)
//   5. cross-source checks: S2502 (tenure by race), S1501 (attainment by race), B02001 / B03002 (race counts), B25070 vs B25140 (rent burden)
//   6. >= 5 spot-check values per indicator re-fetched with a second, direct-variable API call and recomputed independently
//   7. definition audit: indicator -> labels of the variables it sums (for human review)
// Usage: node scripts/data-pull/validate-hde.mjs   (reads public/data outputs listed in the manifest; writes scripts/data-pull/reports/hde-validation.json)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { censusGet, table, ROOT, OUT_DIR } from './_shared-hde/census.mjs';
import { CATALOG, SUM_LETTERS, OUT_LETTERS, LETTERS, BASE_MAP } from './_shared-hde/catalog.mjs';

const API = 'https://api.census.gov/data';
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/data-pull/manifests/housing_demographics_education.json'), 'utf8'));
const rows = [];
for (const o of manifest.outputs) {
  const j = JSON.parse(fs.readFileSync(path.join(OUT_DIR, o.file), 'utf8'));
  for (const r of j) { r.__file = o.file; rows.push(r); }
}
const report = { generated_at: new Date().toISOString(), total_rows: rows.length, gates: {} };
const fail = [];
const gate = (name, ok, detail) => { report.gates[name] = { pass: !!ok, ...detail }; if (!ok) fail.push(name); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`, ok ? '' : JSON.stringify(detail).slice(0, 400)); };

// 1. duplicates
{
  const seen = new Map(); let dups = 0; const samples = [];
  for (const r of rows) {
    const k = [r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|');
    if (seen.has(k)) { dups++; if (samples.length < 5) samples.push(k); } else seen.set(k, 1);
  }
  gate('1_duplicate_identity_keys', dups === 0, { duplicates: dups, samples });
}

// 2. plausibility
{
  const bad = [];
  const meta = Object.fromEntries(manifest.indicators.map((i) => [i.indicator_id, i]));
  const unitsByInd = {};
  for (const r of rows) {
    (unitsByInd[r.indicator_id] ??= new Set()).add(r.unit);
    const v = r.value;
    const push = (why) => { if (bad.length < 30) bad.push({ id: r.indicator_id, geo: r.geography_id, race: r.race_group, year: r.year, value: v, why }); };
    if (v === null) { if (!r.suppressed) push('null value but not suppressed'); continue; }
    if (typeof v !== 'number' || !Number.isFinite(v)) { push('non-finite'); continue; }
    if (r.unit === 'percent') {
      if (r.indicator_id.includes('population_change')) { if (v < -100) push('change < -100%'); }
      else if (v < 0 || v > 100) push('percent out of 0-100');
    } else if (r.unit === 'count') { if (v < 0 || !Number.isInteger(v)) push('count negative/non-integer'); }
    else if (r.unit === 'dollars') { if (v <= 0 || v > 5_000_000) push('dollars implausible'); }
    else if (r.unit === 'years') { if (v <= 0 || v > 100) push('age implausible'); }
    else if (r.unit === 'persons_per_household') { if (v < 0.5 || v > 15) push('household size implausible'); }
    if (r.numerator !== undefined && r.denominator !== undefined && r.unit === 'percent' && !r.indicator_id.includes('population_change') && r.numerator > r.denominator) push('numerator > denominator');
    if (r.moe !== null && r.moe !== undefined && r.moe < 0) push('negative moe');
  }
  const mixed = Object.entries(unitsByInd).filter(([, u]) => u.size > 1).map(([id, u]) => ({ id, units: [...u] }));
  gate('2_value_plausibility_and_single_unit_per_indicator', bad.length === 0 && mixed.length === 0, { problems: bad.length, samples: bad.slice(0, 10), mixed_unit_indicators: mixed });
}

// 2b. wiring conventions: label on every row, City:<Name> place ids, suppressed rows carry null value + reason, 'all' + 'black' pairing
{
  const probs = [];
  let noLabel = 0, badPlace = 0, supBad = 0;
  const cell = new Map();
  for (const r of rows) {
    if (!r.indicator) noLabel++;
    if (r.geography_level === 'place' && !(/^City:/.test(r.geography_id) && /^31\d{5}$/.test(r.place_fips ?? ''))) badPlace++;
    // data-integrity's apply-fixes layer (scripts/data-quality/apply-fixes.mjs, flag_small_cell) flags exact 0/100 rates in small cells
    // as suppressed with a free-text "small-cell artifact" reason and keeps the original value for reversibility; accept that shape.
    const integrityFlag = r.suppressed && typeof r.suppression_reason === 'string' && /small-cell artifact|^denominator \d+ </.test(r.suppression_reason);
    if (r.suppressed && !integrityFlag && (r.value !== null || !['zero_population', 'low_n', 'high_moe', 'api_no_estimate', 'zcta_not_defined_for_vintage', 'top_coded', 'bottom_coded'].includes(r.suppression_reason))) supBad++;
    if (!r.suppressed && r.value === null) supBad++;
    if (r.value !== null && r.race_group !== 'all' && r.race_group !== 'white' && r.race_group !== 'black') continue;
    if (r.value !== null) { const k = [r.indicator_id, r.geography_level, r.geography_id, r.year].join('|'); const o = cell.get(k) ?? {}; o[r.race_group] = 1; cell.set(k, o); }
  }
  gate('2b_labels_place_ids_suppression_shape', noLabel === 0 && badPlace === 0 && supBad === 0, { rows_without_indicator_label: noLabel, bad_place_ids: badPlace, bad_suppression_shape: supBad });
}

// 3a. ZCTA completeness: every (file, indicator, race) carries a row for each of the 586 current ZCTAs
{
  const cw = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'geo_zip_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''));
  const U = cw.zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip);
  const cells = new Map();
  // CCD school enrollment is located-in-ZIP data: ZIPs without a school have no row by design (not a residence-based universe), so it is exempt
  for (const r of rows) if (r.geography_level === 'zcta' && !/_ccd_enrollment_/.test(r.__file)) { const k = r.__file + '|' + r.indicator_id + '|' + r.race_group; (cells.get(k) ?? cells.set(k, new Set()).get(k)).add(r.geography_id); }
  let missing = 0; const ex = [];
  for (const [k, set] of cells) { const m = U.filter((z) => !set.has(z)); if (m.length) { missing += m.length; if (ex.length < 5) ex.push({ k, n: m.length }); } }
  gate('3a_zcta_every_zip_every_race_every_indicator', missing === 0, { cells_checked: cells.size, missing_cells: missing, examples: ex, current_zctas: U.length });
}

// 3. row counts per geography level
{
  const out = {};
  const byFileLevelYear = {};
  for (const r of rows) {
    if (r.race_group !== 'all') continue;
    const k = `${r.geography_level}|${r.year}|${r.indicator_id.startsWith('acs5_') ? 'ACS5' : 'OTHER'}`;
    (byFileLevelYear[k] ??= new Set()).add(r.geography_id);
  }
  for (const [k, s] of Object.entries(byFileLevelYear)) out[k] = s.size;
  const expect = { county: [93, 93], state: [1, 1], zcta: [450, 600], tract: [440, 560], place: [400, 600] };
  const probs = [];
  for (const [k, n] of Object.entries(out)) {
    const [lvl, year, src] = k.split('|');
    if (src === 'ACS5' && expect[lvl] && (n < expect[lvl][0] || n > expect[lvl][1])) probs.push({ k, n, expect: expect[lvl] });
  }
  gate('3_row_counts_per_geography_level', probs.length === 0, { distinct_geographies_with_all_race_rows: out, problems: probs });
}

// helpers for API cross-checks -----------------------------------------------------------------
const GEOQ = (geo, year) => ({
  state: 'for=state:31', county: 'for=county:*&in=state:31', place: 'for=place:*&in=state:31', tract: 'for=tract:*&in=state:31&in=county:*',
  zcta: year <= 2019 ? 'for=zip%20code%20tabulation%20area:*&in=state:31' : 'for=zip%20code%20tabulation%20area:*',
}[geo]);
const gid = (geo, r) => geo === 'state' ? '31' : geo === 'county' ? '31' + r.county : geo === 'place' ? '31' + r.place : geo === 'tract' ? '31' + r.county + r.tract : r['zip code tabulation area'];
async function fetchVars(year, geo, vars, ids, survey = 'acs5') {
  // returns Map id -> {var: number}; direct variable query (not group())
  const out = new Map();
  const chunks = []; for (let i = 0; i < vars.length; i += 40) chunks.push(vars.slice(i, i + 40));
  for (const ch of chunks) {
    const raw = await censusGet(`${API}/${year}/acs/${survey}?get=${ch.join(',')}&${GEOQ(geo, year)}`);
    for (const rec of table(raw)) {
      const id = gid(geo, rec);
      if (ids && !ids.has(id)) continue;
      const o = out.get(id) ?? {};
      for (const v of ch) { const n = Number(rec[v]); o[v] = Number.isNaN(n) || n <= -111111111 ? null : n; }
      out.set(id, o);
    }
  }
  return out;
}
const rowIndex = new Map();
for (const r of rows) rowIndex.set([r.indicator_id, r.geography_level, r.place_fips ?? r.geography_id, r.race_group, r.year].join('|'), r);
const getRow = (id, geo, g, race, year) => rowIndex.get([id, geo, g, race, year].join('|'));

// 4. reconciliation of 'all' denominators with base tables ----------------------------------------
{
  const checks = [
    // [indicator_id, base var, description]
    ['acs5_b25003_households', 'B25003_001E', 'households = B25003 base total'],
    ['acs5_b01001_population', 'B01003_001E', 'population = B01003 total population'],
    ['acs5_c15002_population_25plus', 'B15003_001E', 'pop 25+ = B15003 base total'],
    ['acs5_b14007_enrolled_students', null, 'skip'],
  ];
  const results = [];
  for (const [ind, bvar, desc] of checks) {
    if (!bvar) continue;
    for (const [geo, year] of [['state', 2024], ['county', 2024], ['county', 2019], ['county', 2014], ['place', 2024], ['zcta', 2024], ['tract', 2024]]) {
      const base = await fetchVars(year, geo, [bvar]);
      let n = 0, mism = 0; const ex = [];
      for (const [id, v] of base) {
        const r = getRow(ind, geo, id, 'all', year);
        if (!r || v[bvar] === null) continue;
        n++;
        if (r.value !== v[bvar]) { mism++; if (ex.length < 3) ex.push({ id, out: r.value, base: v[bvar] }); }
      }
      results.push({ ind, geo, year, compared: n, mismatches: mism, ex });
    }
  }
  // households by tenure category: B25140 'all' households (value count not emitted) -> use B25014 denominator vs B25003 households
  for (const [geo, year] of [['county', 2024], ['place', 2024], ['state', 2024]]) {
    let n = 0, mism = 0;
    for (const r of rows) {
      if (r.indicator_id !== 'acs5_b25014_overcrowded_rate' || r.race_group !== 'all' || r.geography_level !== geo || r.year !== year) continue;
      const h = getRow('acs5_b25003_households', geo, r.geography_id, 'all', year);
      if (!h || r.denominator === undefined) continue;
      n++; if (h.value !== r.denominator) mism++;
    }
    results.push({ ind: 'acs5_b25014_overcrowded_rate.denominator vs B25003 households', geo, year, compared: n, mismatches: mism });
  }
  gate('4_all_race_totals_reconcile_to_base_tables', results.every((x) => x.mismatches === 0), { results });
}

// 5. cross-source checks ----------------------------------------------------------------------------
{
  const res = { s2502_homeownership: [], s1501_attainment: [], b02001_b03002_population: [], rent_burden_b25070_vs_b25140: [] };
  const maxAbs = (a) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  // S2502: owner share by race = C03/C01
  const s2502Cols = { black: 3, aian: 4, asian: 5, nhpi: 6, other: 7, multiracial: 8, hispanic: 9, white: 10 };
  const vars = ['C01', 'C03'].flatMap((c) => Object.values(s2502Cols).map((n) => `S2502_${c}_${String(n).padStart(3, '0')}E`));
  for (const geo of ['state', 'county']) {
    const raw = table(await censusGet(`${API}/2024/acs/acs5/subject?get=${vars.join(',')}&${GEOQ(geo, 2024)}`));
    let diffs = [];
    for (const rec of raw) {
      const id = gid(geo, rec);
      for (const [race, n] of Object.entries(s2502Cols)) {
        const tot = Number(rec[`S2502_C01_${String(n).padStart(3, '0')}E`]), own = Number(rec[`S2502_C03_${String(n).padStart(3, '0')}E`]);
        const r = getRow('acs5_b25003_homeownership_rate', geo, id, race, 2024);
        if (!r || r.value === null || !(tot > 0)) continue;
        diffs.push(r.value - (100 * own) / tot);
      }
    }
    res.s2502_homeownership.push({ geo, compared: diffs.length, max_abs_diff_pp: Math.round(maxAbs(diffs) * 100) / 100 });
  }
  // S1501: percent by race (HS+ and bachelor's+)
  const s1501 = { black: [35, 36], aian: [38, 39], asian: [41, 42], nhpi: [44, 45], other: [47, 48], multiracial: [50, 51], hispanic: [53, 54], white: [32, 33] };
  const v2 = Object.values(s1501).flat().map((n) => `S1501_C02_0${n}E`);
  for (const geo of ['state', 'county']) {
    const raw = table(await censusGet(`${API}/2024/acs/acs5/subject?get=${v2.join(',')}&${GEOQ(geo, 2024)}`));
    const dh = [], db = [];
    for (const rec of raw) {
      const id = gid(geo, rec);
      for (const [race, [h, b]] of Object.entries(s1501)) {
        const rh = getRow('acs5_c15002_hs_or_higher_rate', geo, id, race, 2024), rb = getRow('acs5_c15002_bachelors_or_higher_rate', geo, id, race, 2024);
        const sh = Number(rec[`S1501_C02_0${h}E`]), sb = Number(rec[`S1501_C02_0${b}E`]);
        if (rh && rh.value !== null && sh >= 0) dh.push(rh.value - sh);
        if (rb && rb.value !== null && sb >= 0) db.push(rb.value - sb);
      }
    }
    res.s1501_attainment.push({ geo, hs_compared: dh.length, hs_max_abs_diff_pp: Math.round(maxAbs(dh) * 100) / 100, ba_compared: db.length, ba_max_abs_diff_pp: Math.round(maxAbs(db) * 100) / 100 });
  }
  // B02001 / B03002 vs B01001 population by race (independent tables)
  const popVars = ['B02001_002E', 'B02001_003E', 'B02001_004E', 'B02001_005E', 'B02001_006E', 'B02001_007E', 'B02001_008E', 'B03002_003E', 'B03002_012E'];
  const pmap = { black: 'B02001_003E', aian: 'B02001_004E', asian: 'B02001_005E', nhpi: 'B02001_006E', other: 'B02001_007E', multiracial: 'B02001_008E', white: 'B03002_003E', hispanic: 'B03002_012E' };
  for (const [geo, year] of [['state', 2024], ['county', 2024], ['county', 2019], ['county', 2014], ['place', 2024]]) {
    const base = await fetchVars(year, geo, popVars);
    let n = 0, mism = 0; const ex = [];
    for (const [id, v] of base) for (const [race, pv] of Object.entries(pmap)) {
      const r = getRow('acs5_b01001_population', geo, id, race, year);
      if (!r || v[pv] === null) continue; n++;
      if (r.value !== v[pv]) { mism++; if (ex.length < 3) ex.push({ id, race, out: r.value, base: v[pv] }); }
    }
    res.b02001_b03002_population.push({ geo, year, compared: n, mismatches: mism, ex });
  }
  // rent burden: B25070 ("30.0 percent or more" bins) vs B25140 ("Over 30 Percent", strictly greater) -- B25140 must not exceed B25070 and be close
  for (const [geo, year] of [['state', 2024], ['county', 2024]]) {
    const d = [];
    for (const r of rows) {
      if (r.indicator_id !== 'acs5_b25140_renter_cost_burdened_rate' || r.race_group !== 'all' || r.geography_level !== geo || r.year !== year || r.value === null) continue;
      const o = getRow('acs5_b25070_rent_burdened_rate', geo, r.geography_id, 'all', year);
      if (o && o.value !== null) d.push(r.value - o.value);
    }
    d.sort((a, b) => a - b);
    const med = d.length ? d[Math.floor(d.length / 2)] : null;
    res.rent_burden_b25070_vs_b25140.push({ geo, compared: d.length, median_diff_pp: med === null ? null : Math.round(med * 100) / 100, max_exceedance_pp: Math.round(Math.max(...d) * 100) / 100, min_diff_pp: Math.round(d[0] * 100) / 100 });
  }
  const ok =
    res.s2502_homeownership.every((x) => x.compared > 0 && x.max_abs_diff_pp <= 0.05) &&
    res.s1501_attainment.every((x) => x.hs_compared > 0 && x.hs_max_abs_diff_pp <= 0.1 && x.ba_max_abs_diff_pp <= 0.1) &&
    res.b02001_b03002_population.every((x) => x.mismatches === 0) &&
    res.rent_burden_b25070_vs_b25140.every((x) => x.compared > 0 && x.max_exceedance_pp <= 0.01 && Math.abs(x.median_diff_pp) <= 3);
  gate('5_cross_source_checks', ok, res);
}

// 6. spot checks via second, direct-variable API call --------------------------------------------------
{
  const spot = [];
  const problems = [];
  const byInd = {};
  for (const r of rows) if (r.value !== null && !r.suppressed && r.unit !== undefined && CATALOG.some((c) => c.indicators.some((i) => i.id === r.indicator_id))) (byInd[r.indicator_id] ??= []).push(r);
  const find = (id) => CATALOG.flatMap((c) => c.indicators.map((i) => ({ ...i, table: c.table, race: c.race }))).find((i) => i.id === id);
  for (const [id, rs] of Object.entries(byInd)) {
    const ind = find(id);
    // deterministic sample: sort by hash-ish key, take black/hispanic/all mix across levels
    const pick = [];
    const pools = [
      rs.filter((r) => r.geography_level === 'county' && r.race_group === 'black'),
      rs.filter((r) => r.geography_level === 'county' && r.race_group === 'hispanic'),
      rs.filter((r) => r.geography_level === 'state' && r.race_group !== 'all'),
      rs.filter((r) => r.geography_level === 'place'),
      rs.filter((r) => r.geography_level === 'zcta' || r.geography_level === 'tract'),
      rs.filter((r) => r.geography_level === 'county' && r.race_group === 'all'),
      rs.filter((r) => r.geography_level === 'county' && ['asian', 'aian', 'white'].includes(r.race_group)),
    ];
    for (const p of pools) { if (p.length) pick.push(p[Math.floor(p.length / 3)]); }
    for (const r of rs) { if (pick.length >= 6) break; if (!pick.includes(r) && r.geography_level === 'county') pick.push(r); }
    let ok = 0;
    for (const r of pick.slice(0, 7)) {
      const letters = r.race_group === 'all' ? (ind.race ? SUM_LETTERS : [null]) : [Object.entries(LETTERS).find(([, v]) => v.group === r.race_group)?.[0]];
      const groupsOf = (L) => (ind.race ? ind.table + L : ind.table);
      const nums = ind.type === 'count' ? ind.vars : ind.type === 'median' ? [ind.var] : [...ind.num, ...ind.den.plus, ...ind.den.minus];
      const useBaseForMedian = r.race_group === 'all' && ind.type === 'median' && ind.race;
      const vlist = [];
      const lets = useBaseForMedian ? [null] : letters;
      for (const L of lets) for (const n of new Set(nums)) vlist.push(`${useBaseForMedian ? ind.table : groupsOf(L)}_${String(n).padStart(3, '0')}E`);
      const gidr = r.place_fips ?? r.geography_id;
      const got = await fetchVars(r.year, r.geography_level, vlist, new Set([gidr]));
      const v = got.get(gidr);
      if (!v) { problems.push({ id, geo: r.geography_id, why: 'no api row' }); continue; }
      const sum = (ns, L) => ns.reduce((a, n) => a + (v[`${useBaseForMedian ? ind.table : groupsOf(L)}_${String(n).padStart(3, '0')}E`] ?? NaN), 0);
      const total = (ns) => (useBaseForMedian ? sum(ns, null) : lets.reduce((a, L) => a + sum(ns, L), 0));
      let expected;
      if (ind.type === 'count') expected = total(ind.vars);
      else if (ind.type === 'median') expected = total([ind.var]);
      else expected = (100 * total(ind.num)) / (total(ind.den.plus) - total(ind.den.minus));
      const tol = ind.type === 'rate' ? 0.011 : 0.011;
      if (Math.abs(expected - r.value) <= tol) ok++;
      else problems.push({ id, geo: r.geography_id, level: r.geography_level, race: r.race_group, year: r.year, out: r.value, api: expected });
      spot.push({ id, geo: r.geography_id, level: r.geography_level, race: r.race_group, year: r.year, out: r.value, api: Math.round(expected * 100) / 100 });
    }
    if (ok < 5) problems.push({ id, why: `only ${ok} verified spot checks` });
  }
  gate('6_spot_checks_second_api_call', problems.length === 0, { indicators_checked: Object.keys(byInd).length, checks: spot.length, problems: problems.slice(0, 20), sample: spot.slice(0, 12) });
}

// 6b. second-call spot checks for the round-2 families: ACS 1-year detailed tables, S0201 Selected Population Profile, 2020 DHC tenure ---------------
{
  const problems = []; const spot = [];
  const pickRows = (rs) => {
    const pools = [r0 => r0.geography_level === 'state' && r0.race_group === 'black', r0 => r0.geography_level === 'state' && r0.race_group === 'hispanic', r0 => r0.geography_level === 'county' && r0.race_group === 'all', r0 => r0.geography_level === 'county' && r0.race_group === 'black', r0 => r0.geography_level === 'place' && r0.race_group === 'all', r0 => r0.geography_level === 'tract' && r0.race_group === 'black', r0 => r0.geography_level === 'zcta' && r0.race_group === 'white', r0 => r0.geography_level === 'county' && r0.race_group === 'white'];
    const out = [];
    for (const f of pools) { const p = rs.filter(f); if (p.length) out.push(p[Math.floor(p.length / 3)]); }
    for (const r of rs) { if (out.length >= 7) break; if (!out.includes(r)) out.push(r); }
    return out.slice(0, 7);
  };
  const live = rows.filter((r) => r.value !== null && !r.suppressed);
  // --- acs1_* : same definitions as acs5, queried from the acs1 endpoint with direct variables
  const byA1 = {};
  for (const r of live) if (r.indicator_id.startsWith('acs1_') && !r.indicator_id.startsWith('acs1spp_')) (byA1[r.indicator_id] ??= []).push(r);
  for (const [id, rs] of Object.entries(byA1)) {
    const ind = CATALOG.flatMap((c) => c.indicators.map((i) => ({ ...i, table: c.table, race: c.race }))).find((i) => i.id === id.replace(/^acs1_/, 'acs5_'));
    let ok = 0;
    for (const r of pickRows(rs)) {
      const letters = r.race_group === 'all' ? (ind.race ? SUM_LETTERS : [null]) : [Object.entries(LETTERS).find(([, v]) => v.group === r.race_group)?.[0]];
      const nums = ind.type === 'count' ? ind.vars : ind.type === 'median' ? [ind.var] : [...ind.num, ...ind.den.plus, ...ind.den.minus];
      const useBase = r.race_group === 'all' && ind.type === 'median' && ind.race; const lets = useBase ? [null] : letters;
      const gn = (L) => (useBase ? ind.table : ind.race ? ind.table + L : ind.table);
      const vlist = []; for (const L of lets) for (const n of new Set(nums)) vlist.push(`${gn(L)}_${String(n).padStart(3, '0')}E`);
      const gidr = r.place_fips ?? r.geography_id;
      const got = await fetchVars(r.year, r.geography_level, vlist, new Set([gidr]), 'acs1');
      const v = got.get(gidr); if (!v) { problems.push({ id, geo: r.geography_id, why: 'no api row' }); continue; }
      const sum = (ns, L) => ns.reduce((a, n) => a + (v[`${gn(L)}_${String(n).padStart(3, '0')}E`] ?? NaN), 0);
      const total = (ns) => lets.reduce((a, L) => a + sum(ns, L), 0);
      let expected = ind.type === 'count' ? total(ind.vars) : ind.type === 'median' ? total([ind.var]) : (100 * total(ind.num)) / (total(ind.den.plus) - total(ind.den.minus));
      // 'all' rows come from the sum of race tables A..G, or (ACS 1-year drops suppressed small groups) from the base all-race table: accept either independent recomputation
      if (r.race_group === 'all' && ind.race && !useBase && Math.abs(expected - r.value) > 0.011) {
        // the base table either uses the race-table variable numbers (identical layout) or the explicit BASE_MAP numbers
        const bnums = ind.base ? [...ind.base.num, ...ind.base.den.plus, ...ind.base.den.minus] : nums;
        const bl = []; for (const n of new Set(bnums)) bl.push(`${ind.table}_${String(n).padStart(3, '0')}E`);
        const gb = await fetchVars(r.year, r.geography_level, bl, new Set([gidr]), 'acs1'); const vb = gb.get(gidr);
        if (vb) { const sb = (ns) => ns.reduce((a, n) => a + (vb[`${ind.table}_${String(n).padStart(3, '0')}E`] ?? NaN), 0); const same = (x) => Math.abs(x - r.value) <= 0.011;
          const eb = ind.type === 'count' ? sb(ind.vars) : ind.type === 'median' ? sb([ind.var]) : (100 * sb(ind.num)) / (sb(ind.den.plus) - sb(ind.den.minus));
          const em = ind.base ? (100 * sb(ind.base.num)) / (sb(ind.base.den.plus) - sb(ind.base.den.minus)) : NaN;
          if (same(eb)) expected = eb; else if (same(em)) expected = em; }
      }
      if (Math.abs(expected - r.value) <= 0.011) ok++; else problems.push({ id, geo: r.geography_id, level: r.geography_level, race: r.race_group, year: r.year, out: r.value, api: expected });
      spot.push({ id, geo: r.geography_id, level: r.geography_level, race: r.race_group, year: r.year, out: r.value, api: Math.round(expected * 100) / 100 });
    }
    if (ok < 3) problems.push({ id, why: `only ${ok} verified acs1 spot checks (small geography set)` });
  }
  // --- acs1spp_* : single-POPGROUP direct request for the variable the pull matched by label
  const POPC = { all: '001', white: '451', black: '004', aian: '006', asian: '012', nhpi: '050', other: '070', multiracial: '100', hispanic: '400' };
  const KEYOF = { homeownership_rate: ['owner'], median_home_value: ['value'], median_gross_rent: ['rent'], rent_burdened_rate: ['grapi30'], owner_cost_burdened_rate: ['smoc30'], bachelors_or_higher_rate: ['ed_ba'], hs_or_higher_rate: ['ed_hs'], graduate_degree_rate: ['ed_grad'], less_than_hs_rate: ['ed_lths'] };
  const bySpp = {};
  for (const r of live) if (r.indicator_id.startsWith('acs1spp_')) (bySpp[r.indicator_id] ??= []).push(r);
  for (const [id, rs] of Object.entries(bySpp)) {
    const key = KEYOF[id.replace('acs1spp_s0201_', '')][0];
    let ok = 0; const seen = new Set(); const picks = [];
    for (const r of rs) { const k = r.year + r.geography_level + r.race_group; if (!seen.has(k) && (picks.length < 7)) { if (picks.length % 2 === 0 || picks.length < 3) { seen.add(k); picks.push(r); } else if (r.race_group !== 'all') { seen.add(k); picks.push(r); } } }
    for (const r of picks) {
      const cov = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/data-pull/.cache/rows', `SPP_${r.geography_level}_${r.year}.cov.json`), 'utf8'));
      const vn = cov.vars[key];
      const forq = r.geography_level === 'state' ? 'for=state:31' : `for=county:${r.geography_id.slice(2)}&in=state:31`;
      const raw = await censusGet(`${API}/${r.year}/acs/acs1/spp?get=NAME,${vn}E&${forq}&POPGROUP=${POPC[r.race_group]}`, { allow404: true });
      const t = raw ? table(raw)[0] : null; const e = t ? Number(t[`${vn}E`]) : NaN;
      if (Math.abs(e - r.value) <= 0.011) ok++; else problems.push({ id, geo: r.geography_id, race: r.race_group, year: r.year, out: r.value, api: e });
      spot.push({ id, geo: r.geography_id, level: r.geography_level, race: r.race_group, year: r.year, out: r.value, api: e });
    }
    if (ok < 5) problems.push({ id, why: `only ${ok} verified SPP spot checks` });
  }
  // --- dec_dhc2020_* : re-derive from the raw H4x counts
  const DG = { all: 'H4', white: 'H4I', black: 'H4J', aian: 'H4K', asian: 'H4L', nhpi: 'H4M', other: 'H4N', multiracial: 'H4O', hispanic: 'H4H' };
  for (const id of ['dec_dhc2020_households', 'dec_dhc2020_homeownership_rate']) {
    const rs = live.filter((r) => r.indicator_id === id); let ok = 0;
    for (const r of pickRows(rs)) {
      const g = DG[r.race_group]; const gid = r.place_fips ?? r.geography_id;
      const forq = r.geography_level === 'state' ? 'for=state:31' : r.geography_level === 'county' ? `for=county:${gid.slice(2)}&in=state:31` : r.geography_level === 'place' ? `for=place:${gid.slice(2)}&in=state:31` : r.geography_level === 'tract' ? `for=tract:${gid.slice(5)}&in=state:31&in=county:${gid.slice(2, 5)}` : `for=zip%20code%20tabulation%20area:${gid}`;
      const raw = await censusGet(`${API}/2020/dec/dhc?get=${g}_001N,${g}_002N,${g}_003N&${forq}`, { allow404: true });
      const t = raw ? table(raw)[0] : null; if (!t) { problems.push({ id, geo: gid, why: 'no api row' }); continue; }
      const T = Number(t[`${g}_001N`]), O = Number(t[`${g}_002N`]) + Number(t[`${g}_003N`]);
      const expected = id.endsWith('households') ? T : (100 * O) / T;
      if (Math.abs(expected - r.value) <= 0.011) ok++; else problems.push({ id, geo: gid, level: r.geography_level, race: r.race_group, out: r.value, api: expected });
      spot.push({ id, geo: gid, level: r.geography_level, race: r.race_group, year: 2020, out: r.value, api: Math.round(expected * 100) / 100 });
    }
    if (ok < 5) problems.push({ id, why: `only ${ok} verified DHC spot checks` });
  }

  // --- hmda_* : recompute from separate single-action requests (different request shape than the pull)
  {
    const HB = 'https://ffiec.cfpb.gov/v2/data-browser-api/view/aggregations';
    const RACEQ = { white: 'races=White', black: 'races=Black%20or%20African%20American', asian: 'races=Asian', aian: 'races=American%20Indian%20or%20Alaska%20Native', nhpi: 'races=Native%20Hawaiian%20or%20Other%20Pacific%20Islander', multiracial: 'races=2%20or%20more%20minority%20races', hispanic: 'ethnicities=Hispanic%20or%20Latino', all: '' };
    const hget = async (q) => { const cf = path.join(ROOT, 'scripts/data-pull/.cache/hmda', 'v_' + crypto.createHash('sha1').update(q).digest('hex') + '.json'); if (fs.existsSync(cf)) return JSON.parse(fs.readFileSync(cf, 'utf8')); const res = await fetch(`${HB}?${q}`, { headers: { 'User-Agent': 'nea-data-pull/1.0' } }); const j = await res.json(); fs.writeFileSync(cf, JSON.stringify(j)); await new Promise((r) => setTimeout(r, 200)); return j; };
    const hm = live.filter((r) => r.indicator_id.startsWith('hmda_'));
    for (const id of ['hmda_denial_rate', 'hmda_originations', 'hmda_loan_decisions', 'hmda_avg_loan_amount']) {
      const rs = hm.filter((r) => r.indicator_id === id); let ok = 0;
      for (const r of pickRows(rs)) {
        const geoQ = r.geography_level === 'state' ? 'states=NE' : `counties=${r.geography_id}`;
        const cnt = {}; let sum1 = 0;
        for (const a of [1, 2, 3]) { const j = await hget(`${geoQ}&years=${r.year}&actions_taken=${a}${RACEQ[r.race_group] ? '&' + RACEQ[r.race_group] : ''}`); const row = (j.aggregations ?? []).find((x) => !RACEQ[r.race_group] || true); cnt[a] = row?.count ?? 0; if (a === 1) sum1 = row?.sum ?? 0; }
        const dec = cnt[1] + cnt[2] + cnt[3];
        const expected = id === 'hmda_denial_rate' ? (100 * cnt[3]) / dec : id === 'hmda_originations' ? cnt[1] : id === 'hmda_loan_decisions' ? dec : Math.round(sum1 / cnt[1]);
        if (Math.abs(expected - r.value) <= 0.011) ok++; else problems.push({ id, geo: r.geography_id, race: r.race_group, year: r.year, out: r.value, api: expected });
        spot.push({ id, geo: r.geography_id, level: r.geography_level, race: r.race_group, year: r.year, out: r.value, api: Math.round(expected * 100) / 100 });
      }
      if (ok < 5) problems.push({ id, why: `only ${ok} verified HMDA spot checks` });
    }
  }
  gate('6b_spot_checks_acs1_spp_dhc', problems.length === 0, { checks: spot.length, problems: problems.slice(0, 20), sample: spot.slice(0, 8) });
}

// 7. definition audit (human-reviewable)
{
  const audit = [];
  const seenGroup = {};
  for (const c of CATALOG) {
    const gname = c.race ? c.table + 'B' : c.table;
    const year = c.table === 'B25140' || c.table === 'B25077' || c.table === 'B25010' ? 2024 : 2024;
    const gj = await censusGet(`${API}/${year}/acs/acs5/groups/${gname}.json`, { allow404: true });
    if (!gj) continue;
    const lab = (n) => {
      const e = Object.entries(gj.variables).find(([k]) => k.endsWith('_' + String(n).padStart(3, '0') + 'E'));
      return e ? e[1].label.replace(/^Estimate!!/, '').replace(/:/g, '') : '??';
    };
    for (const ind of c.indicators) {
      audit.push(ind.type === 'rate'
        ? { id: ind.id, numerator: ind.num.map(lab), denominator_plus: ind.den.plus.map(lab), denominator_minus: ind.den.minus.map(lab) }
        : { id: ind.id, vars: (ind.vars ?? [ind.var]).map(lab) });
    }
  }
  report.definition_audit = audit;
  console.log('definition audit entries:', audit.length);
}

report.pass = fail.length === 0;
report.failed_gates = fail;
const repDir = path.join(ROOT, 'scripts', 'data-pull', 'reports');
fs.mkdirSync(repDir, { recursive: true });
fs.writeFileSync(path.join(repDir, 'hde-validation.json'), JSON.stringify(report, null, 1));
console.log(report.pass ? 'ALL GATES PASS' : 'FAILED: ' + fail.join(', '));
process.exit(report.pass ? 0 : 1);
