import { getJson } from './lib.mjs';
const B = 'https://educationdata.urban.org/api/v1';
const paths = process.argv.slice(2);
for (const p of paths) {
  const t0 = Date.now();
  try { const r = await getJson(`${B}/${p}${p.includes('?') ? '&' : '?'}fips=31&per_page=2`, { tries: 2 });
    console.log(p, r.status, r.contentType, 'ms', Date.now() - t0, r.json ? 'count=' + r.json.count + ' sample=' + JSON.stringify(r.json.results?.slice(0, 2)) : r.text?.slice(0, 200)); }
  catch (e) { console.log(p, 'ERR', e.message, Date.now() - t0); }
}
