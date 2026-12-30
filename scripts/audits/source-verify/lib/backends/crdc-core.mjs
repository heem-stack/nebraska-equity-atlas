// source-verify / lib / backends / crdc-core.mjs   (Wave 2B: ED Civil Rights Data Collection, pure re-derivation engine)
// Reads the per-year Nebraska cache that lib/crdc_extract.py cut from the ORIGINAL national zips (raw text of every school-level csv member, no interpretation) and
// re-derives the aggregates from it. Nothing here imports or calls the project's generators (crdc_core.py, build_crdc.py, crdc_extend.py, 21_crdc_discipline.py).
// Publisher rules used (CRDC data file user guide / 2015-16 and 2017-18 manuals, and the project's README transform rules which are the documented contract):
//   * a school is identified by the 12-digit NCES id = LEAID (7) + SCHID (5); COMBOKEY carries the same id (the 2015-16 file writes it in scientific notation);
//   * the seven race categories are mutually exclusive (HI Hispanic of any race; AM, AS, HP, BL, WH, TR non-Hispanic), male + female (+ non-binary X from 2023-24) are separate cells;
//   * a negative cell is a reserve code (-9 not applicable / skipped, -2 small cell 2015-16, -3 ... -13 system codes): the value is UNKNOWN, never zero; text such as '<=2' and blanks are unknown;
//   * a count of students is summed over the schools whose cell is known; the rate denominator is the enrollment of the same race in the same schools.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, PUBLIC_DATA } from '../paths.mjs';

export const RAW_DIR = process.env.CRDC_RAW_DIR || 'C:/Users/meeha/gate-scratch/source-verify/w2b-crdc/raw';
export const CACHE_ROOT = path.join(ROOT, 'scripts', 'data-pull', '.cache');
export const PUBLISHER = 'https://civilrightsdata.ed.gov/assets/ocr/docs/';

/** series year label (END year) -> collection */
export const COLLECTIONS = Object.freeze({
  2012: { period: '2011-12', zip: 'crdc_hde/2011-12-crdc-data.zip', ccd: 2011, form: 'xlsx' },
  2014: { period: '2013-14', zip: 'crdc_hde/2013-14-crdc-data.zip', ccd: 2013, form: 'xlsx' },
  2016: { period: '2015-16', zip: 'justice/crdc/2015-16-crdc-data.zip', ccd: 2015, form: 'csv' },
  2018: { period: '2017-18', zip: 'justice/crdc/2017-18-crdc-data.zip', ccd: 2017, form: 'csv' },
  2021: { period: '2020-21', zip: 'justice/crdc/2020-21-crdc-data.zip', ccd: 2020, form: 'csv' },
  2022: { period: '2021-22', zip: 'justice/crdc/2021-22-crdc-data.zip', ccd: 2021, form: 'csv' },
  2024: { period: '2023-24', zip: 'crdc_hde/2023-24-crdc-data.zip', ccd: 2023, form: 'csv' },
});
export const RACES = Object.freeze({ HI: 'hispanic', AM: 'aian', AS: 'asian', HP: 'nhpi', BL: 'black', WH: 'white', TR: 'multiracial' });
export const SLUGS = Object.freeze(Object.values(RACES));

// ---------------------------------------------------------------- cell parsing
const NUM_RX = /^-?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;   // the files write fractions of an FTE as '.5', and the Excel years write floats as '7.0000000000000007E-2'
/** a CRDC cell -> number, or null when unknown (blank, text, negative reserve code) */
export function known(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (s === '' || !NUM_RX.test(s)) return null;
  const x = Number(s);
  return x < 0 ? null : x;
}
/** the number a cell holds even when negative (for equality tests against an instance count such as 0) */
const rawNum = (v) => { const s = String(v ?? '').trim(); return NUM_RX.test(s) ? Number(s) : null; };

/**
 * Sum of the male + female (+ X) cells of one race over the column prefixes. null = unknown.
 * zero: Set of prefixes whose unknown cells count as 0 (the school's own indicator says no such event / program exists).
 * skipUnknown: unknown cells are skipped and the sum is unknown only when no cell is known (per-grade retention columns).
 */
export function raceSum(rec, prefixes, R, { zero = null, skipUnknown = false, sexes = ['M', 'F', 'X'] } = {}) {
  let tot = 0, found = false;
  for (const p of prefixes) {
    for (const S of sexes) {
      const col = `${p}_${R}_${S}`;
      if (!(col in rec)) continue;
      let x = known(rec[col]);
      if (S === 'X' && x === null) continue;   // 2023-24 non-binary column: -9 for Nebraska, ignored; a known count would be added
      if (x === null && zero && zero.has(p)) x = 0;
      if (x === null) { if (skipUnknown) continue; return null; }
      found = true; tot += x;
    }
  }
  return found ? tot : null;
}

/** school's own indicator tests of a skip pattern: [col, want] where want is a string ('No') or a number (0) */
export function condMet(rec, [col, want, years], year) {
  if (years && !years.includes(year)) return false;
  const v = rec[col];
  if (v === undefined || v === null || v === '') return false;
  if (typeof want === 'string') return String(v).trim() === want;
  const x = rawNum(v);
  return x !== null && x === want;
}

// ---------------------------------------------------------------- raw cache
const memo = new Map();
export function loadSource(year) {
  const f = path.join(RAW_DIR, String(year), '_source.json');
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}
/** school id of one raw row */
export function schoolKey(obj) {
  const ck = String(obj.COMBOKEY ?? obj.NCESSCH ?? '').trim();
  if (/^\d{12}$/.test(ck)) return ck;
  const lea = String(obj.LEAID ?? obj.NCESLEAID ?? '').trim(), sch = String(obj.SCHID ?? '').trim();
  if (/^\d+$/.test(lea) && /^\d+$/.test(sch)) return lea.padStart(7, '0') + sch.padStart(5, '0');
  return null;
}
/** one member of the cache -> { cols, rows: Map(key -> record), n } ; records are plain objects col -> raw text */
export function loadFile(year, slug) {
  const k = year + '|' + slug;
  if (memo.has(k)) return memo.get(k);
  const p = path.join(RAW_DIR, String(year), slug + '.json');
  if (!fs.existsSync(p)) { memo.set(k, null); return null; }
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  const rows = new Map(), all = []; let dup = 0, nokey = 0;
  for (const r of j.rows) {
    const o = {}; for (let i = 0; i < j.cols.length; i++) o[j.cols[i]] = r[i];
    all.push(o);
    const key = schoolKey(o);
    if (!key) { nokey++; continue; }
    if (rows.has(key)) dup++;
    rows.set(key, o);
  }
  const out = { member: j.member, cols: new Set(j.cols), rows, all, dup, nokey };
  memo.set(k, out);
  return out;
}
export const dropMemo = () => memo.clear();

// ---------------------------------------------------------------- geography references (allowed from the project: which unit a school sits in)
const stripBom = (t) => t.replace(/^\uFEFF/, '');
let geoMemo = null;
export function siteGeo() {
  if (geoMemo) return geoMemo;
  const pd = PUBLIC_DATA;
  const bridge = JSON.parse(stripBom(fs.readFileSync(path.join(pd, 'geo_place_bridge.json'), 'utf8')));
  const zips = JSON.parse(stripBom(fs.readFileSync(path.join(pd, 'geo_zip_crosswalk.json'), 'utf8'))).zips;
  const cw = JSON.parse(stripBom(fs.readFileSync(path.join(pd, 'geo_crosswalk.json'), 'utf8')));
  geoMemo = {
    placeByName: new Map(bridge.map((b) => [b.name.trim().toLowerCase(), b.city_id])),
    zctas: new Set(zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip)),
    counties: new Set(cw.filter((r) => r.geography_type === 'county').map((r) => r.geography_id)),
  };
  return geoMemo;
}
const ccdMemo = new Map();
/** NCES CCD school directory (Urban Institute mirror of the CCD, cached by the project) -> Map(ncessch -> { county, city, zip }); a school-location reference only */
export function ccdDirectory(ccdYear) {
  if (ccdMemo.has(ccdYear)) return ccdMemo.get(ccdYear);
  let out = null;
  for (const suf of ['&per_page=10000', '&per_page=1500']) {
    const url = `https://educationdata.urban.org/api/v1/schools/ccd/directory/${ccdYear}/?fips=31${suf}`;
    const f = path.join(CACHE_ROOT, 'ccd', crypto.createHash('sha1').update(url).digest('hex') + '.json');
    if (fs.existsSync(f)) { out = { file: path.basename(f), sha1url: crypto.createHash('sha1').update(url).digest('hex'), map: new Map(JSON.parse(fs.readFileSync(f, 'utf8')).results.map((s) => [s.ncessch, { county: String(s.county_code ?? ''), city: String(s.city_location ?? ''), zip: String(s.zip_location ?? '').slice(0, 5) }])) }; break; }
  }
  if (!out) throw new Error('CCD directory ' + ccdYear + ' not cached');
  ccdMemo.set(ccdYear, out);
  return out;
}
/** units (level, gid) a school contributes to: state always, then county / place / ZCTA from its directory row */
export function unitsOf(key, dir, geo) {
  const u = [['state', '31']];
  const d = dir.map.get(key);
  if (!d) return u;
  if (d.county.startsWith('31') && geo.counties.has(d.county)) u.push(['county', d.county]);
  const pid = geo.placeByName.get(d.city.trim().toLowerCase());
  if (pid) u.push(['place', pid]);
  if (geo.zctas.has(d.zip)) u.push(['zcta', d.zip]);
  return u;
}

/** cells map: `${level}|${gid}|${slug}` -> [num, den, nSchools] */
export function addTo(agg, units, slug, num, den, countSchool = true) {
  for (const [lv, gid] of units) {
    const k = `${lv}|${gid}|${slug}`;
    let a = agg.get(k); if (!a) { a = [0, 0, 0]; agg.set(k, a); }
    a[0] += num; a[1] += den; if (countSchool) a[2]++;
  }
}
