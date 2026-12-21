import fs from 'node:fs';
import path from 'node:path';
import { approxCount, subjectDomains, totalIndicators, domainCount, indicatorCountApprox } from '../lib/seo-site';
import { domainChips } from '../lib/domain-chips';
import { CANONICAL_DOMAINS, canonicalDomain } from '../lib/data-guards';
import { FAQ } from '../lib/seo-faq';

const ROOT = path.resolve(__dirname, '..');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', f), 'utf8').replace(/^\uFEFF/, ''));

describe('site-wide counts come from the data, not from hand-typed or legacy numbers', () => {
  const registry = readJson('indicator_registry.json').indicators as Record<string, { domain?: string; supersededBy?: string; hidden?: boolean }>;
  const homeStats = readJson('home_stats.json') as { totalIndicators: number; totalDomains: number; domains: { domain: string; indicator_count: number }[] };
  const DOMAIN_INDICATOR_COUNTS: Record<string, number> = Object.fromEntries(homeStats.domains.map((d) => [d.domain, d.indicator_count]));
  const DOMAIN_INDICATOR_TOTAL = homeStats.totalIndicators;

  test('home_stats.json per-domain counts equal the registry (re-run build-home-stats.mjs if this fails)', () => {
    const expected: Record<string, number> = Object.fromEntries(CANONICAL_DOMAINS.map((d) => [d, 0]));
    for (const m of Object.values(registry)) {
      if (!m || m.supersededBy || m.hidden) continue;
      const d = canonicalDomain(m.domain);
      expect(d in expected).toBe(true);
      expected[d] += 1;
    }
    expect(DOMAIN_INDICATOR_COUNTS).toEqual(expected);
    expect(DOMAIN_INDICATOR_TOTAL).toBe(Object.values(expected).reduce((a, b) => a + b, 0));
  });

  test('the total and the domain count equal home_stats.json (refreshed by build-home-stats.mjs)', () => {
    expect(DOMAIN_INDICATOR_TOTAL).toBe(homeStats.totalIndicators);
    expect(totalIndicators).toBe(homeStats.totalIndicators);
    expect(domainCount).toBe(homeStats.totalDomains);
    expect(Object.keys(DOMAIN_INDICATOR_COUNTS)).toEqual(CANONICAL_DOMAINS);
    expect(subjectDomains).toHaveLength(domainCount);
  });

  test('copy rounds to the nearest ten and prints thousands separators', () => {
    expect(approxCount(1266)).toBe('1,270');
    expect(approxCount(1264)).toBe('1,260');
    expect(approxCount(42)).toBe('42');
    expect(indicatorCountApprox).toBe(approxCount(homeStats.totalIndicators));
  });

  test('no legacy bucket is ever presented as a subject area', () => {
    const labels = [...subjectDomains.map((d) => d.label), ...domainChips().map((c) => c.label)].join('|');
    expect(labels).not.toMatch(/\b(Other|Geographic|Population|Food Access|ZIP Code)\b/);
  });

  test('topic chips sum to the registry total and merge housing with infrastructure, as the Results filter does', () => {
    const chips = domainChips();
    expect(chips.reduce((n, c) => n + c.count, 0)).toBe(DOMAIN_INDICATOR_TOTAL);
    const housing = chips.find((c) => c.slug === 'housing');
    expect(housing?.count).toBe(DOMAIN_INDICATOR_COUNTS.housing + DOMAIN_INDICATOR_COUNTS.infrastructure);
    expect(chips.find((c) => c.slug === 'workforce')?.count).toBe(DOMAIN_INDICATOR_COUNTS.workforce_development);
    expect(chips.find((c) => c.slug === 'infrastructure')).toBeUndefined();
  });
});

describe('methodology copy stays true to the data standard', () => {
  const standard = fs.readFileSync(path.join(ROOT, 'docs', 'data-standard.md'), 'utf8');

  test('the reliability thresholds quoted in copy are the ones the standard states', () => {
    expect(standard).toMatch(/denominator < 100/);
    expect(standard).toMatch(/CV > 0\.40/);
    expect(standard).toMatch(/9 percentage points/);
  });

  test('FAQ answers state the suppression rules and the indicator/measure definitions without em dashes', () => {
    const joined = FAQ.map((f) => `${f.q} ${f.a}`).join('\n');
    expect(joined).toMatch(/fewer than 100 people or units/);
    expect(joined).toMatch(/coefficient of variation is above 0\.40/);
    expect(joined).toMatch(/wider than 9 percentage points/);
    expect(joined).toMatch(/An indicator is one distinct statistic/);
    expect(joined).toMatch(/A measure is one row in a results table/);
    expect(joined).not.toContain('\u2014');
  });

  test('page copy does not claim every race group is non-Hispanic (the RACE_BASIS_COPY gate)', () => {
    const OVERCLAIM = /\b(black|asian|aian|nhpi|multiracial|all (race|racial|single-race) (groups|categories))\b[^.\n<]{0,70}\b(mean|means|are|is|=)\s+(all\s+)?non-?hispanic/i;
    for (const f of ['app/methodology/page.tsx', 'lib/seo-faq.ts', 'app/page.tsx', 'app/search/page.tsx', 'app/results/page.tsx']) {
      expect(fs.readFileSync(path.join(ROOT, f), 'utf8')).not.toMatch(OVERCLAIM);
    }
  });
});
