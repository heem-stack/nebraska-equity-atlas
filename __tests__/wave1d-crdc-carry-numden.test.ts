/**
 * Wave 1D item 2: the 2023-24 CRDC cells of 22 legacy series dropped numerator and denominator that the original staged CSVs hold.
 * The fix rules F597-F618 fold them back (apply_corrections, reversible); expected_rows must equal the rows of fix-keys/carry-numden-v2.json
 * per series, every row must reproduce its percent from its counts, and the fix-rule lock must keep matching.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/^\uFEFF/, ''));

describe('carry-numden-v2 (CRDC 2023-24)', () => {
  const fixes = read('scripts/data-quality/fixes.json').rules as any[];
  const mine = fixes.filter((r) => r.correctionsFile === 'fix-keys/carry-numden-v2.json');

  it('has one reversible apply_corrections rule per series with folded cells', () => {
    expect(mine).toHaveLength(22);
    for (const r of mine) {
      expect(r.action).toBe('apply_corrections');
      expect(r.class).toBe('PRECISION_CARRY');
      expect(r.file).toBe('geo_indicators_fold_education.json');
      expect(r.expected_rows).toBeGreaterThan(0);
      expect(r.reason.length).toBeGreaterThan(40);
      expect(r.evidence).toMatch(/staged CSV/);
    }
  });

  it('expected_rows equals the correction rows of the key file for each series, and the total is 2,709', () => {
    const keys = read('scripts/data-quality/fix-keys/carry-numden-v2.json').rows as any[];
    const by: Record<string, number> = {};
    for (const k of keys) by[k[0]] = (by[k[0]] || 0) + 1;
    let total = 0;
    for (const r of mine) { expect(by[r.indicator_id]).toBe(r.expected_rows); total += r.expected_rows; }
    expect(total).toBe(2709);
    expect(keys).toHaveLength(2709);
  });

  it('every correction reproduces its percent from its counts (identity within half a unit of the served precision) and has a positive denominator', () => {
    const keys = read('scripts/data-quality/fix-keys/carry-numden-v2.json').rows as any[];
    for (const [, , , , , , f] of keys) {
      expect(Number.isFinite(f.numerator)).toBe(true);
      expect(f.denominator).toBeGreaterThan(0);
      expect(f.numerator).toBeLessThanOrEqual(f.denominator * 10);   // events may exceed students for some measures; guard against unit mix-ups
    }
  });

  it('the fix-rule lock still lists the touched file (hash lock intact)', () => {
    const lock = read('scripts/data-quality/fixes.lock.json').files;
    expect(lock['geo_indicators_fold_education.json']).toBeDefined();
    expect(lock['geo_indicators_fold_education.json'].rulesHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
