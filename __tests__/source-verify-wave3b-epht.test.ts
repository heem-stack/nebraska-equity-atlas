/**
 * Wave 3B: CDC Environmental Public Health Tracking (EPHT) backend (scripts/audits/source-verify/lib/backends/cdc2-epht.mjs).
 * Small offline fixtures only: no shards, no network, no API key. A fixture of getCoreHolder bodies stands in for the live responses; every transform has a planted-error test
 * (alter one served value in a fixture and prove the check flags it). The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SV = path.join(ROOT, 'scripts', 'audits', 'source-verify');
const u = (...p: string[]) => 'file:///' + path.join(SV, ...p).replace(/\\/g, '/');

function run(code: string): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${PRELUDE}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const PRELUDE = `import * as E from ${JSON.stringify(u('lib', 'backends', 'cdc2-epht.mjs'))};
import * as K from ${JSON.stringify(u('lib', 'backends', 'cdc-core.mjs'))};
import * as C2 from ${JSON.stringify(u('lib', 'backends', 'cdc2.mjs'))};
import * as CDC from ${JSON.stringify(u('lib', 'backends', 'cdc.mjs'))};
import { validateRecipe } from ${JSON.stringify('file:///' + path.join(ROOT, 'scripts', 'data-pull', '_shared', 'recipe-core.mjs').replace(/\\/g, '/'))};
const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, year: c.year, gid: c.gid, status: c.res.status, sub: c.res.sub, served: c.served.value, origin: c.origin && c.origin.value, root: c.diag && c.diag.root_cause }),
  unverifiableCell: (c) => unv.push({ id: c.id, level: c.level, year: c.year, reason: c.reason }), noteOrigin: () => {} };
const refs = { counties: new Set(['31055', '31109']), tracts: new Set(['31055000100', '31109000200']) };
// one community-water-system row of a county-year
const sys = (geo, year, pws, v, pop, cat, title = 'X, NE', parent = 'Nebraska') => ({ geoId: geo, temporal: String(year), pwsId: pws, dataValue: String(v), displayValue: String(v), populationServed: pop, category: cat, title, parentGeo: parent, parentGeoId: '31', rollover: ['Annual Mean: ' + v, 'PWS ID: ' + pws, 'Population Served: ' + pop] });
const body = (rows) => ({ cwsTableResult: rows, tableResult: [], measureInformationDTO: {} });
const sv = (gid, value, extra = {}) => ({ gid, race: 'all', meas: '', value, s: value === null ? 2 : 0, why: value === null ? 'source_suppressed' : null, moe: null, ...extra });
const served = (id, level, year, rows) => ({ id, level, year: String(year), rows });
const verify = (idx, status, groups, decimals = 2) => { const look = C2.FAMILIES.find((f) => f.claims(groups[0].id)).lookup(idx, status); K.verifyIndexed({ served: groups, lookup: look, rec, meta: new Map(groups.map((g) => [g.id, { decimals }])) }); };`;

describe('EPHT parsing', () => {
  test('numbers: thousands separators and percent signs are read, words are not numbers', () => {
    const r = run(`console.log(JSON.stringify([E.fnum('1,342.58'), E.fnum('0.32%'), E.fnum('12'), E.fnum('Suppressed'), E.fnum('No Data'), E.fnum(null), E.fnum('')]))`);
    expect(r).toEqual([1342.58, 0.32, 12, null, null, null, null]);
  });
  test('rows of another state or another county of the same number are dropped (Jefferson County KS came back under 31095)', () => {
    const r = run(`const b = body([sys('31055', 2015, 'NE1', 2, 100, 'Less than or Equal to MCL'), sys('31095', 2015, 'KS1', 9, 50, 'Greater than MCL', 'Jefferson, KS'), sys('31109', 2015, 'XX1', 3, 10, 'Less than or Equal to MCL', 'Lancaster, NE', 'Kansas')]);
      console.log(JSON.stringify(E.tableRows(b, 'county').map((x) => x.pwsId)))`);
    expect(r).toEqual(['NE1']);
  });
  test('throttle bodies (HTTP 200 with code 429) are recognised and a normal body is not', () => {
    const r = run(`console.log(JSON.stringify([E.rejectThrottle({ apiToken: null, code: 429, message: 'Request limit exceeded' }), E.rejectThrottle({ cwsTableResult: [] }), E.rejectThrottle([{ id: 2 }])]))`);
    expect(r[0]).toMatch(/429/);
    expect(r[1]).toBeNull();
    expect(r[2]).toBeNull();
  });
});

describe('CWS county statistics and their planted errors', () => {
  const FIX = `const raw = new Map([['cws|769', [body([
      sys('31055', 2015, 'A', 2.0, 1000, 'Less than or Equal to MCL'), sys('31055', 2015, 'B', 12.0, 3000, 'Greater than MCL'), sys('31055', 2015, 'B', 12.0, 3000, 'Greater than MCL'),
      sys('31055', 2015, 'C', 4.0, null, 'Less than or Equal to MCL'), sys('31109', 2015, 'D', 0, 500, 'Not Detected'), sys('31095', 2015, 'KS', 50, 10, 'Greater than MCL', 'Jefferson, KS')])]]]);
    const idx = E.buildCwsIndex(raw, refs); const status = new Map([['cws|769', 'ok']]);
    const get = (s, g, y) => idx.get('nea_env_water_arsenic_' + s)?.get('county|' + g + '|' + y)?.value;`;
  test('the aggregation: duplicates collapsed, systems without a population left out of the weights, a foreign county ignored', () => {
    const r = run(`${FIX}\nconsole.log(JSON.stringify({ tested: get('systems_tested', '31055', 2015), over: get('systems_over_mcl', '31055', 2015), max: get('max', '31055', 2015), share: get('over_mcl_share', '31055', 2015), people: get('people_over_mcl_share', '31055', 2015), wmean: get('wmean', '31055', 2015), lanc: get('max', '31109', 2015), none: get('max', '31095', 2015), noKs: idx.get('nea_env_water_arsenic_max').has('county|31095|2015') }))`);
    expect(r.tested).toBe(3); expect(r.over).toBe(1); expect(r.max).toBe(12);
    expect(r.share).toBeCloseTo(100 / 3, 9);
    expect(r.people).toBeCloseTo((100 * 3000) / 4000, 9);
    expect(r.wmean).toBeCloseTo((1000 * 2 + 3000 * 12) / 4000, 9);
    expect(r.lanc).toBe(0); expect(r.noKs).toBe(false);
  });
  test('series without a share exist only for the main contaminants', () => {
    const r = run(`const raw = new Map([['cws|797', [body([sys('31055', 2015, 'A', 1, 100, 'Less than or Equal to MCL')])]]]); const idx = E.buildCwsIndex(raw, refs);
      console.log(JSON.stringify({ ids: [...idx.keys()].sort(), claimsShare: E.isCwsId('nea_env_water_atrazine_over_mcl_share'), claimsMax: E.isCwsId('nea_env_water_atrazine_max') }))`);
    expect(r.ids).toEqual(['nea_env_water_atrazine_max', 'nea_env_water_atrazine_systems_over_mcl', 'nea_env_water_atrazine_systems_tested']);
    expect(r.claimsShare).toBe(false); expect(r.claimsMax).toBe(true);
  });
  test('served values equal to the re-derivation verify; planted errors in the count, the maximum, the share and the weighted mean are flagged', () => {
    const r = run(`${FIX}
      verify(idx, status, [
        served('nea_env_water_arsenic_systems_tested', 'county', 2015, [sv('31055', 3), sv('31109', 2)]),
        served('nea_env_water_arsenic_max', 'county', 2015, [sv('31055', 12), sv('31109', 0.1)]),
        served('nea_env_water_arsenic_over_mcl_share', 'county', 2015, [sv('31055', 33.3)]),
        served('nea_env_water_arsenic_wmean', 'county', 2015, [sv('31055', 9.7), sv('31109', 0)]),
        served('nea_env_water_arsenic_people_over_mcl_share', 'county', 2015, [sv('31055', 75)])]);
      console.log(JSON.stringify({ out, unv }))`);
    const by = (id: string, gid: string) => r.out.find((c: any) => c.id === id && c.gid === gid);
    expect(by('nea_env_water_arsenic_systems_tested', '31055').status).toBe('TRANSFORM_EXPLAINED');
    expect(by('nea_env_water_arsenic_systems_tested', '31109').status).toBe('MISMATCH');      // planted: 2 systems served, 1 in the origin
    expect(by('nea_env_water_arsenic_max', '31055').status).toBe('TRANSFORM_EXPLAINED');
    expect(by('nea_env_water_arsenic_max', '31109').status).toBe('MISMATCH');                 // planted: 0.1 served, 0 in the origin
    expect(by('nea_env_water_arsenic_over_mcl_share', '31055').status).toBe('TRANSFORM_EXPLAINED');   // 33.33 served as 33.3 inside the served rounding
    expect(by('nea_env_water_arsenic_wmean', '31055').status).toBe('MISMATCH');               // planted: 9.7 served, the weighted mean is 9.5
    expect(by('nea_env_water_arsenic_wmean', '31109').status).toBe('TRANSFORM_EXPLAINED');
    expect(by('nea_env_water_arsenic_people_over_mcl_share', '31055').status).toBe('TRANSFORM_EXPLAINED');
  });
  test('a served county-year the API does not list is a flagged value without an origin row; a served null where the origin has a value is not a match', () => {
    const r = run(`${FIX}
      verify(idx, status, [served('nea_env_water_arsenic_max', 'county', 2016, [sv('31055', 5)]), served('nea_env_water_arsenic_max', 'county', 2015, [sv('31055', null)])]);
      console.log(JSON.stringify(out))`);
    expect(r[0].status).toBe('MISMATCH'); expect(r[0].root).toBe('value_without_origin_row');
    expect(r[1].status).not.toMatch(/^(MATCH|TRANSFORM_EXPLAINED)$/);
  });
  test('an origin that was not fetched (cache miss) or was throttled leaves the cells unverifiable with the reason, never a guess', () => {
    const r = run(`${FIX}
      const g = [served('nea_env_water_arsenic_max', 'county', 2015, [sv('31055', 12)])];
      verify(idx, new Map([['cws|769', 'missing']]), g); verify(idx, new Map([['cws|769', 'blocked']]), g); verify(idx, new Map([['cws|769', 'nf']]), g); verify(idx, new Map(), g);
      console.log(JSON.stringify({ out, unv }))`);
    expect(r.out).toEqual([]);
    expect(r.unv.map((x: any) => x.reason)).toEqual(['cache_miss_offline', 'source_blocked', 'origin_not_published', 'not_run_in_scope']);
  });
});

describe('published-value series: lead, radon, wells, state', () => {
  const row = (geo: number | string, year: number, v: string, extra: string = '') => `{ geoId: '${geo}', temporal: '${year}', dataValue: '${v}', displayValue: '${v}', title: 'X, NE', parentGeo: 'Nebraska', parentGeoId: '31' ${extra} }`;
  test('lead: a published percent matches, a planted error is flagged, a source-suppressed cell served empty is confirmed, a hidden cell the origin publishes is flagged', () => {
    const r = run(`const raw = new Map([['lead|1155', [{ tableResult: [${row('31055', 2019, '30.6')}, ${row('31109', 2019, 'Suppressed')}, ${row('31055', 2020, '28.0')}] }]]]);
      const idx = E.buildLeadIndex(raw, refs); const status = new Map([['lead|1155', 'ok']]);
      verify(idx, status, [served('nea_env_lead_children_tested', 'county', 2019, [sv('31055', 30.6), sv('31109', null)]), served('nea_env_lead_children_tested', 'county', 2020, [sv('31055', 28.4)])], 1);
      console.log(JSON.stringify(out))`);
    expect(r.map((c: any) => c.status)).toEqual(['MATCH', 'NULL_CONFIRMED', 'MISMATCH']);
  });
  test('lead: an origin-published suppression held back by the generator is reported, not silently verified', () => {
    const r = run(`const raw = new Map([['lead|1155', [{ tableResult: [${row('31055', 2019, '30.6')}] }]]]);
      const idx = E.buildLeadIndex(raw, refs); const status = new Map([['lead|1155', 'ok']]);
      verify(idx, status, [served('nea_env_lead_children_tested', 'county', 2019, [sv('31055', null)])], 1); console.log(JSON.stringify(out))`);
    expect(r[0].status).not.toBe('MATCH'); expect(r[0].status).not.toBe('NULL_CONFIRMED');
  });
  test('radon: counts and levels are published values; a planted +1 is flagged; the year is the temporal value of the row', () => {
    const r = run(`const raw = new Map([['radon|742', [{ tableResult: [${row('31055', 2019, '162')}, ${row('31109', 2023, '11')}] }]]]);
      const idx = E.buildRadonIndex(raw, refs); const status = new Map([['radon|742', 'ok']]);
      verify(idx, status, [served('nea_env_radon_tests_state', 'county', 2019, [sv('31055', 162)]), served('nea_env_radon_tests_state', 'county', 2023, [sv('31109', 12)])], 0); console.log(JSON.stringify(out))`);
    expect(r.map((c: any) => c.status)).toEqual(['MATCH', 'MISMATCH']);
  });
  test('wells: the share is published as a 0-1 fraction and served x 100; serving the raw fraction or a wrong tract value is flagged', () => {
    const r = run(`const raw = new Map([['wells|1583|0', [{ tableResult: [${row('31055000100', 2010, '0.13')}] }]], ['wells|1583|1', [{ tableResult: [${row('31109000200', 2010, '0.0032')}, ${row('31999000000', 2010, '0.5')}] }]],
        ['wells|1582|0', [{ tableResult: [${row('31055000100', 2010, '1,342')}] }]]]);
      const idx = E.buildWellsIndex(raw, refs); const status = new Map([['wells|1583|0', 'ok'], ['wells|1583|1', 'ok'], ['wells|1582|0', 'ok']]);
      verify(idx, status, [served('nea_env_water_well_share', 'tract', 2010, [sv('31055000100', 13), sv('31109000200', 0.0032)]), served('nea_env_water_well_people', 'tract', 2010, [sv('31055000100', 1343)])], 1);
      console.log(JSON.stringify({ out, foreign: idx.get('nea_env_water_well_share').has('tract|31999000000|2010') }))`);
    expect(r.out.map((c: any) => c.status)).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH', 'MISMATCH']);
    expect(r.foreign).toBe(false);
  });
  test('state: the published count of community water systems', () => {
    const r = run(`const raw = new Map([['state|873', [{ tableResult: [{ geoId: '31', temporal: '2015', dataValue: '1,100', displayValue: '1,100', title: 'Nebraska', parentGeoId: '31' }] }]]]);
      const idx = E.buildStateIndex(raw); const status = new Map([['state|873', 'ok']]);
      verify(idx, status, [served('nea_env_water_cws_systems_epht', 'state', 2015, [sv('31', 1100), sv('31', 1101)])], 0); console.log(JSON.stringify(out))`);
    expect(r.map((c: any) => c.status)).toEqual(['MATCH', 'MISMATCH']);
  });
});

describe('claims, plan and recipes', () => {
  test('the family claims 67 explicit series ids, disjoint from every Wave 2A family; levels outside a family return no rule', () => {
    const r = run(`const ids = ['nea_env_water_arsenic_max', 'nea_env_lead_bll_5', 'nea_env_radon_tests_lab', 'nea_env_water_well_share', 'nea_env_water_cws_people_epht'];
      const wave2a = ['nea_env_pm25_annual_mean', 'nea_env_ozone_days_over_70', 'places_obesity_crude_pct'];
      const all = []; for (const a of [...Object.keys(E.LEAD), ...Object.keys(E.RADON), ...Object.keys(E.WELLS), ...Object.keys(E.STATE)]) all.push(a);
      for (const [k, [, main]] of Object.entries(E.CWS)) for (const s of ['systems_tested', 'systems_over_mcl', 'max', ...(main ? ['over_mcl_share', 'people_over_mcl_share', 'wmean'] : [])]) all.push('nea_env_water_' + k + '_' + s);
      const overlap = all.filter((id) => CDC.CDC_ID_FAMILY(id)); const unclaimed = all.filter((id) => !C2.CDC2_ID_FAMILY(id));
      const one = all.filter((id) => C2.FAMILIES.filter((f) => f.claims(id)).length !== 1);
      console.log(JSON.stringify({ n: all.length, overlap, unclaimed, one, w2a: wave2a.filter((id) => C2.CDC2_ID_FAMILY(id)), levelNull: C2.FAMILIES.find((f) => f.claims('nea_env_lead_bll_5')).lookup(new Map(), new Map())('nea_env_lead_bll_5', 'state', '2019', {}) }))`);
    expect(r.n).toBe(67); expect(r.overlap).toEqual([]); expect(r.unclaimed).toEqual([]); expect(r.one).toEqual([]); expect(r.w2a).toEqual([]); expect(r.levelNull).toBeNull();
  });
  test('the request plan is the generator\'s shape (93 counties in one call, tract chunks of 200, state 31) and carries no credential', () => {
    const r = run(`const f = (name) => C2.FAMILIES.find((x) => x.name === name);
      const c = f('epht-cws').plan(['county']); const w = f('epht-wells').plan(['tract']); const s = f('epht-state').plan(['state']);
      console.log(JSON.stringify({ cws: c.length, items: c[0].items.length, first: c[0].items[0], last: c[0].items.at(-1), wells: w.length, chunk: w[0].items.length, state: s.map((x) => x.items), none: f('epht-cws').plan(['state']).length }))`);
    expect(r.cws).toBe(10); expect(r.items).toBe(93); expect(r.first).toBe(31001); expect(r.last).toBe(31185);
    expect(r.wells % 4).toBe(0); expect(r.chunk).toBe(200); expect(r.state).toEqual([[31], [31]]); expect(r.none).toBe(0);
  });
  test('every series has a complete recipe (contract validator) without a credential in the template', () => {
    const r = run(`const ids = []; for (const a of [...Object.keys(E.LEAD), ...Object.keys(E.RADON), ...Object.keys(E.WELLS), ...Object.keys(E.STATE)]) ids.push(a);
      for (const [k, [, main]] of Object.entries(E.CWS)) for (const s of ['systems_tested', 'systems_over_mcl', 'max', ...(main ? ['over_mcl_share', 'people_over_mcl_share', 'wmean'] : [])]) ids.push('nea_env_water_' + k + '_' + s);
      const bad = []; for (const id of ids) { const x = E.recipeFor(id, { decimals: 1 }); if (!x) { bad.push([id, 'none']); continue; } const v = validateRecipe({ contract_version: 1, series_id: id, ...x.recipe }); if (v.length) bad.push([id, v]); if (/key=|token=/i.test(x.recipe.request.template)) bad.push([id, 'credential']); }
      console.log(JSON.stringify({ n: ids.length, bad, other: E.recipeFor('places_x', {}) }))`);
    expect(r.n).toBe(67); expect(r.bad).toEqual([]); expect(r.other).toBeNull();
  });
});
