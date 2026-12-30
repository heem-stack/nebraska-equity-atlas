// source-verify / lib / backends / epa-sites.mjs   (Wave 2B, EPA: ECHO facility roster, ECHO CWA (NPDES) permits, Cleanups in My Community; Nebraska point-in-time inventories)
// Re-derives every served nea_env_{rcra,rmp,npdes,caa,superfund,brownfield,cafo,echo}_* cell from the ORIGINAL service responses and the documented rules of the series
// (scripts/data-pull/environment/README_epa_facilities.md), independently of the project's code:
//   * ECHO facility roster (echo_rest_services.get_download, p_st=NE, one row per FRS facility): program flags and enforcement counters; CWA roster
//     (cwa_rest_services.get_download): CAFO = a permit record whose PermitComponents carries CAFO, one facility (RegistryID) counts once, 'active' = Effective / Admin Continued;
//     CIMC (ArcGIS FeatureServer, STATE_CODE = NE): Superfund (SF_SITE_ID, SF_NPL_CODE_ALL F / P / D / other), brownfields (BF_* indicators), RCRA corrective action (RCRA_GPRA_CA);
//   * geography as in epa-geo.mjs (precise points only for tract and place; county from the tract, else from the record's own county FIPS / name; ZCTA = the facility ZIP);
//   * Superfund place rule: a site whose point is too coarse is placed only when its own city field and the place polygon containing its point agree, otherwise the sites'
//     candidate places are published empty ('site_location_uncertain');
//   * rates = count / ACS 5-year B01003 population (2024 vintage) x 100,000, empty when the population is missing or under 100.
// Snapshot data: the origin is the CURRENT state of the publisher. The files read are the responses the pull saved AND a fresh response fetched on the verification date
// (a cell is compared against the fresh response; when the fresh response differs from the pulled one the difference is reported as 'origin revised since pull').
import fs from 'node:fs';
import path from 'node:path';
import { goodPoint, loadGeo, loadEchoCsv, rosterQuality, csvObjects, echoSnapshotFile, ECHO_RAW_DIR } from './epa-geo.mjs';

export const SOURCE_FILES = process.env.EPA_SOURCE_FILES || 'C:/Users/meeha/gate-scratch/source-files/epa';
export const RATE_MIN_STATE_TOTAL = 90;
export const ACS_YEAR = 2024;
export const ACTIVE_PERMIT = new Set(['Effective', 'Admin Continued']);

const toks = (s) => new Set(String(s ?? '').split(',').map((t) => t.trim()).filter(Boolean));
const toNum = (v) => { const s = String(v ?? '').trim().replace(/,/g, '').replace(/\$/g, ''); if (s === '' || /^(NA|N\/A)$/i.test(s)) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const one = (c) => (c ? 1 : 0);
const nz = (r, k) => toNum(r[k]) ?? 0;

/** ECHO roster row -> measure values */
export function echoMeasures(r) {
  const rcra = toks(r.RCRAPermitTypes), caa = toks(r.CAAPermitTypes), cwa = toks(r.CWAPermitTypes);
  return {
    rcra_handlers: one(r.RCRAFlag === 'Y'), rcra_lqg: one(rcra.has('LQG')), rcra_sqg: one(rcra.has('SQG')), rcra_vsqg: one(rcra.has('VSQG')),
    rcra_tsdf: one([...rcra].some((t) => t.endsWith('TSDF'))), rcra_transporter: one(rcra.has('Transporter')), rmp: one(String(r.RmpIDs ?? '').trim() !== ''),
    npdes_permitted: one(r.NPDESFlag === 'Y'), npdes_major: one(cwa.has('Major')), caa_permitted: one(r.AIRFlag === 'Y'), caa_major: one(caa.has('Major Emissions')),
    sems_records: one(r.SemsFlag === 'Y'), echo_sig_violation: one(r.CurrSvFlag === '1'), echo_current_violation: one(r.CurrVioFlag === '1'), echo_violation_3yr: one(r.ViolFlag === '1'),
    echo_inspected_5yr: one(r.Insp5yrFlag === '1'), echo_formal_5yr: one(r.Ea5yrFlag === '1'), echo_informal_5yr: one(r.Infea5yrFlag === '1'),
    echo_inspections_5yr: nz(r, 'FacInspectionCount'), echo_formal_actions_5yr: nz(r, 'FacFormalActionCount'), echo_informal_actions_5yr: nz(r, 'FacInformalCount'),
    echo_penalties_5yr: nz(r, 'FacTotalPenalties'), fec_cases_5yr: nz(r, 'FecNumberOfCases'),
  };
}
/** CIMC attributes -> measure values */
export function cimcMeasures(a) {
  const yes = (k) => String(a[k] ?? '').trim().toUpperCase() === 'Y';
  const npl = String(a.SF_NPL_CODE_ALL ?? '').trim().toUpperCase(); const sf = !!a.SF_SITE_ID; const bf = !!a.BF_PROPERTY_ID;
  return {
    sf_npl_final: one(sf && npl === 'F'), sf_npl_proposed: one(sf && npl === 'P'), sf_npl_deleted: one(sf && npl === 'D'), sf_non_npl: one(sf && !['F', 'P', 'D'].includes(npl)), sf_all: one(sf),
    bf_properties: one(bf), bf_assessment_grants: one(bf && yes('BF_ASSESS_IND')), bf_cleanup_grants: one(bf && yes('BF_CLEANUP_IND')), bf_ready_for_reuse: one(bf && yes('BF_READY_FOR_REUSE_IND')),
    bf_state_tribal_128a: one(bf && yes('BF_128A_IND')), rcra_corrective_action: one(yes('RCRA_GPRA_CA')),
  };
}
/** CWA permit rows -> Map(facility key -> { active, row }) */
export function cafoFacilities(rows) {
  const out = new Map();
  for (const r of rows) {
    if (!toks(r.PermitComponents).has('CAFO')) continue;
    const k = String(r.RegistryID ?? '').trim() || 'SRC:' + r.SourceID;
    let d = out.get(k); if (!d) { d = { active: false, row: r }; out.set(k, d); }
    if (ACTIVE_PERMIT.has(String(r.CWPPermitStatusDesc ?? '').trim())) { d.active = true; d.row = r; }
  }
  return out;
}

/** series id -> measure key (the served id carries the generator's id suffix) */
export const SITE_IDS = Object.freeze({
  nea_env_rcra_handlers: 'rcra_handlers', nea_env_rcra_large_generators: 'rcra_lqg', nea_env_rcra_small_generators: 'rcra_sqg', nea_env_rcra_very_small_generators: 'rcra_vsqg',
  nea_env_rcra_tsdf: 'rcra_tsdf', nea_env_rcra_transporters: 'rcra_transporter', nea_env_rcra_corrective_action: 'rcra_corrective_action', nea_env_rmp_facilities: 'rmp',
  nea_env_npdes_facilities: 'npdes_permitted', nea_env_npdes_major_dischargers: 'npdes_major', nea_env_cafo_active: 'cafo_active', nea_env_cafo_any_permit: 'cafo_all',
  nea_env_caa_facilities: 'caa_permitted', nea_env_caa_major_sources: 'caa_major', nea_env_superfund_records: 'sems_records', nea_env_superfund_npl_final: 'sf_npl_final',
  nea_env_superfund_npl_proposed: 'sf_npl_proposed', nea_env_superfund_npl_deleted: 'sf_npl_deleted', nea_env_superfund_non_npl: 'sf_non_npl', nea_env_superfund_sites: 'sf_all',
  nea_env_brownfield_properties: 'bf_properties', nea_env_brownfield_assessment_grants: 'bf_assessment_grants', nea_env_brownfield_cleanup_grants: 'bf_cleanup_grants',
  nea_env_brownfield_ready_for_reuse: 'bf_ready_for_reuse', nea_env_brownfield_state_tribal_128a: 'bf_state_tribal_128a',
  nea_env_echo_significant_violation: 'echo_sig_violation', nea_env_echo_current_violation: 'echo_current_violation', nea_env_echo_violation_3yr: 'echo_violation_3yr',
  nea_env_echo_inspected_5yr: 'echo_inspected_5yr', nea_env_echo_formal_action_facilities: 'echo_formal_5yr', nea_env_echo_informal_action_facilities: 'echo_informal_5yr',
  nea_env_echo_inspections: 'echo_inspections_5yr', nea_env_echo_formal_actions: 'echo_formal_actions_5yr', nea_env_echo_informal_actions: 'echo_informal_actions_5yr',
  nea_env_echo_penalties: 'echo_penalties_5yr', nea_env_echo_federal_cases: 'fec_cases_5yr',
});
export const SF_MEASURES = ['sf_npl_final', 'sf_npl_proposed', 'sf_npl_deleted', 'sf_non_npl', 'sf_all'];
export const TRACT_DROP = new Set(['sf_npl_final', 'sf_npl_proposed', 'sf_npl_deleted', 'sf_all']);
const USD = new Set(['echo_penalties_5yr']);

const normName = (n) => { let s = String(n ?? '').toUpperCase(); if (s.trim().endsWith(' COUNTY')) s = s.slice(0, -7); return s.replace(/[^A-Z]/g, ''); };
export function exactCounty(name, geo) {
  const n = normName(name); if (!n) return null;
  for (const [k, v] of geo.counties) if (normName(v.replace(' County, NE', '')) === n) return k;
  return null;
}
const normCity = (s) => String(s ?? '').toLowerCase().replace(/[^a-z]/g, '');

/** the three origin inputs of a run: { roster rows, cwa rows, cimc attribute rows, files } from folder `kind`: 'live' (fresh responses fetched on the verification date) or 'pulled' (what the pull saved) */
export function loadSitesOrigin(kind = 'live') {
  const files = [];
  let rosterFile, cwaFile, cimcFiles;
  if (kind === 'pulled') { rosterFile = echoSnapshotFile('roster'); cwaFile = echoSnapshotFile('cwa'); cimcFiles = null; }
  else {
    const dir = path.join(SOURCE_FILES, 'echo'); const days = fs.readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); const day = days[days.length - 1];
    rosterFile = path.join(dir, day, `echo_ne_roster_${day}.csv`); cwaFile = path.join(dir, day, `echo_ne_cwa_${day}.csv`);
    const cd = path.join(SOURCE_FILES, 'cimc'); const cday = fs.readdirSync(cd).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop();
    cimcFiles = fs.readdirSync(path.join(cd, cday)).filter((f) => /^cimc_ne_page\d+\.json$/.test(f)).sort().map((f) => path.join(cd, cday, f));
  }
  const roster = csvObjects(fs.readFileSync(rosterFile, 'utf8')); const cwa = csvObjects(fs.readFileSync(cwaFile, 'utf8'));
  let cimc = [];
  if (cimcFiles) for (const f of cimcFiles) cimc = cimc.concat(JSON.parse(fs.readFileSync(f, 'utf8')).features.map((x) => x.attributes));
  files.push(rosterFile, cwaFile, ...(cimcFiles || []));
  return { kind, roster, cwa, cimc, files };
}

/** facility records of one origin -> located records (geography per level), plus the Superfund place decisions */
export function buildRecords(origin, geo) {
  const quality = rosterQuality(origin.roster); const qual = (id) => quality.get(id);
  const recs = [];
  const add = ({ src, id, lat, lon, zip, srcFips, countyName, meas, method, acc, known, city }) => {
    const ok = known ? goodPoint(method, acc) : true;
    const byFips = srcFips && geo.counties.has(srcFips) ? srcFips : null; const byName = exactCounty(countyName, geo);
    const srcC = ok ? (byFips || byName) : (byName || byFips);
    const a = geo.assign({ lat, lon, zip, srcCounty: srcC, usePoint: ok });
    recs.push({ src, id, city, lat, lon, meas, tract: a.tract, county: a.county, place: a.placeId, zcta: a.zcta, flags: a.flags });
  };
  for (const r of origin.roster) add({ src: 'echo', id: r.RegistryID, lat: r.FacLat, lon: r.FacLong, zip: r.FacZip, srcFips: r.FacDerivedStctyFIPS, countyName: r.FacCounty, meas: echoMeasures(r), method: r.FacCollectionMethod, acc: r.FacAccuracyMeters, known: true });
  for (const a of origin.cimc) { const q = qual(a.REGISTRY_ID); add({ src: 'cimc', id: a.REGISTRY_ID, lat: a.LATITUDE, lon: a.LONGITUDE, zip: a.POSTAL_CODE, srcFips: null, countyName: a.COUNTY_NAME, meas: cimcMeasures(a), method: q ? q.method : '', acc: q ? q.acc : '', known: !!q, city: a.CITY_NAME }); }
  for (const [k, d] of cafoFacilities(origin.cwa)) { const r = d.row; const q = qual(r.RegistryID); add({ src: 'cwa', id: k, lat: r.FacLat, lon: r.FacLong, zip: r.CWPZip, srcFips: r.FacFIPSCode, countyName: r.CWPCounty, meas: { cafo_all: 1, cafo_active: d.active ? 1 : 0 }, method: q ? q.method : '', acc: q ? q.acc : '', known: !!q }); }
  // Superfund place rule
  const byName = new Map();
  for (const [fips, b] of geo.placeByFips) { const k = normCity(b.name); if (k) (byName.get(k) ?? byName.set(k, []).get(k)).push(fips); }
  const cidx = new Map([...byName].filter(([, v]) => v.length === 1).map(([k, v]) => [k, v[0]]));
  const uncertain = Object.fromEntries(SF_MEASURES.map((m) => [m, new Set()]));
  const summary = { trusted: 0, placed: 0, uncertain_sites: 0 };
  const idOf = (f) => geo.placeByFips.get(f)?.city_id;
  for (const r of recs) {
    if (r.src !== 'cimc' || !SF_MEASURES.some((m) => r.meas[m])) continue;
    r.placeSf = r.place; r.sfUncertain = [];
    if (r.place || !r.flags.includes('coordinate_precision_too_low_for_tract_place')) { if (r.place) summary.trusted++; continue; }
    const pt = (() => { const la = Number(r.lat), lo = Number(r.lon); return String(r.lat ?? '').trim() === '' || !Number.isFinite(la) || !Number.isFinite(lo) || la < 39.99 || la > 43.01 || lo < -104.06 || lo > -95.30 ? null : [lo, la]; })();
    const pointFips = pt ? geo.pl.find(pt[0], pt[1]) : null; const cityFips = cidx.get(normCity(r.city)) ?? null;
    if (cityFips && pointFips && cityFips === pointFips) { r.placeSf = idOf(cityFips) ?? null; summary.placed++; }
    else { const cands = [cityFips, pointFips].filter(Boolean); r.sfUncertain = cands.map(idOf).filter(Boolean).sort(); if (cands.length) summary.uncertain_sites++; }
  }
  for (const r of recs) for (const g of r.sfUncertain || []) for (const m of SF_MEASURES) if (r.meas[m]) uncertain[m].add(g);
  const totals = {}; for (const r of recs) for (const [m, v] of Object.entries(r.meas)) totals[m] = (totals[m] || 0) + v;
  return { recs, uncertain, totals, summary };
}

/** { level -> Map(gid -> { measure -> sum }) } */
export function aggregateSites(recs) {
  const lv = { county: new Map(), tract: new Map(), zcta: new Map(), place: new Map(), placeSf: new Map() };
  const key = { county: 'county', tract: 'tract', zcta: 'zcta', place: 'place', placeSf: 'placeSf' };
  for (const r of recs) for (const L of Object.keys(lv)) {
    const g = L === 'placeSf' ? (r.placeSf !== undefined ? r.placeSf : r.place) : r[key[L]]; if (!g) continue;
    for (const [m, v] of Object.entries(r.meas)) { if (!v) continue; if (L === 'placeSf' && !SF_MEASURES.includes(m)) continue; const mm = lv[L].get(g) ?? lv[L].set(g, {}).get(g); mm[m] = (mm[m] || 0) + v; }
  }
  return lv;
}
export const intOf = (m, v) => (USD.has(m) ? Math.round(v * 100) / 100 : Math.trunc(v));
export const per100k = (n, pop) => (n === null || pop === null || pop === undefined || pop < 100 ? null : (n / pop) * 100000);
export const rateKeys = (totals) => new Set(Object.values(SITE_IDS).filter((m) => !USD.has(m) && (totals[m] || 0) >= RATE_MIN_STATE_TOTAL));
export { ECHO_RAW_DIR };
