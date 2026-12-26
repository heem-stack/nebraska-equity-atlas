import { rankGaps, type GapCandidate } from '@/lib/disparity-rank';

const c = (key: string, race: string, rate: number | null, refRate: number | null, direction: GapCandidate['direction'] = 'lower_better', se?: [number, number]): GapCandidate =>
  ({ key, race, rate, refRate, direction, seRate: se?.[0], seRef: se?.[1] });

describe('rankGaps', () => {
  test('ranks by the direction-aware ratio: worse off first, a group that is better off never outranks one that is worse off', () => {
    const r = rankGaps([
      c('income', 'black', 30000, 60000, 'higher_better'),   // rr 2.0 (worse)
      c('poverty', 'asian', 4, 10, 'lower_better'),           // rr 0.4 (much better: |ln| = 0.92 > ln 1.9)
      c('uninsured', 'hispanic', 19, 10, 'lower_better'),     // rr 1.9
    ]);
    expect(r.map((x) => x.key)).toEqual(['income', 'uninsured', 'poverty']);
  });
  test('higher_better is ranked on the inverted ratio (old code used raw race/ref)', () => {
    const r = rankGaps([c('grad', 'black', 60, 90, 'higher_better'), c('pov', 'black', 12, 10, 'lower_better')]);
    expect(r[0].key).toBe('grad'); expect(r[0].rr).toBeCloseTo(1.5, 12);
  });
  test('no standard error -> not tested (null), never an assumed significance', () => {
    const r = rankGaps([c('a', 'black', 30, 10), c('b', 'black', 5, 10)]);
    expect(r.every((x) => x.p === null && x.significant === null)).toBe(true);
  });
  test('with MOE-based SEs the test is real and BH counts only the tested candidates', () => {
    const r = rankGaps([
      c('big', 'black', 25, 10, 'lower_better', [1, 0.3]),    // far beyond its SE
      c('noise', 'white', 10.3, 10, 'lower_better', [1, 0.3]),
      c('untested', 'asian', 40, 10),                           // no SE
    ]);
    const by = Object.fromEntries(r.map((x) => [x.key, x]));
    expect(by.big.significant).toBe(true);
    expect(by.noise.significant).toBe(false);
    expect(by.untested.significant).toBeNull();
  });
  test('ties share a rank (1, 2, 2, 4) and the order is deterministic; no ratio is last and unranked', () => {
    const r = rankGaps([c('z', 'black', 20, 10), c('a', 'black', 20, 10), c('m', 'black', 30, 10), c('q', 'black', 15, 10), c('none', 'black', null, 10)]);
    expect(r.map((x) => x.key)).toEqual(['m', 'a', 'z', 'q', 'none']);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 2, 4, null]);
  });
  test('zero good-outcome rate is the worst ratio (Infinity) and ranks first', () => {
    const r = rankGaps([c('x', 'black', 0, 50, 'higher_better'), c('y', 'black', 40, 10)]);
    expect(r[0].key).toBe('x'); expect(r[0].rr).toBe(Infinity); expect(r[0].rank).toBe(1);
  });
});

import { rankWithMargins } from '@/lib/disparity-rank';
describe('rankWithMargins (cna-coverage-4: statistically indistinguishable groups do not get different ranks)', () => {
  test('clear separation gives certain ranks 1, 2, 3', () => {
    const r = rankWithMargins([{ key: 'a', value: 50, moe: 1 }, { key: 'b', value: 30, moe: 1 }, { key: 'c', value: 10, moe: 1 }]);
    expect(r.map(x => x.label)).toEqual(['1', '2', '3']);
    expect(r.every(x => x.certain && !x.untested)).toBe(true);
  });
  test('overlapping margins give a rank range, not a false order', () => {
    // a 20 +-5, b 18 +-5, c 3 +-1: a and b cannot be told apart (diff 2 < 7.07); both clearly ahead of c
    const r = Object.fromEntries(rankWithMargins([{ key: 'a', value: 20, moe: 5 }, { key: 'b', value: 18, moe: 5 }, { key: 'c', value: 3, moe: 1 }]).map(x => [x.key, x]));
    expect(r.a.label).toBe('1-2'); expect(r.b.label).toBe('1-2'); expect(r.c.label).toBe('3');
    expect(r.a.certain).toBe(false); expect(r.c.certain).toBe(true);
  });
  test('ascending order ranks the lowest first; a missing margin of error is decided by the estimate and flagged untested', () => {
    const r = rankWithMargins([{ key: 'hi', value: 9 }, { key: 'lo', value: 1 }], 'asc');
    expect(r.map(x => x.key)).toEqual(['lo', 'hi']);
    expect(r[0]).toMatchObject({ label: '1', untested: true });
  });
});
