// Probe: list ACS 5-year table groups per vintage (key-free metadata endpoint) -> scratch JSON.
import fs from 'node:fs';
import { get } from '../lib/client.mjs';
const OUT = process.argv[2];
const out = {};
for (const y of [2010, 2012, 2015, 2024]) {
  const g = await get(`https://api.census.gov/data/${y}/acs/acs5/groups.json`, { allow404: true, needKey: false });
  out[y] = g ? g.groups.map((x) => [x.name, x.description]) : null;
  console.log(y, g ? g.groups.length : null);
}
fs.writeFileSync(OUT, JSON.stringify(out));
