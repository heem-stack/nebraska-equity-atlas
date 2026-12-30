/**
 * Wave 2B IPEDS backend (scripts/audits/source-verify/lib/backends/ipeds.mjs).
 * Offline fixtures only: tiny in-memory csv texts (and one tiny stored zip written to a temp folder), no shards, no network, no key.
 * Planted-error tests: a served value is changed on purpose and the check must flag it; the unchanged value must pass.
 * The module is an ES module, so it runs in a child `node` (same approach as source-verify-wave2b-lodes-qcew.test.ts).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const MOD = 'file:///' + path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends', 'ipeds.mjs').replace(/\\/g, '/');

function run(code: string): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

// ---- fixtures: csv texts keyed by IPEDS file name ----
const HD_HEAD = 'UNITID,INSTNM,CITY,STABBR,ZIP,COUNTYCD';
const HD2020 = [HD_HEAD, '100,Omaha College,Omaha,NE,68102-1234,31055', '200,Lincoln College,Lincoln,NE,68508,31109', '300,Ohio College,Dayton,OH,45401,39113'].join('\n');
const HD2021 = [HD_HEAD, '100,Omaha College,Omaha,NE,68102,31055', '200,Lincoln College,Lincoln,NE,68508,31109', '400,Tribal College,Macy,NE,68039,39113'].join('\n');
const HD2019 = [HD_HEAD, '400,Tribal College,Macy,NE,68039,31173'].join('\n');
const EF_HEAD = 'UNITID,EFALEVEL,EFTOTLT,EFWHITT,EFBKAAT,EFHISPT,EFASIAT,EFAIANT,EFNHPIT,EF2MORT,EFNRALT,EFUNKNT';
// unit 100 (Omaha): 200 students, 50 Black; unit 200 (Lincoln): 90 students, 9 Black; unit 300 is not a Nebraska institution
const EF2020A = [EF_HEAD, '100,1,200,100,50,20,10,5,1,4,6,4', '200,1,90,60,9,8,4,1,0,2,4,2', '300,1,999,999,0,0,0,0,0,0,0,0', '100,2,150,80,30,15,8,4,1,3,5,4'].join('\n');
const C_HEAD = 'UNITID,CIPCODE,MAJORNUM,AWLEVEL,CTOTALT,CWHITT,CBKAAT,CHISPT,CASIAT,CAIANT,CNHPIT,C2MORT';
// academic-year file C2021_A = awards of 2020-21 = year 2020, institution placed with HD2021 (Tribal College sits in a repaired county)
const C2021_A = [C_HEAD, '100,99,1,5,120,60,30,10,10,5,1,4', '100,99,2,5,50,25,10,5,5,3,1,1', '100,99,1,3,30,10,10,5,3,1,0,1', '400,99,1,5,10,2,1,1,1,4,0,1'].join('\n');
const GR_HEAD = 'UNITID,GRTYPE,GRTOTLT,GRBKAAT,GRWHITT,GRHISPT,GRASIAT,GRAIANT,GRNHPIT,GR2MORT';
const mkGr = (cohort: number, done: number, blackCohort: number, blackDone: number) => [GR_HEAD, `100,2,${cohort},${blackCohort},0,0,0,0,0,0`, `100,3,${done},${blackDone},0,0,0,0,0,0`].join('\n');
const FILES: Record<string, string> = {
  HD2019: HD2019, HD2020: HD2020, HD2021: HD2021,
  EF2020A: EF2020A, C2021_A: C2021_A,
  GR2011: mkGr(200, 100, 40, 10), GR2012: mkGr(100, 60, 30, 9), GR2013: mkGr(100, 70, 20, 5),
};
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);   // the UTF-8 byte order mark the real files carry (read back as latin-1 text)

const PRELUDE = `
import { Readable } from 'node:stream';
import * as I from ${JSON.stringify(MOD)};
const FILES = ${JSON.stringify(FILES)};
const rowsOf = async (name, keep) => (FILES[name] === undefined ? null : I.parseRows(I.linesOf(Readable.from([Buffer.from(FILES[name], 'latin1')])), keep));
const geo = { place: new Map([['omaha', 'City:Omaha'], ['lincoln', 'City:Lincoln']]), zctas: new Set(['68102', '68508']) };
const hdYears = [2019, 2020, 2021];
const { hd, ne, fixes } = await I.loadHd(rowsOf, hdYears);
const place = I.makePlacer(hd, geo);
`;

describe('IPEDS: re-derive served cells from the original files', () => {
  test('numeric cells: blank, ".", "-", -1/-2/-3 are not reported; real numbers (also 0) are', () => {
    const r = run(`import * as I from ${JSON.stringify(MOD)}; console.log(JSON.stringify(['', '.', '-', '-1', '-2', '-3', ' 12 ', '0', '3.5', 'x', '-4'].map(I.num)));`);
    expect(r).toEqual([null, null, null, null, null, null, 12, 0, 3.5, null, -4]);
  });

  test('revised (_rv) member is preferred; BOM header and latin-1 text are read; keep filters units', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipeds-fx-'));
    const entry = (name: string, text: string) => ({ name, data: Buffer.concat([BOM, Buffer.from(text, 'latin1')]) });
    writeStoredZip(path.join(dir, 'EF2020A.zip'), [entry('ef2020a.csv', EF2020A.replace('1,200,', '1,201,')), entry('ef2020a_rv.csv', EF2020A)]);
    const r = run(`import * as I from ${JSON.stringify(MOD)};
      const z = I.zipRowsOf(${JSON.stringify(dir.replace(/\\/g, '/'))}, 'EF2020A', new Set(['100']));
      const rows = []; for await (const x of z.rows) rows.push(x);
      console.log(JSON.stringify({ member: z.member, n: rows.length, tot: rows[0].EFTOTLT, keys: Object.keys(rows[0]).slice(0, 2), missing: I.zipRowsOf(${JSON.stringify(dir.replace(/\\/g, '/'))}, 'EF1999A', null) }));`);
    expect(r.member).toBe('ef2020a_rv.csv'); expect(r.n).toBe(2); expect(r.tot).toBe('200'); expect(r.keys).toEqual(['UNITID', 'EFALEVEL']); expect(r.missing).toBeNull();
  });

  test('placement: county, place (exact name), ZCTA (5 digits of ZIP); non-Nebraska institution excluded; Ohio county code repaired from another year', () => {
    const r = run(`${PRELUDE} console.log(JSON.stringify({ ne: [...ne].sort(), fixes, omaha: place('100', 2020), macy: place('400', 2021) }));`);
    expect(r.ne).toEqual(['100', '200', '400']);
    expect(r.fixes).toEqual([{ year: 2021, unitid: '400', from: '39113', to: '31173', from_year: 2019 }]);
    expect(r.omaha).toEqual([['state', '31'], ['county', '31055'], ['place', 'City:Omaha'], ['zcta', '68102']]);
    expect(r.macy).toEqual([['state', '31'], ['county', '31173']]);
  });

  const EF_RUN = `${PRELUDE}
    const C = await I.buildComponents({ rowsOf, ne, fams: ['EF'] });
    const origin = I.aggregate(C, place);
    const out = [];
    const cell = (id, level, gid, race, value) => { const r = { id, level, gid, year: '2020', race, value, s: 0, why: null }; const d = I.deriveCell({ r, originMap: origin, decimals: id.endsWith('_share') ? 1 : 0 }); out.push({ id, level, gid, race, value, status: d.res.status, sub: d.res.sub, origin: d.origin.value, root: d.diag && d.diag.root_cause }); };
  `;

  test('counts are summed over institutions; a changed served count is a MISMATCH, the unchanged one passes', () => {
    const r = run(`${EF_RUN}
      cell('nea_edu_ipeds_fall_enrollment_all_students', 'state', '31', 'all', 290);
      cell('nea_edu_ipeds_fall_enrollment_all_students', 'state', '31', 'all', 291);
      cell('nea_edu_ipeds_fall_enrollment_all_students', 'county', '31055', 'black', 50);
      cell('nea_edu_ipeds_fall_enrollment_all_students', 'zcta', '68508', 'black', 10);
      cell('nea_edu_ipeds_fall_enrollment_undergraduate_students', 'place', 'City:Omaha', 'all', 150);
      cell('nea_edu_ipeds_fall_enrollment_nonresident_alien_students', 'state', '31', 'all', 10);
      console.log(JSON.stringify(out));`);
    expect(r[0].status).toBe('TRANSFORM_EXPLAINED'); expect(r[0].origin).toBe(290);
    expect(r[1].status).toBe('MISMATCH'); expect(r[1].sub).toBe('value_differs');
    expect(r[2].status).toBe('TRANSFORM_EXPLAINED');
    expect(r[3].status).toBe('MISMATCH'); expect(r[3].origin).toBe(9);   // Lincoln has 9 Black students, the planted value says 10
    expect(r[4].status).toBe('TRANSFORM_EXPLAINED');
    expect(r[5].status).toBe('TRANSFORM_EXPLAINED'); expect(r[5].origin).toBe(10);   // nonresident aliens: 6 + 4
  });

  test('shares are pooled from counts and rounded to 2 decimals; below 100 in the denominator the rule requires suppression', () => {
    const r = run(`${EF_RUN}
      cell('nea_edu_ipeds_fall_enrollment_all_share', 'state', '31', 'black', 20.34);
      cell('nea_edu_ipeds_fall_enrollment_all_share', 'state', '31', 'black', 21.34);
      cell('nea_edu_ipeds_fall_enrollment_all_share', 'county', '31055', 'black', 25);
      cell('nea_edu_ipeds_fall_enrollment_all_share', 'county', '31109', 'black', 10);
      cell('nea_edu_ipeds_fall_enrollment_all_share', 'state', '31', 'aian', 2.07);
      cell('nea_edu_ipeds_fall_enrollment_all_share', 'state', '99', 'black', 5);
      console.log(JSON.stringify(out));`);
    expect(r[0].status).toBe('TRANSFORM_EXPLAINED'); expect(r[0].origin).toBe(20.34);   // 100 * (50 + 9) / (200 + 90) = 20.3448...
    expect(r[1].status).toBe('MISMATCH');
    expect(r[2].status).toBe('TRANSFORM_EXPLAINED');
    expect(r[3].status).toBe('MISMATCH'); expect(r[3].root).toBe('served_value_where_denominator_below_100');   // Lincoln denominator 90 < 100
    expect(r[4].status).toBe('TRANSFORM_EXPLAINED');
    expect(r[5].status).toBe('MISMATCH'); expect(r[5].root).toBe('no_origin_institution_data_for_cell');
  });

  test('academic-year files use the START year and the HD row of the next collection; only first major, CIPCODE 99, are counted', () => {
    const r = run(`${PRELUDE}
      const C = await I.buildComponents({ rowsOf, ne, fams: ['C'] });
      const origin = I.aggregate(C, place);
      const g = (id, level, gid, year, race) => { const o = origin.get([id, level, gid, year, race].join('|')); return o ? { v: o.value, n: o.num, d: o.den } : null; };
      console.log(JSON.stringify({
        bach: g('nea_edu_ipeds_completions_bachelors_awards', 'state', '31', '2020', 'all'),
        bachBlack: g('nea_edu_ipeds_completions_bachelors_awards', 'state', '31', '2020', 'black'),
        shareTribal: g('nea_edu_ipeds_completions_bachelors_share', 'county', '31173', '2020', 'aian'),
        assoc: g('nea_edu_ipeds_completions_associates_awards', 'county', '31055', '2020', 'all'),
        wrongYear: g('nea_edu_ipeds_completions_bachelors_awards', 'state', '31', '2021', 'all'),
        shareState: g('nea_edu_ipeds_completions_bachelors_share', 'state', '31', '2020', 'black'),
      }));`);
    expect(r.bach).toEqual({ v: 130, n: 130, d: null });      // 120 + 10 (MAJORNUM 2 row and the associate row excluded)
    expect(r.bachBlack.v).toBe(31);
    expect(r.assoc.v).toBe(30);
    expect(r.wrongYear).toBeNull();
    expect(r.shareTribal).toEqual({ v: null, n: 4, d: 10 });   // denominator 10 < 100: suppressed
    expect(r.shareState).toEqual({ v: 23.85, n: 31, d: 130 });   // 100 * 31 / 130
  });

  test('pooled 3-year series sum numerators and denominators of three collections (never average percentages)', () => {
    const r = run(`${PRELUDE}
      const C = await I.buildComponents({ rowsOf, ne, fams: ['GR'] });
      const origin = I.aggregate(C, place);
      const o = (id, y) => origin.get([id, 'state', '31', y, 'black'].join('|'));
      console.log(JSON.stringify({ y2011: o('nea_edu_ipeds_grad_rate_150_all', '2011'), pooled2012: o('nea_edu_ipeds_grad_rate_150_all_pooled3yr', '2012'), pooledFirst: o('nea_edu_ipeds_grad_rate_150_all_pooled3yr', '2011') || null }));`);
    // black cohort 40 + 30 + 20 = 90 (< 100: suppressed), completers 10 + 9 + 5 = 24
    expect(r.pooled2012).toEqual({ num: 24, den: 90, suppressed: true, value: null });
    expect(r.y2011).toEqual({ num: 9, den: 30, suppressed: true, value: null });
    expect(r.pooledFirst).toBeNull();
  });

  test('rounding follows the generator: an exact tie goes to the even last digit (469/800 = 58.625 is written 58.62), other values round normally', () => {
    const r = run(`import * as I from ${JSON.stringify(MOD)}; console.log(JSON.stringify([I.round2(100 * 469 / 800), I.round2(100 * 5 / 160), I.round2(100 * 3 / 160), I.round2(20.3448), I.round2(100 * 1 / 3), I.round2(0.125), I.round2(0.375)]));`);
    expect(r).toEqual([58.62, 3.12, 1.88, 20.34, 33.33, 0.12, 0.38]);
  });

  test('an unknown series id has no measure rule (stays unverifiable), a known one does', () => {
    const r = run(`import * as I from ${JSON.stringify(MOD)}; console.log(JSON.stringify([I.measureOf('education.ipeds_bachelors_share'), I.measureOf('nea_edu_ipeds_fall_enrollment_all_share'), I.measureOf('nea_edu_ipeds_grad_rate_150_all_pooled3yr'), I.measureOf('nea_edu_ipeds_admissions_applicants_pooled3yr'), I.measureOf('nea_edu_ipeds_staff_instructional_by_race_count')]));`);
    expect(r[0]).toBeNull(); expect(r[1]).toEqual({ pooled: false, kind: 'percent', ay: false }); expect(r[2]).toEqual({ pooled: true, kind: 'percent', ay: true });
    expect(r[3]).toBeNull(); expect(r[4]).toEqual({ pooled: false, kind: 'count', ay: false });
  });
});

/** tiny read-only-compatible zip writer (stored members, no compression, crc left 0: the reader under test does not check it) */
function writeStoredZip(file: string, members: { name: string; data: Buffer }[]) {
  const locals: Buffer[] = []; const central: Buffer[] = []; let off = 0;
  for (const m of members) {
    const name = Buffer.from(m.name, 'utf8');
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(m.data.length, 18); lh.writeUInt32LE(m.data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(m.data.length, 20); ch.writeUInt32LE(m.data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, name, m.data); central.push(ch, name); off += 30 + name.length + m.data.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(members.length, 8); end.writeUInt16LE(members.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  fs.writeFileSync(file, Buffer.concat([...locals, cd, end]));
}
