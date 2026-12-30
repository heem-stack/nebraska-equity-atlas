/**
 * Wave 3A: the six legacy "2024 fold" QWI ids added to the QWI checker (scripts/audits/source-verify/lib/backends/qwi.mjs):
 * qwi_employment_count_2024, qwi_monthly_earnings_2024, qwi_employment_share_2024, qwi.avg_employment, nea.qwi_avg_quarterly_earnings, qwi.avg_annual_earnings.
 * Offline fixtures only (a fake getter stands in for the Census API); planted-error tests change one served value and prove the check flags it.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');

function run(code: string): any {
  const prelude = `import * as Q from ${JSON.stringify(url('qwi.mjs'))};`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}
const FAKE_REC = `const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, gid: c.gid, race: c.race, status: c.res.status, sub: c.res.sub, served: c.served.value, origin: c.origin && c.origin.value, root: c.diag && c.diag.root_cause }),
  unverifiableCell: (c) => unv.push({ id: c.id, reason: c.reason }), noteOrigin: () => {} };`;
/** county 31001: all races Emp 100,110,120,131 (mean 115.25), black (race A2) Emp 10,10,10,14 (mean 11); EarnS 3001..3004 (mean 3002.5) */
const GETTER = `const E = { A0: [100, 110, 120, 131], A2: [10, 10, 10, 14] };
const getter = async (req) => {
  const k = req.fetch.params.race; if (req.fetch.ds !== 'rh' || !E[k]) return { nf: true };
  const m = new Map(); m.set(req.level === 'state' ? '31' : '31001', { Emp: [E[k][req.quarter - 1], '1'], EarnS: [3000 + req.quarter, '1'] });
  return { rows: m };
};`;
const row = (race: string, value: number | null, extra: any = {}) => ({ gid: '31001', race, meas: 'x', value, s: value === null ? 2 : 0, why: value === null ? 'source_scale_error_unrecoverable (annual earnings summed 4 monthly values instead of 12)' : null, moe: null, ...extra });
const go = (id: string, rows: any[], decimals = 1) => run(`${FAKE_REC}\n${GETTER}\nawait Q.verifyServed({ served: [{ id: ${JSON.stringify(id)}, level: 'county', year: '2024', rows: ${JSON.stringify(rows)} }], getter, rec, meta: new Map([[${JSON.stringify(id)}, { decimals: ${decimals} }]]) });\nconsole.log(JSON.stringify({ out, unv }))`);

describe('QWI legacy 2024 fold ids', () => {
  test('the six ids are owned by the QWI backend (QWI_SERIES) and every one has a spec flagged legacy', () => {
    const r = run(`console.log(JSON.stringify({ n: Q.QWI_SERIES.length, ids: ['qwi_employment_count_2024', 'qwi_monthly_earnings_2024', 'qwi_employment_share_2024', 'qwi.avg_employment', 'nea.qwi_avg_quarterly_earnings', 'qwi.avg_annual_earnings'].map((id) => [id, Q.QWI_SPECS[id]?.legacy === true && Q.QWI_SERIES.includes(id)]) }))`);
    expect(r.n).toBe(32);
    for (const [, ok] of r.ids) expect(ok).toBe(true);
  });

  test('a served count equal to the mean of the four quarters is verified (1 decimal); PLANTED ERROR: a different number is a MISMATCH with root cause legacy_fold_no_generator', () => {
    const a = go('qwi_employment_count_2024', [row('all', 115.2)]);
    expect(a.out[0].status).toBe('TRANSFORM_EXPLAINED');
    const bad = go('qwi_employment_count_2024', [row('all', 118.9)]);
    expect(bad.out[0]).toMatchObject({ status: 'MISMATCH', root: 'legacy_fold_no_generator' });
  });

  test('monthly earnings = mean of EarnS; the share is 100 x race mean / all-race mean of the same geography', () => {
    const e = go('qwi_monthly_earnings_2024', [row('all', 3002.5)]);
    expect(e.out[0].status).toBe('TRANSFORM_EXPLAINED');
    const s = go('qwi_employment_share_2024', [row('black', 9.54)], 2);
    expect(s.out[0].status).toBe('TRANSFORM_EXPLAINED'); expect(s.out[0].origin).toBeCloseTo((100 * 11) / 115.25, 10);
    const bad = go('qwi_employment_share_2024', [row('black', 12.5)], 2);
    expect(bad.out[0].status).toBe('MISMATCH');
  });

  test('annual earnings served null with a reason is a hidden value (12 x the monthly mean exists at the origin): SUPPRESSED_BY_POLICY, not verified; a served number that is 1/3 of it is a MISMATCH', () => {
    const a = go('qwi.avg_annual_earnings', [row('all', null)], 0);
    expect(a.out[0].status).toBe('SUPPRESSED_BY_POLICY'); expect(a.out[0].origin).toBeCloseTo(12 * 3002.5, 8);
    const third = go('qwi.avg_annual_earnings', [row('all', 12010)], 0);
    expect(third.out[0].status).toBe('MISMATCH');
  });

  test('a race group with no origin record (a served value but no API row) is a MISMATCH; an offline cache miss is UNVERIFIABLE', () => {
    const a = go('qwi_employment_count_2024', [row('white', 50)]);   // the fake API answers no A1 race table
    expect(a.out[0].status).toBe('MISMATCH');
    const r = run(`${FAKE_REC}\nconst getter = async () => ({ missing: true });\nawait Q.verifyServed({ served: [{ id: 'qwi_employment_share_2024', level: 'county', year: '2024', rows: [${JSON.stringify(row('black', 9.5))}] }], getter, rec, meta: new Map() });\nconsole.log(JSON.stringify({ out, unv }))`);
    expect(r.out).toHaveLength(0); expect(r.unv[0].reason).toBe('cache_miss_offline');
  });
});
