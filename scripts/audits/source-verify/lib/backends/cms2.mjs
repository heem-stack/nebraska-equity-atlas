// source-verify / lib / backends / cms2.mjs   (Wave 3B)
// CMS facility counts (nea_prov_fac_*) and the Medicare disability rate per 1,000 under-65 residents (dd.medicare.disabled_beneficiaries_per_1000), re-derived from the live data.cms.gov
// data-api (keyless; the host's crawl delay of 15 s per request is kept, as cms.mjs does) and the Census ACS 5-year API (population denominators, key read in-process by name).
// Generators reproduced (independent code, same documented rules): scripts/data-pull/providers_ems/{pull_cms,pull_pos_hist,build_fac,build_hist}.py and
// scripts/data-pull/disability/benefits/build_benefits.py (+ bcommon.py).
//
// WHAT IS RE-DERIVABLE (state and county only; the origin publishes no sub-county geography):
//   * 2011-2025 history: the year-end Provider of Services (POS) versions, active rows (PGM_TRMNTN_CD 00) of Nebraska, county = the CMS FIPS_CNTY_CD (hospitals, critical access, rural
//     emergency, beds, rural health clinics, nursing homes, dialysis facilities, and home health agencies / hospices through 2022); from 2023 home health and hospice come from the iQIES POS file.
//   * 2026 snapshot: hospitals / acute / critical access / rural emergency hospitals / beds (POS file, county = CMS FIPS_CNTY_CD) and the STATE total of every other facility series
//     (unique CCN in the enrollment files, unique NPI of the ambulance supplier type, OTP rows, dialysis CCN, nursing-home residents).
//   * rates (per 100,000, beds per 1,000) = count / ACS 5-year B01003 population of vintage min(year, 2024), arithmetic of build_fac.py / build_hist.py.
//   * dd.medicare.disabled_beneficiaries_per_1000 (2013-2024) = Medicare Monthly Enrollment DSBLD_TOT_BENES / ACS B01001 under-65 cells x 1,000 (rounded to 4 decimals by the generator),
//     margin = 1,000 x count x denominator margin / denominator squared.
// WHAT IS NOT (reported UNVERIFIABLE, never guessed):
//   * every place, ZIP (ZCTA) and tract cell, and every 2026 county cell of a series whose county the project assigned by geocoding the facility address (enrollment files, ambulance suppliers, dialysis
//     via the NPPES practice address, nursing-home residents): the origin carries addresses, not geographies, so the assignment rests on the project's own geocoder = reason modeled_derived.
//   * a county cell that could be moved by a provider the generator placed with its county fallback order (iQIES 'Not Available' county, a hospital without a FIPS code): when the served value
//     lies between the FIPS-only count and that count plus the number of such providers it is reported modeled_derived; outside that interval it is compared (and is a mismatch if it differs).
//   * 2009-2011 Medicare per-1,000 rates (CMS PDFs): no_api. Not claimed here: NPPES counts (bulk), HRSA health center sites, SAMHSA, Nebraska DHHS trauma / EMS lists (other origins).
// Request volume (first fill): 1 catalog + 15 POS versions + 3 iQIES versions + 10 snapshot datasets (~25 pages) + 1 MME + 28 ACS B01003 + 48 ACS B01001; every CMS request waits 15 s.
import { cachedGet } from '../cache.mjs';
import { geoRefs, runFamilies } from './cdc-core.mjs';
import { CMS_SYSTEM, CMS_SOURCE, CMS_GAP_MS, UUID, cmsUrl, parseNum, CMS_IDS } from './cms.mjs';
import * as MCD from './cms2-mcd.mjs';

export const CMS2_SYSTEM = CMS_SYSTEM;
const CATALOG_URL = 'https://data.cms.gov/data-api/v1/dataset-type';
const CENSUS_KEY = { name: 'key', env: 'CENSUS_API_KEY' };
const CENSUS_GAP_MS = 270;
export const SNAP_YEAR = 2026;
export const ACS_VINTAGE_MAX = 2024;
const PAGE = 5000;

// year-end Provider of Services versions (catalog data.json; the dataset ids the generator pull_pos_hist.py read) and the iQIES versions that continue home health / hospice
export const POS_VERSION = {
  2011: ['2011-12-31', '6a1c6074-4ecf-4a6d-bef7-2314b07573ab'], 2012: ['2012-12-31', '38b5dd08-4077-4adf-ba10-7af7c4eaab7c'], 2013: ['2013-12-31', '2bb03207-515d-48c3-96f9-edc377b21c76'],
  2014: ['2014-12-31', 'a091d8eb-ebed-4cfc-acad-bcd58a46a28a'], 2015: ['2015-12-31', '8ccf4b97-58df-4a17-ba8b-4cc558eda6ef'], 2016: ['2016-12-31', '96ba2257-2080-49c1-9e5b-7726f9f83cad'],
  2017: ['2017-12-31', 'd338dc0d-641c-486a-b586-88a662f36963'], 2018: ['2018-12-31', '4ff7fcfb-2a40-4f76-875d-a4ac2aec268e'], 2019: ['2019-12-31', '03cca0cc-13a0-4b8d-82c4-57185b6bbfbd'],
  2020: ['2020-12-30', '8a22778e-880b-484a-89fa-d24e1f2ab95e'], 2021: ['2021-12-31', '3cc6ad89-5cc0-4071-91e1-2a91aff79975'], 2022: ['2022-12-31', '93a4e63f-23b0-4b1b-ab58-df813a0da582'],
  2023: ['2023-12-31', '0208c2b3-d3c4-4009-a085-e91575e46ced'], 2024: ['2024-12-02', '8143cbc7-484f-438b-9dfa-2e81d5d6a1ed'], 2025: ['2025-10-01', '0769ae17-aee8-4a3d-975e-094c3c26785f'],
};
export const IQIES_VERSION = { 2023: ['2023-12-31', '1540f41e-249d-4130-8da7-a2b488e8d165'], 2024: ['2024-12-02', '8ee504fc-7e19-486e-937d-495ded2f7e62'], 2025: ['2025-10-01', 'b3f5bd56-a1a7-4e23-a3ae-214873a3fb1b'] };
// snapshot datasets: the latest version of each named dataset in the live catalog (as pull_cms.py resolves them), nothing hard-coded
export const SNAP = {
  pos: { name: 'Provider of Services File - Quality Improvement and Evaluation System', filter: 'STATE_CD' },
  rhc: { name: 'Rural Health Clinic Enrollments', filter: 'STATE' },
  snf: { name: 'Skilled Nursing Facility Enrollments', filter: 'STATE' },
  hha: { name: 'Home Health Agency Enrollments', filter: 'STATE' },
  hospice: { name: 'Hospice Enrollments', filter: 'STATE' },
  amb: { name: 'Medicare Fee-For-Service  Public Provider Enrollment', filter: 'STATE_CD', extra: `&filter[PROVIDER_TYPE_DESC]=${encodeURIComponent('PART B SUPPLIER - AMBULANCE SERVICE SUPPLIER')}` },
  dialysis: { name: 'Medicare Dialysis Facilities', filter: 'state' },
  otp: { name: 'Opioid Treatment Program Providers', filter: 'STATE' },
  ltc: { name: 'Long-Term Care Facility Characteristics', filter: 'State' },
};
const AMB_DESC = 'PART B SUPPLIER - AMBULANCE SERVICE SUPPLIER';

// ---------------------------------------------------------------- series
export const FAC_KEYS = ['hospitals', 'hospitals_acute', 'hospitals_cah', 'hospitals_reh', 'hospital_beds', 'rural_health_clinics', 'nursing_homes', 'nursing_home_residents', 'home_health_agencies', 'hospices', 'dialysis_facilities', 'opioid_treatment_programs', 'medicare_ambulance_suppliers'];
export const RATE_PER = { hospitals: 100000, hospitals_acute: 100000, hospitals_cah: 100000, hospital_beds: 1000, rural_health_clinics: 100000, nursing_homes: 100000, home_health_agencies: 100000, hospices: 100000, dialysis_facilities: 100000, medicare_ambulance_suppliers: 100000 };
export const countId = (k) => `nea_prov_fac_${k}_count`;
export const rateId = (k) => `nea_prov_fac_${k}_per${RATE_PER[k] === 1000 ? '1k' : '100k'}`;
export const MEDICARE_RATE_ID = 'dd.medicare.disabled_beneficiaries_per_1000';
const ID_TO_KEY = new Map(FAC_KEYS.flatMap((k) => [[countId(k), { key: k, rate: false }], ...(RATE_PER[k] ? [[rateId(k), { key: k, rate: true }]] : [])]));
export const FAC_IDS = new Set(ID_TO_KEY.keys());
export const CMS2_IDS = new Set([...FAC_IDS, MEDICARE_RATE_ID]);
export const isCms2Id = (id) => CMS2_IDS.has(id) && !CMS_IDS.has(id);
export const claimsId = (id) => isCms2Id(id) || MCD.isScorecardId(id) || MCD.isAccessId(id);
export const cms2SeriesIds = (manifest) => Object.keys(manifest).filter((id) => manifest[id]?.origin?.system === CMS2_SYSTEM && claimsId(id) && !CMS_IDS.has(id));

// which categories exist in a year-end POS version decides which series the generator emitted for that year (build_hist.py `avail`)
const POS_RULE = {
  hospitals: (r) => r.PRVDR_CTGRY_CD === '01', hospitals_acute: (r) => r.PRVDR_CTGRY_CD === '01' && r.PRVDR_CTGRY_SBTYP_CD === '01', hospitals_cah: (r) => r.PRVDR_CTGRY_CD === '01' && r.PRVDR_CTGRY_SBTYP_CD === '11',
  hospitals_reh: (r) => r.PRVDR_CTGRY_CD === '01' && r.PRVDR_CTGRY_SBTYP_CD === '28', rural_health_clinics: (r) => r.PRVDR_CTGRY_CD === '12', nursing_homes: (r) => r.PRVDR_CTGRY_CD === '02', dialysis_facilities: (r) => r.PRVDR_CTGRY_CD === '09',
};

// ---------------------------------------------------------------- fetching
let CATALOG = null;           // name -> latest_version_uuid, filled by the 'catalog' plan item (items run in order)
export const _setCatalogForTest = (c) => { CATALOG = c; };

async function pagesOf({ uuid, filter, vintage, label, rec }) {
  const rows = []; let requests = 0; let fetched_at = null;
  for (let off = 0; ; off += PAGE) {
    const r = await cachedGet({ source: CMS_SOURCE, vintage, url: cmsUrl(uuid, off, filter), gapMs: CMS_GAP_MS });
    requests++;
    if (r.status !== 'ok' || !Array.isArray(r.body)) return { status: r.status === 'ok' ? 'nf' : r.status, rows: [], requests, fetched_at: r.fetched_at };
    rec?.noteOrigin(CMS_SYSTEM, label, vintage, r.fetched_at, r.from);
    if (r.fetched_at && (!fetched_at || r.fetched_at > fetched_at)) fetched_at = r.fetched_at;
    rows.push(...r.body);
    if (r.body.length < PAGE) break;
  }
  return { status: 'ok', rows, requests, fetched_at };
}

/** Census API array response -> objects keyed by the header row */
export const censusRows = (body) => (Array.isArray(body) && Array.isArray(body[0]) ? body.slice(1).map((row) => Object.fromEntries(body[0].map((h, i) => [h, row[i]]))) : null);
async function censusGet({ vintage, get, level, rec }) {
  const geo = level === 'state' ? 'for=state:31' : 'for=county:*&in=state:31';
  const url = `https://api.census.gov/data/${vintage}/acs/acs5?get=${get}&${geo}`;
  const r = await cachedGet({ source: 'census', vintage: String(vintage), url, keyParam: CENSUS_KEY, gapMs: CENSUS_GAP_MS });
  if (r.status !== 'ok') return { status: r.status, rows: [], requests: 1, fetched_at: r.fetched_at };
  const rows = censusRows(r.body); if (!rows) return { status: 'nf', rows: [], requests: 1, fetched_at: r.fetched_at };
  rec?.noteOrigin('census-acs', 'B01003 / B01001 (facility and Medicare rate denominators)', vintage, r.fetched_at, r.from);
  return { status: 'ok', rows, requests: 1, fetched_at: r.fetched_at };
}

export const U65_CELLS = [...Array.from({ length: 17 }, (_, i) => i + 3), ...Array.from({ length: 17 }, (_, i) => i + 27)].map((n) => `B01001_${String(n).padStart(3, '0')}`);   // male and female under 18 (3-6) and 18-64 (7-19)
export const MEDICARE_YEARS = [2013, 2024];

export function cms2Plan(levels) {
  const L = (x) => levels.includes(x);
  if (!L('state') && !L('county')) return [];
  const p = [{ key: 'catalog', kind: 'catalog', dataset: 'dataset-type' }];
  for (const y of Object.keys(POS_VERSION)) p.push({ key: `pos|${y}`, kind: 'pos', year: Number(y), dataset: POS_VERSION[y][1], uuid: POS_VERSION[y][1], filter: '&filter[STATE_CD]=NE', vintage: `pos-${POS_VERSION[y][0]}`, label: `Provider of Services ${POS_VERSION[y][0]}` });
  for (const y of Object.keys(IQIES_VERSION)) p.push({ key: `iq|${y}`, kind: 'iq', year: Number(y), dataset: IQIES_VERSION[y][1], uuid: IQIES_VERSION[y][1], filter: '&filter[state_cd]=NE', vintage: `iqies-${IQIES_VERSION[y][0]}`, label: `Provider of Services iQIES ${IQIES_VERSION[y][0]}` });
  for (const [k, s] of Object.entries(SNAP)) p.push({ key: `snap|${k}`, kind: 'snap', snap: k, dataset: s.name, filter: `&filter[${s.filter}]=NE${s.extra || ''}`, vintage: `snap-${k}`, label: s.name });
  p.push({ key: 'mme', kind: 'mme', dataset: UUID.mme, uuid: UUID.mme, filter: '&filter[BENE_STATE_ABRVTN]=NE&filter[MONTH]=Year', vintage: 'cms-mme', label: 'Medicare Monthly Enrollment' });   // the same request and cache record as cms.mjs
  for (let v = 2011; v <= ACS_VINTAGE_MAX; v++) for (const level of ['state', 'county']) p.push({ key: `acs|pop|${level}|${v}`, kind: 'acs', vintage: v, level, get: 'NAME,B01003_001E', dataset: 'B01003' });
  for (let v = MEDICARE_YEARS[0]; v <= MEDICARE_YEARS[1]; v++) for (const level of ['state', 'county']) for (const part of ['E', 'M']) p.push({ key: `acs|u65|${part}|${level}|${v}`, kind: 'acs', vintage: v, level, get: ['NAME', ...U65_CELLS.map((c) => c + part)].join(','), dataset: 'B01001' });
  return p;
}
export async function fetchCms2Item(item, rec) {
  if (item.kind === 'catalog') {
    const r = await cachedGet({ source: CMS_SOURCE, vintage: 'catalog', url: CATALOG_URL, gapMs: CMS_GAP_MS });
    if (r.status !== 'ok' || !Array.isArray(r.body?.data)) return { status: r.status === 'ok' ? 'nf' : r.status, rows: [], requests: 1, fetched_at: r.fetched_at };
    rec?.noteOrigin(CMS_SYSTEM, 'data-api dataset-type catalog', 'catalog', r.fetched_at, r.from);
    CATALOG = new Map(r.body.data.map((d) => [d.name, d.latest_version_uuid]));
    return { status: 'ok', rows: r.body.data.map((d) => ({ name: d.name, uuid: d.latest_version_uuid, last_updated: d.last_updated })), requests: 1, fetched_at: r.fetched_at };
  }
  if (item.kind === 'acs') return censusGet({ vintage: item.vintage, get: item.get, level: item.level, rec });
  let uuid = item.uuid;
  if (item.kind === 'snap') {
    uuid = CATALOG?.get(item.dataset);
    if (!uuid) return { status: CATALOG ? 'nf' : 'missing', rows: [], requests: 0, fetched_at: null };   // catalog not read (offline cache miss) or the dataset is no longer listed
    item.uuid = uuid;
  }
  return pagesOf({ uuid, filter: item.filter, vintage: item.kind === 'snap' ? `snap-${item.snap}-${uuid.slice(0, 8)}` : item.vintage, label: item.label, rec });
}

// ---------------------------------------------------------------- index
const dig = (s) => /^\d+$/.test(String(s ?? '').trim());
const num = (v) => (dig(v) ? Number(String(v).trim()) : 0);

/** Map(`${level}|${gid}|${vintage}`) -> population estimate from the B01003 rows of the plan */
function popMap(raw) {
  const m = new Map();
  for (const [key, rows] of raw) {
    const mt = /^acs\|pop\|(state|county)\|(\d+)$/.exec(key); if (!mt) continue;
    for (const r of rows) { const e = Number(r.B01003_001E); if (!Number.isFinite(e)) continue; const gid = mt[1] === 'state' ? '31' : `31${r.county}`; m.set(`${mt[1]}|${gid}|${mt[2]}`, e); }
  }
  return m;
}
/** under-65 population (B01001 cells 3-19 and 27-43) per level / gid / vintage: { est, moe } (bcommon._agg: sum of the cells, root of the sum of squared margins) */
function u65Map(raw) {
  const out = new Map();
  for (const level of ['state', 'county']) for (let v = MEDICARE_YEARS[0]; v <= MEDICARE_YEARS[1]; v++) {
    const E = raw.get(`acs|u65|E|${level}|${v}`); const M = raw.get(`acs|u65|M|${level}|${v}`); if (!E) continue;
    const mm = new Map((M ?? []).map((r) => [level === 'state' ? '31' : `31${r.county}`, r]));
    for (const r of E) {
      const gid = level === 'state' ? '31' : `31${r.county}`; let est = 0; let ok = true;
      for (const c of U65_CELLS) { const x = Number(r[c + 'E']); if (!Number.isFinite(x) || x < 0) { ok = false; break; } est += x; }
      if (!ok) continue;
      let m2 = 0; let have = false; const mr = mm.get(gid);
      if (mr) for (const c of U65_CELLS) { const x = Number(mr[c + 'M']); if (Number.isFinite(x) && x >= 0) { m2 += x * x; have = true; } }
      out.set(`${level}|${gid}|${v}`, { est: Math.trunc(est), moe: have ? Math.round(Math.sqrt(m2) * 10) / 10 : null });
    }
  }
  return out;
}

/** accumulator of one facility series in one year: state total, county totals, weight of providers whose county the generator took from its own fallback */
const acc = () => ({ state: 0, county: new Map(), unlocated: 0, countyUv: false });
const addTo = (a, cty, w, counties) => { a.state += w; if (cty && counties.has(cty)) a.county.set(cty, (a.county.get(cty) ?? 0) + w); };

/**
 * raw: Map(plan key -> rows). counties: Set of the 93 county ids. -> Map(series -> Map(`${level}|${gid}|${year}` -> entry)) (+ .skipped)
 * entry = { level, value, n, unlocated, uv, transform, request }; value null with uv = the cell rests on the project's address geocoding.
 */
export function buildCms2Index(raw, counties = new Set(geoRefs().counties.keys())) {
  const idx = new Map(); const skipped = {};
  const put = (series, level, gid, year, e) => { const m = idx.get(series) ?? idx.set(series, new Map()).get(series); m.set(`${level}|${gid}|${year}`, { level, ...e }); };
  const pop = popMap(raw);
  const popOf = (level, gid, year) => pop.get(`${level}|${gid}|${Math.min(year, ACS_VINTAGE_MAX)}`) ?? null;
  const reqOf = (what, year) => `data.cms.gov/data-api/v1 ${what} (${year})`;

  // emit the count series of one year from accumulators; keys absent from `avail` (not published that year) get no cell
  function emit(year, accs, avail, how) {
    for (const k of FAC_KEYS) {
      const a = accs.get(k); if (!a || !avail[k]) continue;
      const rid = RATE_PER[k] ? rateId(k) : null; const f = RATE_PER[k];
      const cells = [['state', '31', a.state, a.unlocated, false]];
      for (const c of counties) cells.push(['county', c, a.county.get(c) ?? 0, a.unlocated, a.countyUv]);
      for (const [level, gid, n, u, uv] of cells) {
        const request = `${reqOf(how, year)} ${k} ${level} ${gid}`;
        put(countId(k), level, gid, year, uv ? { value: null, uv: 'modeled_derived', request } : { value: n, n, unlocated: u, request });
        if (rid) {
          const pe = popOf(level, gid, year);
          if (pe && pe > 0) put(rid, level, gid, year, uv ? { value: null, uv: 'modeled_derived', request } : { value: (n / pe) * f, n, pe, f, unlocated: u, transform: f === 1000 ? 'count_per_1000_acs_population' : 'count_per_100000_acs_population', request: `${request} / ACS B01003 ${Math.min(year, ACS_VINTAGE_MAX)} ${pe}` });
        }
      }
    }
  }

  // ---- 2011-2025: year-end Provider of Services versions (build_hist.py pos_hist)
  for (const ys of Object.keys(POS_VERSION)) {
    const rows = raw.get(`pos|${ys}`); if (!rows) continue; const year = Number(ys);
    const present = new Set(rows.map((r) => r.PRVDR_CTGRY_CD));
    const act = new Map();
    for (const r of rows) if (r.PGM_TRMNTN_CD === '00' && r.STATE_CD === 'NE') act.set(`${r.PRVDR_CTGRY_CD}|${r.PRVDR_NUM}`, r);
    const accs = new Map(FAC_KEYS.map((k) => [k, acc()]));
    const ctyOf = (r) => { const f = r.FIPS_CNTY_CD; return f ? '31' + String(f).padStart(3, '0') : null; };
    for (const r of act.values()) {
      for (const [k, fn] of Object.entries(POS_RULE)) if (fn(r)) addTo(accs.get(k), ctyOf(r), 1, counties);
      if (r.PRVDR_CTGRY_CD === '01') addTo(accs.get('hospital_beds'), ctyOf(r), dig(r.BED_CNT) ? Number(String(r.BED_CNT).trim()) : 0, counties);
      if (year <= 2022) { if (r.PRVDR_CTGRY_CD === '05') addTo(accs.get('home_health_agencies'), ctyOf(r), 1, counties); if (r.PRVDR_CTGRY_CD === '16') addTo(accs.get('hospices'), ctyOf(r), 1, counties); }
    }
    const iq = raw.get(`iq|${ys}`); const iqTypes = new Set((iq ?? []).map((r) => r.prvdr_type_id));
    if (year >= 2023 && iq) {
      const seen = new Set();
      for (const r of iq) {
        if (!['00', ''].includes((r.pgm_trmntn_cd ?? '').trim()) || r.state_cd !== 'NE' || seen.has(r.prvdr_num)) continue;
        seen.add(r.prvdr_num);
        const fc = (r.fips_cnty_cd ?? '').trim(); const key = r.prvdr_type_id === '3' ? 'home_health_agencies' : r.prvdr_type_id === '12' ? 'hospices' : null; if (!key) continue;
        const a = accs.get(key);
        if (dig(fc)) addTo(a, '31' + fc.padStart(3, '0'), 1, counties); else { a.state += 1; a.unlocated += 1; }   // 'Not Available': the generator resolves the county from its own fallback order (county_fallback.py)
      }
    }
    const avail = { hospitals: present.has('01'), hospitals_acute: present.has('01'), hospitals_cah: present.has('01'), hospitals_reh: present.has('01') && year >= 2023, hospital_beds: present.has('01'), rural_health_clinics: present.has('12'), nursing_homes: present.has('02'), dialysis_facilities: present.has('09'),
      home_health_agencies: year <= 2022 ? present.has('05') : iqTypes.has('3'), hospices: year <= 2022 ? present.has('16') : iqTypes.has('12') };
    emit(year, accs, avail, `Provider of Services ${POS_VERSION[ys][0]}`);
  }

  // ---- 2026 snapshot (build_fac.py build)
  const accs = new Map(FAC_KEYS.map((k) => [k, acc()])); const availNow = Object.fromEntries(FAC_KEYS.map((k) => [k, false]));
  const have = (k) => raw.has(`snap|${k}`);
  if (have('pos')) {
    for (const r of raw.get('snap|pos')) {
      if (r.PGM_TRMNTN_CD !== '00') continue;
      const cty = r.FIPS_CNTY_CD ? '31' + r.FIPS_CNTY_CD : null; const sb = r.PRVDR_CTGRY_SBTYP_CD; const beds = dig(r.BED_CNT) ? Number(String(r.BED_CNT).trim()) : 0;
      const put1 = (k, w) => { const a = accs.get(k); if (cty && counties.has(cty)) addTo(a, cty, w, counties); else { a.state += w; a.unlocated += w; } };
      put1('hospitals', 1); if (sb === '01') put1('hospitals_acute', 1); if (sb === '11') put1('hospitals_cah', 1); if (sb === '28') put1('hospitals_reh', 1); put1('hospital_beds', beds);
    }
    for (const k of ['hospitals', 'hospitals_acute', 'hospitals_cah', 'hospitals_reh', 'hospital_beds']) availNow[k] = true;
  }
  const geocoded = (k) => { const a = accs.get(k); a.countyUv = true; availNow[k] = true; return a; };
  const enr = (snapKey, k) => { if (!have(snapKey)) return; const seen = new Set(); const a = geocoded(k); for (const r of raw.get(`snap|${snapKey}`)) { const id = r.CCN || r.NPI; if (!id || seen.has(id)) continue; seen.add(id); a.state += 1; } };
  enr('rhc', 'rural_health_clinics'); enr('snf', 'nursing_homes'); enr('hha', 'home_health_agencies'); enr('hospice', 'hospices');
  if (have('ltc')) { const a = geocoded('nursing_home_residents'); for (const r of raw.get('snap|ltc')) a.state += dig(r['Total Residents']) ? Number(String(r['Total Residents']).trim()) : 0; }
  if (have('otp')) { const a = geocoded('opioid_treatment_programs'); a.state += raw.get('snap|otp').length; }
  if (have('dialysis')) { const a = geocoded('dialysis_facilities'); const seen = new Set(); for (const r of raw.get('snap|dialysis')) { if (!r.CCN || seen.has(r.CCN)) continue; seen.add(r.CCN); a.state += 1; } }
  if (have('amb')) { const a = geocoded('medicare_ambulance_suppliers'); const seen = new Set(); for (const r of raw.get('snap|amb')) { if (r.PROVIDER_TYPE_DESC !== AMB_DESC || seen.has(r.NPI)) continue; seen.add(r.NPI); a.state += 1; } }
  emit(SNAP_YEAR, accs, availNow, 'snapshot 2026 (latest catalog versions)');

  // ---- Medicare disabled beneficiaries per 1,000 residents under 65 (build_benefits.py)
  const u65 = u65Map(raw);
  for (const r of raw.get('mme') ?? []) {
    const year = Number(r.YEAR); if (year < MEDICARE_YEARS[0] || year > MEDICARE_YEARS[1]) continue;
    const level = { State: 'state', County: 'county' }[r.BENE_GEO_LVL]; const gid = String(r.BENE_FIPS_CD ?? '').trim();
    if (!level || (level === 'state' ? gid !== '31' : !counties.has(gid))) continue;
    const [dis, mk] = parseNum(r.DSBLD_TOT_BENES); const den = u65.get(`${level}|${gid}|${year}`);
    const request = `data.cms.gov Medicare Monthly Enrollment BENE_FIPS_CD=${gid} YEAR=${year} MONTH=Year DSBLD_TOT_BENES${mk ? ` (marker ${mk})` : ''} / ACS B01001 under-65 ${year}`;
    if (dis === null) { put(MEDICARE_RATE_ID, level, gid, year, { value: null, masked: true, request }); continue; }
    if (!den || !(den.est > 0)) continue;   // the generator writes no row without a denominator
    put(MEDICARE_RATE_ID, level, gid, year, { value: (dis / den.est) * 1000, moe: den.moe === null ? null : (1000 * dis * den.moe) / (den.est ** 2), transform: 'count_per_1000_acs_under65_population', request: `${request} (denominator ${den.est})` });
  }
  idx.skipped = skipped;
  return idx;
}

// ---------------------------------------------------------------- lookup
function needKeys(id, level, year) {
  if (id === MEDICARE_RATE_ID) return ['mme', `acs|u65|E|${level}|${year}`, `acs|u65|M|${level}|${year}`];
  const { key, rate } = ID_TO_KEY.get(id); const out = [];
  if (year === SNAP_YEAR) out.push(key.startsWith('hospital') ? 'snap|pos' : key === 'rural_health_clinics' ? 'snap|rhc' : key === 'nursing_homes' ? 'snap|snf' : key === 'nursing_home_residents' ? 'snap|ltc' : key === 'home_health_agencies' ? 'snap|hha' : key === 'hospices' ? 'snap|hospice' : key === 'dialysis_facilities' ? 'snap|dialysis' : key === 'opioid_treatment_programs' ? 'snap|otp' : 'snap|amb');
  else { out.push(`pos|${year}`); if (year >= 2023 && (key === 'home_health_agencies' || key === 'hospices')) out.push(`iq|${year}`); }
  if (rate) out.push(`acs|pop|${level}|${Math.min(year, ACS_VINTAGE_MAX)}`);
  return out;
}

export function cms2Lookup(idx, status) {
  return (id, level, year, row) => {
    const y = Number(year);
    if (id === MEDICARE_RATE_ID) {
      if (y < MEDICARE_YEARS[0]) return { unverifiable: 'no_api' };   // 2009-2011: CMS Medicare Aged and Disabled PDFs (build_medicare_pdf)
      if (y > MEDICARE_YEARS[1]) return null;
    } else if (level !== 'state' && level !== 'county') return { unverifiable: 'modeled_derived' };   // place, ZIP, tract: assigned by the project's address geocoding (no geography in the origin)
    if (id !== MEDICARE_RATE_ID && y !== SNAP_YEAR && !POS_VERSION[y]) return null;   // a year this backend has no version for
    const bad = needKeys(id, level, y).map((k) => status.get(k) ?? 'not_run').filter((s) => s !== 'ok');
    if (bad.includes('missing')) return { cacheMiss: true };
    if (bad.includes('blocked')) return { unverifiable: 'source_blocked' };
    if (bad.length) return { unverifiable: bad.includes('nf') ? 'origin_not_published' : 'not_run_in_scope' };
    const e = idx.get(id)?.get(`${level}|${row.gid}|${year}`);
    if (!e) return { found: false, value: null, request: `${id} ${level} ${row.gid} ${year}: no cell in the CMS data`, diag: 'value_without_origin_row' };
    e.seen = true;
    if (e.uv) return { unverifiable: e.uv };
    if (e.masked) return { found: false, value: null, request: e.request, note: 'CMS masks the disabled-beneficiary count' };
    // a county cell that providers placed by the generator's fallback order could have moved: served between the FIPS-only value and that value plus those providers = not decidable
    if (e.unlocated > 0 && typeof row.value === 'number') {
      const hi = e.pe ? ((e.n + e.unlocated) / e.pe) * e.f : e.n + e.unlocated;
      if (row.value > e.value + 1e-9 && row.value <= hi + 1e-9) return { unverifiable: 'modeled_derived' };
    }
    return { found: true, value: e.value, moe: e.moe ?? null, transform: e.transform || null, directlyPublished: !e.transform, request: e.request };
  };
}

export const FAMILIES = [{ name: 'cms-facilities', claims: isCms2Id, plan: cms2Plan, fetchItem: fetchCms2Item, build: (raw) => buildCms2Index(raw), lookup: cms2Lookup }, ...MCD.FAMILIES];
export const CMS2_ID_FAMILY = (id) => FAMILIES.find((f) => f.claims(id))?.name ?? null;

// ---------------------------------------------------------------- module interface (wave3b.mjs)
export const ids = cms2SeriesIds;
/** ctx: { servedByLevel, ids, manifest, levels, years, rec, log, detail } */
export const run = (ctx) => runFamilies({ families: FAMILIES, tag: 'cms2', ...ctx });

// ---------------------------------------------------------------- recipes (lib/wave3b-recipe.mjs)
const POS_API = 'https://data.cms.gov/data-api/v1/dataset/{uuid}/data?size=5000&offset={page}&filter[STATE_CD]=NE';
const ACS_API = 'https://api.census.gov/data/{vintage}/acs/acs5?get=NAME,{variables}&for={state:31|county:*}&in=state:31';
const roundingOf = (e) => ({ decimals: Number.isInteger(e?.decimals) ? e.decimals : 0, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' });
export function recipeFor(id, entry) {
  if (MCD.isScorecardId(id) && (!entry?.origin?.system || entry.origin.system === CMS2_SYSTEM)) return MCD.recipeFor(id, entry);
  if (!isCms2Id(id) || (entry?.origin?.system && entry.origin.system !== CMS2_SYSTEM)) return null;
  if (id === MEDICARE_RATE_ID) {
    return { kind: 'cms2-medicare-per1000', recipe: {
      source: { system: CMS_SYSTEM, api: 'data.cms.gov/data-api/v1/dataset/<uuid>/data + api.census.gov/data/<vintage>/acs/acs5', dataset: 'Medicare Monthly Enrollment (d7fabe1e), annual rows (MONTH = Year), DSBLD_TOT_BENES; ACS 5-year B01001 under-65 cells' },
      request: { template: `https://data.cms.gov/data-api/v1/dataset/d7fabe1e-d19b-4333-9eff-e80e0643f2fd/data?size=5000&offset={page}&filter[BENE_STATE_ABRVTN]=NE&filter[MONTH]=Year ; ${ACS_API}`, credential_param: 'key', note: 'CMS is keyless (one request per 15 s); the Census key is read in-process by name' },
      vintage: { rule: 'served year = the YEAR of the Medicare record = the ACS 5-year vintage (2013-2024); 2009-2011 come from CMS PDFs (no API)' },
      geography: { levels: ['state', 'county'] },
      selection: { dataset: 'Medicare Monthly Enrollment (state, county; MONTH = Year)', field: 'DSBLD_TOT_BENES', denominator: 'ACS B01001 cells 003-019 and 027-043 (male and female under 18 and 18-64), sum of estimates and root of the sum of squared margins' },
      transform: { id: 'per_1000', formula: '1000 x DSBLD_TOT_BENES / ACS under-65 population, written to 4 decimals; margin = 1000 x count x denominator margin / denominator squared; a masked count is served null' },
      rounding: roundingOf(entry), precision: { basis: 'derived', fields: ['moe'], note: 'the margin comes from the ACS denominator only (build_benefits.py rate_row_fields)' },
      generator: ['scripts/data-pull/disability/benefits/build_benefits.py', 'scripts/data-pull/disability/benefits/bcommon.py'],
    } };
  }
  const { key, rate } = ID_TO_KEY.get(id);
  return { kind: rate ? 'cms2-facility-rate' : 'cms2-facility-count', recipe: {
    source: { system: CMS_SYSTEM, api: 'data.cms.gov/data-api/v1/dataset/<uuid>/data' + (rate ? ' + api.census.gov/data/<vintage>/acs/acs5' : ''), dataset: 'Provider of Services file (year-end versions 2011-2025 and the latest 2026 version), iQIES POS (home health, hospice 2023-2025), Medicare enrollment files, Dialysis Facilities, Opioid Treatment Programs, Long-Term Care Facility Characteristics, Medicare FFS Public Provider Enrollment' },
    request: { template: POS_API + (rate ? ` ; ${ACS_API}` : ''), ...(rate ? { credential_param: 'key' } : {}), note: 'keyless, one request per 15 s; snapshot datasets are resolved by name through the data-api dataset-type catalog; Nebraska rows by the dataset\'s state field' },
    vintage: { rule: 'served year 2011-2025 = the year-end Provider of Services version; 2026 = the latest version of each dataset (snapshot 2026-12)' },
    geography: { levels: ['state', 'county'], note: 'place, ZIP and tract values (2026) and the county of enrollment-file, dialysis, ambulance and nursing-home-resident series rest on the project\'s address geocoding: not re-derivable from the origin' },
    selection: { series: key, active: 'PGM_TRMNTN_CD = 00 (POS) or unique CCN / NPI (enrollment files)', county: 'FIPS_CNTY_CD of the POS record (3-digit, prefixed 31)', ...(rate ? { denominator: `ACS B01003 5-year population of vintage min(year, 2024) x ${RATE_PER[key]}` } : {}) },
    transform: rate ? { id: 'per_1000', formula: `count / ACS 5-year total population x ${RATE_PER[key]}` } : { id: 'published_value', formula: 'count of active records (distinct provider numbers; beds and residents are sums of the BED_CNT / Total Residents fields)' },
    rounding: roundingOf(entry), precision: { basis: 'administrative_count_no_margin', fields: [], note: 'complete administrative counts' },
    generator: ['scripts/data-pull/providers_ems/build_fac.py', 'scripts/data-pull/providers_ems/build_hist.py', 'scripts/data-pull/providers_ems/pull_cms.py', 'scripts/data-pull/providers_ems/pull_pos_hist.py'],
  } };
}
