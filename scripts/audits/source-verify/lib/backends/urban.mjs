// source-verify / lib / backends / urban.mjs
// Urban Institute Education Data Portal API (https://educationdata.urban.org/api/v1, open, no key) -> the 86 "ccd-urban" series: NCES CCD (schools and
// districts), EDFacts (assessments, graduation), MEPS poverty, school locale, plus SAIPE school districts (Census API) and F-33 finance (Urban mirror).
//
// Method (exhaustive, no sampling): for every served year the Nebraska response (`fips=31`) of each endpoint a generator reads is fetched in full
// (all pages) through the origin cache (lib/cache.mjs: request-hash keyed, offline mode, throttle), the generator's own aggregation is re-implemented
// here from the raw rows (school / district location -> state, county, place by exact city name, current ZCTA; sums of counts; shares; pooled
// 3-collection windows; EDFacts range pooling), and every served cell is compared with the cell derived this way (lib/compare.mjs).
// The generators are: scripts/data-pull/education/{ccd_enrollment.mjs, ccd/build_school.mjs, ccd/build_lea.mjs, assess/build_edfacts.py},
// scripts/data-pull/rural/sources/ccd-locale.mjs. The geography references (place bridge, current ZCTA list) are INPUTS read from public/data.
//
// Origin honesty: for series whose generator read the Urban API, the API is the origin. For F-33 finance (generator: NCES flat files) the Urban finance
// endpoint is a MIRROR: its cells are tagged `mirror:` in the sub-reason and in urban-detail output. For FTE series (generator: NCES staff files; Urban
// truncates FTE to whole numbers) no exact comparison exists: the cells stay UNVERIFIABLE (bulk_file_not_api) and only a consistency bound is reported.
// SAIPE school-district estimates are re-derived from the Census API (origin) with the project's CENSUS_API_KEY read in-process by name.
import fs from 'node:fs';
import path from 'node:path';
import { cachedGet, isOffline } from '../cache.mjs';
import { compareCell, STATUS } from '../compare.mjs';
import { PUBLIC_DATA, atomicWrite } from '../paths.mjs';

export const SYSTEM = 'urban-education-data-api';
const BASE = process.env.SOURCE_VERIFY_URBAN_BASE || 'https://educationdata.urban.org/api/v1';
const PER_PAGE = 3000;

// ------------------------------------------------------------------------------------------------------------------------------------- fetch layer
/** all pages of one Nebraska route through the cache. Returns { status: 'ok'|'nf'|'missing'|'blocked', rows, first, last } */
export async function fetchUrbanRows(route, { base = BASE, vintage, rec } = {}) {
  let url = `${base}/${route}?fips=31&per_page=${PER_PAGE}`;
  const rows = []; let first = null, last = null, pages = 0;
  for (let guard = 0; url && guard < 600; guard++) {
    const r = await cachedGet({ source: 'urban', vintage: String(vintage ?? 'all'), url, gapMs: 400 });
    if (r.status === 'missing') return { status: 'missing', rows: [] };
    if (r.status === 'blocked') return { status: 'blocked', rows: [] };
    if (r.status === 'nf' || !r.body) return { status: pages ? 'ok' : 'nf', rows };
    if (rec) rec.noteOrigin(SYSTEM, route.replace(/\/\d{4}\/.*$/, '/').replace(/\/$/, ''), vintage, r.fetched_at, r.from);
    pages++;
    if (r.fetched_at) { if (!first || r.fetched_at < first) first = r.fetched_at; if (!last || r.fetched_at > last) last = r.fetched_at; }
    const b = r.body; if (Array.isArray(b.results)) rows.push(...b.results);
    url = b.next || null;
  }
  return { status: 'ok', rows, first, last };
}

const SAIPE_GEOS = ['school district (unified)', 'school district (elementary)', 'school district (secondary)'];
async function fetchSaipe(year, rec) {
  const out = []; let nf = 0;
  for (const g of SAIPE_GEOS) {
    const url = `https://api.census.gov/data/timeseries/poverty/saipe/schdist?get=SD_NAME,LEAID,SAEPOV5_17V_PT,SAEPOV5_17RV_PT&for=${encodeURIComponent(g)}:*&in=state:31&time=${year}`;
    const r = await cachedGet({ source: 'census', vintage: 'timeseries', url, keyParam: { name: 'key', env: 'CENSUS_API_KEY' } });
    if (r.status === 'missing') return { status: 'missing', rows: [] };
    if (r.status === 'blocked') return { status: 'blocked', rows: [] };
    if (r.status === 'nf' || !Array.isArray(r.body)) { nf++; continue; }
    if (rec) rec.noteOrigin('census-saipe', 'schdist', year, r.fetched_at, r.from);
    const [h, ...d] = r.body; for (const x of d) out.push(Object.fromEntries(h.map((k, i) => [k, x[i]])));
  }
  return { status: nf === SAIPE_GEOS.length ? 'nf' : 'ok', rows: out };
}

// ------------------------------------------------------------------------------------------------------------------------------------- geography
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
export function loadGeo() {
  const bridge = readJson(path.join(PUBLIC_DATA, 'geo_place_bridge.json'));
  const zips = readJson(path.join(PUBLIC_DATA, 'geo_zip_crosswalk.json')).zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip);
  return { placeByName: new Map(bridge.map((b) => [b.name.trim().toLowerCase(), b])), zipSet: new Set(zips) };
}
/** [level, id] pairs a school or district record (by its LOCATION) contributes to */
export function targetsOf(geo, s) {
  const t = [['state', '31']];
  const cc = String(s.county_code ?? '');
  if (cc.startsWith('31') && cc.length === 5) t.push(['county', cc]);
  const pb = geo.placeByName.get(String(s.city_location ?? '').trim().toLowerCase());
  if (pb) t.push(['place', pb.city_id]);
  const zip = String(s.zip_location ?? '').slice(0, 5);
  if (geo.zipSet.has(zip)) t.push(['zcta', zip]);
  return t;
}

// ------------------------------------------------------------------------------------------------------------------------------------- context
export function buildContext({ geo, fetchRows, fetchSaipeRows }) {
  const memo = new Map();
  const once = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };
  const dirOf = (route) => once(route, async () => { const r = await fetchRows(route); return { status: r.status, rows: r.rows, map: new Map(r.rows.map((s) => [s.ncessch ?? s.leaid, s])) }; });
  return {
    geo, fetch: (route) => fetchRows(route), saipe: (y) => (fetchSaipeRows ? fetchSaipeRows(y) : Promise.resolve({ status: 'nf', rows: [] })),
    dir: (y) => dirOf(`schools/ccd/directory/${y}/`), lea: (y) => dirOf(`school-districts/ccd/directory/${y}/`),
  };
}

// ------------------------------------------------------------------------------------------------------------------------------------- helpers
const r2 = (x) => Math.round(x * 100) / 100;
const r4 = (x) => Math.round(x * 10000) / 10000;
/** Python round(x, 2) (the EDFacts generator): correctly rounded, exact binary ties (odd multiples of 1/8) go to the even hundredth; JS toFixed would take the larger */
export const py2 = (x) => { if (Number.isInteger(x * 8) && !Number.isInteger(x * 4)) { const n = Math.floor(x * 100); return (n % 2 === 0 ? n : n + 1) / 100; } return Number(x.toFixed(2)); };
const valid = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const RACE = { 99: 'all', 1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial' };
const RACES = ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];
const OPEN = new Set([1, 3, 4, 5, 8]);

class Units {
  constructor() { this.m = new Map(); }
  get(geo, id) { const k = geo + '|' + id; let u = this.m.get(k); if (!u) { u = { geo, id, s: {}, n: {}, bad: {} }; this.m.set(k, u); } return u; }
  [Symbol.iterator]() { return this.m.values(); }
}
function add(u, key, v) { if (valid(v)) { u.s[key] = (u.s[key] || 0) + v; u.n[key] = (u.n[key] || 0) + 1; } else u.bad[key] = (u.bad[key] || 0) + 1; }

class Out {
  constructor() { this.cells = new Map(); this.status = new Map(); this.fte = new Map(); this.hist = new Map(); }
  put(id, level, gid, race, year, c) { let m = this.cells.get(id); if (!m) { m = new Map(); this.cells.set(id, m); } m.set([level, gid, race, year].join('|'), c); }
  setStatus(fam, year, st) { this.status.set(`${fam}|${year}`, st); }
}
/** combine the status of several responses: any missing -> missing, any blocked -> blocked, any empty -> nf */
const combine = (...rs) => (rs.some((r) => r.status === 'missing') ? 'missing' : rs.some((r) => r.status === 'blocked') ? 'blocked' : rs.every((r) => r.status === 'ok' && r.rows.length) ? 'ok' : 'nf');

const cellOf = (value, o = {}) => ({ value, suppressed: !!o.suppressed, reason: o.reason ?? null, num: o.num ?? null, den: o.den ?? null, low: !!o.low, transform: o.transform ?? null, mirror: !!o.mirror });
const SUM = 'sum_of_school_counts', SHARE = 'share_pct_num_over_den';

// ------------------------------------------------------------------------------------------------------------------------------------- family: enroll
async function famEnroll(ctx, y, out) {
  const d = await ctx.dir(y); const e = await ctx.fetch(`schools/ccd/enrollment/${y}/grade-99/race/`);
  const st = combine(d, e); out.setStatus('enroll', y, st); if (st !== 'ok') return;
  const U = new Units(); const bySchool = new Map();
  for (const r of e.rows) { if (!RACE[r.race]) continue; (bySchool.get(r.ncessch) ?? bySchool.set(r.ncessch, {}).get(r.ncessch))[RACE[r.race]] = r.enrollment; }
  for (const [id, byRace] of bySchool) {
    const s = d.map.get(id); if (!s) continue;
    for (const [g, gid] of targetsOf(ctx.geo, s)) { const u = U.get(g, gid); for (const [race, n] of Object.entries(byRace)) { if (n === null || n === undefined || n < 0) { u.bad[race] = (u.bad[race] || 0) + 1; continue; } u.s[race] = (u.s[race] || 0) + n; } }
  }
  for (const u of U) {
    const total = u.s.all ?? 0;
    for (const race of RACES) {
      if (u.s[race] === undefined) continue; const n = u.s[race]; const sup = total < 100;
      out.put('ccd_enrollment_students', u.geo, u.id, race, y, cellOf(n, { transform: SUM }));
      out.put('ccd_enrollment_share', u.geo, u.id, race, y, cellOf(r2((100 * n) / total), { suppressed: sup, reason: sup ? 'low_n' : null, num: n, den: total, transform: SHARE }));
    }
  }
}

// ------------------------------------------------------------------------------------------------------------------------------------- pooled windows (counts summed, never percentages averaged)
function pushHist(out, name, u, race, y, c) { const k = `${name}|${u.geo}|${u.id}|${race}`; let h = out.hist.get(k); if (!h) { h = { name, geo: u.geo, id: u.id, race, years: {} }; out.hist.set(k, h); } h.years[y] = c; }
function finishPooled(out) {
  for (const h of out.hist.values()) {
    const ys = Object.keys(h.years).map(Number).sort((a, b) => a - b); if (ys.length < 2) continue;
    const covRule = h.name === 'frpl';
    for (const y of ys) {
      const w = ys.filter((x) => x >= y - 2 && x <= y); if (w.length < 2) continue;
      let num = 0, den = 0, enrAll = 0, low = false; for (const x of w) { const c = h.years[x]; num += c.num; den += c.den; low = low || c.low; enrAll += c.enrAll ?? 0; }
      const cov = covRule && enrAll > 0 ? r4(den / enrAll) : null; const sup = den < 100 || (cov !== null && cov < 0.5);
      const id = h.name === 'frpl' ? 'nea_edu_ccd_frpl_share_pooled3yr' : 'nea_edu_ccd_female_share_pooled3yr';
      out.put(id, h.geo, h.id, h.race, y, cellOf(r2((100 * num) / den), { suppressed: sup, reason: sup ? (den < 100 ? 'low_n' : 'low_coverage') : null, num, den, low, transform: 'pooled_3_collections_share' }));
    }
  }
  out.hist.clear();
}

// ------------------------------------------------------------------------------------------------------------------------------------- family: sex
async function famSex(ctx, y, out) {
  const d = await ctx.dir(y); const e = await ctx.fetch(`schools/ccd/enrollment/${y}/grade-99/race/sex/`);
  const st = combine(d, e); out.setStatus('sex', y, st); if (st !== 'ok') return;
  const U = new Units(); const tcache = new Map();
  for (const r of e.rows) {
    const race = RACE[r.race]; if (!race) continue; const key = r.sex === 2 ? 'F|' + race : r.sex === 1 ? 'M|' + race : r.sex === 99 ? 'T|' + race : null; if (!key) continue;
    const s = d.map.get(r.ncessch); if (!s) continue;
    let tg = tcache.get(r.ncessch); if (!tg) { tg = targetsOf(ctx.geo, s); tcache.set(r.ncessch, tg); }
    for (const [g, gid] of tg) add(U.get(g, gid), key, r.enrollment);
  }
  for (const u of U) for (const race of RACES) {
    const F = u.s['F|' + race], M = u.s['M|' + race]; let T = u.s['T|' + race];
    if (F === undefined && M === undefined) continue;
    const bad = !!(u.bad['F|' + race] || u.bad['M|' + race] || u.bad['T|' + race]);
    if (T === undefined && F !== undefined && M !== undefined) T = F + M;
    if (T === 0 && F === 0 && M === 0) continue;
    if (F !== undefined) out.put('nea_edu_ccd_female_students', u.geo, u.id, race, y, cellOf(F, { low: bad, transform: SUM }));
    if (M !== undefined) out.put('nea_edu_ccd_male_students', u.geo, u.id, race, y, cellOf(M, { low: bad, transform: SUM }));
    if (F !== undefined && T !== undefined) {
      const sup = T < 100;
      out.put('nea_edu_ccd_female_share', u.geo, u.id, race, y, cellOf(r2((100 * F) / T), { suppressed: sup, reason: sup ? 'low_n' : null, num: F, den: T, low: !sup && bad, transform: SHARE }));
      pushHist(out, 'female', u, race, y, { num: F, den: T, low: bad });
    }
  }
}

// ------------------------------------------------------------------------------------------------------------------------------------- family: grade bands
const BANDS = { pk: 'nea_edu_ccd_prek_students', k: 'nea_edu_ccd_kindergarten_students', g1_5: 'nea_edu_ccd_grades1_5_students', g6_8: 'nea_edu_ccd_grades6_8_students', g9_12: 'nea_edu_ccd_grades9_12_students' };
const bandOf = (g) => (g === -1 ? 'pk' : g === 0 ? 'k' : g >= 1 && g <= 5 ? 'g1_5' : g >= 6 && g <= 8 ? 'g6_8' : g >= 9 && g <= 12 ? 'g9_12' : null);
async function famGrade(ctx, y, out) {
  const d = await ctx.dir(y); const U = new Units(); const tcache = new Map(); const rs = [d];
  for (const g of ['pk', '0', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    const e = await ctx.fetch(`schools/ccd/enrollment/${y}/grade-${g}/race/`); rs.push(e);
    for (const r of e.rows) {
      const race = RACE[r.race]; if (!race) continue; const band = bandOf(r.grade); if (!band) continue;
      const s = d.map.get(r.ncessch); if (!s) continue;
      let tg = tcache.get(r.ncessch); if (!tg) { tg = targetsOf(ctx.geo, s); tcache.set(r.ncessch, tg); }
      for (const [gg, gid] of tg) add(U.get(gg, gid), band + '|' + race, r.enrollment);
    }
  }
  // grades that do not exist for a year answer 404: only a missing (offline miss) or blocked response, or an empty directory / no grade rows at all, changes the status
  const st = rs.some((r) => r.status === 'missing') ? 'missing' : rs.some((r) => r.status === 'blocked') ? 'blocked' : d.status === 'ok' && d.rows.length && rs.slice(1).some((r) => r.rows.length) ? 'ok' : 'nf';
  out.setStatus('grade', y, st); if (st !== 'ok') return;
  for (const u of U) {
    const rt = {}; for (const [k, v] of Object.entries(u.s)) { const race = k.split('|')[1]; rt[race] = (rt[race] || 0) + v; }
    for (const [band, id] of Object.entries(BANDS)) for (const race of RACES) {
      const k = band + '|' + race; if (u.n[k] === undefined) continue; if (!rt[race]) continue;
      out.put(id, u.geo, u.id, race, y, cellOf(u.s[k], { low: !!u.bad[k], transform: SUM }));
    }
  }
}

// ------------------------------------------------------------------------------------------------------------------------------------- family: school directory (counts, lunch, direct certification)
async function famDir(ctx, y, out) {
  const d = await ctx.dir(y); out.setStatus('dir', y, combine(d)); if (d.status !== 'ok' || !d.rows.length) return;
  const U = new Units();
  for (const s of d.map.values()) {
    const open = OPEN.has(s.school_status);
    for (const [g, gid] of targetsOf(ctx.geo, s)) {
      const u = U.get(g, gid);
      if (open) {
        add(u, 'sch', 1); const lv = s.school_level; add(u, lv === 1 ? 'lv1' : lv === 2 ? 'lv2' : lv === 3 ? 'lv3' : 'lv4', 1);
        if (valid(s.title_i_schoolwide)) add(u, 'tsw', s.title_i_schoolwide === 1 ? 1 : 0);
        if (valid(s.virtual)) add(u, 'virt', s.virtual === 1 ? 1 : 0);
      }
      const enr = s.enrollment; if (valid(enr)) add(u, 'enr', enr);
      const lunchEnr = valid(enr) ? enr : null;
      for (const [k, f] of [['frpl', s.free_or_reduced_price_lunch], ['free', s.free_lunch], ['dc', s.direct_certification]]) {
        if (valid(f) && lunchEnr !== null) { add(u, k, f); add(u, k + '_den', lunchEnr); } else if (f !== null && f !== undefined && f < 0) u.bad[k] = (u.bad[k] || 0) + 1;
      }
      // FTE: the generator reads the NCES staff file (exact); the Urban field is truncated, kept only for the consistency bound
      if (valid(s.teachers_fte)) { add(u, 'tfte', Math.trunc(s.teachers_fte)); }
    }
  }
  for (const u of U) {
    if (u.n.sch !== undefined) {
      for (const [k, id] of [['sch', 'nea_edu_ccd_schools_count'], ['lv1', 'nea_edu_ccd_schools_primary_count'], ['lv2', 'nea_edu_ccd_schools_middle_count'], ['lv3', 'nea_edu_ccd_schools_high_count'], ['lv4', 'nea_edu_ccd_schools_other_level_count'], ['tsw', 'nea_edu_ccd_schools_title1_schoolwide_count'], ['virt', 'nea_edu_ccd_schools_virtual_count']]) {
        if ((k === 'tsw' || k === 'virt') && u.n[k] === undefined) continue;
        out.put(id, u.geo, u.id, 'all', y, cellOf(u.s[k] ?? 0, { transform: SUM }));
      }
    }
    const enrAll = u.s.enr ?? 0;
    for (const [k, cid, sid] of [['frpl', 'nea_edu_ccd_frpl_students', 'nea_edu_ccd_frpl_share'], ['free', 'nea_edu_ccd_free_lunch_students', null], ['dc', 'nea_edu_ccd_direct_cert_students', 'nea_edu_ccd_direct_cert_share']]) {
      if (u.n[k] === undefined) continue; const num = u.s[k], den = u.s[k + '_den']; const cov = enrAll > 0 ? r4(den / enrAll) : null; const low = (cov !== null && cov < 0.9) || !!u.bad[k];
      out.put(cid, u.geo, u.id, 'all', y, cellOf(num, { low, transform: SUM }));
      if (k === 'frpl') pushHist(out, 'frpl', u, 'all', y, { num, den, low, enrAll });
      if (sid) { const sup = den < 100 || (cov !== null && cov < 0.5); out.put(sid, u.geo, u.id, 'all', y, cellOf(r2((100 * num) / den), { suppressed: sup, reason: sup ? (den < 100 ? 'low_n' : 'low_coverage') : null, num, den, low: !sup && low, transform: SHARE })); }
    }
    if (u.n.tfte !== undefined) out.fte.set(`nea_edu_ccd_teachers_fte|${u.geo}|${u.id}|${y}`, { sum: u.s.tfte, n: u.n.tfte });
  }
}

// ------------------------------------------------------------------------------------------------------------------------------------- family: MEPS
async function famMeps(ctx, y, out) {
  if (y < 2013 || y > 2022) { out.setStatus('meps', y, 'nf'); return; }
  const d = await ctx.dir(y); const m = await ctx.fetch(`schools/meps/${y}/`);
  const st = combine(d, m); out.setStatus('meps', y, st); if (st !== 'ok') return;
  const U = new Units();
  for (const x of m.rows) {
    const s = d.map.get(x.ncessch); if (!s) continue; const enr = s.enrollment, p = x.meps_poverty_pct; if (!valid(enr) || !valid(p) || enr <= 0) continue;
    for (const [g, gid] of targetsOf(ctx.geo, s)) { const u = U.get(g, gid); add(u, 'num', (p / 100) * enr); add(u, 'den', enr); }
  }
  for (const u of U) { if (u.n.num === undefined) continue; const num = u.s.num, den = u.s.den; const sup = den < 100; out.put('nea_edu_ccd_meps_poverty_share', u.geo, u.id, 'all', y, cellOf(r2((100 * num) / den), { suppressed: sup, reason: sup ? 'low_n' : null, num: r2(num), den, transform: 'enrollment_weighted_mean' })); }
}

// ------------------------------------------------------------------------------------------------------------------------------------- family: LEA directory (English learners, IDEA) and FTE bounds
const LEA_FTE = { nea_edu_ccd_lea_teachers_fte: 'teachers_total_fte', nea_edu_ccd_lea_aides_fte: 'instructional_aides_fte', nea_edu_ccd_lea_counselors_fte: 'guidance_counselors_total_fte', nea_edu_ccd_lea_librarians_fte: 'librarian_specialists_fte', nea_edu_ccd_lea_staff_total_fte: 'staff_total_fte', nea_edu_ccd_lea_psychologists_fte: 'school_psychologists_fte' };
async function famLea(ctx, y, out) {
  const d = await ctx.lea(y); out.setStatus('lea', y, combine(d)); if (d.status !== 'ok' || !d.rows.length) return;
  const U = new Units();
  for (const L of d.map.values()) for (const [g, gid] of targetsOf(ctx.geo, L)) {
    const u = U.get(g, gid); const enr = L.enrollment; add(u, 'lea', 1); if (valid(enr)) add(u, 'enr_all', enr);
    for (const [k, f] of [['ell', L.english_language_learners], ['idea', L.spec_ed_students]]) { if (valid(f) && valid(enr)) { add(u, k, f); add(u, k + '_den', enr); } else if (f !== null && f !== undefined && f < 0) u.bad[k] = (u.bad[k] || 0) + 1; }
    for (const [id, field] of Object.entries(LEA_FTE)) if (valid(L[field])) add(u, id, Math.trunc(L[field]));
  }
  for (const u of U) {
    for (const [k, cid, sid] of [['ell', 'nea_edu_ccd_lea_ell_students', 'nea_edu_ccd_lea_ell_share'], ['idea', 'nea_edu_ccd_lea_idea_students', 'nea_edu_ccd_lea_idea_share']]) {
      if (u.n[k] === undefined) continue; const num = u.s[k], den = u.s[k + '_den']; const cov = u.s.enr_all > 0 ? Math.round((den / u.s.enr_all) * 10000) / 10000 : null;
      const low = !!u.bad[k] || (cov !== null && cov < 0.9);
      out.put(cid, u.geo, u.id, 'all', y, cellOf(num, { low, transform: 'sum_of_district_values' }));
      const sup = den < 100 || (cov !== null && cov < 0.5);
      out.put(sid, u.geo, u.id, 'all', y, cellOf(r2((100 * num) / den), { suppressed: sup, reason: sup ? (den < 100 ? 'low_n' : 'low_coverage') : null, num, den, low: !sup && low, transform: SHARE }));
    }
    for (const id of Object.keys(LEA_FTE)) if (u.n[id] !== undefined) out.fte.set(`${id}|${u.geo}|${u.id}|${y}`, { sum: u.s[id], n: u.n[id] });
  }
}

// ------------------------------------------------------------------------------------------------------------------------------------- family: F-33 finance (MIRROR of the NCES flat files)
const F33_FIELDS = { totalrev: 'rev_total', tfedrev: 'rev_fed_total', tstrev: 'rev_state_total', tlocrev: 'rev_local_total', totalexp: 'exp_total', tcurelsc: 'exp_current_elsec_total', tcurinst: 'exp_current_instruction_total', tcapout: 'outlay_capital_total' };
const PP = [['nea_edu_ccd_fin_revenue_per_pupil', 'totalrev'], ['nea_edu_ccd_fin_revenue_fed_per_pupil', 'tfedrev'], ['nea_edu_ccd_fin_revenue_state_per_pupil', 'tstrev'], ['nea_edu_ccd_fin_revenue_local_per_pupil', 'tlocrev'], ['nea_edu_ccd_fin_expenditure_per_pupil', 'totalexp'], ['nea_edu_ccd_fin_current_spending_per_pupil', 'tcurelsc'], ['nea_edu_ccd_fin_instruction_per_pupil', 'tcurinst'], ['nea_edu_ccd_fin_capital_outlay_per_pupil', 'tcapout']];
async function famF33(ctx, y, out) {
  const f = await ctx.fetch(`school-districts/ccd/finance/${y}/`); const lea = await ctx.lea(Math.max(2010, y));
  const st = combine(f, lea); out.setStatus('f33', y, st); if (st !== 'ok') return;
  const U = new Units(); const MIR = { mirror: true };
  const raw = (r, k) => { const v = r[F33_FIELDS[k]]; return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null; };
  for (const r of f.rows) {
    const L = lea.map.get(r.leaid) ?? { county_code: null, city_location: null, zip_location: null };   // a district absent from the LEA directory: the generator took the county from the NCES CONUM column, which the mirror does not carry
    const mem = valid(r.enrollment_fall_responsible) ? r.enrollment_fall_responsible : null;
    for (const [g, gid] of targetsOf(ctx.geo, L)) {
      const u = U.get(g, gid);
      for (const [, k] of PP) { const v = raw(r, k); if (v !== null && mem !== null && mem > 0) { add(u, k, v); add(u, k + '_mem', mem); } else u.bad[k] = (u.bad[k] || 0) + 1; }
      for (const k of ['totalrev', 'tfedrev', 'tstrev', 'tlocrev', 'tcurelsc']) { const v = raw(r, k); if (v !== null) add(u, 'T_' + k, v); }
      if (['totalrev', 'tfedrev', 'tstrev', 'tlocrev'].every((k) => raw(r, k) !== null)) { add(u, 'sh_tot', raw(r, 'totalrev')); add(u, 'sh_fed', raw(r, 'tfedrev')); add(u, 'sh_st', raw(r, 'tstrev')); add(u, 'sh_loc', raw(r, 'tlocrev')); }
    }
  }
  for (const u of U) {
    for (const [id, k] of PP) { if (u.n[k] === undefined) continue; const nm = u.s[k], mem = u.s[k + '_mem']; const sup = mem < 100; out.put(id, u.geo, u.id, 'all', y, cellOf(r2(nm / mem), { suppressed: sup, reason: sup ? 'low_n' : null, num: nm, den: mem, transform: 'sum_of_district_values', ...MIR })); }
    for (const [id, k] of [['nea_edu_ccd_fin_revenue_total_usd', 'T_totalrev'], ['nea_edu_ccd_fin_current_spending_usd', 'T_tcurelsc']]) if (u.n[k] !== undefined) out.put(id, u.geo, u.id, 'all', y, cellOf(u.s[k], { transform: 'sum_of_district_values', ...MIR }));
    if (u.n.sh_tot !== undefined) { const den = u.s.sh_tot; const sup = den < 100000; for (const [id, k] of [['nea_edu_ccd_fin_revenue_fed_share', 'sh_fed'], ['nea_edu_ccd_fin_revenue_state_share', 'sh_st'], ['nea_edu_ccd_fin_revenue_local_share', 'sh_loc']]) out.put(id, u.geo, u.id, 'all', y, cellOf(r2((100 * u.s[k]) / den), { suppressed: sup, reason: sup ? 'low_n' : null, num: u.s[k], den, transform: SHARE, ...MIR })); }
  }
}

// ------------------------------------------------------------------------------------------------------------------------------------- family: SAIPE (Census API, origin)
async function famSaipe(ctx, y, out) {
  const r = await ctx.saipe(y); out.setStatus('saipe', y, combine(r)); if (r.status !== 'ok' || !r.rows.length) return;
  const num = (v) => { const n = Number(v); return v === null || v === undefined || v === '' || Number.isNaN(n) || n < 0 ? null : n; };
  const us = { s: {}, n: {} };
  for (const x of r.rows) { const pop = num(x.SAEPOV5_17V_PT), pov = num(x.SAEPOV5_17RV_PT); if (pop === null || pov === null) continue; us.s.pop = (us.s.pop || 0) + pop; us.s.pov = (us.s.pov || 0) + pov; us.n.pop = (us.n.pop || 0) + 1; }
  if (us.n.pop === undefined) return; const sup = us.s.pop < 100;
  out.put('nea_edu_ccd_saipe_children_5_17_count', 'state', '31', 'all', y, cellOf(us.s.pop, { transform: 'sum_of_district_values' }));
  out.put('nea_edu_ccd_saipe_poverty_5_17_count', 'state', '31', 'all', y, cellOf(us.s.pov, { transform: 'sum_of_district_values' }));
  out.put('nea_edu_ccd_saipe_poverty_5_17_share', 'state', '31', 'all', y, cellOf(r2((100 * us.s.pov) / us.s.pop), { suppressed: sup, reason: sup ? 'low_n' : null, num: us.s.pov, den: us.s.pop, transform: SHARE }));
}

// ------------------------------------------------------------------------------------------------------------------------------------- family: locale (county x NCES locale group x race)
const LOCALE_GROUP = (c) => (c >= 11 && c <= 13 ? 'city' : c >= 21 && c <= 23 ? 'suburb' : c >= 31 && c <= 33 ? 'town' : c >= 41 && c <= 43 ? 'rural' : null);
async function famLocale(ctx, y, out) {
  const d = await ctx.dir(y); const e = await ctx.fetch(`schools/ccd/enrollment/${y}/grade-99/race/`);
  const st = combine(d, e); out.setStatus('locale', y, st); if (st !== 'ok') return;
  const agg = new Map();
  for (const r of e.rows) {
    const race = r.race === 20 ? 'other' : RACE[r.race]; if (!race || r.sex !== 99) continue;
    const s = d.map.get(r.ncessch); if (!s || !s.county_code) continue; const g = LOCALE_GROUP(s.urban_centric_locale); if (!g) continue;
    const k = `${s.county_code}|${g}|${race}`; const a = agg.get(k) ?? { sum: 0, n: 0, miss: 0 };
    a.n++; if (r.enrollment === null || r.enrollment === undefined || r.enrollment < 0) a.miss++; else a.sum += r.enrollment; agg.set(k, a);
  }
  for (const [k, a] of agg) { const [cf, g, race] = k.split('|'); const allMissing = a.miss === a.n; out.put(`rural_ccd_enrollment_${g}`, 'county', cf, race, y, cellOf(allMissing ? null : a.sum, { suppressed: allMissing, transform: SUM })); }
}

// ------------------------------------------------------------------------------------------------------------------------------------- family: EDFacts (assessments, graduation)
const SG_FLAGS = ['lep', 'disability', 'econ_disadvantaged', 'homeless', 'migrant', 'foster_care', 'military_connected'];
function subgroupOf(x) {
  if (x.race !== 99) return ['race', RACE[x.race] ?? `race_${x.race}`];
  if (x.sex !== 99) return ['sg', { 1: 'male', 2: 'female' }[x.sex] ?? `sex_${x.sex}`];
  for (const k of SG_FLAGS) if (x[k] === 1) return ['sg', k === 'lep' ? 'english_learner' : k];
  return ['race', 'all'];
}
function poolRanges(items) {
  let nPub = 0, nSup = 0, lo = 0, hi = 0, kPub = 0, kSup = 0;
  for (const [n, low, high] of items) {
    if (n === null || n === undefined || n < 0) continue;
    if (low !== null && low !== undefined && high !== null && high !== undefined && low >= 0 && high >= 0) { nPub += n; lo += n * low; hi += n * high; kPub++; }
    else if (low === -3 || high === -3) { nSup += n; kSup++; }
    else if (n) { nSup += n; kSup++; }
  }
  const N = nPub + nSup;
  if (N <= 0) return { N: 0, low: null, high: null, kPub, kSup };
  return { N, low: lo / N, high: (hi + 100 * nSup) / N, kPub, kSup };
}
const WINDOWS_A = [[2009, 2010, 2011], [2012, 2013, 2014], [2015, 2016, 2017], [2018, 2020]];
const WINDOWS_G = [[2010, 2011, 2012], [2013, 2014, 2015], [2016, 2017, 2018]];
const A_YEARS = [2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2020];
const G_YEARS = [2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019];
const assessId = (subj, sg, kind) => (kind === 'pct' ? `nea_edu_edfacts_${subj}_prof_pct` : `nea_edu_edfacts_${subj}_tested_count`) + (sg ? `_sg_${sg}` : '');
const gradId = (sg, kind) => (kind === 'pct' ? 'nea_edu_edfacts_acgr_pct' : 'nea_edu_edfacts_acgr_cohort_count') + (sg ? `_sg_${sg}` : '');

/** the directory record of a school for a year, with the generator's nearest-year fallback for schools absent from that year's directory */
async function schoolRec(ctx, ncessch, y) {
  const d = await ctx.dir(y); if (d.map.has(ncessch)) return d.map.get(ncessch);
  for (const dy of Array.from({ length: 16 }, (_, i) => 2009 + i).sort((a, b) => Math.abs(a - y) - Math.abs(b - y))) { if (dy === y) continue; const dd = await ctx.dir(dy); if (dd.map.has(ncessch)) return dd.map.get(ncessch); }
  return null;
}
function emitEdfacts(out, acc, kind, windows) {
  const rowFor = (id, lvl, gid, race, y, P, N, cnt) => {
    const lo = P.low, hi = P.high; let c;
    if (N < 100) c = cellOf(py2((lo + hi) / 2), { suppressed: true, reason: 'low_n', den: N, transform: 'pooled_range_midpoint' });
    else if (hi - lo > 20) c = cellOf(py2((lo + hi) / 2), { suppressed: true, reason: 'range_wider_than_20_points', den: N, transform: 'pooled_range_midpoint' });
    else c = cellOf(py2((lo + hi) / 2), { den: N, transform: 'pooled_range_midpoint' });
    out.put(id, lvl, gid, race, y, c);
  };
  for (const [key, items] of acc) {
    const [subj, lvl, gid, gkind, gname, ys] = key.split('|'); const y = Number(ys);
    const P = poolRanges(items); if (P.N === 0 && !P.kPub && !P.kSup) continue;
    const sg = gkind === 'race' ? null : gname; const race = gkind === 'race' ? gname : 'all';
    const N = P.N; const pid = kind === 'assess' ? assessId(subj, sg, 'pct') : gradId(sg, 'pct'); const cid = kind === 'assess' ? assessId(subj, sg, 'count') : gradId(sg, 'count');
    if (N === 0) continue;
    if (N < 100 && (N < 10 || (sg !== null && lvl !== 'state'))) { rowFor(pid, lvl, gid, race, y, P, N); continue; }   // the generator does not write these rows or the count row; kept only so a served cell of this shape is recognised
    rowFor(pid, lvl, gid, race, y, P, N);
    if (gkind === 'race' && sg === null) out.put(cid, lvl, gid, race, y, cellOf(N, { transform: 'sum_of_school_counts' }));
  }
  // pooled windows, race groups only
  const w = new Map();
  for (const [key, items] of acc) {
    const [subj, lvl, gid, gkind, gname, ys] = key.split('|'); if (gkind !== 'race') continue; const y = Number(ys);
    for (const win of windows) if (win.includes(y) && win.length > 1) { const k2 = [subj, lvl, gid, gname, win.join('-')].join('|'); const a = w.get(k2) ?? []; a.push(...items); w.set(k2, a); }
  }
  for (const [k2, items] of w) {
    const [subj, lvl, gid, race, win] = k2.split('|'); const P = poolRanges(items); if (P.N === 0) continue;
    const yEnd = Math.max(...win.split('-').map(Number)); const pid = (kind === 'assess' ? assessId(subj, null, 'pct') : gradId(null, 'pct')) + '_pooled3yr';
    if (P.N < 10) continue;
    rowFor(pid, lvl, gid, race, yEnd, P, P.N);
  }
}
async function famEdfacts(ctx, y, out) {
  const isA = A_YEARS.includes(y), isG = G_YEARS.includes(y);
  if (!isA && !isG) { out.setStatus('edfacts', y, 'nf'); return; }
  const d = await ctx.dir(y); const rs = [d]; const accA = out.edA ?? (out.edA = new Map()); const accG = out.edG ?? (out.edG = new Map());
  const push = (acc, key, it) => { const a = acc.get(key); if (a) a.push(it); else acc.set(key, [it]); };
  const geoOf = async (x) => { const rec = await schoolRec(ctx, x.ncessch, y); return rec ? targetsOf(ctx.geo, rec) : null; };
  if (isA) for (const dt of ['race', 'sex', 'special-populations']) {
    const e = await ctx.fetch(`schools/edfacts/assessments/${y}/grade-99/${dt}/`); rs.push(e);
    for (const x of e.rows) {
      const [kind, sgv] = subgroupOf(x); if (kind === 'race' && sgv === 'all' && dt !== 'race') continue;
      const tg = await geoOf(x); if (!tg) continue;
      for (const subj of ['read', 'math']) { const n = x[`${subj}_test_num_valid`], lo = x[`${subj}_test_pct_prof_low`], hi = x[`${subj}_test_pct_prof_high`]; if ((n === null || n === undefined) && (lo === null || lo === undefined)) continue; for (const [lv, gid] of tg) push(accA, [subj, lv, gid, kind, sgv, y].join('|'), [n, lo, hi]); }
    }
  }
  if (isG) {
    const e = await ctx.fetch(`schools/edfacts/grad-rates/${y}/`); rs.push(e);
    for (const x of e.rows) {
      const [kind, sgv] = subgroupOf({ ...x, sex: 99, migrant: 99, military_connected: 99 }); const n = x.cohort_num, lo = x.grad_rate_low, hi = x.grad_rate_high;
      if ((n === null || n === undefined) && (lo === null || lo === undefined)) continue;
      const tg = await geoOf(x); if (!tg) continue;
      for (const [lv, gid] of tg) push(accG, ['acgr', lv, gid, kind, sgv, y].join('|'), [n, lo, hi]);
    }
  }
  const st = rs.some((r) => r.status === 'missing') ? 'missing' : rs.some((r) => r.status === 'blocked') ? 'blocked' : d.status === 'ok' && rs.slice(1).some((r) => r.rows.length) ? 'ok' : 'nf';
  out.setStatus('edfacts', y, st);
}

// ------------------------------------------------------------------------------------------------------------------------------------- orchestration
/** the years each generator reads (scripts/data-pull/education/ccd/engine.mjs YEARS 2010-2024; F-33 fiscal years 2010-2024 = fall years 2009-2023; SAIPE 2010-2025); the API may answer other years, the pipeline did not use them */
const FAMILY_YEARS = { enroll: [2010, 2024], sex: [2010, 2024], grade: [2010, 2024], dir: [2010, 2024], meps: [2010, 2024], lea: [2010, 2024], locale: [2010, 2024], f33: [2009, 2023], saipe: [2010, 2025] };
export const FAMILIES = { enroll: famEnroll, sex: famSex, grade: famGrade, dir: famDir, meps: famMeps, lea: famLea, f33: famF33, saipe: famSaipe, locale: famLocale, edfacts: famEdfacts };
const FTE_IDS = new Set(['nea_edu_ccd_teachers_fte', 'nea_edu_ccd_student_teacher_ratio', 'nea_edu_ccd_lea_students_per_counselor', ...Object.keys(LEA_FTE)]);
const FAMILY_BY_ID = (() => {
  const m = {};
  const set = (fam, ids) => { for (const id of ids) m[id] = fam; };
  set('enroll', ['ccd_enrollment_students', 'ccd_enrollment_share']);
  set('sex', ['nea_edu_ccd_female_students', 'nea_edu_ccd_male_students', 'nea_edu_ccd_female_share', 'nea_edu_ccd_female_share_pooled3yr']);
  set('grade', Object.values(BANDS));
  set('dir', ['nea_edu_ccd_schools_count', 'nea_edu_ccd_schools_primary_count', 'nea_edu_ccd_schools_middle_count', 'nea_edu_ccd_schools_high_count', 'nea_edu_ccd_schools_other_level_count', 'nea_edu_ccd_schools_title1_schoolwide_count', 'nea_edu_ccd_schools_virtual_count', 'nea_edu_ccd_frpl_students', 'nea_edu_ccd_frpl_share', 'nea_edu_ccd_free_lunch_students', 'nea_edu_ccd_direct_cert_students', 'nea_edu_ccd_direct_cert_share', 'nea_edu_ccd_frpl_share_pooled3yr']);
  set('meps', ['nea_edu_ccd_meps_poverty_share']);
  set('lea', ['nea_edu_ccd_lea_ell_students', 'nea_edu_ccd_lea_ell_share', 'nea_edu_ccd_lea_idea_students', 'nea_edu_ccd_lea_idea_share']);
  set('f33', [...PP.map((p) => p[0]), 'nea_edu_ccd_fin_revenue_total_usd', 'nea_edu_ccd_fin_current_spending_usd', 'nea_edu_ccd_fin_revenue_fed_share', 'nea_edu_ccd_fin_revenue_state_share', 'nea_edu_ccd_fin_revenue_local_share']);
  set('saipe', ['nea_edu_ccd_saipe_children_5_17_count', 'nea_edu_ccd_saipe_poverty_5_17_count', 'nea_edu_ccd_saipe_poverty_5_17_share']);
  set('locale', ['rural_ccd_enrollment_city', 'rural_ccd_enrollment_suburb', 'rural_ccd_enrollment_town', 'rural_ccd_enrollment_rural']);
  for (const id of FTE_IDS) m[id] = 'fte';
  return m;
})();
export const familyOf = (id) => FAMILY_BY_ID[id] ?? (/^nea_edu_edfacts_/.test(id) ? 'edfacts' : null);

/** derive the origin cells of the requested years and families. Returns { cells: Map(series -> Map(level|gid|race|year -> cell)), status: Map(`family|year` -> ok|nf|missing|blocked), fte } */
export async function deriveOrigin(ctx, { years, families = Object.keys(FAMILIES) }) {
  const out = new Out(); const ys = [...years].sort((a, b) => a - b);
  for (const fam of families) {
    for (const y of ys) { const r = FAMILY_YEARS[fam]; if (!r || (y >= r[0] && y <= r[1])) await FAMILIES[fam](ctx, y, out); }
    if (fam === 'sex' || fam === 'dir') {
      const bad = ys.some((y) => out.status.get(`${fam}|${y}`) === 'missing');
      if (!bad) finishPooled(out); else out.hist.clear();   // a pooled window with a year missing from the cache would be wrong: its cells become cache_miss_offline
      if (bad) for (const y of ys) out.setStatus(fam === 'sex' ? 'sex' : 'dir', y, out.status.get(`${fam}|${y}`) === 'ok' ? 'ok' : 'missing');
    }
    if (fam === 'edfacts') {
      if (out.edA) emitEdfacts(out, out.edA, 'assess', WINDOWS_A);
      if (out.edG) emitEdfacts(out, out.edG, 'grad', WINDOWS_G);
      out.edA = out.edG = null;
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------------------------------- comparison
/** FTE series: a served sum of exact (fractional) NCES FTE must lie in [sum of the truncated Urban values, that sum + number of schools) */
export const fteBound = (sumTrunc, served, n) => served >= sumTrunc - 0.005 && served < sumTrunc + n;

export const DETAIL = { series: new Map(), mismatches: [], fte: { consistent: 0, outside: 0, no_origin: 0, byId: {} } };
const detailOf = (id) => { let d = DETAIL.series.get(id); if (!d) { d = { family: familyOf(id), cells: 0, verified: 0, mirror_verified: 0, mismatch: 0, suppressed: 0, null_confirmed: 0, unverifiable: {} }; DETAIL.series.set(id, d); } return d; };
const REQ = { enroll: 'schools/ccd/{directory,enrollment/grade-99/race}', sex: 'schools/ccd/enrollment/grade-99/race/sex', grade: 'schools/ccd/enrollment/grade-{pk,0..12}/race', dir: 'schools/ccd/directory', meps: 'schools/meps', lea: 'school-districts/ccd/directory', f33: 'school-districts/ccd/finance (mirror of NCES F-33)', saipe: 'api.census.gov timeseries/poverty/saipe/schdist', locale: 'schools/ccd/{directory,enrollment/grade-99/race}', edfacts: 'schools/edfacts/{assessments,grad-rates}', fte: 'NCES staff files (bulk)' };
const UNV = { missing: 'cache_miss_offline', blocked: 'source_blocked', nf: 'origin_not_published' };

export function compareLevelYear({ level, year, served, origin, meta, rec }) {
  for (const [id, rows] of served) {
    const fam = familyOf(id); const d = detailOf(id); const decimals = meta?.get(id)?.decimals ?? null;
    for (const r of rows) {
      d.cells++;
      const unv = (reason) => { d.unverifiable[reason] = (d.unverifiable[reason] || 0) + 1; rec.unverifiableCell({ id, level, year, served: r, reason }); };
      if (fam === 'fte') {
        const b = origin.fte.get(`${id}|${level}|${r.gid}|${year}`); const F = DETAIL.fte; const by = (F.byId[id] ??= { consistent: 0, outside: 0, no_origin: 0 });
        if (typeof r.value !== 'number') { /* nothing to bound */ } else if (!b) { F.no_origin++; by.no_origin++; } else if (fteBound(b.sum, r.value, b.n)) { F.consistent++; by.consistent++; } else { F.outside++; by.outside++; }
        unv('bulk_file_not_api'); continue;
      }
      if (!fam) { unv('backend_pending'); continue; }
      const st = origin.status.get(`${fam}|${year}`);
      if (st !== 'ok') { unv(st === 'nf' && (fam === 'f33') ? 'bulk_file_not_api' : st === undefined ? 'not_run_in_scope' : UNV[st]); continue; }
      const o = origin.cells.get(id)?.get([level, r.gid, r.race, year].join('|'));
      if (o) o.seen = true;
      const originCell = o ? { found: typeof o.value === 'number', value: o.value, directlyPublished: false, transform: o.transform, suppressByRule: o.suppressed ? (o.reason || 'rule') : null } : { found: false, value: null };
      const res = compareCell({ served: { value: r.value, suppressed: r.s > 0, reason: r.why, moe: r.moe, decimals }, origin: originCell });
      const verified = res.status === STATUS.MATCH || res.status === STATUS.TRANSFORM_EXPLAINED;
      if (verified && o?.mirror) { res.sub = 'mirror:' + res.sub; d.mirror_verified++; }
      if (verified) d.verified++; else if (res.status === STATUS.MISMATCH) d.mismatch++; else if (res.status === STATUS.SUPPRESSED_BY_POLICY) d.suppressed++; else if (res.status === STATUS.NULL_CONFIRMED) d.null_confirmed++;
      if (res.status === STATUS.MISMATCH && DETAIL.mismatches.length < 200000) DETAIL.mismatches.push({ series_id: id, level, geo_id: r.gid, race: r.race, year, served_value: r.value, origin_value: o ? o.value : null, abs_diff: res.absDiff, sub: res.sub, origin_basis: o ? (o.mirror ? 'mirror' : 'origin') : 'no_origin_cell', root_cause_guess: o ? (o.den !== null && o.den < 100 ? 'unit near the suppression threshold: schools or students differ between pull and now' : 'origin response revised since the pull, or the generator selected different records') : 'served value has no school or district behind it in the origin response (unit absent, record dropped or origin revised since the pull)' });
      rec.cell({ id, level, year, gid: r.gid, race: r.race, served: r, res, origin: { value: o ? o.value : null }, request: `educationdata.urban.org/api/v1 ${REQ[fam]} fips=31 year=${year} level=${level} geo=${r.gid} race=${r.race}`, diag: res.status === STATUS.MISMATCH ? { root_cause: res.sub, severity: null, note: '' } : null });
    }
  }
}

/** reverse check: per series, origin cells holding a value the pipeline would publish (not suppressed) versus those a served row accounted for */
export function unservedOrigin(origin, ids) {
  const out = {};
  for (const id of ids ?? [...origin.cells.keys()]) {
    let expected = 0, served = 0;
    for (const c of origin.cells.get(id)?.values() ?? []) { if (typeof c.value !== 'number' || c.suppressed) continue; expected++; if (c.seen) served++; }
    out[id] = { expected, served, unserved: expected - served };
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------------------------------- run.mjs entry
/** every Urban route the families read for these years (used to warm the cache with a few parallel workers: the API answers an uncached query slowly once) */
export function routesFor(years) {
  const r = [];
  for (const y of years) {
    r.push(`schools/ccd/directory/${y}/`, `school-districts/ccd/directory/${y}/`, `schools/ccd/enrollment/${y}/grade-99/race/`, `schools/ccd/enrollment/${y}/grade-99/race/sex/`);
    for (const g of ['pk', '0', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) r.push(`schools/ccd/enrollment/${y}/grade-${g}/race/`);
    if (y >= 2013 && y <= 2022) r.push(`schools/meps/${y}/`);
    r.push(`school-districts/ccd/finance/${y}/`);
    if (A_YEARS.includes(y)) for (const dt of ['race', 'sex', 'special-populations']) r.push(`schools/edfacts/assessments/${y}/grade-99/${dt}/`);
    if (G_YEARS.includes(y)) r.push(`schools/edfacts/grad-rates/${y}/`);
  }
  return r;
}
async function prefetch(routes, rec, workers = 3) {
  let i = 0; const next = async () => { while (i < routes.length) { const route = routes[i++]; await fetchUrbanRows(route, { vintage: (route.match(/\/(\d{4})\//) || [, 'all'])[1], rec }); } };
  await Promise.all(Array.from({ length: workers }, next));
}
let ORIGIN = null;
const ALL_YEARS = Array.from({ length: 17 }, (_, i) => 2009 + i);   // 2009 (F-33 FY2010, EDFacts 2009) .. 2025 (SAIPE)
const onlyYears = () => (process.env.SV_URBAN_YEARS || '').split(',').map(Number).filter((y) => y >= 2009);   // smoke runs only: pooled windows are incomplete when restricted
export async function verifyLevelYear({ level, year, served, entries, meta, rec, memo }) {
  const ids = new Set([...served.keys()].filter((id) => entries.has(id)));
  if (!ids.size) return;
  if (!ORIGIN) {
    const geo = loadGeo();
    const ctx = buildContext({ geo, fetchRows: (route) => fetchUrbanRows(route, { vintage: (route.match(/\/(\d{4})\//) || [, 'all'])[1], rec }), fetchSaipeRows: (y) => fetchSaipe(y, rec) });
    const years = onlyYears().length ? onlyYears() : ALL_YEARS;
    if (!isOffline()) await prefetch(routesFor(years), rec);
    ORIGIN = await deriveOrigin(ctx, { years });
  }
  const sub = new Map([...served].filter(([id]) => ids.has(id)));
  compareLevelYear({ level, year, served: sub, origin: ORIGIN, meta, rec });
}

/** extra outputs of this backend: per-series detail with the mirror split, the mismatch list and the FTE consistency bound */
export function writeDetail(outDir) {
  const q = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const cols = ['series_id', 'family', 'cells', 'verified', 'of_which_mirror', 'mismatch', 'suppressed_by_policy', 'null_confirmed', 'unverifiable', 'unverifiable_reasons'];
  const rows = [...DETAIL.series].map(([id, d]) => [id, d.family, d.cells, d.verified, d.mirror_verified, d.mismatch, d.suppressed, d.null_confirmed, Object.values(d.unverifiable).reduce((a, b) => a + b, 0), Object.entries(d.unverifiable).map(([k, v]) => `${k}:${v}`).join(' ')]);
  atomicWrite(path.join(outDir, 'urban-series.csv'), [cols.join(','), ...rows.map((r) => r.map(q).join(','))].join('\n') + '\n');
  const mc = ['series_id', 'level', 'geo_id', 'race', 'year', 'served_value', 'origin_value', 'abs_diff', 'sub', 'origin_basis', 'root_cause_guess'];
  atomicWrite(path.join(outDir, 'urban-mismatches.csv'), [mc.join(','), ...DETAIL.mismatches.map((m) => mc.map((c) => q(m[c])).join(','))].join('\n') + '\n');
  if (ORIGIN) { const u = unservedOrigin(ORIGIN); atomicWrite(path.join(outDir, 'urban-reverse.csv'), ['series_id,origin_cells_expected,served_rows_found,origin_cells_without_served_row', ...Object.entries(u).map(([id, x]) => `${id},${x.expected},${x.served},${x.unserved}`)].join('\n') + '\n'); }
  atomicWrite(path.join(outDir, 'urban-fte-bound.json'), JSON.stringify(DETAIL.fte, null, 1));
}
