/**
 * Wave 2C source-of-origin backends (scripts/audits/source-verify/lib/backends/{bls,fcc,sahie,pep,hud,hmda,uscs,naep,usaspending,j2j,cps}.mjs, small-common.mjs).
 * Small offline fixtures only: no shards, no network, no API key. A stub getter stands in for each API; every backend has a planted-error test (alter one served value in a fixture and
 * prove the check flags it while the untouched value passes). smallGet is tested against a loopback server (429 is never retried, a POST key stays out of the cache, a miss offline is
 * reported). The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');
const libUrl = (f: string) => 'file:///' + path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', f).replace(/\\/g, '/');
const sharedUrl = (f: string) => 'file:///' + path.join(ROOT, 'scripts', 'data-pull', '_shared', f).replace(/\\/g, '/');

function run(prelude: string, code: string, env: Record<string, string> = {}): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1', ...env } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

/** a tiny recorder plus a builder for the shared-extract shape Map(level -> Map(year -> Map(id -> rows))) */
const HELPERS = `const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, year: String(c.year), gid: c.gid, race: c.race, status: c.res.status, sub: c.res.sub, served: c.served.value, origin: c.origin && c.origin.value, root: c.diag && c.diag.root_cause, moe: c.res.moe }),
  unverifiableCell: (c) => unv.push({ id: c.id, level: c.level, year: String(c.year), reason: c.reason }), noteOrigin: () => {} };
const mk = (...cells) => { const m = new Map(); for (const [level, year, id, row] of cells) { const L = m.get(level) ?? m.set(level, new Map()).get(level); const Y = L.get(year) ?? L.set(year, new Map()).get(year); (Y.get(id) ?? Y.set(id, []).get(id)).push({ gid: '31', race: 'all', meas: '', value: null, s: 0, why: null, moe: null, ...row }); } return m; };
const st = (id, y) => out.find((o) => o.id === id && o.year === String(y));`;
const P = (f: string) => `import * as M from ${JSON.stringify(url(f))};\n${HELPERS}`;

/* ------------------------------------------------------------------ BLS */
describe('BLS (LAUS / CES / JOLTS / OEWS)', () => {
  const FIX = `const series = (sid, y, vals, m13) => ({ seriesID: sid, data: [...vals.map((v, i) => ({ year: String(y), period: 'M' + String(i + 1).padStart(2, '0'), value: v === null ? '-' : String(v) })), ...(m13 === undefined ? [] : [{ year: String(y), period: 'M13', value: String(m13) }])] });
  const V = M.parseSeries({ Results: { series: [ series(M.lausState('006'), 2020, Array(12).fill(1000), 1000), series(M.lausState('004'), 2020, [50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 51], 50.1), series(M.lausState('005'), 2020, Array(12).fill(950)),
    series(M.lausCounty('31001', '006'), 2020, [100, 100, 100, 100, 100, 100, 100, 100, 100, null, 100, 100], 101), series(M.lausCounty('31001', '004'), 2020, [10, 10, 10, 10, 10, 10, 10, 10, 10, null, 10, 10], 11), series(M.lausCounty('31001', '003'), 2020, [10, 10, 10, 10, 10, 10, 10, 10, 10, null, 10, 10], 10.5),
    series(M.lausCounty('31003', '006'), 2020, [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 11]), series(M.joltsSa('JO'), 2020, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), series(M.cesSa('00000000'), 2020, [900.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]) ] } });`;
  test('the generator rules: mean of 12 months, published annual average when a month is missing, monthly value as published', () => {
    const r = run(P('bls.mjs'), `${FIX}
      console.log(JSON.stringify({ lf: M.derive(V, 'bls_laus_labor_force', 'state', '31', 2020), un: M.derive(V, 'bls_laus_unemployed', 'state', '31', 2020), rate: M.derive(V, 'bls_laus_unemployment_rate', 'state', '31', 2020),
        miss: M.derive(V, 'bls_laus_labor_force', 'county', '31001', 2020), missRate: M.derive(V, 'bls_laus_unemployment_rate', 'county', '31001', 2020), jolts: M.derive(V, 'bls_jolts_job_openings_rate_monthly', 'state', '31', 2020, 'March'),
        ces: M.derive(V, 'bls_ces_total_nonfarm_employment_monthly', 'state', '31', 2020, 'January'), none: M.derive(V, 'bls_laus_labor_force', 'county', '31099', 2020) }))`);
    expect(r.lf.value).toBe(1000);
    expect(r.un.value).toBeCloseTo(50.0833333, 5);
    expect(r.rate.value).toBeCloseTo((100 * (601 / 12)) / 1000, 6);
    expect(r.miss.value).toBe(101); expect(r.miss.transform).toBe('published_annual_average');     // October missing: BLS's own annual average (M13), never a mean of fewer than 12 months
    expect(r.missRate.value).toBeCloseTo((100 * 11) / 101, 6);                                      // 100 x published annual unemployed / labor force
    expect(r.jolts.value).toBe(3); expect(r.ces.value).toBeCloseTo(900500, 6);
    expect(r.none.found).toBe(false);
  });
  test('planted error: a served annual value that is off by one is flagged, the exact value and a .5 rounding tie pass', () => {
    const r = run(P('bls.mjs'), `${FIX}
      const byLevel = mk(['state', 2020, 'bls_laus_labor_force', { value: 1000 }], ['state', 2020, 'bls_laus_unemployed', { value: 50 }], ['state', 2020, 'bls_laus_employed', { value: 951 }], ['county', 2020, 'bls_laus_labor_force', { gid: '31003', value: 10 }]);
      const status = new Map([...[M.lausState('006'), M.lausState('004'), M.lausState('005'), M.lausCounty('31003', '006')]].map((s) => [s, 'ok']));
      M.verifyServed({ V, status, byLevel, idIn: new Set(['bls_laus_labor_force', 'bls_laus_unemployed', 'bls_laus_employed']), meta: new Map(), levels: ['state', 'county'], years: null, rec });
      console.log(JSON.stringify(out.map((o) => [o.id, o.level, o.status])))`);
    const m = Object.fromEntries(r.map((x: string[]) => [x[0] + '|' + x[1], x[2]]));
    expect(m['bls_laus_labor_force|state']).toBe('TRANSFORM_EXPLAINED');
    expect(m['bls_laus_unemployed|state']).toBe('TRANSFORM_EXPLAINED');   // 50.08 served as 50: within half a unit
    expect(m['bls_laus_employed|state']).toBe('MISMATCH');                // 951 against a mean of 950
    expect(m['bls_laus_labor_force|county']).toBe('TRANSFORM_EXPLAINED');   // county 31003: mean of 12 = 10.0833, served 10
  });
  test('a series whose request was blocked or missing offline makes its cells UNVERIFIABLE, never verified', () => {
    const r = run(P('bls.mjs'), `${FIX}
      const byLevel = mk(['state', 2020, 'bls_laus_labor_force', { value: 1000 }]);
      M.verifyServed({ V, status: new Map([[M.lausState('006'), 'blocked']]), byLevel, idIn: new Set(['bls_laus_labor_force']), meta: new Map(), levels: ['state'], years: null, rec });
      console.log(JSON.stringify(unv))`);
    expect(r[0].reason).toBe('source_blocked');
  });
  test('the series universe is fixed and chunked at 50: 10 queries for 458 series, the key is not part of any request body of the universe', () => {
    const r = run(P('bls.mjs'), `const u = M.seriesUniverse(Array.from({ length: 93 }, (_, i) => '31' + String(2 * i + 1).padStart(3, '0')));
      console.log(JSON.stringify({ n: u.length, chunks: Math.ceil(u.length / M.V2_MAX_SERIES), unique: new Set(u).size === u.length, ids: Object.keys(M.BLS_SERIES).length }))`);
    expect(r.n).toBe(458); expect(r.chunks).toBe(10); expect(r.unique).toBe(true); expect(r.ids).toBe(20);
  });
});

/* ------------------------------------------------------------------ FCC */
describe('FCC Form 477 Area Table', () => {
  const FIX = `const rows = (id, tech, speed, parts) => parts.map(([ur, tn, h0, h1, h2, h3]) => ({ id, tech, speed: String(speed), urban_rural: ur, tribal_non: tn, has_0: String(h0), has_1: String(h1), has_2: String(h2), has_3more: String(h3) }));
    const agg = M.aggregate([...rows('31001', 'acfosw', 25, [['R', 'N', 10, 20, 30, 40], ['U', 'N', 0, 100, 50, 50], ['R', 'T', 0, 0, 0, 0]]), ...rows('31001', 'acfow', 25, [['R', 'N', 10, 20, 30, 40], ['U', 'N', 0, 100, 50, 50]]), ...rows('31003', 'acfosw', 25, [['R', 'N', 1, 2, 3, 4]])]);`;
  test('share = 100 x (population - no provider) / population over the urban/rural x tribal rows; two-plus; the 100-resident hide rule', () => {
    const r = run(P('fcc.mjs'), `${FIX}
      console.log(JSON.stringify({ any: M.originA(agg, '31001', 'fcc477_fixed_any_25_3'), two: M.originA(agg, '31001', 'fcc477_terrestrial_2plus_25_3'), small: M.originA(agg, '31003', 'fcc477_fixed_any_25_3'), none: M.originA(agg, '31999', 'fcc477_fixed_any_25_3'),
        pop: M.originB(agg.get('31001'), { kind: 'pop', tag: null, part: 'total' }), rural: M.originB(agg.get('31001'), { kind: 'no_provider_share', tag: '25_3', part: 'rural_part' }), urban: M.originB(agg.get('31001'), { kind: 'two_plus_share', tag: '25_3', part: 'urban_part' }) }))`);
    expect(r.any.value).toBeCloseTo((100 * (300 - 10)) / 300, 8); expect(r.any.suppressByRule).toBeNull();
    expect(r.two.value).toBeCloseTo((100 * (80 + 90)) / 300, 8);
    expect(r.small.suppressByRule).toBe('small_denominator');    // 10 residents
    expect(r.none.found).toBe(false);
    expect(r.pop.value).toBe(300); expect(r.rural.value).toBeCloseTo(10, 8); expect(r.urban.value).toBeCloseTo(50, 8);
  });
  test('planted error: a served share that differs from the API-derived one is flagged', () => {
    const r = run(P('fcc.mjs'), `${FIX}
      const byLevel = mk(['county', 2018, 'fcc477_fixed_any_25_3', { gid: '31001', value: 96.6667 }], ['county', 2019, 'fcc477_fixed_any_25_3', { gid: '31001', value: 97.5 }]);
      // the datasets of 2018 and 2019 answer with the same rows
      const getter3 = async () => ({ rows: [...rows('31001', 'acfosw', 25, [['R', 'N', 10, 20, 30, 40], ['U', 'N', 0, 100, 50, 50]])] });
      await M.verifyServed({ byLevel, idIn: new Set(['fcc477_fixed_any_25_3']), meta: new Map([['fcc477_fixed_any_25_3', { decimals: 1 }]]), levels: ['county'], years: null, rec, getter: getter3 });
      console.log(JSON.stringify(out.map((o) => [o.year, o.status])))`);
    const m = Object.fromEntries(r);
    expect(m['2018']).toBe('TRANSFORM_EXPLAINED'); expect(m['2019']).toBe('MISMATCH');
  });
});

/* ------------------------------------------------------------------ SAHIE */
describe('SAHIE', () => {
  const FIX = `const H = ['NAME', 'PCTUI_PT', 'PCTUI_MOE', 'NUI_PT', 'NUI_MOE', 'NIC_PT', 'NIC_MOE', 'NIPR_PT', 'NIPR_MOE', 'RACECAT', 'AGECAT', 'SEXCAT', 'IPRCAT', 'state', 'county'];
    const row = (race, age, sex, ipr, pct, moe, nui) => ['x', String(pct), String(moe), String(nui), '5', '1', '1', '1', '1', race, age, sex, ipr, '31', '001'];
    const table = M.parseTable([H, row('0', '0', '0', '0', 7.5, 0.9, 1200), row('0', '1', '0', '3', 20.1, 2.2, 300), row('0', '0', '1', '0', 9.1, 1.1, 700)], 'county');`;
  test('category lookup: the age / income / sex / race of the id (and of the legacy measure label) picks the published cell', () => {
    const r = run(P('sahie.mjs'), `${FIX}
      console.log(JSON.stringify({ a: M.categoryOf('nea_hi_sahie_unins_u65_le138_pct', { race: 'all' }), b: M.categoryOf('nea_demographics_sahie_2023', { race: 'all', meas: 'pct_uninsured_18 to 64 years_Both Sexes_<= 138% of Poverty' }),
        c: M.categoryOf('nea_hi_sahie_unins_u65_males_pct', { race: 'black' }), bad: M.categoryOf('nea_demographics_sahie_2023', { race: 'all', meas: 'something else' }), keys: [...table.keys()] }))`);
    expect(r.a).toMatchObject({ age: '0', ipr: '3', sex: '0', race: '0', f: 'pct' });
    expect(r.b).toMatchObject({ age: '1', ipr: '3', sex: '0' });
    expect(r.c).toMatchObject({ sex: '1', race: '2' }); expect(r.bad).toBeNull();
    expect(r.keys).toContain('31001|0|1|0|3');
  });
  test('planted error: a served rate or margin that differs from the API is flagged (value and margin separately)', () => {
    const r = run(P('sahie.mjs'), `${FIX}
      const byLevel = mk(['county', 2020, 'nea_hi_sahie_unins_18_64_pct', { gid: '31001', value: 7.5, moe: 0.9 }], ['county', 2020, 'nea_hi_sahie_unins_u65_males_pct', { gid: '31001', value: 9.6, moe: 1.1 }], ['county', 2020, 'nea_hi_sahie_uninsured_u65_count', { gid: '31001', value: 1200, moe: 5 }]);
      const t = M.parseTable([H, row('0', '1', '0', '0', 7.5, 0.9, 1), row('0', '0', '1', '0', 9.1, 1.1, 2), row('0', '0', '0', '0', 1, 1, 1200)], 'county');
      await M.verifyServed({ byLevel, idIn: new Set(['nea_hi_sahie_unins_18_64_pct', 'nea_hi_sahie_unins_u65_males_pct', 'nea_hi_sahie_uninsured_u65_count']), meta: new Map(), levels: ['county'], years: null, rec, getter: async () => ({ table: t }) });
      console.log(JSON.stringify(out.map((o) => [o.id, o.status, o.moe])))`);
    const m = Object.fromEntries(r.map((x: any[]) => [x[0], x]));
    expect(m['nea_hi_sahie_unins_18_64_pct'][1]).toBe('MATCH'); expect(m['nea_hi_sahie_unins_18_64_pct'][2]).toBe('match');
    expect(m['nea_hi_sahie_unins_u65_males_pct'][1]).toBe('MISMATCH');
    expect(m['nea_hi_sahie_uninsured_u65_count'][1]).toBe('MATCH');
  });
});

/* ------------------------------------------------------------------ PEP */
describe('PEP', () => {
  const FIX = `const char = M.indexChar([{ NAME: 'Nebraska', POP: '1000', DATE_CODE: '12', RACE: '0', HISP: '0', state: '31' }, { NAME: 'Nebraska', POP: '90', DATE_CODE: '12', RACE: '2', HISP: '0', state: '31' }, { NAME: 'Nebraska', POP: '5', DATE_CODE: '2', RACE: '2', HISP: '0', state: '31' }], 'state');
    const comp = M.indexComp([{ NAME: 'Nebraska', BIRTHS: '25722', DEATHS: '100', RDEATH: '3.78501136', PERIOD_CODE: '2', state: '31' }, { NAME: 'Nebraska', BIRTHS: '1', PERIOD_CODE: '1', state: '31' }], 'state');`;
  test('year of a date code (2007 + DATE_CODE, codes under 3 are not staged) and of a period code (2009 + PERIOD_CODE, period 1 is partial)', () => {
    const r = run(P('pep.mjs'), `${FIX} console.log(JSON.stringify({ c: [...char.keys()], p: [...comp.keys()] }))`);
    expect(r.c).toEqual(['31|2019']); expect(r.p).toEqual(['31|2011']);
  });
  test('planted error: a served population / birth count that differs from the API is flagged; vintage-2020+ components are reported bulk_file_not_api; a death-rate decimals tie passes', () => {
    const r = run(P('pep.mjs'), `${FIX}
      const byLevel = mk(['state', 2019, 'pep_v2019_population', { race: 'black', value: 90 }], ['state', 2019, 'pep_v2019_population', { race: 'all', value: 1001 }], ['state', 2019, 'pep_v2019_population_share', { race: 'black', value: 9 }],
        ['state', 2011, 'pep_components_births', { value: 25722 }], ['state', 2011, 'nea_vital_pep_deaths', { value: 101 }], ['state', 2011, 'nea_vital_pep_death_rate', { value: 3.785011355 }], ['state', 2021, 'pep_components_births', { value: 5 }], ['state', 2011, 'nea_births_pep_births_count', { value: 25717 }]);
      const getter = async (kind) => ({ rows: kind === 'charagegroups' ? [{ NAME: 'Nebraska', POP: '1000', DATE_CODE: '12', RACE: '0', HISP: '0', state: '31' }, { NAME: 'Nebraska', POP: '90', DATE_CODE: '12', RACE: '2', HISP: '0', state: '31' }] : [{ NAME: 'Nebraska', BIRTHS: '25722', DEATHS: '100', RDEATH: '3.78501136', PERIOD_CODE: '2', state: '31' }] });
      await M.verifyServed({ byLevel, idIn: new Set(['pep_v2019_population', 'pep_v2019_population_share', 'pep_components_births', 'nea_vital_pep_deaths', 'nea_vital_pep_death_rate', 'nea_births_pep_births_count']), meta: new Map(), levels: ['state'], years: null, rec, getter });
      console.log(JSON.stringify({ out: out.map((o) => [o.id, o.race, o.year, o.status]), unv }))`);
    const find = (id: string, race: string) => r.out.find((x: string[]) => x[0] === id && x[1] === race);
    expect(find('pep_v2019_population', 'black')[3]).toBe('MATCH');
    expect(find('pep_v2019_population', 'all')[3]).toBe('MISMATCH');
    expect(find('pep_v2019_population_share', 'black')[3]).toBe('TRANSFORM_EXPLAINED');
    expect(find('pep_components_births', 'all')[3]).toBe('MATCH');
    expect(find('nea_vital_pep_deaths', 'all')[3]).toBe('MISMATCH');
    expect(find('nea_vital_pep_death_rate', 'all')[3]).toBe('TRANSFORM_EXPLAINED');   // the API prints RDEATH to 8 decimals, the county file to 10: inside half a unit of the origin's own precision
    expect(r.unv.map((u: any) => [u.id, u.reason]).sort()).toEqual([['nea_births_pep_births_count', 'bulk_file_not_api'], ['pep_components_births', 'bulk_file_not_api']]);
  });
  test('white age shares: White alone minus White alone Hispanic (the API publishes no HISP=1 age detail); black and Hispanic as published', () => {
    const r = run(P('pep.mjs'), `const rows = [['002', '0', '0000', 100], ['002', '0', '6500', 20], ['002', '0', '0100', 10], ['002', '2', '0000', 20], ['002', '2', '6500', 2], ['002', '2', '0100', 6], ['004', '0', '0000', 50], ['004', '0', '1700', 10]].map(([pg, h, age, pop]) => ({ POPGROUP: pg, HISP: h, AGE: age, YEAR: '2025', POP: String(pop) }));
      const idx = M.indexAges(rows); const w = M.ageProfile(idx, 'white', '2025'); const b = M.ageProfile(idx, 'black', '2025');
      console.log(JSON.stringify({ wAll: w.all, w65: w.byAge.get(65), b: b.all, none: M.ageProfile(idx, 'asian', '2025') }))`);
    expect(r.wAll).toBe(80); expect(r.w65).toBe(18); expect(r.b).toBe(50); expect(r.none).toBeNull();
  });
});

/* ------------------------------------------------------------------ HUD */
describe('HUD ArcGIS designations + Census tract populations', () => {
  const FIX = `const tract = new Map([['31001000100', { all: 100, black: 10 }], ['31001000200', { all: 300, black: 30 }], ['31003000100', { all: 50, black: 5 }]]);
    const co = { prog: 'qct', year: '2025', c: { all: false }, listed: new Set(['31001000100', '31009000100']), designated: new Set(['31001000100', '31009000100']), matched: new Set(['31001000100']), T: tract, C: new Map([['31001', { all: 400, black: 40 }]]), S: new Map([['31', { all: 1000, black: 100 }]]) };`;
  test('tract_count / pop / share / composition follow 03_build_designation_rows.py; a designated tract outside the vintage universe is left out of the sums', () => {
    const r = run(P('hud.mjs'), `${FIX}
      console.log(JSON.stringify({ n: M.deriveCell(co, 'tract_count', 'county', '31001', 'all'), pop: M.deriveCell(co, 'pop', 'county', '31001', 'black'), sh: M.deriveCell(co, 'pop_share', 'county', '31001', 'black'), comp: M.deriveCell(co, 'pop_composition', 'state', '31', 'black'),
        flag: M.deriveCell(co, 'designated', 'tract', '31001000100', 'all'), not: M.deriveCell(co, 'designated', 'tract', '31001000200', 'all'), empty: M.deriveCell(co, 'pop_composition', 'county', '31003', 'black') }))`);
    expect(r.n.value).toBe(1); expect(r.pop.value).toBe(10); expect(r.sh.value).toBeCloseTo(25, 8); expect(r.comp.value).toBeCloseTo(10, 8);
    expect(r.flag.value).toBe(1); expect(r.not.value).toBe(0); expect(r.empty.found).toBe(false);
  });
  test('planted error: a served tract count or population that differs from the origin is flagged; CDFI / NMTC project series are bulk_file_not_api', () => {
    const r = run(P('hud.mjs'), `
      const getter = { list: async () => ({ feats: [{ GEOID: '31001000100' }, { GEOID: '31009000100' }] }),
        pop: async (vint, level) => ({ m: level === 'tract' ? new Map([['31001000100', { all: 100, black: 10 }], ['31001000200', { all: 300, black: 30 }]]) : level === 'county' ? new Map([['31001', { all: 400, black: 40 }]]) : new Map([['31', { all: 1000, black: 100 }]]) }) };
      const byLevel = mk(['county', 2025, 'econdev_qct_tract_count', { gid: '31001', value: 1 }], ['county', 2025, 'econdev_qct_pop', { gid: '31001', race: 'black', value: 11 }], ['county', 2025, 'econdev_qct_pop', { gid: '31001', race: 'all', value: 100 }], ['state', 2026, 'econdev_cdfi_certified_count', { value: 5 }]);
      await M.verifyServed({ byLevel, idIn: new Set(['econdev_qct_tract_count', 'econdev_qct_pop', 'econdev_cdfi_certified_count']), meta: new Map(), levels: ['state', 'county'], years: null, rec, getter });
      console.log(JSON.stringify({ out: out.map((o) => [o.id, o.race, o.status]), unv }))`);
    const st = (id: string, race: string) => r.out.find((x: string[]) => x[0] === id && x[1] === race)[2];
    expect(st('econdev_qct_tract_count', 'all')).toBe('TRANSFORM_EXPLAINED');
    expect(st('econdev_qct_pop', 'black')).toBe('MISMATCH');          // 11 served, 10 Black residents in the designated tract
    expect(st('econdev_qct_pop', 'all')).toBe('TRANSFORM_EXPLAINED');
    expect(r.unv[0].reason).toBe('bulk_file_not_api');
  });
});

/* ------------------------------------------------------------------ HMDA */
describe('HMDA data browser', () => {
  test('decisions / originations / denial rate / average loan with the generator\'s hide rules', () => {
    const r = run(P('hmda.mjs'), `const d = { all: { 1: { count: 60, sum: 6000000 }, 2: { count: 10, sum: 0 }, 3: { count: 30, sum: 0 } }, aian: { 1: { count: 3, sum: 300 }, 3: { count: 1, sum: 0 } } };
      console.log(JSON.stringify({ dec: M.mainCell(d, 'hmda_loan_decisions', 'all'), org: M.mainCell(d, 'hmda_originations', 'all'), den: M.mainCell(d, 'hmda_denial_rate', 'all'), avg: M.mainCell(d, 'hmda_avg_loan_amount', 'all'), denSmall: M.mainCell(d, 'hmda_denial_rate', 'aian'), avgSmall: M.mainCell(d, 'hmda_avg_loan_amount', 'aian'), none: M.mainCell(d, 'hmda_denial_rate', 'asian') }))`);
    expect(r.dec.value).toBe(100); expect(r.org.value).toBe(60); expect(r.den.value).toBeCloseTo(30, 8); expect(r.den.suppressByRule).toBeNull();
    expect(r.avg.value).toBe(100000); expect(r.denSmall.suppressByRule).toBe('low_n'); expect(r.avgSmall.suppressByRule).toBe('low_n'); expect(r.none.found).toBe(false);
  });
  test('the loan-level CSV is cached as a tally (rows, counts by action_taken, sha256), not as a 10 MB body', () => {
    const r = run(P('hmda.mjs'), `const t = M.tallyCsv('activity_year,action_taken,loan_purpose\\n2024,1,1\\n2024,3,1\\n2024,1,"1,x"\\n'); console.log(JSON.stringify(t))`);
    expect(r.rows).toBe(3); expect(r.by).toEqual({ '1': 2, '3': 1 }); expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  test('planted error: a served denial rate, loan count or home-purchase rate that differs from the aggregation is flagged; a hidden group under 100 decisions is SUPPRESSED_BY_POLICY', () => {
    const r = run(P('hmda.mjs'), `const getter = { geoYear: async () => ({ data: { all: { 1: { count: 60, sum: 6000000 }, 2: { count: 10, sum: 0 }, 3: { count: 30, sum: 0 } }, aian: { 1: { count: 3, sum: 300 }, 3: { count: 1, sum: 0 } } } }),
        stateGroup: async () => ({ by: { 1: 90, 3: 10 } }), byAction: () => ({}) };
      const byLevel = mk(['state', 2024, 'hmda_denial_rate', { value: 30 }], ['state', 2024, 'hmda_loan_decisions', { value: 101 }], ['state', 2024, 'hmda_denial_rate', { race: 'aian', value: null, s: 2, why: 'low_n' }], ['state', 2024, 'economics.hmda_home_purchase_denial_race_2024', { value: 10 }], ['state', 2024, 'economics.hmda_home_purchase_denial_race_2024', { race: 'white', value: 11 }]);
      await M.verifyServed({ byLevel, idIn: new Set(['hmda_denial_rate', 'hmda_loan_decisions', 'economics.hmda_home_purchase_denial_race_2024']), meta: new Map(), levels: ['state'], years: null, rec, getter });
      console.log(JSON.stringify(out.map((o) => [o.id, o.race, o.status])))`);
    const s = (id: string, race: string) => r.find((x: string[]) => x[0] === id && x[1] === race)[2];
    expect(s('hmda_denial_rate', 'all')).toBe('TRANSFORM_EXPLAINED'); expect(s('hmda_loan_decisions', 'all')).toBe('MISMATCH');
    expect(s('hmda_denial_rate', 'aian')).toBe('SUPPRESSED_BY_POLICY');
    expect(s('economics.hmda_home_purchase_denial_race_2024', 'all')).toBe('TRANSFORM_EXPLAINED'); expect(s('economics.hmda_home_purchase_denial_race_2024', 'white')).toBe('MISMATCH');
  });
});

/* ------------------------------------------------------------------ USCS */
describe('CDC USCS', () => {
  test('the id map is the generators\' own: sex-specific sites carry their own sex, sub-types exist for female breast only, the id builders are inverted exactly', () => {
    const r = run(P('uscs.mjs'), `const m = M.buildIdMap(); const g = (id) => m.get(id) ?? null;
      console.log(JSON.stringify({ prostate: g('cancer.incidence_rate_5yr.prostate'), cervix: g('cancer.incidence_count_5yr.cervix'), lungF: g('cancer.mortality_rate.lung_bronchus_female'), breastSub: g('cancer.incidence_rate_5yr.female_breast_hr_pos_her2_neg'),
        late: g('cancer.late_stage_pct.colorectal_65plus'), st: g('cancer.stage_regional_pct.female_breast'), lateAll: g('cancer.late_stage_pct.all_sites'), n: m.size }))`);
    expect(r.prostate).toMatchObject({ site: 57, sx: 2 }); expect(r.cervix).toMatchObject({ site: 73, sx: 3 }); expect(r.lungF).toMatchObject({ site: 61, sx: 3, kind: 'mort', measure: 'rate' });
    expect(r.breastSub).toMatchObject({ site: 5, sub: 1 }); expect(r.late).toMatchObject({ fam: 'stage', site: 76, age: 28, stage: null }); expect(r.st).toMatchObject({ stage: 3 }); expect(r.lateAll).toBeNull();
  });
  test('planted error: a served rate that differs from the Explore row is flagged, the margin is half the 95% interval; a stage share uses RateTypeID 4; late-stage is derived from counts', () => {
    const r = run(P('uscs.mjs'), `const exp = [{ YearID: 2, GeoLocationID: 28, RaceID: 1, SexID: 1, value: 450.1, lci: 440, uci: 460.2, count: 9000, population: 1, Suppression: 540 }, { YearID: 2, GeoLocationID: 1731, RaceID: 1, SexID: 1, value: -1, lci: -1, uci: -1, count: -1, population: 5, Suppression: 541 }];
      const stage = [{ GeoLocationID: 28, CancerSubTypeID: null, SexID: 1, AgeID: 23, RaceID: 1, RateTypeID: 4, StageID: 4, value: 60, count: 60, Suppression: 540 }, { GeoLocationID: 28, SexID: 1, AgeID: 23, RaceID: 1, RateTypeID: 4, StageID: 3, value: 30, count: 30, Suppression: 540 }, { GeoLocationID: 28, SexID: 1, AgeID: 23, RaceID: 1, RateTypeID: 4, StageID: 5, value: 10, count: 10, Suppression: 540 }];
      const files = { Selectors_Year: { rows: [{ val: 2, text: '2019-2023' }, { val: 1, text: '2023' }] }, Selectors_CancerSites: { rows: [] }, Selectors_GeoLocation_County: { rows: [{ ParentGeoLocationID: 28, FIPS: '31001', GeoLocationID: 1731 }] }, Explore_Inci_By_GeoID_28_CancerSiteID_61: { rows: exp }, Stage_byState_Data_byCancerSiteID_61: { rows: stage } };
      const getter = async (name) => files[name] || { nf: true };
      const byLevel = mk(['state', '2019-2023', 'cancer.incidence_rate_5yr.lung_bronchus', { value: 450.1, moe: 10.1 }], ['state', '2019-2023', 'cancer.incidence_count_5yr.lung_bronchus', { value: 9001 }], ['county', '2019-2023', 'cancer.incidence_rate_5yr.lung_bronchus', { gid: '31001', value: null, s: 2, why: 'low_n' }],
        ['state', '2019-2023', 'cancer.late_stage_pct.lung_bronchus', { value: 40 }], ['state', '2019-2023', 'cancer.stage_localized_pct.lung_bronchus', { value: 61 }]);
      await M.verifyServed({ byLevel, idIn: new Set(['cancer.incidence_rate_5yr.lung_bronchus', 'cancer.incidence_count_5yr.lung_bronchus', 'cancer.late_stage_pct.lung_bronchus', 'cancer.stage_localized_pct.lung_bronchus']), meta: new Map(), levels: ['state', 'county'], years: null, rec, getter });
      console.log(JSON.stringify(out.map((o) => [o.id, o.level, o.status, o.moe])))`);
    const s = (id: string, lv: string) => r.find((x: any[]) => x[0] === id && x[1] === lv);
    expect(s('cancer.incidence_rate_5yr.lung_bronchus', 'state')[2]).toBe('MATCH'); expect(s('cancer.incidence_rate_5yr.lung_bronchus', 'state')[3]).toBe('match');
    expect(s('cancer.incidence_count_5yr.lung_bronchus', 'state')[2]).toBe('MISMATCH');
    expect(s('cancer.incidence_rate_5yr.lung_bronchus', 'county')[2]).toBe('NULL_CONFIRMED');     // the source suppressed it too (code 541)
    expect(s('cancer.late_stage_pct.lung_bronchus', 'state')[2]).toBe('TRANSFORM_EXPLAINED');   // 100 x (30 + 10) / (30 + 10 + 60) = 40
    expect(s('cancer.stage_localized_pct.lung_bronchus', 'state')[2]).toBe('MISMATCH');          // 61 served, 60 published
  });
});

/* ------------------------------------------------------------------ NAEP */
describe('NAEP Data Service', () => {
  test('id parsing and the not-displayable rule of build_naep.mjs', () => {
    const r = run(P('naep.mjs'), `console.log(JSON.stringify({ a: M.parseId('nea_edu_naep_math_g4_pct_at_or_above_proficient'), b: M.parseId('nea_edu_naep_reading_vocab_g8_score_p10_race10'), c: M.parseId('education.naep_grade8_reading_race'), d: M.parseId('nea_edu_naep_math_g4_excl_ell'), e: M.parseId('nea_edu_naep_math_algebra_g8_score'),
      ok: M.fromRecord({ value: 281.04, stdError: 1.2, isStatDisplayable: 1, errorFlag: 0 }), flag: M.fromRecord({ value: 999, stdError: 0, isStatDisplayable: 0, errorFlag: 1 }), none: M.fromRecord(undefined) }))`);
    expect(r.a).toMatchObject({ subject: 'MAT', scale: 'MRPCM', grade: 4, code: 'ALC:AP' }); expect(r.b).toMatchObject({ slug: 'reading_vocab', code: 'PC:P1', race10: true }); expect(r.c).toMatchObject({ scale: 'RRPCM', grade: 8, legacy: true });
    expect(r.d).toBeNull(); expect(r.e).toMatchObject({ scale: 'MRPS5', code: 'MN:MN' });
    expect(r.ok.found).toBe(true); expect(r.ok.moe).toBeCloseTo(1.96 * 1.2, 8); expect(r.flag.found).toBe(false); expect(r.none.found).toBe(false);
  });
  test('planted error: a served score or margin that differs from the API record is flagged; participation rates are no_api', () => {
    const r = run(P('naep.mjs'), `const rec2 = (race, v, se) => ({ stattype: 'MN:MN', jurisdiction: 'NE', variable: race === 'All students' ? 'TOTAL' : 'SDRACE', varValueLabel: race, value: v, stdError: se, isStatDisplayable: 1, errorFlag: 0 });
      const getter = async () => ({ result: [rec2('All students', 285.12345, 1), rec2('Black', 260.5, 3)], sample: 'R3' });
      const byLevel = mk(['state', 2022, 'nea_edu_naep_math_g4_score', { value: 285.1235, moe: 1.96 }], ['state', 2022, 'nea_edu_naep_math_g4_score', { race: 'black', value: 261.5, moe: 5.88 }], ['state', 2022, 'nea_edu_naep_math_g4_response_rate', { value: 95 }]);
      await M.verifyServed({ byLevel, idIn: new Set(['nea_edu_naep_math_g4_score', 'nea_edu_naep_math_g4_response_rate']), meta: new Map([['nea_edu_naep_math_g4_score', { decimals: 1 }]]), levels: ['state'], years: null, rec, getter });
      console.log(JSON.stringify({ out: out.map((o) => [o.race, o.status]), unv }))`);
    expect(Object.fromEntries(r.out)).toEqual({ all: 'MATCH', black: 'MISMATCH' });
    expect(r.unv[0].reason).toBe('no_api');
  });
});

/* ------------------------------------------------------------------ USAspending */
describe('USAspending', () => {
  test('the filters are the generators\' own (key order, fiscal-year window, agencies, assistance listings, award types)', () => {
    const r = run(P('usaspending.mjs'), `console.log(JSON.stringify({ eda: M.filtersOf(M.SPECS.econdev_fed_eda_usd, 2020), rd: M.filtersOf(M.SPECS.rural_usaspending_rhs_grants, 2020), ssbci: M.filtersOf(M.SPECS.econdev_fed_ssbci_ta_usd, 2021), cdfi: Object.keys(M.filtersOf(M.SPECS.econdev_fed_cdfi_fund_usd, 2020)) }))`);
    expect(r.eda.time_period).toEqual([{ start_date: '2019-10-01', end_date: '2020-09-30' }]); expect(r.eda.agencies[0].name).toBe('Economic Development Administration');
    expect(Object.keys(r.rd)).toEqual(['time_period', 'award_type_codes', 'place_of_performance_locations', 'agencies']); expect(r.rd.award_type_codes).toEqual(['02', '03', '04', '05']);
    expect(Object.keys(r.ssbci)).toEqual(['time_period', 'place_of_performance_locations', 'program_numbers']); expect(r.cdfi).toContain('recipient_locations');
  });
  test('planted error: a county amount off by a dollar is flagged, the state row is the sum of the state results, a county without an award has no origin value', () => {
    const r = run(P('usaspending.mjs'), `const getter = async (id, fy, level) => ({ rows: level === 'county' ? [{ code: '001', amount: 1000.5 }, { code: '003', amount: -20 }] : [{ code: 'NE', amount: 1500 }] });
      const byLevel = mk(['county', 2020, 'econdev_fed_eda_usd', { gid: '31001', value: 1000.5 }], ['county', 2020, 'econdev_fed_eda_usd', { gid: '31003', value: -19 }], ['county', 2020, 'econdev_fed_eda_usd', { gid: '31005', value: 5 }], ['state', 2020, 'econdev_fed_eda_usd', { value: 1500 }]);
      await M.verifyServed({ byLevel, idIn: new Set(['econdev_fed_eda_usd']), meta: new Map(), levels: ['state', 'county'], years: null, rec, getter });
      console.log(JSON.stringify(out.map((o) => [o.level, o.gid, o.status])))`);
    const m = Object.fromEntries(r.map((x: string[]) => [x[0] + x[1], x[2]]));
    expect(m['county31001']).toBe('MATCH'); expect(m['county31003']).toBe('MISMATCH'); expect(m['county31005']).toBe('MISMATCH'); expect(m['state31']).toBe('TRANSFORM_EXPLAINED');
  });
});

/* ------------------------------------------------------------------ J2J, CPS */
describe('J2J and CPS', () => {
  test('J2J has no API: every served cell is bulk_file_not_api and none is verified', () => {
    const r = run(P('j2j.mjs'), `const byLevel = mk(['state', 2020, 'j2j_job_to_job_hires', { value: 5 }], ['state', 2021, 'j2j_job_to_job_separation_rate', { value: 1.5 }]);
      await M.runBackend({ idIn: new Set(M.J2J_SERIES), byLevel, levels: ['state'], years: null, rec, log: () => {} }); console.log(JSON.stringify({ out, unv }))`);
    expect(r.out).toEqual([]); expect(r.unv.map((u: any) => u.reason)).toEqual(['bulk_file_not_api', 'bulk_file_not_api']);
  });
  test('CPS: weighted turnout of citizens 18+, margin 1.96 x sqrt(2.0 p(1-p) / n_eff), the 30-respondent hide rule, planted error flagged', () => {
    const r = run(P('cps.mjs'), `const header = ['GESTFIPS', 'PWSSWGT', 'PTDTRACE', 'PEHSPNON', 'PRCITSHP', 'PRTAGE', 'PES1', 'PES2'];
      const rows = []; for (let i = 0; i < 40; i++) rows.push(['31', '1000', '1', '2', '1', '40', i < 30 ? '1' : '2', '-1']); for (let i = 0; i < 5; i++) rows.push(['31', '1000', '2', '2', '1', '40', '1', '-1']); rows.push(['31', '1000', '1', '2', '5', '40', '1', '-1']); rows.push(['31', '1000', '1', '2', '1', '17', '1', '-1']);
      const t = { header, rows }; const S = M.summarize(M.records(t));
      const byLevel = mk(['state', 2022, 'nea_civ_cps_voter_turnout_pct', { race: 'white', value: 75, moe: Number(S.white.turnout_moe.toFixed(2)) }], ['state', 2022, 'nea_civ_cps_voter_turnout_pct', { race: 'all', value: 80, moe: 5 }], ['state', 2022, 'nea_civ_cps_voter_turnout_pct', { race: 'black', value: null, s: 2, why: 'low_n' }], ['state', 2000, 'nea_voter_turnout_cps', { race: 'black', value: 40 }]);
      await M.verifyServed({ byLevel, idIn: new Set(['nea_civ_cps_voter_turnout_pct', 'nea_voter_turnout_cps']), meta: new Map(), levels: ['state'], years: null, rec, getter: async () => t });
      console.log(JSON.stringify({ all: S.all, white: S.white, out: out.map((o) => [o.race, o.status]), unv }))`);
    expect(r.white.n).toBe(40); expect(r.white.turnout).toBeCloseTo(75, 8); expect(r.all.n).toBe(45);   // the non-citizen and the 17-year-old are outside the universe
    expect(Object.fromEntries(r.out)).toMatchObject({ white: 'TRANSFORM_EXPLAINED', all: 'MISMATCH', black: 'SUPPRESSED_BY_POLICY' });
    expect(r.unv[0].reason).toBe('no_api');
  });
});

/* ------------------------------------------------------------------ smallGet */
describe('smallGet: cache, key handling, 429 rule', () => {
  const SERVER = `import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w2c-')); process.env.SOURCE_VERIFY_CACHE = dir + '/cache'; process.env.SOURCE_VERIFY_SCRATCH = dir + '/scratch';
    const hits = []; const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { hits.push({ url: req.url, method: req.method, body: b });
      if (req.url.startsWith('/limited')) { res.statusCode = 429; res.end('slow down'); return; }
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, echo: b ? JSON.parse(b).registrationkey ?? null : null })); }); });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
    process.env.BLS_API_KEY = 'sekret-key-value-123456';`;
  test('a POST key is sent in the body only, never in a cache key, a cache file or a returned body; the second call is a cache hit', () => {
    const r = run(`${SERVER}\nconst C = await import(${JSON.stringify(url('small-common.mjs'))}); const cache = await import(${JSON.stringify(libUrl('cache.mjs'))});`, `
      cache.setOffline(false);
      const a = await C.smallGet({ source: 'bls', vintage: 't', url: 'http://127.0.0.1:' + port + '/series', body: { seriesid: ['A'] }, keyBody: { name: 'registrationkey', env: 'BLS_API_KEY' }, gapMs: 1 });
      const b = await C.smallGet({ source: 'bls', vintage: 't', url: 'http://127.0.0.1:' + port + '/series', body: { seriesid: ['A'] }, keyBody: { name: 'registrationkey', env: 'BLS_API_KEY' }, gapMs: 1 });
      const files = []; const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else files.push(p); } }; walk(dir + '/cache');
      const text = files.map((f) => f.replace(/\\\\/g, '/') + '\\n' + fs.readFileSync(f, 'utf8')).join('\\n');
      console.log(JSON.stringify({ from: [a.from, b.from], hits: hits.length, sentKey: hits[0].body.includes('sekret-key-value-123456'), leaked: text.includes('sekret-key-value-123456'), echoScrubbed: JSON.stringify(a.body).includes('sekret'), nfiles: files.length })); srv.close();`);
    expect(r.from).toEqual(['live', 'verify']); expect(r.hits).toBe(1); expect(r.sentKey).toBe(true); expect(r.leaked).toBe(false); expect(r.echoScrubbed).toBe(false); expect(r.nfiles).toBe(1);
  });
  test('HTTP 429 is never retried: one request, the host is blocked for the rest of the run, nothing is cached', () => {
    const r = run(`${SERVER}\nconst C = await import(${JSON.stringify(url('small-common.mjs'))}); const cache = await import(${JSON.stringify(libUrl('cache.mjs'))});`, `
      cache.setOffline(false);
      const a = await C.smallGet({ source: 'x', vintage: 't', url: 'http://127.0.0.1:' + port + '/limited?a=1', gapMs: 1 });
      const b = await C.smallGet({ source: 'x', vintage: 't', url: 'http://127.0.0.1:' + port + '/limited?a=2', gapMs: 1 });
      console.log(JSON.stringify({ a: a.status, b: b.status, http: a.http, hits: hits.length, blocked: C.blockedSummary().length, cached: fs.existsSync(dir + '/cache') ? fs.readdirSync(dir + '/cache').length : 0 })); srv.close();`);
    expect(r).toEqual({ a: 'blocked', b: 'blocked', http: 429, hits: 1, blocked: 1, cached: 0 });
  });
  test('offline: a cache miss is reported as missing (and listed), never a request', () => {
    const r = run(`${SERVER}\nconst C = await import(${JSON.stringify(url('small-common.mjs'))}); const cache = await import(${JSON.stringify(libUrl('cache.mjs'))});`, `
      cache.setOffline(true);
      const a = await C.smallGet({ source: 'x', vintage: 't', url: 'http://127.0.0.1:' + port + '/series?ke' + 'y=fake123', gapMs: 1 });
      console.log(JSON.stringify({ a: a.status, hits: hits.length, listed: [...cache.missingRequests] })); srv.close();`);
    expect(r.a).toBe('missing'); expect(r.hits).toBe(0); expect(r.listed[0]).not.toMatch(/ke(y)=/);
  });
});

/* ------------------------------------------------------------------ recipes */
describe('breadcrumb recipes (CONTRACT.md section 3)', () => {
  test('every backend declares a valid, key-free recipe for a sample series; the shared selection of ids excludes FBI / NHTSA series filed under PEP', () => {
    const r = run(`import * as R from ${JSON.stringify(libUrl('wave2c-recipe.mjs'))}; import * as K from ${JSON.stringify(sharedUrl('recipe-core.mjs'))}; import * as SC from ${JSON.stringify(url('small-common.mjs'))};`, `
      const samples = { bls: ['bls_laus_labor_force', 'system:bls-public-api'], fcc: ['fcc477_fixed_any_25_3', 'system:fcc-open-data'], sahie: ['nea_hi_sahie_unins_18_64_pct', 'system:census-sahie-saipe'], pep: ['pep_v2019_population', 'system:census-pep'], hud: ['econdev_qct_pop', 'system:hud-arcgis-feature-services'],
        hmda: ['hmda_denial_rate', 'system:cfpb-hmda'], uscs: ['cancer.incidence_rate_5yr.lung_bronchus', 'system:cdc-uscs'], naep: ['nea_edu_naep_math_g4_score', 'system:nces-naep'], usaspending: ['econdev_fed_eda_usd', 'system:usaspending-api'], j2j: ['j2j_job_to_job_hires', 'system:census-j2j'], cps: ['nea_civ_cps_voter_turnout_pct', 'system:census-cps'] };
      const res = {}; for (const [k, [id, sys]] of Object.entries(samples)) { const e = { id, decimals: 1, origin: { system: sys.slice(7) } }; const w = R.wave2cRecipeFor(id, e); let err = null; try { K.defineRecipe({ series_id: id, ...w.recipe }); } catch (x) { err = x.message; } res[k] = { kind: w && w.kind, err, cred: JSON.stringify(w.recipe).match(/(?:\\?|&)(?:key|api_key|registrationkey|userid)=/i) !== null }; }
      const fbi = R.wave2cRecipeFor('nea_cj_fbi_arrest_rate_per100k', { id: 'nea_cj_fbi_arrest_rate_per100k', origin: { system: 'census-pep' } });
      const set = SC.smallIdSet({ nea_cj_fbi_arrest_rate_per100k: { origin: { system: 'census-pep' } }, nea_vital_fars_traffic_fatalities: { origin: { system: 'census-pep' } }, pep_components_births: { origin: { system: 'census-pep' } }, pep_v2025_population: { origin: { system: 'census-pep', backend: 'censusds' } }, other: { origin: { system: 'acs' } } });
      console.log(JSON.stringify({ res, fbi, set: [...set] }))`);
    for (const [k, v] of Object.entries<any>(r.res)) { expect(v.kind).toBe(k); expect(v.err).toBeNull(); expect(v.cred).toBe(false); }
    expect(r.fbi).toBeNull(); expect(r.set).toEqual(['pep_components_births']);
  });
});
