// source-verify / lib / backends / qwi.mjs   (Wave 1C)
// Census Quarterly Workforce Indicators (LEHD), api.census.gov/data/timeseries/qwi/{rh,sa,se}. State + county.
// Re-derives EVERY served QWI cell from the live quarterly responses, exhaustively (one call per dataset, group, year, quarter and level returns every
// county), using the annual rule of the series generator scripts/data-pull/workforce_jobs/lehd/qwi_build.py (and economics/qwi_race_workforce.py,
// qwi_industry_race.py, which apply the same rule to the 2015+ files):
//   * an annual value exists only when all four quarters are published: a value present and status flag not in {5, -1, -2, 11};
//   * stocks (employment, earnings, stable employment, new-hire earnings) = mean of the 4 quarters, flows (hires, separations, job gains / losses) = sum,
//     turnover = 100 x mean of the quarterly rates; counts that are means are rounded to whole numbers by the generator (verified within half a unit);
//   * a cell for which the API returned no record in any quarter is not enumerated (origin has no value).
// A served value for a year the origin cannot publish (a quarter flagged suppressed / not available, an incomplete year) is a MISMATCH, with the origin
// reason in root_cause. QWI publishes no margin of error, so none is compared. Never writes public/data, never applies a fix.
import { cachedGet } from '../cache.mjs';
import { compareCell, STATUS } from '../compare.mjs';

const API = 'https://api.census.gov/data/timeseries/qwi';
const KEY = { name: 'key', env: 'CENSUS_API_KEY' };
const PARAM_ORDER = ['race', 'ethnicity', 'sex', 'agegrp', 'education', 'industry', 'ownercode'];

/** served race group -> QWI (race, ethnicity): race alone x NON-Hispanic, except Hispanic = any race (qwi_pull.py RH_COMBOS) */
export const RACE_COMBOS = { all: ['A0', 'A0'], white: ['A1', 'A1'], black: ['A2', 'A1'], aian: ['A3', 'A1'], asian: ['A4', 'A1'], nhpi: ['A5', 'A1'], multiracial: ['A7', 'A1'], hispanic: ['A0', 'A2'] };
const SECTORS = { 'Agriculture, forestry, fishing': '11', 'Mining and extraction': '21', Utilities: '22', Construction: '23', Manufacturing: '31-33', 'Wholesale trade': '42', 'Retail trade': '44-45', 'Transportation and warehousing': '48-49', Information: '51', 'Finance and insurance': '52', 'Real estate': '53', 'Professional, scientific, technical services': '54', 'Management of companies': '55', 'Administrative and waste services': '56', 'Educational services': '61', 'Health care and social assistance': '62', 'Arts, entertainment, recreation': '71', 'Accommodation and food services': '72', 'Other services': '81', 'Public administration': '92' };
const SEX = { Male: '1', Female: '2' };
const AGE = { 'Ages 14 to 18': 'A01', 'Ages 19 to 21': 'A02', 'Ages 22 to 24': 'A03', 'Ages 25 to 34': 'A04', 'Ages 35 to 44': 'A05', 'Ages 45 to 54': 'A06', 'Ages 55 to 64': 'A07', 'Ages 65 to 99': 'A08' };
const EDU = { 'Less than high school': 'E1', 'High school or equivalent, no college': 'E2', 'Some college or associate degree': 'E3', "Bachelor's degree or advanced degree": 'E4', 'Education not available (workers aged 24 or younger)': 'E5' };

const RH_VARS = ['Emp', 'EmpS', 'EarnS', 'EarnHirNS', 'HirA', 'Sep', 'TurnOvrS', 'FrmJbGn', 'FrmJbLs'];
const TWO = ['Emp', 'EarnS'];
const SA_VARS = ['Emp', 'EarnS', 'HirA', 'Sep'];
const T = { mean: 'mean_of_4_quarters', sum: 'sum_of_4_quarters', rate100: 'mean_of_4_quarterly_turnover_x100', share: 'share_pct_race_mean_emp_over_all_race_mean_emp', annual12: 'mean_of_4_quarters_x12' };

// id -> { kind, v: API variable, how }
const BASE = { qwi_avg_employment: ['Emp', 'mean'], qwi_avg_monthly_earnings: ['EarnS', 'mean'], qwi_hires: ['HirA', 'sum'], qwi_separations: ['Sep', 'sum'], qwi_turnover_rate: ['TurnOvrS', 'rate100'], qwi_stable_employment: ['EmpS', 'mean'], qwi_new_hire_earnings: ['EarnHirNS', 'mean'], qwi_job_creation: ['FrmJbGn', 'sum'], qwi_job_destruction: ['FrmJbLs', 'sum'] };
const GROUPED = (dim) => ({ [`qwi_avg_employment_by_${dim}`]: ['Emp', 'mean'], [`qwi_avg_monthly_earnings_by_${dim}`]: ['EarnS', 'mean'], [`qwi_hires_by_${dim}`]: ['HirA', 'sum'], [`qwi_separations_by_${dim}`]: ['Sep', 'sum'] });
const SPECS = {};
for (const [id, [v, how]] of Object.entries(BASE)) SPECS[id] = { kind: 'base', v, how };
for (const [id, [v, how]] of Object.entries({ qwi_avg_employment_all_ownership: ['Emp', 'mean'], qwi_avg_monthly_earnings_all_ownership: ['EarnS', 'mean'] })) SPECS[id] = { kind: 'own', v, how };
for (const [id, [v, how]] of Object.entries({ qwi_avg_employment_by_industry: ['Emp', 'mean'], qwi_avg_monthly_earnings_by_industry: ['EarnS', 'mean'] })) SPECS[id] = { kind: 'ind', v, how };
for (const [dim, kind] of [['sex', 'sex'], ['age_group', 'age'], ['education', 'edu']]) for (const [id, [v, how]] of Object.entries(GROUPED(dim))) SPECS[id] = { kind, v, how };
SPECS.qwi_latest_quarter_employment = { kind: 'latest', v: 'Emp', how: 'quarter' };
// Wave 3A: the legacy "fold" ids labelled 2024 (geo_indicators_fold_workforce.json / fold_economics.json). No generator for them exists in the repo and the stat-apidata audit found them not reproducible
// from the API (EmpS instead of Emp, race alone any ethnicity, partial quarters, zero placeholders). They are checked against the CANONICAL definition of their label, the one the active generators
// use for the sibling series (race x non-Hispanic, private ownership, all industries; mean of the four quarters). A served value that is not that number is a MISMATCH with root cause
// legacy_fold_no_generator, never an excuse. `legacy: true` marks them for the report.
for (const [id, v, how] of [['qwi_employment_count_2024', 'Emp', 'mean'], ['qwi_monthly_earnings_2024', 'EarnS', 'mean'], ['qwi_employment_share_2024', 'Emp', 'share'], ['qwi.avg_employment', 'Emp', 'mean'], ['nea.qwi_avg_quarterly_earnings', 'EarnS', 'mean'], ['qwi.avg_annual_earnings', 'EarnS', 'annual12']]) SPECS[id] = { kind: 'base', v, how, legacy: true };
export const QWI_SERIES = Object.keys(SPECS);
export const QWI_SPECS = SPECS;   // id -> { kind, v, how }: read by lib/wave1c-recipe.mjs (breadcrumb recipes)

/** { spec, fetch: { ds, vars, params }, how, v } for a served row, or null when no QWI group matches its race / measure */
export function profileFor(id, row) {
  const s = SPECS[id]; if (!s) return null;
  const race = RACE_COMBOS[row.race];
  const mk = (ds, vars, params) => ({ spec: s, v: s.v, how: s.how, fetch: { ds, vars, params } });
  switch (s.kind) {
    case 'base': return race ? mk('rh', RH_VARS, { race: race[0], ethnicity: race[1], industry: '00', ownercode: 'A05' }) : null;
    case 'latest': return race ? mk('rh', ['Emp'], { race: race[0], ethnicity: race[1], industry: '00', ownercode: 'A05' }) : null;
    case 'own': return race ? mk('rh', TWO, { race: race[0], ethnicity: race[1], industry: '00', ownercode: 'A00' }) : null;
    case 'ind': return race && SECTORS[row.meas] ? mk('rh', TWO, { race: race[0], ethnicity: race[1], industry: SECTORS[row.meas], ownercode: 'A05' }) : null;
    case 'sex': return SEX[row.meas] && row.race === 'all' ? mk('sa', SA_VARS, { sex: SEX[row.meas], agegrp: 'A00', education: 'E0', industry: '00', ownercode: 'A05' }) : null;
    case 'age': return AGE[row.meas] && row.race === 'all' ? mk('sa', SA_VARS, { sex: '0', agegrp: AGE[row.meas], education: 'E0', industry: '00', ownercode: 'A05' }) : null;
    case 'edu': return EDU[row.meas] && row.race === 'all' ? mk('se', SA_VARS, { sex: '0', education: EDU[row.meas], industry: '00', ownercode: 'A05' }) : null;
    default: return null;
  }
}

/** credential-free request URL (the key is appended by the cache layer to the outgoing request only) */
export function requestUrl(f, level, year, quarter) {
  const get = f.vars.flatMap((v) => [v, 's' + v]).join(',');
  const geo = level === 'state' ? 'for=state:31' : 'for=county:*&in=state:31';
  const ps = PARAM_ORDER.filter((k) => f.params[k] !== undefined).map((k) => `${k}=${f.params[k]}`).join('&');
  return `${API}/${f.ds}?get=${get}&${geo}&year=${year}&quarter=${quarter}&${ps}`;
}

const BAD = new Set(['5', '-1', '-2', '11']);
/** annual value from four quarters. qs = { 1..4: { VAR: [value|null, flag|null] } | null }. -> { status: 'none'|'supp'|'ok', value, why, flags } */
export function annual(qs, v, how) {
  const got = [1, 2, 3, 4].map((q) => qs[q]);
  if (!got.some((g) => g && v in g)) return { status: 'none', value: null, why: 'no_origin_record', flags: '' };
  const vals = [], flags = [];
  for (const g of got) { const [x, f] = g && v in g ? g[v] : [null, null]; vals.push(x); flags.push(f ?? '-'); }
  const fstr = flags.join('');
  if (vals.some((x) => x === null || x === undefined) || flags.some((f) => BAD.has(f) || f === '-')) {
    const why = flags.includes('5') ? 'quarter_suppressed_flag_5' : flags.some((f) => f === '-1' || f === '-2' || f === '11') ? 'quarter_not_available' : 'incomplete_year';
    return { status: 'supp', value: null, why, flags: fstr };
  }
  const sum = vals.reduce((a, b) => a + b, 0);
  const value = how === 'sum' ? sum : how === 'rate100' ? (100 * sum) / 4 : how === 'annual12' ? 3 * sum : sum / 4;   // annual12: 12 x the mean of the 4 quarterly monthly-earnings values
  return { status: 'ok', value, why: null, flags: fstr };
}

/** one latest-quarter value (qwi_latest_quarter_employment): the published quarterly value itself */
export function quarterValue(q1, v) {
  if (!q1 || !(v in q1)) return { status: 'none', value: null, why: 'no_origin_record', flags: '' };
  const [x, f] = q1[v];
  if (x === null || x === undefined || f === null || f === undefined || BAD.has(f)) return { status: 'supp', value: null, why: f === '5' ? 'quarter_suppressed_flag_5' : 'quarter_not_available', flags: String(f ?? '-') };
  return { status: 'ok', value: x, why: null, flags: String(f) };
}

const numOf = (x) => { if (x === null || x === undefined || x === '') return null; const n = Number(x); return Number.isNaN(n) || n <= -222222222 ? null : n; };
/** API array-of-arrays -> Map(gid -> { VAR: [value, flag] }) */
export function parseTable(body, level, vars) {
  const m = new Map();
  if (!Array.isArray(body) || body.length < 2) return m;
  const h = body[0];
  const ix = Object.fromEntries(h.map((c, i) => [c, i]));
  for (const r of body.slice(1)) {
    const gid = level === 'state' ? '31' : '31' + r[ix.county];
    const o = {};
    for (const v of vars) if (v in ix) o[v] = [numOf(r[ix[v]]), r[ix['s' + v]] ?? null];
    m.set(gid, o);
  }
  return m;
}

/** the live / cached getter: req = { fetch, level, year, quarter } -> { rows: Map } | { nf: true } | { missing: true } */
export function makeGetter({ rec } = {}) {
  return async (req) => {
    const url = requestUrl(req.fetch, req.level, req.year, req.quarter);
    const r = await cachedGet({ source: 'census', vintage: 'timeseries', url, keyParam: KEY });
    rec?.noteOrigin('census-qwi', 'timeseries/qwi/' + req.fetch.ds, 'timeseries', r.fetched_at, r.from);
    if (r.status === 'missing') return { missing: true };
    if (r.status !== 'ok' || !r.body) return { nf: true };
    return { rows: parseTable(r.body, req.level, req.fetch.vars) };
  };
}

/**
 * served = [{ id, level, year, rows: [{ gid, race, meas, value, s, why, moe }] }]; getter(req) as above; meta: Map(id -> { decimals }).
 * Every served row ends in exactly one status through rec.cell / rec.unverifiableCell.
 */
export async function verifyServed({ served, getter, rec, meta = new Map(), concurrency = 4 }) {
  const memo = new Map();
  const keyOf = (fetch, level, year, quarter) => `${fetch.ds}|${JSON.stringify(fetch.params)}|${fetch.vars.join(',')}|${level}|${year}|${quarter}`;
  // prefetch every distinct request of this batch with a few in flight (the cache layer's cross-process throttle still caps the live rate)
  const todo = new Map();
  for (const grp of served) for (const r of grp.rows) {
    const prof = profileFor(grp.id, r); if (!prof) continue;
    for (const p of prof.how === 'share' ? [prof, profileFor(grp.id, { ...r, race: 'all' })] : [prof]) for (const q of p.how === 'quarter' ? [1] : [1, 2, 3, 4]) { const k = keyOf(p.fetch, grp.level, Number(grp.year), q); if (!todo.has(k)) todo.set(k, { fetch: p.fetch, level: grp.level, year: Number(grp.year), quarter: q }); }
  }
  { const jobs = [...todo.entries()]; let i = 0;
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, async () => { for (;;) { const j = jobs[i++]; if (!j) return; memo.set(j[0], await getter(j[1])); } })); }
  const table = async (fetch, level, year, quarter) => {
    const k = keyOf(fetch, level, year, quarter);
    if (!memo.has(k)) memo.set(k, await getter({ fetch, level, year, quarter }));
    return memo.get(k);
  };
  for (const grp of served) {
    const { id, level, year } = grp;
    const decimals = meta.get(id)?.decimals ?? null;
    for (const r of grp.rows) {
      const prof = profileFor(id, r);
      if (!prof) { rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
      const yr = Number(year);
      const quarters = prof.how === 'quarter' ? [1] : [1, 2, 3, 4];
      const qs = {}; let missing = false;
      for (const q of quarters) {
        const t = await table(prof.fetch, level, yr, q);
        if (t.missing) { missing = true; break; }
        qs[q] = t.rows ? t.rows.get(r.gid) ?? null : null;
      }
      if (missing) { rec.unverifiableCell({ id, level, year, served: r, reason: 'cache_miss_offline' }); continue; }
      let a;
      if (prof.how === 'share') {   // 100 x (mean Emp of the race group) / (mean Emp of all races) of the same geography: both annual values must exist
        const pAll = profileFor(id, { ...r, race: 'all' }); const qa = {};
        for (const q of quarters) { const t = await table(pAll.fetch, level, yr, q); if (t.missing) { missing = true; break; } qa[q] = t.rows ? t.rows.get(r.gid) ?? null : null; }
        if (missing) { rec.unverifiableCell({ id, level, year, served: r, reason: 'cache_miss_offline' }); continue; }
        const g = annual(qs, prof.v, 'mean'); const all = annual(qa, prof.v, 'mean');
        a = g.status === 'ok' && all.status === 'ok' && all.value > 0 ? { status: 'ok', value: (100 * g.value) / all.value, why: null, flags: g.flags } : { status: g.status === 'ok' ? 'supp' : g.status, value: null, why: g.status === 'ok' ? 'all_race_total_unavailable' : g.why, flags: g.flags };
      } else a = prof.how === 'quarter' ? quarterValue(qs[1], prof.v) : annual(qs, prof.v, prof.how);
      const direct = prof.how === 'quarter';
      const origin = { found: a.status === 'ok', value: a.value, moe: null, directlyPublished: direct, transform: direct ? null : T[prof.how], suppressByRule: null };
      const res = compareCell({ served: { value: r.value, suppressed: r.s > 0, reason: r.why, moe: null, decimals }, origin });
      const request = `api.census.gov qwi/${prof.fetch.ds} ${JSON.stringify(prof.fetch.params)} year=${year} level=${level} geo=${r.gid} var=${prof.v}${a.flags ? ' flags=' + a.flags : ''}`;
      rec.cell({ id, level, year, gid: r.gid, race: r.race, served: r, res, origin, request, diag: res.status === STATUS.MISMATCH ? { root_cause: a.why || (prof.spec.legacy ? 'legacy_fold_no_generator' : res.sub), severity: null, note: (r.meas ? `measure=${r.meas}` : '') + (prof.spec.legacy ? ' legacy 2024 fold: no generator in the repo, checked against the canonical definition' : '') } : null });
    }
  }
}
