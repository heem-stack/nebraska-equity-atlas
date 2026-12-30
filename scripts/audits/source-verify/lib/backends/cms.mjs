// source-verify / lib / backends / cms.mjs   (Wave 2A)
// CMS open data, data.cms.gov data-api v1 (keyless): Medicare Monthly Enrollment (annual rows, state + county), Medicare Geographic Variation (state + county,
// fee-for-service beneficiaries), Health Insurance Exchanges effectuated enrollment (state) and Medicaid Opioid Prescribing Rates (state, county, ZIP).
// Generator: scripts/data-pull/medicaid/pull_medicare.py (its filters, geography rules, markers and arithmetic are reproduced; the dataset ids are its own).
// A count of fewer than 11 beneficiaries is masked by CMS ('*'): served null (cms_masked_lt11), origin has the marker, so NULL_CONFIRMED. A share is
// 100 x numerator / TOT_BENES (served to 4 decimals). The CMS crawl-delay (robots.txt, as the disability generator documents) is respected: one request per 15 s.
import { cachedGet } from '../cache.mjs';
import { geoRefs, runFamilies } from './cdc-core.mjs';

export const CMS_SYSTEM = 'cms-open-data';
export const CMS_SOURCE = 'cms';
export const CMS_GAP_MS = 15000;
const B = 'https://data.cms.gov/data-api/v1/dataset/';
export const UUID = { mme: 'd7fabe1e-d19b-4333-9eff-e80e0643f2fd', gv: '6219697b-8f6c-4164-bed4-cd9317c58ebc', exch: '05979174-881c-4504-8d9b-a2edf61d5a47', opi: 'c37ebe6d-f54f-4d7d-861f-fefe345554e6' };
const SUPPRESS_MARKS = new Set(['*', 'ds', 'n/a', 'na', 'nr', 'null', 's', 'dq', '-', '--', 'suppressed', 'data not available']);
const RACEMAP = [['WHITE_TOT_BENES', 'white'], ['BLACK_TOT_BENES', 'black'], ['API_TOT_BENES', 'asian'], ['HSPNC_TOT_BENES', 'hispanic'], ['NATIND_TOT_BENES', 'aian'], ['OTHR_TOT_BENES', 'other']];
const STARTS = (col, val) => `&filter[${col}][condition][path]=${col}&filter[${col}][condition][operator]=STARTS_WITH&filter[${col}][condition][value]=${val}`;
const GV_SPEC = [['TOT_MDCR_PYMT_PC', 'nea_medicare_gv_payment_per_capita', 1], ['TOT_MDCR_STDZD_PYMT_PC', 'nea_medicare_gv_standardized_payment_per_capita', 1], ['ACUTE_HOSP_READMSN_PCT', 'nea_medicare_gv_readmission_pct', 100], ['ER_VISITS_PER_1000_BENES', 'nea_medicare_gv_er_visits_per1000', 1], ['IP_CVRD_STAYS_PER_1000_BENES', 'nea_medicare_gv_ip_stays_per1000', 1], ['BENE_AVG_AGE', 'nea_medicare_gv_average_age', 1]];
const MME_COUNTS = [['nea_medicare_beneficiaries_count', 'TOT_BENES'], ['nea_medicare_original_count', 'ORGNL_MDCR_BENES'], ['nea_medicare_advantage_count', 'MA_AND_OTH_BENES'], ['nea_medicare_disabled_count', 'DSBLD_TOT_BENES'], ['nea_medicare_dual_count', 'DUAL_TOT_BENES'], ['nea_medicare_full_dual_count', 'FULL_DUAL_TOT_BENES']];
const MME_SHARES = [['nea_medicare_advantage_share_pct', 'MA_AND_OTH_BENES'], ['nea_medicare_disabled_share_pct', 'DSBLD_TOT_BENES'], ['nea_medicare_dual_share_pct', 'DUAL_TOT_BENES']];
export const CMS_IDS = new Set([
  ...MME_COUNTS.map((x) => x[0]), ...MME_SHARES.map((x) => x[0]), 'nea_medicare_beneficiaries_race_count', 'nea_medicare_beneficiaries_race_share_pct',
  ...GV_SPEC.map((x) => x[1]),
  'nea_hi_marketplace_effectuated_enrollment', 'nea_hi_marketplace_aptc_share_pct', 'nea_hi_marketplace_avg_premium_after_aptc',
  'nea_mcd_opioid_claims_rate_pct', 'nea_mcd_opioid_long_acting_rate_pct', 'nea_mcd_total_rx_claims',
  'dd.medicare.disabled_beneficiaries', 'dd.medicare.disabled_beneficiary_share', 'dd.medicare.under65_race_share', 'dd.medicare.under65_dual_share',   // disability/benefits/build_benefits.py: the same CMS files (annual rows from 2013; 2008-2011 come from CMS PDFs: no API)
]);
export const isCmsId = (id) => CMS_IDS.has(id);

/** CMS text -> [number|null, marker|null] (medicaid/common.py parse_num) */
export function parseNum(v) {
  if (v === undefined || v === null) return [null, null];
  const s = String(v).trim(); if (s === '') return [null, null];
  if (SUPPRESS_MARKS.has(s.toLowerCase())) return [null, s];
  const t = s.replace(/,/g, '').replace(/\$/g, '').replace(/%/g, '').trim();
  const f = Number(t); return t === '' || Number.isNaN(f) ? [null, s] : [f, null];
}

export function cmsUrl(uuid, offset, filter) { return `${B}${uuid}/data?size=5000&offset=${offset}${filter}`; }
async function cmsAll({ uuid, filter, vintage, label, rec }) {
  const rows = []; let fetched_at = null; let requests = 0;
  for (let off = 0; ; off += 5000) {
    const r = await cachedGet({ source: CMS_SOURCE, vintage, url: cmsUrl(uuid, off, filter), gapMs: CMS_GAP_MS });
    requests++;
    if (r.status !== 'ok' || !Array.isArray(r.body)) return { status: r.status === 'ok' ? 'nf' : r.status, rows: [], requests, fetched_at: r.fetched_at };
    rec?.noteOrigin(CMS_SYSTEM, label, vintage, r.fetched_at, r.from);
    if (r.fetched_at && (!fetched_at || r.fetched_at > fetched_at)) fetched_at = r.fetched_at;
    rows.push(...r.body);
    if (r.body.length < 5000) break;
  }
  return { status: 'ok', rows, requests, fetched_at };
}

export function cmsPlan(levels) {
  const L = (x) => levels.includes(x);
  const p = [];
  if (L('state') || L('county')) p.push({ key: 'mme', dataset: UUID.mme, uuid: UUID.mme, filter: '&filter[BENE_STATE_ABRVTN]=NE&filter[MONTH]=Year', label: 'Medicare Monthly Enrollment' }, { key: 'gv', dataset: UUID.gv, uuid: UUID.gv, filter: STARTS('BENE_GEO_CD', '31'), label: 'Medicare Geographic Variation' });
  if (L('state')) p.push({ key: 'exch', dataset: UUID.exch, uuid: UUID.exch, filter: '&filter[State]=NE', label: 'Exchanges effectuated enrollment' });
  if (L('state')) p.push({ key: 'opi|State', dataset: UUID.opi, uuid: UUID.opi, filter: STARTS('Geo_Cd', '31') + '&filter[Plan_Type]=All&filter[Geo_Lvl]=State', label: 'Medicaid opioid prescribing State' });
  if (L('county')) p.push({ key: 'opi|County', dataset: UUID.opi, uuid: UUID.opi, filter: STARTS('Geo_Cd', '31') + '&filter[Plan_Type]=All&filter[Geo_Lvl]=County', label: 'Medicaid opioid prescribing County' });
  if (L('zcta')) for (const pre of ['68', '69']) p.push({ key: `opi|ZIP${pre}`, dataset: UUID.opi, uuid: UUID.opi, filter: STARTS('Geo_Cd', pre) + '&filter[Plan_Type]=All&filter[Geo_Lvl]=ZIP', label: `Medicaid opioid prescribing ZIP ${pre}` });
  return p.map((x) => ({ ...x, level: 'any', kind: 'cms' }));
}
export const fetchCmsItem = (item, rec) => cmsAll({ uuid: item.uuid, filter: item.filter, vintage: `cms-${item.key.replace('|', '-')}`, label: item.label, rec });

/** index: Map(series -> Map(`${level}|${gid}|${year}|${race}` -> entry)) */
export function buildCmsIndex(raw, geo = geoRefs()) {
  const idx = new Map(); const skipped = {};
  const put = (series, level, gid, year, race, e) => { const m = idx.get(series) ?? idx.set(series, new Map()).get(series); const k = `${level}|${gid}|${year}|${race}`; if (!m.has(k)) m.set(k, { level, ...e }); };
  const geoOf = (fips) => (fips === '31' ? ['state', '31'] : geo.counties.has(fips) ? ['county', fips] : null);
  const url = (u) => `data.cms.gov/data-api/v1/dataset/${u}`;
  // Medicare Monthly Enrollment
  for (const r of raw.get('mme') ?? []) {
    const fips = String(r.BENE_FIPS_CD ?? ''); if (!fips.startsWith('31') || (fips.length !== 2 && fips.length !== 5)) continue;
    const g = geoOf(fips); if (!g) { skipped.mme_county_not_in_crosswalk = (skipped.mme_county_not_in_crosswalk || 0) + 1; continue; }
    const yr = Number(r.YEAR); const [tot] = parseNum(r.TOT_BENES); const request = `${url(UUID.mme)} BENE_FIPS_CD=${fips} YEAR=${r.YEAR} MONTH=Year`;
    const add = (series, col, race = 'all') => { const [v, mk] = parseNum(r[col]); put(series, g[0], g[1], yr, race, { value: v, masked: v === null, marker: mk, request: `${request} ${col}` }); };
    const pct = (series, ncol, race = 'all') => { const [n] = parseNum(r[ncol]); if (tot && n !== null) put(series, g[0], g[1], yr, race, { value: (n / tot) * 100, transform: 'share_pct_num_over_den', request: `${request} ${ncol} / TOT_BENES` }); else put(series, g[0], g[1], yr, race, { value: null, masked: true, request: `${request} ${ncol} / TOT_BENES` }); };
    for (const [s, col] of MME_COUNTS) add(s, col);
    for (const [s, col] of MME_SHARES) pct(s, col);
    for (const [col, race] of RACEMAP) { add('nea_medicare_beneficiaries_race_count', col, race); pct('nea_medicare_beneficiaries_race_share_pct', col, race); }
    // dd.medicare.*: same columns, share rounded to 4 decimals by the generator (b.r4); a masked count is served null
    { const [dis] = parseNum(r.DSBLD_TOT_BENES); const req = `${request} DSBLD_TOT_BENES`;
      put('dd.medicare.disabled_beneficiaries', g[0], g[1], yr, 'all', { value: dis, masked: dis === null, request: req });
      if (dis !== null && tot) put('dd.medicare.disabled_beneficiary_share', g[0], g[1], yr, 'all', { value: (dis / tot) * 100, transform: 'share_pct_num_over_den', request: `${req} / TOT_BENES` }); else put('dd.medicare.disabled_beneficiary_share', g[0], g[1], yr, 'all', { value: null, masked: true, request: `${req} / TOT_BENES` }); }
  }
  // Geographic Variation: all-age rows, state and county
  for (const r of raw.get('gv') ?? []) {
    if (r.BENE_AGE_LVL === '<65' && r.BENE_GEO_DESC === 'NE') {   // dd.medicare.under65_*: state rows of the under-65 stratum, shares published as fractions
      const yr = Number(r.YEAR); const req = `${url(UUID.gv)} BENE_GEO_DESC=NE BENE_AGE_LVL=<65 YEAR=${r.YEAR}`;
      for (const [col, race] of [['BENE_RACE_WHT_PCT', 'white'], ['BENE_RACE_BLACK_PCT', 'black'], ['BENE_RACE_HSPNC_PCT', 'hispanic'], ['BENE_RACE_OTHR_PCT', 'other']]) put('dd.medicare.under65_race_share', 'state', '31', yr, race, { value: Number(r[col]) * 100, transform: 'fraction_x100', request: `${req} ${col}` });
      put('dd.medicare.under65_dual_share', 'state', '31', yr, 'all', { value: Number(r.BENE_DUAL_PCT) * 100, transform: 'fraction_x100', request: `${req} BENE_DUAL_PCT` });
      continue;
    }
    if (r.BENE_AGE_LVL !== 'All' || !['State', 'County'].includes(r.BENE_GEO_LVL)) continue;
    const g = geoOf(String(r.BENE_GEO_CD)); if (!g) continue;
    if (r.BENE_AGE_LVL === 'All') for (const [col, series, scale] of GV_SPEC) { const [v] = parseNum(r[col]); put(series, g[0], g[1], Number(r.YEAR), 'all', { value: v === null ? null : v * scale, masked: v === null, transform: scale === 1 ? null : 'fraction_x100', request: `${url(UUID.gv)} BENE_GEO_CD=${r.BENE_GEO_CD} YEAR=${r.YEAR} ${col}` }); }
  }
  // Marketplace (state)
  for (const r of raw.get('exch') ?? []) {
    const [e] = parseNum(r.Effectuated_Enr); const [a] = parseNum(r.APTC_Enr); const [p] = parseNum(r.Avg_Prm_Aft_APTC); const yr = Number(r.Year); const req = `${url(UUID.exch)} State=NE Year=${r.Year}`;
    if (e !== null) { put('nea_hi_marketplace_effectuated_enrollment', 'state', '31', yr, 'all', { value: e, request: req }); if (a !== null) put('nea_hi_marketplace_aptc_share_pct', 'state', '31', yr, 'all', { value: (a / e) * 100, transform: 'share_pct_num_over_den', request: `${req} APTC_Enr / Effectuated_Enr` }); }
    if (p !== null) put('nea_hi_marketplace_avg_premium_after_aptc', 'state', '31', yr, 'all', { value: p, request: req });
  }
  // Medicaid opioid prescribing (state, county, ZIP of the site list)
  const LV = { State: 'state', County: 'county', ZIP: 'zcta' };
  for (const key of ['opi|State', 'opi|County', 'opi|ZIP68', 'opi|ZIP69']) for (const r of raw.get(key) ?? []) {
    const level = LV[r.Geo_Lvl]; if (!level) continue; const gid = String(r.Geo_Cd);
    if (level === 'zcta' && !geo.zctas.has(gid)) continue;
    const yr = Number(r.Year); const req = `${url(UUID.opi)} Geo_Lvl=${r.Geo_Lvl} Geo_Cd=${gid} Year=${r.Year} Plan_Type=All`;
    for (const [series, col] of [['nea_mcd_total_rx_claims', 'Tot_Clms'], ['nea_mcd_opioid_claims_rate_pct', 'Opioid_Prscrbng_Rate'], ['nea_mcd_opioid_long_acting_rate_pct', 'LA_Opioid_Prscrbng_Rate']]) { const [v, mk] = parseNum(r[col]); put(series, level, gid, yr, 'all', { value: v, masked: v === null, marker: mk, request: `${req} ${col}` }); }
  }
  idx.skipped = skipped;
  return idx;
}

const NEED = (id, level) => (/^dd\.medicare\.under65/.test(id) || /^nea_medicare_gv_/.test(id) ? ['gv'] : /^dd\.medicare\./.test(id) || /^nea_medicare_/.test(id) ? ['mme'] : /^nea_hi_marketplace/.test(id) ? ['exch'] : level === 'state' ? ['opi|State'] : level === 'county' ? ['opi|County'] : ['opi|ZIP68', 'opi|ZIP69']);
export function cmsLookup(idx, status) {
  return (id, level, year, row) => {
    if (/^dd\.medicare\./.test(id) && Number(year) < 2013) return { unverifiable: 'no_api' };   // 2008-2011: CMS Medicare Aged and Disabled PDFs (generator: build_medicare_pdf)
    const need = NEED(id, level);
    const bad = need.map((k) => status.get(k) ?? 'not_run').filter((s) => s !== 'ok');
    if (bad.includes('missing')) return { cacheMiss: true };
    if (bad.includes('blocked')) return { unverifiable: 'source_blocked' };
    if (bad.length) return { unverifiable: bad.includes('nf') ? 'origin_not_published' : 'not_run_in_scope' };
    const e = idx.get(id)?.get(`${level}|${row.gid}|${year}|${row.race}`);
    if (!e) return { found: false, value: null, request: `${id} ${level} ${row.gid} ${year} ${row.race}: no record in the CMS dataset`, diag: 'value_without_origin_row' };
    e.seen = true;
    return { found: e.value !== null, value: e.value, moe: null, transform: e.transform || null, directlyPublished: !e.transform, request: e.request, note: e.marker ? `CMS marker ${e.marker}` : '' };
  };
}

export const FAMILIES = [{ name: 'cms-api', claims: isCmsId, plan: cmsPlan, fetchItem: fetchCmsItem, build: (raw) => buildCmsIndex(raw), lookup: cmsLookup }];
export const CMS_ID_FAMILY = (id) => (isCmsId(id) ? 'cms-api' : null);
export const cmsSeriesIds = (manifest) => Object.keys(manifest).filter((id) => manifest[id]?.origin?.system === CMS_SYSTEM && isCmsId(id));
export const runCms = (ctx) => runFamilies({ families: FAMILIES, tag: 'cms', ...ctx });
