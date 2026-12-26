// Probe: which decennial geographies the API serves for Nebraska (counts of rows returned). node dec_geo.mjs
import { get, rows, API } from '../lib/client.mjs';
const tests = [
  ['2020 dhc zcta (national)', `${API}/2020/dec/dhc?get=NAME,P1_001N&for=zip%20code%20tabulation%20area:68102,68501`],
  ['2020 dhc zcta in state', `${API}/2020/dec/dhc?get=NAME,P1_001N&for=zip%20code%20tabulation%20area:*&in=state:31`],
  ['2010 sf1 zcta in state', `${API}/2010/dec/sf1?get=NAME,P001001&for=zip%20code%20tabulation%20area:*&in=state:31`],
  ['2010 sf1 zcta national', `${API}/2010/dec/sf1?get=NAME,P001001&for=zip%20code%20tabulation%20area:68102,68501`],
  ['2020 dhc place', `${API}/2020/dec/dhc?get=NAME,P1_001N&for=place:*&in=state:31`],
  ['2020 dhc tract', `${API}/2020/dec/dhc?get=NAME,P1_001N&for=tract:*&in=state:31&in=county:*`],
  ['2010 sf1 tract', `${API}/2010/dec/sf1?get=NAME,P001001&for=tract:*&in=state:31&in=county:*`],
  ['2010 sf1 place', `${API}/2010/dec/sf1?get=NAME,P001001&for=place:*&in=state:31`],
  ['2020 dhc aian area', `${API}/2020/dec/dhc?get=NAME,P1_001N&for=american%20indian%20area/alaska%20native%20area/hawaiian%20home%20land:*`],
  ['2020 dhc block group sample', `${API}/2020/dec/dhc?get=NAME,P1_001N&for=block%20group:*&in=state:31&in=county:055`],
];
for (const [n, u] of tests) { try { const r = await get(u, { allow404: true }); console.log(n, '->', r ? (r.length - 1) + ' rows' : 'NOT AVAILABLE'); } catch (e) { console.log(n, '-> ERROR', String(e.message).slice(0, 120)); } }
