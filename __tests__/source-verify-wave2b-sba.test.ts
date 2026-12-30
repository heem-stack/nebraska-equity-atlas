/**
 * Wave 2B SBA FOIA backend (scripts/audits/source-verify/lib/backends/{sba,sba-scan}.mjs).
 * Tiny in-memory fixtures only: no downloaded file, no shard, no network. Each rule has a planted-error test: change one served value
 * and prove the check flags it MISMATCH while the unchanged value passes. The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');
const libUrl = (f: string) => 'file:///' + path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', f).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import * as S from ${JSON.stringify(url('sba.mjs'))};
import * as C from ${JSON.stringify(url('sba-scan.mjs'))};
import { compareCell } from ${JSON.stringify(libUrl('compare.mjs'))};
import { Readable } from 'node:stream';
const G = S.loadGeo({
  crosswalk: [{ geography_type: 'county', geography_id: '31001', name: 'Adams County, NE' }, { geography_type: 'county', geography_id: '31055', name: 'Douglas County, NE' }, { geography_type: 'zcta', geography_id: '68801' }, { geography_type: 'zcta', geography_id: '68102' }],
  bridge: [{ name: 'Grand Island', city_id: 'City:Grand Island', place_fips: '3128000' }, { name: 'Omaha', city_id: 'City:Omaha', place_fips: '3137000' }, { name: 'Saint Paul', city_id: 'City:Saint Paul', place_fips: '3140000' }],
});
// compare a served value with the origin cell exactly as sba.mjs run() does
const cmp = (id, level, year, gid, race, value, expected, decimals = 0) => { const r = { id, level, year: String(year), gid, race, value };
  const o = S.originOf(r, expected); return compareCell({ served: { value, decimals }, origin: o.origin, backend: 'sba' }); };`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('csv reader of the original files', () => {
  test('quotes, embedded commas, doubled quotes, a literal quote inside an unquoted field, an unterminated quote', () => {
    const r = run(`console.log(JSON.stringify([C.parseRecord('a,"b,c","d ""e""",f'), C.parseRecord('5" pipe,x'), C.parseRecord('a,"open'), C.parseRecord('a,,'), C.parseRecord('')]))`);
    expect(r[0].fields).toEqual(['a', 'b,c', 'd "e"', 'f']);
    expect(r[1].fields).toEqual(['5" pipe', 'x']);
    expect(r[2].open).toBe(true);
    expect(r[3].fields).toEqual(['a', '', '']);
    expect(r[4].fields).toEqual(['']);
  });
  test('scanFoia keeps Nebraska borrowers only, joins a record that continues on the next line, skips a malformed row', () => {
    const csv = [
      '"AsOfDate","Program","LocationID","BorrName","BorrCity","BorrState","BorrZip","GrossApproval","SBAGuaranteedApproval","ApprovalFY","ProjectCounty","ProjectState","JobsSupported"',
      '"2026-09-30"," 7A","1","Acme, Inc.","Grand Island","NE","68801","100000.0","75000.0","2015","HALL","NE","4.0"',
      '"2026-09-30"," 7A","2","Other","Omaha","IA","51501","50000.0","25000.0","2015","POTTAWATTAMIE","IA","1.0"',
      '"2026-09-30"," 7A","3","Multi\nline name","Omaha","ne","68102","20000.0","10000.0","2016","DOUGLAS","NE","2.0"',
      '"2026-09-30"," 7A","4","Short row","Omaha","NE"',
    ].join('\n');
    const r = run(`const x = await C.scanFoia(Readable.from([${JSON.stringify(csv)}])); console.log(JSON.stringify({ total: x.total, malformed: x.malformed, ne_malformed: x.ne_malformed, rows: x.rows.map((q) => [q.loc, q.prog, q.fy, q.gross, q.guar, q.jobs]) }))`);
    expect(r.rows).toEqual([['1', '7A', '2015', 100000, 75000, 4], ['3', '7A', '2016', 20000, 10000, 2]]);
    expect(r.malformed).toBe(1);
    expect(r.ne_malformed).toBe(1);
  });
});

describe('7(a) / 504 re-derivation', () => {
  const rows = (n: number, extra = '') => `Array.from({ length: ${n} }, (_, i) => ({ prog: '7A', fy: '2018', city: 'Grand Island', zip: '68801', county: 'ADAMS', pstate: 'NE', gross: 100000 + i, guar: 50000, third: 0, jobs: 2 }))${extra}`;
  const setup = (n: number) => `const loans = ${rows(n)}; loans.push({ prog: '504', fy: '2018', city: 'Omaha', zip: '68102', county: 'DOUGLAS', pstate: 'NE', gross: 400000, guar: 0, third: 900000, jobs: 10 });
    const { agg, audit } = S.aggFoia(loans, G); const ex = S.expectedFoia(agg, G);`;
  test('loan count, gross, guaranteed, jobs and the average (5+ loans) match; a changed value is a MISMATCH', () => {
    const r = run(`${setup(6)}
      const sum = 100000 * 6 + 15;
      console.log(JSON.stringify({ audit,
        ok: [cmp('sba7a_loans','state',2018,'31','all',6,ex), cmp('sba7a_gross_approval_usd','county',2018,'31001','all',sum,ex), cmp('sba7a_guaranteed_usd','state',2018,'31','all',300000,ex),
             cmp('sba7a_jobs_supported','place',2018,'City:Grand Island','all',12,ex), cmp('sba7a_avg_loan_usd','zcta',2018,'68801','all',sum / 6,ex, 2), cmp('sba504_third_party_usd','state',2018,'31','all',900000,ex)].map((c) => c.status),
        bad: [cmp('sba7a_loans','state',2018,'31','all',7,ex), cmp('sba7a_gross_approval_usd','county',2018,'31001','all',sum + 1000,ex), cmp('sba7a_avg_loan_usd','zcta',2018,'68801','all',sum / 6 + 5,ex, 2)].map((c) => c.status) }))`);
    expect(r.ok.every((s: string) => s === 'TRANSFORM_EXPLAINED')).toBe(true);
    expect(r.bad).toEqual(['MISMATCH', 'MISMATCH', 'MISMATCH']);
    expect(r.audit.loans).toBe(7);
  });
  test('an average served with fewer than 5 loans, and a value in a place with no loans, are flagged', () => {
    const r = run(`${setup(4)}
      console.log(JSON.stringify({ avg4: cmp('sba7a_avg_loan_usd','state',2018,'31','all',100002,ex, 2).status, noLoans: cmp('sba7a_loans','place',2018,'City:Saint Paul','all',3,ex).status, zeroOk: cmp('sba7a_loans','county',2018,'31055','all',0,ex).status, nonzeroAtEmptyCounty: cmp('sba7a_loans','county',2018,'31055','all',2,ex).status }))`);
    expect(r.avg4).toBe('MISMATCH');
    expect(r.noLoans).toBe('MISMATCH');
    expect(r.zeroOk).toBe('TRANSFORM_EXPLAINED');
    expect(r.nonzeroAtEmptyCounty).toBe('MISMATCH');
  });
  test('placement: SAINT -> ST normalisation matches the bridge, a project outside Nebraska gives no county, a fiscal year outside 2010-2026 is excluded', () => {
    const r = run(`const loans = [
      { prog: '7A', fy: '2018', city: 'St. Paul', zip: '68801', county: 'ADAMS', pstate: 'IA', gross: 1, guar: 1, third: 0, jobs: 1 },
      { prog: '7A', fy: '2009', city: 'Omaha', zip: '68102', county: 'DOUGLAS', pstate: 'NE', gross: 1, guar: 1, third: 0, jobs: 1 }];
      const { agg, audit } = S.aggFoia(loans, G);
      console.log(JSON.stringify({ keys: [...agg.keys()].sort(), audit }))`);
    expect(r.keys).toEqual(['7A|place|City:Saint Paul|2018', '7A|state|31|2018', '7A|zcta|68801|2018']);
    expect(r.audit.fy_out_of_range).toBe(1);
    expect(r.audit.no_county).toBe(1);
  });
});

describe('PPP re-derivation', () => {
  const loans = (n: number, race: string, eth = 'Not Hispanic or Latino', city = 'Omaha', zip = '68102', county = 'DOUGLAS') =>
    `Array.from({ length: ${n} }, () => ({ no: 'x', date: '05/01/2020', city: ${JSON.stringify(city)}, zip: ${JSON.stringify(zip)}, county: ${JSON.stringify(county)}, pstate: 'NE', amt: 1000, jobs: 3, race: ${JSON.stringify(race)}, eth: ${JSON.stringify(eth)} }))`;
  const setup = `const rows = [...${loans(80, 'White')}, ...${loans(30, 'Black or African American', 'Hispanic or Latino')}, ...${loans(20, 'Unanswered', 'Unknown/NotStated')}];
    const { agg, tot, audit } = S.aggPpp(rows, G); const ex = S.expectedPpp(agg, tot, G);`;
  test('race groups, overlapping hispanic group, shares of all (base 100+) and of reported loans', () => {
    const r = run(`${setup}
      console.log(JSON.stringify({ audit,
        ok: [cmp('ppp_loans','county',2020,'31055','black',30,ex), cmp('ppp_loans','county',2020,'31055','hispanic',30,ex), cmp('ppp_amount_usd_2020_2021','zcta',2021,'68102','white',80000,ex),
             cmp('ppp_loan_share_of_all','county',2020,'31055','white',100*80/130,ex,2), cmp('ppp_loan_share_of_all','county',2020,'31055','not_reported',100*20/130,ex,2),
             cmp('ppp_loan_share_of_reported','county',2020,'31055','white',100*80/110,ex,2), cmp('ppp_loan_share_of_reported','county',2020,'31055','hispanic',100*30/110,ex,2),
             cmp('ppp_jobs_reported','state',2020,'31','all',390,ex)].map((c) => c.status),
        bad: [cmp('ppp_loans','county',2020,'31055','black',31,ex).status, cmp('ppp_loan_share_of_all','county',2020,'31055','white',54.6,ex,2).status,
              cmp('ppp_loan_share_of_reported','county',2020,'31055','white',100*80/130,ex,2).status] }))`);
    expect(r.audit.loans).toBe(130);
    expect(r.ok.every((s: string) => s === 'TRANSFORM_EXPLAINED')).toBe(true);
    expect(r.bad).toEqual(['MISMATCH', 'MISMATCH', 'MISMATCH']);
  });
  test('a share needs a base of 100 loans: a served share over a smaller base is flagged; per-year place cells do not exist', () => {
    const r = run(`const rows = [...${loans(60, 'White')}, ...${loans(30, 'Black or African American')}]; const { agg, tot } = S.aggPpp(rows, G); const ex = S.expectedPpp(agg, tot, G);
      console.log(JSON.stringify({ share: cmp('ppp_loan_share_of_all','county',2020,'31055','white',66.67,ex,2).status, placeYear: ex.has('ppp_loans|place|2020|City:Omaha|all'), placePooled: ex.has('ppp_loans_2020_2021|place|2021|City:Omaha|all'), avgBlack: ex.get('ppp_avg_loan_usd|county|2020|31055|black').value }))`);
    expect(r.share).toBe('MISMATCH');
    expect(r.placeYear).toBe(false);
    expect(r.placePooled).toBe(true);
    expect(r.avgBlack).toBe(1000);
  });
  test('a tie at the third decimal (x.125) served as x.12 is within the documented rounding, x.14 is not', () => {
    const r = run(`const ex = new Map([['ppp_avg_loan_usd|state|2020|31|all', { value: 17323.125, transform: 'mean_of_loan_records' }]]);
      console.log(JSON.stringify([cmp('ppp_avg_loan_usd','state',2020,'31','all',17323.12,ex,2).status, cmp('ppp_avg_loan_usd','state',2020,'31','all',17323.13,ex,2).status, cmp('ppp_avg_loan_usd','state',2020,'31','all',17323.14,ex,2).status]))`);
    expect(r).toEqual(['TRANSFORM_EXPLAINED', 'TRANSFORM_EXPLAINED', 'MISMATCH']);
  });
});

describe('COVID-19 EIDL re-derivation', () => {
  test('net face value per loan: a loan cancelled by a negative revision is not counted; place needs a Nebraska recipient', () => {
    const r = run(`const row = (fain, type, face, extra = {}) => ({ fain, type, date: '20200501', city: 'Grand Island', st: 'NE', zip5: '68801', pop: 'NE**079', face, corr: '', ...extra });
      const G2 = S.loadGeo({ crosswalk: [{ geography_type: 'county', geography_id: '31079', name: 'Hall County, NE' }, { geography_type: 'zcta', geography_id: '68801' }], bridge: [{ name: 'Grand Island', city_id: 'City:Grand Island', place_fips: '1' }] });
      const rows = [row('A1', 'A', 10000), row('A2', 'A', 20000), row('A2', 'B', -5000), row('A3', 'A', 8000), row('A3', 'B', -8000), row('A4', 'A', 1000, { st: 'IA' })];
      const { agg, audit } = S.aggEidl(rows, G2); const ex = S.expectedEidl(agg, G2);
      const c = (id, level, gid, v, d = 0) => { const o = S.originOf({ id, level, year: '2020', gid, race: 'all', value: v }, ex); return compareCell({ served: { value: v, decimals: d }, origin: o.origin, backend: 'sba' }).status; };
      console.log(JSON.stringify({ audit, ok: [c('eidl_covid_loans','state','31',3), c('eidl_covid_amount_usd','county','31079',26000), c('eidl_covid_loans','zcta','68801',2), c('eidl_covid_loans','place','City:Grand Island',2)],
        bad: [c('eidl_covid_loans','state','31',4), c('eidl_covid_amount_usd','county','31079',31000), c('eidl_covid_loans','zcta','68801',3)] }))`);
    expect(r.audit.net_not_positive).toBe(1);
    expect(r.audit.recipient_not_ne).toBe(1);
    expect(r.ok.every((s: string) => s === 'TRANSFORM_EXPLAINED')).toBe(true);
    expect(r.bad).toEqual(['MISMATCH', 'MISMATCH', 'MISMATCH']);
  });
});
