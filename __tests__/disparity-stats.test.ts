/**
 * Behavioural regression tests for lib/disparity-stats.ts and its callers (session stat-disparity, 2026-12-23).
 * Each block names the defect it pins; the numeric-vs-oracle sweep is in disparity-oracle.test.ts.
 */
import fixture from './fixtures/disparity-oracle.json';
import {
  ACS_MOE_Z, Z_95, benjaminiHochbergFull, directionalRatio, lnRRStats, normalTwoSidedP, parPercent, seFromMoe,
} from '@/lib/disparity-stats';
import { computeGroupDisparities } from '@/lib/disparity-metrics';
import {
  computeDirectionalEquityGap, computeEquityGapScore, computeIndexOfDisparity, computePAR, findWorstGroup, interpretEquityGapScore,
} from '@/lib/equity-gap';
import type { IndicatorRow } from '@/lib/types';

const C = (fixture as any).cases;
// loosely-typed test.each: the oracle rows are untyped JSON
const each = test.each as unknown as (rows: any[]) => (name: string, fn: (...a: any[]) => void) => void;
const row = (race: string, value: number, unit = 'percent_0_100'): IndicatorRow => ({ indicator_id: 'x.t', race_group: race, value, unit } as unknown as IndicatorRow);

describe('normal tail (was an Abramowitz-Stegun erf formula applied to z instead of z/sqrt2: p(0)=2, p(1.96)=0.076)', () => {
  each(C.pvalue)('two-sided p at z=%j equals scipy to 1e-9 relative', (c: any) => {
    const p = normalTwoSidedP(c.z)!;
    expect(Math.abs(p - c.p)).toBeLessThanOrEqual(1e-9 * Math.max(c.p, 1e-300) + 1e-15);
  });
  test('p(0) = 1 and p(1.96) = 0.05', () => {
    expect(normalTwoSidedP(0)).toBe(1);
    expect(normalTwoSidedP(Z_95)).toBeCloseTo(0.05, 12);
  });
  test('non-finite z has no p-value', () => { expect(normalTwoSidedP(NaN)).toBeNull(); expect(normalTwoSidedP(Infinity)).toBeNull(); });
});

describe('ln(RR) standard error (was sqrt((se_g/RR)^2 + (se_ref/RR)^2); the delta method divides by the RATES)', () => {
  test('MOE-based SE: SE = MOE/1.645, then delta method on the rates', () => {
    const rate = 24.1; const ref = 8.3; const moeG = 3.0; const moeR = 0.5;
    const s = lnRRStats({ rate, refRate: ref, direction: 'lower_better', seRate: seFromMoe(moeG), seRef: seFromMoe(moeR) })!;
    const want = Math.sqrt((moeG / ACS_MOE_Z / rate) ** 2 + (moeR / ACS_MOE_Z / ref) ** 2);
    expect(s.seLnRR).toBeCloseTo(want, 12);
    expect(s.ci95[0]).toBeCloseTo(Math.exp(Math.log(rate / ref) - Z_95 * want), 10);
    // the interval excludes 1 exactly when p < 0.05
    expect(s.ci95[0] > 1).toBe(s.p < 0.05);
  });
  test('higher_better inverts the ratio (ln RR changes sign) but not the SE', () => {
    const a = lnRRStats({ rate: 40, refRate: 60, direction: 'higher_better', seRate: 2, seRef: 1 })!;
    const b = lnRRStats({ rate: 40, refRate: 60, direction: 'lower_better', seRate: 2, seRef: 1 })!;
    expect(a.seLnRR).toBeCloseTo(b.seLnRR, 12);
    expect(a.lnRR).toBeCloseTo(-b.lnRR, 12);
  });
  test('a zero rate or reference has no ln(RR), no CI and no p', () => {
    expect(lnRRStats({ rate: 0, refRate: 5, direction: 'lower_better', seRate: 1, seRef: 1 })).toBeNull();
    expect(lnRRStats({ rate: 5, refRate: 0, direction: 'lower_better', seRate: 1, seRef: 1 })).toBeNull();
    expect(lnRRStats({ rate: 0, refRate: 5, direction: 'higher_better', seRate: 1, seRef: 1 })).toBeNull();
  });
  test('without any standard error there is no CI (never an assumed SE)', () => {
    expect(lnRRStats({ rate: 24, refRate: 8, direction: 'lower_better' })).toBeNull();
  });
  test('Poisson fallback uses event counts', () => {
    const s = lnRRStats({ rate: 30, refRate: 10, direction: 'lower_better', eventsRate: 30, eventsRef: 100 })!;
    expect(s.seLnRR).toBeCloseTo(Math.sqrt(1 / 30 + 1 / 100), 12);
    expect(s.basis).toBe('poisson');
  });
});

describe('Benjamini-Hochberg (was m = all inputs including nulls, which silently removed power)', () => {
  test('nulls are not tests', () => {
    const r = benjaminiHochbergFull([null, 0.001, null, 0.03, 0.04], 0.05);
    expect(r.reject).toEqual([null, true, null, true, true]);
    expect(r.adjusted[3]).toBeCloseTo(0.04, 12);
  });
  test('adjusted p-values are monotone in the raw p-values', () => {
    const ps = [0.001, 0.008, 0.039, 0.041, 0.042, 0.06, 0.074, 0.205, 0.212, 0.216];
    const adj = benjaminiHochbergFull(ps).adjusted as number[];
    for (let i = 1; i < adj.length; i++) expect(adj[i]).toBeGreaterThanOrEqual(adj[i - 1]);
  });
  test('tied p-values are decided together', () => {
    const r = benjaminiHochbergFull([0.01, 0.01, 0.01, 0.04, 0.5], 0.05).reject;
    expect(r).toEqual([true, true, true, true, false]);
  });
});

describe('PAR% (was Levin with RR vs the all-race total, which contains the group, on every unit and direction)', () => {
  test('known case: share 5%, group 20% vs everyone 10% -> 5.263%', () => {
    // r_rest = (10 - 0.05*20)/0.95 = 9.4737; PAR = (10 - 9.4737)/10
    expect(parPercent({ rate: 20, refRate: 10, share: 0.05, direction: 'lower_better', unit: 'percent_0_100' })).toBeCloseTo(5.2631578947, 8);
    // the old formula (Levin applied to RR_vs_all = 2) gave 4.7619% for the same inputs
    expect(computePAR(2, 0.05)).toBeCloseTo(4.7619047619, 8);
  });
  test('higher_better percent uses the complement (adverse outcome), not an inverted ratio', () => {
    // graduation 70% vs 90% overall, share 10%: adverse rates 30 vs 10
    const par = parPercent({ rate: 70, refRate: 90, share: 0.1, direction: 'higher_better', unit: 'percent_0_100' })!;
    const rest = (10 - 0.1 * 30) / 0.9;
    expect(par).toBeCloseTo(((10 - rest) / 10) * 100, 10);
  });
  test.each([
    ['median dollars', { rate: 30000, refRate: 60000, share: 0.1, direction: 'higher_better' as const, unit: 'usd' }],
    ['a count', { rate: 300, refRate: 100, share: 0.1, direction: 'lower_better' as const, unit: 'count' }],
    ['neutral direction', { rate: 20, refRate: 10, share: 0.1, direction: 'neutral' as const, unit: 'percent_0_100' }],
    ['no share on file', { rate: 20, refRate: 10, share: null, direction: 'lower_better' as const, unit: 'percent_0_100' }],
    ['share of 100%', { rate: 20, refRate: 10, share: 1, direction: 'lower_better' as const, unit: 'percent_0_100' }],
    ['group better off', { rate: 5, refRate: 10, share: 0.1, direction: 'lower_better' as const, unit: 'percent_0_100' }],
    ['no unit', { rate: 20, refRate: 10, share: 0.1, direction: 'lower_better' as const, unit: undefined }],
    ['per-100k rate higher_better (no complement)', { rate: 100, refRate: 200, share: 0.1, direction: 'higher_better' as const, unit: 'rate_per_100k' }],
  ])('no PAR for %s', (_n, i) => { expect(parPercent(i)).toBeNull(); });
});

describe('computeGroupDisparities contract', () => {
  test('a zero good-outcome rate is "undefined", never "Infinity×"', () => {
    const r = computeGroupDisparities({ all: 80, white: 85, black: 0 }, 'higher_better', ['all', 'white', 'black']);
    const b = r.rows.find(x => x.race === 'black')!;
    expect(b.rr).toBeNull();
    expect(b.rrNote).toBe('group_rate_zero');
    expect(b.lnRRci95).toBeNull();
  });
  test('MOE in, significance out: a gap far beyond its MOE is significant, one inside it is not', () => {
    const r = computeGroupDisparities(
      { all: 10, white: 8, black: 25, hispanic: 10.4 }, 'lower_better', ['all', 'white', 'black', 'hispanic'],
      undefined, undefined, undefined, 0.05, { moeByRace: { all: 0.3, white: 0.6, black: 2.5, hispanic: 2.5 }, unit: 'percent_0_100' },
    );
    expect(r.rows.find(x => x.race === 'black')!.significant).toBe(true);
    expect(r.rows.find(x => x.race === 'hispanic')!.significant).toBe(false);
    expect(r.rows.find(x => x.race === 'black')!.pvalue).toBeLessThan(1e-6);
  });
  test('no standard error anywhere -> no CI, no p, no star (never a default)', () => {
    const r = computeGroupDisparities({ all: 10, black: 25 }, 'lower_better', ['all', 'black']);
    expect(r.rows[0]).toMatchObject({ lnRRci95: null, pvalue: null, significant: null });
  });
});

describe('equity-gap.ts semantics', () => {
  test('equity gap SCORE: a group that is better off scores 0, not the same as one equally worse off', () => {
    const worse = computeEquityGapScore(row('black', 20), row('white', 10), 'lower_better')!;
    const better = computeEquityGapScore(row('black', 5), row('white', 10), 'lower_better')!;
    expect(better).toBe(0);
    expect(worse).toBeGreaterThan(20);
    expect(interpretEquityGapScore(better).tier).toBe('minimal');
  });
  test('row.cohens_d (RMS-of-values, unsigned, all-race reference) no longer moves the score', () => {
    const base = computeEquityGapScore(row('black', 20), row('white', 10), 'lower_better');
    const withD = computeEquityGapScore({ ...row('black', 20), cohens_d: 9 } as IndicatorRow, row('white', 10), 'lower_better');
    expect(withD).toBe(base);
  });
  test('percent change from a zero base is undefined (null), not 0%', () => {
    expect(computeDirectionalEquityGap(5, 0, 'lower_better').pct_gap).toBeNull();
    expect(computeDirectionalEquityGap(15, 10, 'lower_better').pct_gap).toBeCloseTo(50, 12);
  });
  test('IoD and worst group ignore overlapping aggregates and totals', () => {
    const gv = { all: 10, white: 8, black: 20, people_of_color: 400, ne_state_avg: 9, unknown: 1000, hispanic: 12 };
    expect(computeIndexOfDisparity(gv, 'all')).toBeCloseTo((Math.abs(8 - 10) + Math.abs(20 - 10) + Math.abs(12 - 10)) / 3 / 10 * 100, 10);
    expect(findWorstGroup(gv, 'all', 'lower_better')).toEqual({ group: 'black', ratio: 2 });
  });
  test('worst group: ties break by canonical race order, ratio is not rounded, zero higher_better is Infinity', () => {
    expect(findWorstGroup({ ref: 10, hispanic: 20, black: 20 }, 'ref', 'lower_better')).toEqual({ group: 'black', ratio: 2 });
    expect(findWorstGroup({ ref: 7, black: 3 }, 'ref', 'lower_better')!.ratio).toBe(3 / 7);
    expect(findWorstGroup({ ref: 50, black: 0, white: 40 }, 'ref', 'higher_better')).toEqual({ group: 'black', ratio: Infinity });
  });
  test('directional ratio keeps one definition', () => {
    expect(directionalRatio(24.1, 8.3, 'lower_better')).toBeCloseTo(24.1 / 8.3, 12);
    expect(directionalRatio(40637, 38109, 'higher_better')).toBeCloseTo(38109 / 40637, 12);
    expect(directionalRatio(-1, 5, 'lower_better')).toBeNull();
  });
});

describe('compareToHP2030Benchmark wording follows benchmark_type', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { compareToHP2030Benchmark } = require('@/lib/equity-gap');
  const bench = (benchmark_type: string, year: number | null) => ({ x: { target: 8, year, objective_id: 'SDOH-01', description: '', direction: 'decrease', benchmark_type, applies_to: 'black' } });
  test.each([
    ['hp2030', 2030, 'HP2030 target'],
    ['parity', null, 'parity benchmark'],
    ['national_comparison', null, 'national comparison'],
  ])('%s', (type, year, phrase) => {
    const r = compareToHP2030Benchmark(24.1, 'x', bench(type as string, year as number | null));
    expect(r.interpretation).toContain(phrase);
    if (type !== 'hp2030') expect(r.interpretation).not.toContain('HP2030');
    expect(r.gap).toBeCloseTo(16.1, 10);
  });
});

describe('composite score: only HP2030 targets can be missed', () => {
  const mk = (race: string, v: number) => ({ indicator_id: 'x.hp', race_group: race, value: v, unit: 'usd' } as unknown as IndicatorRow);
  const bench = (benchmark_type: string) => ({ 'x.hp': { target: 78072, year: benchmark_type === 'hp2030' ? 2030 : null, objective_id: 'T', description: '', direction: 'increase', benchmark_type, applies_to: 'black' } as never });
  test('a parity / national_comparison benchmark does not add a "missed" 100; an hp2030 one does', () => {
    const none = computeEquityGapScore(mk('black', 50000), mk('white', 50000), 'higher_better');          // ratio 1 -> 0
    const parity = computeEquityGapScore(mk('black', 50000), mk('white', 50000), 'higher_better', bench('parity'));
    const nat = computeEquityGapScore(mk('black', 50000), mk('white', 50000), 'higher_better', bench('national_comparison'));
    const target = computeEquityGapScore(mk('black', 50000), mk('white', 50000), 'higher_better', bench('hp2030'));
    expect(parity).toBe(none); expect(nat).toBe(none);
    expect(target).toBeGreaterThan(none as number);
  });
});

describe('an "all" value that is only the plain average of the group rows is not a total (stat-apidata finding)', () => {
  // real served state rows (public/data/geo_shards/state/31.json, latest year)
  const hmda2024 = { aian: 19.333333333333332, all: 15.526775, asian: 10, black: 13.682678311499272, nhpi: 27.272727272727273, white: 7.345137392949089 };
  const mortality = { aian: 648.7, all: 573.1, asian: 371.9, black: 898.6, multiracial: 193.4, white: 752.9 };
  const poverty = { aian: 21.95, all: 10.6, asian: 11.12, black: 26.63, hispanic: 16.43, multiracial: 15.45, nhpi: 7.84, other: 15.35, white: 8.35 };
  const { referenceIsPlainGroupMean } = require('@/lib/disparity-stats');
  test('detected: HMDA 2024 (15.53 = mean of the rows, true statewide 8.31) and all-cause mortality (573.1 = mean)', () => {
    expect(referenceIsPlainGroupMean(hmda2024)).toBe(true);
    expect(referenceIsPlainGroupMean(mortality)).toBe(true);
  });
  test('not detected: a real weighted total (ACS poverty: 10.6 vs plain mean 15.4), zeros, too few groups, no total', () => {
    expect(referenceIsPlainGroupMean(poverty)).toBe(false);
    expect(referenceIsPlainGroupMean({ all: 0, a: 0, b: 0, c: 0, d: 0 })).toBe(false);
    expect(referenceIsPlainGroupMean({ all: 5, a: 5, b: 5 })).toBe(false);
    expect(referenceIsPlainGroupMean({ a: 1, b: 2, c: 3, d: 4 })).toBe(false);
  });
  test('a source family with a real published total (ACS, decennial, PEP, LODES) is never tested: a chance match cannot hide a valid ratio', () => {
    expect(referenceIsPlainGroupMean(hmda2024, 'all', 'acs')).toBe(false);
    expect(referenceIsPlainGroupMean(hmda2024, 'all', 'hmda')).toBe(true);
    expect(referenceIsPlainGroupMean(hmda2024, 'all', null)).toBe(true);
  });
  test('the disparity table shows no ratio, difference, PAR or CI against such a reference, and says why', () => {
    const r = computeGroupDisparities(hmda2024, 'lower_better', ['all', 'white', 'black', 'asian', 'aian', 'nhpi'], undefined, undefined, { black: 0.05 }, 0.05, { unit: 'percent_0_100' });
    for (const row of r.rows) expect(row).toMatchObject({ rr: null, rd: null, parPct: null, lnRRci95: null, pvalue: null, rrNote: 'reference_not_a_total' });
    const ok = computeGroupDisparities(poverty, 'lower_better', ['all', 'white', 'black'], undefined, undefined, { black: 0.05 }, 0.05, { unit: 'percent_0_100' });
    expect(ok.rows.find(x => x.race === 'black')!.rr).toBeCloseTo(26.63 / 10.6, 12);
  });
});
