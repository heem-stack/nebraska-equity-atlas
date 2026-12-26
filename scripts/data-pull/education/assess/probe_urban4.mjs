import { getJson } from './lib.mjs';
import fs from 'node:fs';
const B = 'https://educationdata.urban.org/api/v1';
const out = [];
let url = `${B}/api-endpoints/`;
const all = [];
for (let g = 0; url && g < 10; g++) { const r = await getJson(url, { tries: 4, timeoutMs: 175000 }); all.push(...r.json.results); url = r.json.next; }
fs.writeFileSync('C:/Users/meeha/gate-scratch/stat-verify/topic-education/assess/urban_endpoints.json', JSON.stringify(all.map(({stata_code,r_code,python_code,js_code,...k})=>k), null, 1));
const ed = all.filter((e) => /edfacts|crdc|ccd\/(directory)/.test(e.endpoint_url));
for (const e of ed) out.push([e.endpoint_url, e.years_available, e.sub_topic, e.var_list_id].join(' | '));
console.log(all.length, '\n' + out.join('\n'));
// varlists
const vl = new Set(ed.filter((e) => /edfacts/.test(e.endpoint_url)).map((e) => e.var_list_id));
for (const id of vl) { try { const r = await getJson(`${B}/api-endpoint-varlist/?var_list_id=${id}`, { tries: 3, timeoutMs: 175000 }); console.log('VARLIST', id, r.status, JSON.stringify(r.json?.results?.map((v) => [v.variable, v.format, v.description?.slice(0, 160)])).slice(0, 3000)); } catch (e) { console.log('VARLIST', id, 'ERR', e.message); } }
