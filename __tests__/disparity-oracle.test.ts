/**
 * Independent-oracle regression suite for the disparity statistics (session stat-disparity, 2026-12-23).
 *
 * Fixtures are produced by scripts/audits/disparity-verify/oracle.py (numpy/scipy/statsmodels, derived from first principles,
 * not a port of the TypeScript). Every public statistic must equal the oracle to 1e-9.
 */
import fixture from './fixtures/disparity-oracle.json';
import {
  computeGroupDisparities,
  computeRR,
  benjaminiHochberg as bhDisparity,
} from '@/lib/disparity-metrics';
import {
  benjaminiHochberg as bhGap,
  computeGroupRateRatio,
  computeIndexOfDisparity,
  findWorstGroup,
  rateRatioCI,
  wilsonCI,
  computeEquityGapScore,
  type IndicatorDirection,
} from '@/lib/equity-gap';
import type { IndicatorRow } from '@/lib/types';

const C = (fixture as any).cases;
// loosely-typed test.each: the oracle rows are untyped JSON
const each = test.each as unknown as (rows: any[]) => (name: string, fn: (...a: any[]) => void) => void;
const TOL = 1e-9;
const num = (x: unknown): number | null => (x === 'Infinity' ? Infinity : x === '-Infinity' ? -Infinity : (x as number | null));
function close(actual: number | null | undefined, expected: number | null, label: string) {
  if (expected == null) { expect([label, actual ?? null]).toEqual([label, null]); return; }
  expect(actual).not.toBeNull();
  expect(actual).not.toBeUndefined();
  const a = actual as number;
  const tol = Math.max(TOL, TOL * Math.abs(expected));
  if (Math.abs(a - expected) > tol) throw new Error(`${label}: got ${a}, oracle ${expected}`);
}

describe('direction-aware rate ratio and rate difference', () => {
  each(C.ratio.filter((c: any) => c.g != null && c.r != null))('computeRR(%j)', (c: any) => {
    const want = num(c.rr);
    const got = computeRR(c.g, c.r, c.dir as IndicatorDirection);
    if (want === Infinity) expect(got === Infinity || got === null).toBe(true); // table maps a zero good-outcome rate to "undefined"
    else close(got, want, `RR g=${c.g} r=${c.r} ${c.dir}`);
  });
  each(C.ratio.filter((c: any) => c.g != null && c.r != null))('computeGroupRateRatio(%j)', (c: any) => {
    const want = num(c.rr);
    const got = computeGroupRateRatio(c.g, c.r, c.dir as IndicatorDirection);
    if (want === Infinity) expect(got === Infinity || got === null).toBe(true);
    else close(got, want, `RR g=${c.g} r=${c.r} ${c.dir}`);
  });
});

describe('Benjamini-Hochberg FDR', () => {
  each(C.bh)('both implementations equal statsmodels fdr_bh: %j', (c: any) => {
    const got = bhDisparity(c.p, c.q);
    expect(got).toEqual(c.reject);
    const nn = (c.p as Array<number | null>).filter((p): p is number => p != null);
    if (nn.length === (c.p as unknown[]).length) {
      expect(bhGap(nn, c.q).map(r => r.significant)).toEqual(c.reject);
    }
  });
});

describe('computeGroupDisparities equals the oracle (RR, RD, PAR%, ln(RR) CI, p, BH-FDR)', () => {
  each(C.table.map((t: any, i: number) => [i, t]))('table #%i', (_i: number, t: any) => {
    const se = t.se && Object.keys(t.se).length ? t.se : undefined;
    const n = t.n && Object.keys(t.n).length ? t.n : undefined;
    const run = computeGroupDisparities as unknown as (...a: unknown[]) => ReturnType<typeof computeGroupDisparities>;
    const out = run(t.groupValues, t.direction, undefined, se, n, t.shares ?? undefined, 0.05, { unit: t.unit });
    expect(out.rows.map(r => r.race)).toEqual(t.rows.map((r: any) => r.race));
    t.rows.forEach((want: any, i: number) => {
      const got = out.rows[i];
      const tag = `${want.race} ${t.direction} ${t.unit}`;
      const wrr = num(want.rr);
      close(got.rr, wrr === Infinity ? null : wrr, `${tag} rr`);
      close(got.rd, want.rd, `${tag} rd`);
      close(got.parPct, want.par, `${tag} par`);
      close(got.pvalue, want.p, `${tag} p`);
      if (want.ci) { close(got.lnRRci95?.[0], want.ci[0], `${tag} ci lo`); close(got.lnRRci95?.[1], want.ci[1], `${tag} ci hi`); }
      else expect(got.lnRRci95).toBeNull();
      expect(got.significant ?? null).toEqual(want.sig ?? null);
    });
  });
});

describe('equity-gap.ts helpers', () => {
  each(C.wilson)('wilsonCI %j', (c: any) => {
    const got = wilsonCI(c.p, c.n)!;
    close(got[0], c.lo, 'wilson lo'); close(got[1], c.hi, 'wilson hi');
  });
  each(C.rrci)('rateRatioCI 2x2 %j', (c: any) => {
    const got = rateRatioCI(c.a, c.b, c.c, c.d);
    if (c.lo == null) { expect(got).toBeNull(); return; }
    close(got![0], c.lo, 'rr ci lo'); close(got![1], c.hi, 'rr ci hi');
  });
  each(C.iod.map((c: any, i: number) => [i, c]))('Index of Disparity #%i', (_i: number, c: any) => {
    const gv = { ref: c.ref, ...c.gv } as Record<string, number | null>;
    const got = computeIndexOfDisparity(gv, 'ref');
    close(got, c.iod, 'IoD (unrounded)');
  });
  each(C.worst.map((c: any, i: number) => [i, c]))('findWorstGroup #%i', (_i: number, c: any) => {
    const got = findWorstGroup(c.gv, 'ref', c.dir);
    if (c.group == null) { expect(got).toBeNull(); return; }
    expect(got!.group).toBe(c.group);
    const want = num(c.rr)!;
    if (want === Infinity) expect(got!.ratio).toBe(Infinity); else close(got!.ratio, want, 'worst-group ratio (unrounded)');
  });
  each(C.score.map((c: any, i: number) => [i, c]))('computeEquityGapScore #%i', (_i: number, c: any) => {
    const mk = (race: string, v: number): IndicatorRow => ({ indicator_id: 'x.test', race_group: race, value: v, unit: c.unit, suppressed: false } as unknown as IndicatorRow);
    const black = mk('black', c.b); const white = mk('white', c.w);
    const hp = c.hp == null ? undefined : { 'x.test': { target: c.hp, year: 2030, objective_id: 'T', description: '', direction: c.hpdir, benchmark_type: 'hp2030', applies_to: 'black' } as never };
    const got = computeEquityGapScore(black, white, c.dir as IndicatorDirection, hp);
    if (c.score == null) expect(got).toBeNull(); else expect(Math.abs((got as number) - c.score)).toBeLessThanOrEqual(0.5 + 1e-9); // returned as an integer 0-100
  });
});
