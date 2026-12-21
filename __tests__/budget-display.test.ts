import {
  BURDEN_DOMAINS,
  formatDisparity,
  groupToHighlight,
  isPlaceholderData,
  formatShare,
  formatUsd,
} from '../lib/budget-display';

describe('formatDisparity: a tiny real ratio is never shown as 0.0x', () => {
  it('shows "No data" when the ratio could not be computed', () => {
    expect(formatDisparity(null)).toBe('No data');
    expect(formatDisparity(undefined)).toBe('No data');
    expect(formatDisparity(NaN)).toBe('No data');
    expect(formatDisparity(Infinity)).toBe('No data');
  });

  it('keeps a tiny positive ratio visible with enough digits to tell rows apart (NHPI 0.4% share vs White 81% = 0.005)', () => {
    expect(formatDisparity(0.0049)).toBe('0.0049\u00d7');
    expect(formatDisparity(0.0037)).toBe('0.0037\u00d7');
    expect(formatDisparity(0.00584)).toBe('0.0058\u00d7');
    expect(formatDisparity(0.0001)).toBe('0.0001\u00d7');
  });

  it('only a ratio below 0.0001 is shown as a bound, spelled out so no text extractor can mangle it', () => {
    expect(formatDisparity(0.00004)).toBe('under 0.0001\u00d7');
    expect(formatDisparity(0.00004)).not.toMatch(/[<>']/);
  });

  it('shows an exact zero as 0× (no contract dollars at all), not as missing', () => {
    expect(formatDisparity(0)).toBe('0×');
  });

  it('uses two significant digits below 0.1, two decimals below 1, and one decimal otherwise', () => {
    expect(formatDisparity(0.05)).toBe('0.05\u00d7');
    expect(formatDisparity(0.078)).toBe('0.078\u00d7');
    expect(formatDisparity(0.78)).toBe('0.78\u00d7');
    expect(formatDisparity(1)).toBe('1.0×');
    expect(formatDisparity(4.91)).toBe('4.9×');
  });
});

describe('groupToHighlight: "most underserved" respects the direction of the domain', () => {
  const est = [
    { label: 'White', perCapita: 400 },
    { label: 'Asian', perCapita: 151 },
    { label: 'Black/African American', perCapita: 741 },
  ];

  it('treats criminal justice as a burden domain', () => {
    expect(BURDEN_DOMAINS.has('criminal_justice')).toBe(true);
    expect(BURDEN_DOMAINS.has('health')).toBe(false);
  });

  it('investment domains: the group with the LOWEST per-capita spending is the most underserved', () => {
    expect(groupToHighlight('health', est)).toEqual({ kind: 'underserved', label: 'Asian', perCapita: 151 });
  });

  it('criminal justice: the lowest-cost group (Asian) is NOT underserved; the highest system cost is shown instead', () => {
    const h = groupToHighlight('criminal_justice', est);
    expect(h).toEqual({ kind: 'highest-burden', label: 'Black/African American', perCapita: 741 });
  });

  it('returns null when there are no estimates', () => {
    expect(groupToHighlight('health', [])).toBeNull();
  });
});

describe('isPlaceholderData', () => {
  it('is true for synthetic / illustrative metadata', () => {
    expect(isPlaceholderData({ is_synthetic: true })).toBe(true);
    expect(isPlaceholderData({ source: 'illustrative / model-based — no verified source' })).toBe(true);
  });
  it('is false for real data and for missing metadata', () => {
    expect(isPlaceholderData({ is_synthetic: false, source: 'NDAS procurement records' })).toBe(false);
    expect(isPlaceholderData(undefined)).toBe(false);
    expect(isPlaceholderData(null)).toBe(false);
  });
});

describe('formatShare: a sub-1% share keeps a second decimal so rows are distinguishable', () => {
  it('shows 2 decimals under 1% and 1 decimal otherwise', () => {
    expect(formatShare(0.0037)).toBe('0.37%');
    expect(formatShare(0.0051)).toBe('0.51%');
    expect(formatShare(0.0952)).toBe('9.5%');
    expect(formatShare(0.902)).toBe('90.2%');
    expect(formatShare(0)).toBe('0.00%');
  });
});

describe('formatUsd: dollars always carry thousands separators', () => {
  it('groups thousands', () => {
    expect(formatUsd(2191)).toBe('$2,191');
    expect(formatUsd(741.4)).toBe('$741');
    expect(formatUsd(1234567.891, 2)).toBe('$1,234,567.89');
    expect(formatUsd(12.5, 2)).toBe('$12.50');
  });
});
