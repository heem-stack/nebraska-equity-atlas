/**
 * F97 / ZERO_PCT_HIGH_MOE (docs/data-standard.md section 6): a percent-type estimate of exactly 0 whose MOE exceeds
 * ZERO_PCT_MAX_MOE_PTS (9) percentage points is suppressed. Boundary tests run the real helper in scripts/data-quality/standard.mjs.
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import shared from '../lib/data-standard-constants.json';

const ROOT = path.resolve(__dirname, '..');
const run = (cases: Array<[number | null, number | null | undefined, string]>): boolean[] => {
  const code = `import('./scripts/data-quality/standard.mjs').then((m) => console.log(JSON.stringify(${JSON.stringify(cases)}.map(([v, moe, u]) => m.zeroPctHighMoe(v, moe ?? undefined, u)))))`;
  return JSON.parse(execFileSync(process.execPath, ['-e', code], { cwd: ROOT, encoding: 'utf8' }));
};

describe('ZERO_PCT_HIGH_MOE rule', () => {
  test('constant lives in one shared JSON and standard.mjs reads it', () => {
    expect(shared.ZERO_PCT_MAX_MOE_PTS).toBe(9);
    const src = fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', 'standard.mjs'), 'utf8');
    expect(src).toMatch(/data-standard-constants\.json/);
    expect(src).not.toMatch(/ZERO_PCT_MAX_MOE_PTS:\s*\d/);
  });

  test('boundary: exactly 9.0 stays, 9.01 flagged, 8.99 stays', () => {
    expect(run([[0, 9.0, 'percent_0_100'], [0, 9.01, 'percent_0_100'], [0, 8.99, 'percent_0_100']])).toEqual([false, true, false]);
  });

  test('zero with null/missing MOE is never flagged', () => {
    expect(run([[0, null, 'percent_0_100'], [0, undefined, 'percent_0_100']])).toEqual([false, false]);
  });

  test('non-percent measures and non-zero estimates are never flagged', () => {
    expect(run([[0, 50, 'count'], [0, 50, 'rate_per_100k'], [0, 50, 'usd'], [0.01, 50, 'percent_0_100'], [null, 50, 'percent_0_100']])).toEqual([false, false, false, false, false]);
  });

  test('proportion unit scales the MOE to points (0.0901 = 9.01 points)', () => {
    expect(run([[0, 0.09, 'proportion'], [0, 0.0901, 'proportion']])).toEqual([false, true]);
  });

  test('F97 is registered in fixes.json with the flag action', () => {
    const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', 'fixes.json'), 'utf8')).rules as Array<{ id: string; action: string }>;
    expect(rules.find((r) => r.id === 'F97')?.action).toBe('flag_zero_pct_high_moe');
  });
});
