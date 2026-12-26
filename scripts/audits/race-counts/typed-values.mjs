#!/usr/bin/env node
/**
 * topic-race-counts / typed-values.mjs
 * Typed (hand-entered / non-generated) race counts and shares served from public/data JSON, re-derived from the Census API (ACS 5-year state/county B02001, B03002, B01001B/H, B01002B/H).
 */
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pullGroup } from '../census-verify/lib/api.mjs';
import { Ledger, near } from './lib/engine.mjs';

const J = (f) => JSON.parse(fs.readFileSync(path.join('public', 'data', f), 'utf8').replace(/^\uFEFF/, ''));
const led = new Ledger('typed-values');
const E = (res, gid, line) => res?.rows?.get(gid)?.vars?.[line]?.E ?? null;
const check = (screen, file, field, displayed, authoritative, tol, note = '', level = 'state', gid = '31', race = 'black', year = '') => {
  const ok = authoritative !== null && displayed !== null && near(displayed, authoritative, tol);
  led.count(`typed|${file}`, ok ? 'match' : 'mismatch');
  if (!ok) led.row({ screen, geography_level: level, geography_id: gid, race, year, displayed, authoritative, difference: authoritative === null ? null : displayed - authoritative, cause: `typed value ${field} in ${file} differs from the API ${note}`, severity: 'high', status: 'open' });
  else led.row({ screen, geography_level: level, geography_id: gid, race, year, displayed, authoritative, difference: displayed - authoritative, cause: `OK ${field} (${note})`, severity: 'ok', status: 'verified' });
};
const P = {};
for (const y of [2023, 2024]) for (const lv of ['state', 'county']) for (const t of ['B02001', 'B03002', 'B01001B', 'B01001H', 'B01002B', 'B01002H']) P[`${y}|${lv}|${t}`] = await pullGroup(y, 'acs5', t, lv);
const g = (y, lv, t) => P[`${y}|${lv}|${t}`];

// --- analyze_supplemental_data.json
const S = J('analyze_supplemental_data.json');
const b24 = E(g(2024, 'state', 'B02001'), '31', 3), t24 = E(g(2024, 'state', 'B02001'), '31', 1);
check('Analyze CP-1 statements', 'analyze_supplemental_data.json', 'CP-1.ne_black_population_share_pct', S['CP-1'].ne_black_population_share_pct, 100 * b24 / t24, 0.05, 'ACS 2020-2024 B02001_003/_001', 'state', '31', 'black', 2024);
check('Analyze GW-1 statements', 'analyze_supplemental_data.json', 'GW-1.ne_black_total_pop', S['GW-1'].ne_black_total_pop, b24, 0.5, 'ACS 2020-2024 B02001_003', 'state', '31', 'black', 2024);
const dgs = E(g(2024, 'county', 'B02001'), '31055', 3), spy = E(g(2024, 'county', 'B02001'), '31153', 3);
check('Analyze GW-1 statements', 'analyze_supplemental_data.json', 'GW-1.ne_black_urban_pop (Douglas+Sarpy)', S['GW-1'].ne_black_urban_pop, dgs + spy, 0.5, 'B02001_003 Douglas 31055 + Sarpy 31153 (label says urban: it is two counties, not an urban/rural split)', 'county', '31055+31153', 'black', 2024);
// --- cna_hp2030_statewide_supplement.json
const C = J('cna_hp2030_statewide_supplement.json');
const jb = C['social_justice.vera_ne_jail_population_black_vs_white'];
check('CNA jail over-representation text', 'cna_hp2030_statewide_supplement.json', 'blackPopulationShare', jb.blackPopulationShare, 100 * b24 / t24, 0.005, 'ACS 2020-2024 B02001 Black alone / total, 2 decimals', 'state', '31', 'black', 2024);
// --- canonical_extended.json
const CE = J('canonical_extended.json');
const ce = (id) => CE.find((x) => x.indicator_id === id);
const e1 = ce('demographic.acs_ne_black_share_by_county_range_2023');
const nhB = E(g(2023, 'state', 'B03002'), '31', 4), tot23 = E(g(2023, 'state', 'B03002'), '31', 1);
check('Analyze demographic cards (county range)', 'canonical_extended.json', 'black_n (state Black alone NH)', e1.black_n, nhB, 0.5, 'ACS 2019-2023 B03002_004', 'state', '31', 'black', 2023);
check('Analyze demographic cards (county range)', 'canonical_extended.json', 'white_n (this is the statewide TOTAL, not White)', e1.white_n, E(g(2023, 'state', 'B03002'), '31', 3), 0.5, 'ACS 2019-2023 B03002_003 White NH; the field equals the total population B03002_001=' + tot23, 'state', '31', 'white', 2023);
const shares = [...g(2023, 'county', 'B03002').rows.entries()].map(([gid, r]) => [gid, 100 * r.vars[4].E / r.vars[1].E]).filter(([, v]) => Number.isFinite(v));
check('Analyze demographic cards (county range)', 'canonical_extended.json', 'min county Black NH share', e1.black, Math.min(...shares.map((s) => s[1])), 0.01, 'min over 93 counties B03002_004/_001', 'county', 'min', 'black', 2023);
check('Analyze demographic cards (county range)', 'canonical_extended.json', 'max county Black NH share (stored in the "white" field)', e1.white, Math.max(...shares.map((s) => s[1])), 0.01, 'max over 93 counties', 'county', 'max', 'black', 2023);
const medB = E(g(2023, 'state', 'B01002B'), '31', 1), medW = E(g(2023, 'state', 'B01002H'), '31', 1);
const e2 = ce('demographic.acs_ne_median_age_black_vs_white_2023');
check('Analyze median age card', 'canonical_extended.json', 'median age Black alone', e2.black, medB, 0.05, 'B01002B_001 ACS 2019-2023', 'state', '31', 'black', 2023);
check('Analyze median age card', 'canonical_extended.json', 'median age White NH', e2.white, medW, 0.05, 'B01002H_001', 'state', '31', 'white', 2023);
const u18 = (t) => [3, 4, 5, 6, 18, 19, 20, 21].reduce((s, n) => s + E(g(2023, 'state', t), '31', n), 0);
const e3 = ce('demographic.acs_ne_youth_share_black_vs_white_2023');
const bT = E(g(2023, 'state', 'B01001B'), '31', 1), wT = E(g(2023, 'state', 'B01001H'), '31', 1);
check('Analyze youth share card', 'canonical_extended.json', 'under-18 share Black alone', e3.black, 100 * u18('B01001B') / bT, 0.01, 'B01001B lines 3-6,18-21 / 1', 'state', '31', 'black', 2023);
check('Analyze youth share card', 'canonical_extended.json', 'under-18 share White NH', e3.white, 100 * u18('B01001H') / wT, 0.01, 'B01001H', 'state', '31', 'white', 2023);
check('Analyze youth share card', 'canonical_extended.json', 'black_n (under-18 Black alone)', e3.black_n, u18('B01001B'), 0.5, 'B01001B', 'state', '31', 'black', 2023);
const cty = [...g(2023, 'county', 'B02001').rows.entries()].map(([gid, r]) => [gid, r.vars[3].E]).sort((a, b) => b[1] - a[1]);
const top5 = cty.slice(0, 5); const sb = E(g(2023, 'state', 'B02001'), '31', 3);
const e4 = ce('population.black_share_top5_counties');
check('Analyze concentration card', 'canonical_extended.json', 'top-5 Black alone share', e4.black, 100 * top5.reduce((s, c) => s + c[1], 0) / sb, 0.01, `top5=${top5.map((t) => t[0]).join(',')} B02001_003 ACS 2019-2023`, 'state', '31', 'black', 2023);
check('Analyze concentration card', 'canonical_extended.json', 'top-5 Black alone count', e4.black_n, top5.reduce((s, c) => s + c[1], 0), 0.5, 'B02001_003', 'county', 'top5', 'black', 2023);
check('Analyze concentration card', 'canonical_extended.json', 'state Black alone (white_n field)', e4.white_n, sb, 0.5, 'B02001_003 state', 'state', '31', 'black', 2023);
const e5 = ce('population.douglas_share_of_black');
check('Analyze concentration card', 'canonical_extended.json', 'Douglas share of Black alone', e5.black, 100 * E(g(2023, 'county', 'B02001'), '31055', 3) / sb, 0.01, 'B02001_003 Douglas / state', 'county', '31055', 'black', 2023);
check('Analyze concentration card', 'canonical_extended.json', 'Douglas Black alone count', e5.black_n, E(g(2023, 'county', 'B02001'), '31055', 3), 0.5, 'B02001_003', 'county', '31055', 'black', 2023);
// --- canonical_extended_allrace.json
const CA = J('canonical_extended_allrace.json');
const RG = { 'White alone': ['B02001', 2], 'Black alone': ['B02001', 3], 'American Indian / Alaska Native alone': ['B02001', 4], 'Asian alone': ['B02001', 5], 'Native Hawaiian / Pacific Islander alone': ['B02001', 6], 'Some other race alone': ['B02001', 7], 'Two or more races': ['B02001', 8], 'Hispanic or Latino (any race)': ['B03002', 12], 'All races': ['B02001', 1] };
for (const r of CA.filter((x) => x.indicator_id === 'population.race_share_2023')) {
  const [t, n] = RG[r.race_group] ?? []; if (!t) continue;
  check('population.race_share_2023 (state race shares)', 'canonical_extended_allrace.json', `race_share ${r.race_group}`, r.value, 100 * E(g(2023, 'state', t), '31', n) / E(g(2023, 'state', 'B02001'), '31', 1), 0.0001, 'ACS 2019-2023', 'state', '31', r.race_group, 2023);
}
check('Total population (state)', 'canonical_extended_allrace.json', 'population.nebraska_total_2023', CA.find((x) => x.indicator_id === 'population.nebraska_total_2023').value, E(g(2023, 'state', 'B02001'), '31', 1), 0.5, 'B02001_001 ACS 2019-2023', 'state', '31', 'all', 2023);
const a24 = { 'Black alone': ['B02001', 3], 'White alone, not Hispanic': ['B03002', 3], 'Hispanic or Latino': ['B03002', 12], 'Asian alone': ['B02001', 5], 'American Indian/Alaska Native alone': ['B02001', 4], 'All races': ['B02001', 1] };
for (const r of CA.filter((x) => x.indicator_id === 'acs5_2024.population')) { const [t, n] = a24[r.race_group] ?? []; if (t) check('acs5_2024.population (state)', 'canonical_extended_allrace.json', `population ${r.race_group}`, r.value, E(g(2024, 'state', t), '31', n), 0.5, 'ACS 2020-2024', 'state', '31', r.race_group, 2024); }
const ATP = { black: ['B02001', 3, 'Black alone'], aian: ['B02001', 4, 'AIAN alone'], asian: ['B02001', 5, 'Asian alone'], nhpi: ['B02001', 6, 'NHPI alone'], multiracial: ['B02001', 8, 'Two or more'], white: ['B03002', 3, 'White NH'], hispanic: ['B03002', 12, 'Hispanic'] };
for (const r of CA.filter((x) => x.indicator_id === 'acs_total_population' && ATP[x.race_group])) { const [t, n, lab] = ATP[r.race_group]; check('acs_total_population (state, PAR denominator inputs)', 'canonical_extended_allrace.json', `acs_total_population ${r.race_group} (${lab})`, r.value, E(g(2023, 'state', t), '31', n), 0.5, 'ACS 2019-2023 ' + t, 'state', '31', r.race_group, 2023); }
led.close();
console.log('TYPED COMPLETE', JSON.stringify(led.counts));
