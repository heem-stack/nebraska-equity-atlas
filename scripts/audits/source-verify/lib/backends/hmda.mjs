// source-verify / lib / backends / hmda.mjs   (Wave 2C)
// CFPB / FFIEC HMDA Data Browser API (ffiec.cfpb.gov/v2/data-browser-api/view, public, keyless). Mortgage decisions by applicant race for Nebraska and its 93 counties, 2018-2025.
//   hmda_loan_decisions / hmda_originations / hmda_denial_rate / hmda_avg_loan_amount (state + county; scripts/data-pull/housing/hmda.mjs):
//     one aggregations call per (geography, year) for all applicants, one for Hispanic or Latino, one for the six race values, with actions_taken = 1, 2, 3
//     decisions = n1 + n2 + n3, originations = n1, denial rate = 100 x n3 / decisions (hidden low_n under 100 decisions), average loan = sum / n1 (hidden low_n under 25 originations)
//   economics.hmda_home_purchase_denial_race_<year>: denied / (originated + denied) for home-purchase loans (loan_purposes = 1): all applicants through the aggregations route,
//     each race and Hispanic through the loan-level CSV route (the API refuses three filter criteria in aggregations); the CSV is tallied by action_taken while it is read and only the
//     tally (rows, counts, byte length, sha256 of the response) is cached: a white-applicant CSV is about 10 MB (precision/pull_hmda.mjs)
//   cfpb_hmda_mortgage_denial_rate_ne_2024 (state, by race, 2 decimals) and mortgage_denial_rate (2022, a 0-1 proportion): denied / (n1 + n2 + n3), all loan purposes
// HMDA is an administrative complete count: no margin of error. Never writes public/data, never applies a fix.
import crypto from 'node:crypto';
import { smallGet, emit } from './small-common.mjs';

export const SYSTEM = 'cfpb-hmda';
const BASE = 'https://ffiec.cfpb.gov/v2/data-browser-api/view';
const RACES = { white: 'White', black: 'Black or African American', asian: 'Asian', aian: 'American Indian or Alaska Native', nhpi: 'Native Hawaiian or Other Pacific Islander', multiracial: '2 or more minority races' };
const HISP = 'Hispanic or Latino';
const MAIN = ['hmda_loan_decisions', 'hmda_originations', 'hmda_denial_rate', 'hmda_avg_loan_amount'];
const HOME_RX = /^economics\.hmda_home_purchase_denial_race_(20\d\d)$/;
export const HMDA_SERIES = [...MAIN, 'cfpb_hmda_mortgage_denial_rate_ne_2024', 'mortgage_denial_rate', ...[2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025].map((y) => `economics.hmda_home_purchase_denial_race_${y}`)];
export const claims = (id) => HMDA_SERIES.includes(id);
const enc = encodeURIComponent;

// ---------------------------------------------------------------- origin access
const csvLine = (l) => { const o = []; let c = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (ch === '"') { if (q && l[i + 1] === '"') { c += '"'; i++; } else q = !q; } else if (ch === ',' && !q) { o.push(c); c = ''; } else c += ch; } o.push(c); return o; };
/** CSV text -> { rows, by: { action_taken: n }, bytes, sha256 } (what is cached for a loan-level response) */
export function tallyCsv(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const ia = csvLine(lines[0]).indexOf('action_taken'); if (ia < 0) throw new Error('csv has no action_taken column');
  const by = {};
  for (let i = 1; i < lines.length; i++) { const a = csvLine(lines[i])[ia]; by[a] = (by[a] ?? 0) + 1; }
  return { kind: 'csv_tally', rows: lines.length - 1, by, bytes: Buffer.byteLength(text), sha256: crypto.createHash('sha256').update(text).digest('hex') };
}
export function makeGetter({ rec } = {}) {
  const memo = new Map();
  const fetch1 = async (route, qs, tally) => {
    const k = route + '|' + qs;
    if (memo.has(k)) return memo.get(k);
    const p = smallGet({ source: 'hmda', vintage: 'view', url: `${BASE}/${route}?${qs}`, gapMs: 400, ...(tally ? { compactText: tallyCsv } : {}) }).then((r) => {
      rec?.noteOrigin(SYSTEM, `data-browser-api/${route}`, 'view', r.fetched_at, r.from);
      return r.status === 'ok' && r.body ? { body: r.body } : r.status === 'missing' ? { missing: true } : r.status === 'blocked' ? { blocked: true } : { nf: true };
    });
    memo.set(k, p);
    return p;
  };
  return {
    /** counts by action for a geography-year: { all, hispanic, <race>: { 1: { count, sum }, 2, 3 } } | { missing | blocked | nf } */
    async geoYear(geoParam, year) {
      const base = `${geoParam}&years=${year}&actions_taken=1,2,3`;
      const [a, h, r] = await Promise.all([fetch1('aggregations', base), fetch1('aggregations', `${base}&ethnicities=${enc(HISP)}`), fetch1('aggregations', `${base}&races=${Object.values(RACES).map(enc).join(',')}`)]);
      for (const t of [a, h, r]) if (!t.body) return t;
      const out = {}; const put = (g, x) => { (out[g] ??= {})[x.actions_taken] = { count: x.count, sum: x.sum }; };
      for (const x of a.body.aggregations || []) put('all', x);
      for (const x of h.body.aggregations || []) put('hispanic', x);
      const rev = Object.fromEntries(Object.entries(RACES).map(([g, v]) => [v, g]));
      for (const x of r.body.aggregations || []) if (rev[x.races]) put(rev[x.races], x);
      return { data: out };
    },
    /** state counts for one race group under a loan-purpose / action filter. kind 'agg' (all applicants) or a race / hispanic through the CSV route */
    async stateGroup(year, race, { purpose, actions }) {
      if (race === 'all') { const t = await fetch1('aggregations', `states=NE&years=${year}&actions_taken=${actions}${purpose ? '&loan_purposes=1' : ''}`); return t.body ? { by: this.byAction(t.body) } : t; }
      if (purpose) { const t = await fetch1('csv', `states=NE&years=${year}&${race === 'hispanic' ? 'ethnicities=' + enc(HISP) : 'races=' + enc(RACES[race])}&loan_purposes=1`, true); return t.body ? { by: t.body.by } : t; }
      const t = await fetch1('aggregations', `states=NE&years=${year}&actions_taken=${actions}&${race === 'hispanic' ? 'ethnicities=' + enc(HISP) : 'races=' + enc(RACES[race])}`);
      return t.body ? { by: this.byAction(t.body) } : t;
    },
    byAction(body) { const by = {}; for (const x of body.aggregations || []) by[x.actions_taken] = (by[x.actions_taken] ?? 0) + x.count; return by; },
  };
}

// ---------------------------------------------------------------- derivations (hmda.mjs and precision/pull_hmda.mjs)
export function mainCell(d, id, race) {
  const g = d[race] ?? {};
  const n1 = g[1]?.count ?? 0, n2 = g[2]?.count ?? 0, n3 = g[3]?.count ?? 0, dec = n1 + n2 + n3;
  if (dec === 0) return { found: false, why: 'no_decisions_in_origin' };
  if (id === 'hmda_loan_decisions') return { found: true, value: dec };
  if (id === 'hmda_originations') return { found: true, value: n1 };
  if (id === 'hmda_denial_rate') return { found: true, value: (100 * n3) / dec, transform: 'share_pct_denied_over_decisions', suppressByRule: dec < 100 ? 'low_n' : null };
  if (n1 > 0 && g[1].sum) return { found: true, value: g[1].sum / n1, transform: 'mean_loan_amount_sum_over_originations', suppressByRule: n1 < 25 ? 'low_n' : null };
  return { found: false, why: 'no_loan_amount_in_origin' };
}

export async function verifyServed({ byLevel, idIn, meta, levels, years, rec, getter }) {
  const geoMemo = new Map();
  const geoData = (level, gid, year) => { const k = `${level}|${gid}|${year}`; if (!geoMemo.has(k)) geoMemo.set(k, getter.geoYear(level === 'state' ? 'states=NE' : `counties=${gid}`, year)); return geoMemo.get(k); };
  const items = [];   // every (level, year, id, rows)
  for (const level of levels.filter((l) => l === 'state' || l === 'county')) {
    const L = byLevel.get(level); if (!L) continue;
    for (const year of [...L.keys()].sort()) { if (years && !years.includes(String(year))) continue; for (const [id, rows] of L.get(year)) if (idIn.has(id)) items.push({ level, year, id, rows }); }
  }
  // prefetch every (geography, year) of the main series with a few requests in flight (the cross-process throttle still caps the live rate)
  { const todo = new Map();
    for (const it of items) if (MAIN.includes(it.id)) for (const r of it.rows) todo.set(`${it.level}|${r.gid}|${it.year}`, [it.level, r.gid, it.year]);
    const jobs = [...todo.values()]; let i = 0;
    await Promise.all(Array.from({ length: 3 }, async () => { for (;;) { const j = jobs[i++]; if (!j) return; await geoData(...j); } })); }
  for (const { level, year, id, rows } of items) {
    const decimals = meta.get(id)?.decimals ?? null; const yr = String(year);
    for (const r of rows) {
      const unv = (reason) => rec.unverifiableCell({ id, level, year: yr, served: r, reason });
      const fail = (t) => emit({ rec, id, level, year: yr, r, decimals, origin: null, blocked: t.missing ? 'cache_miss_offline' : t.blocked ? 'source_blocked' : 'origin_not_published' });
      let o, request;
      if (MAIN.includes(id)) {
        const t = await geoData(level, r.gid, year); if (!t.data) { fail(t); continue; }
        o = mainCell(t.data, id, r.race);
        request = `ffiec.cfpb.gov data-browser-api aggregations ${level === 'state' ? 'states=NE' : 'counties=' + r.gid} years=${year} actions_taken=1,2,3 group=${r.race}`;
      } else if (level !== 'state') { unv('no_origin_rule_for_cell'); continue; }
      else if (HOME_RX.test(id)) {
        const t = await getter.stateGroup(year, r.race, { purpose: true, actions: '1,3' }); if (!t.by) { fail(t); continue; }
        const n1 = t.by['1'] ?? 0, n3 = t.by['3'] ?? 0;
        o = n1 + n3 > 0 ? { found: true, value: (100 * n3) / (n1 + n3), transform: 'share_pct_denied_over_originated_and_denied', suppressByRule: n1 + n3 < 100 ? 'low_n' : null } : { found: false, why: 'no_decisions_in_origin' };   // the series hides a group with fewer than 100 decided applications
        request = `ffiec.cfpb.gov data-browser-api ${r.race === 'all' ? 'aggregations' : 'csv'} states=NE years=${year} loan_purposes=1 group=${r.race}`;
      } else if (id === 'cfpb_hmda_mortgage_denial_rate_ne_2024' || id === 'mortgage_denial_rate') {
        const t = await getter.stateGroup(year, r.race, { purpose: false, actions: '1,2,3' }); if (!t.by) { fail(t); continue; }
        const dec = (t.by['1'] ?? 0) + (t.by['2'] ?? 0) + (t.by['3'] ?? 0), n3 = t.by['3'] ?? 0;
        const scale = id === 'mortgage_denial_rate' ? 1 : 100;
        o = dec > 0 ? { found: true, value: (scale * n3) / dec, transform: 'share_pct_denied_over_decisions', suppressByRule: dec < 100 ? 'low_n' : null } : { found: false, why: 'no_decisions_in_origin' };
        request = `ffiec.cfpb.gov data-browser-api aggregations states=NE years=${year} actions_taken=1,2,3 group=${r.race}`;
      } else { unv('no_origin_rule_for_cell'); continue; }
      const origin = { found: o.found, value: o.value ?? null, moe: null, directlyPublished: !o.transform, transform: o.transform || null, suppressByRule: o.suppressByRule || null };
      emit({ rec, id, level, year: yr, r, decimals, origin, root: o.why, request });
    }
  }
}

export async function runBackend({ idIn, meta, byLevel, levels, years, rec, log }) {
  const getter = makeGetter({ rec });
  await verifyServed({ byLevel, idIn, meta, levels, years, rec, getter });
  log('hmda: done');
}

// ---------------------------------------------------------------- breadcrumb recipes
export function recipeFor(id, entry) {
  if (!claims(id)) return null;
  const dec = Number.isInteger(entry.decimals) ? entry.decimals : 0;
  const main = MAIN.includes(id); const home = HOME_RX.test(id);
  return {
    source: { system: SYSTEM, api: 'ffiec.cfpb.gov/v2/data-browser-api/view/{aggregations|csv}', dataset: 'HMDA Data Browser' },
    request: { template: `${BASE}/aggregations?{states=NE|counties={fips}}&years={year}&actions_taken=1,2,3[&races={race values}|&ethnicities=Hispanic%20or%20Latino]` + (home ? `; ${BASE}/csv?states=NE&years={year}&races={race}&loan_purposes=1 for race groups` : ''), note: 'keyless; the API allows at most two filter criteria in aggregations' },
    vintage: { rule: 'served year = the HMDA reporting year; HMDA data are revised by lenders, so the fetch time is recorded' },
    geography: { levels: main ? ['state', 'county'] : ['state'] },
    selection: { actions_taken: home ? '1 and 3 (home-purchase loans, loan_purposes=1)' : '1, 2, 3 (originated, approved not accepted, denied)', race: 'HMDA applicant race (first reported), any ethnicity; hispanic = ethnicity Hispanic or Latino; all = every applicant' },
    transform: id === 'hmda_loan_decisions' ? { id: 'sum_of_lines', formula: 'n1 + n2 + n3' } : id === 'hmda_originations' ? { id: 'published_value', formula: 'count of actions_taken = 1' } : id === 'hmda_avg_loan_amount' ? { id: 'ratio', formula: 'sum of loan amounts / originations, rounded to whole dollars; hidden (low_n) under 25 originations' } : { id: 'share_pct', formula: home ? '100 x n3 / (n1 + n3)' : id === 'mortgage_denial_rate' ? 'n3 / (n1 + n2 + n3) as a 0-1 proportion' : '100 x n3 / (n1 + n2 + n3); hidden (low_n) under 100 decisions for the county / state series' },
    rounding: { decimals: dec, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'published_margin_or_none', fields: [], note: 'HMDA is an administrative complete count: no margin of error' },
    generator: home || id.startsWith('cfpb_') ? ['scripts/data-pull/precision/pull_hmda.mjs'] : main ? ['scripts/data-pull/housing/hmda.mjs'] : ['(legacy fold series, no generator in the repo; same API)'],
  };
}
