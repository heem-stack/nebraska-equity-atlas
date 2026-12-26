#!/usr/bin/env node
// Place (or part) by county for Nebraska, 2020 DHC (exact counts): lets us give every place its county(ies) and the
// population of each part, because the Census 2020 relationship files do not publish a place-county file.
import fs from 'node:fs';
import path from 'node:path';
import { census, CACHE } from './lib/fetch.mjs';
const out = [];
for (let i = 1; i <= 185; i += 2) {
  const c = String(i).padStart(3, '0');
  const j = await census(`2020/dec/dhc?get=NAME,P1_001N,P2_002N,P2_003N&for=place%20(or%20part):*&in=state:31%20county:${c}`, { cacheName: `dhc2020_place_part_${c}.json` });
  const [h, ...rows] = j;
  for (const r of rows) out.push(Object.fromEntries(h.map((k, n) => [k, r[n]])));
}
fs.writeFileSync(path.join(CACHE, 'dhc2020_place_county_parts.json'), JSON.stringify(out));
console.log('place-county parts', out.length, 'distinct places', new Set(out.map((r) => r['place (or part)'])).size);
