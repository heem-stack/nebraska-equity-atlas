// stat-ui: which place / ZIP pages pass the SEO quality gate (lib/seo-geo.ts passesQualityGate) with the OLD cell rule (each race's newest value)
// and the NEW rule (only the page year's value)? Read-only. Reads each geography as core + parts (geo-shard-io.mjs).
import { shardIds, readRows } from './geo-shard-io.mjs';

const M = { acs_poverty_rate_v2: 'p', acs_median_household_income_v2: 'i', acs_unemployment_rate_v2: 'u', acs5_b25003_homeownership_rate: 'h', acs5_c15002_bachelors_or_higher_rate: 'b', acs5_b01001_population: 'pop' };
const KIND = { p: 'percent', i: 'dollars', u: 'percent', h: 'percent', b: 'percent' };
const RACES = ['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];
const usable = (k, v) => v != null && Number.isFinite(v) && !(KIND[k] === 'percent' && (v <= 0 || v >= 100));

function tables(rows) {
  const cells = new Map(); let year = 0;
  for (const [ind, race, y, v, s] of rows) {
    if (v == null || s) continue;
    const m = M[ind];
    if (!m || !(race === 'all' || RACES.includes(race))) continue;
    const yr = Number(y); if (!Number.isFinite(yr)) continue;
    if (yr > year) year = yr;
    const k = `${m}|${race}`; if (!cells.has(k)) cells.set(k, new Map()); cells.get(k).set(yr, v);
  }
  const oldT = {}; const newT = {};
  for (const [k, by] of cells) {
    const [m, race] = k.split('|');
    const ys = [...by.keys()].sort((a, b) => b - a);
    (oldT[m] ??= {})[race] = by.get(ys[0]);
    if (by.has(year)) (newT[m] ??= {})[race] = by.get(year);
  }
  return { oldT, newT };
}
function gate(t) {
  const pop = t.pop ?? {}; let ind = 0;
  for (const m of ['p', 'i', 'u', 'h', 'b']) {
    let g = 0;
    for (const r of RACES) if ((pop[r] ?? 0) >= 100 && usable(m, t[m]?.[r])) g++;
    if (g >= 2) ind++;
  }
  return ind >= 3;
}
for (const level of ['place', 'zcta']) {
  let oldN = 0, newN = 0; const dropped = [];
  for (const id of shardIds(level)) {
    const { oldT, newT } = tables(readRows(level, id)); // a missing or unreadable part throws: a silently shorter geography would change the counts
    const a = gate(oldT), b = gate(newT); if (a) oldN++; if (b) newN++; if (a && !b) dropped.push(id);
  }
  console.log(level, 'old', oldN, 'new', newN, 'dropped', dropped.length, dropped.join(','));
}
