/**
 * After the F97/F98 suppression rules, suppressed rows keep their raw value in the data. The analyze tools build
 * their per-indicator race summaries through buildCanMap and their ratios through dynRateRatio: neither may let a
 * suppressed or unreliable value, or a zero reference, through.
 */
import { buildCanMap, dynRateRatio } from '@/lib/analyze-can-map';
import { CANONICAL_DOMAINS, canonicalDomain } from '@/lib/data-guards';
import type { IndicatorRow } from '@/lib/types';

const row = (race: string, value: number, extra: Record<string, unknown> = {}) =>
  ({ indicator_id: 'acs5_2024.poverty_rate', domain: 'economics', geography_id: '31', race_group: race, value, year: 2024, ...extra }) as unknown as IndicatorRow;

describe('buildCanMap never carries a suppressed value', () => {
  it('drops a suppressed Black row even though it keeps its raw value', () => {
    const m = buildCanMap([row('black', 87.65, { suppressed: true, suppression_reason: 'low_n' }), row('white', 8.4)]);
    const s = m.get('acs5_2024.poverty_rate')!;
    expect(s.black).toBeNull();
    expect(s.white).toBe(8.4);
    expect(JSON.stringify([...m.values()])).not.toContain('87.65');
  });

  it('has no entry at all when every group is suppressed', () => {
    const m = buildCanMap([row('black', 12.5, { suppressed: true }), row('white', 9.1, { suppressed: true })]);
    expect(m.has('acs5_2024.poverty_rate')).toBe(false);
  });

  it('drops an estimate whose margin of error makes it unreliable (CV > 0.40)', () => {
    const m = buildCanMap([row('black', 5, { moe: 9 }), row('white', 8.4)]);
    expect(m.get('acs5_2024.poverty_rate')!.black).toBeNull();
  });

  it('keeps published values unchanged', () => {
    const s = buildCanMap([row('black', 26.6), row('white', 8.4)]).get('acs5_2024.poverty_rate')!;
    expect([s.black, s.white]).toEqual([26.6, 8.4]);
  });
});

describe('dynRateRatio', () => {
  it('is null for a zero reference, never Infinity or NaN', () => {
    expect(dynRateRatio({ black: 12, white: 0 }, 'black', 'white')).toBeNull();
  });
  it('is null when either group is missing', () => {
    expect(dynRateRatio({ black: 12 }, 'black', 'white')).toBeNull();
    expect(dynRateRatio(null, 'black', 'white')).toBeNull();
  });
  it('is the plain focus / reference ratio otherwise', () => {
    expect(dynRateRatio({ black: 26.6, white: 8.4 }, 'black', 'white')).toBeCloseTo(26.6 / 8.4, 6);
  });
});

describe('domain list', () => {
  it('is the 14 canonical domains, with legacy slugs resolving', () => {
    expect(CANONICAL_DOMAINS).toHaveLength(14);
    expect(canonicalDomain('justice')).toBe('criminal_justice');
    expect(canonicalDomain('workforce')).toBe('workforce_development');
  });
});
