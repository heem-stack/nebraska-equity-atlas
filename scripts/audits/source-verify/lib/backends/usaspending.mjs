// source-verify / lib / backends / usaspending.mjs   (Wave 2C)
// USAspending open API v2 (https://api.usaspending.gov, keyless): federal award obligations by Nebraska county and federal fiscal year (Oct-Sep), FY2010-FY2026, race 'all'.
//   econdev_fed_{eda,sba_assist,sba_eidl_advance,sba_svog,sba_rrf,sba_ppp,sba_disaster_loans,ssbci_ta}_usd, econdev_fed_rd_rhs_direct_payments_usd, rural_usaspending_{rhs,rus,rbcs}_{grants,loans}:
//     POST /api/v2/search/spending_by_category/{county|state_territory}/ with the series filter (agency / assistance-listing numbers / award types, place of performance Nebraska);
//   econdev_fed_cdfi_fund_usd: POST /api/v2/search/spending_by_geography/ scope recipient_location, geo_layer county and state (the awards carry no place of performance).
// The filters are the generators' own (econ_dev/credit/02_pull_usaspending.py, 02b_pull_usas_extra.py, rural/sources/usaspending-rd.mjs). Rules (04_build_awards.py): the county value is the
// category amount rounded to cents; the state value is the sum of the state results rounded to cents (it includes awards with no county recorded); a county or year with no recorded award has
// no row. One call per (series, fiscal year, level) returns every county, so the check is exhaustive. USAspending is a live system (late reports and de-obligations revise past years): a
// difference is reported as a mismatch, never excused. Never writes public/data, never applies a fix.
import { smallGet, emit } from './small-common.mjs';

export const SYSTEM = 'usaspending-api';
const BASE = 'https://api.usaspending.gov/api/v2/search';
const NE_POP = { place_of_performance_locations: [{ country: 'USA', state: 'NE' }] };
const NE_REC = { recipient_locations: [{ country: 'USA', state: 'NE' }] };
const ag = (type, tier, name, toptier) => ({ type, tier, name, ...(toptier ? { toptier_name: toptier } : {}) });
const SBA = ag('awarding', 'toptier', 'Small Business Administration');
const EDA = ag('awarding', 'subtier', 'Economic Development Administration', 'Department of Commerce');
const CDFI = ag('awarding', 'subtier', 'Community Development Financial Institutions Fund', 'Department of the Treasury');
const RD = { rhs: 'Rural Housing Service', rus: 'Rural Utilities Service', rbcs: 'Rural Business Cooperative Service' };
const rdAgency = (k) => ag('awarding', 'subtier', RD[k], 'Department of Agriculture');
const CLASS = { grants: ['02', '03', '04', '05'], loans: ['07', '08'], direct_payments: ['06', '10'] };
// id -> { agencies, programs, geo: NE_POP | NE_REC, awardTypes, via: 'category' | 'geography' }
export const SPECS = {
  econdev_fed_eda_usd: { agencies: [EDA], geo: NE_POP }, econdev_fed_sba_assist_usd: { agencies: [SBA], programs: ['59.037', '59.043', '59.044', '59.007', '59.050', '59.058', '59.061', '59.065', '59.076'], geo: NE_POP },
  econdev_fed_sba_eidl_advance_usd: { agencies: [SBA], programs: ['59.072'], geo: NE_POP }, econdev_fed_sba_svog_usd: { agencies: [SBA], programs: ['59.075'], geo: NE_POP }, econdev_fed_sba_rrf_usd: { agencies: [SBA], programs: ['59.078'], geo: NE_POP },
  econdev_fed_sba_ppp_usd: { agencies: [SBA], programs: ['59.073'], geo: NE_POP }, econdev_fed_sba_disaster_loans_usd: { agencies: [SBA], programs: ['59.008', '59.063'], geo: NE_POP },
  econdev_fed_ssbci_ta_usd: { agencies: null, programs: ['21.031', '21.034'], geo: NE_POP }, econdev_fed_cdfi_fund_usd: { agencies: [CDFI], geo: NE_REC, via: 'geography' },
  econdev_fed_rd_rhs_direct_payments_usd: { agencies: [rdAgency('rhs')], awardTypes: CLASS.direct_payments, geo: NE_POP },
};
for (const k of Object.keys(RD)) for (const c of ['grants', 'loans']) SPECS[`rural_usaspending_${k}_${c}`] = { agencies: [rdAgency(k)], awardTypes: CLASS[c], geo: NE_POP };
export const USAS_SERIES = Object.keys(SPECS);
export const claims = (id) => id in SPECS;
const fyRange = (fy) => [{ start_date: `${fy - 1}-10-01`, end_date: `${fy}-09-30` }];
/** the filters object, key order as the generators build it */
export function filtersOf(spec, fy) {
  if (spec.awardTypes) return { time_period: fyRange(fy), award_type_codes: spec.awardTypes, ...spec.geo, agencies: spec.agencies };
  const f = { time_period: fyRange(fy), ...spec.geo }; if (spec.agencies) f.agencies = spec.agencies; if (spec.programs) f.program_numbers = spec.programs; return f;
}

export function makeGetter({ rec } = {}) {
  const memo = new Map();
  const post = async (path, body) => {
    const r = await smallGet({ source: 'usaspending', vintage: 'v2', url: `${BASE}/${path}/`, body, gapMs: 400, nfStatuses: [204, 400, 404, 422] });
    rec?.noteOrigin(SYSTEM, `api/v2/search/${path}`, 'v2', r.fetched_at, r.from);
    return r;
  };
  /** { rows: [{ code, amount }] } | { missing | blocked | nf } for (series, fiscal year, level 'county' | 'state') */
  return async (id, fy, level) => {
    const k = `${id}|${fy}|${level}`;
    if (memo.has(k)) return memo.get(k);
    const spec = SPECS[id]; const f = filtersOf(spec, fy); const rows = []; let out = null;
    if (spec.via === 'geography') {
      const r = await post('spending_by_geography', { filters: f, scope: 'recipient_location', geo_layer: level === 'county' ? 'county' : 'state' });
      if (r.status !== 'ok' || !r.body) out = r.status === 'missing' ? { missing: true } : r.status === 'blocked' ? { blocked: true } : { nf: true };
      else for (const x of r.body.results || []) rows.push({ code: x.shape_code, amount: x.aggregated_amount });
    } else {
      const category = level === 'county' ? 'county' : 'state_territory';
      for (let page = 1; ; page++) {
        const r = await post(`spending_by_category/${category}`, { filters: f, category, limit: 100, page });
        if (r.status !== 'ok' || !r.body) { out = r.status === 'missing' ? { missing: true } : r.status === 'blocked' ? { blocked: true } : { nf: true }; break; }
        for (const x of r.body.results || []) rows.push({ code: x.code, amount: x.amount });
        if (!r.body.page_metadata?.hasNext) break;
      }
    }
    const res = out || { rows };
    memo.set(k, res); return res;
  };
}
const cents = (x) => Math.round((x + Number.EPSILON * Math.sign(x)) * 100) / 100;

export async function verifyServed({ byLevel, idIn, meta, levels, years, rec, getter }) {
  const items = [];
  for (const level of levels.filter((l) => l === 'state' || l === 'county')) {
    const L = byLevel.get(level); if (!L) continue;
    for (const year of [...L.keys()].sort()) { if (years && !years.includes(String(year))) continue; for (const [id, rows] of L.get(year)) if (idIn.has(id)) items.push({ level, year, id, rows }); }
  }
  { const todo = new Map(); for (const it of items) todo.set(`${it.id}|${it.year}|${it.level}`, [it.id, Number(it.year), it.level]); for (const it of items) if (it.level === 'county') todo.set(`${it.id}|${it.year}|state`, [it.id, Number(it.year), 'state']);
    const jobs = [...todo.values()]; let i = 0;
    await Promise.all(Array.from({ length: 3 }, async () => { for (;;) { const j = jobs[i++]; if (!j) return; await getter(...j); } })); }
  for (const { level, year, id, rows } of items) {
    const decimals = meta.get(id)?.decimals ?? null; const yr = String(year);
    const t = await getter(id, Number(year), level);
    const sp = SPECS[id];
    for (const r of rows) {
      if (!t.rows) { emit({ rec, id, level, year: yr, r, decimals, origin: null, blocked: t.missing ? 'cache_miss_offline' : t.blocked ? 'source_blocked' : 'origin_not_published' }); continue; }
      let o;
      if (level === 'state') {
        const ct = await getter(id, Number(year), 'county');
        const any = t.rows.length > 0 || (ct.rows && ct.rows.length > 0);
        o = any ? { found: true, value: cents(t.rows.reduce((a, x) => a + (x.amount || 0), 0)), transform: 'sum_of_state_results' } : { found: false, why: 'no_award_recorded' };
      } else {
        const x = t.rows.find((q) => (sp.via === 'geography' ? q.code === r.gid : '31' + q.code === r.gid));
        o = x ? { found: true, value: cents(x.amount) } : { found: false, why: 'no_award_recorded_for_county' };
      }
      emit({ rec, id, level, year: yr, r, decimals, origin: { found: o.found, value: o.value ?? null, moe: null, directlyPublished: !o.transform, transform: o.transform || null, suppressByRule: null }, root: o.why,
        request: `api.usaspending.gov api/v2/search/${sp.via === 'geography' ? 'spending_by_geography' : 'spending_by_category/' + (level === 'county' ? 'county' : 'state_territory')} ${id} FY${year} ${level} ${r.gid}` });
    }
  }
}

export async function runBackend({ idIn, meta, byLevel, levels, years, rec, log }) {
  const getter = makeGetter({ rec });
  await verifyServed({ byLevel, idIn, meta, levels, years, rec, getter });
  log('usaspending: done');
}

// ---------------------------------------------------------------- breadcrumb recipes
export function recipeFor(id, entry) {
  if (!claims(id)) return null;
  const sp = SPECS[id]; const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0; const geo = sp.via === 'geography';
  return {
    source: { system: SYSTEM, api: 'api.usaspending.gov/api/v2/search/' + (geo ? 'spending_by_geography/' : 'spending_by_category/{county|state_territory}/'), dataset: 'USAspending award obligations' },
    request: { template: `POST ${BASE}/${geo ? 'spending_by_geography/' : 'spending_by_category/{county|state_territory}/'} {"filters": {time_period: federal fiscal year, ${sp.geo === NE_REC ? 'recipient_locations' : 'place_of_performance_locations'}: Nebraska, agencies / program_numbers / award_type_codes of the series}, ...}`, note: 'keyless; one call per (series, fiscal year, level) returns every county' },
    vintage: { rule: 'served year = the federal fiscal year (Oct 1 of the previous year to Sep 30); USAspending is revised continuously, so the fetch time is recorded' },
    geography: { levels: ['state', 'county'] },
    selection: { agencies: sp.agencies, program_numbers: sp.programs ?? null, award_type_codes: sp.awardTypes ?? null, geography_basis: sp.geo === NE_REC ? 'recipient location' : 'place of performance' },
    transform: { id: 'published_value', formula: 'county = published amount rounded to cents; state = sum of the state results rounded to cents (includes awards with no county recorded); a county or year without an award has no row' },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with (cents)' },
    precision: { basis: 'published_margin_or_none', fields: [], note: 'federal obligations are administrative amounts with no margin; deobligations can make a cell negative' },
    generator: id.startsWith('rural_') ? ['scripts/data-pull/rural/sources/usaspending-rd.mjs', 'scripts/data-pull/econ_dev/credit/02b_pull_usas_extra.py'] : ['scripts/data-pull/econ_dev/credit/02_pull_usaspending.py', 'scripts/data-pull/econ_dev/credit/02b_pull_usas_extra.py', 'scripts/data-pull/econ_dev/credit/04_build_awards.py'],
  };
}
