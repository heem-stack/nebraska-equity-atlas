/** compareVerdict: the Value Comparison table never calls a difference "worse"/"better" unless it clears the two margins of error (stat-disparity, 2026-12-23). */
import { compareVerdict } from '@/lib/compare-data';

const base = { direction: 'lower_better' as const, comparable: true, zeroBelow: 0.05 };

describe('compareVerdict', () => {
  test('difference larger than sqrt(MOE_A^2 + MOE_B^2) is a real worse/better, tested', () => {
    const v = compareVerdict({ ...base, a: 20, b: 10, moeA: 3, moeB: 4 }); // threshold 5, diff 10
    expect(v).toEqual({ status: 'worse_a', tested: true, threshold: 5 });
    expect(compareVerdict({ ...base, a: 10, b: 20, moeA: 3, moeB: 4 })).toEqual({ status: 'better_a', tested: true, threshold: 5 });
  });
  test('a difference inside the margins of error is NOT called worse (old code coloured every non-zero difference)', () => {
    const v = compareVerdict({ ...base, a: 12, b: 10, moeA: 3, moeB: 4 }); // diff 2 < 5
    expect(v.status).toBe('within_moe');
  });
  test('a difference exactly at the threshold is not significant (strict >)', () => {
    expect(compareVerdict({ ...base, a: 15, b: 10, moeA: 3, moeB: 4 }).status).toBe('within_moe');
  });
  test('direction decides worse/better: higher_better with A lower is worse for A', () => {
    expect(compareVerdict({ ...base, direction: 'higher_better', a: 40000, b: 60000, moeA: 1000, moeB: 1000 }).status).toBe('worse_a');
  });
  test('no published MOE: the direction is reported but marked untested', () => {
    expect(compareVerdict({ ...base, a: 12, b: 10 })).toEqual({ status: 'worse_a', tested: false, threshold: null });
    expect(compareVerdict({ ...base, a: 12, b: 10, moeA: 2 })).toEqual({ status: 'worse_a', tested: false, threshold: null });
  });
  test('counts / ratios / indices (comparable=false) get no verdict: a bigger county simply has more', () => {
    expect(compareVerdict({ ...base, comparable: false, a: 90000, b: 1200, moeA: 1, moeB: 1 }).status).toBe('not_comparable');
  });
  test('neutral direction gets no verdict; a difference that prints as zero is a tie; missing values are none', () => {
    expect(compareVerdict({ ...base, direction: 'neutral', a: 5, b: 1 }).status).toBe('no_direction');
    expect(compareVerdict({ ...base, a: 10.01, b: 10 }).status).toBe('tie');
    expect(compareVerdict({ ...base, a: null, b: 10 }).status).toBe('none');
  });
});

describe('compareVerdict with the reliability standard', () => {
  const rel = (level: string) => ({ unit: 'percent_0_100', source_family: 'acs' as const, geography_level: level, race: 'black' });
  test('both figures reliable: the verdict is unchanged', () => {
    expect(compareVerdict({ ...base, a: 25, b: 10, moeA: 2.5, moeB: 1, inputA: rel('county'), inputB: rel('county') }).status).toBe('worse_a');
  });
  test('a figure with a coefficient of variation above 30% (unreliable) or no published margin of error at county level gives no verdict', () => {
    expect(compareVerdict({ ...base, a: 8, b: 20, moeA: 4.4, moeB: 1, inputA: rel('county'), inputB: rel('county') }).status).toBe('not_enough_reliable_data');
    expect(compareVerdict({ ...base, a: 25, b: 10, inputA: rel('county'), inputB: rel('county') }).status).toBe('not_enough_reliable_data');
  });
  test('without reliability inputs the old behaviour is kept', () => {
    expect(compareVerdict({ ...base, a: 12, b: 10 }).status).toBe('worse_a');
  });
});

describe('buildCatalog offers only indicators with PUBLISHED rows when the meta says how many', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { buildCatalog } = require('@/lib/compare-data');
  const reg = {
    ids: () => ['a_rate', 'b_rate'],
    get: (id: string) => ({ domain: 'health', label: id, source: 's' }),
    label: (id: string) => `Title ${id}`,
  };
  test('rows that are all suppressed (levels > 0, published 0) are not offered; they are listed as unavailable', () => {
    const r = buildCatalog(reg, [
      { id: 'a_rate', levels: { county: 10 }, published: { county: 10 } },
      { id: 'b_rate', levels: { county: 10 }, published: { county: 0 } },
    ]);
    expect(r.entries.map((e: { id: string }) => e.id)).toEqual(['a_rate']);
    expect(r.unavailable.map((u: { id: string }) => u.id)).toEqual(['b_rate']);
  });
  test('without `published` the old behaviour (levels) is kept', () => {
    const r = buildCatalog(reg, [{ id: 'a_rate', levels: { county: 10 } }, { id: 'b_rate', levels: { county: 10 } }]);
    expect(r.entries.length).toBe(2);
  });
});
