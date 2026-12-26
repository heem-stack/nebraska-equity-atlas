// Probe: print the estimate-variable label tree of ACS tables for a vintage. node labels.mjs <year> <survey acs5|acs1> T1,T2,...
import { get } from '../lib/client.mjs';
const [year, survey, tables] = process.argv.slice(2);
for (const t of tables.split(',')) {
  const g = await get(`https://api.census.gov/data/${year}/acs/${survey}/groups/${t}.json`, { allow404: true, needKey: false });
  if (!g) { console.log(`## ${t} ${year}: NOT AVAILABLE`); continue; }
  console.log(`## ${t} ${year} ${survey}: ${g.variables ? Object.keys(g.variables).length : 0} vars`);
  const ev = Object.entries(g.variables).filter(([n]) => /_\d{3}E$/.test(n)).sort();
  for (const [n, v] of ev) console.log(`${n.slice(-4, -1)} ${String(v.label).replace(/^Estimate!!/, '')}`);
}
