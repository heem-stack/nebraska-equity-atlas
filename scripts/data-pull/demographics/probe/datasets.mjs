// Probe decennial / PEP / flows endpoints: list table groups (key-free metadata) and test geography support. node datasets.mjs <outfile>
import fs from 'node:fs';
import { get, API } from '../lib/client.mjs';
const out = {};
const list = async (name, url) => { const g = await get(url, { allow404: true, needKey: false }); out[name] = g ? (g.groups ?? []).map((x) => [x.name, x.description]) : null; console.log(name, out[name]?.length ?? 'NA'); };
await list('dec2020_dhc', `${API}/2020/dec/dhc/groups.json`);
await list('dec2020_dhca', `${API}/2020/dec/dhca/groups.json`);
await list('dec2020_pl', `${API}/2020/dec/pl/groups.json`);
await list('dec2010_sf1', `${API}/2010/dec/sf1/groups.json`);
await list('dec2010_pl', `${API}/2010/dec/pl/groups.json`);
for (const y of [2019, 2021, 2022, 2023, 2024, 2025]) for (const ds of ['population', 'charagegroups', 'charv', 'components', 'housing', 'natmonthly']) {
  const g = await get(`${API}/${y}/pep/${ds}/variables.json`, { allow404: true, needKey: false });
  out[`pep_${y}_${ds}`] = g ? Object.keys(g.variables).filter((k) => !/^(for|in|ucgid)$/.test(k)).slice(0, 60) : null;
  console.log(`pep ${y} ${ds}:`, out[`pep_${y}_${ds}`] ? out[`pep_${y}_${ds}`].length + ' vars' : 'NA');
}
for (const y of [2010, 2015, 2019, 2020]) { const g = await get(`${API}/${y}/acs/flows/variables.json`, { allow404: true, needKey: false }); out[`flows_${y}`] = g ? Object.keys(g.variables).slice(0, 40) : null; console.log('flows', y, out[`flows_${y}`] ? out[`flows_${y}`].length : 'NA'); }
fs.writeFileSync(process.argv[2], JSON.stringify(out));
