// source-verify / lib / backends / edf-hrsa.mjs   (Wave 2B, source group ed-edfacts-nde-osep: the HRSA Data Warehouse items)
// Re-derives the shortage-area and health-center series from the ORIGINAL national HRSA Data Warehouse downloads (https://data.hrsa.gov/DataDownload/DD_Files/<file>):
//   BCD_HPSA_FCT_DET_PC.csv / _DH.csv / _MH.csv   HPSA designations (primary care, dental, mental health), one row per designation component
//   MUA_DET.csv                                    medically underserved area / population designations
//   Health_Center_Service_Delivery_and_LookAlike_Sites.csv   health center sites
// Documented rules (the series definitions of the site, providers_ems/build_hpsa.py docstrings):
//   * 2026 (snapshot 2026-12-23): an HPSA designation is active when HPSA Status is Designated or Proposed For Withdrawal; a MUA/P designation when its status is Designated. The county of a row is
//     'Common State County FIPS Code' (MUA/P: 'State and County ... Code'). designations_count = distinct designation IDs per county (state: distinct IDs over every Nebraska row);
//     whole_county = 1 when an active geographic HPSA (Type Code Hpsa Geo) / MUA/P has component type SCTY (single county) in the county; max_score = highest integer HPSA score; shortage_fte = sum of
//     'HPSA Shortage' over the distinct active designations; lowest_imu_score = lowest positive IMU score.
//   * 2010-2025: the same measures reconstructed on each December 31: a designation is active when its designation date is on or before the day and it is not yet withdrawn (withdrawal date after the
//     day); a record with status Withdrawn and no withdrawal date is withdrawn on its last-update date (HRSA stamps the status change there), or before 2010 when that is missing.
//   * health center sites: rows with Site Status Description Active in Nebraska; county from the HRSA FIPS code, ZIP = first five digits of the site postal code when it is a site ZCTA.
// What is NOT re-derived here: the race-specific residents shares (they need ACS populations), place and tract placement of health center sites (geocoded polygon join), distance measures.
import fs from 'node:fs';
import path from 'node:path';
import { records } from './sba-scan.mjs';
import { fingerprint } from './wave2b-common.mjs';
import { SCRATCH_DIR, atomicWrite } from '../paths.mjs';

export const HRSA_DIR = process.env.HRSA_DIR || 'C:/Users/meeha/gate-scratch/stat-verify/topic-providers-ems/raw/hrsa';
export const HRSA_URL = 'https://data.hrsa.gov/DataDownload/DD_Files/';
export const CACHE_DIR = process.env.EDFACTS_CACHE_DIR || path.join(SCRATCH_DIR, 'w2b-edfacts');
export const HRSA_CACHE = path.join(CACHE_DIR, 'hrsa-ne.json');
export const FILES = { pc: 'BCD_HPSA_FCT_DET_PC.csv', dh: 'BCD_HPSA_FCT_DET_DH.csv', mh: 'BCD_HPSA_FCT_DET_MH.csv', mua: 'MUA_DET.csv', hc: 'Health_Center_Service_Delivery_and_LookAlike_Sites.csv' };
const SPEC = {
  pc: { state: 'Primary State Abbreviation', cols: ['HPSA ID', 'HPSA Status', 'HPSA Designation Date', 'HPSA Designation Last Update Date', 'Withdrawn Date', 'Common State County FIPS Code', 'HPSA Type Code', 'HPSA Component Type Code', 'HPSA Score', 'HPSA Shortage'] },
  mua: { state: 'State Abbreviation', cols: ['MUA/P ID', 'MUA/P Status Description', 'MUA/P Designation Date String', 'MUA/P Update Date String', 'Medically Underserved Area/Population (MUA/P) Withdrawal Date in Text Format', 'State and County Federal Information Processing Standard Code', 'Medically Underserved Area/Population (MUA/P) Component Geographic Type Code', 'IMU Score'] },
  hc: { state: 'Site State Abbreviation', cols: ['BPHC Assigned Number', 'Site Status Description', 'State and County Federal Information Processing Standard Code', 'Site Postal Code'] },
};
SPEC.dh = SPEC.mh = SPEC.pc;

/** a national csv -> { total, malformed, rows } with the Nebraska rows (by the file's state column) and the listed columns only */
export async function scanTable(stream, spec) {
  let hdr = null, ix = null; const out = { total: 0, malformed: 0, rows: [] };
  for await (const rc of records(stream, { prefilter: (l) => /(^|[,"])\s*ne\s*([,"]|$)/i.test(l) || /^"?(HPSA Name|MUA\/P ID|Health Center Type)/.test(l) })) {
    if (hdr === null) { hdr = rc.fields; ix = new Map(); hdr.forEach((c, i) => { if (!ix.has(c.trim())) ix.set(c.trim(), i); }); for (const c of [spec.state, ...spec.cols]) if (!ix.has(c)) throw new Error('HRSA header lacks ' + c); continue; }
    out.total++;
    if (!rc.parsed) continue;
    const f = rc.fields;
    if (f.length < hdr.length - 1 || f.length > hdr.length) { out.malformed++; continue; }
    if (f[ix.get(spec.state)] !== 'NE') continue;
    out.rows.push(spec.cols.map((c) => f[ix.get(c)]));
  }
  return out;
}

export async function buildHrsaCache({ log = () => {} } = {}) {
  const cache = { version: 1, files: {} };
  for (const [k, name] of Object.entries(FILES)) {
    const file = path.join(HRSA_DIR, name); log(`hrsa scan ${name}`);
    const sc = await scanTable(fs.createReadStream(file), SPEC[k]);
    cache.files[k] = { name, cols: SPEC[k].cols, ...fingerprint(file), total: sc.total, malformed: sc.malformed, rows: sc.rows };
  }
  atomicWrite(HRSA_CACHE, JSON.stringify(cache));
  return cache;
}
export function loadHrsaCache() { return fs.existsSync(HRSA_CACHE) ? JSON.parse(fs.readFileSync(HRSA_CACHE, 'utf8')) : null; }

// ---------- rules ----------
/** 'mm/dd/yyyy' | 'yyyy-mm-dd' | 'yyyy/mm/dd' -> 'yyyy-mm-dd' (string compare is date order) or null */
export function pdate(s) {
  s = String(s ?? '').trim().slice(0, 10); let m;
  if ((m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s))) return `${m[3]}-${m[1]}-${m[2]}`;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) return s;
  if ((m = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(s))) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}
/** active on `asof` ('yyyy-12-31'): designated on or before it and not yet withdrawn */
export function activeOn({ start, end, status, lastUpdate }, asof) {
  const ds = pdate(start); let de = pdate(end);
  if (de === null && status === 'Withdrawn') de = pdate(lastUpdate) || '1990-01-01';
  return ds !== null && ds <= asof && (de === null || de > asof);
}

const ACTIVE = new Set(['Designated', 'Proposed For Withdrawal']);
/** HPSA rows (cols as SPEC.pc) -> { [year]: { count: Map(cty -> n), whole: Set, state: n, maxScore: Map, fte } } for 2010..2026 */
export function hpsaYears(rows, counties) {
  const out = {};
  const objs = rows.map((r) => ({ id: r[0], status: r[1], start: r[2], lastUpdate: r[3], end: r[4], cty: r[5], type: r[6], comp: r[7], score: r[8], shortage: r[9] }));
  for (let yr = 2010; yr <= 2026; yr++) {
    const act = yr === 2026 ? objs.filter((o) => ACTIVE.has(o.status)) : objs.filter((o) => activeOn(o, `${yr}-12-31`));
    const by = new Map(), whole = new Set(), uniq = new Map(), score = new Map();
    for (const o of act) {
      uniq.set(o.id, o);
      if (!counties.has(o.cty)) continue;
      if (!by.has(o.cty)) by.set(o.cty, new Set()); by.get(o.cty).add(o.id);
      if (o.type === 'Hpsa Geo' && o.comp === 'SCTY') whole.add(o.cty);
      if (yr === 2026) { const sc = /^\s*-?\d+\s*$/.test(o.score ?? '') ? parseInt(o.score, 10) : null; if (sc !== null) score.set(o.cty, Math.max(score.get(o.cty) ?? -1, sc)); }
    }
    let fte = 0; for (const o of uniq.values()) { const v = parseFloat(o.shortage); fte += Number.isFinite(v) ? v : 0; }
    out[yr] = { by, whole, state: uniq.size, score, fte };
  }
  return out;
}
export function muaYears(rows, counties) {
  const out = {};
  const objs = rows.map((r) => ({ id: r[0], status: r[1], start: r[2], lastUpdate: r[3], end: r[4], cty: r[5], comp: r[6], imu: r[7] }));
  for (let yr = 2010; yr <= 2026; yr++) {
    const act = yr === 2026 ? objs.filter((o) => o.status === 'Designated') : objs.filter((o) => activeOn(o, `${yr}-12-31`));
    const by = new Map(), whole = new Set(), uniq = new Set(), imu = new Map();
    for (const o of act) {
      uniq.add(o.id);
      if (!counties.has(o.cty)) continue;
      if (!by.has(o.cty)) by.set(o.cty, new Set()); by.get(o.cty).add(o.id);
      if (o.comp === 'SCTY') whole.add(o.cty);
      if (yr === 2026) { const v = parseFloat(o.imu); if (Number.isFinite(v) && v > 0) imu.set(o.cty, Math.min(imu.get(o.cty) ?? 1e9, v)); }
    }
    out[yr] = { by, whole, state: uniq.size, imu };
  }
  return out;
}

/** every expected cell of the HRSA series: Map(`id|level|year|gid|all` -> { value, transform }) ; counties = Set of the site county ids, zctas = Set of site ZCTA ids */
export function expectedHrsa(cache, counties, zctas) {
  const out = new Map(); const put = (id, level, year, gid, value, transform = 'count_of_designations') => out.set(`${id}|${level}|${year}|${gid}|all`, { value, transform });
  const cl = [...counties].sort();
  for (const d of ['pc', 'dh', 'mh']) {
    const Y = hpsaYears(cache.files[d].rows, counties);
    for (const yr of Object.keys(Y)) {
      const y = Y[yr];
      for (const c of cl) { put(`nea_prov_hpsa_${d}_designations_count`, 'county', yr, c, y.by.get(c)?.size ?? 0); put(`nea_prov_hpsa_${d}_whole_county`, 'county', yr, c, y.whole.has(c) ? 1 : 0, 'flag_from_designation_components'); }
      put(`nea_prov_hpsa_${d}_designations_count`, 'state', yr, '31', y.state);
      if (Number(yr) === 2026) { for (const [c, s] of y.score) put(`nea_prov_hpsa_${d}_max_score`, 'county', yr, c, s, 'max_of_designation_scores'); put(`nea_prov_hpsa_${d}_shortage_fte`, 'state', yr, '31', y.fte, 'sum_of_designation_fte'); }
    }
  }
  const M = muaYears(cache.files.mua.rows, counties);
  for (const yr of Object.keys(M)) {
    const y = M[yr];
    for (const c of cl) { put('nea_prov_mua_designations_count', 'county', yr, c, y.by.get(c)?.size ?? 0); put('nea_prov_mua_whole_county', 'county', yr, c, y.whole.has(c) ? 1 : 0, 'flag_from_designation_components'); }
    put('nea_prov_mua_designations_count', 'state', yr, '31', y.state);
    if (Number(yr) === 2026) for (const [c, v] of y.imu) put('nea_prov_mua_lowest_imu_score', 'county', yr, c, v, 'min_of_designation_imu');
  }
  // health center sites (2026)
  const hc = cache.files.hc.rows.filter((r) => r[1] === 'Active'); const byC = new Map(), byZ = new Map();
  for (const r of hc) { const c = r[2]; if (counties.has(c)) byC.set(c, (byC.get(c) || 0) + 1); const z = String(r[3] ?? '').slice(0, 5); if (zctas.has(z)) byZ.set(z, (byZ.get(z) || 0) + 1); }
  put('nea_prov_fac_health_center_sites_count', 'state', 2026, '31', hc.length, 'count_of_sites');
  for (const c of cl) put('nea_prov_fac_health_center_sites_count', 'county', 2026, c, byC.get(c) || 0, 'count_of_sites');
  for (const [z, n] of byZ) put('nea_prov_fac_health_center_sites_count', 'zcta', 2026, z, n, 'count_of_sites');
  return out;
}

export const HRSA_ID_RX = /^nea_prov_(hpsa_(pc|dh|mh)_(designations_count|whole_county|max_score|shortage_fte)|mua_(designations_count|whole_county|lowest_imu_score)|fac_health_center_sites_count)$/;
/** the files read (for the fingerprint block) */
export const hrsaFiles = (cache) => Object.values(cache.files).map((f) => ({ name: f.name, size: f.size, sha256: f.sha256, publisher_url: HRSA_URL + f.name }));
