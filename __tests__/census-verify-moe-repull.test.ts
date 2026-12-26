/**
 * census-verify moe re-pull: fixtures only (no network, no API key). Checks the pieces the staged moe files depend on:
 * the proportion margin of error, the keeper clones with the White-alone override, the source-row level/race derivation,
 * and, when the staged files exist in the shared notes folder, their structural invariants.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'scripts', 'audits', 'census-verify');
const url = (p: string) => 'file:///' + p.replace(/\\/g, '/');

function run(code: string): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', maxBuffer: 1 << 26 });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

describe('moe re-pull building blocks', () => {
  test('evaluate(): a share carries the Census proportion MOE (handbook formula) and its numerator and denominator', () => {
    const r = run(`import { evaluate } from ${JSON.stringify(url(path.join(DIR, 'lib', 'eval.mjs')))};
const v = { 1: { E: 1000, M: 100 }, 2: { E: 200, M: 40 } };
console.log(JSON.stringify(evaluate({ kind: 'rate', num: [2], den: [1] }, v)));`);
    expect(r.value).toBeCloseTo(20, 6);
    expect(r.num).toBe(200);
    expect(r.den).toBe(1000);
    // 100 * sqrt(40^2 - 0.2^2 * 100^2) / 1000 = 3.4641...
    expect(r.moe).toBeCloseTo(3.4641, 3);
  });

  test('evaluate(): a count sums its lines and the MOE is the root of the summed squares', () => {
    const r = run(`import { evaluate } from ${JSON.stringify(url(path.join(DIR, 'lib', 'eval.mjs')))};
console.log(JSON.stringify(evaluate({ kind: 'count', vars: [1, 2] }, { 1: { E: 10, M: 3 }, 2: { E: 20, M: 4 } })));`);
    expect(r.value).toBe(30);
    expect(r.moe).toBeCloseTo(5, 6);
  });

  test('legacy ids clone their keeper formula (one per legacy id; the acs1 twin is not cloned)', () => {
    const r = run(`import { loadCloneSpecs } from ${JSON.stringify(url(path.join(DIR, 'lib', 'specs.mjs')))};
const base = [
  { id: 'acs_poverty_rate_v2', family: 'econ', table: 'B17001', mode: 'iter', kind: 'rate', num: [2], den: [1], survey: 'acs5' },
  { id: 'acs_poverty_rate_v2', family: 'econ1', table: 'B17001', mode: 'iter', kind: 'rate', num: [2], den: [1], survey: 'acs1' },
  { id: 'acs_median_household_income_v2', family: 'econ', table: 'B19013', mode: 'iter', kind: 'median', var: 1, survey: 'acs5' },
];
const c = loadCloneSpecs(base);
console.log(JSON.stringify(c.map((s) => ({ id: s.id, of: s._cloneOf, survey: s.survey, raceLetters: s.raceLetters || null, cfg: s._config }))));`);
    const pov = r.find((s: any) => s.id === 'poverty_rate');
    expect(pov).toEqual({ id: 'poverty_rate', of: 'acs_poverty_rate_v2', survey: 'acs5', raceLetters: null, cfg: 'moe-clones' });
    expect(r.filter((s: any) => s.id === 'poverty_rate')).toHaveLength(1);   // the acs1 twin is not cloned
  });

  test('source-row level and race derivation (legacy schemas: geo_type/geo_id, raceth_label, NE state id)', () => {
    const r = run(`import { levelOf } from ${JSON.stringify(url(path.join(DIR, 'lib', 'source-rows.mjs')))};
console.log(JSON.stringify([
  levelOf({ geography_id: 'City:Omaha' }), levelOf({ geo_type: 'county', geo_id: '31055' }), levelOf({ geography_id: '31055' }),
  levelOf({ geography_id: '68001' }), levelOf({ geography_id: '31001965400' }), levelOf({ geography_id: 'NE' }), levelOf({ geography_id: '31' }),
]));`);
    expect(r).toEqual(['place', 'county', 'county', 'zcta', 'tract', 'state', 'state']);
  });
});

describe('source-row race derivation (stat-census-11: a row whose race is only in race_name / raceth_label must never become "all")', () => {
  test('race_name, raceth_label, People of color, race codes, unmappable rows', () => {
    const r = run(`import { raceOf } from ${JSON.stringify(url(path.join(DIR, 'lib', 'source-rows.mjs')))};
console.log(JSON.stringify([
  raceOf({ race_name: 'Black/African American', raceth: '02' }), raceOf({ raceth_label: 'People of color', raceth: '07' }), raceOf({ race_name: 'Nebraska State Average', raceth: '00' }),
  raceOf({ raceth_label: 'Latino' }), raceOf({ race_group: 'total' }), raceOf({ race_group: 'aian' }), raceOf({ raceth_label: 'Mixed/other' }), raceOf({ raceth: '00' }), raceOf({ value: 1 }), raceOf({ race_group: 'White alone, not Hispanic' }), raceOf({ race_group: 'Hispanic or Latino' }), raceOf({ race_group: 'All races' }),
]));`);
    expect(r).toEqual(['black', 'people_of_color', 'all', 'hispanic', 'all', 'aian', null, 'all', 'all', 'white', 'hispanic', 'all']);   // 'White alone, not Hispanic' is white, never hispanic
  });
});

describe("'white' reconciliation (legacy files mix two valid definitions; the definition is always recorded)", () => {
  const w = (served: number, H: number | null, A: number | null) => run(`import { whiteDefinition } from ${JSON.stringify(url(path.join(DIR, 'lib', 'white.mjs')))};
console.log(JSON.stringify(whiteDefinition(${served}, { H: ${H}, A: ${A} })));`);
  test('equals H -> H, equals A -> A, both -> H=A, neither -> null (never another letter)', () => {
    expect(w(8.86, 8.86, 8.3)).toBe('H');
    expect(w(8.3, 8.86, 8.3)).toBe('A');
    expect(w(100, 100, 100)).toBe('H=A');
    expect(w(11.4, 8.86, 8.3)).toBeNull();
    expect(w(8.86, null, null)).toBeNull();
  });
  test('compares at the served precision only (a value rounded to the served decimals reconciles, a different value does not)', () => {
    expect(w(8.3, 8.3004, 9)).toBe('H');
    expect(w(8.3, 8.34, 9)).toBe('H');
    expect(w(8.3, 8.36, 9)).toBeNull();
    expect(w(74978, 74978, 74157)).toBe('H');
    expect(w(74978, 74157, 74978)).toBe('A');
  });
  test('run.mjs records the definition on every white cell it stages (white_definition) and stage files carry moe_basis counts', () => {
    const src = fs.readFileSync(path.join(DIR, 'run.mjs'), 'utf8');
    expect(src).toMatch(/whiteDefinition\(first\.value, vals\)/);
    expect(src).toMatch(/white_definition: whiteDef/);
    expect(src).toMatch(/quadrature_approx/);
    const stage = fs.readFileSync(path.join(DIR, 'moe-stage.mjs'), 'utf8');
    expect(stage).toMatch(/moe_basis_counts/);
    expect(stage).toMatch(/white_definition_counts/);
  });
});

describe('staged moe files (only when present in the shared notes folder)', () => {
  const notes = process.env.CENSUS_VERIFY_MOE_DIR
    || 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/moe-repull';
  const dir = path.join(notes, 'moe-repull-v1');
  const have = fs.existsSync(dir);
  (have ? test : test.skip)('every staged row has a unique key, finite value, non-negative moe, and the registration list matches the files', () => {
    const reg = fs.readFileSync(path.join(notes, 'moe-repull-registration.csv'), 'utf8').trim().split('\n').slice(1);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    expect(reg.length).toBe(files.length);
    for (const f of files) {
      const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      expect(j.moe_level).toBe(90);
      const keys = new Set<string>();
      for (const row of j.rows) {
        const k = row.slice(0, 4).join('|');
        expect(keys.has(k)).toBe(false); keys.add(k);
        expect(Number.isFinite(row[4])).toBe(true);
        expect(row[5]).toBeGreaterThanOrEqual(0);
        expect(['published', 'handbook_derived', 'quadrature_approx']).toContain(row[8]);   // every row says how its margin was built
        if (j.fields.indexOf('white_definition') >= 0 && row[3] === 'white') expect(['H', 'A', 'H=A', null]).toContain(row[9]);
      }
    }
  });

  const dir2 = path.join(notes, 'moe-repull-v2');
  (fs.existsSync(dir2) ? test : test.skip)('v2 files (multi-table formulas): unique key incl. measure, finite value, non-negative moe, no quadrature label, every row names its formula basis', () => {
    const files = fs.readdirSync(dir2).filter((f) => f.endsWith('.json'));
    const reg = fs.readFileSync(path.join(notes, 'moe-repull-registration-v2.csv'), 'utf8').trim().split('\n').slice(1);
    expect(reg.length).toBe(files.length);
    for (const f of files) {
      const j = JSON.parse(fs.readFileSync(path.join(dir2, f), 'utf8'));
      expect(j.fields).toContain('measure');
      const keys = new Set<string>();
      for (const row of j.rows) {
        const k = [row[0], row[1], row[2], row[3], row[j.fields.indexOf('measure')]].join('|');
        expect(keys.has(k)).toBe(false); keys.add(k);
        expect(Number.isFinite(row[4])).toBe(true);
        expect(row[5]).toBeGreaterThanOrEqual(0);
        expect(row[8]).toBe('handbook_derived');
      }
    }
  });
  test('v1 holds no quadrature_approx cell any more (the all-race education shares are in v2 with the published B15003 margin)', () => {
    if (!have) return;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      expect(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).moe_basis_counts.quadrature_approx ?? 0).toBe(0);
    }
  });
});
