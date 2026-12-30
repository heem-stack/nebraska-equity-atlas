// source-verify / lib / backends / business.mjs   (Wave 1C)
// Census business APIs: County Business Patterns (CBP / ZIP Code Business Patterns) and Nonemployer Statistics, state / county / ZIP.
// Series owned here (the all-NAICS cbp_* / nonemployer_* totals at state and county stay in censusds.mjs):
//   econdev_cbp_first_quarter_payroll, econdev_cbp_average_annual_pay (totals; state, county, ZCTA)        scripts/data-pull/econ_dev/cbp.py
//   econdev_cbp_{establishments,employment,annual_payroll}_by_sector, econdev_cbp_establishments_by_size   (state, county)
//   nea_prov_cbp_<naics>_{establishments,employees}   health-care NAICS, county and ZCTA                  scripts/data-pull/providers_ems/build_cbp.py
//   econdev_nonemp_{establishments,receipts}_by_sector                                                    scripts/data-pull/econ_dev/nonemp.py
// The generators read the Census BULK files for CBP (the API drops the per-field disclosure flags) and the API for Nonemployer; this stage re-derives
// every served value from the live API (the independent route the generators' own verify_census.py names), one call per (dataset, year, NAICS or size
// class, level) that returns every geography, so the check is EXHAUSTIVE. Documented API behaviour handled here, not guessed:
//   * a cell the Bureau withheld (flag D / S in the bulk file) is shipped by the API as 0 with no flag: a served hidden cell against API 0 is NULL_CONFIRMED;
//   * a county or ZIP with no establishment in a NAICS is not listed at all: the provider series serve 0 for establishments (build_cbp.py), the check
//     accepts an absent row as 0 only for those series and names the transform `absent_row_is_zero`;
//   * payroll and receipts are published in $1,000 and served in dollars (documented x1000 transform).
// Never writes public/data, never applies a fix.
import { cachedGet } from '../cache.mjs';
import { compareCell, STATUS } from '../compare.mjs';
import { EXT_ID_RX, verifyExt } from './business-ext.mjs';   // Wave 2A: Economic Census and BDS by firm age / size / sector

const API = 'https://api.census.gov/data';
const KEY = { name: 'key', env: 'CENSUS_API_KEY' };

export const CBP_SECTOR = { 'Agriculture, forestry, fishing and hunting': '11', 'Mining, quarrying, and oil and gas extraction': '21', Utilities: '22', Construction: '23', Manufacturing: '31-33', 'Wholesale trade': '42', 'Retail trade': '44-45', 'Transportation and warehousing': '48-49', Information: '51', 'Finance and insurance': '52', 'Real estate and rental and leasing': '53', 'Professional, scientific, and technical services': '54', 'Management of companies and enterprises': '55', 'Administrative and support and waste management and remediation services': '56', 'Educational services': '61', 'Health care and social assistance': '62', 'Arts, entertainment, and recreation': '71', 'Accommodation and food services': '72', 'Other services (except public administration)': '81', 'Industries not classified': '99' };
const SIZE_CODE = (y) => ({ 'Under 5 employees': y <= 2016 ? ['212', '210'] : ['210', '212'], '5 to 9 employees': ['220'], '10 to 19 employees': ['230'], '20 to 49 employees': ['241'], '50 to 99 employees': ['242'], '100 to 249 employees': ['251'], '250 to 499 employees': ['252'], '500 to 999 employees': ['254'], '1,000 or more employees': ['260'] });
// BDS totals (timeseries/bds, state and county, one call returns every year): econ_dev/bds.py TOT
const BDS_VAR = { firms: 'FIRM', establishments: 'ESTAB', employment: 'EMP', job_creation: 'JOB_CREATION', job_destruction: 'JOB_DESTRUCTION', net_job_creation: 'NET_JOB_CREATION', job_creation_rate: 'JOB_CREATION_RATE', job_destruction_rate: 'JOB_DESTRUCTION_RATE', net_job_creation_rate: 'NET_JOB_CREATION_RATE', establishment_entry: 'ESTABS_ENTRY', establishment_exit: 'ESTABS_EXIT', establishment_entry_rate: 'ESTABS_ENTRY_RATE', establishment_exit_rate: 'ESTABS_EXIT_RATE', firm_exits: 'FIRMDEATH_FIRMS', reallocation_rate: 'REALLOCATION_RATE' };
const BDS_RX = new RegExp('^econdev_bds_(' + Object.keys(BDS_VAR).join('|') + ')$');
const PROV_NAICS = ['621', '6211', '6212', '6213', '6214', '6215', '6216', '621910', '622', '623', '6231', '446110'];

const CBP_VARS = ['ESTAB', 'EMP', 'PAYANN', 'PAYQTR1'];
const cbpNaicsVar = (y) => (y <= 2011 ? 'NAICS2007' : y <= 2016 ? 'NAICS2012' : 'NAICS2017');
const nonempNaicsVar = (y) => (y <= 2011 ? 'NAICS2007' : y <= 2016 ? 'NAICS2012' : y <= 2021 ? 'NAICS2017' : 'NAICS2022');

/** { fetch: { fam, naics, szes, vars }, pick, how } for a served row, or null. pick(row) -> value (API units); how: transform info */
export function profileFor(id, row, year) {
  const y = Number(year);
  let m;
  if (id === 'econdev_cbp_first_quarter_payroll') return { fetch: { fam: 'cbp', naics: '00', szes: ['001'] }, field: 'PAYQTR1', mult: 1000, transform: 'unit_x1000' };
  if (id === 'econdev_cbp_average_annual_pay') return { fetch: { fam: 'cbp', naics: '00', szes: ['001'] }, derive: 'avgpay', transform: 'annual_payroll_over_employment' };
  if ((m = id.match(/^econdev_cbp_(establishments|employment|annual_payroll)_by_sector$/))) {
    const code = CBP_SECTOR[row.meas]; if (!code) return null;
    const field = { establishments: 'ESTAB', employment: 'EMP', annual_payroll: 'PAYANN' }[m[1]];
    return { fetch: { fam: 'cbp', naics: code, szes: ['001'] }, field, mult: field === 'PAYANN' ? 1000 : 1, transform: field === 'PAYANN' ? 'unit_x1000' : null };
  }
  if (id === 'econdev_cbp_establishments_by_size') { const z = SIZE_CODE(y)[row.meas]; return z ? { fetch: { fam: 'cbp', naics: '00', szes: z }, field: 'ESTAB', mult: 1, transform: null } : null; }
  if ((m = id.match(/^nea_prov_cbp_(\d+)_(establishments|employees)$/))) {
    if (!PROV_NAICS.includes(m[1])) return null;
    const est = m[2] === 'establishments';
    return { fetch: { fam: 'cbp', naics: m[1], szes: ['001'] }, field: est ? 'ESTAB' : 'EMP', mult: 1, transform: null, absentIsZero: est };
  }
  if ((m = id.match(BDS_RX))) return { fetch: { fam: 'bds', naics: '-', szes: ['x'] }, field: BDS_VAR[m[1]], mult: 1, transform: null, byYear: true };
  if ((m = id.match(/^econdev_nonemp_(establishments|receipts)_by_sector$/))) {
    const code = CBP_SECTOR[row.meas]; if (!code) return null;
    const est = m[1] === 'establishments';
    return { fetch: { fam: 'nonemp', naics: code, szes: ['001'] }, field: est ? 'NESTAB' : 'NRCPTOT', mult: est ? 1 : 1000, transform: est ? null : 'unit_x1000' };
  }
  return null;
}
export const BUSINESS_EXT_ID_RX = EXT_ID_RX;
export const BUSINESS_ID_RX = /^(econdev_bds_(firms|establishments|employment|job_creation|job_destruction|net_job_creation|job_creation_rate|job_destruction_rate|net_job_creation_rate|establishment_entry|establishment_exit|establishment_entry_rate|establishment_exit_rate|firm_exits|reallocation_rate)|econdev_cbp_(first_quarter_payroll|average_annual_pay|(establishments|employment|annual_payroll)_by_sector|establishments_by_size)|nea_prov_cbp_\d+_(establishments|employees)|econdev_nonemp_(establishments|receipts)_by_sector)$/;

/** credential-free request URL for one (fetch spec, szes code, level, year). ZIP: national ZBP up to 2018, CBP from 2019 (verify_census.py); the site's ZCTA list keeps it small */
export function requestUrl(f, szes, level, year, zctas = []) {
  const y = Number(year);
  if (f.fam === 'bds') return `${API}/timeseries/bds?get=YEAR,${Object.values(BDS_VAR).join(',')}&${level === 'state' ? 'for=state:31' : 'for=county:*&in=state:31'}`;
  const vars = f.fam === 'cbp' ? CBP_VARS : ['NESTAB', 'NRCPTOT'];
  const ds = f.fam === 'nonemp' ? 'nonemp' : level === 'zcta' && y <= 2018 ? 'zbp' : 'cbp';
  const naics = f.fam === 'nonemp' ? nonempNaicsVar(y) : cbpNaicsVar(y);
  const geo = level === 'state' ? 'for=state:31' : level === 'county' ? 'for=county:*&in=state:31' : `for=zip%20code:${zctas.join(',')}`;
  const sz = f.fam === 'nonemp' ? `RCPSZES=${szes}` : `EMPSZES=${szes}`;
  return `${API}/${y}/${ds}?get=${vars.join(',')}&${geo}&${naics}=${f.naics}${f.wild ? '*' : ''}&${sz}`;   // wild: ZBP 2010-2011 publish 6-digit NAICS only; the 3-4 digit code is the sum of its 6-digit rows
}

const numOrNull = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isNaN(n) || n <= -100000 ? null : n; };
/** API array-of-arrays -> Map(gid -> { VAR: number|null }) */
export function parseTable(body, level, wild = null) {
  const m = new Map();
  const exact = new Set();
  if (!Array.isArray(body) || body.length < 2) return m;
  const h = body[0]; const ix = Object.fromEntries(h.map((c, i) => [c, i]));
  for (const r of body.slice(1)) {
    let gid = level === 'state' ? '31' : level === 'county' ? '31' + r[ix.county] : r[ix['zip code'] ?? ix.zipcode];
    if ('YEAR' in ix && 'FIRM' in ix) gid += '|' + r[ix.YEAR];   // BDS: one row per geography and year
    const o = {}; for (const [k, i] of Object.entries(ix)) if (/^[A-Z0-9_]+$/.test(k) && !['NAICS2007', 'NAICS2012', 'NAICS2017', 'NAICS2022', 'EMPSZES', 'RCPSZES', 'YEAR'].includes(k)) o[k] = numOrNull(r[i]);
    if (wild) {   // sum of the 6-digit rows under the prefix (an exact row for the prefix itself wins)
      const code = String(r[ix.NAICS2007 ?? ix.NAICS2012 ?? ix.NAICS2017] ?? '');
      if (code === wild) { m.set(gid, o); exact.add(gid); continue; }
      if (code.length !== 6 || !code.startsWith(wild) || exact.has(gid)) continue;
      const cur = m.get(gid) ?? {}; for (const [k, v] of Object.entries(o)) cur[k] = v === null ? (cur[k] ?? null) : (cur[k] ?? 0) + v; m.set(gid, cur); continue;
    }
    m.set(gid, o);
  }
  return m;
}

export function makeGetter({ rec, zctas } = {}) {
  return async (req) => {
    const url = requestUrl(req.fetch, req.szes, req.level, req.year, zctas);
    const r = await cachedGet({ source: 'census', vintage: String(req.year), url, keyParam: KEY });
    rec?.noteOrigin('census-business-api', `${req.fetch.fam}`, req.year, r.fetched_at, r.from);
    if (r.status === 'missing') return { missing: true };
    if (r.status !== 'ok' || !r.body) return { nf: true };
    return { rows: parseTable(r.body, req.level, req.fetch.wild ? req.fetch.naics : null) };
  };
}

const HIDDEN_REASON = /withheld|publication_standards|not_available|disclosure|class_not_published|api_no_estimate/;

/** served = [{ id, level, year, rows }] ; getter(req: { fetch, szes, level, year }) ; meta: Map(id -> { decimals }) */
export async function verifyServed({ served, getter, rec, meta = new Map(), concurrency = 4 }) {
  { const ext = served.filter((g) => EXT_ID_RX.test(g.id)); if (ext.length) { await verifyExt({ served: ext, rec, meta }); served = served.filter((g) => !EXT_ID_RX.test(g.id)); } }   // Wave 2A series have their own origin tables
  served = served.filter((g) => g.level === 'state' || g.level === 'county' || g.level === 'zcta');   // the Wave 1C series are reached at these levels only (place rows stay reported as backend_pending)
  const memo = new Map();
  const keyOf = (f, sz, level, year) => `${f.fam}|${f.naics}${f.wild ? '*' : ''}|${sz}|${level}|${f.fam === 'bds' ? 'all' : year}`;   // BDS: one call per level answers every year
  const todo = new Map();
  for (const g of served) for (const r of g.rows) {
    const p = profileFor(g.id, r, g.year); if (!p) continue;
    if (g.level === 'zcta' && Number(g.year) <= 2011 && p.fetch.fam === 'cbp' && /^\d{3,5}$/.test(p.fetch.naics)) p.fetch = { ...p.fetch, wild: true };
    for (const sz of p.fetch.szes) { const k = keyOf(p.fetch, sz, g.level, g.year); if (!todo.has(k) && !(p.fetch.fam === 'bds' && g.level !== 'state' && g.level !== 'county')) todo.set(k, { fetch: p.fetch, szes: sz, level: g.level, year: Number(g.year) }); }
  }
  { const jobs = [...todo.entries()]; let i = 0;
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, async () => { for (;;) { const j = jobs[i++]; if (!j) return; memo.set(j[0], await getter(j[1])); } })); }
  const table = async (f, sz, level, year) => { const k = keyOf(f, sz, level, year); if (!memo.has(k)) memo.set(k, await getter({ fetch: f, szes: sz, level, year: Number(year) })); return memo.get(k); };
  for (const grp of served) {
    const { id, level, year } = grp; const decimals = meta.get(id)?.decimals ?? null;
    for (const r of grp.rows) {
      const p = profileFor(id, r, year);
      if (p && level === 'zcta' && Number(year) <= 2011 && p.fetch.fam === 'cbp' && /^\d{3,5}$/.test(p.fetch.naics)) p.fetch = { ...p.fetch, wild: true };
      if (!p || (p.fetch.fam === 'bds' && level !== 'state' && level !== 'county')) { rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
      // size classes: the first code that returns a row for the geography wins (the 'Under 5' class changes code between vintages)
      let t = null, row = null, missing = false, usedSz = p.fetch.szes[0];
      for (const sz of p.fetch.szes) { t = await table(p.fetch, sz, level, year); if (t.missing) { missing = true; break; } row = t.rows ? t.rows.get(p.byYear ? `${r.gid}|${year}` : r.gid) ?? null : null; usedSz = sz; if (row) break; }
      if (missing) { rec.unverifiableCell({ id, level, year, served: r, reason: 'cache_miss_offline' }); continue; }
      let api = null;
      if (row) {
        if (p.derive === 'avgpay') api = row.EMP > 0 && row.PAYANN !== null ? (row.PAYANN * 1000) / row.EMP : null;
        else if (row[p.field] !== null && row[p.field] !== undefined) api = row[p.field] * p.mult;
      }
      const hidden = r.s > 0 || r.value === null;
      let origin;
      if (hidden && (api === null || api === 0)) origin = { found: false, value: null, moe: null, directlyPublished: true };   // the API ships 0 for a withheld cell
      else if (api === null && !row && p.absentIsZero && t && t.rows) origin = { found: true, value: 0, moe: null, directlyPublished: false, transform: 'absent_row_is_zero' };
      else origin = { found: api !== null, value: api, moe: null, directlyPublished: !p.transform, transform: p.transform || null };
      const res = compareCell({ served: { value: r.value, suppressed: r.s > 0, reason: r.why, moe: null, decimals }, origin });
      const request = `api.census.gov/data/${year}/${p.fetch.fam} naics=${p.fetch.naics} size=${usedSz} level=${level} geo=${r.gid} field=${p.field || p.derive}`;
      rec.cell({ id, level, year, gid: r.gid, race: r.race, served: r, res, origin, request, diag: res.status === STATUS.MISMATCH ? { root_cause: api === null && !row ? 'value_without_origin_row' : res.sub, severity: null, note: r.meas ? `measure=${r.meas}` : '' } : null });
    }
  }
}
export { HIDDEN_REASON };
