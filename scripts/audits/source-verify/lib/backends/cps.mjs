// source-verify / lib / backends / cps.mjs   (Wave 2C)
// Census Current Population Survey, Voting and Registration Supplement (November of election years): person-level microdata through the Census API
// (api.census.gov/data/{year}/cps/voting/nov). Nebraska, state level, by race, 2008-2024. The API cannot filter a microdata variable (HTTP 400 for a state predicate), so the whole
// national file is requested (one call per year, 9 calls) and only the Nebraska rows are kept in the cache record (a national file is 10-20 MB; the record notes it was compacted).
// Rule of the generator (scripts/data-pull/justice/06_census_cps_voting.py): universe = citizens 18+ (PRCITSHP 1-4, PRTAGE >= 18, weight PWSSWGT > 0); turnout = weighted share with
// PES1 = 1; registered = weighted share with PES1 = 1 or PES2 = 1; non-response stays in the denominator. Race: hispanic = PEHSPNON 1 (any race); white = White-only non-Hispanic;
// black / aian / asian / nhpi = single-race-only any ethnicity; multiracial = PTDTRACE >= 6; all = everyone. Margin = 1.96 x sqrt(2.0 x p (1 - p) / n_eff) x 100 with
// n_eff = (sum w)^2 / sum w^2 (a simple-random-sample formula inflated by an assumed design effect of 2.0: the API publishes no replicate weights), cells under 30 respondents are
// hidden (low_n). Pooled cycles give every election equal total weight (weights normalised to 1000 per year): presidential 2008-2024 (served year 2024), midterm 2010-2022 (2022).
// NOT reachable through an API: nea_voter_turnout_cps for 1994-2006 (the supplement microdata API starts in 2008; those values are Census published tables), reason no_api.
// Never writes public/data, never applies a fix.
import { smallGet, emit } from './small-common.mjs';

export const SYSTEM = 'census-cps';
const KEY = { name: 'key', env: 'CENSUS_API_KEY' };
export const YEARS = [2008, 2010, 2012, 2014, 2016, 2018, 2020, 2022, 2024];
const DEFF = 2.0;
const POOL = { presidential: { years: [2008, 2012, 2016, 2020, 2024], year: 2024 }, midterm: { years: [2010, 2014, 2018, 2022], year: 2022 } };
const SLUG = { 1: 'white', 2: 'black', 3: 'aian', 4: 'asian', 5: 'nhpi' };
const ID_RX = /^nea_civ_cps_voter_(turnout|registered)(?:_pooled_(presidential|midterm))?_pct$/;
export const CPS_SERIES = ['nea_civ_cps_voter_turnout_pct', 'nea_civ_cps_voter_registered_pct', 'nea_civ_cps_voter_turnout_pooled_presidential_pct', 'nea_civ_cps_voter_registered_pooled_presidential_pct', 'nea_civ_cps_voter_turnout_pooled_midterm_pct', 'nea_civ_cps_voter_registered_pooled_midterm_pct', 'nea_voter_turnout_cps'];
export const claims = (id) => CPS_SERIES.includes(id);

export function raceSlug(ptd, hisp) {
  if (hisp === '1') return 'hispanic';
  const p = String(parseInt(ptd, 10));
  if (p === '1') return 'white'; if (SLUG[p]) return SLUG[p]; if (parseInt(p, 10) >= 6) return 'multiracial';
  return null;
}
const stateVar = (y) => (y >= 2024 ? 'STATE' : 'GESTFIPS');
export const requestUrl = (y) => `https://api.census.gov/data/${y}/cps/voting/nov?get=${stateVar(y)},PWSSWGT,PTDTRACE,PEHSPNON,PRCITSHP,PRTAGE,PES1,PES2`;
/** national response text -> { header, rows (Nebraska only), total_rows } */
export function compactNebraska(text) {
  const all = JSON.parse(text); const header = all[0];
  return { header, rows: all.slice(1).filter((r) => r[0] === '31' || r[0] === '31.0'), total_rows: all.length - 1 };
}
export function makeGetter({ rec } = {}) {
  const memo = new Map();
  return async (year) => {
    if (memo.has(year)) return memo.get(year);
    const r = await smallGet({ source: 'census', vintage: `cps${year}`, url: requestUrl(year), keyParam: KEY, gapMs: 300, rateBucket: 'census', compactText: compactNebraska });
    rec?.noteOrigin(SYSTEM, `cps/voting/nov`, String(year), r.fetched_at, r.from);
    const out = r.status === 'ok' && r.body && Array.isArray(r.body.rows) ? { header: r.body.header, rows: r.body.rows } : r.status === 'missing' ? { missing: true } : r.status === 'blocked' ? { blocked: true } : { nf: true };
    memo.set(year, out); return out;
  };
}
/** Nebraska rows -> [{ slug, w, v, g }] of the universe */
export function records(t) {
  const h = t.header; const ix = Object.fromEntries(['PWSSWGT', 'PTDTRACE', 'PEHSPNON', 'PRCITSHP', 'PRTAGE', 'PES1', 'PES2'].map((c) => [c, h.indexOf(c)]));
  const out = [];
  for (const r of t.rows) {
    const age = parseInt(r[ix.PRTAGE], 10), cit = parseInt(r[ix.PRCITSHP], 10), w = parseFloat(r[ix.PWSSWGT]);
    if (!Number.isFinite(age) || !Number.isFinite(cit) || !Number.isFinite(w)) continue;
    if (age < 18 || ![1, 2, 3, 4].includes(cit) || w <= 0) continue;
    out.push({ slug: raceSlug(r[ix.PTDTRACE], r[ix.PEHSPNON]), w, v: r[ix.PES1] === '1' ? 1 : 0, g: r[ix.PES1] === '1' || r[ix.PES2] === '1' ? 1 : 0 });
  }
  return out;
}
export function summarize(recs) {
  const acc = {};
  for (const { slug, w, v, g } of recs) for (const k of ['all', slug]) { if (k === null) continue; const a = (acc[k] ??= { n: 0, w: 0, wv: 0, wr: 0, w2: 0 }); a.n++; a.w += w; a.wv += w * v; a.wr += w * g; a.w2 += w * w; }
  const out = {};
  for (const [k, a] of Object.entries(acc)) {
    const neff = (a.w * a.w) / a.w2, pv = a.wv / a.w, pr = a.wr / a.w;
    const z = (p) => 1.96 * Math.sqrt((DEFF * p * (1 - p)) / neff) * 100;
    out[k] = { n: a.n, turnout: pv * 100, turnout_moe: z(pv), registered: pr * 100, registered_moe: z(pr) };
  }
  return out;
}
export function pooled(byYear, years) {
  const pr = [];
  for (const y of years) { const rs = byYear.get(y); if (!rs) continue; const tot = rs.reduce((a, x) => a + x.w, 0); for (const x of rs) pr.push({ ...x, w: (x.w / tot) * 1000 }); }
  return summarize(pr);
}

export async function verifyServed({ byLevel, idIn, meta, levels, years, rec, getter }) {
  const L = byLevel.get('state'); if (!L || !levels.includes('state')) return;
  const tables = new Map(); const sums = new Map(); const recs = new Map();
  const need = async (y) => { if (!tables.has(y)) { const t = await getter(y); tables.set(y, t); if (t.rows) { const rs = records(t); recs.set(y, rs); sums.set(y, summarize(rs)); } } return tables.get(y); };
  for (const year of [...L.keys()].sort()) {
    if (years && !years.includes(String(year))) continue;
    for (const [id, rows] of L.get(year)) {
      if (!idIn.has(id)) continue;
      const decimals = meta.get(id)?.decimals ?? null; const yr = String(year);
      for (const r of rows) {
        const unv = (reason) => rec.unverifiableCell({ id, level: 'state', year: yr, served: r, reason });
        const m = id.match(ID_RX);
        let kind, pool = null;
        if (m) { kind = m[1]; pool = m[2] ? POOL[m[2]] : null; if (pool && pool.year !== Number(year)) { unv('no_origin_rule_for_cell'); continue; } }
        else if (id === 'nea_voter_turnout_cps') { kind = 'turnout'; if (Number(year) < 2008) { unv('no_api'); continue; } }
        else { unv('no_origin_rule_for_cell'); continue; }
        const ys = pool ? pool.years : [Number(year)];
        let fail = null;
        for (const y of ys) { const t = await need(y); if (!t.rows) { fail = t; break; } }
        if (fail) { emit({ rec, id, level: 'state', year: yr, r, decimals, origin: null, blocked: fail.missing ? 'cache_miss_offline' : fail.blocked ? 'source_blocked' : 'origin_not_published' }); continue; }
        const S = pool ? pooled(recs, pool.years) : sums.get(Number(year));
        const x = S[r.race];
        const legacy = id === 'nea_voter_turnout_cps';
        const o = x ? { found: true, value: kind === 'turnout' ? x.turnout : x.registered, moe: legacy ? null : kind === 'turnout' ? x.turnout_moe : x.registered_moe, n: x.n } : { found: false, why: 'race_group_not_in_origin' };
        const origin = { found: o.found, value: o.value ?? null, moe: o.moe ?? null, directlyPublished: false, transform: o.found ? 'weighted_share_pct_of_citizens_18_plus' : null, suppressByRule: x && x.n < 30 ? 'low_n' : null };
        emit({ rec, id, level: 'state', year: yr, r, decimals, origin, moe: !legacy && typeof r.moe === 'number' ? r.moe : null, originMoe: o.moe ?? null, root: o.why, request: `api.census.gov ${ys.join('+')}/cps/voting/nov STATE=31 race=${r.race} ${kind}${x ? ' n=' + x.n : ''}` });
      }
    }
  }
}

export async function runBackend({ idIn, meta, byLevel, levels, years, rec, log }) {
  const getter = makeGetter({ rec });
  await verifyServed({ byLevel, idIn, meta, levels, years, rec, getter });
  log('cps: done');
}

// ---------------------------------------------------------------- breadcrumb recipes
export function recipeFor(id, entry) {
  if (!claims(id)) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0; const m = id.match(ID_RX);
  return {
    source: { system: SYSTEM, api: 'api.census.gov/data/{year}/cps/voting/nov', dataset: 'CPS Voting and Registration Supplement (microdata)' },
    request: { template: 'https://api.census.gov/data/{year}/cps/voting/nov?get={STATE|GESTFIPS},PWSSWGT,PTDTRACE,PEHSPNON,PRCITSHP,PRTAGE,PES1,PES2', credential_param: 'key', note: 'the API cannot filter a microdata variable: the national file is requested and the Nebraska rows are kept (the cache record is compacted); the credential is appended to the outgoing request only' },
    vintage: { rule: 'served year = the November election year of the supplement' + (m && m[2] ? '; pooled: ' + (m[2] === 'presidential' ? 'presidential cycles 2008, 2012, 2016, 2020, 2024' : 'midterm cycles 2010, 2014, 2018, 2022') + ', each election given equal total weight' : '') },
    geography: { levels: ['state'] },
    selection: { universe: 'citizens 18+ (PRCITSHP 1-4, PRTAGE >= 18), PWSSWGT > 0', outcome: id.includes('registered') ? 'PES1 = 1 or PES2 = 1' : 'PES1 = 1', race: 'hispanic PEHSPNON 1; white = PTDTRACE 1 non-Hispanic; black / aian / asian / nhpi PTDTRACE 2-5; multiracial PTDTRACE >= 6' },
    transform: { id: 'share_pct', formula: '100 x sum(w | outcome) / sum(w) over the universe of the race group; margin = 1.96 x sqrt(2.0 x p (1 - p) / n_eff) x 100 with n_eff = (sum w)^2 / sum w^2; hidden (low_n) under 30 respondents' },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with (2 decimals)' },
    precision: { basis: 'derived', fields: ['moe'], note: 'no replicate weights through the API: moe is a simple-random-sample formula inflated by an assumed design effect of 2.0 (indicative)' },
    generator: id === 'nea_voter_turnout_cps' ? ['(legacy fold series, no generator in the repo; 2008-2024 re-derived from the same microdata, 1994-2006 are published tables)'] : ['scripts/data-pull/justice/06_census_cps_voting.py', 'scripts/data-pull/justice/07_build_justice_files.py'],
  };
}
