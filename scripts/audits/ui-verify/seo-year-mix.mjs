// stat-ui: how often does an SEO geo-page cell (latest published value per measure x race, lib/seo-geo.ts decodeShard) come from an
// older year than the page's year? Read-only. Reads each geography as core + parts (geo-shard-io.mjs).
import { shardIds, readRows } from './geo-shard-io.mjs';
const M = ['acs_poverty_rate_v2', 'acs_median_household_income_v2', 'acs_unemployment_rate_v2', 'acs5_b25003_homeownership_rate', 'acs5_c15002_bachelors_or_higher_rate', 'acs5_b01001_population'];
const RACES = new Set(['all', 'black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']);
const out = {}; const examples = [];
for (const level of ['state', 'county', 'place', 'zcta']) {
  let cells = 0, mixed = 0, geos = 0, geosMixed = 0, oldest = 0;
  for (const id of shardIds(level)) {
    const rows = readRows(level, id); geos++;
    const best = new Map(); let year = 0;
    for (const [ind, race, y, v, s] of rows) {
      if (v == null || s) continue; const yr = Number(y); if (!Number.isFinite(yr)) continue;
      if (!M.includes(ind)) continue; if (!RACES.has(race)) continue;
      if (yr > year) year = yr; const k = ind + '|' + race; const c = best.get(k); if (!c || yr > c.yr) best.set(k, { yr, v });
    }
    let gm = false;
    for (const [k, c] of best) { cells++; if (c.yr < year) { mixed++; gm = true; oldest = Math.max(oldest, year - c.yr); if (examples.length < 12 && level !== 'state') examples.push(`${level}/${id} ${k} ${c.yr} vs page ${year} = ${c.v}`); } }
    if (gm) geosMixed++;
  }
  out[level] = { geos, geosMixed, cells, mixed, pctMixed: +(100 * mixed / cells).toFixed(1), maxYearsOlder: oldest };
}
console.log(JSON.stringify(out, null, 1)); console.log(examples.join('\n'));
