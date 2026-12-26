#!/usr/bin/env node
// 2010 relationship data used ONLY as a fallback for crosswalk geographies that are not 2020 Census entities (25 ZIP-code areas, 3 places):
// ZCTA-county relationship file 2010 and 2010 SF1 place (or part) by county.
import fs from 'node:fs';
import path from 'node:path';
import { get, census, CACHE } from './lib/fetch.mjs';
await get('https://www2.census.gov/geo/docs/maps-data/data/rel/zcta_county_rel_10.txt', { cacheName: 'rel2010_zcta_county.txt' });
const out = [];
for (let i = 1; i <= 185; i += 2) {
  const c = String(i).padStart(3, '0');
  const j = await census(`2010/dec/sf1?get=NAME,P001001&for=place%20(or%20part):*&in=state:31%20county:${c}`, { cacheName: `sf1_2010_place_part_${c}.json` });
  const [h, ...rows] = j; for (const r of rows) out.push(Object.fromEntries(h.map((k, n) => [k, r[n]])));
}
fs.writeFileSync(path.join(CACHE, 'sf1_2010_place_county_parts.json'), JSON.stringify(out));
console.log('2010 place-county parts', out.length);
