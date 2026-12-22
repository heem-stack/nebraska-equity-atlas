/**
 * Release 2: the fix engine's row-index removal (`match.rowIndexFile`) and `match.indicatorNotIn`.
 * The engine is an ES module script, so it runs in a child `node` process (same pattern as data-quality.test.ts).
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const DQ = path.join(ROOT, 'scripts', 'data-quality');
const KEYS = path.join(DQ, 'fix-keys');
const MANIFEST = '__test_rowindex.json';
const ENGINE = path.join(DQ, 'apply-fixes.mjs').replace(/\\/g, '/');

function run(rows: unknown[], rules: unknown[]): { out: any[]; counts: Record<string, number>; keep: number[]; error?: string } {
  const code = `
    const { applyRules } = await import('file:///${ENGINE}');
    const rows = ${JSON.stringify(rows)};
    const rules = ${JSON.stringify(rules)};
    try { const r = applyRules(rows, rules); console.log(JSON.stringify(r)); }
    catch (e) { console.log(JSON.stringify({ error: String(e.message) })); }
  `;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const row = (id: string, geo: string, year: number, v: number) => ({ indicator_id: id, indicator: id, geo_type: '04', geo_code_long: `04000000000${geo}`, year, raceth: '02', raceth_label: 'Black', value: v });
const rows = [row('a', '31055', 2020, 1), row('a', '31109', 2020, 2), row('b', '31055', 2020, 3), row('a', '31153', 2021, 4)];

describe('fix engine: removal by original row position (fold manifests)', () => {
  beforeAll(() => { fs.mkdirSync(KEYS, { recursive: true }); fs.writeFileSync(path.join(KEYS, MANIFEST), JSON.stringify({ file: 'x', count: 2, indices: [1, 3] })); });
  afterAll(() => { fs.rmSync(path.join(KEYS, MANIFEST), { force: true }); });

  test('removes exactly the listed original positions and reports which rows survived', () => {
    const r = run(rows, [{ id: 'T1', file: 'x', action: 'remove', match: { rowIndexFile: `fix-keys/${MANIFEST}` } }]);
    expect(r.error).toBeUndefined();
    expect(r.counts.T1).toBe(2);
    expect(r.keep).toEqual([0, 2]);
    expect(r.out.map((x) => `${x.indicator_id}${x.geo_code_long.slice(-5)}`)).toEqual(['a31055', 'b31055']);
  });

  test('a manifest that no longer matches the rows (file or other rules changed) fails loudly instead of removing the wrong rows', () => {
    // position 3 does not exist in a 3-row input, so only 1 of the 2 listed rows can match
    const r = run(rows.slice(0, 3), [{ id: 'T2', file: 'x', action: 'remove', match: { rowIndexFile: `fix-keys/${MANIFEST}` } }]);
    expect(r.error).toMatch(/stale manifest/);
  });

  test('rowIndexFile combines with the other match fields (intersection, never union)', () => {
    const r = run(rows, [{ id: 'T3', file: 'x', action: 'remove', match: { rowIndexFile: `fix-keys/${MANIFEST}`, indicator_id: 'a', year: 2020 } }]);
    // position 3 is year 2021, so only position 1 matches: the manifest count (2) disagrees, which is reported as stale
    expect(r.error).toMatch(/names 2 rows but 1 matched/);
  });

  test('indicatorNotIn leaves the listed ids alone', () => {
    const r = run(rows, [{ id: 'T4', file: 'x', action: 'remove', match: { geoLevel: 'county', indicatorNotIn: ['b'] } }]);
    expect(r.counts.T4).toBe(3);
    expect(r.out.map((x) => x.indicator_id)).toEqual(['b']);
  });

  test('without a manifest the engine behaves as before (keep lists every surviving original index)', () => {
    const r = run(rows, [{ id: 'T5', file: 'x', action: 'remove', match: { indicator_id: 'b' } }]);
    expect(r.keep).toEqual([0, 1, 3]);
  });
});
