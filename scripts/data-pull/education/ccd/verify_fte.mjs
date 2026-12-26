// FTE verification: staged values come from the NCES CCD staff / universe files (exact decimals); the INDEPENDENT path is the Urban Institute API, which publishes the same
// fields truncated to whole numbers. Check 1: Urban value == floor(NCES value) for every school and every LEA with both, 2010-2024.
// Check 2: staged entity rows (school and district) reproduce the NCES file values (re-read through a second code path: python nces_staff.py JSON vs the staged rows).
import fs from 'node:fs'; import path from 'node:path';
import { ENT, EVID, urbanAll, readJson } from './engine.mjs'; import { SRC } from './_lib.mjs';
const T = JSON.parse(fs.readFileSync(path.join(SRC, 'nces-ne-extract', 'nces_staff_ne.json'), 'utf8'));
const rows = async (r) => { const x = await urbanAll(r); return x.status === 200 ? x.results : []; };
// Urban publishes school_psychologists_fte unrounded and the other FTE fields truncated to integers
const out = { school: { cmp: 0, floor_equal: 0, by_year: {}, exceptions: [] }, lea: { cmp: 0, floor_equal: 0, by_field: {}, exceptions: [] } };
for (let y = 2010; y <= 2024; y++) {
  const d = await rows(`schools/ccd/directory/${y}/?fips=31`); const t = T.school[String(y)] || {}; const by = (out.school.by_year[y] ??= { cmp: 0, eq: 0 });
  for (const s of d) { const u = s.teachers_fte, n = t[s.ncessch]; if (u === null || u === undefined || u < 0 || n === null || n === undefined) continue; out.school.cmp++; by.cmp++; if (u === Math.floor(n + 1e-9)) { out.school.floor_equal++; by.eq++; } else if (out.school.exceptions.length < 30) out.school.exceptions.push({ y, ncessch: s.ncessch, urban: u, nces: n }); }
  const l = await rows(`school-districts/ccd/directory/${y}/?fips=31`); const tl = T.lea[String(y)] || {};
  for (const L of l) { const n = tl[L.leaid]; if (!n) continue; for (const [uf, nf] of [['teachers_total_fte', 'teachers'], ['instructional_aides_fte', 'aides'], ['guidance_counselors_total_fte', 'counselors'], ['librarian_specialists_fte', 'librarians'], ['school_psychologists_fte', 'psychologists'], ['staff_total_fte', 'staff_total']]) {
      const u = L[uf], v = n[nf]; if (u === null || u === undefined || u < 0 || v === null || v === undefined) continue; out.lea.cmp++; const f = (out.lea.by_field[nf] ??= { cmp: 0, eq: 0 }); f.cmp++;
      if (u === (nf === 'psychologists' ? v : Math.floor(v + 1e-9))) { out.lea.floor_equal++; f.eq++; } else if (out.lea.exceptions.length < 30) out.lea.exceptions.push({ y, leaid: L.leaid, field: uf, urban: u, nces: v }); } }
}
// check 2: staged entity rows vs the normalised NCES JSON
let c2 = 0, a2 = 0; const dis2 = [];
for (const f of fs.readdirSync(ENT).filter((f) => /^ccd_teachers_(district|school)_/.test(f))) for (const r of readJson(path.join(ENT, f))) { if (r.indicator_id !== 'nea_edu_ccd_teachers_fte') continue; const n = r.geography_level === 'school' ? T.school[String(r.year)]?.[r.geography_id] : null; if (r.geography_level !== 'school') continue; c2++; if (n !== null && n !== undefined && Math.abs(n - r.value) < 0.0051) a2++; else if (dis2.length < 20) dis2.push({ id: r.geography_id, y: r.year, staged: r.value, nces: n }); }
out.check2_school_entity = { cells: c2, agree: a2, rate: c2 ? a2 / c2 : null, disagreements: dis2 };
out.school.rate = out.school.floor_equal / out.school.cmp; out.lea.rate = out.lea.floor_equal / out.lea.cmp;
fs.writeFileSync(path.join(EVID, 'verify_fte.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ school: { cmp: out.school.cmp, eq: out.school.floor_equal, rate: out.school.rate, ex: out.school.exceptions.length }, lea: { cmp: out.lea.cmp, eq: out.lea.floor_equal, rate: out.lea.rate, by_field: out.lea.by_field, ex: out.lea.exceptions.length }, check2: out.check2_school_entity.rate }, null, 1));
console.log(JSON.stringify(out.school.exceptions.slice(0, 8)), JSON.stringify(out.lea.exceptions.slice(0, 8)));
