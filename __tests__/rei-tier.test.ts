import { notRatedSentence, reiTier, reiColor, worstDomain, isRated, notRatedReason, findReiRow, parityColor, TIER_CUTS, MIXED_DOMAIN_PARITY } from '../lib/rei-tier';

// domain_scores are PARITY scores (0-100, higher = more equitable). v1 stored disparity (IoD) there, so the card, the Analyze tool and the tier each read it differently.
describe('REI tier labels never contradict a domain breakdown', () => {
  test('plain thresholds without domain scores (91 / 67 / 50 = rate ratio 1.1 / 1.5 / 2.0)', () => {
    expect(reiTier(95)).toBe('Strong equity');
    expect(reiTier(80)).toBe('Moderate equity');
    expect(reiTier(60)).toBe('Significant disparity');
    expect(reiTier(40)).toBe('Severe disparity');
    expect(TIER_CUTS).toEqual({ strong: 91, moderate: 67, significant: 50 });
  });
  test('the tier is decided on the whole-number score the reader sees', () => {
    expect(reiTier(90.5)).toBe('Strong equity'); // shown as 91
    expect(reiTier(90.4)).toBe('Moderate equity'); // shown as 90
    expect(reiTier(66.5)).toBe('Moderate equity'); // shown as 67
    expect(reiTier(49.4)).toBe('Severe disparity');
  });
  test('a strong REI with one domain in the large-disparity band is "Mixed equity" (parity input, not IoD)', () => {
    const scores = { education: 100, housing: 99, economics: 96, social_justice: 39 };
    expect(reiTier(95, scores)).toBe('Mixed equity');
    expect(reiColor(95, scores)).toBe('#FDB81E');
    expect(MIXED_DOMAIN_PARITY).toBe(67);
  });
  test('a strong REI with only mild domain gaps stays strong', () => {
    expect(reiTier(95, { education: 100, housing: 99, economics: 96 })).toBe('Strong equity');
  });
  test('a low REI is never upgraded by the guard', () => {
    expect(reiTier(40, { health: 20 })).toBe('Severe disparity');
  });
  test('worstDomain returns the domain with the LOWEST parity', () => {
    expect(worstDomain({ a: 97, b: 39, c: 90 })).toEqual({ domain: 'b', iod: 61, equity: 39 });
    expect(worstDomain({})).toBeNull();
    expect(worstDomain(undefined)).toBeNull();
  });
  test('parityColor uses the same cut points', () => {
    expect([95, 80, 40].map(parityColor)).toEqual(['#00A91C', '#C05600', '#D54309']);
  });
});

describe('a not-rated row never reads as a score', () => {
  test('isRated is false for null, status not_rated and non-numbers; true for a rated row and for an old numeric row', () => {
    expect(isRated(null)).toBe(false);
    expect(isRated({ status: 'not_rated', rei: null, reason: 'x' })).toBe(false);
    expect(isRated({ status: 'not_rated', rei: 50 })).toBe(false);
    expect(isRated({ rei: null })).toBe(false);
    expect(isRated({ status: 'rated', rei: 61.2 })).toBe(true);
    expect(isRated({ rei: 61.2 })).toBe(true);
  });
  test('the reason is shown, with a generic fallback', () => {
    expect(notRatedReason({ rei: null, reason: 'Only 1 domain with reliable race-by-race data (at least 2 needed)' })).toMatch(/Only 1 domain/);
    expect(notRatedReason({ rei: null })).toMatch(/Too few/);
  });
});

describe('the not-rated sentence', () => {
  test('names the cause and says whether verified gaps exist', () => {
    expect(notRatedSentence({ cause: 'no_denominator', gaps: [{}] })).toMatch(/not shown because too few groups have published population counts of at least 100\. The Black–White gaps listed/);
    expect(notRatedSentence({ cause: 'small_or_suppressed', gaps: [] })).toMatch(/large enough to be reported without suppression\. No individual Black–White gap can be verified/);
    expect(notRatedSentence(null)).toMatch(/race-specific values reported/);
  });
});

describe('findReiRow matches exactly (v1 matched any id that ended with the row id)', () => {
  const rows = [{ geo_id: '31', geo_type: 'state' }, { geo_id: '31055', geo_type: 'county' }, { geo_id: 'Omaha', geo_type: 'city' }, { geo_id: 'Grand Island', geo_type: 'city' }];
  test('state, county, long IPUMS-style code, city by name', () => {
    expect(findReiRow(rows, '31')?.geo_type).toBe('state');
    expect(findReiRow(rows, '31055')?.geo_id).toBe('31055');
    expect(findReiRow(rows, '4000000031055')?.geo_id).toBe('31055');
    expect(findReiRow(rows, 'city_omaha')?.geo_id).toBe('Omaha');
    expect(findReiRow(rows, 'City:Grand Island')?.geo_id).toBe('Grand Island');
  });
  test('a ZIP code that ends in 31 is not the state, and an unknown place has no row', () => {
    expect(findReiRow(rows, '68131')).toBeNull();
    expect(findReiRow(rows, '68031')).toBeNull();
    expect(findReiRow(rows, 'city_nowhere')).toBeNull();
    expect(findReiRow(rows, '')).toBeNull();
    expect(findReiRow(rows, undefined)).toBeNull();
  });
});
