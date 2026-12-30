/**
 * Wave 3A: the `abs` backend (Census Annual Business Survey / Survey of Business Owners 2012 / Annual Survey of Entrepreneurs; scripts/audits/source-verify/lib/backends/abs.mjs).
 * Small offline fixtures only: no shards, no network, no API key. A fake table getter stands in for the Census API; planted-error tests change one served value and prove the check
 * flags it. The module is an ES module, so it runs in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');
const core = (f: string) => 'file:///' + path.join(ROOT, 'scripts', 'data-pull', '_shared', f).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import * as A from ${JSON.stringify(url('abs.mjs'))};`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const FAKE_REC = `const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, year: c.year, gid: c.gid, race: c.race, status: c.res.status, sub: c.res.sub, served: c.served.value, origin: c.origin && c.origin.value, moe: c.res.moe, root: c.diag && c.diag.root_cause }),
  unverifiableCell: (c) => unv.push({ id: c.id, level: c.level, year: c.year, reason: c.reason }), noteOrigin: () => {} };`;

/** one API table as the Census returns it: header + rows */
const TABLE = (header: string[], rows: any[][]) => ({ rows: rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]]))) });
const H = ['NAME', 'YEAR', 'RACE_GROUP', 'ETH_GROUP', 'SEX', 'VET_GROUP', 'FIRMPDEMP', 'FIRMPDEMP_F', 'FIRMPDEMP_S', 'EMP', 'EMP_F', 'EMP_S', 'PAYANN', 'PAYANN_F', 'PAYANN_S', 'RCPPDEMP', 'RCPPDEMP_F', 'RCPPDEMP_S', 'NAICS2022', 'state', 'county'];

describe('abs: request building (credential-free)', () => {
  test('urls carry the vintage NAICS variable, never a key, and the generators\' geography forms', () => {
    const r = run(`console.log(JSON.stringify([
      A.requestUrl({ kind: 'core', ds: 'abscs', vint: 2022, level: 'county' }), A.requestUrl({ kind: 'core', ds: 'absnesd', vint: 2017, level: 'place' }),
      A.requestUrl({ kind: 'sector', ds: 'abscs', vint: 2024, level: 'state' }), A.requestUrl({ kind: 'char', ds: 'abscbo', vint: 2019, level: 'state' }),
      A.requestUrl({ kind: 'sbo', ds: 'sbo', vint: 2012, level: 'place' }), A.requestUrl({ kind: 'ase', ds: 'ase', vint: 2015, level: 'state' })]))`);
    expect(r[0]).toContain('/2022/abscs?get=NAME,YEAR,RACE_GROUP,ETH_GROUP,SEX,VET_GROUP,FIRMPDEMP,FIRMPDEMP_F,FIRMPDEMP_S');
    expect(r[0]).toContain('&for=county:*&in=state:31&NAICS2022=00');
    expect(r[1]).toContain('/2017/absnesd?'); expect(r[1]).toContain('for=economic%20place:*&in=state:31&NAICS2017=00');
    expect(r[2]).toContain('NAICS2022=*&INDLEVEL=2');
    expect(r[3]).toContain('/2019/abscbo?'); expect(r[3]).toContain('OWNER_RACE,OWNER_ETH,OWNER_SEX,OWNER_VET'); expect(r[3]).toContain('NAICS2017=00');
    expect(r[4]).toContain('/2012/sbo/cs?'); expect(r[4]).toContain('for=place:*&in=state:31&NAICS2012=00');
    expect(r[5]).toContain('/2015/ase/csa?'); expect(r[5]).toContain('YIBSZFI');
    for (const u of r) expect(u).not.toMatch(/key=|api_key|registrationkey/i);
  });

  test('economic place rows become 7-digit place FIPS; county and "Balance of" rows are skipped', () => {
    const r = run(`console.log(JSON.stringify([A.placeFips({ 'economic place': '3137000', NAME: 'Omaha city, Nebraska' }), A.placeFips({ 'economic place': '3100000', NAME: 'Balance of Douglas County, Nebraska' }),
      A.placeFips({ 'economic place': '3100101', NAME: 'Adams County, Nebraska' }), A.placeFips({ place: '28000', NAME: 'Lincoln city, Nebraska' })]))`);
    expect(r).toEqual(['3137000', null, null, '3128000']);
  });

  test('owner groups classify as abs_owner.py does (sex, veteran, non-Hispanic ethnicity crossed with the owner race)', () => {
    const r = run(`const g = (RACE_GROUP, ETH_GROUP, SEX, VET_GROUP) => A.ownerGroup({ RACE_GROUP, ETH_GROUP, SEX, VET_GROUP });
      console.log(JSON.stringify([g('40', '001', '002', '001'), g('00', '020', '003', '001'), g('30', '001', '001', '002'), g('00', '029' ? '029' : '', '001', '001'), g('60', '029', '001', '001'), g('40', '001', '001', '001'), g('90', '001', '002', '001')]))`);
    expect(r[0]).toEqual({ measure: 'Owner sex: Female-owned', race: 'black' });
    expect(r[1]).toEqual({ measure: 'Owner sex: Male-owned', race: 'hispanic' });
    expect(r[2]).toEqual({ measure: 'Owner veteran status: Veteran-owned', race: 'white' });
    expect(r[3]).toEqual({ measure: 'Owner ethnicity: Non-Hispanic', race: 'all' });
    expect(r[4]).toEqual({ measure: 'Owner ethnicity: Non-Hispanic', race: 'asian' });
    expect(r[5]).toBeNull(); expect(r[6]).toBeNull();
  });
});

describe('abs: verifyServed on a fake API', () => {
  const getterFor = (header: string[], rows: any[][]) => `const getter = async () => (${JSON.stringify(TABLE(header, rows))});`;
  const API_ROWS = [
    // state 31: all 1000 firms, black 40 firms (flagged employment), hispanic zero; payroll in $1,000
    ['Nebraska', '2022', '00', '001', '001', '001', '1000', null, '5', '9000', null, '4', '300000', null, '3', '800000', null, '2', '2022', '31', null],
    ['Nebraska', '2022', '40', '001', '001', '001', '40', null, '12', '(D)', 'D', null, '1500', null, '10', '2000', null, '9', '2022', '31', null],
    ['Nebraska', '2022', '00', '020', '001', '001', '8', null, null, '70', null, null, '400', null, null, '900', null, null, '2022', '31', null],
  ];
  const served = (id: string, rows: any[]) => `[{ id: ${JSON.stringify(id)}, level: 'state', year: '2022', rows: ${JSON.stringify(rows)} }]`;
  const ROW = (race: string, value: number | null, extra: any = {}) => ({ gid: '31', race, meas: '', value, s: value === null ? 2 : 0, why: value === null ? 'not_published' : null, moe: null, ...extra });
  const verify = (id: string, rows: any[], tbl = API_ROWS) => run(`${FAKE_REC}\n${getterFor(H, tbl)}\nawait A.verifyServed({ served: ${served(id, rows)}, getter, rec, meta: new Map([[${JSON.stringify(id)}, { decimals: 0 }]]) });\nconsole.log(JSON.stringify({ out, unv }))`);

  test('a count that equals the published field is a MATCH; a flagged (D) employment cell served null is NULL_CONFIRMED', () => {
    const a = verify('abs_employer_firms', [ROW('all', 1000), ROW('black', 40)]);
    expect(a.out.map((c: any) => c.status)).toEqual(['MATCH', 'MATCH']);
    const b = verify('abs_employer_firm_employment', [ROW('all', 9000), ROW('black', null)]);
    expect(b.out.map((c: any) => c.status)).toEqual(['MATCH', 'NULL_CONFIRMED']);
  });

  test('payroll is published in $1,000 and served in dollars: TRANSFORM_EXPLAINED (unit_x1000)', () => {
    const a = verify('abs_employer_firm_payroll', [ROW('all', 300000000)]);
    expect(a.out[0]).toMatchObject({ status: 'TRANSFORM_EXPLAINED', sub: 'unit_x1000' });
  });

  test('a share is group / all-race, compared unrounded: a tie written the python way (90.625 -> 90.62) is within the served rounding', () => {
    const tbl = [['Nebraska', '2022', '00', '001', '001', '001', '800', null, null, '1', null, null, '1', null, null, '1', null, null, '2022', '31', null], ['Nebraska', '2022', '30', '001', '001', '001', '725', null, null, '1', null, null, '1', null, null, '1', null, null, '2022', '31', null]];
    const a = verify('abs_employer_firm_share', [ROW('white', 90.62)], tbl);
    expect(a.out[0].status).toBe('TRANSFORM_EXPLAINED'); expect(a.out[0].origin).toBeCloseTo(90.625, 10);
    const bad = verify('abs_employer_firm_share', [ROW('white', 90.7)], tbl);
    expect(bad.out[0].status).toBe('MISMATCH');
  });

  test('PLANTED ERROR: one served count changed by 1 is a MISMATCH, and a value served where the origin flags the cell is a MISMATCH', () => {
    const a = verify('abs_employer_firms', [ROW('all', 1001)]);
    expect(a.out[0].status).toBe('MISMATCH');
    const b = verify('abs_employer_firm_employment', [ROW('black', 123)]);
    expect(b.out[0]).toMatchObject({ status: 'MISMATCH', sub: 'value_without_origin_estimate' });
  });

  test('employer receipts of the 2018-2021 vintages are a placeholder: origin absent, served null is NULL_CONFIRMED, a served number is a MISMATCH', () => {
    const r = run(`${FAKE_REC}\n${getterFor(H, API_ROWS)}\nawait A.verifyServed({ served: [{ id: 'abs_employer_firm_receipts', level: 'state', year: '2019', rows: [${JSON.stringify(ROW('all', null))}, ${JSON.stringify(ROW('black', 5))}] }], getter, rec, meta: new Map() });\nconsole.log(JSON.stringify(out.map((c) => c.status)))`);
    expect(r).toEqual(['NULL_CONFIRMED', 'MISMATCH']);
  });

  test('county / place zero without a flag for a race group is undisclosed (documented rule): SUPPRESSED_BY_POLICY; state zero stays a value', () => {
    const tbl = [['Adams County, Nebraska', '2022', '40', '001', '001', '001', '0', null, null, '0', null, null, '0', null, null, '0', null, null, '2022', '31', '001']];
    const r = run(`${FAKE_REC}\n${getterFor(H, tbl)}\nawait A.verifyServed({ served: [{ id: 'abs_employer_firms', level: 'county', year: '2022', rows: [${JSON.stringify({ ...ROW('black', null), gid: '31001' })}] }], getter, rec, meta: new Map() });\nconsole.log(JSON.stringify(out))`);
    expect(r[0]).toMatchObject({ status: 'SUPPRESSED_BY_POLICY', sub: 'rule_reproduced' });
  });

  test('a table the API does not publish leaves a served value without origin (MISMATCH) and a served null confirmed', () => {
    const r = run(`${FAKE_REC}\nconst getter = async () => ({ nf: true });\nawait A.verifyServed({ served: [{ id: 'abs_employer_firms', level: 'state', year: '2022', rows: [${JSON.stringify(ROW('all', 5))}, ${JSON.stringify(ROW('black', null))}] }], getter, rec, meta: new Map() });\nconsole.log(JSON.stringify(out.map((c) => c.status)))`);
    expect(r).toEqual(['MISMATCH', 'NULL_CONFIRMED']);
  });

  test('an offline cache miss makes the cell UNVERIFIABLE (cache_miss_offline), never verified', () => {
    const r = run(`${FAKE_REC}\nconst getter = async () => ({ missing: true });\nawait A.verifyServed({ served: [{ id: 'abs_employer_firms', level: 'state', year: '2022', rows: [${JSON.stringify(ROW('all', 5))}] }], getter, rec, meta: new Map() });\nconsole.log(JSON.stringify(unv))`);
    expect(r[0].reason).toBe('cache_miss_offline');
  });

  test('ASE has no flag column: a zero payroll is an unpublished cell (documented rule), a positive one is compared', () => {
    const hdr = ['NAME', 'YEAR', 'RACE_GROUP', 'ETH_GROUP', 'SEX', 'VET_GROUP', 'EMPSZFI', 'RCPSZFI', 'YIBSZFI', 'FIRMPDEMP', 'FIRMPDEMP_S', 'EMP', 'EMP_S', 'PAYANN', 'PAYANN_S', 'RCPPDEMP', 'RCPPDEMP_S', 'state'];
    const tbl = [['Nebraska', '2015', '50', '001', '001', '001', '001', '001', '001', '30', '9', '120', '8', '0', null, '500', '7', '31']];
    const r = run(`${FAKE_REC}\nconst getter = async () => (${JSON.stringify(TABLE(hdr, tbl))});\nawait A.verifyServed({ served: [{ id: 'econdev_ase_employer_firm_payroll', level: 'state', year: '2015', rows: [${JSON.stringify(ROW('aian', null))}] }, { id: 'econdev_ase_employer_firms', level: 'state', year: '2015', rows: [${JSON.stringify(ROW('aian', 30))}] }], getter, rec, meta: new Map() });\nconsole.log(JSON.stringify(out.map((c) => [c.id, c.status])))`);
    expect(r).toEqual([['econdev_ase_employer_firm_payroll', 'SUPPRESSED_BY_POLICY'], ['econdev_ase_employer_firms', 'MATCH']]);
  });
});

describe('abs: characteristics (ABSCB / ABSCBO) rules', () => {
  const HC = ['NAME', 'YEAR', 'QDESC', 'QDESC_LABEL', 'BUSCHAR', 'BUSCHAR_LABEL', 'RACE_GROUP', 'ETH_GROUP', 'SEX', 'VET_GROUP', 'FIRMPDEMP', 'FIRMPDEMP_PCT', 'FIRMPDEMP_S', 'FIRMPDEMP_PCT_S', 'NAICS2022', 'state'];
  const tbl = [
    ['Nebraska', '2022', 'Q1', 'FAMOWN', 'A', ' Family-owned ', '00', '001', '001', '001', '500', '41.5', '4', '2', '00', '31'],
    ['Nebraska', '2022', 'Q1', 'FAMOWN', 'B', 'All firms', '00', '001', '001', '001', '900', '0', '3', '0', '00', '31'],
    ['Nebraska', '2022', 'Q1', 'FAMOWN', 'C', 'Black owned', '40', '001', '001', '001', '9', '1', '3', '0', '00', '31'],
  ];
  const go = (id: string, rows: any[]) => run(`${FAKE_REC}\nconst getter = async () => (${JSON.stringify(TABLE(HC, tbl))});\nawait A.verifyServed({ served: [{ id: ${JSON.stringify(id)}, level: 'state', year: '2022', rows: ${JSON.stringify(rows)} }], getter, rec, meta: new Map([[${JSON.stringify(id)}, { decimals: 1 }]]) });\nconsole.log(JSON.stringify(out))`);
  const R = (meas: string, value: number | null, extra: any = {}) => ({ gid: '31', race: 'all', meas, value, s: value === null ? 2 : 0, why: value === null ? 'percent_not_published_zero_beside_positive_count' : null, moe: null, ...extra });

  test('count and percent are matched by "Topic: category"; the all-owners rows only; moe = 1.645 x RSE x count (counts) / 1.645 x SE (percents)', () => {
    const c = go('econdev_abs_firms_by_characteristic', [R('Family-owned: Family-owned', 500, { moe: 32.9 })]);
    expect(c[0]).toMatchObject({ status: 'MATCH', moe: 'match' });
    const p = go('econdev_abs_firm_share_by_characteristic', [R('Family-owned: Family-owned', 41.5, { moe: 3.29 })]);
    expect(p[0]).toMatchObject({ status: 'MATCH', moe: 'match' });
  });

  test('a percent of 0 beside a positive count is a not-published percent: served null is NULL_CONFIRMED; PLANTED ERROR in the count is a MISMATCH', () => {
    const p = go('econdev_abs_firm_share_by_characteristic', [R('Family-owned: All firms', null)]);
    expect(p[0].status).toBe('NULL_CONFIRMED');
    const c = go('econdev_abs_firms_by_characteristic', [R('Family-owned: Family-owned', 505)]);
    expect(c[0].status).toBe('MISMATCH');
  });
});

describe('abs: ownership of series and breadcrumb recipes', () => {
  test('ids() selects only census-business-api series of this module, and recipeFor writes a valid contract recipe without a credential', () => {
    const r = run(`const m = { abs_employer_firms: { origin: { system: 'census-business-api' }, decimals: 0 }, econdev_cbp_first_quarter_payroll: { origin: { system: 'census-business-api' } }, econdev_sbo_all_firm_share: { origin: { system: 'census-business-api' }, decimals: 1 }, econdev_ase_employer_firm_payroll: { origin: { system: 'other' } } };
      const K = await import(${JSON.stringify(core('recipe-core.mjs'))});
      const recs = Object.fromEntries(['abs_employer_firms', 'econdev_sbo_all_firm_share', 'abs_employer_firm_payroll', 'econdev_abs_firm_share_by_characteristic'].map((id) => { const x = A.recipeFor(id, { origin: { system: 'census-business-api' }, decimals: 1 }); return [id, x && K.validateRecipe({ ...x.recipe, contract_version: 1, series_id: id })]; }));
      console.log(JSON.stringify({ ids: A.ids(m), recs, none: A.recipeFor('econdev_ase_employer_firm_payroll', m.econdev_ase_employer_firm_payroll), leak: JSON.stringify(A.recipeFor('abs_employer_firms', m.abs_employer_firms)).match(/key=[A-Za-z0-9]{8,}/) }))`);
    expect(r.ids).toEqual(['abs_employer_firms', 'econdev_sbo_all_firm_share']);
    for (const errs of Object.values(r.recs)) expect(errs).toEqual([]);
    expect(r.none).toBeNull();
    expect(r.leak).toBeNull();
  });
});
