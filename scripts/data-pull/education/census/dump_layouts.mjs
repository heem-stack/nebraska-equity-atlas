// Dump sorted variable labels for candidate groups into gate-scratch/.../census/layouts/
import fs from 'node:fs';
import { censusGet, API } from './census_client.mjs';
const OUT = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/census/layouts/'; fs.mkdirSync(OUT, { recursive: true });
const jobs = process.argv.slice(2).map((a) => a.split(':')); // year:survey:group[:sub]
for (const [y, s, g, sub] of jobs) {
  const j = await censusGet(`${API}/${y}/acs/${s}${sub ? '/' + sub : ''}/groups/${g}.json`);
  const f = OUT + `${y}_${s}${sub ? '_' + sub : ''}_${g}.txt`;
  if (!j) { fs.writeFileSync(f, 'NA'); continue; }
  const lines = Object.entries(j.variables).filter(([n]) => /_\d{3}E$/.test(n)).sort().map(([n, v]) => n.slice(-4, -1) + ' ' + v.label.replace(/^Estimate!!/, ''));
  fs.writeFileSync(f, lines.join('\n'));
}
console.log('done');
