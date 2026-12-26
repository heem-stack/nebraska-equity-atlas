/**
 * Ledger reason codes (scripts/audits/reliability/audit-reason.mjs). An exact_count rate or share whose counts are not carried stays 'unknown' on the site
 * (the classifier is unchanged) but is not recorded as 'declared_precision_missing', the data-fault code; moe / se / counts series keep it.
 * Runs the .mjs module in a child node process (jest is CommonJS); no timing assertions.
 */
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..');
const MOD = path.join(ROOT, 'scripts', 'audits', 'reliability', 'audit-reason.mjs');

function codes(cases: Array<{ res: { status: string; reason_code: string }; basis: string | null }>): string[] {
  const src = `import { auditReasonCode } from ${JSON.stringify(new URL(`file:///${MOD.replace(/\\/g, '/')}`).href)};
const cases = JSON.parse(process.argv[1]);
console.log(JSON.stringify(cases.map((c) => auditReasonCode(c.res, c.basis))));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', src, JSON.stringify(cases)], { encoding: 'utf8' }).trim());
}

describe('auditReasonCode', () => {
  const missing = { status: 'unknown', reason_code: 'declared_precision_missing' };
  test('exact_count without carried counts is not counted as a dropped margin', () => {
    expect(codes([{ res: missing, basis: 'exact_count' }])).toEqual(['exact_count_counts_not_carried']);
  });
  test('moe, se and counts series keep the data-fault code', () => {
    expect(codes(['moe', 'se', 'counts'].map((basis) => ({ res: missing, basis })))).toEqual(['declared_precision_missing', 'declared_precision_missing', 'declared_precision_missing']);
  });
  test('other reason codes pass through unchanged, whatever the basis', () => {
    const other = { status: 'reliable', reason_code: 'complete_count_no_sampling_error' };
    expect(codes([{ res: other, basis: 'exact_count' }, { res: { status: 'unknown', reason_code: 'source_publishes_no_precision' }, basis: 'source_publishes_none' }, { res: missing, basis: null }]))
      .toEqual(['complete_count_no_sampling_error', 'source_publishes_no_precision', 'declared_precision_missing']);
  });
});
