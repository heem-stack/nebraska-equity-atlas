// source-verify / lib / backends / epa-water.mjs   (Wave 2B, EPA: Safe Drinking Water Information System (SDWIS), Nebraska counties and places)
// Origin: the ORIGINAL ECHO bulk download https://echo.epa.gov/files/echodownloads/SDWA_latest_downloads.zip (members SDWA_PUB_WATER_SYSTEMS, SDWA_GEOGRAPHIC_AREAS,
// SDWA_VIOLATIONS_ENFORCEMENT, SDWA_LCR_SAMPLES), read in place from the zip (parsed as data only). The rows of Nebraska systems (PWSID starting NE) are copied once, with only the
// fields the rules need, into a compact cache that records the zip's fingerprint, so offline reruns never rescan the 558 MB zip (4.1 GB of csv).
// Documented rules (pull_water_sdwa.py header, README "Water"):
//   * a violation counts once (PWSID + VIOLATION_ID); health-based = IS_HEALTH_BASED_IND Y; monitoring / reporting = category MR, MON or RPT; it BEGINS in the year of
//     NON_COMPL_PER_BEGIN_DATE (fallback COMPL_PER_BEGIN_DATE); it is ACTIVE in the years begin..end where end = NON_COMPL_PER_END_DATE, else (open-ended or Unaddressed / Addressed)
//     the 2026-09-30 snapshot, else CALCULATED_RTC_DATE, COMPL_PER_END_DATE, begin date; a system serving n counties counts in each, and its population served is split equally;
//   * enforcement actions count once per (PWSID, ENFORCEMENT_ID), by the year of ENFORCEMENT_DATE, categories Formal / Informal;
//   * counties = GEOGRAPHIC_AREAS rows of type CN (ANSI code); places = rows of type CT whose upper-cased alphanumeric name matches exactly one place of the site's place bridge;
//   * Lead and Copper Rule: highest 90th-percentile result (PB90 mg/L x 1000 = ug/L, CU90 mg/L) per county and year over systems with a result, systems above 15 ug/L / 1.3 mg/L.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { zipIndex, zipStream, csvSplit, fingerprint } from './wave2b-common.mjs';

export const SDWA_ZIP = process.env.SDWA_ZIP || 'C:/Users/meeha/gate-scratch/stat-verify/topic-environment/water/SDWA_latest_downloads.zip';
export const SDWA_URL = 'https://echo.epa.gov/files/echodownloads/SDWA_latest_downloads.zip';
export const SDWA_CACHE = process.env.EPA_WATER_CACHE || 'C:/Users/meeha/gate-scratch/source-verify/w2b-epa/sdwa-ne.json';
export const Y0 = 2000, Y1 = 2025, SNAP = 2026;
export const SNAPSHOT_DATE = [2026, 9, 30];
const FAM = { 110: 'microbial', 120: 'microbial', 130: 'microbial', 140: 'microbial', 210: 'dbp', 220: 'dbp', 230: 'dbp', 310: 'organic', 320: 'organic', 330: 'inorganic', 340: 'radionuclide', 350: 'leadcopper' };
const CONT = { nitrate: new Set(['1040', '1038']), arsenic: new Set(['1005']), uranium: new Set(['4006']) };

const NEEDS = {
  SDWA_PUB_WATER_SYSTEMS: ['PWSID', 'PWS_ACTIVITY_CODE', 'PWS_TYPE_CODE', 'POPULATION_SERVED_COUNT', 'PRIMARY_SOURCE_CODE'],
  SDWA_GEOGRAPHIC_AREAS: ['PWSID', 'AREA_TYPE_CODE', 'ANSI_ENTITY_CODE', 'COUNTY_SERVED', 'STATE_SERVED', 'CITY_SERVED'],
  SDWA_VIOLATIONS_ENFORCEMENT: ['PWSID', 'VIOLATION_ID', 'NON_COMPL_PER_BEGIN_DATE', 'NON_COMPL_PER_END_DATE', 'COMPL_PER_BEGIN_DATE', 'COMPL_PER_END_DATE', 'CALCULATED_RTC_DATE', 'VIOLATION_STATUS',
    'VIOLATION_CATEGORY_CODE', 'IS_HEALTH_BASED_IND', 'RULE_FAMILY_CODE', 'CONTAMINANT_CODE', 'ENFORCEMENT_ID', 'ENFORCEMENT_DATE', 'ENF_ACTION_CATEGORY'],
  SDWA_LCR_SAMPLES: ['PWSID', 'SAMPLING_END_DATE', 'CONTAMINANT_CODE', 'SAMPLE_MEASURE'],
};

/** stream the zip once: Nebraska rows of the four members -> cache file (run under the machine lock: 4 GB of inflated csv) */
export async function buildSdwaCache({ zip = SDWA_ZIP, out = SDWA_CACHE, log = () => {} } = {}) {
  const idx = zipIndex(zip); const fp = fingerprint(zip);
  const res = { source: SDWA_URL, zip: path.basename(zip), size: fp.size, sha256: fp.sha256, members: {}, rows: {}, badRows: {} };
  for (const [member, cols] of Object.entries(NEEDS)) {
    const ent = idx.entries.get(member + '.csv'); if (!ent) throw new Error('zip lacks ' + member);
    const rl = readline.createInterface({ input: zipStream(idx, ent), crlfDelay: Infinity });
    let head = null, ix = null, n = 0, kept = 0, bad = 0; const rows = [];
    for await (const line of rl) {
      if (head === null) { head = csvSplit(line.replace(/^\uFEFF/, '')); ix = cols.map((c) => { const i = head.indexOf(c); if (i < 0) throw new Error(`${member} lacks ${c}`); return i; }); continue; }
      n++;
      if (!/^"[^"]*","NE/.test(line)) continue;
      const f = csvSplit(line);
      if (f.length !== head.length) { bad++; continue; }
      if (!f[1].startsWith('NE')) continue;
      rows.push(ix.map((i) => f[i])); kept++;
    }
    res.members[member] = { cols, usize: ent.usize }; res.rows[member] = rows; res.badRows[member] = bad;
    log(`sdwa ${member}: ${n} rows read, ${kept} Nebraska rows kept, ${bad} malformed`);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(res));
  return res;
}
export function loadSdwaCache() { return JSON.parse(fs.readFileSync(SDWA_CACHE, 'utf8')); }

const dt = (s) => { if (!s || s === '--->') return null; const [m, d, y] = s.split('/').map(Number); return [y, m, d]; };
const cmpD = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const toInt = (s) => { const n = parseFloat(s); return Number.isFinite(n) ? Math.trunc(n) : null; };
const normName = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function derive(cache, geo, snapshotDate = SNAPSHOT_DATE) {
  const obj = (member) => cache.rows[member].map((r) => Object.fromEntries(NEEDS[member].map((c, i) => [c, r[i]])));
  const systems = new Map(obj('SDWA_PUB_WATER_SYSTEMS').map((r) => [r.PWSID, r]));
  // counties
  const counties = new Map(); const places = new Map();
  const cw = new Map([...geo.counties].map(([k, v]) => [k, v.replace(' County, NE', '')]));
  const byName = new Map();
  for (const b of geo.placeByFips.values()) { const k = normName(b.name); (byName.get(k) ?? byName.set(k, []).get(k)).push(b); }
  for (const r of obj('SDWA_GEOGRAPHIC_AREAS')) {
    if (!systems.has(r.PWSID)) continue;
    if (r.AREA_TYPE_CODE === 'CN') { const fips = r.ANSI_ENTITY_CODE ? '31' + r.ANSI_ENTITY_CODE.padStart(3, '0') : null; if (!cw.has(fips)) continue; (counties.get(r.PWSID) ?? counties.set(r.PWSID, new Set()).get(r.PWSID)).add(fips); }
    else if (r.AREA_TYPE_CODE === 'CT' && (r.STATE_SERVED === 'NE' || r.STATE_SERVED === '')) { const m = byName.get(normName(r.CITY_SERVED)); if (m && m.length === 1) (places.get(r.PWSID) ?? places.set(r.PWSID, new Set()).get(r.PWSID)).add(m[0].city_id); }
  }
  const sorted = (m) => new Map([...m].map(([k, v]) => [k, [...v].sort()]));
  const cnty = sorted(counties), plc = sorted(places);
  // violations and enforcement
  const viol = new Map(); const enf = new Map();
  const snap = snapshotDate;
  const violEnd = (r) => {
    const e = dt(r.NON_COMPL_PER_END_DATE); if (e) return e;
    if (r.NON_COMPL_PER_END_DATE === '--->' || r.VIOLATION_STATUS === 'Unaddressed' || r.VIOLATION_STATUS === 'Addressed') return snap;
    return dt(r.CALCULATED_RTC_DATE) || dt(r.COMPL_PER_END_DATE) || dt(r.NON_COMPL_PER_BEGIN_DATE) || dt(r.COMPL_PER_BEGIN_DATE);
  };
  let skipped = 0;
  for (const r of obj('SDWA_VIOLATIONS_ENFORCEMENT')) {
    if (!systems.has(r.PWSID)) continue;
    if (r.ENFORCEMENT_ID) { const k = r.PWSID + '|' + r.ENFORCEMENT_ID; if (!enf.has(k)) enf.set(k, [dt(r.ENFORCEMENT_DATE), r.ENF_ACTION_CATEGORY]); }
    const vid = r.VIOLATION_ID; const vk = r.PWSID + '|' + vid;
    if (!vid || viol.has(vk)) continue;
    const b = dt(r.NON_COMPL_PER_BEGIN_DATE) || dt(r.COMPL_PER_BEGIN_DATE); const e = violEnd(r);
    if (!b || !e) { skipped++; continue; }
    const cat = r.VIOLATION_CATEGORY_CODE;
    viol.set(vk, { pwsid: r.PWSID, by: b[0], ey: Math.max(e[0], b[0]), hb: r.IS_HEALTH_BASED_IND === 'Y', mr: cat === 'MR' || cat === 'MON' || cat === 'RPT', fam: FAM[r.RULE_FAMILY_CODE] ?? 'other', cont: r.CONTAMINANT_CODE, open: r.VIOLATION_STATUS === 'Unaddressed' || r.VIOLATION_STATUS === 'Addressed' });
  }
  const popOf = new Map([...systems].map(([k, s]) => [k, toInt(s.POPULATION_SERVED_COUNT) || 0]));
  const aggregate = (geoOf, splitPop) => {
    const A = new Map(); const add = (m, g, y, n = 1) => { const mm = A.get(m) ?? A.set(m, new Map()).get(m); const k = g + '|' + y; mm.set(k, (mm.get(k) || 0) + n); };
    const act = new Map();
    for (const v of viol.values()) {
      const gs = geoOf.get(v.pwsid); if (!gs) continue;
      for (const g of gs) {
        if (v.by >= Y0 && v.by <= Y1) {
          if (v.hb) { add('hb_started', g, v.by); add('hb_' + v.fam, g, v.by); for (const [cn, codes] of Object.entries(CONT)) if (codes.has(v.cont)) add('hb_' + cn, g, v.by); if (v.open) add('hb_open_started', g, v.by); }
          if (v.mr) add('mr_started', g, v.by);
        }
        if (v.hb) for (let y = Math.max(v.by, Y0); y <= Math.min(v.ey, Y1); y++) { const k = g + '|' + y; (act.get(k) ?? act.set(k, new Set()).get(k)).add(v.pwsid); }
      }
    }
    for (const [k, [d, cat]] of enf) { if (d && d[0] >= Y0 && d[0] <= Y1 && (cat === 'Formal' || cat === 'Informal')) for (const g of geoOf.get(k.split('|')[0]) || []) add('enf_' + cat.toLowerCase(), g, d[0]); }
    const hbs = new Map([...act].map(([k, s]) => [k, s.size])); A.set('hb_systems', hbs);
    if (splitPop) { const pp = new Map(); for (const [k, s] of act) { let t = 0; for (const p of s) t += popOf.get(p) / geoOf.get(p).length; pp.set(k, t); } A.set('hb_pop', pp); }
    return A;
  };
  const county = aggregate(cnty, true); const place = aggregate(plc, false);
  // snapshot of active systems
  const snapC = { pws_all: new Map(), pws_CWS: new Map(), pws_NTNCWS: new Map(), pws_TNCWS: new Map(), cws_pop: new Map(), cws_gw: new Map(), cws_sw: new Map() }; const snapP = new Map();
  const inc = (m, g, n = 1) => m.set(g, (m.get(g) || 0) + n);
  for (const [pw, s] of systems) {
    if (s.PWS_ACTIVITY_CODE !== 'A') continue;
    const gs = cnty.get(pw); if (gs) {
      const p = toInt(s.POPULATION_SERVED_COUNT) || 0;
      for (const g of gs) { inc(snapC.pws_all, g); const tk = 'pws_' + s.PWS_TYPE_CODE; if (snapC[tk]) inc(snapC[tk], g); if (s.PWS_TYPE_CODE === 'CWS') { inc(snapC.cws_pop, g, p / gs.length); const sc = s.PRIMARY_SOURCE_CODE; if (sc === 'GW' || sc === 'GWP') inc(snapC.cws_gw, g); else if (['SW', 'SWP', 'GU', 'GUP'].includes(sc)) inc(snapC.cws_sw, g); } }
    }
    for (const g of plc.get(pw) || []) inc(snapP, g);
  }
  // lead and copper samples
  const lc = new Map();
  for (const r of obj('SDWA_LCR_SAMPLES')) {
    if (!systems.has(r.PWSID) || (r.CONTAMINANT_CODE !== 'PB90' && r.CONTAMINANT_CODE !== 'CU90') || !r.SAMPLE_MEASURE) continue;
    const e = dt(r.SAMPLING_END_DATE); if (!e || e[0] < Y0 || e[0] > Y1) continue;
    const k = `${r.PWSID}|${e[0]}|${r.CONTAMINANT_CODE}`; const v = parseFloat(r.SAMPLE_MEASURE) * (r.CONTAMINANT_CODE === 'PB90' ? 1000 : 1);
    lc.set(k, Math.max(lc.has(k) ? lc.get(k) : -1, v));
  }
  const per = new Map();
  for (const [k, v] of lc) { const [pw, y, code] = k.split('|'); for (const g of cnty.get(pw) || []) { const kk = `${g}|${y}|${code}`; (per.get(kk) ?? per.set(kk, []).get(kk)).push(v); } }
  return { systems, cnty, plc, county, place, snapC, snapP, per, servedCounties: new Set([...cnty.values()].flat()), servedPlaces: new Set([...plc.values()].flat()), skipped, nViol: viol.size };
}

/** series id -> how to read the derived structure */
export const WATER_COUNT_IDS = Object.freeze({
  nea_env_water_hb_violations: 'hb_started', nea_env_water_hb_microbial: 'hb_microbial', nea_env_water_hb_dbp: 'hb_dbp', nea_env_water_hb_inorganic: 'hb_inorganic', nea_env_water_hb_organic: 'hb_organic',
  nea_env_water_hb_radionuclide: 'hb_radionuclide', nea_env_water_hb_leadcopper: 'hb_leadcopper', nea_env_water_hb_nitrate: 'hb_nitrate', nea_env_water_hb_arsenic: 'hb_arsenic', nea_env_water_hb_uranium: 'hb_uranium',
  nea_env_water_hb_unresolved: 'hb_open_started', nea_env_water_monitoring_violations: 'mr_started', nea_env_water_enforcement_formal: 'enf_formal', nea_env_water_enforcement_informal: 'enf_informal', nea_env_water_hb_systems: 'hb_systems',
});
export const WATER_SNAP_IDS = Object.freeze({ nea_env_water_cws_active: 'pws_CWS', nea_env_water_ntncws_active: 'pws_NTNCWS', nea_env_water_tncws_active: 'pws_TNCWS', nea_env_water_cws_groundwater: 'cws_gw', nea_env_water_cws_surface: 'cws_sw' });
export const LCR_IDS = Object.freeze({
  nea_env_lead_p90_max: ['PB90', 'max'], nea_env_lead_ale_systems: ['PB90', 'n'], nea_env_lead_ale_share: ['PB90', 'share'],
  nea_env_water_copper_p90_max: ['CU90', 'max'], nea_env_water_copper_ale_systems: ['CU90', 'n'], nea_env_water_copper_ale_share: ['CU90', 'share'],
});
export const LCR_AL = { PB90: 15.0, CU90: 1.3 };
export const WATER_ID_RX = /^nea_env_(water_(hb_|monitoring_|enforcement_|cws_|ntncws_|tncws_|systems_active)|lead_(p90_max|ale_)|water_copper_)/;
