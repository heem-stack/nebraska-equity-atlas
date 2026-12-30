/**
 * Wave 2B ED Civil Rights Data Collection backend (scripts/audits/source-verify/lib/backends/crdc*.mjs).
 * Tiny in-memory fixtures only: no zip, no raw cache, no shards, no network. Each group has a planted-error test: change one served value in a fixture on purpose and
 * prove the check flags it (MISMATCH) while the unchanged value passes. The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import * as C from ${JSON.stringify(url('crdc-core.mjs'))};
import * as D from ${JSON.stringify(url('crdc-disc.mjs'))};
import * as E from ${JSON.stringify(url('crdc-ext.mjs'))};
import * as B from ${JSON.stringify(url('crdc.mjs'))};
import * as L from ${JSON.stringify(url('crdc-legacy.mjs'))};
import * as X from ${JSON.stringify(url('crdc-x12.mjs'))};`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

/** one fixture school: race cells of a prefix; every race gets the same male / female pair unless overridden */
const FIX = `const sch = (cells) => cells;   // plain records: column -> raw text
const units = (k) => [['state', '31'], ['county', k === 'A' || k === 'B' ? '31001' : '31003']];`;

describe('reserve codes and cell parsing (CRDC user guide: negative = unknown, never zero)', () => {
  test('known(): numbers, fractions written as ".5", reserve codes, text and blanks', () => {
    const r = run(`console.log(JSON.stringify(['5', '.5', '0.50', '-9', '-2', '<=2', '', undefined, ' 7 '].map((v) => C.known(v))))`);
    expect(r).toEqual([5, 0.5, 0.5, null, null, null, null, null, 7]);
  });
  test('raceSum(): a reserve code voids the school for that race; the non-binary X column is ignored when -9 and added when known; a skip pattern turns unknown into zero', () => {
    const r = run(`const rec = { P_BL_M: '3', P_BL_F: '-9', P_WH_M: '4', P_WH_F: '1', P_WH_X: '-9', P_HI_M: '2', P_HI_F: '2', P_HI_X: '1' };
      console.log(JSON.stringify([C.raceSum(rec, ['P'], 'BL'), C.raceSum(rec, ['P'], 'WH'), C.raceSum(rec, ['P'], 'HI'), C.raceSum(rec, ['P'], 'HI', { sexes: ['M', 'F'] }), C.raceSum(rec, ['P'], 'BL', { zero: new Set(['P']) }), C.raceSum(rec, ['P'], 'AM')]))`);
    expect(r).toEqual([null, 5, 5, 4, 3, null]);
  });
  test('condMet(): string indicators and numeric instance counts, year-restricted rules', () => {
    const r = run(`const rec = { IND: 'No', CNT: '0', NEG: '-9' };
      console.log(JSON.stringify([C.condMet(rec, ['IND', 'No']), C.condMet(rec, ['CNT', 0]), C.condMet(rec, ['NEG', 0]), C.condMet(rec, ['NEG', '-9']), C.condMet(rec, ['CNT', 0, [2024]], 2021), C.condMet(rec, ['MISSING', 0])]))`);
    expect(r).toEqual([true, true, false, true, false, false]);
  });
  test('schoolKey(): COMBOKEY, else LEAID + SCHID (the 2015-16 file writes COMBOKEY in scientific notation)', () => {
    const r = run(`console.log(JSON.stringify([C.schoolKey({ COMBOKEY: '310000200191' }), C.schoolKey({ COMBOKEY: '3.1E+11', LEAID: '3100002', SCHID: '191' }), C.schoolKey({ NCESSCH: '310000200191' }), C.schoolKey({ LEAID: 'x', SCHID: '1' })]))`);
    expect(r).toEqual(['310000200191', '3100002' + '00191', '310000200191', null]);
  });
});

describe('discipline family: aggregation, all-race, skip patterns, retention', () => {
  const SPEC = `const spec = { prefixes: ['SCH_DISCWODIS_ISS', 'SCH_DISCWDIS_ISS_IDEA'] };`;
  test('count = sum over schools with a known count AND a known enrollment of the race; a reserve code leaves that school out of numerator and denominator', () => {
    const r = run(`${FIX}${SPEC}
      const mk = (bl, wh) => ({ SCH_DISCWODIS_ISS_BL_M: bl, SCH_DISCWODIS_ISS_BL_F: bl, SCH_DISCWDIS_ISS_IDEA_BL_M: '0', SCH_DISCWDIS_ISS_IDEA_BL_F: '0', SCH_DISCWODIS_ISS_WH_M: wh, SCH_DISCWODIS_ISS_WH_F: '0', SCH_DISCWDIS_ISS_IDEA_WH_M: '0', SCH_DISCWDIS_ISS_IDEA_WH_F: '0' });
      const en = (bl, wh) => ({ SCH_ENR_BL_M: bl, SCH_ENR_BL_F: bl, SCH_ENR_WH_M: wh, SCH_ENR_WH_F: wh });
      const data = new Map([['A', mk('2', '1')], ['B', mk('-9', '3')], ['C', mk('1', '1')]]);
      const enr = new Map([['A', en('50', '60')], ['B', en('40', '70')], ['C', en('30', '-9')]]);
      const x = D.discCore({ spec, year: 2018, data, enr, unitsFor: units });
      const g = (k) => x.agg.get(k);
      console.log(JSON.stringify({ stBL: g('state|31|black'), stWH: g('state|31|white'), ctyBL: g('county|31001|black'), c3BL: g('county|31003|black'), all: g('state|31|all') }))`);
    expect(r.stBL).toEqual([6, 160, 2]);        // schools A (2+2) and C (1+1); B (-9) is out of both numerator and denominator
    expect(r.stWH).toEqual([4, 260, 2]);        // A (1) and B (3); C has no known white enrollment
    expect(r.ctyBL).toEqual([4, 100, 1]);       // only A is in county 31001 with a known black cell
    expect(r.c3BL).toEqual([2, 60, 1]);
    expect(r.all).toEqual([10, 420, 0]);        // 'all' pools the known race cells (black 6 of 160 + white 4 of 260); schools are counted per race, not for 'all'
  });
  test('skip pattern: a school whose own instance count is 0 has its -9 race cells counted as 0 students; a school with the indicator itself -9 stays unknown', () => {
    const r = run(`${FIX}
      const spec = { prefixes: ['SCH_DISCWODIS_SINGOOS'], zero: { SCH_DISCWODIS_SINGOOS: [['SCH_OOSINSTANCES_WODIS', 0]] } };
      const row = (inst, v) => ({ SCH_OOSINSTANCES_WODIS: inst, SCH_DISCWODIS_SINGOOS_BL_M: v, SCH_DISCWODIS_SINGOOS_BL_F: v });
      const en = { SCH_ENR_BL_M: '20', SCH_ENR_BL_F: '20' };
      const data = new Map([['A', row('0', '-9')], ['B', row('-9', '-9')], ['C', row('3', '2')]]);
      const enr = new Map([['A', en], ['B', en], ['C', en]]);
      const x = D.discCore({ spec, year: 2024, data, enr, unitsFor: units });
      console.log(JSON.stringify(x.agg.get('state|31|black')))`);
    expect(r).toEqual([4, 80, 2]);   // A counts 0 of 40 (instance count 0), B (instance count itself unknown) is out, C counts 2 + 2 = 4 of 40
  });
  test('retention: unknown grade cells are skipped, a school with a grade indicator Yes/No and every cell unknown counts 0 retained and stays in the denominator', () => {
    const r = run(`${FIX}
      const spec = D.DISC.retention;
      const en = { SCH_ENR_BL_M: '30', SCH_ENR_BL_F: '30' };
      const data = new Map([
        ['A', { SCH_RET_G01_IND: 'Yes', SCH_RET_G01_BL_M: '2', SCH_RET_G01_BL_F: '1', SCH_RET_G02_IND: 'No', SCH_RET_G02_BL_M: '-9', SCH_RET_G02_BL_F: '-9' }],
        ['B', { SCH_RET_G01_IND: 'No', SCH_RET_G01_BL_M: '-9', SCH_RET_G01_BL_F: '-9' }],
        ['C', { SCH_RET_G01_IND: '-9', SCH_RET_G01_BL_M: '-9', SCH_RET_G01_BL_F: '-9' }]]);
      const enr = new Map([['A', en], ['B', en], ['C', en]]);
      const x = D.discCore({ spec, year: 2018, data, enr, unitsFor: units });
      console.log(JSON.stringify(x.agg.get('state|31|black')))`);
    expect(r).toEqual([3, 120, 2]);   // A retained 3 of 60, B counts 0 of 60 (offered the grade, retained nobody), C (indicator -9) is unknown and out
  });
  test('discValue(): count truncates, denominator under 100 is hidden low_n, a share above 100 is hidden high_moe', () => {
    const r = run(`console.log(JSON.stringify([D.discValue([7, 150], 'count'), D.discValue([7, 99], 'pct'), D.discValue([0, 0], 'pct'), D.discValue([160, 150], 'pct'), D.discValue([3, 120], 'pct'), D.discValue(undefined, 'pct')]))`);
    expect(r[0].value).toBe(7);
    expect(r[1]).toMatchObject({ value: null, hidden: 'low_n' });
    expect(r[2]).toMatchObject({ value: null, hidden: 'zero_population' });
    expect(r[3]).toMatchObject({ value: null, hidden: 'high_moe' });
    expect(r[4].value).toBeCloseTo(2.5, 10);
    expect(r[5]).toBeNull();
  });
});

describe('planted errors: a changed served value is flagged, the unchanged one passes', () => {
  const J = (served: number | null, derived: string, kind: 'count' | 'pct', extra = '') => `B.judge({ r: { value: ${served}, s: ${extra.includes('hidden') ? 1 : 0}, why: ${extra.includes('hidden') ? "'low_n'" : 'null'} }, derived: ${derived}, kind: ${JSON.stringify(kind)}, decimals: ${kind === 'pct' ? 2 : 0} })`;
  test('count: served equals the school sum -> verified; served + 1 -> MISMATCH', () => {
    const r = run(`const d = D.discValue([123, 900], 'count');
      const ok = ${J(123, 'd', 'count')}; const bad = ${J(124, 'd', 'count')};
      console.log(JSON.stringify([ok.res.status, bad.res.status, bad.res.sub]))`);
    expect(r[0]).toBe('TRANSFORM_EXPLAINED');
    expect(r[1]).toBe('MISMATCH');
  });
  test('percent: 100 x 7 / 150 = 4.67 passes; 4.68 and 467 are flagged', () => {
    const r = run(`const d = D.discValue([7, 150], 'pct');
      console.log(JSON.stringify([${J(4.67, 'd', 'pct')}.res.status, ${J(4.68, 'd', 'pct')}.res.status, ${J(467, 'd', 'pct')}.res.status, ${J(467, 'd', 'pct')}.res.sub]))`);
    expect(r[0]).toBe('TRANSFORM_EXPLAINED');
    expect(r[1]).toBe('MISMATCH');
    expect(r[2]).toBe('MISMATCH');
    expect(r[3]).toBe('served_is_100x_origin');
  });
  test('the denominator-under-100 rule: a hidden cell is SUPPRESSED_BY_POLICY (never verified); a number served anyway is a MISMATCH', () => {
    const r = run(`const d = D.discValue([3, 80], 'pct');
      const hid = ${J(null, 'd', 'pct', 'hidden')}; const shown = ${J(3.75, 'd', 'pct')};
      console.log(JSON.stringify([hid.res.status, hid.res.sub, shown.res.status, shown.why]))`);
    expect(r[0]).toBe('SUPPRESSED_BY_POLICY');
    expect(r[1]).toBe('rule_reproduced');
    expect(r[2]).toBe('MISMATCH');
    expect(r[3]).toBe('low_n_rule_but_value_served');
  });
  test('a value for a unit the origin has no school cell for is a MISMATCH (no origin estimate)', () => {
    const r = run(`const x = ${J(5, 'null', 'count')}; console.log(JSON.stringify([x.res.status, x.res.sub, x.why]))`);
    expect(r).toEqual(['MISMATCH', 'value_without_origin_estimate', 'no_school_cell_in_origin_for_unit']);
  });
  test('FTE sums are judged unrounded: 87.25 served as 87.2 (round-half-even) passes, 87.3 passes, 87.4 is flagged', () => {
    const r = run(`const d = { value: 87.25, num: 87.25, den: 14 };
      const j = (v) => B.judge({ r: { value: v, s: 0, why: null }, derived: d, kind: 'count', decimals: 1 }).res.status;
      console.log(JSON.stringify([j(87.2), j(87.3), j(87.4)]))`);
    expect(r).toEqual(['TRANSFORM_EXPLAINED', 'TRANSFORM_EXPLAINED', 'MISMATCH']);
  });
});

describe('extended family: universes, all-race fallback, school-level and student-weighted measures', () => {
  const spec = `E.SPECS.find((s) => s.mid === 'ap_any')`;
  test('universe hs: a school serving no grade 9-12 is out unless it reports a positive count; all-race uses the 7 race cells, else the TOT_ column', () => {
    const r = run(`${FIX}
      const spec = ${spec};
      const R7 = ['HI', 'AM', 'AS', 'HP', 'BL', 'WH', 'TR'];
      const school = (grade, cnt) => { const o = { SCH_GRADE_G09: grade, SCH_GRADE_G10: grade, SCH_GRADE_G11: grade, SCH_GRADE_G12: grade }; for (const R of R7) { for (const s of ['M', 'F']) { o['SCH_APENR_' + R + '_' + s] = cnt; o['SCH_ENR_' + R + '_' + s] = '10'; } } return o; };
      const cols = new Set(Object.keys(school('Yes', '1')));
      const recs = new Map([['A', school('Yes', '1')], ['B', school('No', '0')], ['C', school('No', '2')]]);
      const x = E.extCore({ spec, year: 2018, recs, cols, unitsFor: units });
      console.log(JSON.stringify({ all: x.agg.get('state|31|all'), bl: x.agg.get('state|31|black') }))`);
    expect(r.all).toEqual([14 + 28, 140 + 140, 2]);   // A: 14 of 140; B serves no grade 9-12 and reports no positive count (out); C serves none either but reports positive counts (28 of 140), so it stays
  });
  test('all-race from the TOT_ column when a race cell is a reserve code', () => {
    const r = run(`${FIX}
      const spec = ${spec};
      const o = { SCH_GRADE_G09: 'Yes', TOT_APENR_M: '5', TOT_APENR_F: '4', TOT_ENR_M: '50', TOT_ENR_F: '40' };
      for (const R of ['HI', 'AM', 'AS', 'HP', 'BL', 'WH', 'TR']) for (const s of ['M', 'F']) { o['SCH_APENR_' + R + '_' + s] = R === 'AM' ? '-9' : '1'; o['SCH_ENR_' + R + '_' + s] = '10'; }
      const cols = new Set(Object.keys(o));
      const x = E.extCore({ spec, year: 2018, recs: new Map([['A', o]]), cols, unitsFor: units });
      console.log(JSON.stringify({ all: x.agg.get('state|31|all'), am: x.agg.get('state|31|aian') ?? null, bl: x.agg.get('state|31|black') }))`);
    expect(r.all).toEqual([9, 90, 1]);
    expect(r.am).toBeNull();
    expect(r.bl).toEqual([2, 20, 1]);
  });
  test('school-level FTE: a school with an unknown value is out; extValue keeps the unrounded sum and hides a ratio below a denominator of 100', () => {
    const r = run(`${FIX}
      const spec = E.SPECS.find((s) => s.mid === 'counselors_fte');
      const recs = new Map([['A', { SCH_FTECOUNSELORS: '.5' }], ['B', { SCH_FTECOUNSELORS: '1.25' }], ['C', { SCH_FTECOUNSELORS: '-9' }]]);
      const x = E.extCore({ spec, year: 2022, recs, cols: new Set(['SCH_FTECOUNSELORS']), unitsFor: units });
      const plan = { spec: { ...spec, scale: 100 } };
      console.log(JSON.stringify({ st: x.agg.get('state|31|all'), v: E.extValue(x.agg.get('state|31|all'), plan, 'count') }))`);
    expect(r.st).toEqual([1.75, 2, 2]);
    expect(r.v.value).toBe(1.75);
  });
  test('student-weighted access measure: num = sum(enrollment x school attribute), den = enrollment', () => {
    const r = run(`${FIX}
      const spec = E.SPECS.find((s) => s.mid === 'access_counselor');
      const R7 = ['HI', 'AM', 'AS', 'HP', 'BL', 'WH', 'TR'];
      const school = (fte) => { const o = { SCH_FTECOUNSELORS: fte }; for (const R of R7) for (const s of ['M', 'F']) o['SCH_ENR_' + R + '_' + s] = R === 'BL' ? '10' : '0'; return o; };
      const recs = new Map([['A', school('1')], ['B', school('0')]]);
      const cols = new Set(Object.keys(school('1')));
      const x = E.extCore({ spec, year: 2018, recs, cols, unitsFor: units });
      console.log(JSON.stringify({ bl: x.agg.get('state|31|black') }))`);
    expect(r.bl).toEqual([20, 40, 2]);   // 20 black students attend a school with a counselor of 40 black students
  });
  test('planted error on the extended family: the same cell with its numerator changed is flagged', () => {
    const r = run(`const plan = { spec: E.SPECS.find((s) => s.mid === 'ap_any') };
      const d = E.extValue([20, 400], plan, 'pct');
      const j = (v) => B.judge({ r: { value: v, s: 0, why: null }, derived: d, kind: 'pct', decimals: 1 }).res.status;
      console.log(JSON.stringify([d.value, j(5), j(5.5)]))`);
    expect(r[0]).toBe(5);
    expect(r[1]).toBe('TRANSFORM_EXPLAINED');
    expect(r[2]).toBe('MISMATCH');
  });
});

describe('EDFacts files merged into the CRDC (placement, disability category)', () => {
  test('column specs exist for the 4 placement and 13 category measures and resolve only where the PLC_ / DIS_ columns exist', () => {
    const r = run(`console.log(JSON.stringify([E.SPECS.filter((s) => s.mid.startsWith('idea_placement_')).length, E.SPECS.filter((s) => s.mid.startsWith('idea_category_')).length, E.extPlan('nea_edu_crdc_idea_category_sld_pct')?.kind, E.extPlan('nea_edu_crdc_ps_enrolled_pct'), E.extPlan('nea_edu_crdc_average_teacher_salary_usd')?.kind, E.extPlan('nea_edu_crdc_personnel_spending_usd')?.kind]))`);
    expect(r).toEqual([4, 13, 'pct', null, 'pct', 'cnt']);
  });
});

describe('2011-12 workbook cells are only renamed, never changed', () => {
  test('adapt2012(): <M|F>_<RACE>_7_<SUFFIX> -> X12_<SUFFIX>_<race>_<sex>, TOT cells, grade offering flags; values unchanged', () => {
    const r = run(`const o = X.adapt2012({ M_BLA_7_IN_SCH_SUS_NO_DIS: '3', F_BLA_7_IN_SCH_SUS_NO_DIS: '1', M_HI_PAC_7_ENROL: '2', M_2_OR_MORE_7_ENROL: '5', M_TOT_7_ENROL: '9', PreK: '1', K: '0', G12: '1', LEAID: '3100002' });
      console.log(JSON.stringify(o))`);
    expect(r).toMatchObject({ X12_IN_SCH_SUS_NO_DIS_BL_M: '3', X12_IN_SCH_SUS_NO_DIS_BL_F: '1', X12_ENROL_HP_M: '2', X12_ENROL_TR_M: '5', TOT_X12_ENROL_M: '9', SCH_GRADE_PS: 'Yes', SCH_GRADE_KG: 'No', SCH_GRADE_G12: 'Yes', LEAID: '3100002' });
  });
  test('planted error: a 2011-12 cell changed by one student changes the school sum the engine derives', () => {
    const r = run(`const mk = (v) => X.adapt2012({ M_BLA_7_IN_SCH_SUS_NO_DIS: v, F_BLA_7_IN_SCH_SUS_NO_DIS: '1', M_BLA_7_ENROL: '40', F_BLA_7_ENROL: '40' });
      const run1 = (v) => D.discCore({ spec: { prefixes: ['X12_IN_SCH_SUS_NO_DIS'] }, year: 2012, data: new Map([['A', mk(v)]]), enr: new Map([['A', mk(v)]]), unitsFor: () => [['state', '31']], enrPrefix: 'X12_ENROL' }).agg.get('state|31|black');
      console.log(JSON.stringify([run1('3'), run1('4')]))`);
    expect(r).toEqual([[4, 80, 1], [5, 80, 1]]);
  });
});

describe('legacy fold series (2023-24 state and county): reserve codes are read as 0 by the generator, 4 decimals', () => {
  test('sexSum(): negative and blank cells count 0, non-binary column added; legacyValue(): 100 x num / den, none when den is 0', () => {
    const r = run(`console.log(JSON.stringify([L.sexSum({ P_BL_M: '3', P_BL_F: '-9', P_BL_X: '1' }, 'P_BL'), L.sexSum({ P_BL_M: '', P_BL_F: '2.5' }, 'P_BL'), L.legacyValue([52, 4265]), L.legacyValue([5, 0]), L.legacyValue(undefined)]))`);
    expect(r[0]).toBe(4);
    expect(r[1]).toBe(2.5);
    expect(r[2].value).toBeCloseTo(1.2192262602579134, 12);
    expect(r[3]).toBeNull();
    expect(r[4]).toBeNull();
  });
  test('planted error: 1.2192 served passes at 4 decimals, 1.2193 is flagged', () => {
    const r = run(`const d = L.legacyValue([52, 4265]);
      const j = (v) => B.judge({ r: { value: v, s: 0, why: null }, derived: d, kind: 'pct', decimals: 4 }).res.status;
      console.log(JSON.stringify([j(1.2192), j(1.2193)]))`);
    expect(r).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH']);
  });
});
