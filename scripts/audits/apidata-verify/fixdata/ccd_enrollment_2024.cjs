'use strict';
/** NCES CCD public-school enrollment by race for school year 2024 (fall 2024) via the Urban Institute Education Data Portal.
 *  Same transform as the served 2010-2023 series (and as scripts/audits/apidata-verify/sources/education.cjs ccdPart). Also re-derives 2023 to prove the transform reproduces served values. */
const fs = require('fs'), path = require('path');
const { http, served, row, writePackage, countyNames, round } = require('./_common.cjs');
const UI = 'https://educationdata.urban.org/api/v1/schools/ccd';
const CCD_RACE = { 99: 'all', 1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial' };
const rj = (f) => JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', f), 'utf8').replace(/^\uFEFF/, ''));
async function pageAll(route, params) {
  const out = []; let url = `${UI}/${route}`; let p = { ...params, per_page: 1500 };
  for (let g = 0; g < 80 && url; g++) { const d = await http.get(url, { params: p, timeoutMs: 180000 }); out.push(...d.results); url = d.next || null; p = {}; }
  return out;
}
const bridge = rj('geo_place_bridge.json');
const placeByName = new Map(bridge.map((b) => [b.name.trim().toLowerCase(), b]));
const zipSet = new Set(rj('geo_zip_crosswalk.json').zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip));
const xw = rj('geo_crosswalk.json'); const xname = {}; for (const r of xw) xname[`${r.geography_type}/${r.geography_id}`] = String(r.name).replace(/, NE$/, ', Nebraska');
const cn = countyNames();

async function units(year) {
  const dir = await pageAll(`directory/${year}/`, { fips: 31 });
  const enr = await pageAll(`enrollment/${year}/grade-99/race/`, { fips: 31 });
  const school = new Map(dir.map((x) => [x.ncessch, x]));
  const by = new Map();
  for (const r of enr) { const race = CCD_RACE[r.race]; if (!race) continue; (by.get(r.ncessch) || by.set(r.ncessch, {}).get(r.ncessch))[race] = r.enrollment; }
  const U = { state: new Map(), county: new Map(), place: new Map(), zcta: new Map() };
  const get = (lv, id) => { if (!U[lv].has(id)) U[lv].set(id, {}); return U[lv].get(id); };
  let noDir = 0, bad = 0;
  for (const [id, byRace] of by) {
    const sc = school.get(id); if (!sc) { noDir++; continue; }
    const tg = [['state', '31']];
    if (sc.county_code && String(sc.county_code).startsWith('31')) tg.push(['county', String(sc.county_code)]);
    const pb = placeByName.get(String(sc.city_location || '').trim().toLowerCase()); if (pb) tg.push(['place', pb.crosswalk_id || pb.place_fips]);
    const zip = String(sc.zip_location || '').slice(0, 5); if (zipSet.has(zip)) tg.push(['zcta', zip]);
    for (const [lv, uid] of tg) { const u = get(lv, uid); for (const [race, n] of Object.entries(byRace)) { if (n == null || n < 0) { bad++; continue; } u[race] = (u[race] || 0) + n; } }
  }
  return { U, dirN: dir.length, enrN: enr.length, noDir, bad };
}
const nameOf = (lv, id) => (lv === 'state' ? 'Nebraska' : lv === 'county' ? cn[id] : xname[`${lv}/${id}`] || id);
const SRC = 'National Center for Education Statistics, Common Core of Data (CCD), school-level enrollment by race and school directory, via the Urban Institute Education Data Portal API';
(async () => {
  const out = [], newGeo = new Set();
  const y24 = await units(2024);
  for (const lv of ['state', 'county', 'place', 'zcta']) {
    for (const [gid, u] of y24.U[lv]) {
      if (!served.hasShard(lv, gid)) continue;
      const total = u.all ?? 0;
      if (!served.rowsFor(lv, gid, 'ccd_enrollment_students').length) newGeo.add(`${lv}/${gid}`);
      for (const race of Object.values(CCD_RACE)) {
        const n = u[race]; if (n === undefined) continue;
        const base = { domain: 'education', geography_level: lv, geography_id: gid, geography_name: nameOf(lv, gid), race_group: race, year: 2024, source: SRC, vintage: '2024' };
        out.push(row({ ...base, indicator_id: 'ccd_enrollment_students', indicator: 'Public school students enrolled, by race (schools located here, NCES CCD)', unit: 'count', value: n, numerator: n, denominator: total }));
        if (total < 100) out.push(row({ ...base, indicator_id: 'ccd_enrollment_share', indicator: 'Share of public school students, by race (schools located here, NCES CCD)', unit: 'percent', suppressed: true, suppression_reason: 'low_n', numerator: n, denominator: total }));
        else out.push(row({ ...base, indicator_id: 'ccd_enrollment_share', indicator: 'Share of public school students, by race (schools located here, NCES CCD)', unit: 'percent', value: round(100 * n / total, 2), numerator: n, denominator: total }));
      }
    }
  }
  // transform check: 2023 re-derivation vs served for every served geography
  const y23 = await units(2023);
  let cmp = 0, bad = 0; const samples = [];
  for (const lv of ['state', 'county', 'place', 'zcta']) for (const [gid, u] of y23.U[lv]) {
    if (!served.hasShard(lv, gid)) continue; const total = u.all ?? 0;
    for (const race of Object.values(CCD_RACE)) {
      const r = served.rowsFor(lv, gid, 'ccd_enrollment_students').find((x) => x.race === race && x.year === 2023); if (!r || u[race] === undefined) continue;
      cmp++; if (r.value !== u[race]) { bad++; if (samples.length < 10) samples.push({ lv, gid, race, served: r.value, source: u[race] }); }
    }
  }
  const dir = writePackage('ccd_enrollment_2024', { 'rows.json': out, 'recheck_2023_vs_served.json': { compared: cmp, mismatches: bad, samples, y2024: { directory: y24.dirN, enrollment_rows: y24.enrN, schools_without_directory: y24.noDir, negative_cells_dropped: y24.bad }, y2023: { directory: y23.dirN, enrollment_rows: y23.enrN } }, 'new_geographies_not_previously_served.json': [...newGeo] });
  const cnt = {}; for (const r of out) cnt[r.geography_level] = (cnt[r.geography_level] || 0) + 1;
  console.log(dir, 'rows', out.length, cnt, 'check2023', cmp, 'bad', bad, 'newGeo', newGeo.size, y24.dirN, y24.enrN);
})().catch((e) => { console.error(e.message); process.exit(1); });
