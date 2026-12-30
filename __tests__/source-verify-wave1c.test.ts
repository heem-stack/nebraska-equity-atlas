/**
 * Wave 1C source-of-origin backends (scripts/audits/source-verify/lib/backends/{qwi,...}.mjs).
 * Small offline fixtures only: no shards, no network, no API key. A fake table getter stands in for the Census API; every backend has a
 * planted-error test (alter one served value in a fixture and prove the check flags it). The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');
const libUrl = (f: string) => 'file:///' + path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', f).replace(/\\/g, '/');

function run(prelude: string, code: string, env: Record<string, string> = {}): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1', ...env } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

/* ------------------------------------------------------------------ QWI */
const QWI = `import * as Q from ${JSON.stringify(url('qwi.mjs'))};
import { Recorder } from ${JSON.stringify(libUrl('recorder.mjs'))};
import os from 'node:os'; import path from 'node:path'; import fs from 'node:fs';`;
const qrun = (code: string) => run(QWI, code);

/** a tiny recorder: collects the per-cell results the backend reports */
const FAKE_REC = `const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, year: c.year, gid: c.gid, race: c.race, status: c.res.status, sub: c.res.sub, served: c.served.value, origin: c.origin && c.origin.value, root: c.diag && c.diag.root_cause }),
  unverifiableCell: (c) => unv.push({ id: c.id, level: c.level, year: c.year, reason: c.reason }), noteOrigin: () => {} };`;

describe('QWI annual rules (mirror of workforce_jobs/lehd/qwi_build.py annual())', () => {
  test('mean of four published quarters; sum for flows; turnover is 100 x mean quarterly rate', () => {
    const r = qrun(`const q = (v, f = '1') => ({ X: [v, f] });
      const qs = { 1: q(10), 2: q(20), 3: q(30), 4: q(41) };
      console.log(JSON.stringify([Q.annual(qs, 'X', 'mean'), Q.annual(qs, 'X', 'sum'), Q.annual({1:q(0.1),2:q(0.2),3:q(0.3),4:q(0.4)}, 'X', 'rate100')]))`);
    expect(r[0].value).toBe(25.25);
    expect(r[1].value).toBe(101);
    expect(r[2].value).toBeCloseTo(25, 10);
  });

  test('a suppressed (flag 5), unavailable (-1/-2/11) or null quarter makes the year unpublished; a real zero (flag 1) stays', () => {
    const r = qrun(`const g = (v, f) => ({ X: [v, f] });
      const ok = (f) => Q.annual({ 1: g(5, '1'), 2: g(5, '1'), 3: g(5, '1'), 4: g(5, f) }, 'X', 'mean');
      console.log(JSON.stringify({ f1: ok('1'), f5: ok('5'), fm1: ok('-1'), f11: ok('11'), nul: Q.annual({ 1: g(5,'1'), 2: g(null,'1'), 3: g(5,'1'), 4: g(5,'1') }, 'X', 'mean'),
        zero: Q.annual({ 1: g(0,'1'), 2: g(0,'1'), 3: g(0,'1'), 4: g(0,'1') }, 'X', 'mean'), none: Q.annual({ 1: null, 2: null, 3: null, 4: null }, 'X', 'mean'), three: Q.annual({ 1: g(1,'1'), 2: g(1,'1'), 3: g(1,'1') }, 'X', 'mean') }))`);
    expect(r.f1.value).toBe(5);
    expect(r.f5.value).toBeNull(); expect(r.f5.why).toBe('quarter_suppressed_flag_5');
    expect(r.fm1.value).toBeNull(); expect(r.fm1.why).toBe('quarter_not_available');
    expect(r.f11.value).toBeNull();
    expect(r.nul.value).toBeNull();
    expect(r.zero.value).toBe(0);
    expect(r.none.status).toBe('none');
    expect(r.three.value).toBeNull(); expect(r.three.why).toBe('incomplete_year');
  });
});

describe('QWI request building and series mapping', () => {
  test('the request is credential-free, has a fixed parameter order, and carries the status flags', () => {
    const r = qrun(`console.log(JSON.stringify(Q.requestUrl({ ds: 'rh', vars: ['Emp', 'EarnS'], params: { race: 'A2', ethnicity: 'A1', industry: '00', ownercode: 'A05' } }, 'county', 2020, 3)))`);
    expect(r).toBe('https://api.census.gov/data/timeseries/qwi/rh?get=Emp,sEmp,EarnS,sEarnS&for=county:*&in=state:31&year=2020&quarter=3&race=A2&ethnicity=A1&industry=00&ownercode=A05');
    expect(r).not.toMatch(/key=/i);
  });

  test('every served QWI series id has a profile; race and measure names map to the API codes', () => {
    const r = qrun(`const p = (id, race, meas) => Q.profileFor(id, { race, meas });
      console.log(JSON.stringify({ base: p('qwi_avg_employment', 'black', ''), own: p('qwi_avg_employment_all_ownership', 'hispanic', ''), ind: p('qwi_avg_monthly_earnings_by_industry', 'white', 'Manufacturing'),
        sex: p('qwi_hires_by_sex', 'all', 'Female'), age: p('qwi_avg_employment_by_age_group', 'all', 'Ages 25 to 34'), edu: p('qwi_separations_by_education', 'all', "Bachelor's degree or advanced degree"), bad: p('qwi_avg_employment', 'martian', ''), ids: Q.QWI_SERIES.length }))`);
    expect(r.base.fetch.params).toEqual({ race: 'A2', ethnicity: 'A1', industry: '00', ownercode: 'A05' });
    expect(r.base.fetch.ds).toBe('rh');
    expect(r.own.fetch.params.ownercode).toBe('A00'); expect(r.own.fetch.params.ethnicity).toBe('A2');
    expect(r.ind.fetch.params.industry).toBe('31-33');
    expect(r.sex.fetch).toMatchObject({ ds: 'sa', params: { sex: '2', agegrp: 'A00', education: 'E0', industry: '00', ownercode: 'A05' } });
    expect(r.age.fetch.params).toMatchObject({ sex: '0', agegrp: 'A04' });
    expect(r.edu.fetch).toMatchObject({ ds: 'se', params: { sex: '0', education: 'E4', industry: '00' } });
    expect(r.bad).toBeNull();
    expect(r.ids).toBeGreaterThanOrEqual(26);
  });
});

/** fixture: Nebraska all-race, Emp for 2020: quarters 100, 110, 120, 131 -> annual mean 115.25 (served rounds to 115) */
const FIXTURE = `
const tbl = (rowsByGid) => ({ rows: rowsByGid });
const quarters = { 1: 100, 2: 110, 3: 120, 4: 131 };
const getter = async (req) => {
  // req: { fetch: { ds, vars, params }, level, year, quarter }
  if (req.fetch.ds !== 'rh' || req.year !== 2020 || req.fetch.params.race !== 'A0') return { nf: true };
  const v = quarters[req.quarter];
  const gids = req.level === 'state' ? ['31'] : ['31001', '31003'];
  const m = new Map();
  for (const g of gids) m.set(g, { Emp: [g === '31003' && req.quarter === 2 ? null : v, g === '31003' && req.quarter === 2 ? '5' : '1'], EarnS: [3000 + req.quarter, '1'] });
  return { rows: m };
};
`;

describe('QWI verifyServed (offline fixture)', () => {
  test('a served annual mean equal to the origin mean (within whole-number rounding) is TRANSFORM_EXPLAINED; a suppressed origin quarter makes a served value a MISMATCH', () => {
    const r = qrun(`${FIXTURE}${FAKE_REC}
      const served = [
        { id: 'qwi_avg_employment', level: 'state', year: '2020', rows: [{ gid: '31', race: 'all', meas: '', value: 115, s: 0, why: null, moe: null }] },
        { id: 'qwi_avg_employment', level: 'county', year: '2020', rows: [
          { gid: '31001', race: 'all', meas: '', value: 115, s: 0, why: null, moe: null },
          { gid: '31003', race: 'all', meas: '', value: 110, s: 0, why: null, moe: null },
          { gid: '31003', race: 'all', meas: '', value: null, s: 2, why: 'low_n', moe: null },
          { gid: '31999', race: 'all', meas: '', value: 7, s: 0, why: null, moe: null }] },
      ];
      await Q.verifyServed({ served, getter, rec, meta: new Map([['qwi_avg_employment', { decimals: 0 }]]) });
      console.log(JSON.stringify({ out, unv }))`);
    const by = (g: string, i = 0) => r.out.filter((c: any) => c.gid === g)[i];
    expect(by('31').status).toBe('TRANSFORM_EXPLAINED');
    expect(by('31001').status).toBe('TRANSFORM_EXPLAINED');
    expect(by('31003', 0).status).toBe('MISMATCH');           // origin quarter 2 is flag 5 (suppressed): the year is unpublished, yet a value is served
    expect(by('31003', 0).root).toBe('quarter_suppressed_flag_5');
    expect(by('31003', 1).status).toBe('NULL_CONFIRMED');      // served hidden/null, origin has no annual value either
    expect(by('31999').status).toBe('MISMATCH');               // no origin record at all
  });

  test('PLANTED ERROR: altering one served value by more than the rounding is flagged', () => {
    const r = qrun(`${FIXTURE}${FAKE_REC}
      const mk = (v) => [{ id: 'qwi_avg_employment', level: 'state', year: '2020', rows: [{ gid: '31', race: 'all', meas: '', value: v, s: 0, why: null, moe: null }] }];
      const m = new Map([['qwi_avg_employment', { decimals: 0 }]]);
      await Q.verifyServed({ served: mk(115), getter, rec, meta: m });
      await Q.verifyServed({ served: mk(116), getter, rec, meta: m });
      await Q.verifyServed({ served: mk(1150), getter, rec, meta: m });
      console.log(JSON.stringify(out.map((c) => [c.served, c.status, c.sub])))`);
    expect(r[0][1]).toBe('TRANSFORM_EXPLAINED');
    expect(r[1][1]).toBe('MISMATCH');
    expect(r[2][1]).toBe('MISMATCH');
  });

  test('an offline cache miss makes the cell UNVERIFIABLE cache_miss_offline, never a mismatch', () => {
    const r = qrun(`${FAKE_REC}
      const getter = async () => ({ missing: true });
      await Q.verifyServed({ served: [{ id: 'qwi_avg_employment', level: 'state', year: '2020', rows: [{ gid: '31', race: 'all', meas: '', value: 115, s: 0, why: null, moe: null }] }], getter, rec, meta: new Map() });
      console.log(JSON.stringify({ out, unv }))`);
    expect(r.out).toHaveLength(0);
    expect(r.unv[0].reason).toBe('cache_miss_offline');
  });

  test('the Recorder accepts the cell record the backend emits (end to end with the real Recorder)', () => {
    const r = qrun(`${FIXTURE}
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qwi-rec-'));
      const rec = new Recorder({ outDir: dir });
      await Q.verifyServed({ served: [{ id: 'qwi_avg_employment', level: 'state', year: '2020', rows: [{ gid: '31', race: 'all', meas: '', value: 115, s: 0, why: null, moe: null }, { gid: '31', race: 'all', meas: '', value: 999, s: 0, why: null, moe: null }] }], getter, rec, meta: new Map() });
      rec.close(); const j = rec.toJSON();
      console.log(JSON.stringify(j.tallies['qwi_avg_employment|state|2020']))`);
    expect(r.TRANSFORM_EXPLAINED).toBe(1);
    expect(r.MISMATCH).toBe(1);
  });
});

/* ------------------------------------------------------------------ Decennial (SF1 2010 / DHC 2020) */
const DEC = `import * as D from ${JSON.stringify(url('decennial.mjs'))};`;
const drun = (code: string) => run(DEC, code);

describe('Decennial group-quarters line selection (mirror of justice/04_census_decennial_gq.py)', () => {
  test('2020 PCT18: total, 6 correctional, 6 institutional lines; 2010 PCT20: one of each', () => {
    const r = drun(`const mk = (arr) => Object.fromEntries(arr.map(([n, l]) => [n, l]));
      const l20 = mk([['PCT18A_001N', '!!Total:'], ...['M', 'F'].flatMap((s, i) => [1, 2, 3].flatMap((a, j) => [
        ['PCT18A_X' + i + j + 'I', '!!Total:!!' + s + ':!!Age ' + a + ':!!Institutionalized population (101-106, 201-203, 301, 401-405):'],
        ['PCT18A_X' + i + j + 'C', '!!Total:!!' + s + ':!!Age ' + a + ':!!Institutionalized population (101-106, 201-203, 301, 401-405):!!Correctional facilities for adults (101-106):'],
        ['PCT18A_X' + i + j + 'J', '!!Total:!!' + s + ':!!Age ' + a + ':!!Institutionalized population (101-106, 201-203, 301, 401-405):!!Juvenile facilities (201-203):']]))]);
      const l10 = mk([['PCT020A001', 'Total'], ['PCT020A002', 'Total!!Institutionalized population'], ['PCT020A003', 'Total!!Institutionalized population!!Correctional facilities for adults'], ['PCT020A004', 'Total!!Institutionalized population!!Juvenile facilities'], ['PCT020A011', 'Total!!Noninstitutionalized population']]);
      console.log(JSON.stringify({ a: D.gqLines(2020, l20), b: D.gqLines(2010, l10) }))`);
    expect(r.b).toEqual({ tot: ['PCT020A001'], corr: ['PCT020A003'], juv: ['PCT020A004'], inst: ['PCT020A002'] });
    expect(r.a.tot).toEqual(['PCT18A_001N']);
  });

  test('race letters come from the group description, white_nh is served as white and white-alone is dropped', () => {
    const r = drun(`console.log(JSON.stringify(['WHITE ALONE', 'WHITE ALONE, NOT HISPANIC OR LATINO', 'HISPANIC OR LATINO', 'BLACK OR AFRICAN AMERICAN ALONE', 'TWO OR MORE RACES', 'something else'].map(D.raceOf)))`);
    expect(r).toEqual(['white', 'white_nh', 'hispanic', 'black', 'multiracial', null]);
  });
});

/** a fake API: one state, group-quarters 2010 (all-persons table 'PCT20' and Black table 'PCT20B'), populations P1 / P3 */
const GQFIX = `
const labs = { PCT020001: 'Total', PCT020002: 'Total!!Institutionalized population', PCT020003: 'Total!!Institutionalized population!!Correctional facilities for adults', PCT020004: 'Total!!Institutionalized population!!Juvenile facilities' };
const api = {
  async descriptions() { return { A: 'WHITE ALONE', B: 'BLACK OR AFRICAN AMERICAN ALONE', C: 'AMERICAN INDIAN', D: 'ASIAN ALONE', E: 'NATIVE HAWAIIAN', F: 'SOME OTHER RACE ALONE', G: 'TWO OR MORE RACES', H: 'HISPANIC OR LATINO', I: 'WHITE ALONE, NOT HISPANIC OR LATINO' }; },
  async labels(year, group) { const L = group.replace('PCT20', '').slice(0, 1); const out = {}; for (const [k, v] of Object.entries(labs)) out[k.replace('PCT020', 'PCT020' + (group === 'PCT20' ? '' : L))] = v; return { status: 'ok', labels: out }; },
  async rows(year, level, group) {
    if (group === 'PCT20') return { status: 'ok', rows: new Map([['31', { name: 'Nebraska', vars: { PCT020001: 1000, PCT020002: 600, PCT020003: 500, PCT020004: 20 } }]]) };
    if (group === 'PCT20B') return { status: 'ok', rows: new Map([['31', { name: 'Nebraska', vars: { PCT020B001: 300, PCT020B002: 250, PCT020B003: 200, PCT020B004: 5 } }]]) };
    if (group === 'P1') return { status: 'ok', rows: new Map([['31', { name: 'Nebraska', vars: { P001001: 1826341 } }]]) };
    if (group === 'P3') return { status: 'ok', rows: new Map([['31', { name: 'Nebraska', vars: { P003003: 82885 } }]]) };
    if (group === 'P5') return { status: 'ok', rows: new Map([['31', { name: 'Nebraska', vars: {} }]]) };
    return { status: 'ok', rows: new Map([['31', { name: 'Nebraska', vars: {} }]]) };
  },
};
const row = (race, value, extra = {}) => ({ gid: '31', race, meas: '', value, s: 0, why: null, moe: null, ...extra });
`;
describe('Decennial GQ verifyServed (offline fixture)', () => {
  test('count = sum of the published lines; per-100k = count / race population x 100000 at one decimal', () => {
    const r = drun(`${GQFIX}${FAKE_REC}
      const served = [
        { id: 'nea_cj_gq_adult_correctional_count', level: 'state', year: '2010', rows: [row('all', 500), row('black', 200)] },
        { id: 'nea_cj_gq_adult_correctional_per100k', level: 'state', year: '2010', rows: [row('black', 241.3)] },
        { id: 'nea_cj_gq_institutionalized_count', level: 'state', year: '2010', rows: [row('black', 250)] }];
      await D.verifyServed({ served, api, rec, meta: new Map() });
      console.log(JSON.stringify({ out, unv }))`);
    const st = (id: string, race: string) => r.out.find((c: any) => c.id === id && c.race === race);
    expect(st('nea_cj_gq_adult_correctional_count', 'all').status).toBe('MATCH');
    expect(st('nea_cj_gq_adult_correctional_count', 'black').status).toBe('MATCH');
    expect(st('nea_cj_gq_adult_correctional_per100k', 'black').status).toBe('TRANSFORM_EXPLAINED');   // 200 / 82885 x 1e5 = 241.3
    expect(st('nea_cj_gq_institutionalized_count', 'black').status).toBe('MATCH');
  });

  test('PLANTED ERROR: one altered count and one altered rate are flagged; a hidden low-population rate is SUPPRESSED_BY_POLICY', () => {
    const r = drun(`${GQFIX}${FAKE_REC}
      const served = [
        { id: 'nea_cj_gq_adult_correctional_count', level: 'state', year: '2010', rows: [row('black', 201), row('all', 500)] },
        { id: 'nea_cj_gq_adult_correctional_per100k', level: 'state', year: '2010', rows: [row('black', 250.0), row('asian', null, { s: 2, why: 'low_n' })] }];
      await D.verifyServed({ served, api, rec, meta: new Map() });
      console.log(JSON.stringify(out.map((c) => [c.id, c.race, c.status])))`);
    const f = (id: string, race: string) => r.find((c: any) => c[0] === id && c[1] === race)[2];
    expect(f('nea_cj_gq_adult_correctional_count', 'black')).toBe('MISMATCH');
    expect(f('nea_cj_gq_adult_correctional_count', 'all')).toBe('MATCH');
    expect(f('nea_cj_gq_adult_correctional_per100k', 'black')).toBe('MISMATCH');
  });
});

describe('Decennial cen_* label-path specs', () => {
  test('a path resolves to the line whose normalised label equals it (first alternative present wins); rates need a denominator of at least 100', () => {
    const r = drun(`const lay = D.layoutFrom({ P012001: 'Total:', P012002: 'Total:!!Male:', P012003: 'Total:!!Male:!!Under 5 years', P012027: 'Total:!!Female:', P012028: 'Total:!!Female:!!Under 5 years' });
      const hit = D.resolvePaths(lay, [['Total!!Male!!Under 5 years'], ['Total!!Female!!Under 5 years']]);
      const miss = D.resolvePaths(lay, [['Total!!Nope']]);
      const ev = (vars) => D.evalSpec({ kind: 'rate' }, { nums: hit, dens: D.resolvePaths(lay, [['Total']]) }, vars);
      console.log(JSON.stringify({ hit, miss, ok: ev({ 1: 1000, 3: 40, 28: 38 }), small: ev({ 1: 90, 3: 4, 28: 3 }), zero: ev({ 1: 0, 3: 0, 28: 0 }) }))`);
    expect(r.hit).toEqual([3, 28]);
    expect(r.miss).toBeNull();
    expect(r.ok.value).toBeCloseTo(7.8, 10);
    expect(r.small.suppress).toBe('low_n');
    expect(r.zero.zeroDen).toBe(true);
  });
});

const DHCFIX = `
const H4 = (t, o1, o2) => ({ H4_001N: t, H4_002N: o1, H4_003N: o2 });
const api = {
  async rows(year, level, group) {
    if (group === 'H4') return { status: 'ok', rows: new Map([['31', { name: 'Nebraska', vars: { H4_001N: 700000, H4_002N: 300000, H4_003N: 150000 } }], ['31001', { name: 'Adams', vars: { H4_001N: 80, H4_002N: 30, H4_003N: 10 } }]]) };
    if (group === 'H4J') return { status: 'ok', rows: new Map([['31', { name: 'Nebraska', vars: { H4J_001N: 20000, H4J_002N: 5000, H4J_003N: 1000 } }]]) };
    return { status: 'ok', rows: new Map() };
  },
};
const row = (race, value, extra = {}, gid = '31') => ({ gid, race, meas: '', value, s: 0, why: null, moe: null, ...extra });
`;
describe('Decennial DHC tenure (offline fixture)', () => {
  test('households are the published H4 count; homeownership = 100 x (owned with mortgage + free and clear) / occupied, hidden below 100 households', () => {
    const r = drun(`${DHCFIX}${FAKE_REC}
      await D.verifyServed({ served: [
        { id: 'dec_dhc2020_households', level: 'state', year: '2020', rows: [row('all', 700000), row('black', 20000)] },
        { id: 'dec_dhc2020_homeownership_rate', level: 'state', year: '2020', rows: [row('all', 64.29), row('black', 30)] },
        { id: 'dec_dhc2020_homeownership_rate', level: 'county', year: '2020', rows: [row('all', null, { s: 2, why: 'low_n' }, '31001')] }], api, rec, meta: new Map() });
      console.log(JSON.stringify(out.map((c) => [c.id, c.race, c.gid, c.status])))`);
    const f = (id: string, race: string, gid = '31') => r.find((c: any) => c[0] === id && c[1] === race && c[2] === gid)[3];
    expect(f('dec_dhc2020_households', 'all')).toBe('MATCH');
    expect(f('dec_dhc2020_households', 'black')).toBe('MATCH');
    expect(f('dec_dhc2020_homeownership_rate', 'all')).toBe('TRANSFORM_EXPLAINED');
    expect(f('dec_dhc2020_homeownership_rate', 'black')).toBe('TRANSFORM_EXPLAINED');
    expect(f('dec_dhc2020_homeownership_rate', 'all', '31001')).toBe('SUPPRESSED_BY_POLICY');
  });

  test('PLANTED ERROR: an altered household count and an altered rate are MISMATCH', () => {
    const r = drun(`${DHCFIX}${FAKE_REC}
      await D.verifyServed({ served: [
        { id: 'dec_dhc2020_households', level: 'state', year: '2020', rows: [row('all', 700001)] },
        { id: 'dec_dhc2020_homeownership_rate', level: 'state', year: '2020', rows: [row('all', 65.29)] }], api, rec, meta: new Map() });
      console.log(JSON.stringify(out.map((c) => c.status)))`);
    expect(r).toEqual(['MISMATCH', 'MISMATCH']);
  });
});

describe('Decennial cen_* verifyServed (offline fixture)', () => {
  const CENFIX = `
  const labels = { P012001: 'Total:', P012003: 'Total:!!Male:!!Under 5 years', P012027: 'Total:!!Female:!!Under 5 years' };
  const api = {
    async labels() { return { status: 'ok', labels }; },
    async rows(year, level, group) { return { status: 'ok', rows: new Map([['31', { name: 'Nebraska', vars: { P012001: 1000, P012003: 40, P012027: 38 } }], ['31003', { name: 'Tiny', vars: { P012001: 90, P012003: 4, P012027: 3 } }]]) }; },
  };
  const specs = [{ id: 'cen_pct_under5', table: 'P12', kind: 'rate', num: [['Total!!Male!!Under 5 years'], ['Total!!Female!!Under 5 years']], den: [['Total']] }];
  const row = (value, extra = {}, gid = '31') => ({ gid, race: 'all', meas: '', value, s: 0, why: null, moe: null, ...extra });
  `;
  test('a share is 100 x sum(num lines) / sum(den lines); the small-denominator rule hides it; PLANTED ERROR is flagged', () => {
    const r = drun(`${CENFIX}${FAKE_REC}
      await D.verifyServed({ served: [{ id: 'cen_pct_under5', level: 'state', year: '2010', rows: [row(7.8), row(8.8)] }, { id: 'cen_pct_under5', level: 'county', year: '2010', rows: [row(null, { s: 2, why: 'low_n' }, '31003')] }], api, rec, meta: new Map([['cen_pct_under5', { decimals: 1 }]]), specs });
      console.log(JSON.stringify(out.map((c) => [c.gid, c.served, c.status])))`);
    expect(r[0][2]).toBe('TRANSFORM_EXPLAINED');
    expect(r[1][2]).toBe('MISMATCH');
    expect(r[2][2]).toBe('SUPPRESSED_BY_POLICY');
  });
});

/* ------------------------------------------------------------------ Census business APIs (CBP, Nonemployer) */
const BIZ = `import * as B from ${JSON.stringify(url('business.mjs'))};`;
const brun = (code: string) => run(BIZ, code);
const BIZFIX = `
// fixture API: county 31001 and 31003 for NAICS 62 (CBP 2019), a ZIP table, and a nonemployer sector table
const tables = {
  'cbp|62|001|county|2019': new Map([['31001', { ESTAB: 80, EMP: 589, PAYANN: 30000, PAYQTR1: 7000 }], ['31003', { ESTAB: 4, EMP: 0, PAYANN: 0, PAYQTR1: 0 }]]),
  'cbp|621|001|county|2019': new Map([['31001', { ESTAB: 12, EMP: 100, PAYANN: 1, PAYQTR1: 1 }]]),
  'cbp|00|001|state|2019': new Map([['31', { ESTAB: 50000, EMP: 900000, PAYANN: 45000000, PAYQTR1: 11000000 }]]),
  'cbp|621|001|zcta|2019': new Map([['68104', { ESTAB: 9, EMP: 50, PAYANN: 1, PAYQTR1: 1 }]]),
  'nonemp|62|001|county|2019': new Map([['31001', { NESTAB: 300, NRCPTOT: 12000 }]]),
};
const getter = async (req) => { const t = tables[req.fetch.fam + '|' + req.fetch.naics + '|' + req.szes + '|' + req.level + '|' + req.year]; return t ? { rows: t } : { rows: new Map() }; };
const row = (gid, race, value, extra = {}) => ({ gid, race: 'all', meas: '', value, s: 0, why: null, moe: null, ...extra });
`;
describe('Business APIs verifyServed (offline fixture)', () => {
  test('request URL: NAICS vintage variable by year, ZIP via the ZBP dataset up to 2018 and CBP after, nonemployer via RCPSZES', () => {
    const r = brun(`console.log(JSON.stringify([
      B.requestUrl({ fam: 'cbp', naics: '62' }, '001', 'county', 2019), B.requestUrl({ fam: 'cbp', naics: '00' }, '001', 'zcta', 2016, ['68104', '68105']),
      B.requestUrl({ fam: 'cbp', naics: '00' }, '001', 'zcta', 2019, ['68104']), B.requestUrl({ fam: 'nonemp', naics: '31-33' }, '001', 'state', 2022), B.requestUrl({ fam: 'cbp', naics: '11' }, '001', 'state', 2010)]))`);
    expect(r[0]).toBe('https://api.census.gov/data/2019/cbp?get=ESTAB,EMP,PAYANN,PAYQTR1&for=county:*&in=state:31&NAICS2017=62&EMPSZES=001');
    expect(r[1]).toContain('/2016/zbp?'); expect(r[1]).toContain('for=zip%20code:68104,68105'); expect(r[1]).toContain('NAICS2012=00');
    expect(r[2]).toContain('/2019/cbp?'); expect(r[3]).toBe('https://api.census.gov/data/2022/nonemp?get=NESTAB,NRCPTOT&for=state:31&NAICS2022=31-33&RCPSZES=001');
    expect(r[4]).toContain('NAICS2007=11');
    expect(r.join('')).not.toMatch(/key=/i);
  });

  test('sector counts match; payroll is x1000; an API 0 for a withheld cell confirms a hidden served cell; provider establishments treat an absent row as 0', () => {
    const r = brun(`${BIZFIX}${FAKE_REC}
      await B.verifyServed({ served: [
        { id: 'econdev_cbp_establishments_by_sector', level: 'county', year: '2019', rows: [row('31001', 'all', 80, { meas: 'Health care and social assistance' }), row('31003', 'all', 4, { meas: 'Health care and social assistance' })] },
        { id: 'econdev_cbp_annual_payroll_by_sector', level: 'county', year: '2019', rows: [row('31001', 'all', 30000000, { meas: 'Health care and social assistance' }), row('31003', 'all', null, { meas: 'Health care and social assistance', s: 2, why: 'withheld_to_avoid_disclosure' })] },
        { id: 'nea_prov_cbp_621_establishments', level: 'county', year: '2019', rows: [row('31001', 'all', 12), row('31003', 'all', 0)] },
        { id: 'nea_prov_cbp_621_establishments', level: 'zcta', year: '2019', rows: [row('68104', 'all', 9), row('68105', 'all', 0)] },
        { id: 'econdev_cbp_average_annual_pay', level: 'state', year: '2019', rows: [row('31', 'all', 50000)] },
        { id: 'econdev_nonemp_receipts_by_sector', level: 'county', year: '2019', rows: [row('31001', 'all', 12000000, { meas: 'Health care and social assistance' })] }], getter, rec, meta: new Map() });
      console.log(JSON.stringify(out.map((c) => [c.id, c.gid, c.status, c.sub])))`);
    const f = (id: string, gid: string) => r.find((c: any) => c[0] === id && c[1] === gid);
    expect(f('econdev_cbp_establishments_by_sector', '31001')[2]).toBe('MATCH');
    expect(f('econdev_cbp_annual_payroll_by_sector', '31001')[2]).toBe('TRANSFORM_EXPLAINED');
    expect(f('econdev_cbp_annual_payroll_by_sector', '31003')[2]).toBe('NULL_CONFIRMED');
    expect(f('nea_prov_cbp_621_establishments', '31003')[3]).toBe('absent_row_is_zero');
    expect(f('nea_prov_cbp_621_establishments', '68105')[3]).toBe('absent_row_is_zero');
    expect(f('nea_prov_cbp_621_establishments', '68104')[2]).toBe('MATCH');
    expect(f('econdev_cbp_average_annual_pay', '31')[2]).toBe('TRANSFORM_EXPLAINED');   // 45,000,000 x 1000 / 900,000 = 50,000
    expect(f('econdev_nonemp_receipts_by_sector', '31001')[2]).toBe('TRANSFORM_EXPLAINED');
  });

  test('PLANTED ERROR: an altered sector count, an altered payroll and a served value for a sector the API does not list are MISMATCH', () => {
    const r = brun(`${BIZFIX}${FAKE_REC}
      await B.verifyServed({ served: [
        { id: 'econdev_cbp_establishments_by_sector', level: 'county', year: '2019', rows: [row('31001', 'all', 81, { meas: 'Health care and social assistance' }), row('31099', 'all', 5, { meas: 'Health care and social assistance' })] },
        { id: 'econdev_cbp_annual_payroll_by_sector', level: 'county', year: '2019', rows: [row('31001', 'all', 30001000, { meas: 'Health care and social assistance' })] }], getter, rec, meta: new Map() });
      console.log(JSON.stringify(out.map((c) => [c.gid, c.status, c.root])))`);
    expect(r.map((c: any) => c[1])).toEqual(['MISMATCH', 'MISMATCH', 'MISMATCH']);
    expect(r[1][2]).toBe('value_without_origin_row');
  });
});

describe('Business Dynamics Statistics totals (offline fixture)', () => {
  const BDSFIX = `
  const tbl = new Map([['31001|2019', { FIRM: 500, EMP: 9000, ESTABS_ENTRY_RATE: 7.4, JOB_CREATION: 0 }], ['31001|2020', { FIRM: 510, EMP: 9100, ESTABS_ENTRY_RATE: 6.1, JOB_CREATION: 0 }], ['31003|2019', { FIRM: 40, EMP: 0, ESTABS_ENTRY_RATE: 0, JOB_CREATION: 0 }]]);
  const calls = []; const getter = async (req) => { calls.push(B.requestUrl(req.fetch, req.szes, req.level, req.year)); return { rows: tbl }; };
  const row = (gid, value, extra = {}) => ({ gid, race: 'all', meas: '', value, s: 0, why: null, moe: null, ...extra });
  `;
  test('one request per level covers every year; counts and rates are the published values; a withheld cell (API 0) confirms a hidden served cell', () => {
    const r = brun(`${BDSFIX}${FAKE_REC}
      await B.verifyServed({ served: [
        { id: 'econdev_bds_firms', level: 'county', year: '2019', rows: [row('31001', 500)] }, { id: 'econdev_bds_firms', level: 'county', year: '2020', rows: [row('31001', 510)] },
        { id: 'econdev_bds_establishment_entry_rate', level: 'county', year: '2019', rows: [row('31001', 7.4)] },
        { id: 'econdev_bds_employment', level: 'county', year: '2019', rows: [row('31003', null, { s: 2, why: 'withheld_to_avoid_disclosure' })] }], getter, rec, meta: new Map() });
      console.log(JSON.stringify({ calls: [...new Set(calls)], out: out.map((c) => [c.id, c.year, c.status]) }))`);
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]).toContain('/timeseries/bds?get=YEAR,');
    expect(r.out.map((c: any) => c[2])).toEqual(['MATCH', 'MATCH', 'MATCH', 'NULL_CONFIRMED']);
  });

  test('PLANTED ERROR: an altered BDS count and an altered rate are MISMATCH', () => {
    const r = brun(`${BDSFIX}${FAKE_REC}
      await B.verifyServed({ served: [{ id: 'econdev_bds_firms', level: 'county', year: '2019', rows: [row('31001', 501)] }, { id: 'econdev_bds_establishment_entry_rate', level: 'county', year: '2020', rows: [row('31001', 7.1)] }], getter, rec, meta: new Map([['econdev_bds_establishment_entry_rate', { decimals: 1 }]]) });
      console.log(JSON.stringify(out.map((c) => c.status)))`);
    expect(r).toEqual(['MISMATCH', 'MISMATCH']);
  });
});

describe('Business API table parsing', () => {
  test('keeps underscore variable names, keys BDS rows by geography and year, and reads ZIP rows from either zip column name', () => {
    const r = brun(`const bds = B.parseTable([['YEAR', 'FIRM', 'NET_JOB_CREATION', 'state', 'county'], ['2019', '500', '-12', '31', '001']], 'county');
      const zip = B.parseTable([['ESTAB', 'EMP', 'zip code'], ['9', null, '68104']], 'zcta');
      const zip2 = B.parseTable([['ESTAB', 'zipcode'], ['3', '68105']], 'zcta');
      console.log(JSON.stringify({ bds: [...bds], zip: [...zip], zip2: [...zip2] }))`);
    expect(r.bds).toEqual([['31001|2019', { FIRM: 500, NET_JOB_CREATION: -12 }]]);
    expect(r.zip).toEqual([['68104', { ESTAB: 9, EMP: null }]]);
    expect(r.zip2).toEqual([['68105', { ESTAB: 3 }]]);
  });
});

describe('ZIP provider counts for 2010-2011 (ZBP publishes 6-digit NAICS only)', () => {
  test('the 3-4 digit code is the sum of its 6-digit rows; a served 0 against a positive derived count is a MISMATCH carrying the origin value', () => {
    const r = brun(`const body = [['ESTAB', 'EMP', 'NAICS2007', 'zipcode'], ['66', null, '62', '68104'], ['2', null, '621111', '68104'], ['1', null, '621112', '68104'], ['4', null, '621210', '68104'], ['5', null, '622110', '68104'], ['3', null, '621320', '68105']];
      const t = B.parseTable(body, 'zcta', '621');
      const url = B.requestUrl({ fam: 'cbp', naics: '621', wild: true }, '001', 'zcta', 2010, ['68104']);
      ${FAKE_REC}
      const getter = async () => ({ rows: t });
      await B.verifyServed({ served: [{ id: 'nea_prov_cbp_621_establishments', level: 'zcta', year: '2010', rows: [{ gid: '68104', race: 'all', meas: '', value: 0, s: 0, why: null, moe: null }, { gid: '68105', race: 'all', meas: '', value: 3, s: 0, why: null, moe: null }, { gid: '68999', race: 'all', meas: '', value: 0, s: 0, why: null, moe: null }] }], getter, rec, meta: new Map() });
      console.log(JSON.stringify({ t: [...t], url, out: out.map((c) => [c.gid, c.status, c.origin]) }))`);
    expect(r.t).toEqual([['68104', { ESTAB: 7, EMP: null }], ['68105', { ESTAB: 3, EMP: null }]]);
    expect(r.url).toContain('NAICS2007=621*&EMPSZES=001');
    expect(r.out).toEqual([['68104', 'MISMATCH', 7], ['68105', 'MATCH', 3], ['68999', 'TRANSFORM_EXPLAINED', 0]]);
  });
});
