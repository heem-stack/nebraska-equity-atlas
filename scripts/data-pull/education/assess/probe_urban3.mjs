import { getJson } from './lib.mjs';
const B = 'https://educationdata.urban.org/api/v1';
const paths = ['api-endpoints/','school-districts/edfacts/assessments/2018/grade-edfacts-99/race/?fips=31','school-districts/edfacts/assessments/2018/grade-edfacts-99/?fips=31','schools/edfacts/assessments/2018/grade-edfacts-99/race/?fips=31','school-districts/edfacts/assessments/2018/grade-edfacts-3/?fips=31'];
for (const p of paths) {
  const t0 = Date.now();
  try { const r = await getJson(`${B}/${p}`, { tries: 4, timeoutMs: 175000 });
    console.log(p, r.status, r.contentType, 'ms', Date.now() - t0, r.json ? 'count=' + r.json.count + ' keys=' + Object.keys(r.json) + ' sample=' + JSON.stringify((r.json.results ?? r.json).slice?.(0, 2)).slice(0, 900) : String(r.text).slice(0, 300)); }
  catch (e) { console.log(p, 'ERR', e.message, Date.now() - t0); }
}
