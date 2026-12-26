/**
 * Fix-engine guards (2026-12-25): an unsupported `match` key is a hard error (it used to be ignored, so the rule matched every row of the
 * indicator), and a rule may declare expected_rows / max_rows so an over-match can never pass silently.
 * The engine is an ES module script, so it runs in a child `node` process (same pattern as apply-fixes-rowindex.test.ts).
 */
import path from 'path';
import { execFileSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const ENGINE = path.join(ROOT, 'scripts', 'data-quality', 'apply-fixes.mjs').replace(/\\/g, '/');

function run(rows: unknown[], rules: unknown[]): { out?: any[]; counts?: Record<string, number>; error?: string } {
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

const mk = (label: string, code: string, year: number, v: number) => ({ indicator_id: 'x_series', indicator: 'x_series', geography_level: 'county', geography_id: '31055', year, raceth: code, raceth_label: label, value: v });
const rows = [mk('Black', '02', 2020, 1), mk('People of color', '07', 2020, 2), mk('People of color', '07', 2021, 3), mk('Other', '04', 2020, 4)];
const rule = (extra: Record<string, unknown>) => ({ id: 'T1', file: 't.json', action: 'remove', class: 'TEST', reason: 'test', evidence: 'test', ...extra });

describe('fix engine guards: unsupported match keys and declared row counts', () => {
  test('a supported match (field + fieldEq) removes exactly the labelled rows', () => {
    const r = run(rows, [rule({ match: { indicator_id: 'x_series', field: 'raceth_label', fieldEq: 'People of color' } })]);
    expect(r.error).toBeUndefined();
    expect(r.counts!.T1).toBe(2);
    expect(r.out).toHaveLength(2);
  });
  test('an unsupported match key (raceth) is a hard error, never an over-match of the whole indicator', () => {
    const r = run(rows, [rule({ match: { indicator_id: 'x_series', raceth: '07', raceth_label: 'People of color' } })]);
    expect(r.error).toMatch(/T1: unsupported match key\(s\) raceth, raceth_label/);
    expect(r.out).toBeUndefined();
  });
  test('expected_rows must equal the matched count; max_rows is a ceiling', () => {
    const m = { indicator_id: 'x_series', field: 'raceth_label', fieldEq: 'People of color' };
    expect(run(rows, [rule({ match: m, expected_rows: 2 })]).error).toBeUndefined();
    expect(run(rows, [rule({ match: m, expected_rows: 1 })]).error).toMatch(/matched 2 rows but declares expected_rows 1/);
    expect(run(rows, [rule({ match: m, max_rows: 2 })]).error).toBeUndefined();
    expect(run(rows, [rule({ match: m, max_rows: 1 })]).error).toMatch(/more than its declared max_rows 1/);
  });
  test('a rule that matches the whole indicator by mistake is caught by its declared count', () => {
    const r = run(rows, [rule({ match: { indicator_id: 'x_series' }, expected_rows: 2 })]);
    expect(r.error).toMatch(/matched 4 rows but declares expected_rows 2/);
  });
  test('the staleness stamp manifestSha and rowIndexFile stay allowed', () => {
    const r = run(rows, [rule({ match: { indicator_id: 'x_series', manifestSha: 'abc', field: 'raceth_label', fieldEq: 'Other' } })]);
    expect(r.error).toBeUndefined();
    expect(r.counts!.T1).toBe(1);
  });
});
