/**
 * source-of-origin verifier, Urban Institute Education Data API backend (scripts/audits/source-verify/lib/backends/urban.mjs).
 * Small fixtures only: no shards, no real network (a loopback server stands in for the API), no key. The module is an ES module, so it runs in a child `node`.
 * Every family has (a) a hand-computed expectation and (b) a planted-error case: a value altered in the served rows must be flagged as MISMATCH.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SV = path.join(ROOT, 'scripts', 'audits', 'source-verify');
const toUrl = (f: string) => 'file:///' + path.join(SV, f).replace(/\\/g, '/');

function run(code: string, env: Record<string, string> = {}): any {
  const prelude = `import * as U from ${JSON.stringify(toUrl('lib/backends/urban.mjs'))};
import * as C from ${JSON.stringify(toUrl('lib/compare.mjs'))};
const FIX = JSON.parse(process.env.FIX || '{}');
const GEO = { placeByName: new Map(Object.entries(FIX.places || {})), zipSet: new Set(FIX.zips || []) };
const ctx = U.buildContext({ geo: GEO, fetchRows: async (route) => (FIX.routes && FIX.routes[route] !== undefined ? { status: 'ok', rows: FIX.routes[route] } : { status: 'nf', rows: [] }) });
const cell = (o, id, level, gid, race, year) => { const m = o.cells.get(id); return m ? m.get([level, gid, race, year].join('|')) ?? null : null; };`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, FIX: JSON.stringify(FIXTURE), ...env }, maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Fixture: three schools in two districts, two collections (2020, 2021 identical but for one count).
//  S1 Adams county 31001, city Adams (a place), ZIP 68301 (a ZCTA), rural locale 42, level primary, enrollment 200
//  S2 Adams county 31001, city Adams, ZIP 68301, suburb locale 21, level high, enrollment 150
//  S3 county 31002, city Nowhere (no place), ZIP 99999 (not a ZCTA), status 3 (open, added), level 2, enrollment 80, lunch code invalid
//  S9 is in the enrollment file but not in the directory (counted nowhere)
// ---------------------------------------------------------------------------------------------------------------------------------------------
const dirRow = (o: any) => ({ year: 2020, fips: 31, school_status: 1, virtual: 0, title_i_schoolwide: 1, ...o });
const DIR2020 = [
  dirRow({ ncessch: 'S1', leaid: 'L1', county_code: '31001', city_location: 'ADAMS', zip_location: '68301', school_level: 1, enrollment: 200, free_or_reduced_price_lunch: 100, free_lunch: 60, direct_certification: 20, urban_centric_locale: 42 }),
  dirRow({ ncessch: 'S2', leaid: 'L1', county_code: '31001', city_location: 'Adams', zip_location: '68301', school_level: 3, enrollment: 150, free_or_reduced_price_lunch: 50, free_lunch: 30, direct_certification: null, urban_centric_locale: 21 }),
  dirRow({ ncessch: 'S3', leaid: 'L2', county_code: '31002', city_location: 'Nowhere', zip_location: '99999', school_status: 3, school_level: 2, enrollment: 80, free_or_reduced_price_lunch: -1, free_lunch: -1, direct_certification: -1, urban_centric_locale: 43 }),
];
const enr = (ncessch: string, race: number, enrollment: number, extra: object = {}) => ({ ncessch, race, enrollment, sex: 99, grade: 99, ...extra });
const ENR2020 = [
  enr('S1', 99, 200), enr('S1', 1, 150), enr('S1', 2, 30), enr('S1', 3, 20),
  enr('S2', 99, 150), enr('S2', 1, 100), enr('S2', 2, 50),
  enr('S3', 99, 80), enr('S3', 1, 60), enr('S3', 2, -1), enr('S3', 3, 20),
  enr('S9', 99, 999), enr('S9', 1, 999),
];
const ENR2021 = ENR2020.map((r) => (r.ncessch === 'S1' && r.race === 99 ? { ...r, enrollment: 210 } : r));
const sx = (ncessch: string, race: number, sex: number, enrollment: number) => ({ ncessch, race, sex, enrollment, grade: 99 });
const SEX2020 = [
  sx('S1', 99, 2, 90), sx('S1', 99, 1, 110), sx('S1', 99, 99, 200), sx('S1', 1, 2, 70), sx('S1', 1, 1, 80), sx('S1', 1, 99, 150),
  sx('S2', 99, 2, 80), sx('S2', 99, 1, 70), sx('S2', 99, 99, 150),
  sx('S3', 99, 2, 40), sx('S3', 99, 1, 40),   // S3 has no total row: the unit total is derived as F + M
];
const gr = (ncessch: string, race: number, grade: number, enrollment: number) => ({ ncessch, race, grade, enrollment, sex: 99 });
const GRADE_PK = [gr('S1', 99, -1, 10), gr('S1', 1, -1, 6)];
const GRADE_K = [gr('S1', 99, 0, 20), gr('S2', 99, 0, 15)];
const GRADE_3 = [gr('S1', 99, 3, 100), gr('S1', 1, 3, 80), gr('S2', 99, 3, 40)];
const MEPS2020 = [{ ncessch: 'S1', meps_poverty_pct: 10 }, { ncessch: 'S2', meps_poverty_pct: 20 }];
const LEA2020 = [
  { leaid: 'L1', lea_name: 'D1', county_code: '31001', city_location: 'Adams', zip_location: '68301', enrollment: 350, english_language_learners: 35, spec_ed_students: 70, urban_centric_locale: 42 },
  { leaid: 'L2', lea_name: 'D2', county_code: '31002', city_location: 'Nowhere', zip_location: '99999', enrollment: 80, english_language_learners: 8, spec_ed_students: null, urban_centric_locale: 43 },
];
const FIN2019 = [{ leaid: 'L1', rev_total: 7000000, rev_fed_total: 700000, rev_state_total: 2100000, rev_local_total: 4200000, exp_total: 6300000, exp_current_elsec_total: 5600000, exp_current_instruction_total: 3500000, outlay_capital_total: 350000, enrollment_fall_responsible: 700 }];
const asm = (ncessch: string, race: number, n: number, lo: number, hi: number, extra: object = {}) => ({ ncessch, race, sex: 99, read_test_num_valid: n, read_test_pct_prof_low: lo, read_test_pct_prof_high: hi, math_test_num_valid: n, math_test_pct_prof_low: lo, math_test_pct_prof_high: hi, ...extra });
const ASSESS2018 = [asm('S1', 2, 60, 40, 50), asm('S2', 2, 50, 60, 70), asm('S1', 1, 5, 10, 20)];
const GRAD2018 = [{ ncessch: 'S1', race: 99, sex: 99, cohort_num: 120, grad_rate_low: 80, grad_rate_high: 90, econ_disadvantaged: 1 }];

const FIXTURE = {
  places: { adams: { city_id: 'City:Adams', place_fips: '3100100', name: 'Adams' } },
  zips: ['68301'],
  routes: {
    'schools/ccd/directory/2020/': DIR2020, 'schools/ccd/directory/2021/': DIR2020.map((s) => ({ ...s, year: 2021 })),
    'schools/ccd/enrollment/2020/grade-99/race/': ENR2020, 'schools/ccd/enrollment/2021/grade-99/race/': ENR2021,
    'schools/ccd/enrollment/2020/grade-99/race/sex/': SEX2020, 'schools/ccd/enrollment/2021/grade-99/race/sex/': SEX2020,
    'schools/ccd/enrollment/2020/grade-pk/race/': GRADE_PK, 'schools/ccd/enrollment/2020/grade-0/race/': GRADE_K, 'schools/ccd/enrollment/2020/grade-3/race/': GRADE_3,
    'schools/meps/2020/': MEPS2020,
    'school-districts/ccd/directory/2020/': LEA2020,
    'school-districts/ccd/directory/2019/': LEA2020.map((l) => ({ ...l, year: 2019 })),
    'school-districts/ccd/finance/2019/': FIN2019,
    'schools/edfacts/assessments/2018/grade-99/race/': ASSESS2018, 'schools/edfacts/assessments/2018/grade-99/sex/': [], 'schools/edfacts/assessments/2018/grade-99/special-populations/': [],
    'schools/ccd/directory/2018/': DIR2020.map((s) => ({ ...s, year: 2018 })),
    'schools/edfacts/grad-rates/2018/': GRAD2018,
  },
};

describe('geography assignment (state / county / place / ZCTA of the school LOCATION)', () => {
  test('a school contributes to state, its county, its matched place (by city name) and its current ZCTA; unmatched place / ZIP are skipped', () => {
    const r = run(`console.log(JSON.stringify([U.targetsOf(GEO, FIX.routes['schools/ccd/directory/2020/'][0]), U.targetsOf(GEO, FIX.routes['schools/ccd/directory/2020/'][2])]))`);
    expect(r[0].map((t: any) => `${t[0]}:${t[1]}`)).toEqual(['state:31', 'county:31001', 'place:City:Adams', 'zcta:68301']);
    expect(r[1].map((t: any) => `${t[0]}:${t[1]}`)).toEqual(['state:31', 'county:31002']);
  });
});

describe('enrollment by race and its share (ccd_enrollment_students / ccd_enrollment_share)', () => {
  const o = (code: string) => run(`const o = await U.deriveOrigin(ctx, { years: [2020], families: ['enroll'] }); console.log(JSON.stringify(${code}))`);
  test('counts are sums over schools located in the unit; a negative code is missing, never zero', () => {
    const r = o(`[cell(o,'ccd_enrollment_students','state','31','all',2020), cell(o,'ccd_enrollment_students','state','31','white',2020), cell(o,'ccd_enrollment_students','county','31001','black',2020), cell(o,'ccd_enrollment_students','county','31002','black',2020), cell(o,'ccd_enrollment_students','place','City:Adams','all',2020), cell(o,'ccd_enrollment_students','zcta','68301','white',2020)]`);
    expect(r.map((c: any) => c && c.value)).toEqual([430, 310, 80, null, 350, 250]);   // S9 (no directory row) is not counted; S3 black is -1 so county 31002 has no black estimate
  });
  test('the share is 100 x race / all, rounded to two decimals, and is suppressed (low_n) under 100 students', () => {
    const r = o(`[cell(o,'ccd_enrollment_share','state','31','white',2020), cell(o,'ccd_enrollment_share','county','31002','white',2020), cell(o,'ccd_enrollment_share','county','31001','all',2020)]`);
    expect(r[0]).toMatchObject({ value: 72.09, suppressed: false, num: 310, den: 430 });
    expect(r[1]).toMatchObject({ value: 75, suppressed: true, reason: 'low_n', den: 80 });   // the unsuppressed value is kept so a served suppression can be recognised as the documented rule
    expect(r[2]).toMatchObject({ value: 100, suppressed: false });
  });
});

describe('planted errors are flagged against the origin', () => {
  const verify = (servedRows: any[], id: string, level: string, year: number, decimals: number | null = 0, years = [2020], families = ['enroll']) => run(`
    const o = await U.deriveOrigin(ctx, { years: ${JSON.stringify(years)}, families: ${JSON.stringify(families)} });
    const rec = { cells: [], unv: [], cell(x) { this.cells.push(x); }, unverifiableCell(x) { this.unv.push(x); }, noteOrigin() {} };
    U.compareLevelYear({ level: ${JSON.stringify(level)}, year: ${JSON.stringify(String(year))}, served: new Map([[${JSON.stringify(id)}, ${JSON.stringify(servedRows)}]]), origin: o, meta: new Map([[${JSON.stringify(id)}, { decimals: ${decimals} }]]), rec });
    console.log(JSON.stringify({ cells: rec.cells.map((c) => ({ gid: c.gid, race: c.race, status: c.res.status, sub: c.res.sub, origin: c.origin.value })), unv: rec.unv.map((c) => ({ gid: c.served.gid, reason: c.reason })) }));`);
  const row = (gid: string, race: string, value: number | null, extra: object = {}) => ({ gid, race, value, s: 0, why: null, moe: null, ...extra });

  test('a served count equal to the sum of the school counts is verified (TRANSFORM_EXPLAINED); one altered by 1 is a MISMATCH', () => {
    const r = verify([row('31001', 'white', 250), row('31001', 'black', 81)], 'ccd_enrollment_students', 'county', 2020);
    expect(r.cells.map((c: any) => c.status)).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH']);
    expect(r.cells[1]).toMatchObject({ sub: 'value_differs', origin: 80 });
  });
  test('a served share is a TRANSFORM_EXPLAINED within the served rounding, and a planted 5-point error is a MISMATCH', () => {
    const r = verify([row('31', 'white', 72.09), row('31', 'black', 25), row('31', 'hispanic', 9.3)], 'ccd_enrollment_share', 'state', 2020, 1);
    expect(r.cells.map((c: any) => c.status)).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH', 'TRANSFORM_EXPLAINED']);   // black = 80/430 = 18.60 (served 25); hispanic 40/430 = 9.30
  });
  test('a share hidden under the documented low_n rule is SUPPRESSED_BY_POLICY (rule reproduced), not a mismatch and not verified', () => {
    const r = verify([row('31002', 'white', null, { s: 2, why: 'low_n' })], 'ccd_enrollment_share', 'county', 2020, 1);
    expect(r.cells[0]).toMatchObject({ status: 'SUPPRESSED_BY_POLICY', sub: 'rule_reproduced' });
  });
  test('a served value with no origin estimate is a MISMATCH; a served null with no origin estimate is NULL_CONFIRMED', () => {
    const r = verify([row('31002', 'black', 5), row('31002', 'black', null)], 'ccd_enrollment_students', 'county', 2020);
    expect(r.cells.map((c: any) => c.status)).toEqual(['MISMATCH', 'NULL_CONFIRMED']);
  });
  test('a cell of a year the origin did not answer is UNVERIFIABLE origin_not_published, never a pass', () => {
    const r = verify([row('31', 'all', 1)], 'ccd_enrollment_students', 'state', 2019, 0, [2019]);
    expect(r.unv).toEqual([{ gid: '31', reason: 'origin_not_published' }]);
  });
});

describe('female / male students, female share and its 3-collection pooling', () => {
  const o = (code: string) => run(`const o = await U.deriveOrigin(ctx, { years: [2020, 2021], families: ['sex'] }); console.log(JSON.stringify(${code}))`);
  test('F / M counts and the female share (total derived as F + M when the total row is absent)', () => {
    const r = o(`[cell(o,'nea_edu_ccd_female_students','county','31001','all',2020), cell(o,'nea_edu_ccd_male_students','county','31001','all',2020), cell(o,'nea_edu_ccd_female_share','county','31001','all',2020), cell(o,'nea_edu_ccd_female_students','county','31001','white',2020), cell(o,'nea_edu_ccd_female_share','county','31002','all',2020)]`);
    expect(r.map((c: any) => c && c.value)).toEqual([170, 180, 48.57, 70, 50]);
    expect(r[2]).toMatchObject({ num: 170, den: 350 });
    expect(r[4]).toMatchObject({ num: 40, den: 80, suppressed: true, reason: 'low_n' });
  });
  test('the pooled share sums numerators and denominators over the window (never averages percentages) and needs two or more collections', () => {
    const r = o(`[cell(o,'nea_edu_ccd_female_share_pooled3yr','county','31001','all',2020), cell(o,'nea_edu_ccd_female_share_pooled3yr','county','31001','all',2021)]`);
    expect(r[0]).toBeNull();                  // a single collection is not a pooled window
    expect(r[1]).toMatchObject({ value: 48.57, num: 340, den: 700 });
  });
  test('planted error: a female count altered by 1 is a MISMATCH', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2020], families: ['sex'] });
      const rec = { cells: [], unv: [], cell(x) { this.cells.push(x); }, unverifiableCell(x) { this.unv.push(x); }, noteOrigin() {} };
      U.compareLevelYear({ level: 'county', year: '2020', served: new Map([['nea_edu_ccd_female_students', [{ gid: '31001', race: 'all', value: 171, s: 0, why: null, moe: null }]]]), origin: o, meta: new Map(), rec });
      console.log(JSON.stringify(rec.cells.map((c) => c.res.status)))`);
    expect(r).toEqual(['MISMATCH']);
  });
});

describe('grade bands by race', () => {
  test('pre-K, kindergarten and grades 1-5 are summed per band; a race with no students in any grade gets no band row', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2020], families: ['grade'] });
      console.log(JSON.stringify([cell(o,'nea_edu_ccd_prek_students','county','31001','all',2020), cell(o,'nea_edu_ccd_kindergarten_students','county','31001','all',2020), cell(o,'nea_edu_ccd_grades1_5_students','county','31001','all',2020), cell(o,'nea_edu_ccd_grades1_5_students','county','31001','white',2020), cell(o,'nea_edu_ccd_grades6_8_students','county','31001','all',2020), cell(o,'nea_edu_ccd_prek_students','county','31001','black',2020)]))`);
    expect(r.map((c: any) => c && c.value)).toEqual([10, 35, 140, 80, null, null]);
  });
});

describe('school counts, free / reduced-price lunch, direct certification (school directory)', () => {
  const o = (code: string) => run(`const o = await U.deriveOrigin(ctx, { years: [2020], families: ['dir'] }); console.log(JSON.stringify(${code}))`);
  test('open schools by level (status 1, 3, 4, 5, 8), Title I schoolwide and virtual flags', () => {
    const r = o(`['nea_edu_ccd_schools_count','nea_edu_ccd_schools_primary_count','nea_edu_ccd_schools_middle_count','nea_edu_ccd_schools_high_count','nea_edu_ccd_schools_other_level_count','nea_edu_ccd_schools_title1_schoolwide_count','nea_edu_ccd_schools_virtual_count'].map((id) => cell(o,id,'state','31','all',2020)?.value)`);
    expect(r).toEqual([3, 1, 1, 1, 0, 3, 0]);
  });
  test('lunch counts use reporting schools only; the share is suppressed under 100 students or when reporting schools hold under half of enrollment', () => {
    const r = o(`[cell(o,'nea_edu_ccd_frpl_students','state','31','all',2020), cell(o,'nea_edu_ccd_frpl_share','state','31','all',2020), cell(o,'nea_edu_ccd_direct_cert_students','state','31','all',2020), cell(o,'nea_edu_ccd_direct_cert_share','state','31','all',2020), cell(o,'nea_edu_ccd_free_lunch_students','county','31002','all',2020)]`);
    expect(r[0]).toMatchObject({ value: 150, low: true });
    expect(r[1]).toMatchObject({ value: 42.86, num: 150, den: 350, suppressed: false });
    expect(r[2]).toMatchObject({ value: 20 });
    expect(r[3]).toMatchObject({ value: 10, suppressed: true, reason: 'low_coverage' });
    expect(r[4]).toBeNull();   // the only school in 31002 has an invalid lunch code
  });
  test('MEPS poverty share is the enrollment-weighted mean of the school estimates', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2020], families: ['meps'] }); console.log(JSON.stringify(cell(o,'nea_edu_ccd_meps_poverty_share','state','31','all',2020)))`);
    expect(r).toMatchObject({ value: 14.29, den: 350 });
  });
});

describe('district-level counts (LEA directory)', () => {
  test('English learner and IDEA counts and shares are located by the district office; a district without the field is left out', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2020], families: ['lea'] });
      console.log(JSON.stringify([cell(o,'nea_edu_ccd_lea_ell_students','county','31001','all',2020), cell(o,'nea_edu_ccd_lea_ell_share','county','31001','all',2020), cell(o,'nea_edu_ccd_lea_ell_share','county','31002','all',2020), cell(o,'nea_edu_ccd_lea_idea_students','state','31','all',2020), cell(o,'nea_edu_ccd_lea_idea_students','county','31002','all',2020)]))`);
    expect(r[0]).toMatchObject({ value: 35 });
    expect(r[1]).toMatchObject({ value: 10, suppressed: false });
    expect(r[2]).toMatchObject({ suppressed: true, reason: 'low_n' });
    expect(r[3]).toMatchObject({ value: 70 });
    expect(r[4]).toBeNull();
  });
});

describe('F-33 finance (origin NCES flat file; Urban finance endpoint is a MIRROR, tagged)', () => {
  test('per-pupil and share values are derived from the Urban finance rows and carry the mirror tag; the unit is dollars', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2019], families: ['f33'] });
      console.log(JSON.stringify([cell(o,'nea_edu_ccd_fin_revenue_per_pupil','county','31001','all',2019), cell(o,'nea_edu_ccd_fin_revenue_total_usd','state','31','all',2019), cell(o,'nea_edu_ccd_fin_revenue_fed_share','state','31','all',2019), cell(o,'nea_edu_ccd_fin_revenue_state_share','state','31','all',2019)]))`);
    expect(r[0]).toMatchObject({ value: 10000, mirror: true });
    expect(r[1]).toMatchObject({ value: 7000000, mirror: true });
    expect(r[2]).toMatchObject({ value: 10, mirror: true });
    expect(r[3]).toMatchObject({ value: 30 });
  });
  test('a mirror-checked cell is verified but its sub-reason carries the mirror tag, and a planted error is still a MISMATCH', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2019], families: ['f33'] });
      const rec = { cells: [], unv: [], cell(x) { this.cells.push(x); }, unverifiableCell(x) { this.unv.push(x); }, noteOrigin() {} };
      U.compareLevelYear({ level: 'state', year: '2019', served: new Map([['nea_edu_ccd_fin_revenue_total_usd', [{ gid: '31', race: 'all', value: 7000000, s: 0 }]], ['nea_edu_ccd_fin_revenue_per_pupil', [{ gid: '31', race: 'all', value: 10100, s: 0 }]]]), origin: o, meta: new Map(), rec });
      console.log(JSON.stringify(rec.cells.map((c) => [c.res.status, c.res.sub])))`);
    expect(r).toEqual([['TRANSFORM_EXPLAINED', 'mirror:sum_of_district_values'], ['MISMATCH', 'value_differs']]);
  });
});

describe('EDFacts proficiency and graduation (ranges pooled as sum of n x bound / sum of n, midpoint published)', () => {
  test('assessment: a county pools its schools, publishes the midpoint when the range is 20 points or narrower, and writes the exact tested count', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2018], families: ['edfacts'] });
      console.log(JSON.stringify([cell(o,'nea_edu_edfacts_read_prof_pct','county','31001','black',2018), cell(o,'nea_edu_edfacts_read_tested_count','county','31001','black',2018), cell(o,'nea_edu_edfacts_math_prof_pct','county','31001','white',2018), cell(o,'nea_edu_edfacts_read_tested_count','county','31001','white',2018)]))`);
    expect(r[0]).toMatchObject({ value: 54.09, den: 110 });
    expect(r[1]).toMatchObject({ value: 110 });
    expect(r[2]).toMatchObject({ suppressed: true, reason: 'low_n' });   // 5 students tested: under 100 (suppressed) and under 10 (the pipeline does not write the row at all)
    expect(r[3]).toBeNull();
  });
  test('graduation: a subgroup row is a share of the 4-year cohort, midpoint of the school range', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2018], families: ['edfacts'] }); console.log(JSON.stringify(cell(o,'nea_edu_edfacts_acgr_pct_sg_econ_disadvantaged','state','31','all',2018)))`);
    expect(r).toMatchObject({ value: 85, den: 120 });
  });
  test('planted error: a proficiency midpoint altered by 3 points is a MISMATCH', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2018], families: ['edfacts'] });
      const rec = { cells: [], unv: [], cell(x) { this.cells.push(x); }, unverifiableCell(x) { this.unv.push(x); }, noteOrigin() {} };
      U.compareLevelYear({ level: 'county', year: '2018', served: new Map([['nea_edu_edfacts_read_prof_pct', [{ gid: '31001', race: 'black', value: 57.09, s: 0 }, { gid: '31001', race: 'black', value: 54.09, s: 0 }]]]), origin: o, meta: new Map(), rec });
      console.log(JSON.stringify(rec.cells.map((c) => c.res.status)))`);
    expect(r).toEqual(['MISMATCH', 'TRANSFORM_EXPLAINED']);
  });
});

describe('enrollment by NCES locale group (rural_ccd_enrollment_*)', () => {
  test('county x locale group x race sums of school counts; a group a county does not have gets no row', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2020], families: ['locale'] });
      console.log(JSON.stringify([cell(o,'rural_ccd_enrollment_rural','county','31001','all',2020), cell(o,'rural_ccd_enrollment_suburb','county','31001','all',2020), cell(o,'rural_ccd_enrollment_town','county','31001','all',2020), cell(o,'rural_ccd_enrollment_rural','county','31002','white',2020)]))`);
    expect(r.map((c: any) => c && c.value)).toEqual([200, 150, null, 60]);
  });
});

describe('mirror bound for FTE series whose origin is an NCES bulk file (Urban truncates FTE to whole numbers)', () => {
  test('a served FTE sum is consistent when it lies in [sum of truncated values, that sum + number of schools)', () => {
    const r = run(`console.log(JSON.stringify([U.fteBound(100, 100.99, 4), U.fteBound(100, 103.9, 4), U.fteBound(100, 99.5, 4), U.fteBound(100, 104, 4)]))`);
    expect(r).toEqual([true, true, false, false]);   // 104 is not below 100 + 4 schools
  });
});

describe('SAIPE school districts (Census API is the origin) and statuses that are not a pass', () => {
  const saipeCtx = `const ctx2 = U.buildContext({ geo: GEO, fetchRows: async () => ({ status: 'nf', rows: [] }), fetchSaipeRows: async (y) => (y === 2020 ? { status: 'ok', rows: [{ LEAID: '00002', SAEPOV5_17V_PT: '300', SAEPOV5_17RV_PT: '30' }, { LEAID: '00003', SAEPOV5_17V_PT: '700', SAEPOV5_17RV_PT: '90' }, { LEAID: '00004', SAEPOV5_17V_PT: '-1', SAEPOV5_17RV_PT: '5' }] } : { status: 'missing', rows: [] }) });`;
  test('the state value is the sum over districts with both fields valid; the share is 100 x poverty / children', () => {
    const r = run(`${saipeCtx} const o = await U.deriveOrigin(ctx2, { years: [2020], families: ['saipe'] });
      console.log(JSON.stringify(['nea_edu_ccd_saipe_children_5_17_count','nea_edu_ccd_saipe_poverty_5_17_count','nea_edu_ccd_saipe_poverty_5_17_share'].map((id) => cell(o,id,'state','31','all',2020).value)))`);
    expect(r).toEqual([1000, 120, 12]);
  });
  test('planted error: a SAIPE count altered by 10 is a MISMATCH', () => {
    const r = run(`${saipeCtx} const o = await U.deriveOrigin(ctx2, { years: [2020], families: ['saipe'] });
      const rec = { cells: [], unv: [], cell(x) { this.cells.push(x); }, unverifiableCell(x) { this.unv.push(x); }, noteOrigin() {} };
      U.compareLevelYear({ level: 'state', year: '2020', served: new Map([['nea_edu_ccd_saipe_children_5_17_count', [{ gid: '31', race: 'all', value: 1010, s: 0 }]]]), origin: o, meta: new Map(), rec });
      console.log(JSON.stringify(rec.cells.map((c) => c.res.status)))`);
    expect(r).toEqual(['MISMATCH']);
  });
  test('an offline cache miss makes the cell UNVERIFIABLE cache_miss_offline (never a pass, never a mismatch)', () => {
    const r = run(`${saipeCtx} const o = await U.deriveOrigin(ctx2, { years: [2021], families: ['saipe'] });
      const rec = { cells: [], unv: [], cell(x) { this.cells.push(x); }, unverifiableCell(x) { this.unv.push(x); }, noteOrigin() {} };
      U.compareLevelYear({ level: 'state', year: '2021', served: new Map([['nea_edu_ccd_saipe_children_5_17_count', [{ gid: '31', race: 'all', value: 1, s: 0 }]]]), origin: o, meta: new Map(), rec });
      console.log(JSON.stringify([rec.cells.length, rec.unv.map((c) => c.reason)]))`);
    expect(r).toEqual([0, ['cache_miss_offline']]);
  });
  test('an FTE series (origin: NCES staff file) stays UNVERIFIABLE bulk_file_not_api; only its consistency bound is counted', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2020], families: ['dir'] });
      const rec = { cells: [], unv: [], cell(x) { this.cells.push(x); }, unverifiableCell(x) { this.unv.push(x); }, noteOrigin() {} };
      U.compareLevelYear({ level: 'county', year: '2020', served: new Map([['nea_edu_ccd_teachers_fte', [{ gid: '31001', race: 'all', value: 40, s: 0 }]]]), origin: o, meta: new Map(), rec });
      console.log(JSON.stringify([rec.cells.length, rec.unv.map((c) => c.reason), U.DETAIL.fte.consistent + U.DETAIL.fte.outside + U.DETAIL.fte.no_origin]))`);
    expect(r).toEqual([0, ['bulk_file_not_api'], 1]);
  });
});

describe('rules that came out of the first full run', () => {
  test('the CCD pooled windows start at the 2010 collection (the generators read 2010 onward), even when the API also answers 2009', () => {
    const r = run(`const routes = { ...FIX.routes, 'schools/ccd/directory/2009/': FIX.routes['schools/ccd/directory/2020/'], 'schools/ccd/enrollment/2009/grade-99/race/sex/': FIX.routes['schools/ccd/enrollment/2020/grade-99/race/sex/'] };
      const ctx3 = U.buildContext({ geo: GEO, fetchRows: async (route) => (routes[route] !== undefined ? { status: 'ok', rows: routes[route] } : { status: 'nf', rows: [] }) });
      const o = await U.deriveOrigin(ctx3, { years: [2009, 2020, 2021], families: ['sex'] });
      console.log(JSON.stringify([cell(o,'nea_edu_ccd_female_share_pooled3yr','county','31001','all',2021), cell(o,'nea_edu_ccd_female_students','county','31001','all',2009)]))`);
    expect(r[0]).toMatchObject({ num: 340, den: 700 });   // 2020 + 2021 only
    expect(r[1]).toBeNull();
  });
  test('Python round-half-even at the second decimal is reproduced for the exact ties of the EDFacts range midpoints', () => {
    const r = run(`console.log(JSON.stringify([U.py2(60.125), U.py2(60.375), U.py2(74.625), U.py2(12.345), U.py2(54.0909), U.py2(0.5), U.py2(99.875)]))`);
    expect(r).toEqual([60.12, 60.38, 74.62, 12.35, 54.09, 0.5, 99.88]);   // 60.125 -> 60.12 (even), 60.375 -> 60.38, 74.625 -> 74.62, 99.875 -> 99.88; 12.345 is not an exact tie in binary and rounds to 12.35 like Python
  });
});

describe('reverse check: origin cells that no served row accounts for', () => {
  test('unserved origin cells (a value the pipeline would publish) are counted per series; suppressed origin cells are not expected to be served', () => {
    const r = run(`const o = await U.deriveOrigin(ctx, { years: [2020], families: ['enroll'] });
      const rec = { cells: [], unv: [], cell(x) { this.cells.push(x); }, unverifiableCell(x) { this.unv.push(x); }, noteOrigin() {} };
      U.compareLevelYear({ level: 'county', year: '2020', served: new Map([['ccd_enrollment_students', [{ gid: '31001', race: 'all', value: 350, s: 0 }]]]), origin: o, meta: new Map(), rec });
      const u = U.unservedOrigin(o, ['ccd_enrollment_students', 'ccd_enrollment_share']);
      console.log(JSON.stringify({ students: u.ccd_enrollment_students, share: u.ccd_enrollment_share }))`);
    // students: 5 units (state, 31001, 31002, Adams place, 68301) x races present = 4 + 4 + 3 + 4 + 4 = 19 cells, 1 served -> 18 unserved
    expect(r.students).toEqual({ expected: 19, served: 1, unserved: 18 });
    // share cells of units under 100 students (31002: 3 cells) are suppressed by the rule and are not expected in the tree
    expect(r.share.expected).toBe(16);
  });
});

describe('breadcrumb recipes (Wave 1A contract): every Urban series declares how its cells are re-derived', () => {
  const recipes = () => run(`const R = await import(${JSON.stringify(toUrl('lib/urban-recipe.mjs'))});
    const V = await import('file:///' + ${JSON.stringify(path.join(ROOT, 'scripts', 'data-pull', '_shared', 'recipe-core.mjs').replace(/\\/g, '/'))});
    const ids = ['ccd_enrollment_students', 'nea_edu_ccd_female_share_pooled3yr', 'nea_edu_ccd_frpl_share', 'nea_edu_ccd_meps_poverty_share', 'nea_edu_ccd_lea_ell_share', 'nea_edu_ccd_fin_revenue_per_pupil', 'nea_edu_edfacts_read_prof_pct', 'nea_edu_edfacts_acgr_cohort_count', 'rural_ccd_enrollment_rural', 'nea_edu_ccd_saipe_poverty_5_17_share', 'nea_edu_ccd_teachers_fte'];
    console.log(JSON.stringify(ids.map((id) => { const s = R.urbanSpec(id, { decimals: 1, kind: /share|_pct/.test(id) ? 'share' : 'count' }); if (!s.recipe) return { id, backend: s.backend, recipe: null }; return { id, backend: s.backend, errors: V.validateRecipe(V.defineRecipe({ series_id: id, ...s.recipe })) && [], transform: s.recipe.transform.id, template: s.recipe.request.template }; })))`);
  test('the recipe of every Urban family validates against the contract, is key-free, and names its transform', () => {
    const r = recipes();
    const byId = Object.fromEntries(r.map((x: any) => [x.id, x]));
    for (const x of r.filter((y: any) => y.recipe !== null)) { expect(x.backend).toBe('urban'); expect(x.template).not.toMatch(/key=|userid=/i); }
    expect(byId['ccd_enrollment_students'].transform).toBe('sum_of_lines');
    expect(byId['nea_edu_ccd_frpl_share'].transform).toBe('share_pct');
    expect(byId['nea_edu_ccd_fin_revenue_per_pupil'].transform).toBe('ratio');
    expect(byId['nea_edu_edfacts_read_prof_pct'].transform).toBe('other');
    expect(byId['nea_edu_ccd_saipe_poverty_5_17_share'].template).toContain('api.census.gov');
  });
  test('an FTE series (origin: NCES staff file, not an API) has no recipe and no backend: it is exempt as bulk_file_not_api', () => {
    const x = recipes().find((y: any) => y.id === 'nea_edu_ccd_teachers_fte');
    expect(x).toEqual({ id: 'nea_edu_ccd_teachers_fte', backend: null, recipe: null });
  });
});

describe('cache and offline reproduction', () => {
  test('a live fetch against a loopback server pages through `next`, the credential-free request is cached, and an offline run reproduces the same rows', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'urban-sv-'));
    const code = `
      import http from 'node:http';
      const pages = { '/api/v1/schools/ccd/directory/2020/': (host) => ({ count: 3, next: 'http://' + host + '/api/v1/schools/ccd/directory/2020/?fips=31&per_page=2&page=2', results: [{ ncessch: 'S1' }, { ncessch: 'S2' }] }) };
      const srv = http.createServer((req, res) => { const u = new URL(req.url, 'http://x'); const p = u.searchParams.get('page'); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(p === '2' ? { count: 3, next: null, results: [{ ncessch: 'S3' }] } : pages[u.pathname](req.headers.host))); });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      const base = 'http://127.0.0.1:' + srv.address().port + '/api/v1';
      const live = await U.fetchUrbanRows('schools/ccd/directory/2020/', { base, vintage: '2020' });
      const C2 = await import(${JSON.stringify(toUrl('lib/cache.mjs'))}); C2.setOffline(true);
      const off = await U.fetchUrbanRows('schools/ccd/directory/2020/', { base, vintage: '2020' });
      srv.close();
      console.log(JSON.stringify({ live: live.rows.map((r) => r.ncessch), liveStatus: live.status, off: off.rows.map((r) => r.ncessch), offStatus: off.status }));`;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', `import * as U from ${JSON.stringify(toUrl('lib/backends/urban.mjs'))};\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_CACHE: dir, SOURCE_VERIFY_SCRATCH: dir, SOURCE_VERIFY_OFFLINE: '' } });
    const r = JSON.parse(out.trim().split('\n').pop() as string);
    expect(r).toEqual({ live: ['S1', 'S2', 'S3'], liveStatus: 'ok', off: ['S1', 'S2', 'S3'], offStatus: 'ok' });
    const cached = fs.readdirSync(path.join(dir, 'urban')).flatMap((v) => fs.readdirSync(path.join(dir, 'urban', v)));
    expect(cached.length).toBe(2);   // one file per page; no credential is involved with this keyless API
  });
});
