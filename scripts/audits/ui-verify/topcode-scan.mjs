// stat-ui: published (not suppressed) median values that are Census bracket/top codes, which a page must not print as measurements.
// Reads each geography as core + parts (geo-shard-io.mjs).
import { shardIds, readRows } from './geo-shard-io.mjs';
const MED = /median_(household_income|home_value|gross_rent|earnings|family_income)|per_capita_income|median_income|acs_median/i;
const out = {}; const ex = [];
for (const level of ['state', 'county', 'place', 'zcta', 'tract']) {
  let hits = 0, total = 0;
  for (const sid of shardIds(level)) {
    for (const [id, , y, v, s] of readRows(level, sid)) {
      if (!MED.test(id) || v == null || s > 0) continue; total++;
      if ([2499, 250001, 2000001, 1000001, 9999, 10000].includes(v)) { hits++; if (ex.length < 15) ex.push(`${level}/${sid} ${id} ${y} ${v}`); }
    }
  }
  out[level] = { medianValues: total, topOrBottomCoded: hits };
}
console.log(JSON.stringify(out)); console.log(ex.join('\n'));
