/**
 * Wave 2B ed-edfacts-nde-osep backend (scripts/audits/source-verify/lib/backends/{edfacts,edf-hrsa,edf-nde}.mjs): the HRSA shortage-area / health-center
 * families and the NDE state-level absence shares. Tiny in-memory fixtures only: no downloaded file, no shard, no network.
 * Each rule has a planted-error test: change one served value and prove the check flags it MISMATCH while the unchanged value passes.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import * as H from ${JSON.stringify(url('edf-hrsa.mjs'))};
import * as N from ${JSON.stringify(url('edf-nde.mjs'))};
import * as E from ${JSON.stringify(url('edfacts.mjs'))};
import { Readable } from 'node:stream';
const cmp = (id, level, year, gid, race, value, expected, decimals = 0, zero = null) => E.compareRow({ r: { id, level, year: String(year), gid, race, value, s: 0, why: null }, expected, decimals, zeroDefault: zero, tag: 't' }).res.status;`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('HRSA designation rules', () => {
  test('date formats and the active-on-December-31 rule (withdrawn without a date uses the last update)', () => {
    const r = run(`const a = (o, d) => H.activeOn(o, d);
      console.log(JSON.stringify({ d1: H.pdate('06/01/2012'), d2: H.pdate('1994-07-05'), d3: H.pdate('2012/06/01'), d4: H.pdate(''),
        inside: a({ start: '06/01/2012', end: '', status: 'Designated', lastUpdate: '' }, '2015-12-31'), before: a({ start: '06/01/2012', end: '', status: 'Designated', lastUpdate: '' }, '2011-12-31'),
        withdrawn: a({ start: '06/01/2012', end: '03/01/2014', status: 'Withdrawn', lastUpdate: '' }, '2014-12-31'),
        noDate: a({ start: '06/01/2012', end: '', status: 'Withdrawn', lastUpdate: '01/31/2014' }, '2013-12-31'), noDateAfter: a({ start: '06/01/2012', end: '', status: 'Withdrawn', lastUpdate: '06/30/2013' }, '2013-12-31'),
        noStart: a({ start: '', end: '', status: 'Designated', lastUpdate: '' }, '2015-12-31') }))`);
    expect(r.d1).toBe('2012-06-01'); expect(r.d2).toBe('1994-07-05'); expect(r.d3).toBe('2012-06-01'); expect(r.d4).toBeNull();
    expect(r.inside).toBe(true); expect(r.before).toBe(false); expect(r.withdrawn).toBe(false);
    expect(r.noDate).toBe(true); expect(r.noDateAfter).toBe(false); expect(r.noStart).toBe(false);
  });

  const fixture = `const counties = new Set(['31001', '31003', '31005']); const zctas = new Set(['68801', '68802']);
    // cols pc: id, status, designation date, last update, withdrawn, county, type, component, score, shortage
    const pc = [['A', 'Designated', '01/15/2010', '', '', '31001', 'Hpsa Geo', 'SCTY', '17', '2.5'], ['A', 'Designated', '01/15/2010', '', '', '31003', 'Hpsa Geo', 'CT', '17', '2.5'],
      ['B', 'Designated', '01/15/2018', '', '', '31001', 'Hpsa Pop', 'SCTY', '12', '1.0'], ['C', 'Withdrawn', '01/15/2010', '', '06/30/2015', '31005', 'Hpsa Geo', 'SCTY', '9', '0.5'],
      ['D', 'Designated', '01/15/2012', '', '', '31099', 'Hpsa Geo', 'SCTY', '20', '4.0'], ['E', 'Proposed For Withdrawal', '03/01/2019', '', '', '31005', 'Hpsa Geo', 'SCTY', '', '3.0']];
    const mua = [['M1', 'Designated', '2011-05-01', '2011-05-01', '', '31001', 'SCTY', '55.5'], ['M2', 'Designated', '2011-05-01', '2011-05-01', '', '31001', 'CT', '48.1'], ['M3', 'Withdrawn', '2011-05-01', '2014-01-01', '', '31005', 'SCTY', '0']];
    const hc = [['H1', 'Active', '31001', '68801-1234'], ['H2', 'Active', '31001', '68801'], ['H3', 'Inactive', '31003', '68802'], ['H4', 'Active', '31005', '68899']];
    const cache = { files: { pc: { rows: pc }, dh: { rows: [] }, mh: { rows: [] }, mua: { rows: mua }, hc: { rows: hc } } };
    const ex = H.expectedHrsa(cache, counties, zctas); const zero = (id) => E.COUNT_LIKE.test(id); const g = (k) => ex.get(k)?.value;`;
  test('county designation counts, whole-county flag, state totals count each designation once, history by December 31', () => {
    const r = run(`${fixture}
      console.log(JSON.stringify({ c1: g('nea_prov_hpsa_pc_designations_count|county|2026|31001|all'), c3: g('nea_prov_hpsa_pc_designations_count|county|2026|31003|all'), c5: g('nea_prov_hpsa_pc_designations_count|county|2026|31005|all'), state2026: g('nea_prov_hpsa_pc_designations_count|state|2026|31|all'),
        state2014: g('nea_prov_hpsa_pc_designations_count|state|2014|31|all'), c2014: g('nea_prov_hpsa_pc_designations_count|county|2014|31005|all'), c2016: g('nea_prov_hpsa_pc_designations_count|county|2016|31005|all'),
        whole1: g('nea_prov_hpsa_pc_whole_county|county|2026|31001|all'), whole3: g('nea_prov_hpsa_pc_whole_county|county|2026|31003|all'), score: g('nea_prov_hpsa_pc_max_score|county|2026|31001|all'), noScore: ex.has('nea_prov_hpsa_pc_max_score|county|2026|31005|all'), fte: g('nea_prov_hpsa_pc_shortage_fte|state|2026|31|all'),
        mua: g('nea_prov_mua_designations_count|county|2026|31001|all'), muaWhole: g('nea_prov_mua_whole_county|county|2026|31001|all'), imu: g('nea_prov_mua_lowest_imu_score|county|2026|31001|all'), muaHist: g('nea_prov_mua_designations_count|county|2012|31005|all'), muaHist2: g('nea_prov_mua_designations_count|county|2014|31005|all'),
        hcState: g('nea_prov_fac_health_center_sites_count|state|2026|31|all'), hcCounty: g('nea_prov_fac_health_center_sites_count|county|2026|31001|all'), hcZip: g('nea_prov_fac_health_center_sites_count|zcta|2026|68801|all') }))`);
    expect([r.c1, r.c3, r.c5, r.state2026]).toEqual([2, 1, 1, 4]);
    expect([r.state2014, r.c2014, r.c2016]).toEqual([3, 1, 0]);
    expect([r.whole1, r.whole3, r.score, r.noScore, r.fte]).toEqual([1, 0, 17, false, 10.5]);
    expect([r.mua, r.muaWhole, r.imu, r.muaHist, r.muaHist2]).toEqual([2, 1, 48.1, 1, 0]);
    expect([r.hcState, r.hcCounty, r.hcZip]).toEqual([3, 2, 2]);
  });
  test('planted errors: a changed count, flag or score is a MISMATCH; the unchanged value passes; a count in a county with no designation is 0', () => {
    const r = run(`${fixture}
      console.log(JSON.stringify({ ok: [cmp('nea_prov_hpsa_pc_designations_count','county',2026,'31001','all',2,ex,0,zero), cmp('nea_prov_hpsa_pc_whole_county','county',2026,'31005','all',1,ex,0,zero), cmp('nea_prov_hpsa_pc_max_score','county',2026,'31001','all',17,ex,0,zero),
          cmp('nea_prov_hpsa_pc_shortage_fte','state',2026,'31','all',10.5,ex,4,zero), cmp('nea_prov_hpsa_dh_designations_count','county',2026,'31001','all',0,ex,0,zero), cmp('nea_prov_fac_health_center_sites_count','zcta',2026,'68802','all',0,ex,0,zero)],
        bad: [cmp('nea_prov_hpsa_pc_designations_count','county',2026,'31001','all',3,ex,0,zero), cmp('nea_prov_hpsa_pc_whole_county','county',2026,'31003','all',1,ex,0,zero), cmp('nea_prov_hpsa_pc_max_score','county',2026,'31001','all',18,ex,0,zero),
          cmp('nea_prov_hpsa_pc_shortage_fte','state',2026,'31','all',10.6,ex,4,zero), cmp('nea_prov_hpsa_pc_max_score','county',2026,'31005','all',9,ex,0,zero), cmp('nea_prov_fac_health_center_sites_count','state',2026,'31','all',4,ex,0,zero)] }))`);
    expect(r.ok.every((s: string) => s === 'TRANSFORM_EXPLAINED')).toBe(true);
    expect(r.bad.every((s: string) => s === 'MISMATCH')).toBe(true);
  });
});

describe('NDE absence workbook, state level', () => {
  const hdr = ['RACE/ETHNICITY', 'MEMBERSHIP', 'STUDENTS WITH MORE THAN 10 DAYS TOTAL ABSENCES', '%', 'STUDENTS WITH MORE THAN 15 DAYS TOTAL ABSENCES', '%', 'STUDENTS WITH MORE THAN 20 DAYS TOTAL ABSENCES', '%', 'STUDENTS CHRONICALLY ABSENT', '%'];
  const sheet = JSON.stringify([
    ['STATEWIDE SUMMARY'], hdr,
    ['WHITE', 1000, 400, 0.4, 200, 0.2, 100, 0.1, 150, 0.15], ['BLACK OR AFRICAN AMERICAN', 80, 50, 0.6, 30, 0.3, 20, 0.2, 10, 0.1], ['HISPANIC', 500, '*', null, 100, 0.2, 90, 0.18, 600, 1.2],
    ['TOTAL', 1580, 700, 0.44, 330, 0.2, 210, 0.13, 760, 0.48],
    ['GENDER', 'MEMBERSHIP', 'x', 'x', 'x', 'x', 'x', 'x', 'STUDENTS CHRONICALLY ABSENT', '%'], ['FEMALE', 800, 300, 0.4, 150, 0.2, 90, 0.1, 100, 0.12], ['TOTAL', 1580, 700, 0, 330, 0, 210, 0, 760, 0],
    ['INDICATORS', 'MEMBERSHIP', 'x', 'x', 'x', 'x', 'x', 'x', 'STUDENTS CHRONICALLY ABSENT', '%'], ['LEP', 300, 150, 0.5, 90, 0.3, 60, 0.2, 90, 0.3],
    ['POVERTY = Y STUDENTS ONLY'], hdr, ['WHITE', 100, 500, 5, 400, 4, 300, 3, 200, 2]]);
  test('share = published count / membership; masked (*), count above membership and membership under 100 are not published; the poverty-only block is ignored', () => {
    const r = run(`const rows = ${sheet}; const ex = N.expectedState(rows, 2022);
      const g = (k) => ex.get(k)?.value;
      console.log(JSON.stringify({ w10: g('nea_edu_nde_absent_gt10_days_pct|state|2022|31|white'), w20: g('nea_edu_nde_absent_gt20_days_pct|state|2022|31|white'), wc: g('nea_edu_nde_chronic_absent_pct|state|2022|31|white'), all: g('nea_edu_nde_chronic_absent_pct|state|2022|31|all'),
        lowN: ex.has('nea_edu_nde_absent_gt10_days_pct|state|2022|31|black'), masked: ex.has('nea_edu_nde_absent_gt10_days_pct|state|2022|31|hispanic'), over: ex.has('nea_edu_nde_chronic_absent_pct|state|2022|31|hispanic'),
        sg: g('nea_edu_nde_chronic_absent_pct_sg_female|state|2022|31|all'), noSg10: ex.has('nea_edu_nde_absent_gt10_days_pct_sg_female|state|2022|31|all'), el: g('nea_edu_nde_absent_gt20_days_pct_sg_english_learner|state|2022|31|all'), keys: ex.size }))`);
    expect(r.w10).toBeCloseTo(40, 10); expect(r.w20).toBeCloseTo(10, 10); expect(r.wc).toBeCloseTo(15, 10); expect(r.all).toBeCloseTo(100 * 760 / 1580, 10);
    expect(r.lowN).toBe(false); expect(r.masked).toBe(false); expect(r.over).toBe(false);
    expect(r.sg).toBeCloseTo(12.5, 10); expect(r.noSg10).toBe(false); expect(r.el).toBeCloseTo(20, 10);
  });
  test('planted error: a share off by one point is flagged, the published one passes; a share served where the origin withholds it is flagged', () => {
    const r = run(`const rows = ${sheet}; const ex = N.expectedState(rows, 2022);
      console.log(JSON.stringify({ ok: cmp('nea_edu_nde_absent_gt10_days_pct','state',2022,'31','white',40,ex,4), off: cmp('nea_edu_nde_absent_gt10_days_pct','state',2022,'31','white',41,ex,4),
        masked: cmp('nea_edu_nde_absent_gt10_days_pct','state',2022,'31','hispanic',40,ex,4), lowN: cmp('nea_edu_nde_absent_gt10_days_pct','state',2022,'31','black',62.5,ex,4) }))`);
    expect(r.ok).toBe('TRANSFORM_EXPLAINED'); expect(r.off).toBe('MISMATCH'); expect(r.masked).toBe('MISMATCH'); expect(r.lowN).toBe('MISMATCH');
  });
  test('xlsx reader: shared strings, numbers and a formula string are read from a tiny in-memory workbook', () => {
    const r = run(`import zlib from 'node:zlib'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
      // minimal stored-zip writer (test fixture only)
      const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = t[(x ^ v) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
      const files = { 'xl/workbook.xml': '<workbook><sheets><sheet name="SUMMARY" sheetId="1" r:id="rId1"/></sheets></workbook>', 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        'xl/sharedStrings.xml': '<sst><si><t>WHITE</t></si><si><t>A &amp; B</t></si></sst>', 'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>1000</v></c><c r="D1" t="str"><f>x</f><v>*</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c></row></sheetData></worksheet>' };
      const parts = []; const cd = []; let off = 0;
      for (const [n, s] of Object.entries(files)) { const nb = Buffer.from(n), d = Buffer.from(s); const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(nb.length, 26);
        parts.push(h, nb, d); const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc(d), 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42); cd.push(c, nb); off += 30 + nb.length + d.length; }
      const cdb = Buffer.concat(cd); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cdb.length, 12); e.writeUInt32LE(off, 16);
      const f = path.join(os.tmpdir(), 'nea-fixture-' + process.pid + '.xlsx'); fs.writeFileSync(f, Buffer.concat([...parts, cdb, e]));
      const s = N.readFirstSheet(f); fs.unlinkSync(f); console.log(JSON.stringify(s.SUMMARY))`);
    expect(r).toEqual([['WHITE', 1000, null, '*'], ['A & B']]);
  });
});
