// usage: node show_group.mjs <year> <survey> <GROUP> [subject|profile]
import { censusGet, API } from './census_client.mjs';
const [y, s, g, sub] = process.argv.slice(2);
const j = await censusGet(`${API}/${y}/acs/${s}${sub ? '/' + sub : ''}/groups/${g}.json`);
if (!j) { console.log('NA'); process.exit(0); }
for (const [n, v] of Object.entries(j.variables)) if (/(E|EA)$/.test(n) && !/EA$/.test(n)) console.log(n.slice(-4), v.label.replace(/^Estimate!!/, ''));
