// source-verify / lib / backends / scorecard.mjs   (Wave 3A)
// College Scorecard API checker (api.data.gov/ed/collegescorecard/v1/schools.json, key DATA_GOV_API_KEY read in-process by name by lib/cache.mjs, sent as an X-Api-Key header, never in a URL).
// Interface (see wave3a.mjs): ids(manifest), run(ctx), recipeFor(id, entry). ctx = { servedByLevel, ids, manifest, levels, years, rec, log, detail, hooks? }.
//
// TWO GENERATORS, ONE API
//   * nea_edu_scorecard_completion_rate_4yr_pct_cohort_weighted (state + county) is built by scripts/data-pull/justice/08_college_scorecard.py FROM THIS SAME API (year prefix = served year).
//     Ported rules: institution rows with a published rate AND cohort; cohort < 30 -> institution left out of the pools; county = Census geocoder (lat/lon, Public_AR_Current, Counties layer)
//     of the institution, state 31 for every institution that has a county; pooled value = round(sum(rate x cohort) / sum(cohort) x 100, 1); a pool with cohort < 30 is suppressed (no row).
//     Race groups white black hispanic asian aian nhpi (2ormore -> multiracial); all = the *_150nt fields. The re-derivation is exact only while the API still serves what it served at pull time
//     (the API answers with its CURRENT release for every year prefix, nothing in the response dates a release): a difference is reported as a mismatch, never absorbed.
//   * the 12 repayment-rate series and the cohort default rate (state, county, place, zcta) are built by scripts/data-pull/education/highered/scorecard_ne.py FROM THE BULK MERGED FILES.
//     The API carries the same columns (data dictionary names below), year prefix = START year of MERGED<yyyy>_<yy>_PP. Ported rules: institution rate x count -> numerator = round(rate x count)
//     (Python round, half to even), denominator = count (count <= 0 or rate missing: not in the pool); every institution is placed with the IPEDS HD row of the file year (fallback: the latest HD
//     year it appears in): state 31, county = HD COUNTYCD (31xxx only; the Ohio code of HD2010 repaired), place = HD CITY by exact name to geo_place_bridge, ZCTA = HD ZIP5 when a current NE ZCTA;
//     institutions with no HD row at all (Scorecard-only ids) take county from HD institutions of the same ZIP, else the same city, with the ZIP / city of the API record; rate = round(100 x sum num /
//     sum den, 2); a pooled denominator under 100 is suppressed (low_n, no row); default rate from the 2022_23 vintage is exactly 0.0 for everyone (payment pause) and is staged suppressed, not pooled.
//   DOCUMENTED DIFFERENCES (reported, never hidden)
//     1. The API publishes CURRENTLY OPERATING institutions only (school.state=NE answers 40; `school.operating=0` answers none). The bulk files hold every institution of each vintage, closed ones
//        included, and the served pools include them. A served pool whose institutions are not all in the API cannot be re-derived: the cell is UNVERIFIABLE (origin_not_published), with the share of its
//        institutions that the API reproduces exactly kept in the detail. The served institution rows (public/data/education_entities/highered_scorecard_institution_*.json) are read ONLY to name the
//        institutions of a pool (membership), never as an origin value: an institution present in both must agree with the API (num, den) or the cell is a MISMATCH; an API institution that the served
//        pool lacks is a MISMATCH. Without that file the weaker test is used: API pool no larger than the served pool (num <= num, den < den) else MISMATCH.
//     2. The API releases the whole history at once (current release); the bulk zip of the generator is the 11022026 release. A value that changed between releases shows up as a mismatch.
// Never writes public/data, shards, fixes.json or a manifest. Requests: one per year (40 institutions fit one page of 100) + one Census geocoder request per institution (completion series).
import fs from 'node:fs';
import path from 'node:path';
import { cachedGet } from '../cache.mjs';
import { compareCell, STATUS } from '../compare.mjs';
import { PUBLIC_DATA } from '../paths.mjs';
import { IPEDS_DIR, zipRowsOf, loadHd, siteGeo, makePlacer } from './ipeds.mjs';

export const SYSTEM = 'ed-college-scorecard';
export const SOURCE = 'scorecard';
export const API = 'https://api.data.gov/ed/collegescorecard/v1/schools.json';
export const KEY_HEADER = { name: 'X-Api-Key', env: 'DATA_GOV_API_KEY' };
export const GAP_MS = 1000;
export const PER_PAGE = 100;
export const MIN_DEN = 100;
export const MIN_COHORT = 30;
export const HANDLED_LEVELS = ['state', 'county', 'place', 'zcta'];
export const ENTITY_FILE_RX = /^highered_scorecard_institution_.*\.json$/;
const GEOCODER = 'https://geocoding.geo.census.gov/geocoder/geographies/coordinates';
const BASE_FIELDS = ['id', 'school.name', 'school.city', 'school.zip', 'location.lat', 'location.lon'];

const P3 = 'repayment.3_yr_repayment.';
/** series id -> API field of the rate and of its count (bulk column in `bulk`); the API names come from the Scorecard data dictionary and were read off a live NE record */
export const POOLED = {
  nea_edu_scorecard_repayment_rate_3yr_pct: { rate: 'repayment.repayment_cohort.3_year_declining_balance', n: P3 + 'overall', bulk: 'RPY_3YR_RT / RPY_3YR_N' },
  nea_edu_scorecard_repayment_rate_3yr_lo_inc_pct: { rate: P3 + 'income.0_30000', n: P3 + 'low_income', bulk: 'LO_INC_RPY_3YR_RT / LO_INC_RPY_3YR_N' },
  nea_edu_scorecard_repayment_rate_3yr_md_inc_pct: { rate: P3 + 'income.30000_75000', n: P3 + 'middle_income', bulk: 'MD_INC_RPY_3YR_RT / MD_INC_RPY_3YR_N' },
  nea_edu_scorecard_repayment_rate_3yr_hi_inc_pct: { rate: P3 + 'income.greater_than_75000', n: P3 + 'high_income', bulk: 'HI_INC_RPY_3YR_RT / HI_INC_RPY_3YR_N' },
  nea_edu_scorecard_repayment_rate_3yr_dependent_pct: { rate: P3 + 'dependent_students_rate', n: P3 + 'dependent_students', bulk: 'DEP_RPY_3YR_RT / DEP_RPY_3YR_N' },
  nea_edu_scorecard_repayment_rate_3yr_independent_pct: { rate: P3 + 'independent_students_rate', n: P3 + 'independent_students', bulk: 'IND_RPY_3YR_RT / IND_RPY_3YR_N' },
  nea_edu_scorecard_repayment_rate_3yr_pell_pct: { rate: P3 + 'pell_grant_rate', n: P3 + 'pell_grant', bulk: 'PELL_RPY_3YR_RT / PELL_RPY_3YR_N' },
  nea_edu_scorecard_repayment_rate_3yr_nopell_pct: { rate: P3 + 'no_pell_grant_rate', n: P3 + 'no_pell_grant', bulk: 'NOPELL_RPY_3YR_RT / NOPELL_RPY_3YR_N' },
  nea_edu_scorecard_repayment_rate_3yr_female_pct: { rate: P3 + 'female_students_rate', n: P3 + 'female_students', bulk: 'FEMALE_RPY_3YR_RT / FEMALE_RPY_3YR_N' },
  nea_edu_scorecard_repayment_rate_3yr_male_pct: { rate: P3 + 'male_students_rate', n: P3 + 'male_students', bulk: 'MALE_RPY_3YR_RT / MALE_RPY_3YR_N' },
  nea_edu_scorecard_repayment_rate_3yr_firstgen_pct: { rate: P3 + 'first_generation_students_rate', n: P3 + 'first_generation_students', bulk: 'FIRSTGEN_RPY_3YR_RT / FIRSTGEN_RPY_3YR_N' },
  nea_edu_scorecard_repayment_rate_3yr_notfirstgen_pct: { rate: P3 + 'non_first_generation_students_rate', n: P3 + 'non_first_generation_students', bulk: 'NOTFIRSTGEN_RPY_3YR_RT / NOTFIRSTGEN_RPY_3YR_N' },
  nea_edu_scorecard_cohort_default_rate_3yr_pct: { rate: 'repayment.3_yr_default_rate', n: 'repayment.3_yr_default_rate_denom', bulk: 'CDR3 / CDR3_DENOM', pauseFrom: 2022 },
};
export const COMPLETION_RACES = [['white', 'white'], ['black', 'black'], ['hispanic', 'hispanic'], ['asian', 'asian'], ['aian', 'aian'], ['nhpi', 'nhpi'], ['2ormore', 'multiracial']];
/** completion series id -> level of institution (08_college_scorecard.py: 4yr / less_than_4yr) */
export const COMPLETION = {
  nea_edu_scorecard_completion_rate_4yr_pct_cohort_weighted: { lvl: '4yr', lt: '' },
  nea_edu_scorecard_completion_rate_less_than_4yr_pct_cohort_weighted: { lvl: 'less_than_4yr', lt: 'less_than_' },
};
export const specOf = (id) => (POOLED[id] ? { kind: 'pooled', ...POOLED[id] } : COMPLETION[id] ? { kind: 'completion', ...COMPLETION[id] } : null);

const isScorecardSystem = (s) => s === SYSTEM || /College Scorecard/i.test(String(s || ''));
/** claimed series: nea_edu_scorecard_* with a College Scorecard origin (system 'ed-college-scorecard' or a system string naming the College Scorecard); 'unclassified' ones are nobody's */
export const ids = (manifest) => Object.keys(manifest).filter((id) => /^nea_edu_scorecard_/.test(id) && isScorecardSystem(manifest[id]?.origin?.system) && (!manifest[id]?.origin?.backend || manifest[id].origin.backend === 'scorecard'));

// ---------------------------------------------------------------- arithmetic (Python round semantics)
/** Python round(x, d): correctly rounded decimal of the binary value, an exact tie goes to the even digit (JS toFixed would round it up) */
export function pyRound(x, d = 0) {
  if (!Number.isFinite(x)) return x;
  const neg = x < 0; const a = Math.abs(x);
  const s = a.toFixed(Math.min(100, d + 25)); const dot = s.indexOf('.');
  const keep = s.slice(0, dot + 1 + d).replace(/\.$/, ''); const rest = s.slice(dot + 1 + d);
  let out;
  if (/^50*$/.test(rest)) { const last = Number(keep.slice(-1)); out = last % 2 === 0 ? Number(keep) : Number(keep) + 10 ** -d; }
  else out = Number(a.toFixed(d));
  out = Number(out.toFixed(d));
  return neg ? -out : out;
}

// ---------------------------------------------------------------- request building and fetching
export const completionFields = (year, lt) => [...COMPLETION_RACES.flatMap(([k]) => [`${year}.completion.completion_rate_${lt}4yr_150_${k}`, `${year}.completion.completion_cohort_${lt}4yr_150_${k}`]),
  ...(lt === '' ? [`${year}.completion.completion_rate_4yr_150nt`, `${year}.completion.completion_cohort_4yr_150nt`] : [])];
export const pooledFields = (year, spec) => [`${year}.${spec.rate}`, `${year}.${spec.n}`];
export const schoolsUrl = (fields, page) => `${API}?school.state=NE&per_page=${PER_PAGE}&page=${page}&fields=${fields.join(',')}`;
export const geocodeUrl = (lon, lat) => `${GEOCODER}?x=${lon}&y=${lat}&benchmark=Public_AR_Current&vintage=Current_Current&layers=Counties&format=json`;

/** all NE institutions for one year prefix: { status: 'ok'|'nf'|'missing'|'blocked', rows, requests } */
export async function fetchYear(year, fields, rec = null) {
  const rows = []; let requests = 0;
  for (let page = 0; ; page++) {
    const r = await cachedGet({ source: SOURCE, vintage: String(year), url: schoolsUrl(fields, page), keyHeader: KEY_HEADER, gapMs: GAP_MS });
    requests++;
    if (r.status !== 'ok' || !r.body || !Array.isArray(r.body.results)) return { status: r.status === 'ok' ? 'nf' : r.status, rows: [], requests };
    rec?.noteOrigin(SYSTEM, 'College Scorecard API schools.json (school.state=NE)', year, r.fetched_at, r.from);
    rows.push(...r.body.results);
    const total = Number(r.body.metadata?.total ?? rows.length);
    if (!r.body.results.length || rows.length >= total) break;
  }
  return { status: 'ok', rows, requests };
}
/** county FIPS (31xxx) of an institution from the Census geocoder, like 08_college_scorecard.py; { status, county } */
export async function geocodeCounty(lon, lat) {
  const r = await cachedGet({ source: 'geocoder', vintage: 'Current_Current', url: geocodeUrl(lon, lat), gapMs: 500 });
  if (r.status !== 'ok') return { status: r.status, county: null };
  try { const c = r.body.result.geographies.Counties[0]; return { status: 'ok', county: c.STATE + c.COUNTY }; } catch { return { status: 'ok', county: null }; }
}

// ---------------------------------------------------------------- pooled series: institution pools by geography
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** unit -> { num, den } of the institutions of one year that enter the pool of `spec` (rate and count present, count > 0; default rate of the payment-pause vintages is staged suppressed) */
export function apiInstitutions(rows, spec, year) {
  const out = new Map();
  for (const r of rows) {
    const rate = num(r[`${year}.${spec.rate}`]); const n = num(r[`${year}.${spec.n}`]);
    if (rate === null || n === null || n <= 0) continue;
    if (spec.pauseFrom && year >= spec.pauseFrom) continue;
    out.set(String(r.id), { num: pyRound(rate * n, 0), den: Math.trunc(n), city: r['school.city'] ?? null, zip: String(r['school.zip'] ?? '').slice(0, 5) });
  }
  return out;
}
/** Map(`${level}|${gid}`) -> { num, den, units: Map(unit -> { num, den }) } */
export function poolByGeo(units, year, place) {
  const pools = new Map();
  for (const [u, v] of units) {
    for (const [level, gid] of place(u, year, v)) {
      const k = `${level}|${gid}`; let p = pools.get(k);
      if (!p) pools.set(k, (p = { num: 0, den: 0, units: new Map(), seen: false }));
      p.num += v.num; p.den += v.den; p.units.set(u, { num: v.num, den: v.den });
    }
  }
  return pools;
}
/** placement: HD (generator rule) with the Scorecard-only pseudo-id rule; `hd` is Map(year -> Map(unit -> { city, zip, county })) */
export function makePlace(hd, geo) {
  const placer = makePlacer(hd, geo);
  return (unit, year, hint = {}) => {
    const g = placer(unit, year);
    if (g.length) return g;
    const z = String(hint.zip ?? '').slice(0, 5); const cty = String(hint.city ?? '').trim().toLowerCase();
    const Y = [...(hd.get(year)?.values() ?? [])];
    let cands = Y.filter((a) => a.zip === z).map((a) => a.county);
    if (!cands.length) cands = Y.filter((a) => String(a.city ?? '').trim().toLowerCase() === cty).map((a) => a.county);
    const cnt = new Map(); for (const c of cands) cnt.set(c, (cnt.get(c) || 0) + 1);
    let county = null, best = 0; for (const [c, n] of cnt) if (n > best) { best = n; county = c; }
    const out = [['state', '31']];
    if (county && String(county).startsWith('31')) out.push(['county', county]);
    const p = geo.place.get(cty); if (p) out.push(['place', p]);
    if (geo.zctas.has(z)) out.push(['zcta', z]);
    return out;
  };
}
/** the served institution rows of the pooled series: Map(`${id}|${year}`) -> [{ unit, num, den, city, zip }] (membership of a pool only) */
export function loadEntityRows(dir = path.join(PUBLIC_DATA, 'education_entities')) {
  const out = new Map(); let files = [];
  try { files = fs.readdirSync(dir).filter((f) => ENTITY_FILE_RX.test(f)); } catch { return null; }
  if (!files.length) return null;
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, '')); const rows = Array.isArray(j) ? j : j.rows ?? [];
    for (const r of rows) {
      if (!POOLED[r.indicator_id] || typeof r.numerator !== 'number' || typeof r.denominator !== 'number' || !(r.denominator > 0)) continue;
      const k = `${r.indicator_id}|${r.year}`; (out.get(k) ?? out.set(k, []).get(k)).push({ unit: String(r.geography_id), num: r.numerator, den: r.denominator, city: r.city ?? null, zip: r.zip ?? null });
    }
  }
  return out;
}

const MM = (sub, extra = {}) => ({ status: STATUS.MISMATCH, sub, absDiff: extra.absDiff ?? null, relDiff: extra.relDiff ?? null, rounded: false, moe: null });
/**
 * Judge one served pooled cell. Returns { unverifiable: reason, note } | { res, origin, request, diag, kind }.
 *   served: { value, s, why, ex: { numerator, denominator } }   api: pool of the API for the same geography (or undefined)   members: served institution rows placed in the same geography (or null)
 */
export function judgePooled({ r, decimals, api, members, apiUnitsAll, level, gid, year, id }) {
  const ex = r.ex || {}; const sn = ex.numerator, sd = ex.denominator; const hasNum = typeof sn === 'number' && typeof sd === 'number' && sd > 0;
  const req = `${API}?school.state=NE&fields=${year}.${POOLED[id].rate},${year}.${POOLED[id].n} pooled over ${level} ${gid} (${POOLED[id].bulk})`;
  const served = { value: r.value, suppressed: r.s > 0, reason: r.why, moe: null, decimals };
  if (typeof r.value === 'number' && hasNum && Math.abs(pyRound((100 * sn) / sd, 2) - r.value) > 1e-9) {
    return { kind: 'internal', res: MM('value_not_numerator_over_denominator'), origin: { value: pyRound((100 * sn) / sd, 2) }, request: req, diag: { root_cause: 'value_not_numerator_over_denominator', note: `served numerator ${sn} / denominator ${sd}` } };
  }
  const apiVal = api && api.den > 0 ? pyRound((100 * api.num) / api.den, 2) : null;
  if (api && hasNum && api.num === sn && api.den === sd) {
    if (typeof r.value === 'number' && api.den < MIN_DEN) return { kind: 'rule', res: MM('served_value_with_denominator_under_100'), origin: { value: apiVal }, request: req, diag: { root_cause: 'served_value_with_denominator_under_100', note: `pooled denominator ${api.den}` } };
    const origin = { found: true, value: apiVal, directlyPublished: false, transform: 'pooled_from_counts_pct', suppressByRule: api.den < MIN_DEN ? 'low_n' : null };
    return { kind: 'exact', res: compareCell({ served, origin, backend: 'scorecard' }), origin, request: req };
  }
  // the served pool is not what the API alone reproduces: name the institutions
  if (members) {
    const apiU = api ? api.units : new Map(); const conflicts = []; const onlyApi = []; let onlyEntDen = 0; let onlyEnt = 0; let both = 0, bothDen = 0;
    for (const m of members) {
      const a = apiU.get(m.unit);
      if (!a) { if (!apiUnitsAll.has(m.unit)) { onlyEnt++; onlyEntDen += m.den; } else conflicts.push({ unit: m.unit, served: [m.num, m.den], api: 'the API institution is placed in another geography' }); continue; }
      both++; bothDen += m.den;
      if (a.num !== m.num || a.den !== m.den) conflicts.push({ unit: m.unit, served: [m.num, m.den], api: [a.num, a.den] });
    }
    const memberUnits = new Set(members.map((m) => m.unit));
    for (const [u, a] of apiU) if (!memberUnits.has(u)) onlyApi.push({ unit: u, api: [a.num, a.den] });
    if (conflicts.length) return { kind: 'conflict', res: MM('institution_value_differs_from_api'), origin: { value: apiVal }, request: req, diag: { root_cause: 'institution_value_differs_from_api', note: JSON.stringify(conflicts.slice(0, 5)) }, conflicts };
    if (onlyApi.length) return { kind: 'api_extra', res: MM('origin_institution_absent_from_served_pool'), origin: { value: apiVal }, request: req, diag: { root_cause: 'origin_institution_absent_from_served_pool', note: JSON.stringify(onlyApi.slice(0, 5)) } };
    const memSum = members.reduce((t, m) => [t[0] + m.num, t[1] + m.den], [0, 0]);
    if (hasNum && (memSum[0] !== sn || memSum[1] !== sd)) return { kind: 'members_differ', res: MM('served_pool_not_sum_of_institution_rows'), origin: { value: apiVal }, request: req, diag: { root_cause: 'served_pool_not_sum_of_institution_rows', note: `institution rows sum to ${memSum[0]} / ${memSum[1]}, the served cell says ${sn} / ${sd}` } };
    if (onlyEnt > 0) return { kind: 'partial', unverifiable: 'origin_not_published', verifiedInstitutions: both, absentInstitutions: onlyEnt, verifiedDen: bothDen, absentDen: onlyEntDen };
    return { kind: 'unexplained', res: MM('value_differs'), origin: { value: apiVal }, request: req, diag: { root_cause: 'value_differs', note: 'all institutions agree with the API but the pool does not' } };
  }
  // no served institution rows to read the membership from: API pool must be a subset of the served pool
  if (!api) return { kind: 'partial', unverifiable: 'origin_not_published', verifiedInstitutions: 0, absentInstitutions: null };
  if (hasNum && api.den < sd && api.num <= sn) return { kind: 'partial', unverifiable: 'origin_not_published', verifiedInstitutions: api.units.size, absentInstitutions: null };
  return { kind: 'unexplained', res: MM('value_differs'), origin: { value: apiVal }, request: req, diag: { root_cause: 'api_pool_not_a_subset_of_served_pool', note: `API pool ${api.num} / ${api.den}, served ${sn} / ${sd}` } };
}

// ---------------------------------------------------------------- completion series: pools exactly as 08_college_scorecard.py
/** index Map(`${level}|${gid}|${race}`) -> { value, sc, sw } for one year prefix; counties: Map(unit -> county fips|null) */
export function completionIndex(rows, year, cfg, counties) {
  const agg = new Map();
  const add = (level, gid, slug, rate, coh) => { const k = `${level}|${gid}|${slug}`; const a = agg.get(k) ?? agg.set(k, { sw: 0, sc: 0, n: 0 }).get(k); a.sw += rate * coh; a.sc += coh; a.n++; };
  const races = [...COMPLETION_RACES.map(([k, slug]) => [k, slug]), ...(cfg.lt === '' ? [['nt', 'all']] : [])];
  for (const r of rows) {
    const county = counties.get(String(r.id)) ?? null;
    for (const [k, slug] of races) {
      const rate = num(k === 'nt' ? r[`${year}.completion.completion_rate_4yr_150nt`] : r[`${year}.completion.completion_rate_${cfg.lt}4yr_150_${k}`]);
      const coh = num(k === 'nt' ? r[`${year}.completion.completion_cohort_4yr_150nt`] : r[`${year}.completion.completion_cohort_${cfg.lt}4yr_150_${k}`]);
      if (rate === null || coh === null) continue;
      if (coh < MIN_COHORT) continue;
      if (county) { add('county', county, slug, rate, coh); add('state', '31', slug, rate, coh); }
    }
  }
  const out = new Map();
  for (const [k, a] of agg) { if (!a.sc) continue; out.set(k, { value: pyRound((a.sw / a.sc) * 100, 1), sc: a.sc, sw: a.sw, n: a.n, seen: false }); }
  return out;
}
export function judgeCompletion({ r, decimals, entry, year, level, gid, id }) {
  const req = `${API}?school.state=NE&fields=${year}.completion.* (${level} ${gid} ${r.race}), cohort-weighted mean of institution rates, Census geocoder county`;
  const served = { value: r.value, suppressed: r.s > 0, reason: r.why, moe: null, decimals };
  if (!entry) return { res: compareCell({ served, origin: { found: false, value: null }, backend: 'scorecard' }), origin: { value: null }, request: req, diag: 'value_without_origin_row' };
  entry.seen = true;
  if (entry.sc < MIN_COHORT && typeof r.value === 'number') return { res: MM('served_value_cohort_under_30'), origin: { value: entry.value }, request: req, diag: 'served_value_cohort_under_30' };
  const origin = { found: true, value: entry.value, directlyPublished: false, transform: 'cohort_weighted_mean_pct' };
  return { res: compareCell({ served, origin, backend: 'scorecard' }), origin, request: req, diag: null };
}

// ---------------------------------------------------------------- the run
const REASON_OF_STATUS = { missing: 'cache_miss_offline', blocked: 'source_blocked', nf: 'origin_not_published' };
const tallyOf = () => ({ cells: 0, exact: 0, partial: 0, conflict: 0, other_mismatch: 0, no_origin: 0, unverifiable_status: 0, partial_verified_institutions: 0, partial_absent_institutions: 0 });

export async function run({ servedByLevel, ids: mineIds, manifest, levels, years, rec, log = () => {}, detail = {}, hooks = {} }) {
  const mine = new Set(mineIds); const lv = levels.filter((l) => HANDLED_LEVELS.includes(l));
  // 1. what is served in scope: the fields each year needs
  const need = new Map();   // year -> { fields: Set, pooled: Set(id), completion: Set(id) }
  for (const level of levels) {
    const L = servedByLevel.get(level); if (!L) continue;
    for (const [year, M] of L) {
      if (years && !years.includes(String(year))) continue;
      for (const id of M.keys()) {
        if (!mine.has(id)) continue; const spec = specOf(id); if (!spec || !HANDLED_LEVELS.includes(level)) continue;
        const n = need.get(year) ?? need.set(year, { fields: new Set(), pooled: new Set(), completion: new Set() }).get(year);
        if (spec.kind === 'pooled') { for (const f of pooledFields(year, spec)) n.fields.add(f); n.pooled.add(id); } else { for (const f of completionFields(year, spec.lt)) n.fields.add(f); n.completion.add(id); }
      }
    }
  }
  // 2. one request (per page) per year
  const byYear = new Map(); let requests = 0;
  for (const year of [...need.keys()].sort((a, b) => a - b)) {
    const fields = [...BASE_FIELDS, ...[...need.get(year).fields].sort()];
    const f = hooks.fetchYear ? await hooks.fetchYear(year, fields) : await fetchYear(year, fields, rec);
    requests += f.requests ?? 0; byYear.set(year, f);
    log(`scorecard ${year}: ${f.status} ${f.rows.length} institutions`);
  }
  // 3. geography references (only when a series needs them)
  const needPooled = [...need.values()].some((n) => n.pooled.size); const needCompletion = [...need.values()].some((n) => n.completion.size);
  let place = null, entities = null; let geoStatus = 'not_needed';
  if (needPooled) {
    if (hooks.place) { place = hooks.place; geoStatus = 'hook'; }
    else {
      const rowsOf = (n, k) => { const z = zipRowsOf(IPEDS_DIR, n, k); return z ? z.rows : null; };
      const { hd } = await loadHd(async (n, k) => rowsOf(n, k));
      const have = [...hd.values()].reduce((t, d) => t + d.size, 0);
      if (have) { place = makePlace(hd, siteGeo()); geoStatus = 'ipeds_hd_placement'; } else geoStatus = 'ipeds_hd_missing';
    }
    entities = hooks.entities !== undefined ? hooks.entities : loadEntityRows();
    log(`scorecard geography: ${place ? 'IPEDS HD placement' : 'NOT AVAILABLE'}; served institution rows ${entities ? 'read (pool membership only)' : 'not found (subset test only)'}`);
  }
  const counties = new Map(); const geoFail = new Set();
  if (needCompletion) {
    const seen = new Map();
    for (const f of byYear.values()) for (const r of f.rows) if (!seen.has(String(r.id))) seen.set(String(r.id), r);
    for (const [u, r] of [...seen].sort((a, b) => Number(a[0]) - Number(b[0]))) {
      const lat = r['location.lat'], lon = r['location.lon'];
      if (typeof lat !== 'number' || typeof lon !== 'number') { counties.set(u, null); continue; }
      const g = hooks.geocode ? await hooks.geocode(lon, lat, u) : await geocodeCounty(lon, lat);
      if (g.status !== 'ok') { geoFail.add(g.status); counties.set(u, null); continue; }
      counties.set(u, g.county);
    }
    log(`scorecard geocoder: ${counties.size} institutions, ${[...counties.values()].filter(Boolean).length} placed in a county${geoFail.size ? `; failures ${[...geoFail].join(',')}` : ''}`);
  }
  // 4. verify
  const T = {}; const conflicts = []; const partials = []; const completionIdx = new Map(); const pooledIdx = new Map();
  const apiPools = (id, year) => {
    const k = `${id}|${year}`; let p = pooledIdx.get(k); if (p) return p;
    const f = byYear.get(year); const units = apiInstitutions(f.rows, POOLED[id], year);
    p = { units, pools: poolByGeo(units, year, place) }; pooledIdx.set(k, p); return p;
  };
  const entityMembers = (id, year, level, gid) => {
    if (!entities) return null; const list = entities.get(`${id}|${year}`) ?? []; const out = [];
    for (const m of list) for (const [l, g] of place(m.unit, year, m)) if (l === level && g === gid) { out.push(m); break; }
    return out;
  };
  for (const level of levels) {
    const L = servedByLevel.get(level); if (!L) continue;
    for (const year of [...L.keys()].sort()) {
      if (years && !years.includes(String(year))) continue;
      for (const [id, rows] of L.get(year)) {
        if (!mine.has(id)) continue; const spec = specOf(id); const decimals = manifest[id]?.decimals ?? null; const t = (T[id] ??= tallyOf());
        const unv = (r, reason) => { rec.unverifiableCell({ id, level, year, served: r, reason }); t.cells++; t.unverifiable_status++; };
        if (!spec || !HANDLED_LEVELS.includes(level)) { for (const r of rows) { rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); t.cells++; t.no_origin++; } continue; }
        const f = byYear.get(year);
        if (!f || f.status !== 'ok') { for (const r of rows) unv(r, REASON_OF_STATUS[f?.status] ?? 'not_run_in_scope'); continue; }
        if (spec.kind === 'pooled') {
          if (!place) { for (const r of rows) unv(r, 'no_origin_rule_for_cell'); continue; }
          const { units, pools } = apiPools(id, year); const unitSet = new Set(units.keys());
          for (const r of rows) {
            const api = pools.get(`${level}|${r.gid}`); if (api) api.seen = true;
            const j = judgePooled({ r, decimals, api, members: entityMembers(id, year, level, r.gid), apiUnitsAll: unitSet, level, gid: r.gid, year, id });
            t.cells++;
            if (j.unverifiable) { rec.unverifiableCell({ id, level, year, served: r, reason: j.unverifiable }); t.partial++; t.partial_verified_institutions += j.verifiedInstitutions ?? 0; t.partial_absent_institutions += j.absentInstitutions ?? 0; if (partials.length < 400) partials.push({ id, level, gid: r.gid, year, served: [r.ex?.numerator, r.ex?.denominator], verified_institutions: j.verifiedInstitutions, absent_institutions: j.absentInstitutions, verified_den: j.verifiedDen ?? null, absent_den: j.absentDen ?? null }); continue; }
            if (j.kind === 'conflict') { t.conflict++; for (const c of j.conflicts) if (conflicts.length < 500) conflicts.push({ id, level, gid: r.gid, year, ...c }); } else if (j.res.status === STATUS.MISMATCH) t.other_mismatch++; else t.exact++;
            rec.cell({ id, level, year, gid: r.gid, race: r.race, served: r, res: j.res, origin: j.origin, request: j.request, diag: j.res.status === STATUS.MISMATCH ? { root_cause: j.diag?.root_cause ?? j.res.sub, severity: null, note: j.diag?.note ?? '' } : null });
          }
        } else {
          if (geoFail.size) { for (const r of rows) unv(r, REASON_OF_STATUS[[...geoFail][0]] ?? 'not_run_in_scope'); continue; }
          const ck = `${id}|${year}`; let idx = completionIdx.get(ck); if (!idx) completionIdx.set(ck, (idx = completionIndex(f.rows, year, spec, counties)));
          for (const r of rows) {
            const j = judgeCompletion({ r, decimals, entry: idx.get(`${level}|${r.gid}|${r.race}`), year, level, gid: r.gid, id });
            t.cells++; if (j.res.status === STATUS.MISMATCH) t.other_mismatch++; else t.exact++;
            rec.cell({ id, level, year, gid: r.gid, race: r.race, served: r, res: j.res, origin: j.origin, request: j.request, diag: j.res.status === STATUS.MISMATCH ? { root_cause: j.diag || j.res.sub, severity: null, note: '' } : null });
          }
        }
      }
    }
  }
  // 5. reverse check: origin pools the generator would have written that no served row used (levels and years of this run)
  const unserved = {};
  for (const [k, p] of pooledIdx) { const id = k.split('|')[0]; for (const [gk, pool] of p.pools) if (!pool.seen && pool.den >= MIN_DEN && lv.includes(gk.split('|')[0])) unserved[id] = (unserved[id] || 0) + 1; }
  for (const [k, idx] of completionIdx) { const id = k.split('|')[0]; for (const [gk, e] of idx) if (!e.seen && e.sc >= MIN_COHORT && lv.includes(gk.split('|')[0])) unserved[id] = (unserved[id] || 0) + 1; }
  Object.assign(detail, { requests, years: Object.fromEntries([...byYear].map(([y, f]) => [y, { status: f.status, institutions: f.rows.length }])), geography: geoStatus, series: T,
    institution_conflicts: conflicts, partial_cells_sample: partials, origin_pools_without_served_row: unserved, geocoder_failures: [...geoFail] });
  log(`scorecard: done, ${requests} year requests`);
  return { requests, series: T, origin_pools_without_served_row: unserved };
}

// ---------------------------------------------------------------- breadcrumb recipes
export function recipeFor(id, entry) {
  const spec = specOf(id); if (!spec || !isScorecardSystem(entry?.origin?.system)) return null;
  const dec = Number.isInteger(entry?.decimals) ? entry.decimals : 1;
  const common = {
    source: { system: SYSTEM, api: 'api.data.gov/ed/collegescorecard/v1/schools.json', dataset: 'College Scorecard institution-level data (school.state=NE)' },
    geography: { levels: spec.kind === 'pooled' ? ['state', 'county', 'place', 'zcta'] : ['state', 'county'] },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'published_margin_or_none', fields: [], note: 'no margin published for institution rates and counts' },
  };
  if (spec.kind === 'pooled') {
    return { kind: 'scorecard', recipe: {
      ...common,
      request: { template: `${API}?school.state=NE&per_page=100&page={page}&fields=id,school.name,school.city,school.zip,location.lat,location.lon,{year}.${spec.rate},{year}.${spec.n}`, credential_param: 'X-Api-Key', note: 'one request per year prefix (the key is sent as the X-Api-Key header by the cache layer, never in the URL); the generator read the bulk MERGED files, the API carries the same columns' },
      vintage: { rule: 'served year = start year of MERGED<yyyy>_<yy>_PP = the API year prefix; the API publishes currently operating institutions only (closed institutions of the bulk files are not in it)' },
      selection: { rate: spec.rate, count: spec.n, bulk_columns: spec.bulk, institutions: 'rate and count present, count > 0', placement: 'IPEDS HD row of the file year: state 31, county COUNTYCD (31xxx), place by HD CITY, ZCTA by HD ZIP5', ...(spec.pauseFrom ? { pause: `vintages from ${spec.pauseFrom}: every institution publishes 0.0 (payment pause), staged suppressed` } : {}) },
      transform: { id: 'share_pct', formula: '100 x sum(round(rate x count)) / sum(count) over the institutions located in the geography, written to 2 decimals; hidden (low_n) under 100' },
      generator: ['scripts/data-pull/education/highered/scorecard_ne.py', 'scripts/data-pull/education/highered/ipeds_ne.py'],
    } };
  }
  return { kind: 'scorecard', recipe: {
    ...common,
    request: { template: `${API}?school.state=NE&per_page=100&page={page}&fields=id,school.name,school.city,school.zip,location.lat,location.lon,{year}.completion.completion_rate_${spec.lt}4yr_150_{race},{year}.completion.completion_cohort_${spec.lt}4yr_150_{race}`, credential_param: 'X-Api-Key', note: 'one request per year prefix; county of each institution from the Census geocoder (lat/lon)' },
    vintage: { rule: 'served year = the API year prefix (the generator read the same API)' },
    selection: { races: 'white black hispanic asian aian nhpi 2ormore (multiracial) and 150nt (all)', institutions: 'rate and cohort present, cohort >= 30', placement: 'Census geocoder county of the institution lat/lon; state 31 for every institution with a county' },
    transform: { id: 'other', formula: 'round(100 x sum(rate x cohort) / sum(cohort), 1) over the institutions located in the geography; hidden under a pooled cohort of 30' },
    generator: ['scripts/data-pull/justice/08_college_scorecard.py'],
  } };
}
