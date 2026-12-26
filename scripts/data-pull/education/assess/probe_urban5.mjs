import { getJson } from './lib.mjs';
const B = 'https://educationdata.urban.org/api/v1';
const paths = ['school-districts/edfacts/assessments/2018/grade-8/race/','school-districts/edfacts/assessments/2018/grade-99/race/','school-districts/edfacts/assessments/2018/grade-9/race/','school-districts/edfacts/assessments/2018/grade-8/special-populations/','school-districts/edfacts/assessments/2018/grade-8/sex/','school-districts/edfacts/assessments/2018/grade-8/'];
for (const p of paths) {
  const t0 = Date.now();
  try { const r = await getJson(`${B}/${p}?fips=31`, { tries: 4, timeoutMs: 175000 });
    console.log(p, r.status, r.contentType, 'ms', Date.now() - t0, r.json ? 'count=' + r.json.count + ' next=' + r.json.next + ' n=' + r.json.results.length + ' sample=' + JSON.stringify(r.json.results?.slice(0, 2)) : String(r.text).slice(0, 300)); }
  catch (e) { console.log(p, 'ERR', e.message, Date.now() - t0); }
}
