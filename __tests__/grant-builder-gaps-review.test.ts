/**
 * Follow-ups from the independent review of the grant builder change: each test names the defect it pins.
 *  R1 the narrative's subject gap is chosen from the whole ranked list, not from the 8 rows shown;
 *  R2 a measure the registry cannot name (QWI "by industry") is never printed unnamed;
 *  R3 cleanSource never garbles a real source;
 *  R4 the ratio cap is two-sided; R5 data older than MIN_GAP_YEAR is not used;
 *  R7 the homeownership clause reads as a sentence and carries its own citation;
 *  R8 partial names resolve only when unambiguous.
 */
import {
  MIN_GAP_YEAR,
  buildShardGaps,
  cleanSource,
  fillMissingDomains,
  homeownershipClauseFromGaps,
  homeownershipGapFigure,
  rankedUniqueGaps,
  resolvePlaceName,
  resolveTractInput,
  strongestWorseOffGap,
  type GapBase,
} from '../lib/grant-builder-gaps';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';

const gap = (over: Partial<GapBase>): GapBase => ({
  indicator_id: 'acs_unemployment_rate', label: 'Unemployment Rate', domain: 'workforce_development', black: 10, white: 5, rate_ratio: 2,
  unit: 'percent_0_100', vintage: 'ACS 2020–2024', scope: 'statewide', ...over,
});

describe('R1: the narrative looks at every ranked gap, not only the 8 shown', () => {
  test('an education gap ranked 12th is still found for a Title I narrative', () => {
    const arrests = Array.from({ length: 11 }, (_, i) =>
      gap({ indicator_id: 'justice.arrests', label: `Arrest category ${i}`, domain: 'criminal_justice', black: 10 + i, white: 1, rate_ratio: 10 + i }));
    const edu = gap({ indicator_id: 'education.graduation_4yr_cohort_race', label: 'Graduation', domain: 'education', black: 70, white: 90, rate_ratio: 0.78 });
    const all = rankedUniqueGaps([...arrests, edu]);
    expect(all).toHaveLength(12);
    expect(all.slice(0, 8)).not.toContain(edu); // the old top-8 cut dropped it
    expect(strongestWorseOffGap(all, (g) => g.domain === 'education')).toBe(edu);
  });
});

describe('R2/R4/R5: buildShardGaps refuses what it cannot state honestly', () => {
  const meta = (over: Record<string, unknown>) => ({
    label: 'Earnings', domain: 'economics', unit: 'usd', decimals: 0, kind: 'amount', direction: 'higher_better', comparableAcrossRaces: true,
    measureType: 'median', source: 'U.S. Census Bureau, QWI', ...over,
  });
  const registry = createRegistry({
    schemaVersion: 1,
    indicators: {
      by_industry: meta({ label: 'Average monthly earnings by industry (QWI)' }),
      named_measure: meta({ label: 'Earnings (all)', measures: { male: { label: 'Earnings, male' } } }),
      pct: meta({ label: 'Rate', unit: 'percent_0_100', kind: 'share', measureType: 'share' }),
    },
  } as unknown as IndicatorRegistry);
  const r = (indicator_id: string, race_group: string, year: number, value: number, measure?: string) => ({ indicator_id, race_group, year, value, measure, moe: Math.max(Math.abs(value) * 0.02, 0.001) });
  const base = { registry, domainOf: (d: string) => d, scope: 'zip' as const, domains: ['economics'], primaryRaceKey: 'black', comparisonRaceKey: 'white' };

  test('R2: a measure with no label of its own is skipped, a measure with its own label is kept under that label', () => {
    const rows = [
      r('by_industry', 'black', 2024, 4670, 'industry_62'), r('by_industry', 'white', 2024, 6060, 'industry_62'),
      r('by_industry', 'black', 2024, 3100, 'industry_31'), r('by_industry', 'white', 2024, 5100, 'industry_31'),
      r('named_measure', 'black', 2024, 3000, 'male'), r('named_measure', 'white', 2024, 4000, 'male'),
    ];
    const out = buildShardGaps({ ...base, rows });
    expect(out.map((g) => g.label)).toEqual(['Earnings, male']);
  });

  test('R4: a ratio of 1/20 or smaller is dropped exactly like one of 20 or more', () => {
    const rows = [r('pct', 'black', 2024, 0.5), r('pct', 'white', 2024, 20)]; // 0.025
    expect(buildShardGaps({ ...base, rows })).toEqual([]);
    const ok = [r('pct', 'black', 2024, 2), r('pct', 'white', 2024, 20)]; // 0.1
    expect(buildShardGaps({ ...base, rows: ok })).toHaveLength(1);
  });

  test('R5: data older than MIN_GAP_YEAR is not used, the newest published pair is', () => {
    expect(MIN_GAP_YEAR).toBeGreaterThanOrEqual(2015);
    const stale = [r('pct', 'black', 2012, 30), r('pct', 'white', 2012, 10)];
    expect(buildShardGaps({ ...base, rows: stale })).toEqual([]);
    const mixed = [...stale, r('pct', 'black', 2023, 30), r('pct', 'white', 2023, 15)];
    const out = buildShardGaps({ ...base, rows: mixed });
    expect(out).toHaveLength(1);
    expect(out[0].rate_ratio).toBeCloseTo(2, 5);
  });
});

describe('R3: cleanSource', () => {
  test('keeps a slash between institutions', () => {
    expect(cleanSource('Consumer Financial Protection Bureau / FFIEC, Home Mortgage Disclosure Act')).toBe('Consumer Financial Protection Bureau / FFIEC, Home Mortgage Disclosure Act');
  });
  test('drops an API path but keeps the sentence after it, and keeps a real caveat in parentheses', () => {
    expect(cleanSource('FBI Crime Data Explorer via api.data.gov /arrest/state/NE; denominator Census PEP race-alone pop (Hispanics included)'))
      .toBe('FBI Crime Data Explorer via api.data.gov; denominator Census PEP race-alone pop (Hispanics included)');
  });
  test('nested parentheses stay balanced', () => {
    expect(cleanSource('HUD, Qualified Census Tracts (LIHTC section 42(d)(5)(B)), 2025')).toBe('HUD, Qualified Census Tracts (LIHTC section 42(d)(5)(B)), 2025');
  });
  test('still drops table codes and file notes', () => {
    expect(cleanSource('U.S. Census Bureau, American Community Survey 5-Year Estimates, table B25014 (race/ethnicity iterations B-I)')).toBe('U.S. Census Bureau, American Community Survey 5-Year Estimates');
    expect(cleanSource('ED Civil Rights Data Collection 2021-22 school-level files (NCES EDGE school geocodes for county)')).toBe('ED Civil Rights Data Collection 2021-22 school-level files');
  });
});

describe('statewide fallback fills only the domains the geography has no figure for', () => {
  test('a domain with a local figure takes no statewide figure; domain spellings are normalised', () => {
    const local = [gap({ label: 'Local poverty', domain: 'economics', scope: 'zip' })];
    const statewide = [
      gap({ label: 'State poverty', domain: 'economics' }),
      gap({ label: 'State incarceration', domain: 'criminal_justice' }),
      gap({ label: 'State arrests', domain: 'justice' }),
    ];
    const dom = (d: string) => (d === 'justice' ? 'criminal_justice' : d);
    expect(fillMissingDomains(local, statewide, dom).map((g) => g.label)).toEqual(['Local poverty', 'State incarceration', 'State arrests']);
  });
});

describe('R7: the homeownership clause', () => {
  const row = (race_group: string, year: number, value: number) => ({ indicator_id: 'acs_homeownership_rate', race_group, year, value, registry_id: 'acs5_b25003_homeownership_rate' });
  const registry = createRegistry({
    schemaVersion: 1,
    indicators: { acs5_b25003_homeownership_rate: { label: 'Homeownership rate', domain: 'housing', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'higher_better', comparableAcrossRaces: true, source: 'U.S. Census Bureau, American Community Survey 5-Year Estimates, table B25003', race_basis: 'acs_iteration' } },
  } as unknown as IndicatorRegistry);

  test('a gap reads as a sentence with the same-year pair and a citation sentence, no parenthetical inside it', () => {
    const f = homeownershipGapFigure([row('black', 2023, 40), row('white', 2023, 70), row('black', 2024, 38), row('white', 2024, 69)], 'black', registry);
    expect(f.kind).toBe('gap');
    expect(f.clause).toBe('Black/African American homeownership trails White homeownership by 31.0 percentage points. Source: U.S. Census Bureau, American Community Survey 5-Year Estimates. Vintage: ACS 2020–2024. Race basis: White non-Hispanic; other groups are race alone, any ethnicity; Hispanic or Latino is any race (groups overlap).');
  });
  test('no gap and no data each say so plainly', () => {
    expect(homeownershipGapFigure([row('black', 2024, 71), row('white', 2024, 69)], 'black', registry).clause)
      .toMatch(/^Black\/African American homeownership is not below White homeownership in the latest data\./);
    expect(homeownershipGapFigure([], 'black', registry).clause).toBe('Homeownership-gap data is not available at this geography (verify before use).');
  });
});

describe('R7b: the homeownership clause also works at county, city and statewide level, from the gaps already on screen', () => {
  const own = (over: Partial<GapBase>): GapBase => ({
    indicator_id: 'acs5_b25003_homeownership_rate', label: 'Homeownership rate', domain: 'housing_infrastructure', black: 38, white: 69, rate_ratio: 0.55,
    unit: 'percent_0_100', vintage: 'ACS 2020–2024', scope: 'county', source: 'U.S. Census Bureau, American Community Survey 5-Year Estimates', ...over,
  });
  test('uses the gap that is on screen, in its own target and reference words, with its citation', () => {
    const c = homeownershipClauseFromGaps([gap({}), own({})], 'Black/African American', 'Nebraska State Average', null);
    expect(c?.startsWith('Black/African American homeownership trails Nebraska State Average homeownership by 31.0 percentage points. Geography: County. Source: U.S. Census Bureau, American Community Survey 5-Year Estimates. Vintage: ACS 2020–2024. Race basis:')).toBe(true);
  });
  test('a target at or above the reference is not called a gap; no homeownership gap in the list gives null', () => {
    expect(homeownershipClauseFromGaps([own({ black: 70, white: 69, rate_ratio: 1.01 })], 'A', 'B', null)).toMatch(/^A homeownership is not below B homeownership/);
    expect(homeownershipClauseFromGaps([gap({})], 'A', 'B', null)).toBeNull();
  });
});

describe('R8: typed place and tract names', () => {
  const places = [
    { geography_id: 'city_omaha', name: 'Omaha, NE' }, { geography_id: 'city_ord', name: 'Ord, NE' }, { geography_id: 'city_lincoln', name: 'Lincoln, NE' },
  ];
  const tracts = [
    { geography_id: '31055000100', name: 'Census Tract 000100, Douglas County, NE' }, { geography_id: '31055000200', name: 'Census Tract 000200, Douglas County, NE' },
    { geography_id: '31109000100', name: 'Census Tract 000100, Lancaster County, NE' },
  ];
  test('places: exact name, "City of", and a unique prefix resolve; an ambiguous prefix or an empty/2-letter fragment does not', () => {
    expect(resolvePlaceName(places, 'Omaha')?.geography_id).toBe('city_omaha');
    expect(resolvePlaceName(places, 'city of lincoln, ne')?.geography_id).toBe('city_lincoln');
    expect(resolvePlaceName(places, 'Linc')?.geography_id).toBe('city_lincoln');
    expect(resolvePlaceName(places, 'O')).toBeUndefined();
    expect(resolvePlaceName(places, 'NE')).toBeUndefined();
    expect(resolvePlaceName(places, 'Om')?.geography_id).toBe('city_omaha'); // unique 2-letter prefix is still a match
    expect(resolvePlaceName(places, 'Or')?.geography_id).toBe('city_ord');
  });
  test('tracts: a GEOID resolves; a name fragment resolves only when exactly one tract matches', () => {
    expect(resolveTractInput(tracts, '31055000200')?.geography_id).toBe('31055000200');
    expect(resolveTractInput(tracts, 'Census Tract 000200, Douglas')?.geography_id).toBe('31055000200');
    expect(resolveTractInput(tracts, 'Douglas')).toBeUndefined(); // two Douglas tracts: ask for more
    expect(resolveTractInput(tracts, '3105')).toBeUndefined();
  });
});
