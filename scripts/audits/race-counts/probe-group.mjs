import './lib/boot.mjs';
import { censusGet, API } from '../census-verify/lib/census-client.mjs';
for (const g of process.argv.slice(3)) {
  const r = await censusGet(`${API}/${process.argv[2]}/groups/${g}.json`);
  if (!r) { console.log(g, 'NF'); continue; }
  console.log(`== ${g}`);
  for (const [k, v] of Object.entries(r.variables)) if (/N$|E$/.test(k) && !/EA$|NA$/.test(k)) console.log(k, v.label.replace(/!!/g, '|').slice(0, 110), '#', v.concept?.slice(0,50));
}
