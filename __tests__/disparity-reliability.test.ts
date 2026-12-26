/**
 * Reliability standard applied to the disparity statistics (stat-disparity, 2026-12-23; contract: fix-reports/reliability-standard.md).
 */
import { NOT_ENOUGH_RELIABLE, pairReliability } from '@/lib/disparity-reliability';
import { rankGaps } from '@/lib/disparity-rank';
import { computeGroupDisparities } from '@/lib/disparity-metrics';
import type { ReliabilityInput } from '@/lib/reliability';

const cell = (value: number, moe: number | null, extra: Partial<ReliabilityInput> = {}): ReliabilityInput =>
  ({ value, moe, unit: 'percent_0_100', source_family: 'acs', geography_level: 'county', race: 'black', ...extra });
const REF = (value: number, moe: number | null, extra: Partial<ReliabilityInput> = {}) => cell(value, moe, { race: 'all', ...extra });

describe('pairReliability', () => {
  test('two reliable ACS estimates pass and expose the classifier standard errors', () => {
    const p = pairReliability(cell(25, 2.5), REF(10, 0.3));
    expect(p.ok).toBe(true); expect(p.reason).toBeNull();
    expect(p.seGroup).toBeCloseTo(2.5 / 1.645, 9); expect(p.seRef).toBeCloseTo(0.3 / 1.645, 9);
  });
  test('an unreliable group value (CV 30-40%) fails; so does a suppressed one and a group with no residents', () => {
    expect(pairReliability(cell(8, 4.4), REF(10, 0.3)).ok).toBe(false); // CV = 4.4/1.645/8 = 0.33
    expect(pairReliability(cell(25, 2.5, { suppressed: true }), REF(10, 0.3)).ok).toBe(false);
    expect(pairReliability(cell(0, null, { group_population: 0, unit: 'percent_0_100' }), REF(10, 0.3)).ok).toBe(false);
  });
  test('unreported precision passes only at state level (or county-all), never for a race at county level', () => {
    expect(pairReliability(cell(25, null, { geography_level: 'state' }), REF(10, null, { geography_level: 'state' })).ok).toBe(true);
    expect(pairReliability(cell(25, null, { geography_level: 'county' }), REF(10, null, { geography_level: 'county' })).ok).toBe(false);
  });
  test('a ratio whose own CV fails is not ok even when each input is merely "caution"', () => {
    // each CV 0.25 (caution), ratio CV sqrt(0.25^2*2) = 0.35 -> unreliable
    const moe = 0.25 * 1.645 * 20;
    expect(pairReliability(cell(20, moe), REF(20, moe)).ok).toBe(false);
  });
});

describe('rankGaps applies the standard', () => {
  test('a comparison with unreliable inputs has no ratio, rank or star, is left out of the BH family, and says why', () => {
    const r = rankGaps([
      { key: 'good', race: 'black', rate: 25, refRate: 10, direction: 'lower_better', groupInput: cell(25, 2.5), refInput: REF(10, 0.3) },
      { key: 'noisy', race: 'asian', rate: 8, refRate: 10, direction: 'lower_better', groupInput: cell(8, 4.4), refInput: REF(10, 0.3) },
    ]);
    const by = Object.fromEntries(r.map(x => [x.key, x]));
    expect(by.good.significant).toBe(true); expect(by.good.rank).toBe(1);
    expect(by.noisy).toMatchObject({ rr: null, rank: null, p: null, significant: null, withheld: NOT_ENOUGH_RELIABLE });
    expect(r[r.length - 1].key).toBe('noisy');
  });
  test('standard errors come from the classifier, not from the numbers passed in', () => {
    const r = rankGaps([{ key: 'x', race: 'black', rate: 25, refRate: 10, direction: 'lower_better', seRate: 999, seRef: 999, groupInput: cell(25, 2.5), refInput: REF(10, 0.3) }]);
    expect(r[0].significant).toBe(true);
  });
});

describe('computeGroupDisparities applies the standard when asked', () => {
  const gv = { all: 10, white: 8, black: 25, hispanic: 9 };
  test('unreported margins of error at county level: no ratio, difference, PAR%, CI or star for race rows', () => {
    const r = computeGroupDisparities(gv, 'lower_better', ['all', 'white', 'black'], undefined, undefined, { black: 0.05 }, 0.05,
      { unit: 'percent_0_100', reliability: { level: 'county', sourceFamily: 'acs' } });
    for (const row of r.rows) expect(row).toMatchObject({ rr: null, rd: null, parPct: null, lnRRci95: null, pvalue: null, significant: null, rrNote: 'not_enough_reliable_data' });
  });
  test('with published margins of error the same table is computed from the classifier SEs and the BH family only holds passing rows', () => {
    const r = computeGroupDisparities(gv, 'lower_better', ['all', 'white', 'black', 'hispanic'], undefined, undefined, { black: 0.05 }, 0.05,
      { unit: 'percent_0_100', moeByRace: { all: 0.3, white: 0.6, black: 2.5, hispanic: 7 }, reliability: { level: 'county', sourceFamily: 'acs' } });
    const by = Object.fromEntries(r.rows.map(x => [x.race, x]));
    expect(by.black.significant).toBe(true);
    expect(by.black.rr).toBeCloseTo(2.5, 12);
    expect(by.hispanic.rrNote).toBe('not_enough_reliable_data'); // CV = 7/1.645/9 = 0.47: suppressed
    expect(by.hispanic.significant).toBeNull();
  });
  test('without opts.reliability the legacy behaviour is unchanged', () => {
    const r = computeGroupDisparities(gv, 'lower_better', ['all', 'black']);
    expect(r.rows[0].rr).toBeCloseTo(2.5, 12);
  });
});

describe('modeled estimates are never ranked with observed values (topic-vital-deaths-5)', () => {
  const places = (v: number) => ({ value: v, moe: 1, unit: 'percent_0_100', source_family: 'places' as const, geography_level: 'county', race: 'black' });
  test('pairReliability flags modeled, rankGaps withholds the rank with its own reason', () => {
    const p = pairReliability(places(20), { ...places(10), race: 'all' });
    expect(p.modeled).toBe(true); expect(p.ok).toBe(true);
    const r = rankGaps([{ key: 'x', race: 'black', rate: 20, refRate: 10, direction: 'lower_better', groupInput: places(20), refInput: { ...places(10), race: 'all' } }]);
    expect(r[0]).toMatchObject({ rr: null, rank: null, withheld: 'Modeled estimate: not ranked together with observed values' });
  });
});
