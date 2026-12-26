// Census API SAIPE school-district estimates for Nebraska, 2010-2024, three school-district geographies (unified, elementary, secondary).
// The Census key is read in-process from .env.local and appended to the request only; it is never logged, cached in a file name, or written (cache key = key-free URL).
import fs from 'node:fs'; import path from 'node:path';
import { getCached, loadKey, SRC, atomicWrite } from './_lib.mjs';
const key = loadKey('CENSUS_API_KEY');
const OUT = path.join(SRC, 'saipe-api'); fs.mkdirSync(OUT, { recursive: true });
const GEOS = ['school district (unified)', 'school district (elementary)', 'school district (secondary)'];
const all = []; const log = [];
for (let y = 2010; y <= 2025; y++) for (const g of GEOS) {
  const u = `https://api.census.gov/data/timeseries/poverty/saipe/schdist?get=SD_NAME,LEAID,GEOCAT,GRADE,SAEPOV5_17V_PT,SAEPOV5_17RV_PT,SAEPOVRAT5_17RV_PT,SAEPOVALL_PT&for=${encodeURIComponent(g)}:*&in=state:31&time=${y}`;
  try {
    const r = await getCached(u, { keyParam: key ? { name: 'key', value: key } : null, tries: 3, timeout: 60000, allowStatus: [400, 404, 204] });
    const rows = r.body && Array.isArray(r.body) ? r.body : null; log.push({ year: y, geo: g, status: r.status, rows: rows ? rows.length - 1 : 0 });
    if (rows && rows.length > 1) { const h = rows[0]; for (const x of rows.slice(1)) { const o = Object.fromEntries(h.map((k, i) => [k, x[i]])); o.year = y; o.sdtype = g; all.push(o); } }
  } catch (e) { log.push({ year: y, geo: g, error: String(e.message).slice(0, 80) }); }
}
atomicWrite(path.join(OUT, 'saipe_schdist_ne_2010_2025.json'), JSON.stringify(all));
console.log(JSON.stringify(log.filter((l) => l.rows || l.error || l.status !== 200)));
console.log('rows', all.length, JSON.stringify(all[0]));
