// Consistency check: 2020 decennial counts vs ACS 5-year (vintages 2020 and 2024) vs PEP (vintage 2025, July 1 2020) at state and county for total population,
// Black alone (any origin), White alone not Hispanic, Hispanic. These sources differ BY DESIGN (census count with differential privacy vs 5-year survey
// estimate vs modified-race estimate); this script quantifies and lists the differences, it does not "correct" any of them.
// Usage: node scripts/data-pull/demographics/consistency_2020.mjs <out.csv> <out.json>
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/client.mjs';
const ROWS = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'demographics', 'rows');
const DATA = path.join(ROOT, 'public', 'data');
const J = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const take = (rows, id, race, year, level) => { const m = new Map(); for (const r of rows) if (r.indicator_id === id && r.race_group === race && r.year === year && r.geography_level === level && r.value !== null) m.set(r.geography_id, r.value); return m; };
const dec = [...J(path.join(ROWS, 'cen_county_2020.json')), ...J(path.join(ROWS, 'cen_state_2020.json'))];
const acs20 = [...J(path.join(ROWS, 'acs5_county_2020.json')), ...J(path.join(ROWS, 'acs5_state_2020.json'))];
const acs24 = [...J(path.join(ROWS, 'acs5_county_2024.json')), ...J(path.join(ROWS, 'acs5_state_2024.json'))];
const decPL = J(path.join(DATA, 'geo_indicators_demographics_dec_pl94171_2010_2020.json')).filter((r) => r.year === 2020 && r.indicator_id === 'dec_pl94171_population' && ['state', 'county'].includes(r.geography_level));
const pep = J(path.join(DATA, 'geo_indicators_demographics_pep_v2025_2020_2025.json')).filter((r) => r.year === 2020 && r.indicator_id === 'pep_v2025_population');
const acsB01 = [...J(path.join(DATA, 'geo_indicators_demographics_acs5_statecounty_2019_2024.json'))].filter((r) => r.indicator_id === 'acs5_b01001_population' && (r.year === 2020 || r.year === 2024));
const M = {
  total: { label: 'Total population', series: {
    'Decennial 2020 (P1)': (l) => take(dec, 'cen_population_total', 'all', 2020, l), 'ACS 5-year 2016-2020 (B01003)': (l) => take(acs20, 'acs5_b01003_population_total', 'all', 2020, l), 'ACS 5-year 2020-2024 (B01003)': (l) => take(acs24, 'acs5_b01003_population_total', 'all', 2024, l),
    'PEP v2025 July 1 2020': (l) => take(pep, 'pep_v2025_population', 'all', 2020, l) } },
  black_alone_any_origin: { label: 'Black alone, any origin', series: {
    'Decennial 2020 (P3)': (l) => take(dec, 'cen_population_race_alone_any_origin', 'black', 2020, l), 'ACS 5-year 2016-2020 (B01001B)': (l) => take(acsB01, 'acs5_b01001_population', 'black', 2020, l), 'ACS 5-year 2020-2024 (B01001B)': (l) => take(acsB01, 'acs5_b01001_population', 'black', 2024, l),
    'PEP v2025 July 1 2020 (Black any origin)': (l) => take(pep, 'pep_v2025_population', 'black', 2020, l) } },
  white_nh: { label: 'White alone, not Hispanic', series: {
    'Decennial 2020 (PL P2)': (l) => take(decPL, 'dec_pl94171_population', 'white', 2020, l), 'ACS 5-year 2016-2020 (B03002)': (l) => take(acs20, 'acs5_b03002_population', 'white', 2020, l), 'ACS 5-year 2020-2024 (B03002)': (l) => take(acs24, 'acs5_b03002_population', 'white', 2024, l),
    'PEP v2025 July 1 2020 (White NH)': (l) => take(pep, 'pep_v2025_population', 'white', 2020, l) } },
  hispanic: { label: 'Hispanic or Latino, any race', series: {
    'Decennial 2020 (PL P2)': (l) => take(decPL, 'dec_pl94171_population', 'hispanic', 2020, l), 'ACS 5-year 2016-2020 (B03002)': (l) => take(acs20, 'acs5_b03002_population', 'hispanic', 2020, l), 'ACS 5-year 2020-2024 (B03002)': (l) => take(acs24, 'acs5_b03002_population', 'hispanic', 2024, l),
    'PEP v2025 July 1 2020 (Hispanic)': (l) => take(pep, 'pep_v2025_population', 'hispanic', 2020, l) } },
};
const csv = [['measure', 'level', 'geography_id', 'decennial_2020', 'acs_2016_2020', 'acs_2020_2024', 'pep_2020', 'acs20_vs_dec_pct', 'acs24_vs_dec_pct', 'pep_vs_dec_pct']];
const sum = {};
for (const [k, m] of Object.entries(M)) for (const level of ['state', 'county']) {
  const names = Object.keys(m.series); const maps = names.map((n) => m.series[n](level));
  const ids = [...maps[0].keys()].sort();
  const diffs = [[], [], []];
  for (const id of ids) {
    const [d, a20, a24, p] = maps.map((mm) => mm.get(id));
    const pc = (x) => (x === undefined || d === undefined || d === 0 ? '' : +(100 * (x - d) / d).toFixed(2));
    csv.push([m.label, level, id, d ?? '', a20 ?? '', a24 ?? '', p ?? '', pc(a20), pc(a24), pc(p)]);
    [a20, a24, p].forEach((x, i) => { if (x !== undefined && d !== undefined && d >= 100) diffs[i].push(Math.abs(100 * (x - d) / d)); });
  }
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? +s[Math.floor(s.length / 2)].toFixed(2) : null; };
  sum[`${k}|${level}`] = { geographies: ids.length, series: names, median_abs_pct_diff_vs_decennial: { acs_2016_2020: med(diffs[0]), acs_2020_2024: med(diffs[1]), pep_2020: med(diffs[2]) }, max_abs_pct_diff: diffs.map((a) => (a.length ? +Math.max(...a).toFixed(1) : null)), n_over_10pct: diffs.map((a) => a.filter((x) => x > 10).length), state_values: level === 'state' ? Object.fromEntries(names.map((n, i) => [n, maps[i].get('31') ?? null])) : undefined };
}
fs.writeFileSync(process.argv[2], csv.map((r) => r.join(',')).join('\n') + '\n');
fs.writeFileSync(process.argv[3], JSON.stringify(sum, null, 1));
console.log(JSON.stringify(Object.fromEntries(Object.entries(sum).filter(([k]) => k.endsWith('state')).map(([k, v]) => [k, v.state_values])), null, 1));
for (const [k, v] of Object.entries(sum)) if (k.endsWith('county')) console.log(k, JSON.stringify(v.median_abs_pct_diff_vs_decennial), 'max', v.max_abs_pct_diff, 'over10', v.n_over_10pct);
