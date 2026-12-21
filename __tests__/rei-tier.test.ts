import { reiTier, reiColor, worstDomain } from '../lib/rei-tier';

describe('REI tier labels never contradict a domain breakdown', () => {
  test('plain thresholds without domain scores', () => {
    expect(reiTier(83)).toBe('Strong equity');
    expect(reiTier(60)).toBe('Moderate equity');
    expect(reiTier(40)).toBe('Significant disparity');
    expect(reiTier(10)).toBe('Severe disparity');
  });
  test('Wahoo: REI 83 with Social Justice IoD 61 (equity 39) is not "Strong equity"', () => {
    const scores = { education: 0, housing: 1, economics: 4, social_justice: 61 };
    expect(reiTier(83, scores)).toBe('Mixed equity');
    expect(reiColor(83, scores)).toBe('#FDB81E');
  });
  test('a strong REI with only mild domain gaps stays strong', () => {
    expect(reiTier(83, { education: 0, housing: 1, economics: 4 })).toBe('Strong equity');
  });
  test('a low REI is never upgraded by the guard', () => {
    expect(reiTier(40, { health: 80 })).toBe('Significant disparity');
  });
  test('worstDomain returns the domain with the largest IoD', () => {
    expect(worstDomain({ a: 3, b: 61, c: 10 })).toEqual({ domain: 'b', iod: 61, equity: 39 });
    expect(worstDomain({})).toBeNull();
    expect(worstDomain(undefined)).toBeNull();
  });
});
