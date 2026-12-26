// Seeds the shared Urban cache with responses already pulled by the earlier ccd_enrollment.mjs run (read-only legacy cache),
// re-keyed to the plain route used by this family's lib, so no route is downloaded twice (machine-efficiency-protocol Rule 3).
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { ROOT, CACHE, URBAN, atomicWrite } from './_lib.mjs';
const LEG = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'ccd');
const BASE = URBAN + '/schools/ccd';
const sha = (u) => crypto.createHash('sha1').update(u).digest('hex') + '.json';
let n = 0, skip = 0, miss = 0;
for (let y = 2010; y <= 2023; y++) for (const route of [`directory/${y}/?fips=31`, `enrollment/${y}/grade-99/race/?fips=31`]) {
  const dest = path.join(CACHE, sha(`${BASE}/${route}`)); if (fs.existsSync(dest)) { skip++; continue; }
  let src = null;
  for (const suf of ['&per_page=10000', '&per_page=1500']) { const f = path.join(LEG, sha(`${BASE}/${route}${suf}`)); if (fs.existsSync(f)) { src = f; break; } }
  if (!src) { miss++; continue; }
  const j = JSON.parse(fs.readFileSync(src, 'utf8')); if (j.status !== 200 || j.next) { console.log('skip (paged/non200)', route); miss++; continue; }
  const { status, ...body } = j; atomicWrite(dest, JSON.stringify({ status: 200, body })); n++;
}
// 2024 directory was fetched with a paging probe URL; alias it to the plain route
const alias = path.join(CACHE, sha(`${BASE}/directory/2024/?fips=31&page=1&per_page=2`)); const d24 = path.join(CACHE, sha(`${BASE}/directory/2024/?fips=31`));
if (fs.existsSync(alias) && !fs.existsSync(d24)) { fs.copyFileSync(alias, d24); n++; }
console.log({ seeded: n, alreadyThere: skip, missing: miss });
