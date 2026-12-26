// Live re-pull through a DIFFERENT request form (filter by leaid on the same Urban Institute endpoints, no fips filter, fresh response, own parser),
// compared with the staged district entity rows. Seeded sample (seed 20261224). Usage: node verify_live.mjs
import fs from 'node:fs';
import { getJson } from './lib.mjs';
const DATA = 'C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas/public/data/education_entities/';
const rj = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
let t = 20261224 >>> 0; const rnd = () => { t += 0x6D2B79F5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
const B = 'https://educationdata.urban.org/api/v1/';
const A = fs.readdirSync(DATA).filter((f) => f.startsWith('assess_edfacts_assessments_district_')).flatMap((f) => rj(DATA + f)).filter((r) => r.grade_edfacts === 99);
const G = rj(DATA + 'assess_edfacts_acgr_district_2010_2019.json');
const pick = (rows, k) => { const keys = [...new Set(rows.map((r) => r.year + '|' + r.geography_id))]; const out = new Set(); while (out.size < k) out.add(keys[Math.floor(rnd() * keys.length)]); return [...out]; };
const RACE = { 1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial', 99: 'all' };
let n = 0, ok = 0; const bad = []; let calls = 0, fails = 0;
function cmpRow(staged, x, lo, hi, mid, nv) { n++; const okk = staged.range_low === lo && staged.range_high === hi && (staged.value ?? null) === (mid >= 0 ? mid : null) && staged.denominator === nv; if (okk) ok++; else bad.push({ id: staged.indicator_id, g: staged.geography_id, y: staged.year, race: staged.race_group, staged: [staged.value, staged.range_low, staged.range_high, staged.denominator], live: [mid, lo, hi, nv] }); }
for (const key of pick(A, 40)) { const [y, leaid] = key.split('|');
  for (const dt of ['race', 'sex', 'special-populations']) {
    let r; try { r = await getJson(`${B}school-districts/edfacts/assessments/${y}/grade-99/${dt}/?leaid=${leaid}`, { tries: 4, timeoutMs: 175000 }); calls++; } catch (e) { fails++; continue; }
    if (!r.json) { fails++; continue; }
    for (const x of r.json.results) { if (x.fips !== undefined && x.fips !== 31) continue; if (x.leaid !== leaid) continue;
      const race = RACE[x.race]; const sg = x.race !== 99 ? null : (x.sex === 1 ? 'male' : x.sex === 2 ? 'female' : x.lep === 1 ? 'english_learner' : x.disability === 1 ? 'disability' : x.econ_disadvantaged === 1 ? 'econ_disadvantaged' : x.homeless === 1 ? 'homeless' : x.migrant === 1 ? 'migrant' : x.foster_care === 1 ? 'foster_care' : x.military_connected === 1 ? 'military_connected' : null);
      if (x.race === 99 && !sg && dt !== 'race') continue;
      for (const s of ['read', 'math']) { const id = `nea_edu_edfacts_${s}_prof_pct` + (sg ? `_sg_${sg}` : ''); const lo = x[`${s}_test_pct_prof_low`]; if (lo === null || lo === undefined || lo === -2) continue;
        const st = A.find((a) => a.geography_id === leaid && String(a.year) === y && a.indicator_id === id && a.race_group === (x.race === 99 ? 'all' : race)); if (!st) { n++; bad.push({ missing: [id, leaid, y, race] }); continue; }
        cmpRow(st, x, lo >= 0 ? lo : undefined, lo >= 0 ? x[`${s}_test_pct_prof_high`] : undefined, x[`${s}_test_pct_prof_midpt`], x[`${s}_test_num_valid`] >= 0 ? x[`${s}_test_num_valid`] : null); } } } }
for (const key of pick(G, 20)) { const [y, leaid] = key.split('|'); let r; try { r = await getJson(`${B}school-districts/edfacts/grad-rates/${y}/?leaid=${leaid}`, { tries: 4, timeoutMs: 175000 }); calls++; } catch (e) { fails++; continue; } if (!r.json) { fails++; continue; }
  for (const x of r.json.results) { const lo = x.grad_rate_low; if (lo === null || lo === undefined || lo === -2) continue; const sg = x.race !== 99 ? null : (x.lep === 1 ? 'english_learner' : x.disability === 1 ? 'disability' : x.econ_disadvantaged === 1 ? 'econ_disadvantaged' : x.homeless === 1 ? 'homeless' : x.foster_care === 1 ? 'foster_care' : null);
    const id = 'nea_edu_edfacts_acgr_pct' + (sg ? `_sg_${sg}` : ''); const st = G.find((a) => a.geography_id === leaid && String(a.year) === y && a.indicator_id === id && a.race_group === (x.race === 99 ? 'all' : RACE[x.race]));
    if (!st) { n++; bad.push({ missing: [id, leaid, y, x.race] }); continue; } cmpRow(st, x, lo >= 0 ? lo : undefined, lo >= 0 ? x.grad_rate_high : undefined, x.grad_rate_midpt, x.cohort_num >= 0 ? x.cohort_num : null); } }
const out = { seed: 20261224, calls, failed_calls: fails, cells: n, agree: ok, rate: n ? ok / n : null, mismatches: bad.length, first: bad.slice(0, 12) };
fs.writeFileSync('C:/Users/meeha/gate-scratch/stat-verify/topic-education/assess/verify_live.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1));
