/**
 * The budget page's race comparisons use modeled per-capita estimates and contract shares. After the suppression rules,
 * a flagged estimate keeps its raw value in the data; the page must never show or compare it, and a zero reference must
 * give no ratio.
 */
import { publishedPerCapita, guardedRatio } from '@/lib/budget-guards';
import { safeRateRatio, canonicalDomain, domainLabel, CANONICAL_DOMAINS } from '@/lib/data-guards';

describe('publishedPerCapita', () => {
  it('returns the value of a published estimate', () => {
    expect(publishedPerCapita({ per_capita_usd: 412.5 })).toBe(412.5);
  });
  it('never returns a suppressed estimate even though its raw value is present', () => {
    expect(publishedPerCapita({ per_capita_usd: 9876.54, suppressed: true, suppression_reason: 'low_n' })).toBeNull();
    expect(publishedPerCapita({ per_capita_usd: 9876.54, suppressed: 1 })).toBeNull();
  });
  it('drops an estimate whose margin of error makes it unreliable (CV > 0.40)', () => {
    expect(publishedPerCapita({ per_capita_usd: 10, moe: 30 })).toBeNull();
  });
  it('is null for a missing estimate', () => {
    expect(publishedPerCapita(undefined)).toBeNull();
  });
});

describe('guardedRatio', () => {
  it('is null for a zero or missing reference, never Infinity or NaN', () => {
    expect(guardedRatio(120, 0, 'usd', 2)).toBeNull();
    expect(guardedRatio(120, null, 'usd', 2)).toBeNull();
  });
  it('is null for a zero or missing focal value (no estimate)', () => {
    expect(guardedRatio(0, 100, 'usd', 2)).toBeNull();
    expect(guardedRatio(null, 100, 'usd', 2)).toBeNull();
  });
  it('rounds the plain focal / reference ratio otherwise', () => {
    expect(guardedRatio(150, 200, 'usd', 2)).toBe(0.75);
    expect(guardedRatio(1, 3, 'usd', 3)).toBe(0.333);
  });
  it('gives no ratio when a suppressed side was dropped before comparison', () => {
    const suppressed = publishedPerCapita({ per_capita_usd: 55, suppressed: true });
    expect(guardedRatio(300, suppressed, 'usd', 2)).toBeNull();
  });
});

describe('contract-share ratio (proportions)', () => {
  it('is null for a zero reference share and finite otherwise', () => {
    expect(safeRateRatio({ value: 0.2, unit: 'proportion' }, { value: 0, unit: 'proportion' })).toBeNull();
    expect(safeRateRatio({ value: 0.1, unit: 'proportion' }, { value: 0.4, unit: 'proportion' })).toBeCloseTo(0.25, 6);
  });
  it('refuses mixed units', () => {
    expect(safeRateRatio({ value: 5, unit: 'usd' }, { value: 0.4, unit: 'proportion' })).toBeNull();
  });
});

describe('domains', () => {
  it('workforce resolves to the canonical slug and the site-wide label', () => {
    expect(canonicalDomain('workforce')).toBe('workforce_development');
    expect(domainLabel('workforce_development')).toBe('Workforce Development');
    expect(canonicalDomain('justice')).toBe('criminal_justice');
  });
  it('every spending domain the page offers is a canonical domain (or the budget-only "other" bucket)', () => {
    const offered = ['health', 'education', 'infrastructure', 'criminal_justice', 'social_services', 'child_family_welfare', 'workforce_development', 'housing'];
    for (const d of offered) expect(CANONICAL_DOMAINS).toContain(d);
  });
});
