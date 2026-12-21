import {
  BURDEN_DOMAINS,
  formatDisparity,
  groupToHighlight,
  isPlaceholderData,
} from '../lib/budget-display';

describe('formatDisparity: a tiny real ratio is never shown as 0.0x', () => {
  it('shows "No data" when the ratio could not be computed', () => {
    expect(formatDisparity(null)).toBe('No data');
    expect(formatDisparity(undefined)).toBe('No data');
    expect(formatDisparity(NaN)).toBe('No data');
    expect(formatDisparity(Infinity)).toBe('No data');
  });

  it('keeps a tiny positive ratio visibly non-zero (NHPI 0.4% share vs White 81% = 0.005)', () => {
    expect(formatDisparity(0.0049)).toBe('<0.01×');
    expect(formatDisparity(0.0001)).toBe('<0.01×');
  });

  it('shows an exact zero as 0× (no contract dollars at all), not as missing', () => {
    expect(formatDisparity(0)).toBe('0×');
  });

  it('uses two decimals below 0.1 and one decimal otherwise', () => {
    expect(formatDisparity(0.05)).toBe('0.05×');
    expect(formatDisparity(0.78)).toBe('0.8×');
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
