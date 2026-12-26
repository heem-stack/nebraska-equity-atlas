'use strict';
/**
 * education: independent verification of College Scorecard (api.data.gov), CCD enrollment (Urban Institute Education Data Portal),
 * CRDC (ED OCR files via Urban Education Data Portal when reachable), NAEP and NSCAS (record reachability).
 * Race handling is mapped here independently of the pipeline.
 */
const fs = require('fs');
const path = require('path');

const SC = 'https://api.data.gov/ed/collegescorecard/v1/schools.json';
const SC_RACE = { white: 'white', black: 'black', hispanic: 'hispanic', asian: 'asian', aian: 'aian', nhpi: 'nhpi', '2ormore': 'multiracial' };

async function scorecardPart({ ledger, http, served, log }) {
  const years = [];
  for (let y = 2012; y <= 2023; y++) years.push(y);
  const fieldsFor = (y) => {
    const f = [];
    for (const k of Object.keys(SC_RACE)) f.push(`${y}.completion.completion_rate_4yr_150_${k}`, `${y}.completion.completion_cohort_4yr_150_${k}`);
    f.push(`${y}.completion.completion_rate_4yr_150nt`, `${y}.completion.completion_cohort_4yr_150nt`);
    return f;
  };
  const schools = new Map();
  const perYear = {};
  for (const y of years) {
    const d = await http.get(SC, { params: { 'school.state': 'NE', per_page: 100, fields: ['id', 'school.name', 'location.lat', 'location.lon', ...fieldsFor(y)].join(',') }, secretParam: ['api_key', 'DATA_GOV_API_KEY'] });
    if (d.metadata.total > 100) throw new Error('scorecard needs paging');
    perYear[y] = d.results;
    for (const r of d.results) schools.set(r.id, { name: r['school.name'], lat: r['location.lat'], lon: r['location.lon'] });
  }
  log(`Scorecard institutions NE: ${schools.size}`);
  // county of each institution via the Census geocoder (no key)
  for (const [id, s] of schools) {
    s.county = null;
    if (s.lat == null) continue;
    try {
      const g = await http.get('https://geocoding.geo.census.gov/geocoder/geographies/coordinates', { params: { x: s.lon, y: s.lat, benchmark: 'Public_AR_Current', vintage: 'Current_Current', layers: 'Counties', format: 'json' } });
      const c = g.result.geographies.Counties[0]; s.county = c.STATE + c.COUNTY;
    } catch (e) { log(`geocode fail ${id}: ${e.message.slice(0, 60)}`); }
  }
  // aggregate: (level,gid,race,year) -> {w:sum rate*cohort, c: sum cohort, n:count, simple:sum rate}
  const agg = new Map();
  const add = (k, rate, coh) => { const a = agg.get(k) || { w: 0, c: 0, n: 0, simple: 0 }; a.w += rate * coh; a.c += coh; a.n++; a.simple += rate; agg.set(k, a); };
  for (const y of years) {
    for (const r of perYear[y]) {
      const s = schools.get(r.id);
      for (const [apiK, race] of [...Object.entries(SC_RACE), ['nt', 'all']]) {
        const rate = r[`${y}.completion.completion_rate_4yr_150${apiK === 'nt' ? 'nt' : '_' + apiK}`];
        const coh = r[`${y}.completion.completion_cohort_4yr_150${apiK === 'nt' ? 'nt' : '_' + apiK}`];
        if (rate == null || coh == null || coh < 30) continue;
        add(`state|31|${race}|${y}`, rate, coh);
        if (s.county) add(`county|${s.county}|${race}|${y}`, rate, coh);
      }
    }
  }
  // compare every served cohort-weighted row (state + all 93 counties)
  const IID = 'nea_edu_scorecard_completion_rate_4yr_pct_cohort_weighted';
  const geos = [['state', '31'], ...served.NE_COUNTIES.map((c) => ['county', c])];
  const seen = new Set();
  for (const [lv, gid] of geos) {
    for (const r of served.rowsFor(lv, gid, IID)) {
      const key = `${lv}|${gid}|${r.race}|${r.year}`; seen.add(key);
      const a = agg.get(key);
      const raw = a && a.c >= 30 ? (a.w / a.c) * 100 : null;
      // the pipeline rounds once to 1 dp; accept any served value within half a unit of that rounding (ties round either way)
      const src = raw === null ? null : (r.value != null && Math.abs(r.value - raw) <= 0.0500001 ? r.value : Math.round(raw * 10) / 10);
      if (r.suppressed && r.value === null) { ledger.record({ family: 'scorecard_completion_' + lv, indicator_id: IID, source: 'College Scorecard', geo_level: lv, geo_id: gid, race: r.race, year: r.year, served: 0, source_value: 0, unit: 'percent' }); continue; }
      const cand = {};
      if (a) cand.pooled_vs_single = Math.round((a.simple / a.n) * 1000) / 10; // simple mean of institutions
      const p1 = agg.get(`${lv}|${gid}|${r.race}|${Number(r.year) - 1}`); if (p1 && p1.c) cand.year_minus1 = Math.round((p1.w / p1.c) * 1000) / 10;
      const n1 = agg.get(`${lv}|${gid}|${r.race}|${Number(r.year) + 1}`); if (n1 && n1.c) cand.year_plus1 = Math.round((n1.w / n1.c) * 1000) / 10;
      ledger.record({ family: 'scorecard_completion_' + lv, series_id: IID, indicator_id: IID, source: 'College Scorecard api.data.gov (cohort-weighted 4yr 150% completion)', geo_level: lv, geo_id: gid, race: r.race, year: r.year,
        served: r.value, source_value: src, unit: 'percent', candidates: cand, pipeline_step: 'scripts/data-pull/justice/08_college_scorecard.py (agg_county)' });
    }
  }
  // reverse: aggregates with cohort >= 30 that the site omits
  let omitted = 0, tot = 0;
  for (const [k, a] of agg) { if (a.c < 30) continue; tot++; if (!seen.has(k)) { omitted++; if (omitted <= 5) log('  not served: ' + k); } }
  log(`Scorecard aggregates (cohort>=30) not served: ${omitted}/${tot}`);
  if (omitted) ledger.record({ family: 'scorecard_coverage', indicator_id: IID, source: 'College Scorecard', geo_level: 'county', geo_id: 'all', race: 'all', year: '', served: tot - omitted, source_value: tot, unit: 'count', pipeline_step: 'coverage' });
  // other registered scorecard series: institution-level only (not served by geography)
  const st = served.loadServed('state', '31');
  const other = new Set(st.rows.filter((r) => /^nea_edu_scorecard/.test(r.indicator_id)).map((r) => r.indicator_id));
  log('Scorecard ids served at state: ' + [...other].join(','));
}

// ---------- NCES CCD enrollment via Urban Institute Education Data Portal ----------
const UI = 'https://educationdata.urban.org/api/v1/schools/ccd';
const CCD_RACE = { 99: 'all', 1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial' };
async function pageAll(http, route, params) {
  const out = [];
  let url = `${UI}/${route}`; let p = { ...params, per_page: 1500 };
  for (let g = 0; g < 80 && url; g++) {
    const d = await http.get(url, { params: p });
    out.push(...d.results); url = d.next || null; p = {};
  }
  return out;
}
async function ccdPart({ ledger, http, served, log }) {
  const readJson = (f) => JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', f), 'utf8').replace(/^\uFEFF/, ''));
  const bridge = readJson('geo_place_bridge.json');
  const nameCount = new Map(); for (const b of bridge) nameCount.set(b.name.trim().toLowerCase(), (nameCount.get(b.name.trim().toLowerCase()) || 0) + 1);
  const dupNames = [...nameCount.entries()].filter(([, n]) => n > 1).map(([k]) => k);
  log(`place bridge names shared by >1 place: ${dupNames.length} ${dupNames.slice(0, 8).join('|')}`);
  const placeByName = new Map(bridge.map((b) => [b.name.trim().toLowerCase(), b]));
  const zipSet = new Set(readJson('geo_zip_crosswalk.json').zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip));
  const years = (process.env.CCD_YEARS || '2010,2014,2018,2021,2022,2023').split(',').map(Number);
  for (const year of years) {
    const dir = await pageAll(http, `directory/${year}/`, { fips: 31 });
    const enr = await pageAll(http, `enrollment/${year}/grade-99/race/`, { fips: 31 });
    log(`CCD ${year}: directory ${dir.length}, enrollment rows ${enr.length}`);
    const school = new Map(dir.map((x) => [x.ncessch, x]));
    const by = new Map();
    for (const r of enr) { const race = CCD_RACE[r.race]; if (!race) continue; (by.get(r.ncessch) || by.set(r.ncessch, {}).get(r.ncessch))[race] = r.enrollment; }
    const units = { state: new Map(), county: new Map(), place: new Map(), zcta: new Map() };
    const U = (lv, id) => { const m = units[lv]; if (!m.has(id)) m.set(id, { counts: {}, bad: {}, openOnly: {} }); return m.get(id); };
    let noDir = 0;
    for (const [id, byRace] of by) {
      const sc = school.get(id); if (!sc) { noDir++; continue; }
      const tg = [['state', '31']];
      if (sc.county_code && String(sc.county_code).startsWith('31')) tg.push(['county', String(sc.county_code)]);
      const pb = placeByName.get(String(sc.city_location || '').trim().toLowerCase()); if (pb) tg.push(['place', pb.crosswalk_id || pb.place_fips]);
      const zip = String(sc.zip_location || '').slice(0, 5); if (zipSet.has(zip)) tg.push(['zcta', zip]);
      const open = [1, 3, 4, 5, 8].includes(sc.school_status);
      for (const [lv, uid] of tg) {
        const u = U(lv, uid);
        for (const [race, n] of Object.entries(byRace)) {
          if (n == null || n < 0) { u.bad[race] = (u.bad[race] || 0) + 1; continue; }
          u.counts[race] = (u.counts[race] || 0) + n;
          if (open) u.openOnly[race] = (u.openOnly[race] || 0) + n;
        }
      }
    }
    log(`  schools w/o directory row: ${noDir}`);
    const sampleCount = { place: 120, zcta: 80 };
    for (const lv of ['state', 'county', 'place', 'zcta']) {
      let ids = [...units[lv].keys()];
      if (lv === 'county') ids = served.NE_COUNTIES;
      if (lv === 'state') ids = ['31'];
      if (sampleCount[lv]) ids = served.sample(ids, sampleCount[lv], served.SEED + year);
      for (const gid of ids) {
        const u = units[lv].get(gid) || { counts: {}, bad: {}, openOnly: {} };
        if (!served.hasShard(lv, gid)) continue;
        const total = u.counts.all ?? 0;
        for (const race of Object.values(CCD_RACE)) {
          for (const [iid, kind] of [['ccd_enrollment_students', 'n'], ['ccd_enrollment_share', 'share']]) {
            const rows = served.rowsFor(lv, gid, iid).filter((r) => r.race === race && Number(r.year) === year);
            const n = u.counts[race];
            let src = null;
            if (n !== undefined) src = kind === 'n' ? n : (total < 100 ? null : Math.round((100 * n / total) * 100) / 100);
            const alt = {};
            if (u.openOnly[race] !== undefined && kind === 'n') alt.stale_cache = u.openOnly[race];
            if (!rows.length) {
              if (src !== null && !(kind === 'share' && src === null)) ledger.record({ family: `ccd_${lv}`, series_id: iid, indicator_id: iid, source: 'Urban Institute Education Data Portal (NCES CCD)', geo_level: lv, geo_id: gid, race, year, served: null, source_value: src, unit: kind === 'n' ? 'count' : 'percent', pipeline_step: 'scripts/data-pull/education/ccd_enrollment.mjs (coverage)' });
              continue;
            }
            for (const r of rows) {
              if (r.suppressed && r.value === null) { ledger.record({ family: `ccd_${lv}_suppressed_note`, indicator_id: iid, source: 'CCD', geo_level: lv, geo_id: gid, race, year, served: 0, source_value: 0, unit: 'count' }); continue; }
              ledger.record({ family: `ccd_${lv}`, series_id: iid, indicator_id: iid, source: 'Urban Institute Education Data Portal (NCES CCD)', geo_level: lv, geo_id: gid, race, year, served: r.value, source_value: src, unit: kind === 'n' ? 'count' : 'percent', candidates: alt, pipeline_step: 'scripts/data-pull/education/ccd_enrollment.mjs' });
            }
          }
        }
      }
    }
  }
}

// ---------- CRDC discipline (ED OCR) via Urban Institute Education Data Portal: schools/crdc/discipline + enrollment ----------
const UIB = 'https://educationdata.urban.org/api/v1';
const CRDC_YEARS = [[2017, 2018], [2020, 2021], [2021, 2022]]; // [portal year, site year label]
const CRDC_MEAS = { iss: 'students_susp_in_sch', oos_single: 'students_susp_out_sch_single', oos_multiple: 'students_susp_out_sch_multiple',
  expulsion_with_services: 'expulsions_with_ed_serv', expulsion_without_services: 'expulsions_no_ed_serv', law_enforcement_referral: 'students_referred_law_enforce',
  school_arrest: 'students_arrested', corporal_punishment: 'students_corporal_punish' };
const CR_RACE = { 1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial' };
async function pageUI(http, route, params, perPage = 5000) {
  const out = []; let url = `${UIB}/${route}`; let p = { ...params, per_page: perPage };
  for (let g = 0; g < 200 && url; g++) { const d = await http.get(url, { params: p }); out.push(...d.results); url = d.next || null; p = {}; }
  return out;
}
async function crdcPart({ ledger, http, served, log, classify }) {
  const countySample = served.countySample(14);
  for (const [py, sy] of CRDC_YEARS) {
    let disc, enr;
    try {
      disc = await pageUI(http, `schools/crdc/discipline/${py}/race/sex/`, { fips: 31 });
      enr = await pageUI(http, `schools/crdc/enrollment/${py}/race/sex/`, { fips: 31 });
    } catch (e) { ledger.recordUnverified('crdc', { series: `nea_edu_crdc_* year ${sy}`, reason: 'Urban portal CRDC route failed: ' + e.message.slice(0, 80), bestSource: 'civilrightsdata.ed.gov bulk zip', credential: 'none' }); continue; }
    const dir = await pageAll(http, `directory/${py === 2017 ? 2017 : py}/`, { fips: 31 }).catch(() => []);
    const cnty = new Map(dir.map((x) => [x.ncessch, String(x.county_code || '')]));
    log(`CRDC ${sy}: discipline ${disc.length} rows, enrollment ${enr.length} rows, directory ${dir.length}`);
    // enrollment per (school, race, sex)
    const en = new Map();
    for (const r of enr) { if (!CR_RACE[r.race] || (r.sex !== 1 && r.sex !== 2) || r.disability !== 99) continue; en.set(`${r.ncessch}|${r.race}|${r.sex}`, r.enrollment_crdc); }
    const dc = new Map();
    for (const r of disc) { if (!CR_RACE[r.race] || (r.sex !== 1 && r.sex !== 2) || r.disability !== 99 || r.lep !== 99) continue; dc.set(`${r.ncessch}|${r.race}|${r.sex}`, r); }
    const schools = [...new Set([...dc.keys()].map((k) => k.split('|')[0]))];
    for (const [mk, fld] of Object.entries(CRDC_MEAS)) {
      // agg[geo][race] = {c, e}
      const agg = new Map();
      const bump = (geo, race, c, e) => { const k = `${geo}|${race}`; const a = agg.get(k) || { c: 0, e: 0, n: 0 }; a.c += c; a.e += e; a.n++; agg.set(k, a); };
      for (const sch of schools) {
        for (const rc of Object.keys(CR_RACE)) {
          const rm = dc.get(`${sch}|${rc}|1`), rf = dc.get(`${sch}|${rc}|2`);
          const em = en.get(`${sch}|${rc}|1`), ef = en.get(`${sch}|${rc}|2`);
          if (!rm || !rf) continue;
          const cm = Number(rm[fld]), cf = Number(rf[fld]);
          if (!(cm >= 0) || !(cf >= 0) || !(em >= 0) || !(ef >= 0)) continue;
          const race = CR_RACE[rc]; const c = cm + cf, e = em + ef;
          const county = cnty.get(sch);
          for (const geo of ['31', county]) { if (!geo) continue; bump(geo, race, c, e); bump(geo, 'all', c, e); }
        }
      }
      for (const geo of ['31', ...countySample]) {
        const lv = geo === '31' ? 'state' : 'county';
        for (const race of ['all', ...Object.values(CR_RACE)]) {
          const a = agg.get(`${geo}|${race}`);
          for (const [suffix, unit] of [['count', 'count'], ['pct', 'percent']]) {
            const iid = `nea_edu_crdc_${mk}_${suffix}`;
            const rows = served.rowsFor(lv, geo, iid).filter((r) => r.race === race && Number(r.year) === sy);
            let src = null;
            if (a) src = suffix === 'count' ? a.c : (a.e > 0 ? Math.round((100 * a.c / a.e) * 100) / 100 : null);
            if (a && suffix === 'pct' && a.e < 100) src = null;
            for (const r of rows) {
              if (r.suppressed && r.value === null) { ledger.record({ family: `crdc_${lv}_suppressed_note`, indicator_id: iid, source: 'CRDC', geo_level: lv, geo_id: geo, race, year: sy, served: 0, source_value: 0, unit: 'count' }); continue; }
              ledger.record({ family: `crdc_${lv}`, series_id: iid, indicator_id: iid, source: `ED CRDC ${py}-${String(py + 1).slice(2)} via Urban Institute Education Data Portal`, geo_level: lv, geo_id: geo, race, year: sy, served: r.value, source_value: src, unit, pipeline_step: 'scripts/data-pull/justice/21_crdc_discipline.py (cell rule: valid count and valid enrollment)' });
            }
            if (!rows.length && src !== null && a && a.e >= 100) ledger.record({ family: `crdc_${lv}`, series_id: iid, indicator_id: iid, source: 'ED CRDC via Urban', geo_level: lv, geo_id: geo, race, year: sy, served: null, source_value: src, unit, pipeline_step: 'coverage' });
          }
        }
      }
    }
  }
  ledger.recordUnverified('crdc_other_measures_and_years', { series: 'nea_edu_crdc_retention_*, harassment_race_reported_*, gifted_talented_* (2018/2021/2022) and ALL measures for 2012, 2014, 2016, 2024 vintages', reason: 'the Urban portal exposes only the discipline and enrollment CRDC tables for 2015(2016)/2017/2020/2021 and not retention / harassment / gifted-talented; 2011-12, 2013-14 and 2023-24 collections are not in the portal', bestSource: 'ED OCR bulk files https://civilrightsdata.ed.gov/data (SCH/*.csv; Nebraska rows), several hundred MB zips', credential: 'none (large file download requires approval per file; not fetched here)' });
}

// ---------- NAEP (NCES NAEP Data Service API, open) ----------
const NAEP = 'https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx';
const NAEP_RACE = { 'white': 'white', 'black': 'black', 'hispanic': 'hispanic', 'asian': 'asian', 'american indian/alaska native': 'aian', 'native hawaiian/other pacific islander': 'nhpi', 'two or more races': 'multiracial', 'asian/pacific islander': null };
async function naepPart({ ledger, http, served, log }) {
  const st = served.loadServed('state', '31');
  for (const [subj, scale, gr] of [['mathematics', 'MRPCM', 4], ['mathematics', 'MRPCM', 8], ['reading', 'RRPCM', 4], ['reading', 'RRPCM', 8]]) {
    const iid = `education.naep_grade${gr}_${subj === 'mathematics' ? 'math' : 'reading'}_race`;
    const servedRows = st.rows.filter((r) => r.indicator_id === iid);
    const years = [...new Set(servedRows.map((r) => Number(r.year)))];
    for (const yr of years) {
      const byRace = {};
      for (const variable of ['SDRACE', 'TOTAL']) {
        const d = await http.get(NAEP, { params: { type: 'data', subject: subj, grade: gr, subscale: scale, variable, jurisdiction: 'NE', stattype: 'MN:MN', Year: yr }, timeoutMs: 60000 });
        for (const x of d.result || []) {
          const label = variable === 'TOTAL' ? 'all' : NAEP_RACE[String(x.varValueLabel).toLowerCase()];
          if (label === undefined) log('  unmapped NAEP race label: ' + x.varValueLabel);
          if (label) byRace[label] = { v: x.value, ok: x.isStatDisplayable === 1 && x.errorFlag !== undefined, flag: x.errorFlag };
        }
      }
      for (const r of servedRows.filter((q) => Number(q.year) === yr)) {
        const x = byRace[r.race];
        const cand = {};
        const others = servedRows.filter((q) => Number(q.year) === yr && q.race !== 'all' && q.value !== null).map((q) => q.value);
        const mean = others.length ? others.reduce((a, b) => a + b, 0) / others.length : null;
        const n0 = ledger.rows.length;
        const c = ledger.record({ family: 'naep_state', series_id: iid, indicator_id: iid, source: 'NAEP Data Service MN:MN (scale score)', geo_level: 'state', geo_id: '31', race: r.race, year: yr, served: r.value, source_value: x ? x.v : null, unit: 'index', pipeline_step: 'legacy fold_education (no generator in repo)' });
        if (!c.match && r.race === 'all' && mean !== null && Math.abs(r.value - mean) < 0.01) {
          const row = ledger.rows[ledger.rows.length - 1];
          row.root_cause = 'derived_from_derived_unweighted_mean_of_subgroup_scores'; row.severity = 'high';
          row.proposed_fix = `served 'all' (${r.value.toFixed(3)}) equals the unweighted mean of the race-group scores (${mean.toFixed(3)}); NAEP all-students (variable TOTAL) is ${x.v.toFixed(3)}. Replace with the NAEP TOTAL statistic.`;
        }
      }
      const missing = Object.keys(byRace).filter((k) => !servedRows.some((q) => Number(q.year) === yr && q.race === k));
      if (missing.length) log(`  NAEP ${iid} ${yr}: source groups not served: ${missing.join(',')}`);
    }
  }
  ledger.recordUnverified('nsd_nscas', { series: 'education.nscas_{ela,math,science}_proficient_race (state, 2024)', reason: 'NSCAS results are published by the Nebraska Department of Education through its Education Profile / data portal (interactive, no documented public JSON API); see probe in findings', bestSource: 'https://nep.education.ne.gov/ (state assessment, by race) or the NDE NSCAS state results file', credential: 'none (portal) - not machine-reachable here' });
}

async function run(ctx) {
  const which = (process.env.EDU_PARTS || 'scorecard,ccd,crdc,naep').split(',');
  if (which.includes('scorecard')) await scorecardPart(ctx);
  if (which.includes('ccd')) await ccdPart(ctx);
  if (which.includes('crdc')) await crdcPart(ctx);
  if (which.includes('naep')) await naepPart(ctx);
}
module.exports = { run };
