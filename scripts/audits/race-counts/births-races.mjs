// vital_births ACS place files: EVERY race group's women_with_birth_count / gfr / unmarried share recomputed from B13002 + iterations (B C D E F G H I), places, 2010-2015.
import './lib/boot.mjs';
import fs from 'node:fs';
import { pullGroup } from '../census-verify/lib/api.mjs';
import { placeResolver } from './lib/engine.mjs';
const L = { black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', white: 'H', hispanic: 'I' };
const E = (T, g, n) => T?.rows?.get(g)?.vars?.[n]?.E ?? null;
const out = {};
for (const y of [2010, 2012, 2014, 2015]) {
  const rows = JSON.parse(fs.readFileSync(`public/data/geo_indicators_vital_births_acs5_place_${y}.json`, 'utf8').replace(/^\uFEFF/, ''));
  const T = { all: await pullGroup(y, 'acs5', 'B13002', 'place') }; for (const l of Object.values(L)) T[l] = await pullGroup(y, 'acs5', 'B13002' + l, 'place');
  const res = placeResolver(T.all); const t = { n: 0, ok: 0, bad: [] };
  for (const r of rows) {
    if (typeof r.value !== 'number' || r.suppressed === true) continue; const tab = r.race_group === 'all' ? T.all : T[L[r.race_group]]; if (!tab) continue; const g = res(r.geography_id) ?? r.geography_id; const un = r.race_group === 'all' ? 7 : 4;
    let a = null; if (r.indicator_id === 'nea_births_acs_women_with_birth_count') a = E(tab, g, 2); else if (r.indicator_id === 'nea_births_acs_gfr_per1000') a = E(tab, g, 1) > 0 ? 1000 * E(tab, g, 2) / E(tab, g, 1) : null; else if (r.indicator_id === 'nea_births_acs_pct_births_unmarried') a = E(tab, g, 2) > 0 ? 100 * E(tab, g, un) / E(tab, g, 2) : null; else continue;
    if (a === null) continue; t.n++; const tol = r.indicator_id.endsWith('count') ? 0.5 : 0.011; if (Math.abs(a - r.value) <= tol) t.ok++; else if (t.bad.length < 3) t.bad.push([r.indicator_id, r.geography_id, r.race_group, r.value, +a.toFixed(3)]);
  }
  out[y] = t;
}
console.log(JSON.stringify(out));
