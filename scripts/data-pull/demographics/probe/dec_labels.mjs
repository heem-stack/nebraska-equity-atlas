// Probe: variable labels of decennial tables. node dec_labels.mjs <year> <dataset dhc|sf1|pl> T1,T2
import { get, API } from '../lib/client.mjs';
const [year, ds, tables] = process.argv.slice(2);
for (const t of tables.split(',')) {
  const g = await get(`${API}/${year}/dec/${ds}/groups/${t}.json`, { allow404: true, needKey: false });
  if (!g) { console.log(`## ${t}: NA`); continue; }
  console.log(`## ${year} ${ds} ${t}: ${g.description ?? ''}`);
  for (const [n, v] of Object.entries(g.variables).sort()) if (/\d{3}N?$/.test(n) && !/^(GEO|NAME)/.test(n)) console.log(n, '|', String(v.label).replace(/^!!/, ''), v.predicateType === 'int' ? '' : v.predicateType);
}
