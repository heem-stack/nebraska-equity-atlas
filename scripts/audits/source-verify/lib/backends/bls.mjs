// source-verify / lib / backends / bls.mjs   (Wave 2C)
// Bureau of Labor Statistics Public Data API v2 (api.bls.gov/publicAPI/v2/timeseries/data/): LAUS (state + 93 counties, monthly and annual), CES (state, 13 supersectors),
// JOLTS (state rates), OEWS (state, 22 major occupation groups). 20 series, state and county.
// Re-derives EVERY served cell from the live series responses (exhaustive: all the series the served rows need, 50 series x 17 years per POST, the key goes in the
// POST body only and is never part of the cache key). The derivation rules are the series generator's own (scripts/data-pull/workforce_jobs/bls/build_v1.py + series_plan.py):
//   * LAUS monthly (not seasonally adjusted, series 003 rate / 006 labor force): the published monthly value, a '-' month is null (source_value_not_published)
//   * LAUS annual: state = mean of the 12 monthly levels, rate = 100 x unemployed / labor force; county rate = labor-force-weighted mean of the 12 monthly rates,
//     county labor force = mean of 12; a month BLS did not publish (October 2025: no household survey) makes the value come from BLS's own annual average (period M13);
//     never a mean of fewer than 12 months
//   * CES annual = mean of 12 monthly values x 1000 (not seasonally adjusted series preferred, seasonally adjusted when no NSA series exists); CES monthly = SA total nonfarm x 1000
//   * JOLTS annual = mean of 12 monthly rates, rounded to 2 decimals (NSA preferred); JOLTS monthly = the published SA rate
//   * OEWS = the published annual estimate (employment count, annual median wage) of the major group
// A served value the origin cannot produce (month missing, series absent) is a MISMATCH with the origin reason in root_cause; a served null where the origin cannot produce the
// value either is NULL_CONFIRMED. BLS publishes no margin of error in these series, so none is compared. Never writes public/data, never applies a fix.
import { smallGet, num, emit } from './small-common.mjs';

export const SYSTEM = 'bls-public-api';
const API = 'https://api.bls.gov/publicAPI/v2/timeseries/data/';
const KEY = { name: 'registrationkey', env: 'BLS_API_KEY' };
export const Y0 = 2010, Y1 = 2026;
export const V2_MAX_SERIES = 50;   // BLS v2 limits: 50 series and 20 years per query, 500 queries per day
const NE = '31';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CES_SUPER = { '00000000': 'Total nonfarm', '05000000': 'Total private', '10000000': 'Mining and logging', '20000000': 'Construction', '30000000': 'Manufacturing', '40000000': 'Trade, transportation and utilities', '50000000': 'Information', '55000000': 'Financial activities', '60000000': 'Professional and business services', '65000000': 'Private education and health services', '70000000': 'Leisure and hospitality', '80000000': 'Other services', '90000000': 'Government' };
const OCC = { '000000': 'All occupations', '110000': 'Management', '130000': 'Business and financial operations', '150000': 'Computer and mathematical', '170000': 'Architecture and engineering', '190000': 'Life, physical, and social science', '210000': 'Community and social service', '230000': 'Legal', '250000': 'Educational instruction and library', '270000': 'Arts, design, entertainment, sports, and media', '290000': 'Healthcare practitioners and technical', '310000': 'Healthcare support', '330000': 'Protective service', '350000': 'Food preparation and serving related', '370000': 'Building and grounds cleaning and maintenance', '390000': 'Personal care and service', '410000': 'Sales and related', '430000': 'Office and administrative support', '450000': 'Farming, fishing, and forestry', '470000': 'Construction and extraction', '490000': 'Installation, maintenance, and repair', '510000': 'Production', '530000': 'Transportation and material moving' };
const JOLTS_EL = { job_openings: 'JO', hires: 'HI', total_separations: 'TS', quits: 'QU', layoffs_discharges: 'LD' };
const byName = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const SUPER_BY_NAME = byName(CES_SUPER), OCC_BY_NAME = byName(OCC);

// series ids (series_plan.py)
export const lausState = (m) => `LAUST${NE}${'0'.repeat(10)}${m}`;
export const lausCounty = (fips, m) => `LAUCN${fips}${'0'.repeat(7)}${m}`;
export const joltsSa = (el) => `JTS000000${NE}00000` + '00' + el + 'R';
export const joltsNsa = (el) => joltsSa(el).replace('JTS', 'JTU');
export const cesSa = (ind) => `SMS${NE}00000${ind}01`;
export const cesNsa = (ind) => cesSa(ind).replace('SMS', 'SMU');
export const oewsSeries = (occ, dt) => `OEUS${NE}00000` + '000000' + occ + dt;

// id -> kind
const IDS = {
  bls_laus_unemployment_rate: { k: 'laus_ann', m: '003' }, bls_laus_labor_force: { k: 'laus_ann', m: '006' }, bls_laus_unemployed: { k: 'laus_ann', m: '004' }, bls_laus_employed: { k: 'laus_ann', m: '005' },
  bls_laus_unemployment_rate_monthly: { k: 'laus_mon', m: '003' }, bls_laus_labor_force_monthly: { k: 'laus_mon', m: '006' },
  bls_ces_employment_by_industry: { k: 'ces_ann' }, bls_ces_total_nonfarm_employment_monthly: { k: 'ces_mon' },
  bls_oews_employment: { k: 'oews', dt: '01' }, bls_oews_median_annual_wage: { k: 'oews', dt: '13' },
};
for (const [nm, el] of Object.entries(JOLTS_EL)) { IDS[`bls_jolts_${nm}_rate`] = { k: 'jolts_ann', el }; IDS[`bls_jolts_${nm}_rate_monthly`] = { k: 'jolts_mon', el }; }
export const BLS_SERIES = Object.keys(IDS);
export const BLS_SPECS = IDS;   // read by lib/small-recipe.mjs
export const claims = (id) => id in IDS;

/** the origin series ids a served row needs: { all: [sid...] } (the status of each decides cache_miss_offline / source_blocked) */
export function needs(id, level, gid, meas) {
  const s = IDS[id]; if (!s) return [];
  const c = level === 'state';
  switch (s.k) {
    case 'laus_mon': return [c ? lausState(s.m) : lausCounty(gid, s.m)];
    case 'laus_ann': return c ? [lausState(s.m), lausState('006'), lausState('004')] : s.m === '003' ? [lausCounty(gid, '003'), lausCounty(gid, '006'), lausCounty(gid, '004')] : s.m === '006' ? [lausCounty(gid, '006')] : [lausCounty(gid, s.m)];
    case 'ces_ann': { const ind = SUPER_BY_NAME[meas]; return ind ? [cesNsa(ind), cesSa(ind)] : []; }
    case 'ces_mon': return [cesSa('00000000')];
    case 'jolts_ann': return [joltsNsa(s.el), joltsSa(s.el)];
    case 'jolts_mon': return [joltsSa(s.el)];
    case 'oews': { const occ = OCC_BY_NAME[meas]; return occ ? [oewsSeries(occ, s.dt)] : []; }
    default: return [];
  }
}

// ---------------------------------------------------------------- origin access
/** one POST: up to 50 series x 17 years, annual averages included. Cached by the key-free body. */
export async function postSeries(series, rec) {
  const body = { seriesid: series, startyear: String(Y0), endyear: String(Y1), annualaverage: true };
  const r = await smallGet({
    source: 'bls', vintage: 'timeseries', url: API, body, keyBody: KEY, gapMs: 1000,
    rejectBody: (b) => (b && b.status === 'REQUEST_SUCCEEDED' && !(b.message || []).some((m) => /threshold|exceed|invalid|not valid|unregistered/i.test(m)) ? null : `BLS status ${b && b.status}: ${(b && b.message || []).slice(0, 2).join(' | ')}`),
  });
  rec?.noteOrigin(SYSTEM, 'publicAPI/v2/timeseries/data', 'timeseries', r.fetched_at, r.from);
  return r;
}
/** body -> Map(sid -> Map('YYYY|Pnn' -> number|null)); a series with no data points is left out (absent) */
export function parseSeries(body) {
  const out = new Map();
  for (const s of body?.Results?.series || []) {
    if (!s.data || !s.data.length) continue;
    const m = out.get(s.seriesID) ?? out.set(s.seriesID, new Map()).get(s.seriesID);
    for (const p of s.data) m.set(`${p.year}|${p.period}`, num(p.value));
  }
  return out;
}
const chunks = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

/** canonical order of the fixed universe (state-level series first, then the counties) so the request chunks are stable between runs */
export function seriesUniverse(counties) {
  const s = [];
  for (const m of ['003', '004', '005', '006']) s.push(lausState(m));
  for (const ind of Object.keys(CES_SUPER)) s.push(cesNsa(ind), cesSa(ind));
  for (const el of Object.values(JOLTS_EL)) s.push(joltsNsa(el), joltsSa(el));
  for (const occ of Object.keys(OCC)) for (const dt of ['01', '13']) s.push(oewsSeries(occ, dt));
  for (const fips of [...counties].sort()) for (const m of ['003', '004', '005', '006']) s.push(lausCounty(fips, m));
  return [...new Set(s)];
}

// ---------------------------------------------------------------- derivation rules (build_v1.py)
const pad2 = (n) => String(n).padStart(2, '0');
function months(V, sid, y) {
  const d = V.get(sid); const vals = []; let present = false;
  for (let m = 1; m <= 12; m++) { const k = `${y}|M${pad2(m)}`; if (d && d.has(k)) { present = true; vals.push(d.get(k)); } else vals.push(null); }
  return { vals, present };
}
function mean12(V, sid, y) {
  const { vals, present } = months(V, sid, y);
  if (!present) return { why: 'no_series_data' };
  if (vals.some((v) => v === null)) return { why: 'source_month_missing' };
  return { value: vals.reduce((a, b) => a + b, 0) / 12 };
}
/** mean of 12 months; when a month was not published, BLS's own published annual average (M13). Never a mean of fewer than 12 months. */
function ann(V, sid, y) {
  const m = mean12(V, sid, y);
  if (m.value !== undefined) return { value: m.value, basis: 'mean12' };
  const m13 = V.get(sid)?.get(`${y}|M13`);
  if (m.why === 'source_month_missing' && m13 !== undefined && m13 !== null) return { value: m13, basis: 'published_annual_average' };
  return { why: m.why };
}
const has = (V, sid) => V.has(sid);
const O = (value, why, transform = null, extra = {}) => ({ found: value !== null && value !== undefined, value: value ?? null, why: why || null, transform, ...extra });

/** origin value of a served row: { found, value, why, transform } */
export function derive(V, id, level, gid, y, meas) {
  const s = IDS[id]; const state = level === 'state';
  switch (s.k) {
    case 'laus_mon': {
      const sid = state ? lausState(s.m) : lausCounty(gid, s.m); const mi = MONTHS.indexOf(meas);
      if (mi < 0) return O(null, 'unknown_month');
      const d = V.get(sid); const k = `${y}|M${pad2(mi + 1)}`;
      if (!d || !d.has(k)) return O(null, 'no_origin_record');
      const v = d.get(k); return v === null ? O(null, 'source_value_not_published') : O(v, null, null);
    }
    case 'laus_ann': {
      if (state) {
        const lf = ann(V, lausState('006'), y), un = ann(V, lausState('004'), y), em = ann(V, lausState('005'), y);
        const pub = (x) => x.basis === 'published_annual_average';
        if (s.m === '005') return em.value === undefined ? O(null, em.why) : O(em.value, null, pub(em) ? 'published_annual_average' : 'mean_of_12_months');
        const ok = lf.value !== undefined && un.value !== undefined;
        if (!ok) return O(null, lf.why || un.why);
        if (s.m === '006') return O(lf.value, null, pub(lf) ? 'published_annual_average' : 'mean_of_12_months');
        if (s.m === '004') return O(un.value, null, pub(un) ? 'published_annual_average' : 'mean_of_12_months');
        return O((100 * un.value) / lf.value, null, 'rate_pct_100_x_unemployed_over_labor_force');
      }
      const rs = lausCounty(gid, '003'), lfs = lausCounty(gid, '006');
      const R = months(V, rs, y), L = months(V, lfs, y);
      if (s.m === '003' || s.m === '006') {
        if (!R.present && !L.present) return O(null, 'no_series_data');
        const fullL = L.present && L.vals.every((v) => v !== null);
        const fullR = R.present && R.vals.every((v) => v !== null) && fullL;
        if (s.m === '003') {
          if (fullR) { const num_ = R.vals.reduce((a, r, i) => a + (r / 100) * L.vals[i], 0); return O((100 * num_) / L.vals.reduce((a, b) => a + b, 0), null, 'labor_force_weighted_mean_of_12_monthly_rates'); }
          if (R.present) {
            const un13 = ann(V, lausCounty(gid, '004'), y), lf13 = ann(V, lfs, y);
            if (un13.value !== undefined && lf13.value !== undefined && lf13.value) return O((100 * un13.value) / lf13.value, null, 'rate_pct_100_x_unemployed_over_labor_force');
          }
          return O(null, 'source_month_missing');
        }
        if (fullL) return O(L.vals.reduce((a, b) => a + b, 0) / 12, null, 'mean_of_12_months');
        if (L.present) { const a = ann(V, lfs, y); return a.value !== undefined ? O(a.value, null, 'published_annual_average') : O(null, 'source_month_missing'); }
        return O(null, 'no_series_data');
      }
      const sid = lausCounty(gid, s.m); const c = months(V, sid, y);
      if (!c.present) return O(null, 'no_series_data');
      const a = ann(V, sid, y);
      return a.value !== undefined ? O(a.value, null, a.basis === 'published_annual_average' ? 'published_annual_average' : 'mean_of_12_months') : O(null, a.why || 'source_month_missing');
    }
    case 'ces_ann': {
      const ind = SUPER_BY_NAME[meas]; if (!ind) return O(null, 'unknown_supersector');
      const sid = has(V, cesNsa(ind)) ? cesNsa(ind) : cesSa(ind);
      const m = mean12(V, sid, y);
      return m.value === undefined ? O(null, m.why) : O(m.value * 1000, null, 'mean_of_12_months_x1000');
    }
    case 'ces_mon': {
      const mi = MONTHS.indexOf(meas); const d = V.get(cesSa('00000000')); const k = `${y}|M${pad2(mi + 1)}`;
      if (mi < 0 || !d || !d.has(k)) return O(null, 'no_origin_record');
      const v = d.get(k); return v === null ? O(null, 'source_value_not_published') : O(v * 1000, null, 'scale_x1000');
    }
    case 'jolts_ann': {
      const sid = has(V, joltsNsa(s.el)) ? joltsNsa(s.el) : joltsSa(s.el);
      const m = mean12(V, sid, y);
      return m.value === undefined ? O(null, m.why) : O(m.value, null, 'mean_of_12_monthly_rates');
    }
    case 'jolts_mon': {
      const mi = MONTHS.indexOf(meas); const d = V.get(joltsSa(s.el)); const k = `${y}|M${pad2(mi + 1)}`;
      if (mi < 0 || !d || !d.has(k)) return O(null, 'no_origin_record');
      const v = d.get(k); return v === null ? O(null, 'source_value_not_published') : O(v, null, null);
    }
    case 'oews': {
      const occ = OCC_BY_NAME[meas]; if (!occ) return O(null, 'unknown_occupation');
      const d = V.get(oewsSeries(occ, s.dt));
      if (!d) return O(null, 'no_origin_record');
      const k = [...d.keys()].find((kk) => kk.startsWith(`${y}|`));
      if (!k) return O(null, 'no_origin_record');
      const v = d.get(k); return v === null ? O(null, 'source_value_not_published') : O(v, null, null);
    }
    default: return O(null, 'no_rule');
  }
}

/** series fetch: all chunks of the universe, sequentially. -> { V: Map, status: Map(sid -> 'ok'|'missing'|'blocked'|'nf'), chunks: n } */
export async function fetchUniverse(counties, rec, log = () => {}) {
  const V = new Map(); const status = new Map(); const cs = chunks(seriesUniverse(counties), V2_MAX_SERIES);
  let i = 0;
  for (const c of cs) {
    const r = await postSeries(c, rec);
    i++;
    if (r.status === 'ok') { for (const [k, v] of parseSeries(r.body)) V.set(k, v); for (const sid of c) status.set(sid, 'ok'); }
    else for (const sid of c) status.set(sid, r.status === 'missing' ? 'missing' : r.status === 'blocked' ? 'blocked' : 'nf');
    if (i % 5 === 0) log(`bls: ${i}/${cs.length} chunks`);
  }
  return { V, status, chunks: cs.length };
}

/** every served row of the in-scope levels / years ends in exactly one recorder outcome. V / status come from fetchUniverse (or a fixture in the tests). */
export function verifyServed({ V, status, byLevel, idIn, meta, levels, years, rec }) {
  for (const level of levels.filter((l) => l === 'state' || l === 'county')) {
    const L = byLevel.get(level); if (!L) continue;
    for (const year of [...L.keys()].sort()) {
      if (years && !years.includes(String(year))) continue;
      for (const [id, rows] of L.get(year)) {
        if (!idIn.has(id)) continue;
        const decimals = meta.get(id)?.decimals ?? null;
        for (const r of rows) {
          const sids = needs(id, level, r.gid, r.meas);
          const sts = sids.map((x) => status.get(x));
          const blocked = sts.includes('missing') ? 'cache_miss_offline' : sts.includes('blocked') ? 'source_blocked' : null;
          if (blocked) { emit({ rec, id, level, year: String(year), r, decimals, origin: null, blocked }); continue; }
          const d = derive(V, id, level, r.gid, year, r.meas);
          const origin = { found: d.found, value: d.value, moe: null, directlyPublished: !d.transform, transform: d.transform, suppressByRule: null };
          emit({ rec, id, level, year: String(year), r, decimals, origin, root: d.why, request: `api.bls.gov publicAPI/v2 ${sids.join(' + ')} ${year}${r.meas ? ' ' + r.meas : ''}` });
        }
      }
    }
  }
}

export async function runBackend({ idIn, meta, byLevel, levels, years, rec, log }) {
  // the universe is fixed by the served counties of ALL years and ALL series of this backend, so a run narrowed by --years or --series reads the same requests from the cache
  const all = new Set();
  { const L = byLevel.get('county'); if (L) for (const [, Y] of L) for (const [id, rows] of Y) if (id in IDS) for (const r of rows) all.add(r.gid); }
  const { V, status, chunks: nChunks } = await fetchUniverse(all, rec, log);
  log(`bls: ${nChunks} POST requests of up to ${V2_MAX_SERIES} series x ${Y1 - Y0 + 1} years; ${V.size} series with data`);
  verifyServed({ V, status, byLevel, idIn, meta, levels, years, rec });
}

// ---------------------------------------------------------------- breadcrumb recipes (CONTRACT.md section 3)
const BLS_GEN = ['scripts/data-pull/workforce_jobs/bls/build_v1.py', 'scripts/data-pull/workforce_jobs/bls/series_plan.py', 'scripts/data-pull/workforce_jobs/bls/series_plan_v2.py', 'scripts/data-pull/workforce_jobs/bls/common.py'];
export function recipeFor(id, entry) {
  const s = IDS[id]; if (!s) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0;
  const base = {
    source: { system: SYSTEM, api: 'api.bls.gov/publicAPI/v2/timeseries/data', dataset: { laus_ann: 'LAUS', laus_mon: 'LAUS', ces_ann: 'CES', ces_mon: 'CES', jolts_ann: 'JOLTS', jolts_mon: 'JOLTS', oews: 'OEWS' }[s.k] },
    request: { template: 'POST https://api.bls.gov/publicAPI/v2/timeseries/data/ {"seriesid":[<=50 series ids],"startyear":"{first year}","endyear":"{last year}","annualaverage":true}', credential_param: 'registrationkey', note: 'the credential is read in-process by name and sent in the POST body only; 50 series and 17 years per query' },
    vintage: { rule: 'served year = the calendar year of the observation; BLS revises LAUS each March, so the fetch time is recorded' },
    geography: { levels: s.k.startsWith('laus') ? ['state', 'county'] : ['state'] },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'published_margin_or_none', fields: [], note: 'these BLS series publish no margin of error' },
    generator: BLS_GEN,
  };
  switch (s.k) {
    case 'laus_mon': return { ...base, selection: { series: `LAUCN{fips}0000000${s.m} / LAUST31000000000${s.m}`, measure: s.m === '003' ? 'unemployment rate (not seasonally adjusted)' : 'labor force (not seasonally adjusted)', period: 'monthly M01..M12' }, transform: { id: 'published_value', formula: 'the published monthly value; a month shown as - by BLS is served as null' } };
    case 'laus_ann': return { ...base, selection: { series: 'LAUCN{fips}0000000{003|004|005|006}, LAUST3100000000000{003|004|005|006}', measure: { '003': 'unemployment rate', '004': 'unemployed', '005': 'employed', '006': 'labor force' }[s.m], period: 'annual from 12 monthly values; M13 published annual average when a month is missing' }, transform: { id: 'other', formula: s.m === '003' ? 'state: 100 x unemployed / labor force (annual means); county: labor-force-weighted mean of the 12 monthly rates, or 100 x published annual unemployed / labor force when a month is missing' : 'mean of the 12 monthly levels, or the published annual average (M13) when a month is missing; rounded to a whole number' } };
    case 'ces_ann': return { ...base, selection: { series: 'SMU3100000{supersector}01 (not seasonally adjusted), SMS... when absent', supersectors: Object.values(CES_SUPER) }, transform: { id: 'scale_x1000', formula: 'mean of the 12 monthly values (thousands of jobs) x 1000' } };
    case 'ces_mon': return { ...base, selection: { series: 'SMS3100000' + '00000000' + '01', basis: 'seasonally adjusted total nonfarm' }, transform: { id: 'scale_x1000', formula: 'published monthly value (thousands) x 1000' } };
    case 'jolts_ann': return { ...base, selection: { series: `JTU000000310000000${s.el}R (not seasonally adjusted), JTS... when absent`, element: s.el }, transform: { id: 'other', formula: 'mean of the 12 monthly rates, rounded to 2 decimals (a descriptive average of monthly rates, not a BLS-published annual rate)' } };
    case 'jolts_mon': return { ...base, selection: { series: `JTS000000310000000${s.el}R`, element: s.el, basis: 'seasonally adjusted' }, transform: { id: 'published_value', formula: 'the published monthly seasonally adjusted rate' } };
    case 'oews': return { ...base, selection: { series: `OEUS3100000000000${'{occupation major group}'}${s.dt}`, datatype: s.dt === '01' ? 'employment' : 'annual median wage', groups: '22 SOC major groups plus all occupations' }, transform: { id: 'published_value', formula: 'the published annual estimate, rounded to a whole number' } };
    default: return null;
  }
}
