/**
 * Wave 3A: censusds backend extensions (scripts/audits/source-verify/lib/backends/censusds.mjs).
 *   (A) dec_pl94171_population / _share at ZCTA: non-Hispanic race counts of table P5 (2010 SF1 P005xxx, 2020 DHC P5_xxxN)
 *   (B) cbp_establishments / cbp_employment / cbp_annual_payroll: ZCTA (ZBP up to 2018, CBP 'zip code' from 2019) and state / county 2010-2011 (no NAME variable)
 * Offline fixtures only: no shards, no network, no API key. The Census responses are written into a throw-away verify cache at the exact request URL the backend must
 * ask for (a different URL is a cache miss, so a wrong request fails the test); the modules are ES modules, so they run in a child `node`.
 * Every check has a planted-error twin: one served value is changed and the check must flag it.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SV = path.join(ROOT, 'scripts', 'audits', 'source-verify');
const fileUrl = (...p: string[]) => 'file:///' + path.join(...p).replace(/\\/g, '/');

let CACHE: string;
beforeAll(() => { CACHE = fs.mkdtempSync(path.join(os.tmpdir(), 'sv-w3a-')); });
afterAll(() => { fs.rmSync(CACHE, { recursive: true, force: true }); });

function run(code: string): any {
  const prelude = `import * as C from ${JSON.stringify(fileUrl(SV, 'lib', 'backends', 'censusds.mjs'))};
import * as K from ${JSON.stringify(fileUrl(SV, 'lib', 'cache.mjs'))};
import { siteZctas } from ${JSON.stringify(fileUrl(ROOT, 'scripts', 'audits', 'census-verify', 'lib', 'api.mjs'))};
import fs from 'node:fs'; import path from 'node:path';
const HAND = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(SV, 'manifest', 'hand-origins.json'))}, 'utf8').replace(/^\\uFEFF/, '')).series;
const API = 'https://api.census.gov/data';
const put = (year, url, body, status = 'ok', http = 200) => { const f = K.cachePath('census', String(year), K.requestKey('census', url)); fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ v: 1, source: 'census', vintage: String(year), request: url, fetched_at: '2026-12-28T00:00:00Z', http, status, body })); };
const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, year: c.year, gid: c.gid, race: c.race, status: c.res.status, sub: c.res.sub, served: c.served.value, origin: c.origin && c.origin.value, transform: c.origin && c.origin.transform, root: c.diag && c.diag.root_cause }),
  unverifiableCell: (c) => unv.push({ id: c.id, level: c.level, year: c.year, gid: c.served.gid, reason: c.reason }), noteOrigin: () => {} };
const row = (gid, race, value, extra = {}) => ({ gid, race, value, s: value === null ? 1 : 0, why: null, moe: null, src: 'fixture', ...extra });
const go = async (level, year, served, ids) => { const entries = new Map(), meta = new Map(); for (const id of ids) { entries.set(id, HAND[id]); meta.set(id, { decimals: id.endsWith('_share') ? 1 : 0 }); }
  await C.verifyLevelYear({ level, year, served: new Map(Object.entries(served)), entries, meta, rec, memo: new Map() }); };`;
  const o = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], {
    encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1', SOURCE_VERIFY_CACHE: CACHE },
  });
  return JSON.parse(o.trim().split('\n').pop() as string);
}

/* ------------------------------------------------------------------ (A) Decennial P5 at ZCTA */
// two site ZCTAs; the API answers for every requested ZCTA, the fixture holds the two the served rows use
const P5 = `
const P5V = { 2010: ['P005001', 'P005002', 'P005003', 'P005004', 'P005005', 'P005006', 'P005007', 'P005008', 'P005009', 'P005010'],
              2020: ['P5_001N', 'P5_002N', 'P5_003N', 'P5_004N', 'P5_005N', 'P5_006N', 'P5_007N', 'P5_008N', 'P5_009N', 'P5_010N'] };
// lines: total, not-Hispanic total, white, black, aian, asian, nhpi, other, two or more, Hispanic
const LINES = { 68001: [1000, 900, 700, 100, 20, 30, 5, 10, 35, 100], 68002: [60, 55, 40, 5, 1, 2, 0, 3, 4, 5] };
const p5url = (y) => API + '/' + y + '/dec/' + (y === 2010 ? 'sf1' : 'dhc') + '?get=NAME,group(P5)&for=zip%20code%20tabulation%20area:' + siteZctas().join(',');
const p5body = (y, patch = {}) => [['NAME', ...P5V[y], 'zip code tabulation area'], ...Object.entries(LINES).map(([z, v]) => ['ZCTA5 ' + z, ...v.map((x, i) => String(patch[z + '|' + i] ?? x)), z])];
const RACE = { all: 0, white: 2, black: 3, aian: 4, asian: 5, nhpi: 6, other: 7, multiracial: 8, hispanic: 9 };
`;

describe('dec_pl94171_population at ZCTA (table P5, non-Hispanic race counts)', () => {
  test('2010 reads SF1 P005xxx and 2020 reads DHC P5_xxxN: every race of every served ZCTA is a MATCH', () => {
    const r = run(`${P5}
      for (const y of [2010, 2020]) put(y, p5url(y), p5body(y));
      for (const y of [2010, 2020]) {
        const rows = []; for (const z of Object.keys(LINES)) for (const [race, i] of Object.entries(RACE)) rows.push(row(z, race, LINES[z][i]));
        await go('zcta', String(y), { dec_pl94171_population: rows }, ['dec_pl94171_population']);
      }
      console.log(JSON.stringify({ n: out.length, statuses: [...new Set(out.map((c) => c.status))], unv, black: out.find((c) => c.year === '2020' && c.gid === '68001' && c.race === 'black') }))`);
    expect(r.n).toBe(36);
    expect(r.statuses).toEqual(['MATCH']);
    expect(r.unv).toEqual([]);
    expect(r.black).toMatchObject({ served: 100, origin: 100, sub: 'exact' });
  });

  test('white is NON-Hispanic white alone (P5 line 3), hispanic is P5 line 10, not the PL P2 lines', () => {
    const r = run(`${P5}
      put(2020, p5url(2020), p5body(2020));
      await go('zcta', '2020', { dec_pl94171_population: [row('68001', 'white', 700), row('68001', 'hispanic', 100), row('68001', 'white', 800, { gid: '68002' })] }, ['dec_pl94171_population']);
      console.log(JSON.stringify(out.map((c) => [c.gid, c.race, c.status, c.origin])))`);
    expect(r).toEqual([['68001', 'white', 'MATCH', 700], ['68001', 'hispanic', 'MATCH', 100], ['68002', 'white', 'MISMATCH', 40]]);
  });

  test('planted error: a served count that is off by one is flagged, in both vintages', () => {
    const r = run(`${P5}
      for (const y of [2010, 2020]) put(y, p5url(y), p5body(y));
      for (const y of [2010, 2020]) await go('zcta', String(y), { dec_pl94171_population: [row('68001', 'black', 101), row('68001', 'asian', 30)] }, ['dec_pl94171_population']);
      console.log(JSON.stringify(out.map((c) => [c.year, c.race, c.status, c.sub])))`);
    expect(r).toEqual([['2010', 'black', 'MISMATCH', 'value_differs'], ['2010', 'asian', 'MATCH', 'exact'], ['2020', 'black', 'MISMATCH', 'value_differs'], ['2020', 'asian', 'MATCH', 'exact']]);
  });

  test('a ZCTA the API does not return, and a served value for it, is a mismatch (no origin estimate)', () => {
    const r = run(`${P5}
      put(2020, p5url(2020), p5body(2020));
      await go('zcta', '2020', { dec_pl94171_population: [row('68999', 'all', 12)] }, ['dec_pl94171_population']);
      console.log(JSON.stringify(out.map((c) => [c.status, c.sub])))`);
    expect(r).toEqual([['MISMATCH', 'value_without_origin_estimate']]);
  });

  test('other years stay without an origin rule at ZCTA (PL 94-171 only exists for 2010 and 2020)', () => {
    const r = run(`${P5}
      await go('zcta', '2015', { dec_pl94171_population: [row('68001', 'all', 5)] }, ['dec_pl94171_population']);
      console.log(JSON.stringify({ out, unv }))`);
    expect(r.out).toEqual([]);
    expect(r.unv).toEqual([{ id: 'dec_pl94171_population', level: 'zcta', year: '2015', gid: '68001', reason: 'no_origin_rule_for_cell' }]);
  });
});

describe('dec_pl94171_population_share at ZCTA (100 * race / P5 line 1)', () => {
  test('share is a documented transform of two published lines; the all-race row has no share', () => {
    const r = run(`${P5}
      for (const y of [2010, 2020]) put(y, p5url(y), p5body(y));
      for (const y of [2010, 2020]) await go('zcta', String(y), { dec_pl94171_population_share: [row('68001', 'black', 10), row('68001', 'hispanic', 10), row('68001', 'white', 70), row('68001', 'all', 100)] }, ['dec_pl94171_population_share']);
      console.log(JSON.stringify(out.map((c) => [c.year, c.race, c.status, c.sub, c.transform, c.origin])))`);
    expect(r.filter((c: any[]) => c[1] !== 'all').every((c: any[]) => c[2] === 'TRANSFORM_EXPLAINED' && c[4] === 'share_pct_race_over_total')).toBe(true);
    expect(r.filter((c: any[]) => c[1] === 'all').map((c: any[]) => c[2])).toEqual(['MISMATCH', 'MISMATCH']);   // a value with no origin estimate
  });

  test('rounds like the generator (served at one decimal is within half a unit of the exact ratio)', () => {
    const r = run(`${P5}
      put(2020, p5url(2020), p5body(2020));
      // 100 * 35 / 1000 = 3.5 ; 100 * 5 / 1000 = 0.5 ; 100 * 30 / 60... use 68002: 100 * 4 / 60 = 6.666.. served 6.7
      await go('zcta', '2020', { dec_pl94171_population_share: [row('68001', 'multiracial', 3.5), row('68002', 'multiracial', 6.7), row('68002', 'multiracial', 6.9, { gid: '68002' })] }, ['dec_pl94171_population_share']);
      console.log(JSON.stringify(out.map((c) => [c.gid, c.served, c.status])))`);
    expect(r).toEqual([['68001', 3.5, 'TRANSFORM_EXPLAINED'], ['68002', 6.7, 'TRANSFORM_EXPLAINED'], ['68002', 6.9, 'MISMATCH']]);
  });

  test('planted error: a share shifted by one point is flagged', () => {
    const r = run(`${P5}
      put(2020, p5url(2020), p5body(2020));
      await go('zcta', '2020', { dec_pl94171_population_share: [row('68001', 'black', 11)] }, ['dec_pl94171_population_share']);
      console.log(JSON.stringify(out.map((c) => [c.status, c.sub])))`);
    expect(r).toEqual([['MISMATCH', 'value_differs']]);
  });

  test('a hidden share on a denominator under 100 reproduces the generator rule (low_n)', () => {
    const r = run(`${P5}
      put(2020, p5url(2020), p5body(2020));
      await go('zcta', '2020', { dec_pl94171_population_share: [row('68002', 'black', null, { why: 'low_n' }), row('68001', 'black', null, { why: 'low_n' })] }, ['dec_pl94171_population_share']);
      console.log(JSON.stringify(out.map((c) => [c.gid, c.status, c.sub])))`);
    expect(r).toEqual([['68002', 'SUPPRESSED_BY_POLICY', 'rule_reproduced'], ['68001', 'SUPPRESSED_BY_POLICY', 'rule_not_reproduced_on_origin']]);
  });

  test('the 2010-2020 change series has no ZCTA rule, as before', () => {
    const r = run(`${P5}
      put(2020, p5url(2020), p5body(2020));
      await go('zcta', '2020', { dec_pl94171_population_change_2010_2020_pct: [row('68001', 'black', 5)] }, ['dec_pl94171_population_change_2010_2020_pct']);
      console.log(JSON.stringify({ out, unv }))`);
    expect(r.out).toEqual([]);
    expect(r.unv[0].reason).toBe('no_origin_rule_for_cell');
  });
});

describe('the state / county / place families of dec are untouched', () => {
  test('state level still reads the PL 94-171 P2 lines (dec/pl) and matches', () => {
    const r = run(`
      const y = 2020; const vars = ['P2_001N', 'P2_002N', 'P2_005N', 'P2_006N', 'P2_007N', 'P2_008N', 'P2_009N', 'P2_010N', 'P2_011N'];
      put(y, API + '/2020/dec/pl?get=NAME,' + vars.join(',') + '&for=state:31', [['NAME', ...vars, 'state'], ['Nebraska', '1961504', '234000', '1500000', '90000', '7000', '30000', '1200', '3000', '60000', '31']]);
      await go('state', '2020', { dec_pl94171_population: [row('31', 'black', 90000), row('31', 'black', 90001, { gid: '31' })] }, ['dec_pl94171_population']);
      console.log(JSON.stringify(out.map((c) => [c.status, c.origin])))`);
    expect(r).toEqual([['MATCH', 90000], ['MISMATCH', 90000]]);
  });
});

/* ------------------------------------------------------------------ (B) CBP */
const CBP = `
const ZIPS = ['68001', '68002', '68003'];
// business.mjs requestUrl form: ZBP up to 2018 (zip code), CBP from 2019; PAYANN in $1,000
const zurl = (y, naics = y <= 2011 ? 'NAICS2007' : y <= 2016 ? 'NAICS2012' : 'NAICS2017') => API + '/' + y + '/' + (y <= 2018 ? 'zbp' : 'cbp') + '?get=ESTAB,EMP,PAYANN,PAYQTR1&for=zip%20code:' + siteZctas().join(',') + '&' + naics + '=00&EMPSZES=001';
const zbody = (y, rows) => [['ESTAB', 'EMP', 'PAYANN', 'PAYQTR1', y <= 2011 ? 'NAICS2007' : y <= 2016 ? 'NAICS2012' : 'NAICS2017', 'EMPSZES', y <= 2018 ? 'zipcode' : 'zip code'], ...rows.map(([z, e, m, p]) => [String(e), String(m), String(p), '0', '00', '001', z])];
`;

describe('cbp_* at ZCTA (NAICS 00, ZBP / CBP zip code)', () => {
  test('establishments, employment and payroll (x1000) match, in a ZBP year and a CBP year', () => {
    const r = run(`${CBP}
      for (const y of [2010, 2015, 2018, 2019, 2023]) put(y, zurl(y), zbody(y, [['68001', 50, 400, 12000], ['68002', 7, 31, 900]]));
      for (const y of [2010, 2015, 2018, 2019, 2023]) await go('zcta', String(y), {
        cbp_establishments: [row('68001', 'all', 50), row('68002', 'all', 7)], cbp_employment: [row('68001', 'all', 400)], cbp_annual_payroll: [row('68001', 'all', 12000000), row('68002', 'all', 900000)] }, ['cbp_establishments', 'cbp_employment', 'cbp_annual_payroll']);
      console.log(JSON.stringify({ n: out.length, st: out.reduce((a, c) => { const k = c.id + ':' + c.status; a[k] = (a[k] || 0) + 1; return a; }, {}), unv }))`);
    expect(r.n).toBe(25);
    expect(r.st).toEqual({ 'cbp_establishments:MATCH': 10, 'cbp_employment:MATCH': 5, 'cbp_annual_payroll:TRANSFORM_EXPLAINED': 10 });
    expect(r.unv).toEqual([]);
  });

  test('planted error: one payroll dollar, one establishment and one employment count off are flagged', () => {
    const r = run(`${CBP}
      put(2015, zurl(2015), zbody(2015, [['68001', 50, 400, 12000]]));
      await go('zcta', '2015', { cbp_establishments: [row('68001', 'all', 51)], cbp_employment: [row('68001', 'all', 399)], cbp_annual_payroll: [row('68001', 'all', 12000001)] }, ['cbp_establishments', 'cbp_employment', 'cbp_annual_payroll']);
      console.log(JSON.stringify(out.map((c) => [c.id, c.status, c.sub])))`);
    expect(r).toEqual([['cbp_establishments', 'MISMATCH', 'value_differs'], ['cbp_employment', 'MISMATCH', 'value_differs'], ['cbp_annual_payroll', 'MISMATCH', 'value_differs']]);
  });

  test('a served hidden cell against the API zero for a withheld cell is NULL_CONFIRMED; a served value against that zero is a mismatch', () => {
    const r = run(`${CBP}
      put(2015, zurl(2015), zbody(2015, [['68001', 5, 0, 0]]));
      await go('zcta', '2015', { cbp_employment: [row('68001', 'all', null, { why: 'withheld' }), row('68001', 'all', 25)], cbp_annual_payroll: [row('68001', 'all', null, { why: 'withheld' })] }, ['cbp_employment', 'cbp_annual_payroll']);
      console.log(JSON.stringify(out.map((c) => [c.id, c.served, c.status])))`);
    expect(r).toEqual([['cbp_employment', null, 'NULL_CONFIRMED'], ['cbp_employment', 25, 'MISMATCH'], ['cbp_annual_payroll', null, 'NULL_CONFIRMED']]);
  });

  test('a ZIP the API lists no establishment for gives no origin estimate for a served value', () => {
    const r = run(`${CBP}
      put(2019, zurl(2019), zbody(2019, [['68001', 5, 40, 100]]));
      await go('zcta', '2019', { cbp_establishments: [row('68003', 'all', 9)] }, ['cbp_establishments']);
      console.log(JSON.stringify(out.map((c) => [c.status, c.sub, c.root])))`);
    expect(r).toEqual([['MISMATCH', 'value_without_origin_estimate', 'value_without_origin_estimate']]);
  });

  test('years outside 2010-2023 keep no origin rule at ZCTA, and the nonemployer series have none at ZCTA', () => {
    const r = run(`${CBP}
      await go('zcta', '2009', { cbp_establishments: [row('68001', 'all', 9)] }, ['cbp_establishments']);
      await go('zcta', '2015', { nonemployer_establishments: [row('68001', 'all', 9)] }, ['nonemployer_establishments']);
      console.log(JSON.stringify({ out, reasons: unv.map((u) => u.reason) }))`);
    expect(r.out).toEqual([]);
    expect(r.reasons).toEqual(['no_origin_rule_for_cell', 'no_origin_rule_for_cell']);
  });
});

describe('cbp_* at state / county', () => {
  test('2010 and 2011: requested without NAME (that vintage has none), NAICS2007=00, EMPSZES=001: state and county cells verify', () => {
    const r = run(`
      const u = (y, geo) => API + '/' + y + '/cbp?get=ESTAB,EMP,PAYANN,PAYQTR1&' + geo + '&NAICS2007=00&EMPSZES=001';
      for (const y of [2010, 2011]) {
        put(y, u(y, 'for=state:31'), [['ESTAB', 'EMP', 'PAYANN', 'PAYQTR1', 'NAICS2007', 'EMPSZES', 'state'], ['51886', '769436', '28033406', '6668680', '00    ', '001', '31']]);
        put(y, u(y, 'for=county:*&in=state:31'), [['ESTAB', 'EMP', 'PAYANN', 'PAYQTR1', 'NAICS2007', 'EMPSZES', 'state', 'county'], ['960', '13406', '389551', '91351', '00    ', '001', '31', '001'], ['230', '1438', '36915', '8307', '00    ', '001', '31', '003']]);
        // the request the backend used to make: HTTP 400 unknown variable 'NAME' (what made these cells origin_not_published)
        for (const nv of ['NAICS2007', 'NAICS2012']) for (const geo of ['for=state:31', 'for=county:*&in=state:31']) put(y, API + '/' + y + '/cbp?get=NAME,ESTAB,EMP,PAYANN&' + geo + '&' + nv + '=00', null, 'nf', 400);
        await go('state', String(y), { cbp_establishments: [row('31', 'all', 51886)], cbp_employment: [row('31', 'all', 769436)], cbp_annual_payroll: [row('31', 'all', 28033406000)] }, ['cbp_establishments', 'cbp_employment', 'cbp_annual_payroll']);
        await go('county', String(y), { cbp_establishments: [row('31001', 'all', 960), row('31003', 'all', 230)], cbp_employment: [row('31003', 'all', 1438)], cbp_annual_payroll: [row('31003', 'all', 36915000)] }, ['cbp_establishments', 'cbp_employment', 'cbp_annual_payroll']);
      }
      console.log(JSON.stringify({ n: out.length, st: [...new Set(out.map((c) => c.status))], unv }))`);
    expect(r.n).toBe(14);
    expect(r.st.sort()).toEqual(['MATCH', 'TRANSFORM_EXPLAINED']);
    expect(r.unv).toEqual([]);
  });

  test('planted error: a county establishment count changed by one in 2010 is flagged', () => {
    const r = run(`
      put(2010, API + '/2010/cbp?get=ESTAB,EMP,PAYANN,PAYQTR1&for=county:*&in=state:31&NAICS2007=00&EMPSZES=001', [['ESTAB', 'EMP', 'PAYANN', 'PAYQTR1', 'NAICS2007', 'EMPSZES', 'state', 'county'], ['960', '13406', '389551', '91351', '00    ', '001', '31', '001']]);
      await go('county', '2010', { cbp_establishments: [row('31001', 'all', 961)] }, ['cbp_establishments']);
      console.log(JSON.stringify(out.map((c) => [c.status, c.sub])))`);
    expect(r).toEqual([['MISMATCH', 'value_differs']]);
  });

  test('2012 and later keep the original request (NAME, the vintage NAICS variable, no EMPSZES); nonemployer 2010 keeps NAME too', () => {
    const r = run(`
      put(2012, API + '/2012/cbp?get=NAME,ESTAB,EMP,PAYANN&for=county:*&in=state:31&NAICS2012=00', [['NAME', 'ESTAB', 'EMP', 'PAYANN', 'NAICS2012', 'state', 'county'], ['Harlan County, Nebraska', '108', '632', '17482', '00', '31', '083']]);
      put(2010, API + '/2010/nonemp?get=NAME,NESTAB,NRCPTOT&for=county:*&in=state:31&NAICS2007=00', null, 'nf', 400);
      put(2010, API + '/2010/nonemp?get=NAME,NESTAB,NRCPTOT&for=county:*&in=state:31&NAICS2012=00', null, 'nf', 400);
      await go('county', '2012', { cbp_establishments: [row('31083', 'all', 108)], cbp_annual_payroll: [row('31083', 'all', 17482000)] }, ['cbp_establishments', 'cbp_annual_payroll']);
      await go('county', '2010', { nonemployer_establishments: [row('31083', 'all', 400)] }, ['nonemployer_establishments']);
      console.log(JSON.stringify({ out: out.map((c) => [c.id, c.status]), unv: unv.map((u) => [u.id, u.reason]) }))`);
    expect(r.out).toEqual([['cbp_establishments', 'MATCH'], ['cbp_annual_payroll', 'TRANSFORM_EXPLAINED']]);
    expect(r.unv).toEqual([['nonemployer_establishments', 'origin_not_published']]);
  });
});
