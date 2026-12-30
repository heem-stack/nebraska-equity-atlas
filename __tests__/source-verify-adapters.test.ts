/**
 * ACS recipe adapters (scripts/audits/source-verify/lib/recipes): the translation of each generator's own declaration into verifier specs.
 * No network: Python and JS spec modules are only read.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const u = (...p: string[]) => 'file:///' + path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'recipes', ...p).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import * as U from ${JSON.stringify(u('util.mjs'))}; import * as C from ${JSON.stringify(u('civic.mjs'))};
import * as D from ${JSON.stringify(u('disability.mjs'))}; import * as W from ${JSON.stringify(u('workforce.mjs'))}; import * as E from ${JSON.stringify(u('education.mjs'))}; import * as B from ${JSON.stringify(u('econdev.mjs'))};`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('label regex translation (Python generator -> normalised label)', () => {
  test('colons, !! separators, [^!] and 12-months are translated; non-capturing groups survive', () => {
    const r = run(`const t = (rx, label) => new RegExp(U.pyLabelRx(rx).rx, 'i').test(label);
console.log(JSON.stringify({
  a: t('Total:!!Male:!!18 to 34 years:!!With a hearing difficulty', 'Total|Male|18 to 34 years|With a hearing difficulty'),
  b: t('Total:!!(?:Male|Female):!![^!]+:!!With a hearing difficulty', 'Total|Female|65 to 74 years|With a hearing difficulty'),
  c: t('Total:!!Under 18 years:!!With a disability:!!Income in the past 12-months below poverty level', 'Total|Under 18 years|With a disability|Income in the past 12 months below poverty level'),
  d: t('Total:!!Under 18 years:!!With a disability:!!Income in the past 12-months below poverty level', 'Total|Under 18 years|With a disability|Income in the past 12-months below poverty level'),
  wrongSex: t('Total:!!Male:!!18 to 34 years:!!With a hearing difficulty', 'Total|Female|18 to 34 years|With a hearing difficulty'),
  wrongDepth: t('Total:!!Male:!!With a hearing difficulty', 'Total|Male|18 to 34 years|With a hearing difficulty'),
}))`);
    expect(r).toEqual({ a: true, b: true, c: true, d: true, wrongSex: false, wrongDepth: false });
  });

  test('a literal path becomes an anchored regex with escaped punctuation', () => {
    const r = run(`const it = U.pathItem('Total!!Male!!Under 5 years'); const it2 = U.pathItem(['Total!!A (x)', 'Total!!B.']);
console.log(JSON.stringify({ rx: it.rx, ok: new RegExp(it.rx, 'i').test('Total|Male|Under 5 years'), no: new RegExp(it.rx, 'i').test('Total|Male|Under 5 years|x'), p: new RegExp(it2.rx, 'i').test('Total|A (x)') }))`);
    expect(r.ok).toBe(true);
    expect(r.no).toBe(false);
    expect(r.p).toBe(true);
  });
});

describe('civic limited-English household rule', () => {
  test('the numerator regex takes the limited-English leaf in both label wordings and never the "Not a limited English speaking household" line', () => {
    const r = run(`const [b, c] = C.loadCivicSpecs(); const rx = new RegExp(c.num[0].rx, 'i'); const tot = new RegExp(c.den[0].rx, 'i');
console.log(JSON.stringify({ tables: [b.table, c.table], windows: [b.years, c.years],
  lep: rx.test('Total|Spanish|Limited English speaking household'), notLep: rx.test('Total|Spanish|Not a limited English speaking household'),
  old: rx.test('Total|English only|No one 14 and over speaks English only or speaks English "very well"'), parent: rx.test('Total|Spanish'), tot: tot.test('Total'), notTot: tot.test('Total|Spanish') }))`);
    expect(r.tables).toEqual(['B16002', 'C16002']);
    expect(r.windows).toEqual([[2010, 2015], [2016, 2024]]);
    expect(r.lep).toBe(true);
    expect(r.notLep).toBe(false);
    expect(r.old).toBe(true);
    expect(r.parent).toBe(false);
    expect(r.tot).toBe(true);
    expect(r.notTot).toBe(false);
  });
});

describe('generator declarations are read, not copied', () => {
  test('disability: every B18 / C18 series of acs_specs.py is declared with its table, label rules, and the B18135 2017+ window', () => {
    const r = run(`const s = D.loadDisabilitySpecs(); const by = Object.fromEntries(s.map((x) => [x.id, x]));
console.log(JSON.stringify({ n: s.length, tables: [...new Set(s.map((x) => x.table))].sort(), b18135: by['acs5_b18135_uninsured_with_disability_19_64_pct'].years, med: by['acs5_b18140_median_earnings_with_disability'].kind, rate: by['acs5_b18102_hearing_pct'].kind, scale: by['acs5_b18102_hearing_pct'].scale, gen: by['acs5_b18102_hearing_pct']._generator }))`);
    expect(r.n).toBeGreaterThanOrEqual(80);
    expect(r.tables).toEqual(expect.arrayContaining(['B18102', 'B18103', 'B18104', 'B18105', 'B18106', 'B18107', 'B18135', 'B18140', 'C18108', 'C18120', 'C18121', 'C18130', 'C18131']));
    expect(r.b18135).toEqual([2017, 2100]);
    expect(r.med).toBe('median');
    expect(r.rate).toBe('rate');
    expect(r.scale).toBe(100);
    expect(r.gen).toBe('scripts/data-pull/disability/acs_specs.py');
  });

  test('workforce: path selectors keep their exact counts, vintage windows become [min, max], 1-year twins skip B23001', () => {
    const r = run(`const s = W.loadWorkforceSpecs(); const f = (id, mode) => s.find((x) => x.id === id && (!mode || x.mode === mode));
const lowE = f('wf_acs_ftyr_low_earnings_share', 'iter'); const unins = s.filter((x) => x.id === 'wf_acs_employed_uninsured_share');
console.log(JSON.stringify({ n: lowE.num[0].n, den: lowE.den[0].n, path: lowE.num[0].path.length, win: unins.map((x) => x.years), has1: !!f('wf_acs_ftyr_low_earnings_share_1yr', 'iter'), b23001: s.filter((x) => x.table === 'B23001').map((x) => x.id + ':' + x.survey), minDen: lowE.minDen }))`);
    expect(r.n).toBe(20);
    expect(r.den).toBe(2);
    expect(r.path).toBe(4);
    expect(r.win).toEqual(expect.arrayContaining([[2017, 2025], [2012, 2016]]));
    expect(r.has1).toBe(true);
    expect(r.b23001.every((x: string) => x.endsWith(':acs5'))).toBe(true);
    expect(r.minDen).toBe(100);
  });

  test('education: C14007 (2010-2011) and B14007 (2012+) are separate windowed specs of one id; the ACS 1-year catalog is limited to state / county / place', () => {
    const r = run(`const s = await E.loadEducationSpecs(); const g = s.filter((x) => x.id === 'nea_edu_acs_b14007_grades_1_8_students');
const one = s.find((x) => x.id === 'nea_edu_acs1_b15002_associates_rate');
console.log(JSON.stringify({ g: g.map((x) => [x.table, x.years, x.vars]), oneLevels: one.levels, oneSurvey: one.survey, base: !!one.baseMap }))`);
    expect(r.g).toEqual([['C14007', [2010, 2011], [4]], ['B14007', [2012, 2024], [5, 6, 7, 8, 9, 10, 11, 12]]]);
    expect(r.oneLevels).toEqual(['state', 'county', 'place']);
    expect(r.oneSurvey).toBe('acs1');
    expect(r.base).toBe(true);
  });

  test('econ dev: 5-year specs for 2017-2024 over five levels, 1-year specs limited to state / county / place, B28009 race-iterated', () => {
    const r = run(`const s = B.loadEconDevSpecs(); const a = s.find((x) => x.id === 'econdev_acs5_b28005_adults18_64_no_broadband_pct'); const b = s.find((x) => x.id === 'econdev_acs1_b28009_persons_no_computer_pct');
console.log(JSON.stringify({ n: s.length, a: [a.num, a.den, a.years, a.levels || null], b: [b.mode, b.table, b.levels, b.years] }))`);
    expect(r.n).toBe(21);
    expect(r.a).toEqual([[10, 12, 13], [8], [2017, 2024], null]);
    expect(r.b).toEqual(['iter', 'B28009', ['state', 'county', 'place'], [2013, 2024]]);
  });
});
