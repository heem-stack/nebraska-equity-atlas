/**
 * Wave 3A College Scorecard API backend (scripts/audits/source-verify/lib/backends/scorecard.mjs).
 * Small offline fixtures only: no shards, no network, no API key, no IPEDS files. A fixture of API rows stands in for the live responses (the run() hooks replace the
 * year fetch, the geocoder, the IPEDS HD placement and the served institution rows); the planted-error tests alter one served value and prove the check flags it.
 * The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SV = path.join(ROOT, 'scripts', 'audits', 'source-verify');
const url = (f: string) => 'file:///' + path.join(SV, 'lib', f).replace(/\\/g, '/');
const core = 'file:///' + path.join(ROOT, 'scripts', 'data-pull', '_shared', 'recipe-core.mjs').replace(/\\/g, '/');

function run(code: string, env: Record<string, string> = {}): any {
  const prelude = `import * as S from ${JSON.stringify(url('backends/scorecard.mjs'))};
import * as K from ${JSON.stringify(core)};
import fs from 'node:fs'; import path from 'node:path';
const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, year: c.year, gid: c.gid, race: c.race, status: c.res.status, sub: c.res.sub, served: c.served.value, origin: c.origin && c.origin.value, root: c.diag && c.diag.root_cause }),
  unverifiableCell: (c) => unv.push({ id: c.id, level: c.level, year: c.year, gid: c.gid ?? c.served?.gid, reason: c.reason }), noteOrigin: () => {} };`;
  const res = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1', ...env } });
  return JSON.parse(res.trim().split('\n').pop() as string);
}

const ID_ALL = 'nea_edu_scorecard_repayment_rate_3yr_pct';
const ID_DEF = 'nea_edu_scorecard_cohort_default_rate_3yr_pct';
const ID_COMP = 'nea_edu_scorecard_completion_rate_4yr_pct_cohort_weighted';

/** API rows (flat dotted keys like the live responses) of three institutions in two counties; 100 and 101 are open, 999 is "closed" (served pool only) */
const API_FIXTURE = `
const row = (id, yr, rate, n, extra = {}) => ({ id, 'school.city': 'Lincoln', 'school.zip': '68508-1234', 'location.lat': 40.8, 'location.lon': -96.7,
  [yr + '.repayment.repayment_cohort.3_year_declining_balance']: rate, [yr + '.repayment.3_yr_repayment.overall']: n,
  [yr + '.repayment.3_yr_default_rate']: extra.cdr ?? null, [yr + '.repayment.3_yr_default_rate_denom']: extra.cdn ?? null, ...extra.more });
const api2012 = [row(100, 2012, 0.5, 400), row(101, 2012, 0.75, 400), row(102, 2012, 0.25, 41, { cdr: 0.1, cdn: 500 })];
// placement: 100 and 102 in Lancaster (31109, place Lincoln, zcta 68508); 101 in Douglas (31055, place Omaha, zcta 68102); a state pool of everybody
const placeTable = { 100: [['state', '31'], ['county', '31109'], ['place', 'City:Lincoln'], ['zcta', '68508']], 101: [['state', '31'], ['county', '31055'], ['place', 'City:Omaha']], 102: [['state', '31'], ['county', '31109'], ['place', 'City:Lincoln'], ['zcta', '68508']] };
const place = (u) => placeTable[u] ?? [];
`;

describe('claims and request building', () => {
  test('ids() takes nea_edu_scorecard_* series with a College Scorecard origin only: unclassified, other systems and other backends are left alone', () => {
    const r = run(`${API_FIXTURE}
      const m = { nea_edu_scorecard_a: { origin: { system: 'ed-college-scorecard' } }, nea_edu_scorecard_b: { origin: { system: 'U.S. Department of Education, College Scorecard (MERGED institution files)' } },
        nea_edu_scorecard_c: { origin: { system: 'unclassified' } }, nea_edu_scorecard_d: { origin: { system: 'ed-college-scorecard', backend: 'urban' } }, nea_edu_ipeds_x: { origin: { system: 'ed-college-scorecard' } }, other: { origin: { system: 'ed-college-scorecard' } } };
      console.log(JSON.stringify(S.ids(m)))`);
    expect(r).toEqual(['nea_edu_scorecard_a', 'nea_edu_scorecard_b']);
  });
  test('against the real manifest: the 14 served series are claimed, no unclassified id is', () => {
    const r = run(`const m = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(SV, 'manifest', 'source-manifest.json'))}, 'utf8')).entries; const ids = S.ids(m);
      console.log(JSON.stringify({ served: [${JSON.stringify(ID_ALL)}, ${JSON.stringify(ID_DEF)}, ${JSON.stringify(ID_COMP)}, ...Object.keys(S.POOLED)].every((x) => ids.includes(x)), unclassified: ids.filter((i) => m[i].unclassified), n: Object.keys(S.POOLED).length }))`);
    expect(r.served).toBe(true); expect(r.unclassified).toEqual([]); expect(r.n).toBe(13);
  });
  test('the URLs carry no credential and the fields are listed with literal commas; the key is a header name only', () => {
    const r = run(`console.log(JSON.stringify([S.schoolsUrl(['id', '2012.repayment.3_yr_default_rate'], 0), S.geocodeUrl(-96.7, 40.8), S.KEY_HEADER]))`);
    expect(r[0]).toBe('https://api.data.gov/ed/collegescorecard/v1/schools.json?school.state=NE&per_page=100&page=0&fields=id,2012.repayment.3_yr_default_rate');
    for (const u of [r[0], r[1]]) expect(u).not.toMatch(/key=|api_key|token/i);
    expect(r[2]).toEqual({ name: 'X-Api-Key', env: 'DATA_GOV_API_KEY' });
  });
  test('pyRound rounds like Python: exact ties go to the even digit, everything else is correctly rounded', () => {
    const r = run(`console.log(JSON.stringify([S.pyRound(2.5), S.pyRound(1.5), S.pyRound(0.5), S.pyRound(58.25, 1), S.pyRound(58.35, 1), S.pyRound(0.6052934407 * 3476), S.pyRound(100 * 2104 / 3476, 2), S.pyRound(-2.5)]))`);
    expect(r).toEqual([2, 2, 0, 58.2, 58.4, 2104, 60.53, -2]);
  });
});

describe('pooled series (repayment, default): API institutions placed like the generator', () => {
  test('numerator = round(rate x count), pools by geography, count <= 0 / missing rate left out, payment-pause vintages not pooled', () => {
    const r = run(`${API_FIXTURE}
      const spec = S.POOLED[${JSON.stringify(ID_ALL)}];
      const rows = [...api2012, row(103, 2012, null, 90), row(104, 2012, 0.5, 0), row(105, 2012, 0.5, null)];
      const u = S.apiInstitutions(rows, spec, 2012); const pools = S.poolByGeo(u, 2012, place);
      const dspec = S.POOLED[${JSON.stringify(ID_DEF)}];
      const paused = S.apiInstitutions([row(100, 2022, 0, 300, { cdr: 0, cdn: 300 })], dspec, 2022);
      console.log(JSON.stringify({ units: [...u.keys()], state: [pools.get('state|31').num, pools.get('state|31').den], lanc: [pools.get('county|31109').num, pools.get('county|31109').den], zcta: pools.get('zcta|68508').den, paused: paused.size,
        def: [...S.apiInstitutions(api2012, dspec, 2012)].map(([k, v]) => [k, v.num, v.den]) }))`);
    expect(r.units).toEqual(['100', '101', '102']);
    expect(r.state).toEqual([200 + 300 + 10, 400 + 400 + 41]); expect(r.lanc).toEqual([210, 441]); expect(r.zcta).toBe(441);
    expect(r.paused).toBe(0); expect(r.def).toEqual([['102', 50, 500]]);
  });
  test('Scorecard-only institution (no IPEDS HD row): county from the same ZIP, else the same city, ZIP / city of the API record', () => {
    const r = run(`const hd = new Map([[2012, new Map([['1', { city: 'Lincoln', zip: '68508', county: '31109' }], ['2', { city: 'Lincoln', zip: '68508', county: '31109' }], ['3', { city: 'Omaha', zip: '68102', county: '31055' }]])]]);
      const geo = { place: new Map([['lincoln', 'City:Lincoln'], ['omaha', 'City:Omaha']]), zctas: new Set(['68508', '68102']) };
      const p = S.makePlace(hd, geo);
      console.log(JSON.stringify([p('1', 2012), p('99999999', 2012, { zip: '68508-0001', city: 'Elsewhere' }), p('99999998', 2012, { zip: '', city: 'omaha' }), p('99999997', 2012, { zip: '00000', city: 'Nowhere' })]))`);
    expect(r[0]).toEqual([['state', '31'], ['county', '31109'], ['place', 'City:Lincoln'], ['zcta', '68508']]);
    expect(r[1]).toEqual([['state', '31'], ['county', '31109'], ['zcta', '68508']]);   // the place is matched by the record's own city name ('Elsewhere' is not in the bridge)
    expect(r[2]).toEqual([['state', '31'], ['county', '31055'], ['place', 'City:Omaha']]);
    expect(r[3]).toEqual([['state', '31']]);
  });
});

describe('judgePooled: one served pooled cell against the API pool', () => {
  const J = `${API_FIXTURE}
    const spec = S.POOLED[${JSON.stringify(ID_ALL)}]; const units = S.apiInstitutions(api2012, spec, 2012); const pools = S.poolByGeo(units, 2012, place); const all = new Set(units.keys());
    const cell = (val, num, den, extra = {}) => ({ value: val, s: 0, why: null, ex: { numerator: num, denominator: den, ...extra } });
    const judge = (r, api, members) => { const j = S.judgePooled({ r, decimals: 1, api, members, apiUnitsAll: all, level: 'county', gid: '31109', year: 2012, id: ${JSON.stringify(ID_ALL)} }); return { kind: j.kind, status: j.res?.status, sub: j.res?.sub, unv: j.unverifiable, v: j.verifiedInstitutions, a: j.absentInstitutions, root: j.diag?.root_cause }; };`;
  test('a pool the API reproduces exactly (numerator and denominator) is verified, as a transform of published counts', () => {
    const r = run(`${J} console.log(JSON.stringify(judge(cell(47.62, 210, 441), pools.get('county|31109'), null)))`);
    expect(r).toMatchObject({ kind: 'exact', status: 'TRANSFORM_EXPLAINED', sub: 'pooled_from_counts_pct' });
  });
  test('PLANTED ERROR: a served value one hundredth off its own numerator / denominator is flagged', () => {
    const r = run(`${J} console.log(JSON.stringify(judge(cell(47.63, 210, 441), pools.get('county|31109'), null)))`);
    expect(r).toMatchObject({ kind: 'internal', status: 'MISMATCH', sub: 'value_not_numerator_over_denominator' });
  });
  test('PLANTED ERROR: a numerator changed together with the value (still self-consistent) is flagged against the API pool', () => {
    const r = run(`${J} console.log(JSON.stringify(judge(cell(48.07, 212, 441), pools.get('county|31109'), [{ unit: '100', num: 200, den: 400 }, { unit: '102', num: 10, den: 41 }])))`);
    expect(r.status).toBe('MISMATCH');   // institution rows sum to 210 / 441, the cell says 212 / 441
  });
  test('a pool with an institution the API does not carry (closed) is UNVERIFIABLE origin_not_published, with the institutions the API reproduces counted', () => {
    const r = run(`${J} console.log(JSON.stringify(judge(cell(54.38, 410, 754), pools.get('county|31109'), [{ unit: '100', num: 200, den: 400 }, { unit: '102', num: 10, den: 41 }, { unit: '999', num: 200, den: 313 }])))`);
    expect(r).toMatchObject({ kind: 'partial', unv: 'origin_not_published', v: 2, a: 1 });
  });
  test('PLANTED ERROR: an institution present in both whose counts differ from the API is a mismatch, even inside a pool with a closed institution', () => {
    const r = run(`${J} console.log(JSON.stringify(judge(cell(54.97, 420, 764), pools.get('county|31109'), [{ unit: '100', num: 210, den: 410 }, { unit: '102', num: 10, den: 41 }, { unit: '999', num: 200, den: 313 }])))`);
    expect(r).toMatchObject({ kind: 'conflict', status: 'MISMATCH', sub: 'institution_value_differs_from_api' });
  });
  test('an open API institution missing from the served pool is a mismatch', () => {
    const r = run(`${J} console.log(JSON.stringify(judge(cell(50, 200, 400), pools.get('county|31109'), [{ unit: '100', num: 200, den: 400 }])))`);
    expect(r).toMatchObject({ kind: 'api_extra', status: 'MISMATCH', sub: 'origin_institution_absent_from_served_pool' });
  });
  test('without the served institution rows: an API pool that is a subset is unverifiable, a pool larger than the served one is a mismatch', () => {
    const r = run(`${J} console.log(JSON.stringify([judge(cell(50, 400, 800), pools.get('county|31109'), null), judge(cell(50, 100, 200), pools.get('county|31109'), null), judge(cell(50, 100, 200), undefined, null)]))`);
    expect(r[0]).toMatchObject({ kind: 'partial', unv: 'origin_not_published' });
    expect(r[1]).toMatchObject({ kind: 'unexplained', status: 'MISMATCH' });
    expect(r[2]).toMatchObject({ kind: 'partial', unv: 'origin_not_published' });
  });
  test('a served value on a pooled denominator under 100 is a mismatch (the documented low_n rule), a hidden one is suppressed by policy', () => {
    const r = run(`${J} const small = S.poolByGeo(S.apiInstitutions([row(102, 2012, 0.25, 41)], spec, 2012), 2012, place).get('county|31109');
      const hidden = { value: null, s: 2, why: 'low_n', ex: { numerator: 10, denominator: 41 } };
      const j = S.judgePooled({ r: hidden, decimals: 1, api: small, members: null, apiUnitsAll: all, level: 'county', gid: '31109', year: 2012, id: ${JSON.stringify(ID_ALL)} });
      console.log(JSON.stringify([judge(cell(24.39, 10, 41), small, null), j.res.status, j.res.sub]))`);
    expect(r[0]).toMatchObject({ kind: 'rule', status: 'MISMATCH', sub: 'served_value_with_denominator_under_100' });
    expect(r[1]).toBe('SUPPRESSED_BY_POLICY');
  });
});

describe('completion series (08_college_scorecard.py rules)', () => {
  const CF = `const crow = (id, yr, rate, coh, k = 'white') => ({ id, [yr + '.completion.completion_rate_4yr_150_' + k]: rate, [yr + '.completion.completion_cohort_4yr_150_' + k]: coh, [yr + '.completion.completion_rate_4yr_150nt']: rate, [yr + '.completion.completion_cohort_4yr_150nt']: coh });
    const rows = [crow(1, 2012, 0.5, 100), crow(2, 2012, 0.8, 300), crow(3, 2012, 0.9, 29), crow(4, 2012, 0.4, 100), crow(5, 2012, null, 100)];
    const counties = new Map([[1, '31055'], [2, '31055'], ['3', '31055'], ['4', null], ['5', '31001']].map(([k, v]) => [String(k), v]));
    const idx = S.completionIndex(rows, 2012, S.COMPLETION[${JSON.stringify(ID_COMP)}], counties);`;
  test('cohort-weighted mean, cohort under 30 and institutions without a county left out, state = every institution with a county, all = the 150nt fields', () => {
    const r = run(`${CF} console.log(JSON.stringify([idx.get('county|31055|white'), idx.get('state|31|white'), idx.get('state|31|all'), idx.get('county|31001|white') ?? null, idx.get('county|31055|black') ?? null]))`);
    expect(r[0]).toMatchObject({ value: 72.5, sc: 400 });   // (0.5 x 100 + 0.8 x 300) / 400 = 0.725
    expect(r[1]).toMatchObject({ value: 72.5, sc: 400 }); expect(r[2]).toMatchObject({ value: 72.5 }); expect(r[3]).toBeNull(); expect(r[4]).toBeNull();
  });
  test('PLANTED ERROR: a served value 0.1 off the API-derived pool is flagged; the exact value is verified; a value with no origin pool is flagged', () => {
    const r = run(`${CF} const j = (value, key) => { const x = S.judgeCompletion({ r: { value, s: 0, why: null, race: 'white' }, decimals: 1, entry: idx.get(key), year: 2012, level: 'county', gid: '31055', id: ${JSON.stringify(ID_COMP)} }); return [x.res.status, x.res.sub]; };
      console.log(JSON.stringify([j(72.5, 'county|31055|white'), j(72.6, 'county|31055|white'), j(50, 'county|31099|white')]))`);
    expect(r[0]).toEqual(['TRANSFORM_EXPLAINED', 'cohort_weighted_mean_pct']);
    expect(r[1][0]).toBe('MISMATCH'); expect(r[2]).toEqual(['MISMATCH', 'value_without_origin_estimate']);
  });
});

describe('run(): the whole path with hooks instead of the network, HD files and the served institution rows', () => {
  const RUN = `${API_FIXTURE}
    const ex = (n, d) => ({ numerator: n, denominator: d });
    const served = new Map([['county', new Map([[2012, new Map([
      [${JSON.stringify(ID_ALL)}, [{ gid: '31109', race: 'all', value: 47.62, s: 0, why: null, ex: ex(210, 441) }, { gid: '31055', race: 'all', value: 75, s: 0, why: null, ex: ex(300, 400) }, { gid: '31999', race: 'all', value: 60, s: 0, why: null, ex: ex(60, 100) }]],
      [${JSON.stringify(ID_COMP)}, [{ gid: '31055', race: 'white', value: 50, s: 0, why: null, ex: {} }]],
    ])]])]]);
    const completionRows = [{ id: 1, 'location.lat': 41.2, 'location.lon': -95.9, '2012.completion.completion_rate_4yr_150_white': 0.5, '2012.completion.completion_cohort_4yr_150_white': 100 }];
    const hooks = (entities) => ({ fetchYear: async (year, fields) => ({ status: 'ok', requests: 1, rows: [...api2012, ...completionRows.map((r) => ({ ...r }))].map((r) => ({ ...r })) }), geocode: async () => ({ status: 'ok', county: '31055' }), place, entities });
    const manifest = { ${JSON.stringify(ID_ALL)}: { decimals: 1 }, ${JSON.stringify(ID_COMP)}: { decimals: 1 } };
    const go = async (entities, extra = {}) => { out.length = 0; unv.length = 0; const detail = {}; const sum = await S.run({ servedByLevel: served, ids: [${JSON.stringify(ID_ALL)}, ${JSON.stringify(ID_COMP)}], manifest, levels: ['county'], years: null, rec, log: () => {}, detail, hooks: { ...hooks(entities), ...extra } }); return { out: [...out], unv: [...unv], sum, detail }; };`;
  test('exact pool verified, a pool with a closed institution and a pool with no API institution at all are UNVERIFIABLE, the completion cell is checked, requests are counted', () => {
    const r = run(`${RUN}
      const ent = new Map([[${JSON.stringify(ID_ALL + '|2012')}, [{ unit: '100', num: 200, den: 400 }, { unit: '102', num: 10, den: 41 }, { unit: '101', num: 300, den: 400 }, { unit: '998', num: 60, den: 100 }]]]);
      const x = await go(ent, { place: (u) => (u === '998' ? [['state', '31'], ['county', '31999']] : place(u)) });
      console.log(JSON.stringify({ out: x.out, unv: x.unv, req: x.sum.requests, series: x.detail.series }))`);
    const by = Object.fromEntries(r.out.map((o: any) => [o.id + '|' + o.gid, o]));
    expect(by[ID_ALL + '|31109']).toMatchObject({ status: 'TRANSFORM_EXPLAINED', served: 47.62 });
    expect(by[ID_ALL + '|31055']).toMatchObject({ status: 'TRANSFORM_EXPLAINED', served: 75 });
    expect(by[ID_COMP + '|31055']).toMatchObject({ status: 'TRANSFORM_EXPLAINED', served: 50, origin: 50 });
    expect(r.unv).toEqual([{ id: ID_ALL, level: 'county', year: 2012, gid: '31999', reason: 'origin_not_published' }]);
    expect(r.req).toBe(1); expect(r.series[ID_ALL]).toMatchObject({ cells: 3, exact: 2, partial: 1 });
  });
  test('PLANTED ERROR through run(): one served numerator or one completion value changed is reported as a MISMATCH, nothing is fixed', () => {
    const r = run(`${RUN}
      served.get('county').get(2012).get(${JSON.stringify(ID_ALL)})[1].ex.numerator = 301; served.get('county').get(2012).get(${JSON.stringify(ID_ALL)})[1].value = 75.25;
      served.get('county').get(2012).get(${JSON.stringify(ID_COMP)})[0].value = 50.1;
      const x = await go(null);
      console.log(JSON.stringify(x.out.filter((o) => o.status === 'MISMATCH').map((o) => [o.id, o.gid, o.sub, o.served, o.origin])))`);
    expect(r).toEqual([[ID_ALL, '31055', 'value_differs', 75.25, 75], [ID_COMP, '31055', 'value_differs', 50.1, 50]]);
  });
  test('a year the API cannot answer: missing (offline cache miss), blocked and not-found map to their reasons; nothing is verified', () => {
    const r = run(`${RUN}
      const reasons = [];
      for (const status of ['missing', 'blocked', 'nf']) { const x = await go(null, { fetchYear: async () => ({ status, requests: 1, rows: [] }) }); reasons.push([status, [...new Set(x.unv.map((u) => u.reason))], x.out.length]); }
      console.log(JSON.stringify(reasons))`);
    expect(r).toEqual([['missing', ['cache_miss_offline'], 0], ['blocked', ['source_blocked'], 0], ['nf', ['origin_not_published'], 0]]);
  });
  test('without the IPEDS HD placement a pooled cell stays unverifiable instead of guessing a geography', () => {
    const r = run(`${RUN}
      const x = await go(null, { place: undefined }); console.log(JSON.stringify(x.unv))`, { IPEDS_DIR: path.join(ROOT, 'no-such-ipeds-dir') });
    expect(r.filter((u: any) => u.id === ID_ALL).every((u: any) => u.reason === 'no_origin_rule_for_cell')).toBe(true);
  });
});

describe('breadcrumb recipes', () => {
  test('recipeFor writes a valid contract recipe per series, with no credential value, and nothing for a series that is not a Scorecard one', () => {
    const r = run(`const e = { origin: { system: 'ed-college-scorecard' }, decimals: 1 };
      const errs = {}; for (const id of [...Object.keys(S.POOLED), ${JSON.stringify(ID_COMP)}]) { const x = S.recipeFor(id, e); errs[id] = [x.kind, K.validateRecipe({ ...x.recipe, contract_version: 1, series_id: id })]; }
      console.log(JSON.stringify({ errs, other: S.recipeFor('nea_edu_scorecard_median_earnings_6yr_usd', e), wrongSystem: S.recipeFor(${JSON.stringify(ID_ALL)}, { origin: { system: 'unclassified' } }), leak: JSON.stringify(S.recipeFor(${JSON.stringify(ID_ALL)}, e)).match(/(api_key|key)=[A-Za-z0-9]{8,}/) }))`);
    expect(Object.keys(r.errs)).toHaveLength(14);
    for (const v of Object.values(r.errs) as any[]) { expect(v[0]).toBe('scorecard'); expect(v[1]).toEqual([]); }
    expect(r.other).toBeNull(); expect(r.wrongSystem).toBeNull(); expect(r.leak).toBeNull();
  });
});
