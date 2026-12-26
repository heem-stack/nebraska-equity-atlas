// School-level CCD series aggregated to state / county / place / ZCTA (geo shards) and to school district and school (entity files).
// Source: Urban Institute Education Data Portal API (cached raw responses under C:/Users/meeha/gate-scratch/source-cache/ccd/urban-api/), which republishes NCES CCD.
// Passes: enroll (existing ids ccd_enrollment_*: recompute 2010-2023 and diff vs staged, stage 2024), sex, grade, directory (school counts, lunch, teachers), meps.
// Usage: node build_school.mjs [enroll|sex|grade|dir|meps ...]   (default: all)
import fs from 'node:fs';
import path from 'node:path';
import { DATA, ENT, EVID, YEARS, RACE, RACES, LABEL, period, r2, r4, valid, targetsOf, Units, add, geoBase, writeParts, stage, urbanAll, localeBySchool, readJson } from './engine.mjs';
import { IDS } from './ids.mjs';
import { SRC } from './_lib.mjs';
const STAFF_NE = JSON.parse(fs.readFileSync(path.join(SRC, 'nces-ne-extract', 'nces_staff_ne.json'), 'utf8')); // exact FTE (Urban truncates FTE to integers)

const SRC_SHORT = 'NCES CCD via Urban Institute Education Data Portal';
const ENTITY_SCHOOL_YEARS = new Set([2022, 2023, 2024]); // school-level entity rows only for the latest 3 collections (volume rule)
const GEOS = ['state', 'county', 'place', 'zcta'];
const COUNTS = {}; // rows per file stem for the report
const COVER = {};  // per pass/year coverage tallies

const rowsOf = async (route) => { const r = await urbanAll(route); if (r.status !== 200) return []; return r.results; };
const loadDir = async (y) => new Map((await rowsOf(`schools/ccd/directory/${y}/?fips=31`)).map((s) => [s.ncessch, s]));
const loadLea = async (y) => new Map((await rowsOf(`school-districts/ccd/directory/${y}/?fips=31`)).map((s) => [s.leaid, s]));

// ---- targets: geo shards + entity units
function targets(s, y, lea, tally, withEntity = true) {
  const t = targetsOf(s, tally);
  if (!withEntity) return t;
  const L = lea.get(s.leaid);
  t.push(['school_district', s.leaid, s.lea_name, null, { county_fips: L?.county_code ?? s.county_code ?? null, city: L?.city_location ?? null, zip: L ? String(L.zip_location ?? '').slice(0, 5) : null, locale: L?.urban_centric_locale ?? null }]);
  if (ENTITY_SCHOOL_YEARS.has(y)) t.push(['school', s.ncessch, s.school_name, null, { leaid: s.leaid, county_fips: s.county_code ?? null, city: s.city_location ?? null, zip: String(s.zip_location ?? '').slice(0, 5) || null, locale: localeBySchool.get(s.ncessch)?.[String(y)] ?? null }]);
  return t;
}
const unitOf = (U, tg) => { const u = U.get(tg[0], tg[1], tg[2], tg[3]); if (tg[4] && !u.ex) u.ex = tg[4]; return u; };

// ---- row factory
function mkRow(id, u, race, y, o) {
  const d = IDS[id]; const b = geoBase(u, race, y);
  const r = { indicator_id: id, indicator: d.label + (id === 'ccd_enrollment_share' ? ' (%)' : ''), domain: 'education', ...b };
  if (u.ex) { r.county_fips = u.ex.county_fips; if (u.geo === 'school') r.leaid = u.ex.leaid; r.city = u.ex.city; r.zip = u.ex.zip; r.locale = u.ex.locale; }
  r.value = o.value; r.unit = d.unit; r.moe = null;
  if (o.numerator !== undefined) r.numerator = o.numerator;
  if (o.denominator !== undefined) r.denominator = o.denominator;
  r.suppressed = !!o.suppressed; if (o.suppressed) r.suppression_reason = o.reason || 'low_n';
  if (o.low) r.low_reliability = true;
  if (o.extra) Object.assign(r, o.extra);
  r.source = SRC_SHORT; r.vintage = `CCD ${period(y)}`; r.quality_flag = o.qf || 'administrative_count; schools_located_here_not_residents';
  return r;
}
const isEntity = (g) => g === 'school_district' || g === 'school';

// ---- sinks
class Sinks {
  constructor(tag, stemMap) { this.tag = tag; this.rows = {}; this.stemMap = stemMap; }
  push(u, row) { const k = isEntity(u.geo) ? u.geo : u.geo; (this.rows[k] ??= []).push(row); }
  flush(geoStem, entStem, filterGeo) {
    const out = [];
    for (const [k, rows] of Object.entries(this.rows)) {
      if (!rows.length) continue;
      const parts = isEntity(k) ? writeParts(ENT, `ccd_${entStem}_${k === 'school' ? 'school' : 'district'}`, rows) : writeParts(DATA, `geo_indicators_education_ccd_${geoStem}_${k}`, rows);
      for (const p of parts) { COUNTS[p.file] = { rows: p.rows, bytes: p.bytes, geo: k, tag: this.tag, y0: p.y0, y1: p.y1 }; out.push(p); }
    }
    return out;
  }
}


// ---- pooled 3-collection windows (counts summed, never percentages averaged). hist: key -> {u, years: {y: {num, den, low, cov?, enrAll?}}}
function pooledRows(hist, id, sink, { race = 'all', covRule = false } = {}) {
  let n = 0;
  for (const h of hist.values()) {
    const ys = Object.keys(h.years).map(Number).sort((a, b) => a - b); if (ys.length < 2) continue;
    for (const y of ys) {
      const w = ys.filter((x) => x >= y - 2 && x <= y); if (w.length < 2) continue;
      let num = 0, den = 0, low = false, enrAll = 0; for (const x of w) { const c = h.years[x]; num += c.num; den += c.den; low = low || c.low; enrAll += c.enrAll ?? 0; }
      const cov = covRule && enrAll > 0 ? r4(den / enrAll) : null; const sup = den < 100 || (cov !== null && cov < 0.5);
      const ex = { period: `${period(w[0])} to ${period(y)}`, pool_start: w[0], pool_end: y, n_years: w.length, ...(cov !== null ? { coverage: cov } : {}) };
      sink.push(h.u, mkRow(id, h.u, h.race, y, { value: sup ? null : r2((100 * num) / den), numerator: num, denominator: den, suppressed: sup, reason: den < 100 ? 'low_n' : 'low_coverage', low: !sup && (low || (cov !== null && cov < 0.9)), extra: ex, qf: 'pooled_3_collections; administrative_count; schools_located_here_not_residents' })); n++;
    }
  }
  return n;
}
const pushHist = (hist, u, race, y, c) => { const k = `${u.geo}|${u.id}|${race}`; let h = hist.get(k); if (!h) { h = { u: { geo: u.geo, id: u.id, name: u.name, pf: u.pf }, race, years: {} }; hist.set(k, h); } h.years[y] = c; };

// =====================================================================================================================================
// PASS enroll: existing ids. Recompute 2010-2023 exactly like ccd_enrollment.mjs, diff against staged files, emit 2024 (+ entity rows all years).
// =====================================================================================================================================
async function passEnroll() {
  const sink = new Sinks('enroll24'); const ents = new Sinks('enroll_ent'); const all = new Map(); // key -> {value,suppressed,den}
  let nrows = 0;
  for (const y of YEARS) {
    const dir = await loadDir(y); const lea = await loadLea(y); const enr = await rowsOf(`schools/ccd/enrollment/${y}/grade-99/race/?fips=31`);
    const tally = { year: y }; const U = new Units(); const bySchool = new Map();
    for (const r of enr) { if (!RACE[r.race]) continue; (bySchool.get(r.ncessch) ?? bySchool.set(r.ncessch, {}).get(r.ncessch))[RACE[r.race]] = r.enrollment; }
    for (const [id, byRace] of bySchool) {
      const s = dir.get(id); if (!s) { tally.no_directory = (tally.no_directory || 0) + 1; continue; }
      for (const tg of targets(s, y, lea, tally)) {
        const u = unitOf(U, tg);
        for (const [race, n] of Object.entries(byRace)) { if (n === null || n === undefined || n < 0) { u.bad[race] = (u.bad[race] || 0) + 1; continue; } u.s[race] = (u.s[race] || 0) + n; u.n[race] = (u.n[race] || 0) + 1; }
      }
    }
    tally.schools = bySchool.size; COVER[`enroll_${y}`] = tally;
    for (const u of U.m.values()) {
      const total = u.s.all ?? 0; const ent = isEntity(u.geo);
      for (const race of RACES) {
        if (u.s[race] === undefined) continue;
        const n = u.s[race]; const incomplete = !!(u.bad[race] || u.bad.all);
        const sup = total < 100;
        const shareVal = sup ? null : r2((100 * n) / total);
        if (!ent) { all.set(`ccd_enrollment_students|${u.geo}|${u.id}|${race}|${y}`, { v: n, s: false }); all.set(`ccd_enrollment_share|${u.geo}|${u.id}|${race}|${y}`, { v: shareVal, s: sup, den: total }); }
        if (!ent && y !== 2024) continue; // geo shards: only the new collection is staged under the existing ids
        if (ent && n === 0 && race !== 'all') continue;
        const target = ent ? ents : sink;
        target.push(u, mkRow('ccd_enrollment_students', u, race, y, { value: n, low: incomplete, qf: ent ? 'administrative_count; students_in_this_school_or_district' : undefined }));
        target.push(u, mkRow('ccd_enrollment_share', u, race, y, { value: shareVal, numerator: n, denominator: total, suppressed: sup, low: !sup && incomplete, qf: ent ? 'administrative_count; students_in_this_school_or_district' : undefined })); nrows += 2;
      }
    }
  }
  // diff vs the staged 2010-2023 files (independent re-aggregation = the original script's logic re-implemented here)
  const staged = ['statecounty', 'place_p1', 'place_p2', 'zcta_p1', 'zcta_p2'].map((s) => path.join(DATA, `geo_indicators_education_ccd_enrollment_${s}.json`));
  let cmp = 0, agree = 0, onlyStaged = 0; const dis = []; const seen = new Set();
  for (const f of staged) {
    for (const r of readJson(f)) {
      if (r.year > 2023) continue; const k = `${r.indicator_id}|${r.geography_level}|${r.geography_id}|${r.race_group}|${r.year}`; // place rows carry 'City:Name' ids
      const mine = all.get(k); if (!mine) { onlyStaged++; if (dis.length < 40) dis.push({ k, staged: r.value, mine: 'absent' }); continue; }
      seen.add(k); cmp++;
      if (mine.v === r.value && !!mine.s === !!r.suppressed && (mine.den === undefined || r.denominator === undefined || mine.den === r.denominator)) agree++; else if (dis.length < 40) dis.push({ k, staged: r.value, stagedSup: r.suppressed, mine: mine.v, mineSup: mine.s });
    }
  }
  let onlyMine = 0; for (const [k] of all) { const yr = Number(k.split('|')[4]); if (yr <= 2023 && !seen.has(k)) onlyMine++; }
  const diff = { compared: cmp, agree, agreement_rate: cmp ? agree / cmp : null, only_in_staged: onlyStaged, only_in_recompute: onlyMine, disagreements_sample: dis };
  fs.writeFileSync(path.join(EVID, 'diff_enrollment_2010_2023.json'), JSON.stringify(diff, null, 1));
  console.log('enroll diff', JSON.stringify({ ...diff, disagreements_sample: dis.length }));
  sink.flush('enrollment', 'enrollment'); ents.flush('enrollment', 'enrollment');
  return nrows;
}

// =====================================================================================================================================
// PASS sex
// =====================================================================================================================================
async function passSex() {
  const sink = new Sinks('sex'); const ents = new Sinks('sex_ent'); let nrows = 0; const hist = new Map();
  for (const y of YEARS) {
    const dir = await loadDir(y); const lea = await loadLea(y); const rs = await rowsOf(`schools/ccd/enrollment/${y}/grade-99/race/sex/?fips=31`);
    const tally = { year: y }; const U = new Units(); const tcache = new Map();
    for (const r of rs) {
      const race = RACE[r.race]; if (!race) continue; const key = r.sex === 2 ? 'F|' + race : r.sex === 1 ? 'M|' + race : r.sex === 99 ? 'T|' + race : null; // Urban/CCD sex codes: 1 = male, 2 = female, 9 = unknown, 99 = total if (!key) continue;
      const s = dir.get(r.ncessch); if (!s) { tally.no_directory = (tally.no_directory || 0) + 1; continue; }
      let tg = tcache.get(r.ncessch); if (!tg) { tg = targets(s, y, lea, tally); tcache.set(r.ncessch, tg); }
      for (const t of tg) add(unitOf(U, t), key, r.enrollment);
    }
    COVER[`sex_${y}`] = tally;
    for (const u of U.m.values()) {
      const ent = isEntity(u.geo); const target = ent ? ents : sink;
      for (const race of RACES) {
        const F = u.s['F|' + race], M = u.s['M|' + race]; let T = u.s['T|' + race];
        if (F === undefined && M === undefined) continue;
        const bad = !!(u.bad['F|' + race] || u.bad['M|' + race] || u.bad['T|' + race]);
        if (T === undefined && F !== undefined && M !== undefined) T = F + M;
        if (T === 0 && F === 0 && M === 0) continue; // no students of this race in the unit: no sex split exists (the zero count is in ccd_enrollment_students)
        const skip0 = (v) => ent && race !== 'all' && v === 0;
        if (F !== undefined && !skip0(F)) { target.push(u, mkRow('nea_edu_ccd_female_students', u, race, y, { value: F, low: bad })); nrows++; }
        if (M !== undefined && !skip0(M)) { target.push(u, mkRow('nea_edu_ccd_male_students', u, race, y, { value: M, low: bad })); nrows++; }
        if (F !== undefined && T !== undefined && !(ent && race !== 'all' && T === 0)) {
          const sup = T < 100; target.push(u, mkRow('nea_edu_ccd_female_share', u, race, y, { value: sup ? null : r2((100 * F) / T), numerator: F, denominator: T, suppressed: sup, low: !sup && bad })); nrows++;
          if (!ent) pushHist(hist, u, race, y, { num: F, den: T, low: bad });
        }
      }
    }
  }
  nrows += pooledRows(hist, 'nea_edu_ccd_female_share_pooled3yr', sink);
  sink.flush('sex', 'sex'); ents.flush('sex', 'sex');
  return nrows;
}

// =====================================================================================================================================
// PASS grade: bands by race
// =====================================================================================================================================
const BANDS = { pk: 'nea_edu_ccd_prek_students', k: 'nea_edu_ccd_kindergarten_students', g1_5: 'nea_edu_ccd_grades1_5_students', g6_8: 'nea_edu_ccd_grades6_8_students', g9_12: 'nea_edu_ccd_grades9_12_students' };
const bandOf = (g) => (g === -1 ? 'pk' : g === 0 ? 'k' : g >= 1 && g <= 5 ? 'g1_5' : g >= 6 && g <= 8 ? 'g6_8' : g >= 9 && g <= 12 ? 'g9_12' : null);
async function passGrade() {
  const sink = new Sinks('grade'); const ents = new Sinks('grade_ent'); let nrows = 0; const recon = [];
  for (const y of YEARS) {
    const dir = await loadDir(y); const lea = await loadLea(y); const tally = { year: y }; const U = new Units(); const tcache = new Map(); let sumBands = 0, sumTotal = 0;
    for (const g of ['pk', '0', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
      const rows = await rowsOf(`schools/ccd/enrollment/${y}/grade-${g}/race/?fips=31`);
      for (const r of rows) {
        const race = RACE[r.race]; if (!race) continue; const band = bandOf(r.grade); if (!band) { tally.grade_unmapped = (tally.grade_unmapped || 0) + 1; continue; }
        const s = dir.get(r.ncessch); if (!s) { tally.no_directory = (tally.no_directory || 0) + 1; continue; }
        let tg = tcache.get(r.ncessch); if (!tg) { tg = targets(s, y, lea, tally); tcache.set(r.ncessch, tg); }
        for (const t of tg) add(unitOf(U, t), band + '|' + race, r.enrollment);
        if (race === 'all' && valid(r.enrollment)) sumBands += r.enrollment;
      }
    }
    // reconciliation: sum of grade-level 'all' counts vs the grade-99 total (state)
    const tot = (await rowsOf(`schools/ccd/enrollment/${y}/grade-99/race/?fips=31`)).filter((r) => r.race === 99 && valid(r.enrollment)).reduce((a, r) => a + r.enrollment, 0);
    recon.push({ year: y, sum_grade_rows_all: sumBands, grade99_total_all: tot, diff: sumBands - tot });
    COVER[`grade_${y}`] = tally;
    for (const u of U.m.values()) {
      const ent = isEntity(u.geo); const target = ent ? ents : sink;
      const rt = {}; for (const [k, v] of Object.entries(u.s)) { const race = k.split('|')[1]; rt[race] = (rt[race] || 0) + v; }
      for (const [band, id] of Object.entries(BANDS)) for (const race of RACES) {
        const k = band + '|' + race; if (u.n[k] === undefined) continue; const v = u.s[k];
        if (!rt[race]) continue; // no students of this race in any grade in the unit: the zero is carried by ccd_enrollment_students, no grade split exists
        if (ent && race !== 'all' && v === 0) continue;
        target.push(u, mkRow(id, u, race, y, { value: v, low: !!u.bad[k] })); nrows++;
      }
    }
  }
  fs.writeFileSync(path.join(EVID, 'recon_grade_vs_total.json'), JSON.stringify(recon, null, 1));
  sink.flush('grade', 'grade'); ents.flush('grade', 'grade');
  return nrows;
}

// =====================================================================================================================================
// PASS dir: school counts, lunch, direct certification, teachers (all from the school directory file), per year
// =====================================================================================================================================
const OPEN = new Set([1, 3, 4, 5, 8]);
async function passDir() {
  const sinkF = new Sinks('facts'); const sinkL = new Sinks('lunch'); const sinkT = new Sinks('staff'); const entF = new Sinks('facts_ent'); const entL = new Sinks('lunch_ent'); const entT = new Sinks('staff_ent'); let nrows = 0; const anom = []; const hist = new Map();
  for (const y of YEARS) {
    const dir = await loadDir(y); const lea = await loadLea(y); const tally = { year: y }; const U = new Units();
    for (const s of dir.values()) {
      const open = OPEN.has(s.school_status); const tg = targets(s, y, lea, tally);
      for (const t of tg) {
        const u = unitOf(U, t);
        if (open) {
          add(u, 'sch', 1); const lv = s.school_level; add(u, lv === 1 ? 'lv1' : lv === 2 ? 'lv2' : lv === 3 ? 'lv3' : 'lv4', 1);
          if (valid(s.title_i_schoolwide)) add(u, 'tsw', s.title_i_schoolwide === 1 ? 1 : 0);
          if (valid(s.virtual)) add(u, 'virt', s.virtual === 1 ? 1 : 0);
        }
        const enr = s.enrollment; if (valid(enr)) add(u, 'enr', enr);
        const lunchEnr = valid(enr) ? enr : null;
        for (const [k, f] of [['frpl', s.free_or_reduced_price_lunch], ['free', s.free_lunch], ['dc', s.direct_certification]]) {
          if (valid(f) && lunchEnr !== null) { add(u, k, f); add(u, k + '_den', lunchEnr); if (f > lunchEnr && u.geo === 'state') anom.push({ y, ncessch: s.ncessch, k, f, enr: lunchEnr }); } else if (f !== null && f !== undefined && f < 0) u.bad[k] = (u.bad[k] || 0) + 1;
        }
        const fte = STAFF_NE.school[String(y)]?.[s.ncessch] ?? null; // exact NCES FTE; schools absent from the NCES staff file are missing (never filled from the truncated Urban field)
        if (valid(fte)) { add(u, 'fte', fte); if (lunchEnr !== null) { add(u, 'fte_den', fte); add(u, 'fte_enr', lunchEnr); } } else u.bad.fte = (u.bad.fte || 0) + 1;
      }
    }
    COVER[`dir_${y}`] = tally;
    for (const u of U.m.values()) {
      const ent = isEntity(u.geo); const tF = ent ? entF : sinkF, tL = ent ? entL : sinkL, tT = ent ? entT : sinkT;
      if (!(ent && u.geo === 'school')) { // school counts are trivial at the school level
        for (const [k, id] of [['sch', 'nea_edu_ccd_schools_count'], ['lv1', 'nea_edu_ccd_schools_primary_count'], ['lv2', 'nea_edu_ccd_schools_middle_count'], ['lv3', 'nea_edu_ccd_schools_high_count'], ['lv4', 'nea_edu_ccd_schools_other_level_count'], ['tsw', 'nea_edu_ccd_schools_title1_schoolwide_count'], ['virt', 'nea_edu_ccd_schools_virtual_count']]) {
          if (u.n.sch === undefined) continue; if (k === 'tsw' || k === 'virt') { if (u.n[k] === undefined) continue; } const v = u.s[k] ?? 0; if (u.n.sch === undefined) continue;
          tF.push(u, mkRow(id, u, 'all', y, { value: v, qf: 'administrative_count; schools_located_here' })); nrows++;
        }
      }
      const enrAll = u.s.enr ?? 0;
      for (const [k, cid, sid] of [['frpl', 'nea_edu_ccd_frpl_students', 'nea_edu_ccd_frpl_share'], ['free', 'nea_edu_ccd_free_lunch_students', null], ['dc', 'nea_edu_ccd_direct_cert_students', 'nea_edu_ccd_direct_cert_share']]) {
        if (u.n[k] === undefined) continue; const num = u.s[k], den = u.s[k + '_den']; const cov = enrAll > 0 ? r4(den / enrAll) : null; const low = (cov !== null && cov < 0.9) || !!u.bad[k];
        const ex = { coverage: cov, n_schools_reporting: u.n[k], n_schools_missing: u.bad[k] || 0 };
        tL.push(u, mkRow(cid, u, 'all', y, { value: num, low, extra: ex, qf: 'administrative_count; reporting_schools_only; schools_located_here' })); nrows++;
        if (k === 'frpl' && !ent) pushHist(hist, u, 'all', y, { num, den, low, enrAll });
        if (sid) { const lowCov = cov !== null && cov < 0.5; const sup = den < 100 || lowCov; tL.push(u, mkRow(sid, u, 'all', y, { value: sup ? null : r2((100 * num) / den), numerator: num, denominator: den, suppressed: sup, reason: den < 100 ? 'low_n' : 'low_coverage', low: !sup && low, extra: ex, qf: 'administrative_count; reporting_schools_only; schools_located_here' })); nrows++; }
      }
      if (u.n.fte !== undefined) {
        tT.push(u, mkRow('nea_edu_ccd_teachers_fte', u, 'all', y, { value: r2(u.s.fte), low: !!u.bad.fte, qf: 'administrative_fte_exact_nces; schools_located_here' })); nrows++;
        const fte = u.s.fte_den, enr = u.s.fte_enr; if (fte !== undefined) { const sup = fte < 10 || enr < 100; tT.push(u, mkRow('nea_edu_ccd_student_teacher_ratio', u, 'all', y, { value: sup ? null : r2(enr / fte), numerator: enr, denominator: r2(fte), suppressed: sup, low: !sup && !!u.bad.fte, qf: 'administrative_fte_exact_nces; ratio_of_summed_counts; schools_located_here' })); nrows++; }
      }
    }
  }
  fs.writeFileSync(path.join(EVID, 'anomalies_lunch_gt_enrollment.json'), JSON.stringify(anom, null, 1));
  nrows += pooledRows(hist, 'nea_edu_ccd_frpl_share_pooled3yr', sinkL, { covRule: true });
  sinkF.flush('schools', 'schools'); sinkL.flush('lunch', 'lunch'); sinkT.flush('teachers', 'teachers'); entF.flush('schools', 'schools'); entL.flush('lunch', 'lunch'); entT.flush('teachers', 'teachers');
  return nrows;
}

// =====================================================================================================================================
// PASS meps
// =====================================================================================================================================
async function passMeps() {
  const sink = new Sinks('meps'); const ents = new Sinks('meps_ent'); let nrows = 0;
  for (let y = 2013; y <= 2022; y++) {
    const dir = await loadDir(y); const lea = await loadLea(y); const meps = await rowsOf(`schools/meps/${y}/?fips=31`); const tally = { year: y, meps_rows: meps.length }; const U = new Units();
    for (const m of meps) {
      const s = dir.get(m.ncessch); if (!s) { tally.no_directory = (tally.no_directory || 0) + 1; continue; }
      const enr = s.enrollment; const p = m.meps_poverty_pct; if (!valid(enr) || !valid(p) || enr <= 0) { tally.unusable = (tally.unusable || 0) + 1; continue; }
      for (const t of targets(s, y, lea, tally)) { const u = unitOf(U, t); add(u, 'num', (p / 100) * enr); add(u, 'den', enr); if (u.geo === 'school') u.meps = { se: m.meps_poverty_se, ptl: m.meps_poverty_ptl, mod: m.meps_mod_poverty_pct, modptl: m.meps_mod_poverty_ptl }; }
    }
    COVER[`meps_${y}`] = tally;
    for (const u of U.m.values()) {
      if (u.n.num === undefined) continue; const ent = isEntity(u.geo); const num = u.s.num, den = u.s.den; const sup = den < 100;
      const ex = u.geo === 'school' && u.meps ? { meps_poverty_se: u.meps.se, meps_poverty_percentile: u.meps.ptl, meps_moderate_poverty_pct: u.meps.mod } : { n_schools: u.n.den };
      (ent ? ents : sink).push(u, mkRow('nea_edu_ccd_meps_poverty_share', u, 'all', y, { value: sup ? null : r2((100 * num) / den), numerator: r2(num), denominator: den, suppressed: sup, extra: ex, qf: 'model_estimate; enrollment_weighted; schools_located_here' })); nrows++;
    }
  }
  sink.flush('meps', 'meps'); ents.flush('meps', 'meps');
  return nrows;
}

const want = process.argv.slice(2); const run = (n) => !want.length || want.includes(n);
const PASSES = { enroll: passEnroll, sex: passSex, grade: passGrade, dir: passDir, meps: passMeps };
for (const [n, f] of Object.entries(PASSES)) if (run(n)) await stage('school_' + n, f);
fs.writeFileSync(path.join(EVID, `counts_school_${want.join('_') || 'all'}.json`), JSON.stringify({ COUNTS, COVER }, null, 1));
console.log('files', Object.keys(COUNTS).length);
