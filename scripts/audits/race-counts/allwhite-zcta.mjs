// geo_indicators_economics_acs5_zcta_retired_2015_2020.json: the 37 ZIP cells where all == white: confirm in the API (all table vs White-NH iteration).
import './lib/boot.mjs';
import fs from 'node:fs';
import { pullGroup } from '../census-verify/lib/api.mjs';
const rows = JSON.parse(fs.readFileSync('public/data/geo_indicators_economics_acs5_zcta_retired_2015_2020.json', 'utf8').replace(/^\uFEFF/, ''));
const T = { acs_median_household_income_v2: ['B19013', 'B19013H', 1], acs_median_earnings_all_workers: ['B20017', 'B20017H', 1], acs_median_family_income_v2: ['B19113', 'B19113H', 1], acs_per_capita_income_v2: ['B19301', 'B19301H', 1] };
const cells = {}; for (const r of rows) { if (typeof r.value !== 'number') continue; const k = [r.indicator_id, r.geography_id, r.year].join('|'); (cells[k] ??= {})[r.race_group] = r.value; }
let n = 0, ok = 0, bad = []; const cache = {};
for (const [k, o] of Object.entries(cells)) { if (o.all === undefined || o.all !== o.white || [0, 1, 50, 100].includes(o.all)) continue; const [id, gid, yr] = k.split('|'); const t = T[id]; if (!t) continue; const Y = Number(yr);
  const g = async (tab) => (cache[Y + tab] ??= await pullGroup(Y, 'acs5', tab, 'zcta')); const a = (await g(t[0])).rows.get(gid)?.vars[t[2]]?.E, h = (await g(t[1])).rows.get(gid)?.vars[t[2]]?.E;
  n++; if (a === h && a === o.all) ok++; else bad.push([k, o.all, a, h]); }
console.log(JSON.stringify({ cells_all_equal_white_checkable: n, api_all_equals_whiteNH_and_served: ok, bad: bad.slice(0, 5) }));
