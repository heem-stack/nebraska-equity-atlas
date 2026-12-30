// source-verify / lib / backends / epa.mjs   (Wave 2B: U.S. EPA open data, Nebraska; dispatcher for the family modules)
// Families reached (each re-derives the served cells from the ORIGINAL EPA data, independently of the project's pull code):
//   tri    nea_env_tri_*            TRI Basic Data Files (39 yearly csv of the Envirofacts file service)          -> epa-tri.mjs
//   sites  nea_env_{rcra,rmp,npdes,caa,cafo,superfund,brownfield,echo}_*  ECHO roster + ECHO CWA + CIMC           -> epa-sites.mjs
//   water  nea_env_water_*, nea_env_lead_*, nea_env_water_copper_*   SDWIS (ECHO bulk download, SDWA zip)        -> epa-water.mjs
//   rates  *_rate               count / ACS 5-year B01003 x 100,000 (Census API responses from the verifier cache)
// Series of other families (AirToxScreen, AirData, UCMR, radon zones) are not reached by this module yet; their cells stay UNVERIFIABLE with the manifest reason.
// Manifest note: the manifest rule `rule:epa` also tagged series that are not EPA data (dol_ui_*, justice.arrest_given_stop, nea_edu_scorecard_repayment_*); only nea_env_* ids are in scope here.
import fs from 'node:fs';
import path from 'node:path';
import { compareCell, STATUS } from '../compare.mjs';
import { pullGroup } from './acs.mjs';
import { streamServed, fingerprint } from './wave2b-common.mjs';
import { loadGeo, pullCachePath } from './epa-geo.mjs';
import * as TRI from './epa-tri.mjs';
import * as SITES from './epa-sites.mjs';
import * as WATER from './epa-water.mjs';
import { loadEchoCsv, rosterQuality } from './epa-geo.mjs';
import * as AIR from './epa-air.mjs';
import * as UCMR from './epa-ucmr.mjs';
import * as ATOX from './epa-airtox.mjs';
import * as RADON from './epa-radon.mjs';

export const SYSTEM = 'epa-open-data';
export const EPA_ID_RX = /^nea_env_/;

/** ACS 5-year B01003 (population) of one vintage and level -> Map(gid -> estimate | null); gid: county 5-digit, place 7-digit place FIPS, zcta 5-digit */
export async function acsPop(year, level, rec, memo) {
  const k = year + '|' + level; if (memo.has(k)) return memo.get(k);
  const g = await pullGroup(year, 'acs5', 'B01003', level, rec);
  let out;
  if (g.status !== 'ok') out = { status: g.status, pop: null };
  else { const m = new Map(); for (const [gid, v] of g.rows) { const e = v.vars[1]?.E; m.set(gid, typeof e === 'number' && e > -100000 ? e : null); } out = { status: 'ok', pop: m }; }
  memo.set(k, out); return out;
}
const RATE_MIN_DEN = 100;
const rateOf = (n, pop) => (n === null || pop === null || pop === undefined || pop < RATE_MIN_DEN ? null : (n / pop) * 100000);

export async function run(ctx) {
  const { manifest, levels, years, only, rec, log } = ctx;
  const ids = new Set(Object.keys(manifest).filter((id) => EPA_ID_RX.test(id) && manifest[id].origin?.system === SYSTEM && (!only || only.includes(id))));
  if (!ids.size) { log('epa: no series in scope'); return; }
  const families = new Set((process.env.EPA_FAMILIES || 'tri,sites,water,air,ucmr,airtox,radon').split(','));
  const geo = loadGeo();
  const rows = []; for await (const r of streamServed({ want: (id) => ids.has(id), levels })) { if (years && !years.includes(r.year)) continue; rows.push(r); }
  const files = []; const memoAcs = new Map(); const stats = {};
  const note = (fam, k) => { const s = (stats[fam] ??= {}); s[k] = (s[k] || 0) + 1; };

  const emit = (r, origin, request, why, fam) => {
    const served = { value: typeof r.value === 'number' ? r.value : null, suppressed: r.s > 0, reason: r.why, decimals: manifest[r.id].decimals };
    const sv = { ...served, gid: r.gid, race: r.race };
    const res = compareCell({ served, origin, backend: 'epa' });
    rec.cell({ id: r.id, level: r.level, year: r.year, gid: r.gid, race: r.race, served: sv, res, origin, request, diag: res.status === STATUS.MISMATCH ? { root_cause: why || res.sub, severity: null, note: fam } : null });
    note(fam, res.status);
  };
  const unver = (r, reason, fam) => { rec.unverifiableCell({ id: r.id, level: r.level, year: r.year, served: { value: typeof r.value === 'number' ? r.value : null, gid: r.gid, race: r.race }, reason }); note(fam, 'UNVERIFIABLE:' + reason); };
  const noRate = (r, fam, status) => unver(r, status === 'missing' ? 'cache_miss_offline' : 'origin_not_published', fam);

  // ---------------------------------------------------------------- TRI
  if (families.has('tri')) {
    const mine = rows.filter((r) => r.id in TRI.TRI_IDS || r.id === TRI.TRI_RATE_ID);
    if (mine.length) {
      const { forms, files: tf } = TRI.loadTriForms();
      const { rows: rr } = loadEchoCsv('roster');
      const { fac, flags } = TRI.placeFacilities(forms, rosterQuality(rr), geo);
      const fy = TRI.facilityYears(forms); const { levels: L, universe: U } = TRI.rollUp(fy, fac, geo);
      for (const f of tf) files.push({ name: f.name, local_path: pullCachePath(f.publisher_url).replace(/\\/g, '/'), ...fingerprint(pullCachePath(f.publisher_url)), publisher_url: f.publisher_url, series: ['nea_env_tri_*'], original_official_file: true, kind: 'tri' });
      log(`epa tri: ${forms.length} forms, ${fac.size} facilities, placement flags ${JSON.stringify(flags)}`);
      const pfips = new Map([...geo.placeByFips].map(([f, b]) => [b.city_id, f]));
      for (const r of mine) {
        if (!U[r.level]) { unver(r, 'no_origin_rule_for_cell', 'tri'); continue; }
        const inU = U[r.level].has(r.gid); const A = L[r.level].get(r.gid + '|' + r.year);
        if (r.id === TRI.TRI_RATE_ID) {
          const ay = Math.min(Number(r.year), 2024); const P = await acsPop(ay, r.level, rec, memoAcs);
          if (P.status !== 'ok') { noRate(r, 'tri', P.status); continue; }
          const n = inU ? (A ? A.facilities : 0) : null; const pk = r.level === 'place' ? pfips.get(r.gid) : r.gid;
          const v = n === null ? null : rateOf(n, P.pop.get(pk) ?? null);
          emit(r, { found: v !== null, value: v, directlyPublished: false, transform: 'rate_per_100k_of_facility_count_over_acs_b01003', suppressByRule: null }, `TRI facility count / ACS ${ay} 5-year B01003 x 100000 (${r.level} ${r.gid})`, inU ? 'rate_differs' : 'geography_not_in_origin_universe', 'tri');
          continue;
        }
        const m = TRI.TRI_IDS[r.id]; let v = inU ? (A ? A[m] : 0) : null; if (v !== null && m !== 'facilities') v = TRI.round3(v);
        emit(r, { found: v !== null, value: v, directlyPublished: false, transform: 'sum_of_tri_facility_reports', suppressByRule: null }, `TRI basic file ${r.year}_NE ${m} ${r.level} ${r.gid}`, inU ? 'tri_value_differs' : 'geography_not_in_origin_universe', 'tri');
      }
    }
  }

  // ---------------------------------------------------------------- ECHO / CWA / CIMC site inventories
  if (families.has('sites')) {
    const rateIdOf = (id) => (id.endsWith('_rate') && id.slice(0, -5) in SITES.SITE_IDS ? id.slice(0, -5) : null);
    const mine = rows.filter((r) => r.id in SITES.SITE_IDS || rateIdOf(r.id));
    if (mine.length) {
      const o = SITES.loadSitesOrigin('live'); const built = SITES.buildRecords(o, geo); const agg = SITES.aggregateSites(built.recs);
      for (const f of o.files) { const fp = fingerprint(f); const nm = path.basename(f); files.push({ name: nm, local_path: f.replace(/\\/g, '/'), ...fp, publisher_url: nm.startsWith('cimc') ? 'https://services.arcgis.com/cJ9YHowT8TU7DUyn/ArcGIS/rest/services/Cleanups_in_my_Community_Sites/FeatureServer/0/query' : nm.includes('_cwa_') ? 'https://echodata.epa.gov/echo/cwa_rest_services.get_download' : 'https://echodata.epa.gov/echo/echo_rest_services.get_download', series: ['nea_env_(rcra|rmp|npdes|caa|cafo|superfund|brownfield|echo)_*'], original_official_file: true, kind: 'sites-live' }); }
      // the responses the pull saved: used to say whether the origin changed since the pull
      const pulled = SITES.loadSitesOrigin('pulled'); const same = o.files.slice(0, 2).every((f, i) => fingerprint(f).sha256 === fingerprint(pulled.files[i]).sha256);
      for (const f of pulled.files) { const nm = path.basename(f); files.push({ name: nm + ' (pull snapshot)', local_path: f.replace(/\\/g, '/'), ...fingerprint(f), publisher_url: 'see live entry', series: ['same as live'], original_official_file: true, kind: 'sites-pulled' }); }
      ctx.epaSitesDrift = { rosterAndCwaIdenticalToPull: same };
      const rk = SITES.rateKeys(built.totals);
      const univ = { county: new Set(geo.counties.keys()), tract: new Set([...geo.tr.shapes.keys()].filter((t) => geo.tractIds.has(t))), zcta: geo.zctaIds, place: new Set([...geo.placeByFips.values()].filter((b) => geo.pl.shapes.has(b.place_fips)).map((b) => b.city_id)) };
      const pfips = new Map([...geo.placeByFips].map(([f, b]) => [b.city_id, f]));
      log(`epa sites: ${built.recs.length} records, Superfund place decisions ${JSON.stringify(built.summary)}, live==pulled ${same}`);
      for (const r of mine) {
        const rm = rateIdOf(r.id); const m = rm ? SITES.SITE_IDS[rm] : SITES.SITE_IDS[r.id];
        if (!univ[r.level]) { unver(r, 'no_origin_rule_for_cell', 'sites'); continue; }
        const sfPlace = r.level === 'place' && SITES.SF_MEASURES.includes(m); const A = agg[sfPlace ? 'placeSf' : r.level].get(r.gid);
        const inU = univ[r.level].has(r.gid); const unc = sfPlace && built.uncertain[m]?.has(r.gid);
        const count = inU ? (A ? A[m] || 0 : 0) : null;
        if (!rm) {
          const v = count === null ? null : SITES.intOf(m, count);
          emit(r, { found: v !== null, value: v, directlyPublished: false, transform: 'count_of_located_facility_records', suppressByRule: unc ? 'site_location_uncertain' : null }, `${o.kind} ECHO/CIMC snapshot ${m} ${r.level} ${r.gid}`, inU ? 'site_count_differs' : 'geography_not_in_origin_universe', 'sites');
          continue;
        }
        if (r.level === 'tract') { unver(r, 'no_origin_rule_for_cell', 'sites'); continue; }
        const P = await acsPop(SITES.ACS_YEAR, r.level, rec, memoAcs); if (P.status !== 'ok') { noRate(r, 'sites', P.status); continue; }
        const pk = r.level === 'place' ? pfips.get(r.gid) : r.gid; const n = count === null ? null : Math.trunc(count);
        const v = n === null ? null : rateOf(n, P.pop.get(pk) ?? null);
        emit(r, { found: v !== null, value: v, directlyPublished: false, transform: 'rate_per_100k_of_facility_count_over_acs_b01003', suppressByRule: unc ? 'site_location_uncertain' : null }, `${m} count / ACS ${SITES.ACS_YEAR} 5-year B01003 x 100000 (${r.level} ${r.gid})`, 'rate_differs', 'sites');
      }
    }
  }

  let waterD = null; const getWater = () => (waterD ??= WATER.derive(WATER.loadSdwaCache(), geo));
  // ---------------------------------------------------------------- SDWIS drinking water and lead / copper samples
  if (families.has('water')) {
    const mine = rows.filter((r) => WATER.WATER_ID_RX.test(r.id));
    if (mine.length) {
      const cache = WATER.loadSdwaCache(); const D = getWater();
      const zfp = fingerprint(WATER.SDWA_ZIP);
      files.push({ name: 'SDWA_latest_downloads.zip', local_path: WATER.SDWA_ZIP, size: zfp.size, sha256: zfp.sha256, publisher_url: WATER.SDWA_URL, series: ['nea_env_water_*', 'nea_env_lead_*'], original_official_file: true, kind: 'sdwa', cache_of_ne_rows: path.basename(WATER.SDWA_CACHE), cache_sha256_matches_zip: cache.sha256 === zfp.sha256 });
      if (cache.sha256 !== zfp.sha256) throw new Error('SDWA cache was built from a different zip than the one on disk: rebuild it');
      const pops = new Map(); for (let y = 2009; y <= 2024; y++) { const P = await acsPop(y, 'county', rec, memoAcs); if (P.status === 'ok') pops.set(y, P.pop); }
      log(`epa water: ${D.nViol} violations, ${D.systems.size} NE systems, counties served ${D.servedCounties.size}, places served ${D.servedPlaces.size}`);
      const val = (map, g, y) => map?.get(g + '|' + y) || 0;
      for (const r of mine) {
        const y = Number(r.year); const id = r.id; const lvl = r.level; let v = null, tr = 'count_of_sdwis_records', sup = null, why = 'sdwis_value_differs';
        const set = lvl === 'county' ? D.servedCounties : lvl === 'place' ? D.servedPlaces : null;
        if (!set) { unver(r, 'no_origin_rule_for_cell', 'water'); continue; }
        const inU = set.has(r.gid); const A = lvl === 'county' ? D.county : D.place;
        if (id in WATER.WATER_COUNT_IDS) { v = inU ? val(A.get(WATER.WATER_COUNT_IDS[id]), r.gid, y) : null; }
        else if (id === 'nea_env_water_hb_pop_served') { v = inU && lvl === 'county' ? val(D.county.get('hb_pop'), r.gid, y) : null; tr = 'allocated_population_equal_split'; }
        else if (id === 'nea_env_water_hb_pop_share') {
          tr = 'share_of_acs_population'; const P = pops.get(y); if (!P) { unver(r, 'cache_miss_offline', 'water'); continue; }
          const den = P.get(r.gid); const num = val(D.county.get('hb_pop'), r.gid, y);
          if (inU && lvl === 'county' && den && den > 0) { v = (100 * num) / den; if (v > 100) sup = 'allocated_population_exceeds_county_population'; }
        }
        else if (id === 'nea_env_water_systems_active') { v = inU ? (lvl === 'county' ? D.snapC.pws_all.get(r.gid) || 0 : D.snapP.get(r.gid) || 0) : null; }
        else if (id in WATER.WATER_SNAP_IDS) { v = inU && lvl === 'county' ? D.snapC[WATER.WATER_SNAP_IDS[id]].get(r.gid) || 0 : null; }
        else if (id === 'nea_env_water_cws_pop_served') { v = inU && lvl === 'county' ? D.snapC.cws_pop.get(r.gid) || 0 : null; tr = 'allocated_population_equal_split'; }
        else if (id === 'nea_env_water_cws_pop_share') {
          tr = 'share_of_acs_population'; const P = pops.get(2024); if (!P) { unver(r, 'cache_miss_offline', 'water'); continue; }
          const den = P.get(r.gid); const num = D.snapC.cws_pop.get(r.gid) || 0;
          if (inU && lvl === 'county' && den && den > 0) { v = (100 * num) / den; if (v > 100) sup = 'allocated_population_exceeds_county_population'; }
        }
        else if (id in WATER.LCR_IDS) {
          const [code, kind] = WATER.LCR_IDS[id]; const vals = lvl === 'county' ? D.per.get(`${r.gid}|${y}|${code}`) : null;
          if (vals) { const nAle = vals.filter((x) => x > WATER.LCR_AL[code]).length; v = kind === 'max' ? Math.max(...vals) : kind === 'n' ? nAle : (100 * nAle) / vals.length; tr = kind === 'max' ? 'max_of_system_90th_percentiles' : 'count_of_sdwis_records'; }
          else if (lvl === 'county') v = null;
        }
        else { unver(r, 'no_origin_rule_for_cell', 'water'); continue; }
        emit(r, { found: v !== null, value: v, directlyPublished: false, transform: tr, suppressByRule: sup }, `SDWA zip NE rows: ${id} ${lvl} ${r.gid} ${r.year}`, inU ? why : 'geography_not_in_origin_universe', 'water');
      }
    }
  }

  // ---------------------------------------------------------------- AirData county AQI summaries and monitor concentrations
  if (families.has('air')) {
    const mine = rows.filter((r) => AIR.AIR_ID_RX.test(r.id));
    if (mine.length) {
      const cid = AIR.countyIds(geo); const memoY = new Map(); const used = new Map();
      const yearData = (kind, y) => { const k = kind + y; if (!memoY.has(k)) { const z = AIR.readAirZip(kind, y); if (z) used.set(z.path, AIR.airUrl(kind, y)); memoY.set(k, z ? { path: z.path, v: kind === 'aqi' ? AIR.aqiYear(z.rows, cid) : AIR.concYear(z.rows, cid) } : null); } return memoY.get(k); };
      for (const r of mine) {
        const aqi = r.id in AIR.AQI_IDS; const kind = aqi ? 'aqi' : 'conc'; const D = yearData(kind, r.year);
        if (r.level !== 'county') { unver(r, 'no_origin_rule_for_cell', 'air'); continue; }
        if (!D) { unver(r, 'origin_not_published', 'air'); continue; }
        let v = null; let tr = null;
        if (aqi) { const a = D.v.get(r.gid); const f = AIR.AQI_IDS[r.id]; v = a ? a[f] : null; tr = f === 'good' ? 'share_of_days_with_aqi' : f === 'bad' ? 'sum_of_aqi_categories' : null; }
        else { const m = r.id === 'nea_env_pm25_monitor_annual_mean' ? D.v.pm25 : D.v.o3; v = m.get(r.gid) ?? null; tr = 'max_of_site_means'; }
        emit(r, { found: v !== null, value: v, directlyPublished: tr === null, transform: tr, suppressByRule: null }, `AirData ${kind === 'aqi' ? 'annual_aqi_by_county' : 'annual_conc_by_monitor'}_${r.year}.zip ${r.gid}`, 'airdata_value_differs', 'air');
      }
      for (const [p, u] of [...used].sort((a, b) => a[1].localeCompare(b[1]))) { const fp = fingerprint(p); const nm = u.split('/').pop(); files.push({ name: nm, local_path: p.replace(/\\/g, '/'), ...fp, publisher_url: u, series: ['nea_env_aqi_*', 'nea_env_pm25_*', 'nea_env_ozone_*'], original_official_file: true, kind: 'airdata' }); }
    }
  }

  // ---------------------------------------------------------------- UCMR 3, 4 and 5 occurrence data
  if (families.has('ucmr')) {
    const mine = rows.filter((r) => UCMR.UCMR_ID_RX.test(r.id));
    if (mine.length) {
      const cache = UCMR.loadUcmrCache(); const D = getWater(); const vals = UCMR.deriveUcmr(cache, D.cnty, geo.zctaIds);
      for (const c of [3, 4, 5]) { const f = UCMR.UCMR_ZIPS[c]; const fp = fingerprint(f); if (cache.cycles[c].sha256 !== fp.sha256) throw new Error(`UCMR cache of cycle ${c} was built from a different zip: rebuild`); files.push({ name: path.basename(f), local_path: f.replace(/\\/g, '/'), ...fp, publisher_url: UCMR.UCMR_URLS[c], series: [`nea_env_water_ucmr${c}_*`], original_official_file: true, kind: 'ucmr' }); }
      for (const r of mine) {
        if (r.level !== 'county' && r.level !== 'zcta') { unver(r, 'no_origin_rule_for_cell', 'ucmr'); continue; }
        const v = vals.get(`${r.id}|${r.level}|${r.gid}`) ?? null; const share = r.id.endsWith('pfas_detect_share');
        emit(r, { found: v !== null, value: v, directlyPublished: false, transform: share ? 'share_of_tested_systems' : 'count_of_systems', suppressByRule: null }, `UCMR By-State zip ${r.id} ${r.level} ${r.gid}`, 'ucmr_value_differs', 'ucmr');
      }
    }
  }
  // ---------------------------------------------------------------- NATA / AirToxScreen
  if (families.has('airtox')) {
    const mine = rows.filter((r) => ATOX.AIRTOX_ID_RX.test(r.id));
    if (mine.length) {
      const cache = ATOX.loadAirtoxCache(); const vals = ATOX.deriveAirtox(cache, { counties: new Set(geo.counties.keys()), tracts: geo.tractIds });
      for (const f of cache.files) files.push({ ...f, series: ['nea_env_airtox_*'], original_official_file: true, kind: 'airtox' });
      for (const r of mine) {
        if (r.level !== 'county' && r.level !== 'tract') { unver(r, 'no_origin_rule_for_cell', 'airtox'); continue; }
        const v = vals.get(`${r.id}|${r.level}|${r.gid}|${r.year}`) ?? null; const pub = r.id === 'nea_env_airtox_cancer_risk_total' || r.id === 'nea_env_airtox_resp_hazard_index' || /_(formaldehyde|benzene|13_butadiene|acetaldehyde|ethylene_oxide|carbon_tetrachloride)$/.test(r.id);
        emit(r, { found: v !== null, value: v, directlyPublished: pub, transform: pub ? null : 'sum_of_source_group_columns', suppressByRule: null }, `AirToxScreen workbook ${r.year} ${r.level} ${r.gid}`, 'airtox_value_differs', 'airtox');
      }
    }
  }

  // ---------------------------------------------------------------- EPA Map of Radon Zones
  if (families.has('radon')) {
    const mine = rows.filter((r) => r.id === RADON.RADON_ID);
    if (mine.length) {
      const z = RADON.readRadon(); const byId = new Map([...geo.counties].map(([k, v]) => [k, v.replace(' County, NE', '').toLowerCase()]));
      const fp = fingerprint(RADON.RADON_XLS); files.push({ name: 'radon_zones-spreadsheet.xls', local_path: RADON.RADON_XLS, ...fp, publisher_url: RADON.RADON_URL, series: [RADON.RADON_ID], original_official_file: true, kind: 'radon' });
      for (const r of mine) {
        if (r.level !== 'county') { unver(r, 'no_origin_rule_for_cell', 'radon'); continue; }
        const v = z.get(byId.get(r.gid) ?? '') ?? null;
        emit(r, { found: v !== null, value: v, directlyPublished: true, transform: null, suppressByRule: null }, `EPA Map of Radon Zones spreadsheet, county ${r.gid}`, 'radon_zone_differs', 'radon');
      }
    }
  }
  ctx.epaFiles = files; ctx.epaStats = stats;
  if (ctx.outDir) { fs.mkdirSync(ctx.outDir, { recursive: true }); fs.writeFileSync(path.join(ctx.outDir, 'epa-files.json'), JSON.stringify({ files, stats, drift: ctx.epaSitesDrift ?? null }, null, 1)); }
  log('epa: ' + JSON.stringify(stats));
}
