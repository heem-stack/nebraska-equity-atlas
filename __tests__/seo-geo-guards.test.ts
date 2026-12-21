/**
 * The data layer behind the /nebraska/* pages must obey the same guards as /results: never print a race
 * ratio the registry says is not comparable (or whose inputs are zero), always name the race basis, and
 * count indicators from the registry (distinct ids, never more than the statewide total).
 */
import {
  POPULATION_MEASURE,
  getCities,
  getCountyTable,
  getCounties,
  getFindings,
  getRaceBasisCaptions,
  getSiteCounts,
  mergedTopics,
  geoDescription,
  geoTitle,
  type RaceTable,
} from '../lib/seo-geo';
import { domainChips } from '../lib/domain-chips';

const bigGroups = { white: 50000, black: 20000 };

function table(poverty: { white?: number; black?: number }, income: { white?: number; black?: number } = {}): RaceTable {
  return {
    [POPULATION_MEASURE.id]: bigGroups,
    acs_poverty_rate: poverty,
    acs_median_household_income: income,
  } as RaceTable;
}

describe('seo-geo findings guards', () => {
  it('prints a ratio sentence when both published values are valid', () => {
    const f = getFindings('Testland', table({ white: 8, black: 28 }), 'county');
    expect(f).toHaveLength(1);
    expect(f[0].text).toMatch(/3\.5 times/);
  });

  it('prints no ratio when the White reference rate is zero', () => {
    expect(getFindings('Testland', table({ white: 0, black: 28 }), 'county')).toHaveLength(0);
  });

  it('prints no ratio when the group value is missing (suppressed values never reach the table)', () => {
    expect(getFindings('Testland', table({ white: 8 }), 'county')).toHaveLength(0);
  });

  it('prints an income sentence only for a real gap, with registry formatting', () => {
    const f = getFindings('Testland', table({}, { white: 90000, black: 45000 }), 'county');
    expect(f).toHaveLength(1);
    expect(f[0].text).toContain('$45,000');
    expect(f[0].text).toContain('$90,000');
    expect(getFindings('Testland', table({}, { white: 90000, black: 85000 }), 'county')).toHaveLength(0);
  });

  it('needs enough residents in the group to write a gap sentence', () => {
    const t = table({ white: 8, black: 28 });
    (t[POPULATION_MEASURE.id] as Record<string, number>).black = 300;
    expect(getFindings('Testland', t, 'county')).toHaveLength(0);
  });
});

describe('seo-geo race basis and counts', () => {
  it('has a registry race-basis caption for the compared indicators', () => {
    const captions = getRaceBasisCaptions();
    expect(captions.length).toBeGreaterThan(0);
    captions.forEach((c) => expect(c.caption.length).toBeGreaterThan(10));
  });

  it('counts indicators as distinct registry ids: a county never has more than the statewide total', () => {
    const site = getSiteCounts();
    expect(site.indicators).toBeGreaterThan(500);
    expect(site.topics).toBe(domainChips().length); // the /results Topic menu list (Housing + Infrastructure together)
    for (const c of getCounties().slice(0, 12)) {
      const t = getCountyTable(c.fips);
      expect(t.indicatorCount).toBeLessThanOrEqual(site.indicators);
      expect(t.domains.reduce((n, d) => n + d.indicators, 0)).toBeLessThanOrEqual(t.indicatorCount);
      expect(mergedTopics(t.domains).length).toBeLessThanOrEqual(site.topics);
      expect(t.dataPoints).toBeGreaterThanOrEqual(t.indicatorCount);
    }
  });

  it('keeps "City" when it is part of a real place name (shard names are already plain)', () => {
    const slugs = new Set(getCities().map((c) => c.slug));
    expect(slugs.has('south-sioux-city')).toBe(true);
    expect(slugs.has('south-sioux')).toBe(false);
    expect(slugs.has('nebraska')).toBe(false);
    expect(getCities().find((c) => c.slug === 'south-sioux-city')?.name).toBe('South Sioux City');
  });

  it('writes titles and descriptions that stay within search-result length', () => {
    for (const geo of getCounties().slice(0, 12)) {
      expect(geoTitle(geo).length).toBeLessThanOrEqual(45);
      const d = geoDescription(geo);
      expect(d.length).toBeLessThanOrEqual(160);
      expect(d).not.toMatch(/\ufffd|undefined|NaN/);
    }
  });
});
