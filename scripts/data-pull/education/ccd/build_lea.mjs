// District-level CCD series: LEA directory counts (EL, IDEA, staff FTE), F-33 finance (NCES flat files sdf*_1a, primary), SAIPE school-district poverty (Census API, primary).
// Aggregation to state/county/place/ZCTA uses the DISTRICT OFFICE location (a district is not split across geographies); entity files carry the district rows.
// Usage: node build_lea.mjs [lea|f33|saipe ...]
import fs from 'node:fs';
import path from 'node:path';
import { DATA, ENT, EVID, YEARS, period, r2, valid, targetsOf, Units, add, geoBase, writeParts, stage, urbanAll, readJson } from './engine.mjs';
import { IDS } from './ids.mjs';
import { SRC } from './_lib.mjs';
const STAFF_NE = JSON.parse(fs.readFileSync(path.join(SRC, 'nces-ne-extract', 'nces_staff_ne.json'), 'utf8')); // exact LEA FTE (Urban truncates FTE to integers)

const SRC_SHORT = 'NCES CCD via Urban Institute Education Data Portal';
const COUNTS = {};
const rowsOf = async (route) => { const r = await urbanAll(route); return r.status === 200 ? r.results : []; };
const isEntity = (g) => g === 'school_district';

function mkRow(id, u, race, year, o) {
  const d = IDS[id]; const r = { indicator_id: id, indicator: d.label, domain: 'education', ...geoBase(u, race, year, o.geo || {}) };
  if (u.ex) { r.county_fips = u.ex.county_fips; r.city = u.ex.city; r.zip = u.ex.zip; r.locale = u.ex.locale; }
  r.value = o.value; r.unit = d.unit; r.moe = null;
  if (o.numerator !== undefined) r.numerator = o.numerator; if (o.denominator !== undefined) r.denominator = o.denominator;
  r.suppressed = !!o.suppressed; if (o.suppressed) r.suppression_reason = o.reason || 'low_n'; if (o.low) r.low_reliability = true;
  if (o.extra) Object.assign(r, o.extra);
  r.source = o.source || SRC_SHORT; r.vintage = o.vintage || `CCD ${period(year)}`; r.quality_flag = o.qf || 'administrative_count; district_office_located_here_not_residents';
  return r;
}
class Sinks { constructor() { this.rows = {}; } push(u, row) { (this.rows[u.geo] ??= []).push(row); }
  flush(geoStem, entStem) { for (const [k, rows] of Object.entries(this.rows)) { const parts = isEntity(k) ? writeParts(ENT, `ccd_${entStem}_district`, rows) : writeParts(DATA, `geo_indicators_education_ccd_${geoStem}_${k}`, rows); for (const p of parts) COUNTS[p.file] = { rows: p.rows, bytes: p.bytes, geo: k, y0: p.y0, y1: p.y1 }; } } }
const leaTargets = (L, y, tally) => { const t = targetsOf(L, tally); t.push(['school_district', L.leaid, L.lea_name, null, { county_fips: L.county_code ?? null, city: L.city_location ?? null, zip: String(L.zip_location ?? '').slice(0, 5) || null, locale: L.urban_centric_locale ?? null }]); return t; };
const unitOf = (U, tg) => { const u = U.get(tg[0], tg[1], tg[2], tg[3]); if (tg[4] && !u.ex) u.ex = tg[4]; return u; };

// =========================================================================================================== LEA directory
const STAFF = Object.values(IDS).filter((d) => d.field);
async function passLea() {
  const sink = new Sinks(); let nrows = 0; const cov = {};
  for (const y of YEARS) {
    const lea = await rowsOf(`school-districts/ccd/directory/${y}/?fips=31`); const tally = { year: y, leas: lea.length }; const U = new Units();
    for (const L of lea) {
      for (const tg of leaTargets(L, y, tally)) {
        const u = unitOf(U, tg); const enr = L.enrollment; add(u, 'lea', 1); if (valid(enr)) add(u, 'enr_all', enr);
        for (const [k, f] of [['ell', L.english_language_learners], ['idea', L.spec_ed_students]]) { if (valid(f) && valid(enr)) { add(u, k, f); add(u, k + '_den', enr); } else if (f !== null && f !== undefined && f < 0) u.bad[k] = (u.bad[k] || 0) + 1; }
        const nl = STAFF_NE.lea[String(y)]?.[L.leaid];
        for (const d of STAFF) { const f = nl ? nl[d.field] : null; if (valid(f)) add(u, d.id, f); else if (nl && f === null && d.field in nl) u.bad[d.id] = (u.bad[d.id] || 0) + 1; }
        const gc = nl ? nl.counselors : null; if (valid(gc) && valid(enr)) { add(u, 'gc', gc); add(u, 'gc_enr', enr); }
      }
    }
    cov[y] = tally;
    for (const u of U.m.values()) {
      for (const [k, cid, sid] of [['ell', 'nea_edu_ccd_lea_ell_students', 'nea_edu_ccd_lea_ell_share'], ['idea', 'nea_edu_ccd_lea_idea_students', 'nea_edu_ccd_lea_idea_share']]) {
        if (u.n[k] === undefined) continue; const num = u.s[k], den = u.s[k + '_den']; const cov = u.s.enr_all > 0 ? Math.round((den / u.s.enr_all) * 10000) / 10000 : null; const low = !!u.bad[k] || (cov !== null && cov < 0.9); const qf = 'administrative_count; reporting_districts_only; district_office_located_here';
        const ex = { coverage: cov, n_districts_reporting: u.n[k], n_districts: u.n.lea };
        sink.push(u, mkRow(cid, u, 'all', y, { value: num, low, extra: ex, qf })); const lowCov = cov !== null && cov < 0.5; const sup = den < 100 || lowCov; sink.push(u, mkRow(sid, u, 'all', y, { value: sup ? null : r2((100 * num) / den), numerator: num, denominator: den, suppressed: sup, reason: den < 100 ? 'low_n' : 'low_coverage', low: !sup && low, extra: ex, qf })); nrows += 2;
      }
      for (const d of STAFF) if (u.n[d.id] !== undefined) { sink.push(u, mkRow(d.id, u, 'all', y, { value: r2(u.s[d.id]), low: !!u.bad[d.id] || u.n[d.id] < u.n.lea, extra: { n_districts_reporting: u.n[d.id], n_districts: u.n.lea }, qf: 'administrative_fte_exact_nces; district_office_located_here' })); nrows++; }
      if (u.n.gc !== undefined) { const fte = u.s.gc, enr = u.s.gc_enr; const sup = fte < 1 || enr < 100; sink.push(u, mkRow('nea_edu_ccd_lea_students_per_counselor', u, 'all', y, { value: sup ? null : r2(enr / fte), numerator: enr, denominator: r2(fte), suppressed: sup, qf: 'administrative_fte; ratio_of_summed_counts; district_office_located_here' })); nrows++; }
    }
  }
  fs.writeFileSync(path.join(EVID, 'cov_lea.json'), JSON.stringify(cov, null, 1));
  sink.flush('lea', 'lea'); return nrows;
}

// =========================================================================================================== F-33
const F33_FILES = { 2010: 'extracted/SDF101a_txt/sdf101a_txt.txt', 2011: 'extracted/sdf11_1a_txt/sdf11_1a.txt', 2012: 'extracted/sdf121a/sdf121a.txt', 2013: 'extracted/sdf13_1a/sdf13_1a.txt', 2014: 'extracted/sdf14_1a_flat/Sdf14_1a.txt', 2015: 'extracted/sdf15_1a/sdf15_1a.txt', 2016: 'extracted/Sdf16_1a/Sdf16_1a.txt', 2017: 'extracted/sdf17_1a/sdf17_1a.txt', 2018: 'extracted/sdf18_1a/sdf18_1a.txt', 2019: 'extracted/sdf19_2a/sdf19_2a.txt', 2020: 'extracted/sdf20_2a_txt/sdf20_2a.txt', 2021: 'extracted/sdf21_2a_txt/sdf21_2a.txt', 2022: 'extracted/sdf22_2a_txt/sdf22_2a.txt', 2023: 'extracted/sdf23_2a/sdf23_2a.txt', 2024: 'sdf24_1a.txt' };
const F33_FILE_NAMES = { 2010: 'SDF101a_txt.zip', 2011: 'sdf11_1a_txt.zip', 2012: 'sdf121a.zip', 2013: 'sdf13_1a.zip', 2014: 'sdf14_1a_flat.zip', 2015: 'sdf15_1a.zip', 2016: 'Sdf16_1a.zip', 2017: 'sdf17_1a.zip', 2018: 'sdf18_1a.zip', 2019: 'sdf19_2a.zip', 2020: 'sdf20_2a_txt.zip', 2021: 'sdf21_2a_txt.zip', 2022: 'sdf22_2a_txt.zip', 2023: 'sdf23_2a.zip', 2024: 'sdf24_1a.txt' };
const num = (v) => { if (v === undefined || v === null) return null; const s = String(v).trim(); if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return null; const n = Number(s); return n < 0 ? null : n; };
export function readF33(fy) {
  const f = path.join(SRC, 'f33', F33_FILES[fy]); const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/); const h = lines[0].split('\t'); const ix = Object.fromEntries(h.map((k, i) => [k.trim(), i]));
  const out = [];
  for (const ln of lines.slice(1)) { if (!ln) continue; const c = ln.split('\t'); if (!String(c[ix.LEAID]).startsWith('31')) continue; const g = (k) => (ix[k] === undefined ? undefined : c[ix[k]]);
    out.push({ leaid: String(c[ix.LEAID]).trim(), name: g('NAME'), conum: g('CONUM'), v33: num(g('V33')), totalrev: num(g('TOTALREV')), tfedrev: num(g('TFEDREV')), tstrev: num(g('TSTREV')), tlocrev: num(g('TLOCREV')), totalexp: num(g('TOTALEXP')), tcurelsc: num(g('TCURELSC')), tcurinst: num(g('TCURINST')), tcapout: num(g('TCAPOUT')), raw_v33: g('V33'), raw_totalrev: g('TOTALREV') }); }
  return { header: h, rows: out };
}
const PP = [['nea_edu_ccd_fin_revenue_per_pupil', 'totalrev'], ['nea_edu_ccd_fin_revenue_fed_per_pupil', 'tfedrev'], ['nea_edu_ccd_fin_revenue_state_per_pupil', 'tstrev'], ['nea_edu_ccd_fin_revenue_local_per_pupil', 'tlocrev'], ['nea_edu_ccd_fin_expenditure_per_pupil', 'totalexp'], ['nea_edu_ccd_fin_current_spending_per_pupil', 'tcurelsc'], ['nea_edu_ccd_fin_instruction_per_pupil', 'tcurinst'], ['nea_edu_ccd_fin_capital_outlay_per_pupil', 'tcapout']];
async function passF33() {
  const sink = new Sinks(); let nrows = 0; const cov = {};
  for (let fy = 2010; fy <= 2024; fy++) {
    const year = fy - 1; const { rows } = readF33(fy); const dirYear = Math.max(2010, year); const lea = new Map((await rowsOf(`school-districts/ccd/directory/${dirYear}/?fips=31`)).map((l) => [l.leaid, l]));
    const tally = { fiscal_year: fy, year, leas_f33: rows.length, dir_year_used: dirYear, no_directory: 0 }; const U = new Units(); const per = `${year}-${String(fy % 100).padStart(2, '0')}`;
    for (const r of rows) {
      let L = lea.get(r.leaid);
      if (!L) { tally.no_directory++; const cc = String(r.conum ?? '').trim(); L = { leaid: r.leaid, lea_name: r.name, county_code: /^31\d{3}$/.test(cc) ? cc : null, city_location: null, zip_location: null, urban_centric_locale: null }; }
      for (const tg of leaTargets(L, year, null)) {
        const u = unitOf(U, tg); const mem = r.v33;
        for (const [id, k] of PP) { if (r[k] !== null && valid(mem) && mem > 0) { add(u, k, r[k]); add(u, k + '_mem', mem); } else u.bad[k] = (u.bad[k] || 0) + 1; }
        for (const k of ['totalrev', 'tfedrev', 'tstrev', 'tlocrev', 'tcurelsc']) if (r[k] !== null) add(u, 'T_' + k, r[k]);
        if (r.totalrev !== null && r.tfedrev !== null && r.tstrev !== null && r.tlocrev !== null) { add(u, 'sh_tot', r.totalrev); add(u, 'sh_fed', r.tfedrev); add(u, 'sh_st', r.tstrev); add(u, 'sh_loc', r.tlocrev); }
        if (u.geo === 'school_district') { u.f = r; }
      }
    }
    cov[fy] = tally;
    const ex = { fiscal_year: fy, period: per }; const qf = 'administrative_record; nominal_dollars; district_office_located_here_not_residents'; const src = 'NCES CCD F-33 School District Finance Survey (flat file)'; const vint = `F-33 FY${fy} (school year ${per})`;
    for (const u of U.m.values()) {
      for (const [id, k] of PP) { if (u.n[k] === undefined) continue; const nm = u.s[k], mem = u.s[k + '_mem']; const sup = mem < 100; const low = !!u.bad[k] && u.geo !== 'school_district';
        sink.push(u, mkRow(id, u, 'all', year, { value: sup ? null : r2(nm / mem), numerator: nm, denominator: mem, suppressed: sup, low, extra: ex, qf, source: src, vintage: vint })); nrows++; }
      for (const [id, k] of [['nea_edu_ccd_fin_revenue_total_usd', 'T_totalrev'], ['nea_edu_ccd_fin_current_spending_usd', 'T_tcurelsc']]) if (u.n[k] !== undefined) { sink.push(u, mkRow(id, u, 'all', year, { value: u.s[k], extra: ex, qf, source: src, vintage: vint })); nrows++; }
      if (u.n.sh_tot !== undefined) { const den = u.s.sh_tot; const sup = den < 100000; for (const [id, k] of [['nea_edu_ccd_fin_revenue_fed_share', 'sh_fed'], ['nea_edu_ccd_fin_revenue_state_share', 'sh_st'], ['nea_edu_ccd_fin_revenue_local_share', 'sh_loc']]) { sink.push(u, mkRow(id, u, 'all', year, { value: sup ? null : r2((100 * u.s[k]) / den), numerator: u.s[k], denominator: den, suppressed: sup, extra: ex, qf, source: src, vintage: vint })); nrows++; } }
    }
  }
  fs.writeFileSync(path.join(EVID, 'cov_f33.json'), JSON.stringify(cov, null, 1));
  sink.flush('f33', 'f33'); return nrows;
}

// =========================================================================================================== SAIPE
async function passSaipe() {
  const j = JSON.parse(fs.readFileSync(path.join(SRC, 'saipe-api', 'saipe_schdist_ne_2010_2025.json'), 'utf8')); const sink = new Sinks(); let nrows = 0; const cov = {};
  for (const y of [...new Set(j.map((r) => r.year))].sort()) {
    const rows = j.filter((r) => r.year === y); const lea = new Map((await rowsOf(`school-districts/ccd/directory/${Math.min(Math.max(y, 2010), 2024)}/?fips=31`)).map((l) => [l.leaid, l])); const U = new Units(); const per = String(y); const tally = { year: y, districts: rows.length, no_ccd_directory: 0 };
    const ex = { estimate_year: y, geocat: null }; const src = 'U.S. Census Bureau SAIPE school districts (Census API)'; const vint = `SAIPE ${y} school district estimates`;
    for (const r of rows) {
      const leaid = '31' + String(r.LEAID).padStart(5, '0'); const L = lea.get(leaid); if (!L) tally.no_ccd_directory++;
      const pop = num(r.SAEPOV5_17V_PT), pov = num(r.SAEPOV5_17RV_PT); if (pop === null || pov === null) { tally.missing = (tally.missing || 0) + 1; continue; }
      const dist = { code: leaid, name: r.SD_NAME, county: L?.county_code ?? null, city: L?.city_location ?? null, zip: L ? String(L.zip_location ?? '').slice(0, 5) : null, locale: L?.urban_centric_locale ?? null, grade: r.GRADE, geocat: r.GEOCAT, ratio: r.SAEPOVRAT5_17RV_PT };
      const ud = U.get('school_district', leaid, r.SD_NAME, null); ud.ex = { county_fips: dist.county, city: dist.city, zip: dist.zip, locale: dist.locale }; ud.saipe = dist; ud.s.pop = pop; ud.s.pov = pov; ud.n.pop = 1;
      const us = U.get('state', '31', 'Nebraska', null); add(us, 'pop', pop); add(us, 'pov', pov);
    }
    cov[y] = tally;
    for (const u of U.m.values()) {
      if (u.n.pop === undefined) continue; const pop = u.s.pop, pov = u.s.pov; const d = u.saipe; const sup = pop < 100;
      const e2 = d ? { ...ex, geocat: d.geocat, grade_range: d.grade, published_ratio_pct: d.ratio === undefined || d.ratio === null ? null : Number(d.ratio), saipe_sd_id: d.code } : { ...ex };
      const q = 'model_estimate; no_published_interval; district_boundary';
      sink.push(u, mkRow('nea_edu_ccd_saipe_children_5_17_count', u, 'all', y, { value: pop, extra: e2, qf: q, source: src, vintage: vint }));
      sink.push(u, mkRow('nea_edu_ccd_saipe_poverty_5_17_count', u, 'all', y, { value: pov, extra: e2, qf: q, source: src, vintage: vint }));
      sink.push(u, mkRow('nea_edu_ccd_saipe_poverty_5_17_share', u, 'all', y, { value: sup ? null : r2((100 * pov) / pop), numerator: pov, denominator: pop, suppressed: sup, extra: e2, qf: q, source: src, vintage: vint })); nrows += 3;
    }
  }
  fs.writeFileSync(path.join(EVID, 'cov_saipe.json'), JSON.stringify(cov, null, 1));
  sink.flush('saipe', 'saipe'); return nrows;
}

if ((process.argv[1] || '').endsWith('build_lea.mjs')) {
  const want = process.argv.slice(2); const run = (n) => !want.length || want.includes(n);
  if (run('lea')) await stage('lea_directory', passLea);
  if (run('f33')) await stage('f33_finance', passF33);
  if (run('saipe')) await stage('saipe', passSaipe);
  fs.writeFileSync(path.join(EVID, `counts_lea_${want.join('_') || 'all'}.json`), JSON.stringify(COUNTS, null, 1));
}
