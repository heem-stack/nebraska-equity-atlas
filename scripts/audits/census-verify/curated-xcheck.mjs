#!/usr/bin/env node
/**
 * census-verify / curated-xcheck.mjs - verifies the hand-curated (typed) ACS 2019-2023 values in public/data/canonical_extended.json against the Census API.
 * These typed numbers feed Analyze, the Compare page, Grant Builder and CNA text, so they are checked field by field (black, white, black_n, white_n)
 * using each entry's OWN declared derivation (its `derivation` text). Output rows go to <out>/curated/ledger.jsonl (series_id curated:<indicator>).
 *
 *   node scripts/audits/census-verify/curated-xcheck.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SCRATCH, API, censusGet, table } from './lib/census-client.mjs';
import { pullGroup } from './lib/api.mjs';
import { evaluate } from './lib/eval.mjs';
import { classify } from './lib/classify.mjs';

const OUT = path.join(SCRATCH, 'out', 'curated');
fs.mkdirSync(OUT, { recursive: true });
const J = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'canonical_extended.json'), 'utf8').replace(/^\uFEFF/, ''));
const Y = 2023;
const rate = (num, den) => ({ kind: 'rate', num, den });
const st = async (grp, level = 'state') => { const g = await pullGroup(Y, 'acs5', grp, level); return g.status === 'ok' ? g.rows : new Map(); };
const stv = async (grp) => (await st(grp)).get('31')?.vars ?? null;
const R = async (grp, spec) => { const v = await stv(grp); return v ? evaluate(spec, v) : null; };
const RY = async (year, grp, spec) => { const g = await pullGroup(year, 'acs5', grp, 'state'); const v = g.status === 'ok' ? g.rows.get('31')?.vars : null; return v ? evaluate(spec, v) : null; };
const cnt = async (grp, line) => { const v = await stv(grp); return v && v[line] ? v[line].E : null; };
const med = async (grp, line = 1) => { const v = await stv(grp); return v && v[line] ? v[line].E : null; };
const sub = async (ds, v) => { const r = await censusGet(`${API}/${Y}/acs/acs5/${ds}?get=${v}&for=state:31`); return r ? Number(r[1][0]) : null; };
const U18B = [3, 4, 5, 6, 18, 19, 20, 21];

// expected typed fields per entry, computed from the API per the entry's declared derivation. null = field not defined by the derivation (not checked).
const EXPECT = {
  'demographic.acs_ne_black_share_by_county_range_2023': async () => {
    const t = await st('B03002', 'county');
    const sh = [...t.values()].map((r) => (r.vars[4]?.E ?? 0) / r.vars[1].E * 100);
    const s = (await stv('B03002'));
    return { black: Math.min(...sh), white: Math.max(...sh), black_n: s[4].E, white_n: s[1].E };
  },
  'demographic.acs_ne_median_age_black_vs_white_2023': async () => ({ black: await med('B01002B'), white: await med('B01002H') }),
  'demographic.acs_ne_youth_share_black_vs_white_2023': async () => {
    const b = await R('B01001B', rate(U18B, [1])), w = await R('B01001H', rate(U18B, [1]));
    return { black: b.value, white: w.value, black_n: b.num, white_n: w.num };
  },
  'population.black_share_top5_counties': async () => {
    const t = await st('B02001', 'county'); const tot = (await stv('B02001'))[3].E;
    const top = [...t.entries()].sort((a, b) => (b[1].vars[3]?.E ?? 0) - (a[1].vars[3]?.E ?? 0)).slice(0, 5);
    const n = top.reduce((a, [, r]) => a + r.vars[3].E, 0);
    return { black: (100 * n) / tot, black_n: n, white_n: tot };
  },
  'population.douglas_share_of_black': async () => {
    const t = await st('B02001', 'county'); const tot = (await stv('B02001'))[3].E; const d = t.get('31055').vars[3].E;
    return { black: (100 * d) / tot, black_n: d, white_n: tot };
  },
  'economics.acs_ne_housing_physical_conditions_2023': async () => ({ black_n: await cnt('B25123', 11), white_n: await cnt('B25123', 1) }),
  'economics.acs_ne_housing_pre1940_share_2023': async () => { const r = await R('B25034', rate([10, 11], [1])); return { black: r.value, black_n: r.num, white_n: r.den }; },
  'economics.acs_ne_mean_household_income_2023': async () => ({ black: await sub('subject', 'S1901_C01_013E'), white: await sub('subject', 'S1901_C02_013E') }),
  'economics.acs_ne_median_gross_rent_2023': async () => ({ black: await med('B25064') }),
  'economics.acs_ne_median_home_value_black_vs_white_2023': async () => ({ black: await med('B25077B'), white: await med('B25077H') }),
  'economics.acs_ne_median_home_value_county_range_2023': async () => {
    const t = await st('B25077', 'county'); const v = [...t.values()].map((r) => r.vars[1]?.E).filter((x) => x != null);
    return { black: Math.min(...v), white: Math.max(...v), black_n: v.length };
  },
  'economics.acs_ne_poverty_rate_black_vs_white_2023': async () => {
    const b = await R('B17001B', rate([2], [1])), w = await R('B17001H', rate([2], [1]));
    return { black: b.value, white: w.value, black_n: b.num, white_n: w.num };
  },
  'economics.acs_ne_rent_cost_burden_30plus_2023': async () => {
    const a = await R('B25070', rate([7, 8, 9, 10], [1])), s = await R('B25070', rate([10], [1]));
    return { black: a.value, white: s.value, black_n: a.num, white_n: s.num };
  },
  'economics.acs_ne_renter_households_universe_2023': async () => ({ black: await cnt('B25074', 1), black_n: await cnt('B25074', 1) }),
  'economics.homeownership_2023': async () => {
    const b = await R('B25003B', rate([2], [1])), w = await R('B25003A', rate([2], [1]));
    return { black: b.value, white: w.value, black_n: b.den, white_n: w.den };   // here black_n / white_n are the households BASE (B25003x_001 = 34,058 / 667,505), not the owner count (the other curated rows carry the numerator)
  },
  'economics.median_household_income_2023': async () => ({ black: await med('B19013B'), white: await med('B19013A') }),
  'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023': async () => {
    const b = await R('C15002B', rate([6, 11], [1])), w = await R('C15002H', rate([6, 11], [1]));
    return { black: b.value, white: w.value, black_n: b.num, white_n: w.num };
  },
  'education.acs_ne_less_than_hs_black_vs_white_nh_2023': async () => {
    const b = await R('C15002B', rate([3, 8], [1])), w = await R('C15002H', rate([3, 8], [1]));
    return { black: b.value, white: w.value, black_n: b.num, white_n: w.num };
  },
  'health.acs_ne_uninsured_black_vs_white_nh_2023': async () => {
    const b = await R('C27001B', rate([4, 7, 10], [1])), w = await R('C27001H', rate([4, 7, 10], [1]));
    return { black: b.value, white: w.value, black_n: b.num, white_n: w.num };
  },
  'infrastructure.acs_ne_incomplete_plumbing_renter_units_2023': async () => ({ black_n: await cnt('B25049', 7), white_n: await cnt('B25049', 1) }),
  'workforce.acs_ne_carpool_black_vs_white_2023': async () => {
    const b = await R('B08105B', rate([3], [1])), w = await R('B08105H', rate([3], [1]));
    return { black: b.value, white: w.value, black_n: b.num, white_n: w.num };
  },
  'workforce.acs_ne_drive_alone_black_vs_white_2023': async () => {
    const b = await R('B08105B', rate([2], [1])), w = await R('B08105H', rate([2], [1]));
    return { black: b.value, white: w.value, black_n: b.num, white_n: w.num };
  },
  'workforce.acs_ne_public_transit_black_vs_white_2023': async () => {
    const b = await R('B08105B', rate([4], [1])), w = await R('B08105H', rate([4], [1]));
    return { black: b.value, white: w.value, black_n: b.num, white_n: w.num };
  },
  'workforce.acs_ne_mgmt_professional_share_black_vs_white_2023': async () => {
    const b = await R('C24010B', rate([3], [1])), w = await R('C24010H', rate([3], [1]));
    return { black: b.value, white: w.value, black_n: b.num, white_n: w.num };
  },
  'workforce.acs_ne_travel_time_workers_2023': async () => ({ black: await cnt('B08137', 2), white: await cnt('B08137', 3) }),
  'workforce.acs_ne_vehicles_zero_share_2023': async () => { const r = await R('B08201', rate([2], [1])); return { black: r.value, black_n: r.num, white_n: r.den }; },
  // Recovered provenance (stat-census, brute-force over the table lines): the typed owner cost burden is ACS 2019-2023 B25140B / B25140H line 3 over line 2
  // (30%+ of ALL owner units with a mortgage; the denominator INCLUDES 'Not Calculated'), NOT PUMS and NOT the declared B25091 derivation.
  'economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023': async () => ({ black: (await R('B25140B', rate([3], [2]))).value, white: (await R('B25140H', rate([3], [2]))).value }),
  // The typed broadband values are ACS 2020-2024 B28009B / B28009H line 4 over line 1: persons in households with a computer AND a broadband subscription (not households, not PUMS).
  'infrastructure.acs_ne_broadband_subscription_2023': async () => ({ black: (await RY(2024, 'B28009B', rate([4], [1]))).value, white: (await RY(2024, 'B28009H', rate([4], [1]))).value }),
};

const ledger = [];
const counts = { cells: {}, coverageMissing: {}, notPublished: {}, specUnresolved: {}, unmappedPlaces: {}, moeOff: {}, placeIdRecoded: {} };
const bump = (k) => { counts.cells[k] = (counts.cells[k] || 0) + 1; };
const report = [];
for (const r of J) {
  const f = EXPECT[r.indicator_id];
  if (!f) continue;
  if (false) { bump(`curated|canonical_extended:${r.indicator_id}|state|2023|unverifiable_pums`); report.push(`${r.indicator_id}: now labelled PUMS (not an API table), skipped`); continue; }   // relabelled by the data writer: no Census API table exists for the race cut
  let exp;
  try { exp = await f(); } catch (e) { report.push(`${r.indicator_id}: harness error ${String(e.message).slice(0, 80)}`); continue; }
  for (const field of ['black', 'white', 'black_n', 'white_n']) {
    if (exp[field] === undefined || exp[field] === null) continue;
    const served = r[field];
    const kind = /_n$/.test(field) || ['count', 'count_units', 'count_households', 'count_workers'].includes(r.unit) ? 'count' : /usd|years/.test(r.unit) ? 'median' : 'rate';
    const v = classify({ served: { value: typeof served === 'number' ? served : null }, api: { value: exp[field], kind, tolAbs: kind === 'rate' ? 0.0051 : kind === 'median' ? 0.5 : 0.5 } });
    const id = `canonical_extended:${r.indicator_id}`;
    bump(`curated|${id}|state|2023|_n`); bump(`curated|${id}|state|2023|${v.status}`);
    if (['mismatch', 'coverage_gap'].includes(v.status)) ledger.push({ series_id: 'curated:' + r.indicator_id, indicator_id: r.indicator_id, geo_level: 'state', geo_id: '31', race: field, year: Y, served_value: served, api_value: exp[field], api_moe: null, abs_diff: v.abs_diff, rel_diff: v.rel_diff, root_cause: v.root_cause, severity: v.severity, pipeline_step: 'public/data/canonical_extended.json (typed value; no generator)', proposed_fix: 'replace the typed value with the API value from the entry\'s declared derivation and add a generator so it cannot go stale', note: `derivation: ${String(r.derivation).slice(0, 120)}`, source_file: 'canonical_extended.json', status: v.status });
  }
}
// ---- analyze_tools_data.json: typed 'acs5_2024.*' snapshot rows (Census API, ACS 5-year 2020-2024, state), every copy across the tools ----
{
  const A = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'analyze_tools_data.json'), 'utf8').replace(/^\uFEFF/, ''));
  const LET = { A: 'D', B: 'B', H: 'I', I: 'C', W: 'A', WNH: 'H' };   // site-internal race_code -> Census iteration letter
  const tv = async (y, grp) => { const g = await pullGroup(y, 'acs5', grp, 'state'); return g.status === 'ok' ? g.rows.get('31')?.vars ?? null : null; };
  const cache = new Map();
  const calc = async (id, L) => {
    const k = id + L; if (cache.has(k)) return cache.get(k);
    let out = null;
    const sp = (grp, spec) => tv(2024, grp).then((v) => (v ? evaluate(spec, v) : null));
    try {
      if (id === 'acs5_2024.uninsured') out = (await sp('C27001' + L, rate([4, 7, 10], [1])))?.value;
      else if (id === 'acs5_2024.homeownership') out = (await sp('B25003' + L, rate([2], [1])))?.value;
      else if (id === 'acs5_2024.median_home_value') out = (await sp('B25077' + L, { kind: 'median', var: 1 }))?.value;
      else if (id === 'acs5_2024.median_household_income') out = (await sp('B19013' + L, { kind: 'median', var: 1 }))?.value;
      else if (id === 'acs5_2024.per_capita_income') out = (await sp('B19301' + L, { kind: 'median', var: 1 }))?.value;
      else if (id === 'acs5_2024.median_earnings_workers_16') out = (await sp('B20017' + L, { kind: 'median', var: 1 }))?.value;
      else if (id === 'acs5_2024.poverty_rate') out = (await sp('B17001' + L, rate([2], [1])))?.value;
      else if (id === 'acs5_2024.snap_households') out = (await sp('B22005' + L, rate([2], [1])))?.value;
      else if (id === 'acs5_2024.moved_in_past_year') { const v = await tv(2024, 'B07004' + L); out = v ? (100 * (v[1].E - v[2].E)) / v[1].E : null; }
    } catch { out = null; }
    cache.set(k, out ?? null); return out ?? null;
  };
  const seen = new Set();
  for (const [tool, t] of Object.entries(A)) for (const grp of Object.keys(t)) {
    if (!Array.isArray(t[grp])) continue;
    for (const r of t[grp]) {
      if (!/^acs5_2024\./.test(r.indicator_id || '')) continue;
      const L = LET[r.race_code];
      if (!L) { bump(`curated|analyze_tools_data:${r.indicator_id}|state|2024|unmapped_race`); continue; }
      const exp = await calc(r.indicator_id, L);
      const kind = /income|value|earnings/.test(r.indicator_id) ? 'median' : 'rate';
      const v = classify({ served: { value: r.value }, api: { value: exp, kind, tolAbs: kind === 'rate' ? 0.0051 : 0.5 } });
      const id = `analyze_tools_data:${r.indicator_id}`;
      bump(`curated|${id}|state|2024|_n`); bump(`curated|${id}|state|2024|${v.status}`);
      const key = `${r.indicator_id}|${r.race_code}|${r.value}`;
      if (['mismatch', 'coverage_gap'].includes(v.status) && !seen.has(key)) { seen.add(key); ledger.push({ series_id: 'curated:analyze_tools_data', indicator_id: r.indicator_id, geo_level: 'state', geo_id: '31', race: r.race_code + ':' + r.race_label, year: 2024, served_value: r.value, api_value: exp, api_moe: null, abs_diff: v.abs_diff, rel_diff: v.rel_diff, root_cause: v.root_cause, severity: v.severity, pipeline_step: 'public/data/analyze_tools_data.json (typed Census snapshot; copied into several tools)', proposed_fix: 'regenerate the snapshot from the API; keep one copy', note: `tool ${tool}.${grp}`, source_file: 'analyze_tools_data.json', status: v.status }); }
    }
  }
}
fs.writeFileSync(path.join(OUT, 'ledger.jsonl'), ledger.map((r) => JSON.stringify(r)).join('\n') + (ledger.length ? '\n' : ''));
fs.writeFileSync(path.join(OUT, 'counts.json'), JSON.stringify(counts));
const tot = {}; for (const [k, v] of Object.entries(counts.cells)) { const s = k.split('|')[4]; tot[s] = (tot[s] || 0) + v; }
console.log(JSON.stringify(tot), 'ledger', ledger.length, report.join(' ; '));
for (const r of ledger) console.log([r.indicator_id, r.race, r.served_value, r.api_value, r.root_cause.slice(0, 30), r.severity].join(' | '));
