import { getJson } from './lib.mjs';
const B = 'https://educationdata.urban.org/api/v1';
const paths = ['schools/edfacts/grad-rates/2018','school-districts/edfacts/grad-rates/2018','school-districts/edfacts/assessments/2018/grade-edfacts-99/race','schools/edfacts/assessments/2018/grade-edfacts-99/race','school-districts/edfacts/assessments/2018/grade-edfacts-99'];
for (const p of paths) {
  const t0 = Date.now();
  try { const r = await getJson(`${B}/${p}/?fips=31&per_page=2`, { tries: 3, timeoutMs: 175000 });
    console.log(p, r.status, r.contentType, 'ms', Date.now() - t0, r.json ? 'count=' + r.json.count + ' sample=' + JSON.stringify(r.json.results?.slice(0, 2)) : String(r.text).slice(0, 200)); }
  catch (e) { console.log(p, 'ERR', e.message, Date.now() - t0); }
}
