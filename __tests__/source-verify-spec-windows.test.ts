/**
 * Wave 1A: Wave 1D's specWindows (manifest/spec-overrides.json) registered by lib/spec-windows.mjs and applied in lib/manifest.mjs.
 * B14007 owns 2012-2024 (C14007 2010-2011), B23025 owns 2011-2024 (B23001 2010). Fixtures plus the shipped manifest: no shards, no network, no key.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const u = (...p: string[]) => 'file:///' + path.join(ROOT, ...p).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import * as W from ${JSON.stringify(u('scripts', 'audits', 'source-verify', 'lib', 'spec-windows.mjs'))};
import fs from 'node:fs';`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const MANIFEST = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'manifest', 'source-manifest.json');

describe('spec windows: pure application', () => {
  test('a window sets years on the spec of that table only, never overrides a spec that has its own years', () => {
    const r = run(`const w = { s1: [{ table: 'B14007', years: [2012, 2024] }, { table: 'C14007', years: [2010, 2011] }] };
const specs = [{ id: 's1', table: 'B14007' }, { id: 's1', table: 'C14007', years: [2010, 2011] }, { id: 's1', table: 'X1' }, { id: 's2', table: 'B14007' }];
const out = W.applySpecWindows(specs, w);
console.log(JSON.stringify(out.map((s) => [s.id, s.table, s.years || null])));`);
    expect(r).toEqual([['s1', 'B14007', [2012, 2024]], ['s1', 'C14007', [2010, 2011]], ['s1', 'X1', null], ['s2', 'B14007', null]]);
  });

  test('a window shape that cannot be applied is refused (planted: reversed years, non-integer, missing table)', () => {
    const r = run(`const bad = [
  { s: [{ table: 'B1', years: [2024, 2012] }] },
  { s: [{ table: 'B1', years: [2012.5, 2024] }] },
  { s: [{ years: [2012, 2024] }] },
  { s: [{ table: 'B1', years: [2012] }] },
];
const res = bad.map((w) => { try { W.validateSpecWindows(w); return 'ok'; } catch (e) { return 'refused'; } });
console.log(JSON.stringify({ res, good: (() => { try { W.validateSpecWindows({ s: [{ table: 'B1', years: [2012, 2024] }] }); return 'ok'; } catch (e) { return 'refused'; } })() }));`);
    expect(r.res).toEqual(['refused', 'refused', 'refused', 'refused']);
    expect(r.good).toBe('ok');
  });

  test('the shipped windows load, validate and leave no vintage hole between the paired tables', () => {
    const r = run(`const w = W.loadSpecWindows(); W.validateSpecWindows(w);
const holes = [];
for (const [id, list] of Object.entries(w)) {
  const yrs = list.flatMap((x) => x.years).sort((a, b) => a - b);
  const sorted = [...list].sort((a, b) => a.years[0] - b.years[0]);
  for (let i = 1; i < sorted.length; i++) if (sorted[i].years[0] !== sorted[i - 1].years[1] + 1) holes.push(id);
}
console.log(JSON.stringify({ ids: Object.keys(w).sort(), holes }));`);
    expect(r.holes).toEqual([]);
    expect(r.ids).toEqual(['acs5_b14007_college_students', 'acs5_b14007_enrolled_rate', 'acs5_b14007_enrolled_students', 'acs_employment_population_ratio', 'acs_labor_force_participation_rate', 'acs_unemployment_rate_v2']);
  });
});

describe('spec windows: shipped manifest', () => {
  const m = () => JSON.parse(require('node:fs').readFileSync(MANIFEST, 'utf8')).entries;
  const yearsOf = (e: any, table: string) => e.origin.specs.filter((s: any) => s.table === table).map((s: any) => s.years || null);

  test('B14007 series own 2012-2024 and C14007 owns 2010-2011', () => {
    const e = m();
    for (const id of ['acs5_b14007_enrolled_students', 'acs5_b14007_college_students', 'acs5_b14007_enrolled_rate']) {
      expect(yearsOf(e[id], 'B14007')).toEqual([[2012, 2024]]);
      expect(yearsOf(e[id], 'C14007')).toEqual([[2010, 2011]]);
    }
  });

  test('B23025 series own 2011-2024, B23001 owns 2010 only, C23002 is untouched', () => {
    const e = m();
    for (const id of ['acs_unemployment_rate_v2', 'acs_labor_force_participation_rate', 'acs_employment_population_ratio']) {
      expect(yearsOf(e[id], 'B23025')).toEqual([[2011, 2024]]);
      expect(yearsOf(e[id], 'B23001')).toEqual([[2010, 2010]]);
      expect(yearsOf(e[id], 'C23002')).toEqual([null]);
    }
  });

  test('the ACS 1-year twin is not windowed (the windows name the 5-year series only)', () => {
    const e = m();
    expect(yearsOf(e['acs1_b14007_enrolled_rate'], 'B14007')).toEqual([null]);
  });
});
