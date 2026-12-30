// source-verify / lib / backends / business-ext.mjs   (Wave 2A, item 4: the rest of the Census business set)
// Called from business.mjs verifyServed() for the series ids matched by EXT_ID_RX. Same method as the Wave 1C business backend: the live Census API response is
// the origin, one call per (dataset, year, level) returns every geography, every served cell is compared through lib/compare.mjs.
//   Economic Census core statistics (ecnbasic, 2012 / 2017 / 2022; state, county, place)          scripts/data-pull/econ_dev/ecn.py
//   BDS by firm age, firm size and NAICS sector (timeseries/bds, state)                             scripts/data-pull/econ_dev/bds.py
// Documented API behaviour handled explicitly: payroll and sales are published in $1,000 and served in dollars (x1000); the API ships a withheld Economic
// Census cell as 0 without a flag, so a returned 0 is "withheld" (the generator serves null there): a served hidden cell against API 0 is NULL_CONFIRMED.
// SUSB and BFS are not here: SUSB is published as bulk files only (the SUSB API was retired) and the BFS API serves national series only; the manifest
// classifies both as bulk_file_not_api (origin-rules.json).
import { cachedGet } from '../cache.mjs';
import { geoRefs, verifyIndexed } from './cdc-core.mjs';

const API = 'https://api.census.gov/data';
const KEY = { name: 'key', env: 'CENSUS_API_KEY' };
const SECT = { 11: 'Agriculture, forestry, fishing and hunting', 21: 'Mining, quarrying, and oil and gas extraction', 22: 'Utilities', 23: 'Construction', '31-33': 'Manufacturing', 42: 'Wholesale trade', '44-45': 'Retail trade', '48-49': 'Transportation and warehousing', 51: 'Information', 52: 'Finance and insurance', 53: 'Real estate and rental and leasing', 54: 'Professional, scientific, and technical services', 55: 'Management of companies and enterprises', 56: 'Administrative and support and waste management and remediation services', 61: 'Educational services', 62: 'Health care and social assistance', 71: 'Arts, entertainment, and recreation', 72: 'Accommodation and food services', 81: 'Other services (except public administration)' };
const ECN = { econdev_ecn_establishments_by_sector: ['ESTAB', 1], econdev_ecn_employment_by_sector: ['EMP', 1], econdev_ecn_annual_payroll_by_sector: ['PAYANN', 1000], econdev_ecn_sales_by_sector: ['RCPTOT', 1000] };
const ECN_YEARS = { 2012: 'NAICS2012', 2017: 'NAICS2017', 2022: 'NAICS2022' };
const BDS_DIM = { firm_age: ['FAGE', 'FAGE_LABEL', 'FIRM,EMP,NET_JOB_CREATION'], firm_size: ['EMPSZFI', 'EMPSZFI_LABEL', 'FIRM,EMP,NET_JOB_CREATION'], sector: ['NAICS', 'NAICS_LABEL', 'FIRM,ESTAB,EMP,NET_JOB_CREATION'] };
const BDS_VAR = { firms: 'FIRM', establishments: 'ESTAB', employment: 'EMP', net_job_creation: 'NET_JOB_CREATION' };
export const EXT_ID_RX = /^(econdev_ecn_(establishments|employment|annual_payroll|sales)_by_sector|econdev_bds_(firms|establishments|employment|net_job_creation)_by_(firm_age|firm_size|sector))$/;
export const isExtId = (id) => EXT_ID_RX.test(id);

/** Census sentinel-aware number (economics/_lib.py num): null for blanks, non-numbers and codes at or below -222222222 */
const num = (x) => { if (x === null || x === undefined || x === '') return null; const v = Number(x); return Number.isNaN(v) || v <= -222222222 ? null : v; };

export function ecnUrl(year, level) {
  const nv = ECN_YEARS[year]; const nmv = year === 2012 ? 'GEO_TTL' : 'NAME';
  const gf = level === 'state' ? 'state:31' : level === 'county' ? 'county:*' : (year === 2022 ? 'economic%20place:*' : 'place:*');
  return `${API}/${year}/ecnbasic?get=${nmv},ESTAB,EMP,PAYANN,RCPTOT,${nv},TAXSTAT,TYPOP,INDLEVEL&for=${gf}${level === 'state' ? '' : '&in=state:31'}&INDLEVEL=2&TAXSTAT=00&TYPOP=00`;
}
export const bdsDimUrl = (dim) => `${API}/timeseries/bds?get=YEAR,${BDS_DIM[dim][2]},${BDS_DIM[dim][0]},${BDS_DIM[dim][1]}&for=state:31`;

const tableRows = (body) => { if (!Array.isArray(body) || body.length < 2) return []; const h = body[0]; return body.slice(1).map((r) => Object.fromEntries(h.map((c, i) => [c, r[i]]))); };

async function get(url, vintage, rec, label) {
  const r = await cachedGet({ source: 'census', vintage: String(vintage), url, keyParam: KEY });
  rec?.noteOrigin('census-business-api', label, vintage, r.fetched_at, r.from);
  return r;
}

/** index: Map(series -> Map(`${level}|${gid}|${year}|${measure}` -> entry)) from the raw tables. raw: { ecn: Map('year|level' -> rows), bds: Map(dim -> rows) } (rows = array of dicts) */
export function buildExtIndex(raw, geo = geoRefs()) {
  const idx = new Map(); const skipped = {};
  const put = (series, level, gid, year, meas, e) => { const m = idx.get(series) ?? idx.set(series, new Map()).get(series); const k = `${level}|${gid}|${year}|${meas}`; if (!m.has(k)) m.set(k, { level, ...e }); };
  for (const [key, rows] of raw.ecn ?? []) {
    const [ys, level] = key.split('|'); const y = Number(ys); const nv = ECN_YEARS[y]; const nmv = y === 2012 ? 'GEO_TTL' : 'NAME';
    for (const r of rows) {
      const code = r[nv]; if (!Object.hasOwn(SECT, code)) { skipped.code_not_in_site_sector_list = (skipped.code_not_in_site_sector_list || 0) + 1; continue; }
      let gid;
      if (level === 'state') gid = '31';
      else if (level === 'county') gid = '31' + r.county;
      else {
        const pl = r['economic place'] || r.place || ''; const n = String(r[nmv] ?? '');
        if (n.startsWith('Balance of') || n.split(',')[0].endsWith(' County')) continue;
        const b = geo.bridge.get('31' + pl.slice(-5)); if (!b) { skipped.place_not_in_bridge = (skipped.place_not_in_bridge || 0) + 1; continue; }
        gid = b.city_id;
      }
      for (const [series, [field, mult]] of Object.entries(ECN)) {
        let v = num(r[field]); if (v !== null && mult !== 1) v *= mult;
        put(series, level, gid, y, SECT[code], { value: v === 0 ? null : v, apiZero: v === 0, transform: mult === 1 ? null : 'unit_x1000', request: `api.census.gov/data/${y}/ecnbasic ${level} geo=${gid} ${nv}=${code} ${field}` });
      }
    }
  }
  for (const [dim, rows] of raw.bds ?? []) {
    const [vcode, lcode] = BDS_DIM[dim];
    for (const r of rows) {
      const y = Number(r.YEAR); if (y < 2010) continue;
      let meas;
      if (dim === 'sector') { if (!Object.hasOwn(SECT, r.NAICS)) continue; meas = SECT[r.NAICS]; } else { if (r[vcode] === '001') continue; meas = String(r[lcode]).trim(); }
      for (const [suf, f] of Object.entries(BDS_VAR)) { if (!(f in r) || (suf === 'establishments' && dim !== 'sector')) continue; put(`econdev_bds_${suf}_by_${dim}`, 'state', '31', y, meas, { value: num(r[f]), request: `api.census.gov/data/timeseries/bds state=31 ${vcode}=${r[vcode]} YEAR=${y} ${f}` }); }
    }
  }
  idx.skipped = skipped;
  return idx;
}

/** served groups [{ id, level, year, rows }] of ext series -> fetch what they need, build the index, compare. Never writes, never retries a 403 / 429. */
export async function verifyExt({ served, rec, meta = new Map() }) {
  const needEcn = new Set(); const needBds = new Set();
  for (const g of served) {
    const m = /^econdev_ecn_/.test(g.id) ? 'ecn' : 'bds';
    if (m === 'ecn') needEcn.add(`${g.year}|${g.level}`); else needBds.add(/_by_(firm_age|firm_size|sector)$/.exec(g.id)[1]);
  }
  const raw = { ecn: new Map(), bds: new Map() }; const status = new Map();
  for (const k of [...needEcn].sort()) { const [y, level] = k.split('|'); const r = await get(ecnUrl(Number(y), level), y, rec, 'ecnbasic'); status.set(`ecn|${k}`, r.status); if (r.status === 'ok') raw.ecn.set(k, tableRows(r.body)); }
  for (const dim of [...needBds].sort()) { const r = await get(bdsDimUrl(dim), 'timeseries', rec, 'bds'); status.set(`bds|${dim}`, r.status); if (r.status === 'ok') raw.bds.set(dim, tableRows(r.body)); }
  const idx = buildExtIndex(raw);
  const lookup = (id, level, year, row) => {
    const isEcn = /^econdev_ecn_/.test(id);
    const st = isEcn ? status.get(`ecn|${year}|${level}`) : status.get(`bds|${/_by_(firm_age|firm_size|sector)$/.exec(id)[1]}`);
    if (st === undefined) return null;
    if (st === 'missing') return { cacheMiss: true };
    if (st === 'blocked') return { unverifiable: 'source_blocked' };
    if (st !== 'ok') return { unverifiable: 'origin_not_published' };
    const e = idx.get(id)?.get(`${level}|${row.gid}|${year}|${row.meas}`);
    if (!e) return { found: false, value: null, request: `${id} ${level} ${row.gid} ${year} ${row.meas}: no row in the API response`, diag: 'value_without_origin_row' };
    return { found: e.value !== null, value: e.value, moe: null, transform: e.transform || null, directlyPublished: !e.transform, request: e.request, note: e.apiZero ? 'API 0 = withheld (inferred)' : '' };
  };
  const detail = {};
  verifyIndexed({ served, lookup, rec, meta, backend: 'business', detail });
  return { skipped: idx.skipped, detail };
}
