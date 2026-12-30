/**
 * Wave 2B bulk-file backends: LODES (lib/backends/lodes.mjs) and BLS QCEW (lib/backends/qcew.mjs).
 * Offline fixtures only: tiny gz csv files written to a temp folder, no shards, no network, no API key. Each backend has planted-error tests
 * (alter one served value in a fixture and prove the check flags it). The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');

function run(code: string, env: Record<string, string> = {}): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1', ...env } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const FAKE_REC = `const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, gid: c.gid, race: c.race, status: c.res.status, sub: c.res.sub, served: c.served.value, origin: c.origin && c.origin.value }),
  unverifiableCell: (c) => unv.push({ id: c.id, level: c.level, reason: c.reason }), noteOrigin: () => {} };`;

/* ------------------------------------------------------------------ LODES */
const S000 = ['C000', 'CR01', 'CR02', 'CR03', 'CR04', 'CR05', 'CR07', 'CT02', ...Array.from({ length: 20 }, (_, i) => 'CNS' + String(i + 1).padStart(2, '0')), 'CD01', 'CD02', 'CD03', 'CD04', 'CS01', 'CS02'];

function lodesFixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodes-fx-'));
  fs.mkdirSync(path.join(dir, 'all')); fs.mkdirSync(path.join(dir, '2020'));
  const zlib = require('node:zlib');
  // crosswalk with a quoted field that holds a comma (the real file does): blk -> county, tract, zcta, place
  const xw = ['tabblk2020,st,ctyname,cty,trct,zcta,stplc',
    '310019654001000,31,"Adams County, NE",31001,31001965400,68980,9999999',
    '310019654001001,31,"Adams County, NE",31001,31001965400,68980,3100205',
    '310039999001000,31,"Antelope County, NE",31003,31003999900,68715,3100240'].join('\n') + '\n';
  fs.writeFileSync(path.join(dir, 'all', 'ne_xwalk.csv.gz'), zlib.gzipSync(xw));
  const row = (blk: string, base: number) => [blk, ...S000.map((_, i) => String(base + i))].join(',');
  const rac = ['h_geocode,' + S000.join(','), row('310019654001000', 10), row('310019654001001', 100), row('310039999001000', 1000)].join('\n') + '\n';
  fs.writeFileSync(path.join(dir, '2020', 'ne_rac_S000_JT00_2020.csv.gz'), zlib.gzipSync(rac));
  return dir;
}

const lodesRun = (served: any[], dir: string) => run(`${FAKE_REC}
import * as L from ${JSON.stringify(url('lodes.mjs'))};
const xw = L.loadXwalk(${JSON.stringify(dir.replace(/\\/g, '/'))}); const uni = L.universeOf(xw);
const geo = { placeByCityId: new Map([['City:Abie', '3100205']]), zctas: new Set(['68980']) };
L.verifyYear({ year: '2020', rows: ${JSON.stringify(served)}, xw, uni, geo, rec, decimalsOf: () => 0, aggs: new Map(), detail: null });
console.log(JSON.stringify({ out, unv }));`, { LODES_DIR: dir.replace(/\\/g, '/') });

describe('LODES: re-derive served cells from the original block files', () => {
  const dir = lodesFixture();
  const cell = (over: any) => ({ level: 'county', id: 'lodes_jobs_by_residence', gid: '31001', race: 'all', meas: '', value: 110, s: 0, why: null, ...over });

  test('crosswalk lines with quoted commas are read correctly (county sums of two blocks)', () => {
    const r = lodesRun([cell({})], dir);
    expect(r.out[0].status).toBe('TRANSFORM_EXPLAINED'); expect(r.out[0].origin).toBe(110);
  });
  test('planted error: a count off by one is a MISMATCH', () => {
    const r = lodesRun([cell({ value: 111 })], dir);
    expect(r.out[0].status).toBe('MISMATCH'); expect(r.out[0].origin).toBe(110);
  });
  test('state, place, ZCTA and tract sums; a block outside any place is not counted in a place', () => {
    const r = lodesRun([
      cell({ level: 'state', gid: '31', value: 1110 }),
      cell({ level: 'place', gid: 'City:Abie', value: 100 }),
      cell({ level: 'zcta', gid: '68980', value: 110 }),
      cell({ level: 'tract', gid: '31001965400', value: 110 }),
      cell({ level: 'tract', gid: '31001965400', value: 109 }),
    ], dir);
    expect(r.out.map((o: any) => o.status)).toEqual(['TRANSFORM_EXPLAINED', 'TRANSFORM_EXPLAINED', 'TRANSFORM_EXPLAINED', 'TRANSFORM_EXPLAINED', 'MISMATCH']);
  });
  test('race columns and composition measures: white = CR01, industry label = CNS column; an unknown label stays unreported', () => {
    const r = lodesRun([
      cell({ race: 'white', value: 12 }),                                   // CR01 = 11 + 101 = 112 (fixture bases 10 and 100)
      cell({ id: 'lodes_res_jobs_by_industry', race: 'all', meas: 'Utilities', value: 130 }),
      cell({ id: 'lodes_res_jobs_by_industry', race: 'all', meas: 'Not a LODES industry', value: 1 }),
    ], dir);
    expect(r.out[0].origin).toBe(112); expect(r.out[0].status).toBe('MISMATCH');    // 12 is not 112: planted
    expect(r.out[1].origin).toBe(130); expect(r.out[1].status).toBe('TRANSFORM_EXPLAINED');   // CNS03 = 20 + 110
    expect(r.unv).toEqual([{ id: 'lodes_res_jobs_by_industry', level: 'county', reason: 'no_origin_rule_for_cell' }]);
  });
  test('a served geography the crosswalk does not carry is a MISMATCH (value with no origin estimate)', () => {
    const r = lodesRun([cell({ level: 'county', gid: '31999', value: 5 })], dir);
    expect(r.out[0].status).toBe('MISMATCH'); expect(r.out[0].sub).toBe('value_without_origin_estimate');
  });
  test('series plans', () => {
    const r = run(`import * as L from ${JSON.stringify(url('lodes.mjs'))};
      console.log(JSON.stringify([L.seriesPlan('lodes_wrk_jobs_by_age_and_race'), L.seriesPlan('lodes_jobs_by_residence'), L.seriesPlan('nope')].map((p) => p && { kind: p.kind, mode: p.mode })))`);
    expect(r).toEqual([{ kind: 'wac', mode: 'segment' }, { kind: 'rac', mode: 'backfill' }, null]);
  });
});

/* ------------------------------------------------------------------ QCEW */
const AREA_CSV = [
  'area_fips,own_code,industry_code,agglvl_code,size_code,year,qtr,disclosure_code,annual_avg_estabs,annual_avg_emplvl,total_annual_wages,annual_avg_wkly_wage',
  '31001,0,10,70,0,2020,A,,1000,20000,900000000,865',
  '31001,5,44-45,74,0,2020,A,N,10,0,0,0',
  '31001,5,23,74,0,2020,A,,50,0,0,0',
  '31001,1,10,71,0,2020,A,,3,40,3000000,1400',
  '31001,0,10,70,6,2020,A,,9,9,9,9',
  '31000,0,10,50,0,2020,A,,59694,896936,33476882195,718',   // the statewide file uses agglvl 50/51/54, counties 70/71/74
].join('\n');

const qcewRun = (served: any[]) => run(`${FAKE_REC}
import * as Q from ${JSON.stringify(url('qcew.mjs'))};
import { compareCell } from ${JSON.stringify(url('../compare.mjs'))};
const rows = Q.parseArea(${JSON.stringify(AREA_CSV)});
const src = { area: async () => ({ status: 'ok', rows }), size: async () => ({ status: 'ok', row: null }) };
const titles = { byTitle: new Map([['Retail trade', '44-45'], ['Construction', '23']]) };
const res = [];
for (const r of ${JSON.stringify(served)}) { const d = await Q.deriveCell({ r, src, titles }); const s = { value: r.value, suppressed: r.s > 0, reason: r.why, decimals: 0 }; res.push(d.unver ? { unver: d.unver } : { status: compareCell({ served: s, origin: d.origin, backend: 'qcew' }).status, origin: d.origin.value }); }
console.log(JSON.stringify(res));`);

describe('QCEW: re-derive served cells from the BLS area slices', () => {
  const base = { level: 'county', year: '2020', gid: '31001', race: 'all', s: 0, why: null };
  test('published annual values match; size_code != 0 rows are ignored', () => {
    const r = qcewRun([
      { ...base, id: 'qcew_employment', meas: 'All industries, all ownerships', value: 20000 },
      { ...base, id: 'qcew_establishments', meas: 'All industries, federal government', value: 3 },
      { ...base, id: 'qcew_total_wages', meas: 'All industries, all ownerships', value: 900000000 },
    ]);
    expect(r.map((x: any) => x.status)).toEqual(['MATCH', 'MATCH', 'MATCH']);
  });
  test('statewide rows use the state aggregation level (50), counties 70', () => {
    const r = qcewRun([{ ...base, level: 'state', gid: '31', id: 'qcew_employment', meas: 'All industries, all ownerships', value: 896936 }]);
    expect(r[0].status).toBe('MATCH');
  });
  test('planted error: employment off by one is a MISMATCH', () => {
    const r = qcewRun([{ ...base, id: 'qcew_employment', meas: 'All industries, all ownerships', value: 20001 }]);
    expect(r[0].status).toBe('MISMATCH'); expect(r[0].origin).toBe(20000);
  });
  test('BLS disclosure code N: both null is NULL_CONFIRMED, a served value is a MISMATCH', () => {
    const r = qcewRun([
      { ...base, id: 'qcew_employment', meas: 'Private sector: Retail trade', value: null, s: 2, why: 'source_disclosure_suppressed' },
      { ...base, id: 'qcew_employment', meas: 'Private sector: Retail trade', value: 7 },
    ]);
    expect(r.map((x: any) => x.status)).toEqual(['NULL_CONFIRMED', 'MISMATCH']);
  });
  test('average weekly wage at zero employment is hidden by the documented rule (SUPPRESSED_BY_POLICY, not verified)', () => {
    const r = qcewRun([{ ...base, id: 'qcew_avg_weekly_wage', meas: 'Private sector: Construction', value: null, s: 2, why: 'zero_employment_wage_undefined' }]);
    expect(r[0].status).toBe('SUPPRESSED_BY_POLICY');
  });
  test('a label the BLS title table does not know, or a series without a rule, stays unverifiable', () => {
    const r = qcewRun([
      { ...base, id: 'qcew_employment', meas: 'Private sector: Imaginary', value: 1 },
      { ...base, id: 'qcew_total_wages', meas: 'Private sector: Construction', value: 1 },
    ]);
    expect(r).toEqual([{ unver: 'no_origin_rule_for_cell' }, { unver: 'no_origin_rule_for_cell' }]);
  });
});
