/** Coverage matrix scope rules (scripts/data-quality/coverage-lib.mjs scopeOf): superseded ids are not measured; text-only table names never widen the denominator of legacy-only series. */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
type Case = [string, Record<string, unknown>, string[]];
const run = (cases: Case[], shard: string[]): Array<{ table: string; scope: string } | null> => {
  const code = `import('./scripts/data-quality/coverage-lib.mjs').then((m) => { const sh = new Set(${JSON.stringify(shard)}); console.log(JSON.stringify(${JSON.stringify(cases)}.map(([id, e, f]) => m.scopeOf(id, e, f, sh)))); })`;
  return JSON.parse(execFileSync(process.execPath, ['-e', code], { cwd: ROOT, encoding: 'utf8' }));
};

describe('coverage matrix scope', () => {
  const shard = ['geo_indicators_economics_acs5_tract_2024.json'];
  test('rule 1: a superseded id is not measured', () => {
    expect(run([['population_black', { supersededBy: 'acs5_b01001_population', definition: 'ACS table B01001B' }, []]], shard)[0]).toEqual({ table: 'B01001', scope: 'superseded' });
  });
  test('rule 2: an id-name or explicit source_table table is counted ("explicit")', () => {
    const r = run([
      ['acs5_b19013_median_household_income', {}, []],
      ['some_id', { source_table: 'B19301' }, []],
    ], shard);
    expect(r.map((x) => x?.scope)).toEqual(['explicit', 'explicit']);
  });
  test('rule 3: a table named only in text counts for a shard-served id ("pipeline") but NOT for a legacy-only id ("legacy", informational)', () => {
    const r = run([
      ['acs_per_capita_income_v2', { definition: 'ACS table B19301' }, ['geo_indicators_economics_acs5_tract_2024.json']],
      ['per_capita_income', { source: 'U.S. Census Bureau, ACS 5-year, tables B19301', definition: 'x' }, ['geo_indicators_zcta_income_allrace.json']],
    ], shard);
    expect(r.map((x) => x?.scope)).toEqual(['pipeline', 'legacy']);
  });
  test('an id with no table code anywhere is not measured', () => {
    expect(run([['plain_id', { definition: 'no table here', source: 'CDC BRFSS' }, []]], shard)).toEqual([null]);
  });
  test('the matrix counts only non-info cells and skips superseded ids (static check of the script)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', 'build-coverage-matrix.mjs'), 'utf8');
    expect(src).toMatch(/sc\.scope === 'superseded'/);
    expect(src).toMatch(/if \(c\.info\)/);
    expect(src).toMatch(/c\.open && !c\.info/);
    const val = fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', 'validate.mjs'), 'utf8');
    expect(val).toMatch(/if \(c\.info\) continue;/); // COVERAGE_COMPLETE must not count informational legacy cells as open
  });
});
