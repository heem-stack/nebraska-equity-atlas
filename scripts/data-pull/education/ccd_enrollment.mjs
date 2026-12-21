// NCES Common Core of Data (CCD) public school enrollment by race, aggregated from SCHOOL level to state / county / place / ZIP (ZCTA).
// Source: Urban Institute Education Data Portal API (open, no key), which republishes NCES CCD:
//   https://educationdata.urban.org/api/v1/schools/ccd/directory/<year>/?fips=31          (county_code, city_location, zip_location per school)
//   https://educationdata.urban.org/api/v1/schools/ccd/enrollment/<year>/grade-99/race/?fips=31   (students by race per school; race 99 = total)
// Method: sum the school counts of every public school LOCATED in the unit (county by NCES county_code; place by school location city matched to the
// place bridge by exact name; ZIP by school location ZIP when it is a current Nebraska ZCTA). This describes the students enrolled in schools located in
// the unit, not the residents of the unit. Race basis (CCD): non-Hispanic race alone + Hispanic any race (white = White non-Hispanic).
// Suppression: share with fewer than 100 students in the unit is suppressed (low_n); CCD negative codes (-1/-2/-3) are treated as missing and the unit
// is not counted for that school/race. Counts are administrative complete counts (no MOE).
// Usage: node scripts/data-pull/education/ccd_enrollment.mjs [year[,year]]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, PULL_LOG } from '../_shared-hde/census.mjs';
import { ROWS_DIR, r2 } from '../_shared-hde/engine.mjs';
import { META } from '../_shared-hde/meta.mjs';
import { LETTERS } from '../_shared-hde/catalog.mjs';

const BASE = 'https://educationdata.urban.org/api/v1/schools/ccd';
const CACHE = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'ccd');
fs.mkdirSync(CACHE, { recursive: true });
const YEARS = [2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023];
const RACE = { 99: 'all', 1: 'white', 2: 'black', 3: 'hispanic', 4: 'asian', 5: 'aian', 6: 'nhpi', 7: 'multiracial' };
const LABEL = { all: 'All', ...Object.fromEntries(Object.values(LETTERS).map((l) => [l.group, l.label])) };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const bridge = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
const placeByName = new Map(bridge.map((b) => [b.name.trim().toLowerCase(), b]));
const zipSet = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_zip_crosswalk.json'), 'utf8').replace(/^\uFEFF/, '')).zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip));
const countyName = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, '')).filter((r) => r.geography_type === 'county').map((r) => [r.geography_id, String(r.name).replace(/, NE$/, ', Nebraska')]));

async function get(route) {
  const url = `${BASE}/${route}`;
  const cf = path.join(CACHE, crypto.createHash('sha1').update(url).digest('hex') + '.json');
  if (fs.existsSync(cf)) { const c = JSON.parse(fs.readFileSync(cf, 'utf8')); fs.appendFileSync(PULL_LOG, JSON.stringify({ ts: new Date().toISOString(), endpoint: url, status: c.status, rows: c.results?.length ?? 0, cached: true }) + '\n'); return c; }
  let err;
  for (let a = 0; a < 5; a++) {
    const t0 = Date.now(); const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 150000);
    try {
      const res = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'nea-data-pull/1.0', Accept: 'application/json' } });
      const txt = await res.text(); clearTimeout(to);
      fs.appendFileSync(PULL_LOG, JSON.stringify({ ts: new Date().toISOString(), endpoint: url, status: res.status, attempt: a, ms: Date.now() - t0, bytes: txt.length, cached: false }) + '\n');
      if (res.status === 200) { const j = JSON.parse(txt); j.status = 200; fs.writeFileSync(cf, JSON.stringify(j)); return j; }
      if (res.status === 404 || res.status === 400) { const j = { status: res.status, results: [] }; fs.writeFileSync(cf, JSON.stringify(j)); return j; }
      err = new Error('HTTP ' + res.status);
    } catch (e) { clearTimeout(to); err = e; fs.appendFileSync(PULL_LOG, JSON.stringify({ ts: new Date().toISOString(), endpoint: url, status: 0, attempt: a, error: String(e.message).slice(0, 80) }) + '\n'); }
    await sleep(2000 * 2 ** a);
  }
  throw err;
}

// A single 10,000-row request often times out upstream (Cloudflare 524), so page with a small per_page and follow `next`. A page-size-10000 response that is
// already cached from an earlier run is reused as is.
async function getAll(route) {
  const big = await getCachedOnly(route + '&per_page=10000');
  if (big) return big;
  const out = { status: 200, results: [] };
  let url = route + '&per_page=1500';
  for (let guard = 0; url && guard < 80; guard++) {
    const j = await get(url.startsWith('http') ? url.slice(BASE.length + 1) : url);
    if (j.status !== 200) { out.status = j.status; break; }
    out.results.push(...j.results); url = j.next;
  }
  return out;
}
function getCachedOnly(route) {
  const cf = path.join(CACHE, crypto.createHash('sha1').update(`${BASE}/${route}`).digest('hex') + '.json');
  return fs.existsSync(cf) ? JSON.parse(fs.readFileSync(cf, 'utf8')) : null;
}

async function run(year) {
  const dir = await getAll(`directory/${year}/?fips=31`);
  const enr = await getAll(`enrollment/${year}/grade-99/race/?fips=31`);
  const covBase = { table: 'CCD', year };
  if (!dir.results?.length || !enr.results?.length) {
    for (const geo of ['state', 'county', 'place', 'zcta']) fs.writeFileSync(path.join(ROWS_DIR, `CCD_${geo}_${year}.cov.json`), JSON.stringify({ ...covBase, geo, not_published: `Urban Institute / NCES CCD returned no ${!dir.results?.length ? 'directory' : 'enrollment'} rows for ${year} (HTTP ${dir.status}/${enr.status})` }));
    for (const geo of ['state', 'county', 'place', 'zcta']) fs.writeFileSync(path.join(ROWS_DIR, `CCD_${geo}_${year}.json`), '[]');
    console.log(`CCD ${year}: not published`); return;
  }
  const school = new Map(dir.results.map((s) => [s.ncessch, s]));
  // units: geo -> id -> { name, counts: race -> n, missing: Set(race) }
  const units = { state: new Map(), county: new Map(), place: new Map(), zcta: new Map() };
  const unitOf = (geo, id, name) => { const m = units[geo]; if (!m.has(id)) m.set(id, { name, counts: {}, bad: {} }); return m.get(id); };
  let unmatchedPlace = 0, unmatchedZip = 0, noDir = 0;
  const bySchool = new Map();
  for (const r of enr.results) { if (!RACE[r.race]) continue; (bySchool.get(r.ncessch) ?? bySchool.set(r.ncessch, {}).get(r.ncessch))[RACE[r.race]] = r.enrollment; }
  for (const [id, byRace] of bySchool) {
    const s = school.get(id); if (!s) { noDir++; continue; }
    const targets = [['state', '31', 'Nebraska']];
    if (s.county_code && String(s.county_code).startsWith('31')) targets.push(['county', String(s.county_code), countyName.get(String(s.county_code)) ?? String(s.county_code)]);
    const pb = placeByName.get(String(s.city_location ?? '').trim().toLowerCase());
    if (pb) targets.push(['place', pb.place_fips, pb.name]); else unmatchedPlace++;
    const zip = String(s.zip_location ?? '').slice(0, 5);
    if (zipSet.has(zip)) targets.push(['zcta', zip, null]); else unmatchedZip++;
    for (const [geo, uid, nm] of targets) {
      const u = unitOf(geo, uid, nm);
      for (const [race, n] of Object.entries(byRace)) { if (n === null || n === undefined || n < 0) { u.bad[race] = (u.bad[race] || 0) + 1; continue; } u.counts[race] = (u.counts[race] || 0) + n; }
    }
  }
  for (const geo of ['state', 'county', 'place', 'zcta']) {
    const rows = []; const tally = {}; const t = (id, race, st) => { const o = ((tally[id] ??= {})[race] ??= {}); o[st] = (o[st] || 0) + 1; };
    for (const [uid, u] of units[geo]) {
      const total = u.counts.all ?? 0;
      for (const race of Object.values(RACE)) {
        if (u.counts[race] === undefined) { t('ccd_enrollment_students', race, 'no_estimate'); t('ccd_enrollment_share', race, 'no_estimate'); continue; }
        const n = u.counts[race];
        const base = { geography_id: uid, geography_level: geo, race_group: race, raceth_label: LABEL[race], year, domain: 'education', moe: null };
        if (geo !== 'zcta') base.geography_name = u.name;
        const incomplete = u.bad[race] || u.bad.all ? true : false;
        rows.push({ indicator_id: 'ccd_enrollment_students', indicator: META.ccd_enrollment_students.name, ...base, value: n, unit: 'count', suppressed: false, ...(incomplete ? { low_reliability: true } : {}) }); t('ccd_enrollment_students', race, 'ok');
        // 'all' share = 100 by definition; carried as a row because the results table needs the all-residents baseline to render a composition row
        const sup = total < 100;
        rows.push({ indicator_id: 'ccd_enrollment_share', indicator: META.ccd_enrollment_share.name, ...base, value: sup ? null : r2((100 * n) / total), unit: 'percent', denominator: total, suppressed: sup, ...(sup ? { suppression_reason: 'low_n' } : incomplete ? { low_reliability: true } : {}) }); t('ccd_enrollment_share', race, sup ? 'suppressed' : 'ok');
      }
    }
    fs.writeFileSync(path.join(ROWS_DIR, `CCD_${geo}_${year}.json`), JSON.stringify(rows));
    fs.writeFileSync(path.join(ROWS_DIR, `CCD_${geo}_${year}.cov.json`), JSON.stringify({ ...covBase, geo, geos_in_source: units[geo].size, geo_ids: [...units[geo].keys()], tally, schools: bySchool.size, schools_without_directory: noDir, schools_place_unmatched: unmatchedPlace, schools_zip_not_zcta: unmatchedZip }));
  }
  console.log(`CCD ${year}: ${bySchool.size} schools; county ${units.county.size}, place ${units.place.size}, zcta ${units.zcta.size}; place-unmatched ${unmatchedPlace}, zip-not-zcta ${unmatchedZip}, no-directory ${noDir}`);
}

const years = process.argv[2] ? process.argv[2].split(',').map(Number) : YEARS;
for (const y of years) { try { await run(y); } catch (e) { console.log(`CCD ${y}: ERROR ${String(e.message).slice(0, 120)}`); } }
