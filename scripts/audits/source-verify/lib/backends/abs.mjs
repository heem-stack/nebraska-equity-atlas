// source-verify / lib / backends / abs.mjs   (Wave 3A)
// Census Annual Business Survey (ABS: company summary abscs, nonemployer by demographics absnesd, characteristics of businesses abscb and of owners abscbo), the Survey of Business
// Owners 2012 (sbo/cs) and the Annual Survey of Entrepreneurs 2014-2016 (ase/csa), by race / ethnicity of the business OWNER. State, county and economic place / place.
// Re-derives EVERY served cell of the series below from the live Census API, one call per (dataset, vintage, level) that returns every geography and group (exhaustive), applying
// the rules of the pull generators exactly (scripts/data-pull/econ_dev/abs.py, abs_owner.py, abs_char.py, sbo.py; abs.py names economics/abs_business_ownership.py for the older state / county rows):
//   * a cell the Census flags (*_F) is served null, never 0 (the API ships a withheld cell as a number plus a flag): served null against a flagged cell is NULL_CONFIRMED;
//   * employer receipts 2018-2021 are a placeholder and are not published (served null, origin reported as absent);
//   * county / place cells that are 0 without a flag for a race group other than 'all' are undisclosed (abs.py, abs_owner.py): origin 0 + documented rule -> SUPPRESSED_BY_POLICY;
//   * ASE ships no flag column: a 0 payroll / receipts / employment, or any 0 in an all-zero row, is an unpublished cell (sbo.py);
//   * payroll and receipts are published in $1,000 and served in dollars (documented x1000 transform); shares = 100 x group / all-race total, compared unrounded (the generator writes python round(x, 2); a tie such as 90.625 is written 90.62, within the served rounding);
//   * margins: the generator carries 1.645 x relative standard error x value (90%); compared where the origin publishes a relative standard error, never counted as a value mismatch.
// Never writes public/data, never applies a fix.
import fs from 'node:fs';
import path from 'node:path';
import { cachedGet } from '../cache.mjs';
import { compareCell, STATUS } from '../compare.mjs';
import { ROOT } from '../paths.mjs';

const API = 'https://api.census.gov/data';
const KEY = { name: 'key', env: 'CENSUS_API_KEY' };
export const SYSTEM = 'census-business-api';

/** served race -> [RACE_GROUP, ETH_GROUP]  (abs.py MAP: owner race, Hispanic = any race) */
export const RACE_MAP = { all: ['00', '001'], white: ['30', '001'], black: ['40', '001'], aian: ['50', '001'], asian: ['60', '001'], nhpi: ['70', '001'], hispanic: ['00', '020'] };
export const SECT = { '11': 'Agriculture, forestry, fishing and hunting', '21': 'Mining, quarrying, and oil and gas extraction', '22': 'Utilities', '23': 'Construction', '31-33': 'Manufacturing', '42': 'Wholesale trade', '44-45': 'Retail trade', '48-49': 'Transportation and warehousing', '51': 'Information', '52': 'Finance and insurance', '53': 'Real estate and rental and leasing', '54': 'Professional, scientific, and technical services', '55': 'Management of companies and enterprises', '56': 'Administrative and support and waste management and remediation services', '61': 'Educational services', '62': 'Health care and social assistance', '71': 'Arts, entertainment, and recreation', '72': 'Accommodation and food services', '81': 'Other services (except public administration)' };
const TOPIC_B = { OWNRNUM: 'Number of owners', FAMOWN: 'Family-owned', SPOUSES: 'Owned by spouses', OPFRAN: 'Operated as a franchise', CUST: 'Customers by type', WORKERS: 'Types of workers', CEASEOPS: 'Operating status', CREDAPP: 'Applied for new credit', CREDSOUR: 'Sources of new credit', CREDREC: 'New credit received' };
const TOPIC_O = { REASONOWN: 'Reason for owning the business', FLDEDUC: 'Owner field of study', YRACQBUS: 'Year business was acquired', EDUC: 'Owner education', OWNRAGE: 'Owner age', PRIORBUSTAT: 'Owner prior business status', VETSPECIFIC: 'Owner veteran period of service', DISABLED: 'Owner has a disability', PRIMINC: "Business is owner's primary income", USBORN: 'Owner born in the United States', USCITIZEN: 'Owner is a U.S. citizen', DISVETRN: 'Owner is a disabled veteran' };
const LAB_SEX = { '002': 'Owner sex: Female-owned', '003': 'Owner sex: Male-owned', '004': 'Owner sex: Equally male- and female-owned' };
const LAB_VET = { '002': 'Owner veteran status: Veteran-owned', '004': 'Owner veteran status: Nonveteran-owned', '003': 'Owner veteran status: Equally veteran- and nonveteran-owned' };
const LAB_ETH = { '029': 'Owner ethnicity: Non-Hispanic', '028': 'Owner ethnicity: Equally Hispanic and non-Hispanic' };
const OWNER_RACES = { '00': 'all', '30': 'white', '40': 'black', '50': 'aian', '60': 'asian', '70': 'nhpi' };
const ZERO_RULE = 'zero_without_flag_treated_as_undisclosed';
const ASE_RULE = 'api_zero_treated_as_unpublished_inferred';

/** id -> spec. fam: core | owner | sector | char | sbo | sbosec | ase.  var = API variable; mult = unit factor; share = count variable the share is taken of */
export const SPECS = {
  abs_employer_firms: { fam: 'core', ds: 'abscs', v: 'FIRMPDEMP' },
  abs_employer_firm_employment: { fam: 'core', ds: 'abscs', v: 'EMP' },
  abs_employer_firm_payroll: { fam: 'core', ds: 'abscs', v: 'PAYANN', mult: 1000 },
  abs_employer_firm_receipts: { fam: 'core', ds: 'abscs', v: 'RCPPDEMP', mult: 1000, placeholder: true },
  abs_employer_firm_share: { fam: 'core', ds: 'abscs', v: 'FIRMPDEMP', share: true },
  abs_nonemployer_firms: { fam: 'core', ds: 'absnesd', v: 'FIRMNOPD' },
  abs_nonemployer_receipts: { fam: 'core', ds: 'absnesd', v: 'RCPNOPD', mult: 1000 },
  abs_nonemployer_firm_share: { fam: 'core', ds: 'absnesd', v: 'FIRMNOPD', share: true },
  econdev_abs_employer_firms_by_owner_group: { fam: 'owner', ds: 'abscs', v: 'FIRMPDEMP' },
  econdev_abs_employer_employment_by_owner_group: { fam: 'owner', ds: 'abscs', v: 'EMP' },
  econdev_abs_employer_receipts_by_owner_group: { fam: 'owner', ds: 'abscs', v: 'RCPPDEMP', mult: 1000, placeholder: true },
  econdev_abs_nonemployer_firms_by_owner_group: { fam: 'owner', ds: 'absnesd', v: 'FIRMNOPD' },
  econdev_abs_nonemployer_receipts_by_owner_group: { fam: 'owner', ds: 'absnesd', v: 'RCPNOPD', mult: 1000 },
  econdev_abs_employer_firms_by_sector: { fam: 'sector', ds: 'abscs', v: 'FIRMPDEMP' },
  econdev_abs_employer_employment_by_sector: { fam: 'sector', ds: 'abscs', v: 'EMP' },
  econdev_abs_employer_receipts_by_sector: { fam: 'sector', ds: 'abscs', v: 'RCPPDEMP', mult: 1000, placeholder: true },
  econdev_abs_nonemployer_firms_by_sector: { fam: 'sector', ds: 'absnesd', v: 'FIRMNOPD' },
  econdev_abs_nonemployer_receipts_by_sector: { fam: 'sector', ds: 'absnesd', v: 'RCPNOPD', mult: 1000 },
  econdev_abs_firms_by_characteristic: { fam: 'char', ds: 'abscb', kind: 'count' },
  econdev_abs_firm_share_by_characteristic: { fam: 'char', ds: 'abscb', kind: 'pct' },
  econdev_abs_owners_by_characteristic: { fam: 'char', ds: 'abscbo', kind: 'count' },
  econdev_abs_owner_share_by_characteristic: { fam: 'char', ds: 'abscbo', kind: 'pct' },
  econdev_sbo_all_firms: { fam: 'sbo', v: 'FIRMALL' },
  econdev_sbo_employer_firms: { fam: 'sbo', v: 'FIRMPDEMP' },
  econdev_sbo_nonemployer_firms: { fam: 'sbo', v: 'FIRMNOPD' },
  econdev_sbo_all_firm_receipts: { fam: 'sbo', v: 'RCPALL', mult: 1000 },
  econdev_sbo_employer_firm_receipts: { fam: 'sbo', v: 'RCPPDEMP', mult: 1000 },
  econdev_sbo_nonemployer_firm_receipts: { fam: 'sbo', v: 'RCPNOPD', mult: 1000 },
  econdev_sbo_employer_firm_employment: { fam: 'sbo', v: 'EMP' },
  econdev_sbo_employer_firm_payroll: { fam: 'sbo', v: 'PAYANN', mult: 1000 },
  econdev_sbo_all_firm_share: { fam: 'sbo', v: 'FIRMALL', share: true },
  econdev_sbo_all_firms_by_sector: { fam: 'sbosec', v: 'FIRMALL' },
  econdev_sbo_all_firm_receipts_by_sector: { fam: 'sbosec', v: 'RCPALL', mult: 1000 },
  econdev_ase_employer_firms: { fam: 'ase', v: 'FIRMPDEMP' },
  econdev_ase_employer_firm_employment: { fam: 'ase', v: 'EMP' },
  econdev_ase_employer_firm_payroll: { fam: 'ase', v: 'PAYANN', mult: 1000 },
  econdev_ase_employer_firm_receipts: { fam: 'ase', v: 'RCPPDEMP', mult: 1000 },
};
export const ABS_SERIES = Object.keys(SPECS);
export const ids = (manifest) => ABS_SERIES.filter((id) => manifest[id] && manifest[id].origin?.system === SYSTEM);
export const absSeriesIds = ids;

// ---- requests ------------------------------------------------------------------------------------------------------------------------------------
const naicsVar = (y) => (y < 2022 ? 'NAICS2017' : 'NAICS2022');
const GEO = { state: 'for=state:31', county: 'for=county:*&in=state:31' };
const ABS_VARS = { abscs: 'FIRMPDEMP,FIRMPDEMP_F,FIRMPDEMP_S,EMP,EMP_F,EMP_S,PAYANN,PAYANN_F,PAYANN_S,RCPPDEMP,RCPPDEMP_F,RCPPDEMP_S', absnesd: 'FIRMNOPD,FIRMNOPD_F,RCPNOPD,RCPNOPD_F' };
const SBO_VARS = ['FIRMALL', 'FIRMPDEMP', 'FIRMNOPD', 'RCPALL', 'RCPPDEMP', 'RCPNOPD', 'EMP', 'PAYANN'].map((v) => `${v},${v}_F,${v}_S`).join(',');
const geoOf = (level, fam) => (level === 'place' ? (fam === 'sbo' ? 'for=place:*&in=state:31' : 'for=economic%20place:*&in=state:31') : GEO[level]);

/** credential-free request URL of one fetch: { kind, ds, vint, level } */
export function requestUrl(q) {
  const { kind, ds, vint, level } = q; const y = Number(vint);
  const dims = 'NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP';
  if (kind === 'core') { const nv = naicsVar(y); return `${API}/${y}/${ds}?get=${dims},${ABS_VARS[ds]},${nv}&${geoOf(level, 'core')}&${nv}=00`; }
  if (kind === 'sector') { const nv = naicsVar(y); return `${API}/${y}/${ds}?get=${dims},${ABS_VARS[ds]},${nv}&for=state:31&${nv}=*&INDLEVEL=2`; }
  if (kind === 'char') {
    const nv = naicsVar(y);
    return ds === 'abscb'
      ? `${API}/${y}/abscb?get=NAME,YEAR,QDESC,QDESC_LABEL,BUSCHAR,BUSCHAR_LABEL,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,FIRMPDEMP,FIRMPDEMP_PCT,FIRMPDEMP_S,FIRMPDEMP_PCT_S,${nv}&for=state:31&${nv}=00`
      : `${API}/${y}/abscbo?get=NAME,YEAR,QDESC,QDESC_LABEL,OWNCHAR,OWNCHAR_LABEL,OWNER_RACE,OWNER_ETH,OWNER_SEX,OWNER_VET,OWNPDEMP,OWNPDEMP_PCT,OWNPDEMP_S,OWNPDEMP_PCT_S,${nv}&for=state:31&${nv}=00`;
  }
  if (kind === 'sbo') return `${API}/2012/sbo/cs?get=NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,EMPSZFI,RCPSZFI,NUMSEC,NUMSTE,${SBO_VARS},NAICS2012&${geoOf(level, 'sbo')}&NAICS2012=00`;
  if (kind === 'sbosec') return `${API}/2012/sbo/cs?get=NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,EMPSZFI,RCPSZFI,NUMSEC,NUMSTE,FIRMALL,FIRMALL_F,FIRMALL_S,RCPALL,RCPALL_F,RCPALL_S,NAICS2012&for=state:31&NAICS2012=*&INDLEVEL=2`;
  if (kind === 'ase') return `${API}/${y}/ase/csa?get=NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,EMPSZFI,RCPSZFI,YIBSZFI,FIRMPDEMP,FIRMPDEMP_S,EMP,EMP_S,PAYANN,PAYANN_S,RCPPDEMP,RCPPDEMP_S,NAICS2012&for=state:31&NAICS2012=00`;
  throw new Error('unknown fetch kind ' + kind);
}

const num = (x) => { if (x === null || x === undefined || x === '') return null; const n = Number(x); return Number.isNaN(n) || n <= -222222222 ? null : n; };   // _lib.py num(): Census sentinels are absent
const tableOf = (rows) => { if (!Array.isArray(rows) || rows.length < 2) return []; const [h, ...d] = rows; return d.map((r) => Object.fromEntries(h.map((x, i) => [x, r[i]]))); };
const hasFlag = (f) => f !== undefined && f !== null && f !== '' && f !== ' ';
/** V(): [value, flag]; a flagged cell has no value */
export const V = (r, v) => { const f = r[v + '_F']; return hasFlag(f) ? [null, f] : [num(r[v]), null]; };
const r2 = (x) => Math.round(x * 100) / 100;   // python round(x, 2): half-even differences vanish under the verifier's rounding tolerance
export const rseMoe = (r, v, val) => { const s = r[v + '_S']; const rse = s === undefined ? null : num(s); return rse === null || val === null ? null : r2((1.645 * val * rse) / 100); };

/** abs.py place_fips(): the 7-digit place FIPS of an economic place row, null for county rows / "Balance of" */
export function placeFips(r) {
  const ec = String(r['economic place'] ?? r.place ?? ''); const nm = String(r.NAME ?? '');
  if (nm.startsWith('Balance of') || /County, Nebraska$/.test(nm) || (nm.split(',')[0].split(' ').slice(-1)[0] === 'County')) return null;
  return ec ? '31' + ec.slice(-5) : null;
}
const gidOfApi = (r, level) => (level === 'state' ? '31' : level === 'county' ? '31' + r.county : placeFips(r));

let bridge = null;
const loadBridge = () => (bridge ??= new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, '')).map((p) => [p.city_id, p])));
/** the API geography id a served row belongs to (place rows go through geo_place_bridge city_id -> place FIPS) */
export function apiGid(level, gid) { if (level !== 'place') return gid; if (/^31\d{5}$/.test(gid)) return gid; const b = loadBridge().get(gid); return b ? b.place_fips : null; }

/** the live / cached getter: q -> { rows: object[] } | { nf: true } | { missing: true }. The body is read as text: the API answers some empty selections with an empty 200 body. */
export function makeGetter({ rec } = {}) {
  return async (q) => {
    const url = requestUrl(q);
    const r = await cachedGet({ source: 'census', vintage: String(q.vint), url, keyParam: KEY, parse: 'text' });
    rec?.noteOrigin('census-business-api', q.kind === 'core' || q.kind === 'sector' ? q.ds : q.kind, q.vint, r.fetched_at, r.from);
    if (r.status === 'missing') return { missing: true };
    if (r.status !== 'ok') return { nf: true };
    let body = r.body;
    if (typeof body === 'string') { if (!body.trim()) return { nf: true }; try { body = JSON.parse(body); } catch { return { nf: true }; } }
    const rows = tableOf(body);
    return rows.length ? { rows } : { nf: true };
  };
}

// ---- origin derivation (pure) --------------------------------------------------------------------------------------------------------------------
const ORIGIN_NONE = { found: false, value: null, moe: null, directlyPublished: true };
const origin = (value, o = {}) => ({ found: value !== null && value !== undefined, value, moe: o.moe ?? null, directlyPublished: !o.transform, transform: o.transform ?? null, suppressByRule: o.rule ?? null });
const unitTransform = (spec) => (spec.mult ? `unit_x${spec.mult}` : null);

/**
 * Origin of one served cell from the parsed API rows. idx: Map(key -> row). Returns { origin, note } or null when the cell is outside the rule (a series with no rule for this row).
 * ctx: { id, spec, level, year, gid (API geography), race, meas }
 */
export function deriveOrigin(ctx, rows) {
  const { id, spec, level, race, meas } = ctx; const year = Number(ctx.year);
  const rg = RACE_MAP[race];
  const money = (val) => (val === null ? null : spec.mult ? val * spec.mult : val);
  switch (spec.fam) {
    case 'core': {
      if (!rg) return null;
      const byKey = rows.core; const r = byKey.get(`${ctx.gid}|${rg[0]}|${rg[1]}`);
      if (!r) return { origin: ORIGIN_NONE, why: 'no_origin_row' };
      if (spec.share) {
        const [n] = V(r, spec.v); const totRow = byKey.get(`${ctx.gid}|00|001`); const tot = totRow ? V(totRow, spec.v)[0] : null;
        return n === null || !tot ? { origin: ORIGIN_NONE, why: 'share_inputs_missing' } : { origin: origin((100 * n) / tot, { transform: 'share_pct_of_all_firms' }), why: null };
      }
      let [v, f] = V(r, spec.v);
      if (spec.placeholder && year >= 2018 && year <= 2021) return { origin: ORIGIN_NONE, why: 'placeholder_not_published' };
      v = money(v);
      if (f) return { origin: ORIGIN_NONE, why: 'flag_' + f };
      if ((level === 'county' || level === 'place') && v === 0 && race !== 'all') return { origin: origin(0, { rule: ZERO_RULE, transform: unitTransform(spec) }), why: ZERO_RULE };
      return { origin: origin(v, { moe: spec.ds === 'abscs' ? rseMoe(r, spec.v, v) : null, transform: unitTransform(spec) }), why: null };
    }
    case 'owner': {
      if (!rg || !meas) return null;
      const r = rows.owner.get(`${ctx.gid}|${meas}|${race}`);
      if (!r) return { origin: ORIGIN_NONE, why: 'no_origin_row' };
      let [v, f] = V(r, spec.v);
      if (spec.placeholder && year >= 2018 && year <= 2021) return { origin: ORIGIN_NONE, why: 'placeholder_not_published' };
      if (f) return { origin: ORIGIN_NONE, why: 'flag_' + f };
      v = money(v);
      if ((level === 'county' || level === 'place') && v === 0 && race !== 'all') return { origin: origin(0, { rule: ZERO_RULE, transform: unitTransform(spec) }), why: ZERO_RULE };
      return { origin: origin(v, { moe: spec.ds === 'abscs' ? rseMoe(r, spec.v, v) : null, transform: unitTransform(spec) }), why: null };
    }
    case 'sector': case 'sbosec': {
      if (!rg || !meas) return null;
      const r = rows.sector.get(`${meas}|${race}`);
      if (!r) return { origin: ORIGIN_NONE, why: 'no_origin_row' };
      let [v, f] = V(r, spec.v);
      if (spec.placeholder && year >= 2018 && year <= 2021) return { origin: ORIGIN_NONE, why: 'placeholder_not_published' };
      if (f) return { origin: ORIGIN_NONE, why: 'flag_' + f };
      v = money(v);
      return { origin: origin(v, { moe: spec.ds === 'absnesd' ? null : rseMoe(r, spec.v, v), transform: unitTransform(spec) }), why: null };
    }
    case 'char': {
      if (!meas) return null;
      const r = rows.char.get(meas);
      if (!r) return { origin: ORIGIN_NONE, why: 'no_origin_row' };
      if (spec.kind === 'count') {
        const cv = spec.ds === 'abscb' ? 'FIRMPDEMP' : 'OWNPDEMP'; const c = num(r[cv]); const rse = num(r[cv + '_S']);
        return { origin: origin(c, { moe: c === null || rse === null ? null : r2((1.645 * c * rse) / 100) }), why: c === null ? 'not_published' : null };
      }
      const cv = spec.ds === 'abscb' ? 'FIRMPDEMP' : 'OWNPDEMP'; const c = num(r[cv]); let p = num(r[cv + '_PCT']); const se = num(r[cv + '_PCT_S']);
      if (p === 0 && (c ?? 0) > 0) p = null;   // a percent of 0 beside a positive count is a not-published percent shipped as 0 (abs_char.py)
      return { origin: origin(p, { moe: p === null || se === null ? null : r2(1.645 * se) }), why: p === null ? 'percent_not_published' : null };
    }
    case 'sbo': {
      if (!rg) return null;
      const byKey = rows.core; const r = byKey.get(`${ctx.gid}|${rg[0]}|${rg[1]}`);
      if (!r) return { origin: ORIGIN_NONE, why: 'no_origin_row' };
      if (spec.share) {
        const [n] = V(r, 'FIRMALL'); const totRow = byKey.get(`${ctx.gid}|00|001`); const tot = totRow ? V(totRow, 'FIRMALL')[0] : null;
        return n === null || !tot ? { origin: ORIGIN_NONE, why: 'share_inputs_missing' } : { origin: origin((100 * n) / tot, { transform: 'share_pct_of_all_firms' }), why: null };
      }
      let [v, f] = V(r, spec.v);
      if (f) return { origin: ORIGIN_NONE, why: 'flag_' + f };
      v = money(v);
      return { origin: origin(v, { moe: rseMoe(r, spec.v, v), transform: unitTransform(spec) }), why: null };
    }
    case 'ase': {
      if (!rg) return null;
      const r = rows.core.get(`${ctx.gid}|${rg[0]}|${rg[1]}`);
      if (!r) return { origin: ORIGIN_NONE, why: 'no_origin_row' };
      const zeroAll = ['FIRMPDEMP', 'EMP', 'PAYANN', 'RCPPDEMP'].every((x) => num(r[x]) === 0);
      let v = num(r[spec.v]); v = v === null ? null : money(v);
      if (v === 0 && (zeroAll || spec.v !== 'FIRMPDEMP')) return { origin: origin(0, { rule: ASE_RULE, transform: unitTransform(spec) }), why: ASE_RULE };
      return { origin: origin(v, { moe: rseMoe(r, spec.v, v), transform: unitTransform(spec) }), why: null };
    }
    default: return null;
  }
}

// ---- table indexes ---------------------------------------------------------------------------------------------------------------------------------
const SEXVET1 = (r) => r.SEX === '001' && r.VET_GROUP === '001';
/** core / sbo / ase tables: key gid|RACE|ETH after the SEX = VET = 001 (and SBO size class 001) filter of the generators */
export function indexCore(fam, rows, level) {
  const m = new Map();
  for (const r of rows) {
    if (!SEXVET1(r)) continue;
    if (fam === 'sbo' && !(r.EMPSZFI === '001' && r.RCPSZFI === '001')) continue;
    if (fam === 'ase' && !((r.EMPSZFI ?? '001') === '001' && (r.RCPSZFI ?? '001') === '001' && (r.YIBSZFI ?? '001') === '001')) continue;
    const gid = fam === 'sbo' && level === 'place' ? '31' + r.place : gidOfApi(r, level);
    if (!gid) continue;
    m.set(`${gid}|${r.RACE_GROUP}|${r.ETH_GROUP}`, r);
  }
  return m;
}
/** abs_owner.py classification of one row: { measure, race } or null */
export function ownerGroup(r) {
  const { RACE_GROUP: rg, ETH_GROUP: eg, SEX: sx, VET_GROUP: vt } = r;
  if (sx in LAB_SEX && vt === '001' && eg === '001' && rg in OWNER_RACES) return { measure: LAB_SEX[sx], race: OWNER_RACES[rg] };
  if (sx in LAB_SEX && vt === '001' && rg === '00' && eg === '020') return { measure: LAB_SEX[sx], race: 'hispanic' };
  if (vt in LAB_VET && sx === '001' && eg === '001' && rg in OWNER_RACES) return { measure: LAB_VET[vt], race: OWNER_RACES[rg] };
  if (vt in LAB_VET && sx === '001' && rg === '00' && eg === '020') return { measure: LAB_VET[vt], race: 'hispanic' };
  if (eg in LAB_ETH && sx === '001' && vt === '001' && rg in OWNER_RACES) return { measure: LAB_ETH[eg], race: OWNER_RACES[rg] };
  return null;
}
export function indexOwner(rows, level) {
  const m = new Map();
  for (const r of rows) { const g = ownerGroup(r); if (!g) continue; const gid = gidOfApi(r, level); if (!gid) continue; m.set(`${gid}|${g.measure}|${g.race}`, r); }
  return m;
}
export function indexSector(rows, naics) {
  const m = new Map();
  for (const r of rows) {
    if (!SEXVET1(r) || (r.EMPSZFI !== undefined && !(r.EMPSZFI === '001' && r.RCPSZFI === '001'))) continue;
    const code = r[naics]; if (!(code in SECT)) continue;
    const race = Object.keys(RACE_MAP).find((k) => RACE_MAP[k][0] === r.RACE_GROUP && RACE_MAP[k][1] === r.ETH_GROUP); if (!race) continue;
    m.set(`${SECT[code]}|${race}`, r);
  }
  return m;
}
export function indexChar(ds, rows) {
  const m = new Map(); const topics = ds === 'abscb' ? TOPIC_B : TOPIC_O;
  for (const r of rows) {
    const race = r.RACE_GROUP ?? r.OWNER_RACE; const eth = r.ETH_GROUP ?? r.OWNER_ETH; const sx = r.SEX ?? r.OWNER_SEX; const vt = r.VET_GROUP ?? r.OWNER_VET;
    if (race !== '00' || eth !== '001' || sx !== '001' || vt !== '001') continue;
    const topic = topics[r.QDESC_LABEL]; if (!topic) continue;
    const lab = String(r.BUSCHAR_LABEL ?? r.OWNCHAR_LABEL ?? '').trim();
    m.set(`${topic}: ${lab}`, r);
  }
  return m;
}

// ---- the verifier ----------------------------------------------------------------------------------------------------------------------------------
/** the fetch a served row needs: { key, q } (BDS-style one call per (kind, ds, vintage, level)) */
export function fetchFor(spec, level, year) {
  const y = Number(year);
  if (spec.fam === 'core' || spec.fam === 'owner') return { kind: spec.fam === 'owner' ? 'core' : 'core', ds: spec.ds, vint: y, level };
  if (spec.fam === 'sector') return { kind: 'sector', ds: spec.ds, vint: y, level: 'state' };
  if (spec.fam === 'char') return { kind: 'char', ds: spec.ds, vint: y, level: 'state' };
  if (spec.fam === 'sbo') return { kind: 'sbo', ds: 'sbo', vint: 2012, level };
  if (spec.fam === 'sbosec') return { kind: 'sbosec', ds: 'sbo', vint: 2012, level: 'state' };
  if (spec.fam === 'ase') return { kind: 'ase', ds: 'ase', vint: y, level: 'state' };
  return null;
}
const keyOfFetch = (q) => `${q.kind}|${q.ds}|${q.vint}|${q.level}`;

/** parsed indexes of one fetch result, per family the served series need */
function indexes(q, rows) {
  const out = {};
  if (q.kind === 'core') { out.core = indexCore('core', rows, q.level); out.owner = indexOwner(rows, q.level); }
  else if (q.kind === 'sbo') out.core = indexCore('sbo', rows, q.level);
  else if (q.kind === 'ase') out.core = indexCore('ase', rows, q.level);
  else if (q.kind === 'sector') out.sector = indexSector(rows, rows.length ? Object.keys(rows[0]).find((k) => /^NAICS20\d\d$/.test(k)) : 'NAICS2017');
  else if (q.kind === 'sbosec') out.sector = indexSector(rows, 'NAICS2012');
  else if (q.kind === 'char') out.char = indexChar(q.ds, rows);
  return out;
}

/**
 * served = [{ id, level, year, rows: [{ gid, race, meas, value, s, why, moe }] }]; getter(q) as above; meta: Map(id -> { decimals }).
 * Every served row ends in exactly one status through rec.cell / rec.unverifiableCell.
 */
export async function verifyServed({ served, getter, rec, meta = new Map(), concurrency = 4 }) {
  const memo = new Map();
  const jobs = new Map();
  for (const g of served) { const spec = SPECS[g.id]; if (!spec) continue; const q = fetchFor(spec, g.level, g.year); if (q) jobs.set(keyOfFetch(q), q); }
  { const list = [...jobs.entries()]; let i = 0;
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, async () => { for (;;) { const j = list[i++]; if (!j) return; const t = await getter(j[1]); memo.set(j[0], t.rows ? { ...t, idx: indexes(j[1], t.rows) } : t); } })); }
  for (const grp of served) {
    const { id, level, year } = grp; const spec = SPECS[id]; const decimals = meta.get(id)?.decimals ?? null;
    if (!spec) { for (const r of grp.rows) rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
    const q = fetchFor(spec, level, year); const T = q ? memo.get(keyOfFetch(q)) : null;
    for (const r of grp.rows) {
      if (!q || (spec.fam === 'sbo' && Number(year) !== 2012) || (spec.fam === 'ase' && ![2014, 2015, 2016].includes(Number(year)))) { rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
      if (T?.missing) { rec.unverifiableCell({ id, level, year, served: r, reason: 'cache_miss_offline' }); continue; }
      const gid = apiGid(level, r.gid);
      if (gid === null) { rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
      const rows = T?.idx ?? { core: new Map(), owner: new Map(), sector: new Map(), char: new Map() };   // an unpublished table (nf) has no row: the cell has no origin estimate
      const d = deriveOrigin({ id, spec, level, year, gid, race: r.race, meas: r.meas }, { core: rows.core ?? new Map(), owner: rows.owner ?? new Map(), sector: rows.sector ?? new Map(), char: rows.char ?? new Map() });
      if (!d) { rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
      const res = compareCell({ served: { value: r.value, suppressed: r.s > 0, reason: r.why, moe: r.moe, decimals }, origin: d.origin, backend: 'abs' });
      const request = `api.census.gov/data/${q.vint}/${q.kind === 'sbo' || q.kind === 'sbosec' ? 'sbo/cs' : q.kind === 'ase' ? 'ase/csa' : q.ds} level=${level} geo=${gid} race=${r.race}${r.meas ? ' measure=' + r.meas : ''} var=${spec.v ?? spec.kind}${d.why ? ' origin=' + d.why : ''}${T?.nf ? ' (table not published)' : ''}`;
      rec.cell({ id, level, year, gid: r.gid, race: r.race, served: r, res, origin: d.origin, request, diag: res.status === STATUS.MISMATCH ? { root_cause: d.why || res.sub, severity: null, note: r.meas ? `measure=${r.meas}` : '' } : null });
    }
  }
}

/** ctx: { servedByLevel: Map(level -> Map(year -> Map(id -> rows[]))), ids, manifest, levels, years, rec, log, detail } */
export async function run({ servedByLevel, ids: want, manifest, levels, years, rec, log, detail = {} }) {
  const getter = makeGetter({ rec });
  const meta = new Map(want.map((id) => [id, { decimals: manifest[id]?.decimals }]));
  const wantSet = new Set(want); const counts = {};
  for (const level of levels) {
    const L = servedByLevel.get(level); if (!L) continue;
    for (const year of [...L.keys()].sort()) {
      if (years && !years.includes(String(year))) continue;
      const served = [...L.get(year)].filter(([id]) => wantSet.has(id)).map(([id, rows]) => ({ id, level, year: String(year), rows }));
      if (!served.length) continue;
      await verifyServed({ served, getter, rec, meta });
      counts[`${level}|${year}`] = served.reduce((a, g) => a + g.rows.length, 0);
    }
    log(`abs ${level} done`);
  }
  detail.rows = counts;
  return { series: want.length, cells: Object.values(counts).reduce((a, b) => a + b, 0) };
}

// ---- breadcrumb recipes (one per series, from this module's own tables) --------------------------------------------------------------------------------
const GEN = { core: ['scripts/data-pull/econ_dev/abs.py', 'scripts/data-pull/economics/abs_business_ownership.py'], owner: ['scripts/data-pull/econ_dev/abs_owner.py'], sector: ['scripts/data-pull/econ_dev/abs.py'], char: ['scripts/data-pull/econ_dev/abs_char.py'], sbo: ['scripts/data-pull/econ_dev/sbo.py'], sbosec: ['scripts/data-pull/econ_dev/sbo.py'], ase: ['scripts/data-pull/econ_dev/sbo.py'] };
export function recipeFor(id, entry) {
  const spec = SPECS[id]; if (!spec || entry?.origin?.system !== SYSTEM) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0;
  const ds = spec.fam === 'sbo' || spec.fam === 'sbosec' ? 'sbo/cs' : spec.fam === 'ase' ? 'ase/csa' : spec.ds;
  const levels = ['core', 'owner', 'sbo'].includes(spec.fam) ? ['state', 'county', 'place'] : ['state'];
  const share = !!spec.share || spec.kind === 'pct';
  return {
    kind: 'abs',
    recipe: {
      source: { system: SYSTEM, api: `api.census.gov/data/<vintage>/${ds}`, dataset: spec.fam === 'sbo' || spec.fam === 'sbosec' ? 'Survey of Business Owners 2012, company summary' : spec.fam === 'ase' ? 'Annual Survey of Entrepreneurs 2014-2016, company summary' : `Annual Business Survey ${spec.ds}` },
      request: { template: `https://api.census.gov/data/{vintage}/${ds}?get=NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,{variables}&for={geography}&{NAICS variable}={naics}`, credential_param: 'key', note: 'one call per (dataset, vintage, level) returns every geography and owner group; the key is appended by the cache layer to the outgoing request only' },
      vintage: { rule: spec.fam === 'sbo' || spec.fam === 'sbosec' ? 'served year = 2012 (the survey year)' : 'served year = the vintage of the survey (API YEAR)' },
      geography: { levels, note: levels.length === 3 ? 'state 31, the 93 counties, the places of geo_place_bridge (economic place for ABS, place for SBO)' : 'state 31 only' },
      selection: { dataset: ds, family: spec.fam, variable: spec.v ?? spec.kind, flags: spec.fam === 'ase' ? 'none (a zero is read as unpublished)' : 'the _F flag column: a flagged cell is null', owner_race: 'RACE_GROUP / ETH_GROUP (Hispanic = ETH_GROUP 020, any race)', ...(spec.mult ? { unit: `published in $1,000, served in dollars (x${spec.mult})` } : {}) },
      transform: share ? { id: 'share_pct', formula: '100 x group count / all-race count of the same geography, written with 2 decimals' } : spec.mult ? { id: 'scale_x1000', formula: `${spec.v} x 1000 (published in $1,000, served in dollars)` } : { id: 'published_value', formula: `${spec.v ?? 'the published field'} as published; a flagged cell is null` },
      rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
      precision: { basis: spec.fam === 'core' || spec.fam === 'owner' || spec.fam === 'sector' || spec.fam === 'sbo' || spec.fam === 'sbosec' || spec.fam === 'ase' || spec.fam === 'char' ? 'published_relative_standard_error' : 'published_margin_or_none', fields: ['moe'], note: 'the origin publishes a relative standard error for employer measures; moe (90%) = 1.645 x RSE x value; nonemployer measures publish none' },
      generator: GEN[spec.fam],
    },
  };
}
