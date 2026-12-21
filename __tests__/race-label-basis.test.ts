/** RACE_LABEL_BASIS: a label claiming non-Hispanic on a race-alone-any-origin id must fail (scripts/data-quality/standard.mjs nhLabelOnAlone). */
import path from 'path';
import { execFileSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const run = (cases: Array<[string, string, string]>): boolean[] => {
  const code = `import('./scripts/data-quality/standard.mjs').then((m) => console.log(JSON.stringify(${JSON.stringify(cases)}.map(([l, b, r]) => m.nhLabelOnAlone(l, b, r)))))`;
  return JSON.parse(execFileSync(process.execPath, ['-e', code], { cwd: ROOT, encoding: 'utf8' }));
};

describe('RACE_LABEL_BASIS', () => {
  test('NH / non-Hispanic labels on race-alone groups fail for acs_iteration and alone_any_origin ids', () => {
    expect(run([
      ['Asian NH', 'acs_iteration', 'asian'],
      ['AIAN NH', 'alone_any_origin', 'aian'],
      ['Black, non-Hispanic', 'acs_iteration', 'black'],
      ['Multiracial NH', 'acs_iteration', 'multiracial'],
    ])).toEqual([true, true, true, true]);
  });
  test('White NH, Hispanic and all-groups rows are exempt; race-alone labels pass', () => {
    expect(run([
      ['White NH', 'acs_iteration', 'white'],
      ['Hispanic', 'acs_iteration', 'hispanic'],
      ['All', 'alone_any_origin', 'all'],
      ['Asian alone', 'acs_iteration', 'asian'],
      ['Two or more races', 'acs_iteration', 'multiracial'],
    ])).toEqual([false, false, false, false, false]);
  });
  test('nonhispanic_all, mixed and unverified ids are never flagged (the label is the evidence there)', () => {
    expect(run([
      ['Asian NH', 'nonhispanic_all', 'asian'],
      ['Black, non-Hispanic', 'mixed', 'black'],
      ['AIAN NH', 'unverified', 'aian'],
    ])).toEqual([false, false, false]);
  });
});
