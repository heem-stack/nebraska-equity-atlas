// Inventory every ACS group about education across surveys/vintages. Output: gate-scratch/.../census/groups_inventory.json
import fs from 'node:fs';
import { censusGet, API } from './census_client.mjs';
const OUT = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/census/groups_inventory.json';
const surveys = [['acs5', ''], ['acs5', '/subject'], ['acs5', '/profile'], ['acs1', ''], ['acs1', '/subject'], ['acs1', '/profile']];
const inv = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
const years = []; for (let y = 2009; y <= 2025; y++) years.push(y);
for (const [s, sub] of surveys) for (const y of years) {
  const k = `${y}/${s}${sub}`;
  if (inv[k]) continue;
  const j = await censusGet(`${API}/${y}/acs/${s}${sub}/groups.json`);
  inv[k] = j ? j.groups.map((g) => [g.name, g.description]) : null;
  console.log(k, j ? j.groups.length : 'NA');
  fs.writeFileSync(OUT, JSON.stringify(inv));
}
