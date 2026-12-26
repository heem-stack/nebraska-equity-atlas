/**
 * topic-demographics: ACS arithmetic, label-path resolution, suppression rules and spec integrity. Fixtures only (no network, no API key).
 * The pull modules are ES modules, exercised in a child `node` process like the other .mjs-script tests.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const DEM = path.join(ROOT, 'scripts', 'data-pull', 'demographics');
const url = (...p: string[]) => JSON.stringify('file:///' + path.join(DEM, ...p).replace(/\\/g, '/'));

function run(code: string): any {
  const prelude = `import * as E from ${url('lib', 'acs_engine.mjs')};\nimport { norm } from ${url('lib', 'labels.mjs')};\nimport { SPECS } from ${url('specs', 'acs_specs.mjs')};`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('ACS arithmetic (Handbook ch. 8)', () => {
  test('sum of estimates uses root-sum-of-squares with ONE zero-estimate MOE (the largest)', () => {
    const r = run(`const v = {1:{E:100,M:5},2:{E:0,M:10},3:{E:0,M:12},4:{E:0,M:9}}; console.log(JSON.stringify(E.sumComp(v,[1,2,3,4])));`);
    expect(r.e).toBe(100);
    expect(r.m).toBeCloseTo(Math.sqrt(5 ** 2 + 12 ** 2), 6);
  });
  test('a controlled estimate (no published MOE) yields no MOE rather than a false 0', () => {
    const r = run(`const v = {1:{E:100,M:null},2:{E:50,M:4}}; console.log(JSON.stringify(E.sumComp(v,[1,2])));`);
    expect(r.e).toBe(150);
    expect(r.m).toBeNull();
  });
  test('proportion MOE: p = 75/150, MOEs 10 and 14 -> 4.76 points', () => {
    const r = run(`const v={1:{E:75,M:10},2:{E:150,M:14}}; console.log(JSON.stringify(E.evalSpec('rate',{nums:[1],dens:[2],denMinus:[]},v)));`);
    expect(r.value).toBeCloseTo(50, 6);
    expect(r.moe).toBeCloseTo((100 * Math.sqrt(100 - 0.25 * 196)) / 150, 6);
    expect(r.num).toBe(75); expect(r.den).toBe(150);
  });
  test('proportion with a negative radicand uses the ratio formula (plus sign)', () => {
    const r = run(`const v={1:{E:90,M:2},2:{E:100,M:30}}; console.log(JSON.stringify(E.evalSpec('rate',{nums:[1],dens:[2],denMinus:[]},v)));`);
    const p = 0.9; expect(r.moe).toBeCloseTo((100 * Math.sqrt(4 + p * p * 900)) / 100, 6);
  });
  test('ratio (numerator not a subset): dependency ratio per 100', () => {
    const r = run(`const v={1:{E:60,M:6},2:{E:200,M:10}}; console.log(JSON.stringify(E.evalSpec('ratio',{nums:[1],dens:[2],denMinus:[]},v)));`);
    expect(r.value).toBeCloseTo(30, 6);
    expect(r.moe).toBeCloseTo((100 * Math.sqrt(36 + 0.09 * 100)) / 200, 6);
  });
  test('zero denominator is flagged, never divided', () => {
    const r = run(`const v={1:{E:0,M:5},2:{E:0,M:5}}; console.log(JSON.stringify(E.evalSpec('rate',{nums:[1],dens:[2],denMinus:[]},v)));`);
    expect(r.zeroDen).toBe(true);
  });
  test('median of 0 or null is no-data and top-coded annotation is detected', () => {
    expect(run(`console.log(JSON.stringify(E.evalSpec('median',{nums:[1]},{1:{E:0,M:1}})));`)).toBeNull();
    const r = run(`console.log(JSON.stringify(E.evalSpec('median',{nums:[1]},{1:{E:2000,M:null,EA:'2,000+'}})));`);
    expect(r.coded).toBe('top_coded');
  });
});

describe('suppression rules', () => {
  test('rates with denominator under 100 are low_n; 100 and over are kept', () => {
    expect(run(`console.log(JSON.stringify(E.suppressionFor('rate',{den:99,value:5,moe:1}))); `)).toBe('low_n');
    expect(run(`console.log(JSON.stringify(E.suppressionFor('rate',{den:100,value:5,moe:1}))); `)).toBeNull();
  });
  test('medians with CV above 40% are high_moe; coded medians are suppressed with their code', () => {
    expect(run(`console.log(JSON.stringify(E.suppressionFor('median',{value:30,moe:30}))); `)).toBe('high_moe');
    expect(run(`console.log(JSON.stringify(E.suppressionFor('median',{value:30,moe:5,coded:'bottom_coded'}))); `)).toBe('bottom_coded');
  });
  test('counts are never suppressed by the engine (a zero count keeps its MOE)', () => {
    expect(run(`console.log(JSON.stringify(E.suppressionFor('count',{value:0,moe:11}))); `)).toBeNull();
  });
});

describe('label-path resolution', () => {
  test('norm() strips Estimate!! and trailing colons per segment', () => {
    expect(run(`console.log(JSON.stringify(norm('Estimate!!Total:!!Family households:!!Married-couple family')));`)).toBe('Total!!Family households!!Married-couple family');
  });
  test('resolve() takes the first alternative present in the vintage and returns null when a line is missing', () => {
    const r = run(`const lay={byPath:new Map([['Total!!A',1],['Total!!B old',2]])};
      console.log(JSON.stringify({ ok: E.resolve(lay,[['Total!!B new','Total!!B old'],'Total!!A']), missing: E.resolve(lay,['Total!!Z']) }));`);
    expect(r.ok).toEqual([2, 1]);
    expect(r.missing).toBeNull();
  });
});

describe('spec integrity', () => {
  const specs = run(`console.log(JSON.stringify(SPECS.map(s=>({id:s.id,label:s.label,table:s.table,kind:s.kind,race:s.raceGroup||null,basis:s.race_basis||null,iter:!!s.iter,unit:s.unit}))));`);
  test('(id, race group) is unique and every spec names a table and a kind', () => {
    const keys = specs.map((s: any) => s.id + '|' + (s.race ?? ''));
    expect(new Set(keys).size).toBe(keys.length);
    for (const s of specs) { expect(s.table).toMatch(/^[BC]\d{5}$/); expect(['rate', 'ratio', 'count', 'median']).toContain(s.kind); }
  });
  test('labels are unique per id and ids are not reused by existing measures of other domains', () => {
    const lab = new Map<string, string>();
    for (const s of specs) { if (lab.has(s.id)) expect(lab.get(s.id)).toBe(s.label); lab.set(s.id, s.label); }
    expect(new Set([...lab.values()]).size).toBe(lab.size);
    for (const banned of ['acs5_b11001_married_couple_family_pct', 'acs5_b11001_living_alone_pct', 'acs5_b05003_foreign_born_rate', 'acs5_b16005_limited_english_rate', 'acs5_c21001_veteran_rate'])
      expect(lab.has(banned)).toBe(false);
  });
  test('race-basis honesty: overlapping alone-or-in-combination groups and non-Hispanic partition carry their own basis; iteration specs never emit White-alone-incl-Hispanic', () => {
    const aoic = specs.filter((s: any) => s.id.startsWith('acs5_b02_population_alone_or_in_combination'));
    expect(aoic.length).toBeGreaterThan(0);
    for (const s of aoic) expect(s.basis).toBe('alone_or_in_combination');
    for (const s of specs.filter((x: any) => x.table === 'B03002')) expect(s.basis).toBe('nonhispanic_all');
    const eng = run(`console.log(JSON.stringify({ out: E.OUT_LETTERS, sum: E.SUM_LETTERS, white: E.LETTERS.H.group, hisp: E.LETTERS.I.group }));`);
    expect(eng.out).not.toContain('A');
    expect(eng.sum).toContain('A');
    expect(eng.white).toBe('white'); expect(eng.hisp).toBe('hispanic');
  });
  test('tract boundary vintage tags follow the ACS vintage', () => {
    expect(run(`console.log(JSON.stringify([2009,2012,2019,2020,2024].map(E.tractBoundaries)));`)).toEqual(['2000', '2010', '2010', '2020', '2020']);
  });
});
