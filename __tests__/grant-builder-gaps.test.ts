/**
 * Grant builder gap helpers (lib/grant-builder-gaps.ts). One contract per defect in the live-test register:
 *  DUP    every indicator appears once in Top Equity Gaps (Poverty Rate / Homeownership Rate were listed twice with
 *         ACS 2019-2023 and ACS 2020-2024): the local, most recent vintage wins;
 *  RATIO  every ratio says which group is the target, which is the reference, and whether higher or lower is better
 *         (direction comes from lib/indicator-directions, whose fallback is lib/indicator-directions.generated);
 *  CITE   every figure line that goes into a needs statement carries source, vintage and race basis;
 *  ROLES  the Nebraska State Average is the reference group whatever order the boxes were ticked in.
 */
import {
  vintageYear,
  conceptKey,
  dedupeGapsByConcept,
  deriveRaceKeys,
  describeGap,
  rankGaps,
  periodVintage,
  strongestWorseOffGap,
  citationFor,
  cleanSource,
  formatGapLine,
  buildShardGaps,
  type GapBase,
} from '../lib/grant-builder-gaps';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';

const gap = (over: Partial<GapBase>): GapBase => ({
  indicator_id: 'acs_poverty_rate', label: 'Poverty Rate', domain: 'economics', black: 20, white: 10, rate_ratio: 2,
  unit: 'percent_0_100', vintage: 'ACS 2019–2023', scope: 'statewide', ...over,
});

describe('DUP: one entry per indicator, latest valid vintage', () => {
  test('vintageYear reads the latest four-digit year of any vintage label', () => {
    expect(vintageYear('ACS 2020–2024')).toBe(2024);
    expect(vintageYear('ACS 2019-2023')).toBe(2023);
    expect(vintageYear('NEA county data, 2022')).toBe(2022);
    expect(vintageYear('SAHIE 2022')).toBe(2022);
    expect(vintageYear('various years')).toBe(0);
    expect(vintageYear(undefined)).toBe(0);
  });

  test('Poverty Rate and Homeownership Rate listed twice (ACS 2019–2023 and 2020–2024) collapse to the 2020–2024 entry', () => {
    const out = dedupeGapsByConcept([
      gap({ indicator_id: 'acs_poverty_rate', label: 'Poverty Rate', vintage: 'ACS 2019–2023' }),
      gap({ indicator_id: 'acs_homeownership_rate', label: 'Homeownership Rate', black: 30, white: 60, rate_ratio: 0.5, vintage: 'ACS 2019–2023' }),
      gap({ indicator_id: 'acs5_2024.poverty_rate', label: 'Poverty Rate', vintage: 'ACS 2020–2024' }),
      gap({ indicator_id: 'acs5_2024.homeownership', label: 'Homeownership Rate', black: 31, white: 61, rate_ratio: 0.51, vintage: 'ACS 2020–2024' }),
    ]);
    expect(out.map((g) => `${g.label}|${g.vintage}`)).toEqual(['Poverty Rate|ACS 2020–2024', 'Homeownership Rate|ACS 2020–2024']);
  });

  test('a local figure beats a statewide one for the same indicator even when the statewide vintage is newer', () => {
    const out = dedupeGapsByConcept([
      gap({ label: 'Poverty Rate', vintage: 'ACS 2020–2024', scope: 'statewide' }),
      gap({ label: 'Poverty Rate', vintage: 'ACS 2019–2023', scope: 'zip', indicator_id: 'acs_poverty_rate_v2' }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].scope).toBe('zip');
  });

  test('source tags and years in parentheses do not make a second indicator, but a real qualifier does', () => {
    expect(conceptKey('Unemployment Rate (EPI)')).toBe(conceptKey('Unemployment Rate'));
    expect(conceptKey('Uninsured Rate (Chronic Disease Survey)')).toBe(conceptKey('Uninsured Rate'));
    expect(conceptKey('Mortgage Denial Rate (2024)')).toBe(conceptKey('Mortgage Denial Rate'));
    expect(conceptKey('Child Poverty Rate')).not.toBe(conceptKey('Poverty Rate'));
    expect(conceptKey('Out-of-School Suspension (Single)')).not.toBe(conceptKey('Out-of-School Suspension (Multiple)'));
  });

  test('two registry ids that publish the very same figures (same two values, unit, year and scope) are one measurement, listed once', () => {
    const a = gap({ indicator_id: 'acs5_c16005_limited_english', label: 'Limited English proficiency share (pop 5+)', black: 12.3, white: 1.46, rate_ratio: 8.42, vintage: 'ACS 2020–2024', scope: 'zip' });
    const b = gap({ indicator_id: 'acs5_b16005_speak_english_less_than_very_well', label: 'Speak English less than very well', black: 12.3, white: 1.46, rate_ratio: 8.42, vintage: 'ACS 2020–2024', scope: 'zip' });
    const c = gap({ indicator_id: 'other', label: 'Something else', black: 12.3, white: 1.46, rate_ratio: 8.42, vintage: 'ACS 2020–2024', scope: 'county' }); // another geography: not the same figure
    expect(dedupeGapsByConcept([a, b, c]).map((g) => g.indicator_id)).toEqual(['acs5_c16005_limited_english', 'other']);
  });

  test('on equal scope and vintage the first entry wins and the order of the survivors is kept', () => {
    const a = gap({ indicator_id: 'a', label: 'Poverty Rate', vintage: 'ACS 2020–2024' });
    const b = gap({ indicator_id: 'b', label: 'Poverty Rate', vintage: 'ACS 2020–2024' });
    const c = gap({ indicator_id: 'c', label: 'Uninsured Rate', vintage: 'SAHIE 2022' });
    expect(dedupeGapsByConcept([a, c, b]).map((g) => g.indicator_id)).toEqual(['a', 'c']);
  });
});

describe('ROLES: the Nebraska State Average is always the reference group', () => {
  test('ticking Black after the default State Average still makes Black the target', () => {
    expect(deriveRaceKeys(['Nebraska State Average', 'Black/African American'])).toEqual({ primaryRaceKey: 'black', comparisonRaceKey: 'ne_state_avg' });
    expect(deriveRaceKeys(['Black/African American', 'Nebraska State Average'])).toEqual({ primaryRaceKey: 'black', comparisonRaceKey: 'ne_state_avg' });
  });
  test('the State Average alone, or nothing, has no comparison', () => {
    expect(deriveRaceKeys(['Nebraska State Average'])).toEqual({ primaryRaceKey: 'ne_state_avg', comparisonRaceKey: null });
    expect(deriveRaceKeys([])).toEqual({ primaryRaceKey: null, comparisonRaceKey: null });
  });
  test('a single specific group is compared with the State Average; two groups keep their order', () => {
    expect(deriveRaceKeys(['Hispanic/Latino'])).toEqual({ primaryRaceKey: 'hispanic', comparisonRaceKey: 'ne_state_avg' });
    expect(deriveRaceKeys(['Black/African American', 'White'])).toEqual({ primaryRaceKey: 'black', comparisonRaceKey: 'white' });
  });
});

describe('RATIO: direction label and plain-language reading', () => {
  test('poverty (lower is better): a ratio above 1 means the target group fares worse', () => {
    const d = describeGap(gap({ indicator_id: 'acs_poverty_rate', rate_ratio: 2.19 }), 'Black/African American', 'Nebraska State Average');
    expect(d.directionLabel).toBe('Lower is better');
    expect(d.verdict).toBe('worse');
    expect(d.sentence).toBe('Black/African American rate is 2.19× the Nebraska State Average rate. Lower is better, so Black/African American fares worse.');
  });
  test('homeownership (higher is better): a ratio below 1 means the target group fares worse', () => {
    const d = describeGap(gap({ indicator_id: 'acs_homeownership_rate', rate_ratio: 0.47 }), 'Black/African American', 'Nebraska State Average');
    expect(d.directionLabel).toBe('Higher is better');
    expect(d.verdict).toBe('worse');
  });
  test('the same ratio reads as better off when the direction is reversed', () => {
    expect(describeGap(gap({ indicator_id: 'acs_poverty_rate', rate_ratio: 0.4 }), 'A', 'B').verdict).toBe('better');
    expect(describeGap(gap({ indicator_id: 'acs_homeownership_rate', rate_ratio: 2.13 }), 'A', 'B').verdict).toBe('better');
  });
  test('direction comes from the generated registry directions for ids the hand list does not know', () => {
    expect(describeGap(gap({ indicator_id: 'acs_gini_index', rate_ratio: 1.4 }), 'A', 'B').directionLabel).toBe('Lower is better');
  });
  test('an unclassified indicator says so instead of guessing, and a ratio near 1 reads as about equal', () => {
    const unk = describeGap(gap({ indicator_id: 'no_such_indicator_xyz', rate_ratio: 1.8 }), 'A', 'B');
    expect(unk.directionLabel).toBe('Direction not classified');
    expect(unk.verdict).toBe('unclassified');
    expect(describeGap(gap({ indicator_id: 'acs_poverty_rate', rate_ratio: 1.02 }), 'A', 'B').verdict).toBe('about_equal');
  });
  test('dollar indicators say "value", not "rate"', () => {
    const d = describeGap(gap({ indicator_id: 'acs_median_household_income', unit: 'usd', rate_ratio: 0.5 }), 'A', 'B');
    expect(d.sentence).toContain('value is 0.50×');
  });
  test('rankGaps lists the gaps where the group fares worse (or is unclassified) before the ones where it fares better', () => {
    const better = gap({ indicator_id: 'acs_poverty_rate', label: 'Poverty Rate', rate_ratio: 0.2 }); // 5x better
    const worse = gap({ indicator_id: 'acs_unemployment_rate', label: 'Unemployment Rate', rate_ratio: 1.5 });
    const unknown = gap({ indicator_id: 'no_such_indicator_xyz', label: 'Mystery', rate_ratio: 1.3 });
    expect(rankGaps([better, unknown, worse]).map((g) => g.label)).toEqual(['Unemployment Rate', 'Mystery', 'Poverty Rate']);
  });
  test('the narrative strength is taken from a gap where the group fares worse, never from one where it fares better', () => {
    const better = gap({ indicator_id: 'acs_poverty_rate', rate_ratio: 0.2 });
    const worse = gap({ indicator_id: 'acs_unemployment_rate', rate_ratio: 1.5 });
    expect(strongestWorseOffGap([better, worse])).toBe(worse);
    expect(strongestWorseOffGap([better])).toBeNull();
    expect(strongestWorseOffGap([])).toBeNull();
  });
  test('a filter limits the choice to the grant program\'s own subject area (no housing claim from an education gap)', () => {
    const edu = gap({ indicator_id: 'acs_unemployment_rate', label: 'Edu', domain: 'education', rate_ratio: 4 });
    const housing = gap({ indicator_id: 'acs_unemployment_rate', label: 'Housing', domain: 'housing_infrastructure', rate_ratio: 1.6 });
    expect(strongestWorseOffGap([edu, housing], (g) => g.domain === 'housing_infrastructure')).toBe(housing);
    expect(strongestWorseOffGap([edu], (g) => g.domain === 'housing_infrastructure')).toBeNull();
  });
});

describe('CITE: source, vintage and race basis on every figure line', () => {
  const registry = createRegistry({
    schemaVersion: 1,
    indicators: {
      acs_poverty_rate_v2: {
        label: 'Poverty rate', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better',
        comparableAcrossRaces: true, source: 'U.S. Census Bureau, American Community Survey 5-Year Estimates (B17001A-I)', race_basis: 'acs_iteration',
      },
    },
  } as unknown as IndicatorRegistry);

  test('registered ids take source and race basis from the registry', () => {
    const c = citationFor(gap({ indicator_id: 'acs_poverty_rate_v2', vintage: 'ACS 2020–2024' }), registry);
    expect(c.source).toMatch(/American Community Survey/);
    expect(c.vintage).toBe('ACS 2020–2024');
    expect(c.raceBasisCode).toBe('acs_iteration');
    expect(c.raceBasis).toMatch(/White non-Hispanic/);
  });
  test('an id the registry does not know gets an explicit "being confirmed" race basis, never a blank', () => {
    const c = citationFor(gap({ indicator_id: 'unregistered_thing', vintage: 'NEA county data, 2022', source: 'Nebraska Equity Atlas county files' }), registry);
    expect(c.raceBasisCode).toBe('unverified');
    expect(c.raceBasis).toMatch(/being confirmed/);
    expect(c.source).toBe('Nebraska Equity Atlas county files');
  });
  test('the ACS 5-year state-level ids that are not in the registry carry the ACS race-iteration basis', () => {
    const c = citationFor(gap({ indicator_id: 'acs5_2024.homeownership', vintage: 'ACS 2020–2024' }), registry);
    expect(c.raceBasisCode).toBe('acs_iteration');
    expect(c.source).toMatch(/American Community Survey/);
  });
  test('cleanSource keeps the institution and series, dropping table codes and file notes', () => {
    expect(cleanSource('U.S. Census Bureau, American Community Survey 5-Year Estimates, table B25014 (race/ethnicity iterations B-I; A for the all-race total)'))
      .toBe('U.S. Census Bureau, American Community Survey 5-Year Estimates');
    expect(cleanSource('U.S. Census Bureau, American Community Survey 5-Year Estimates, table(s) B17010, B17010B, B17010C'))
      .toBe('U.S. Census Bureau, American Community Survey 5-Year Estimates');
    expect(cleanSource('ED Civil Rights Data Collection 2021-22 school-level files (NCES EDGE school geocodes for county)'))
      .toBe('ED Civil Rights Data Collection 2021-22 school-level files');
    expect(cleanSource('Nebraska Department of Education')).toBe('Nebraska Department of Education');
    expect(cleanSource('U.S. Census Bureau, American Community Survey 5-year estimates')).toBe('U.S. Census Bureau, American Community Survey 5-Year Estimates');
    expect(cleanSource('FBI Crime Data Explorer /arrest/state/NE/{offense_id}')).toBe('FBI Crime Data Explorer');
  });
  test('a line for the Word/Excel/copy output reads cleanly: label, ratio sentence, source, vintage, race basis; no NaN/undefined', () => {
    const line = formatGapLine(gap({ indicator_id: 'acs_poverty_rate_v2', label: 'Poverty rate', rate_ratio: 2.19, vintage: 'ACS 2020–2024' }), 1, 'Black/African American', 'Nebraska State Average', registry);
    expect(line).toMatch(/^1\. Poverty rate — Black\/African American rate is 2\.19× the Nebraska State Average rate\. Lower is better, so Black\/African American fares worse\./);
    expect(line).toContain('Source: U.S. Census Bureau');
    expect(line).toContain('Vintage: ACS 2020–2024');
    expect(line).toMatch(/Race basis: White non-Hispanic/);
    expect(line).not.toMatch(/undefined|NaN|null|\[object/);
    expect(line.endsWith('.')).toBe(true);
    expect(line).not.toMatch(/\.\./);
  });
});

describe('shard gaps: every geography level reads the same registry-driven rows', () => {
  const meta = (over: Record<string, unknown>) => ({
    label: 'x', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true,
    measureType: 'share', source: 'U.S. Census Bureau, American Community Survey 5-Year Estimates', race_basis: 'acs_iteration', ...over,
  });
  const registry = createRegistry({
    schemaVersion: 1,
    indicators: {
      pov: meta({ label: 'Poverty rate' }),
      old_pov: meta({ label: 'Poverty rate (old)', supersededBy: 'pov' }),
      pop_count: meta({ label: 'Population', unit: 'count', kind: 'count', measureType: 'count', comparableAcrossRaces: false }),
      comp: meta({ label: 'Share of all arrests', composition: true, measureType: 'composition' }),
      uninsured_prop: meta({ label: 'Uninsured rate', unit: 'proportion', domain: 'health', source: 'U.S. Census Bureau, SAHIE' }),
    },
  } as unknown as IndicatorRegistry);
  const r = (indicator_id: string, race_group: string, year: number, value: number | null, extra: Record<string, unknown> = {}) =>
    // a fixture cell carries a tight margin of error unless a test sets its own: these tests are about WHICH pair is used, not about reliability
    // (the reliability gate is tested in stat-grant-cna-reliability.test.ts and below)
    ({ indicator_id, race_group, year, value, moe: value == null ? null : Math.max(Math.abs(value) * 0.02, 0.001), ...extra });
  const domainOf = (d: string) => d;
  const base = { registry, domainOf, scope: 'zip' as const };

  const local = [
    r('pov', 'black', 2023, 30), r('pov', 'white', 2023, 10), r('pov', 'black', 2024, 33), r('pov', 'white', 2024, 11),
    r('old_pov', 'black', 2024, 99), r('old_pov', 'white', 2024, 1),
    r('pop_count', 'black', 2024, 500), r('pop_count', 'white', 2024, 100),
    r('comp', 'black', 2024, 60), r('comp', 'white', 2024, 30),
    r('uninsured_prop', 'black', 2024, 0.2), r('uninsured_prop', 'white', 2024, 0.1),
  ];

  test('uses the latest year in which both groups are published, skips superseded ids, counts, and composition shares', () => {
    const g = buildShardGaps({ ...base, rows: local, domains: ['economics', 'health'], primaryRaceKey: 'black', comparisonRaceKey: 'white' });
    expect(g.map((x) => x.indicator_id).sort()).toEqual(['pov', 'uninsured_prop']);
    const pov = g.find((x) => x.indicator_id === 'pov')!;
    expect(pov.rate_ratio).toBeCloseTo(3, 5); // 33/11, the 2024 pair, not 30/10 or a mix
    expect(pov.label).toBe('Poverty rate');
    expect(pov.vintage).toBe('ACS 2020–2024');
    expect(pov.source).toMatch(/American Community Survey/);
    expect(pov.scope).toBe('zip');
  });

  test('proportions are shown on the 0-100 scale', () => {
    const g = buildShardGaps({ ...base, rows: local, domains: ['health'], primaryRaceKey: 'black', comparisonRaceKey: 'white' });
    expect(g).toHaveLength(1);
    expect(g[0].black).toBeCloseTo(20, 5);
    expect(g[0].white).toBeCloseTo(10, 5);
    expect(g[0].unit).toBe('percent_0_100');
  });

  test('the domain filter keeps only the selected domains', () => {
    expect(buildShardGaps({ ...base, rows: local, domains: ['education'], primaryRaceKey: 'black', comparisonRaceKey: 'white' })).toEqual([]);
  });

  test('the Nebraska State Average is read from the state shard in the same year, not from the local geography', () => {
    const state = [r('pov', 'all', 2024, 11), r('pov', 'all', 2023, 12)];
    const g = buildShardGaps({ ...base, rows: [...local, r('pov', 'all', 2024, 25)], referenceRows: state, domains: ['economics'], primaryRaceKey: 'black', comparisonRaceKey: 'ne_state_avg' });
    expect(g).toHaveLength(1);
    expect(g[0].white).toBeCloseTo(11, 5);
    expect(g[0].rate_ratio).toBeCloseTo(3, 5);
  });

  test('on a statewide build the State Average is the shard\'s own all-races row', () => {
    const g = buildShardGaps({ ...base, scope: 'statewide', rows: [...local, r('pov', 'all', 2024, 11)], domains: ['economics'], primaryRaceKey: 'black', comparisonRaceKey: 'ne_state_avg' });
    expect(g[0].rate_ratio).toBeCloseTo(3, 5);
  });

  test('suppressed cells, unreliable estimates (CV above 0.40) and a zero reference never make a ratio', () => {
    const rows = [
      r('pov', 'black', 2024, 30, { suppressed: true }), r('pov', 'white', 2024, 10),
    ];
    expect(buildShardGaps({ ...base, rows, domains: ['economics'], primaryRaceKey: 'black', comparisonRaceKey: 'white' })).toEqual([]);
    const wide = [r('pov', 'black', 2024, 30, { moe: 25 }), r('pov', 'white', 2024, 10)];
    expect(buildShardGaps({ ...base, rows: wide, domains: ['economics'], primaryRaceKey: 'black', comparisonRaceKey: 'white' })).toEqual([]);
    const zero = [r('pov', 'black', 2024, 30), r('pov', 'white', 2024, 0)];
    expect(buildShardGaps({ ...base, rows: zero, domains: ['economics'], primaryRaceKey: 'black', comparisonRaceKey: 'white' })).toEqual([]);
  });

  test('no pair published in the same year means no ratio: years are never mixed', () => {
    const rows = [r('pov', 'black', 2024, 30), r('pov', 'white', 2022, 10)];
    expect(buildShardGaps({ ...base, rows, domains: ['economics'], primaryRaceKey: 'black', comparisonRaceKey: 'white' })).toEqual([]);
  });

  test('a null race key (nothing to compare) returns nothing', () => {
    expect(buildShardGaps({ ...base, rows: local, domains: ['economics'], primaryRaceKey: null, comparisonRaceKey: 'white' })).toEqual([]);
    expect(buildShardGaps({ ...base, rows: local, domains: ['economics'], primaryRaceKey: 'black', comparisonRaceKey: null })).toEqual([]);
  });
});

describe('reliability gate in buildShardGaps (stat-grant-cna, reliability standard)', () => {
  const registry = createRegistry({
    schemaVersion: 1,
    indicators: {
      pov: { label: 'Poverty rate', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, measureType: 'share', source: 'U.S. Census Bureau, American Community Survey 5-Year Estimates', race_basis: 'acs_iteration' },
    },
  } as unknown as IndicatorRegistry);
  const row = (race_group: string, year: number, value: number, moe: number | null) => ({ indicator_id: 'pov', race_group, year, value, moe });
  const build = (rows: ReturnType<typeof row>[], scope: 'zip' | 'county' = 'zip') =>
    buildShardGaps({ rows, referenceRows: [row('all', 2024, 10, 0.4)], domains: ['economics'], domainOf: (d) => d, primaryRaceKey: 'black', comparisonRaceKey: 'ne_state_avg', registry, scope });

  test('tight cells make a reliable gap', () => {
    const g = build([row('black', 2024, 30, 2)]);
    expect(g).toHaveLength(1);
    expect(g[0].reliability).toBe('reliable');
  });
  test('a wide margin of error keeps the gap but marks it use_with_caution, and the line says so', () => {
    const g = build([row('black', 2024, 30, 8)]);
    expect(g).toHaveLength(1);
    expect(g[0].reliability).toBe('use_with_caution');
    expect(formatGapLine(g[0], 1, 'Black', 'Nebraska State Average', registry)).toContain('Estimate with a wide margin of error.');
  });
  test('an unreliable target cell never makes a gap', () => {
    expect(build([row('black', 2024, 30, 25)])).toEqual([]);
  });
  test('the newest period with an unusable cell falls back to the newest period whose two cells are usable (never a mixed pair)', () => {
    const rows = [row('black', 2024, 30, 25), row('black', 2023, 28, 2)];
    const g = buildShardGaps({ rows, referenceRows: [row('all', 2024, 10, 0.4), row('all', 2023, 10, 0.4)], domains: ['economics'], domainOf: (d) => d, primaryRaceKey: 'black', comparisonRaceKey: 'ne_state_avg', registry, scope: 'zip' });
    expect(g).toHaveLength(1);
    expect(g[0].black).toBe(28);
    expect(g[0].vintage).toMatch(/2023/);
  });
  test('a cell with no margin of error is not used below state level', () => {
    expect(build([row('black', 2024, 30, null)])).toEqual([]);
  });
  test('the strongest-gap picker ignores a gap whose reliability is not usable', () => {
    const base = { indicator_id: 'pov', label: 'x', domain: 'economics', black: 30, white: 10, rate_ratio: 3, unit: 'percent_0_100' as const, direction: 'lower_better' as const };
    expect(strongestWorseOffGap([{ ...base, reliability: 'modeled' as const }])).toBeNull();
    expect(strongestWorseOffGap([{ ...base, reliability: 'unknown' as const }])).toBeNull();
    expect(strongestWorseOffGap([{ ...base, reliability: 'use_with_caution' as const }])).not.toBeNull();
    expect(strongestWorseOffGap([{ ...base, rate_ratio: 5, reliability: 'modeled' as const }, { ...base, rate_ratio: 2, reliability: 'reliable' as const }])!.rate_ratio).toBe(2);
  });

  test('a modeled gap is ranked after every observed gap, whatever its ratio (modeled values are never mixed with observed ones)', () => {
    const base = { indicator_id: 'pov', label: 'x', domain: 'economics', black: 30, white: 10, unit: 'percent_0_100' as const, direction: 'lower_better' as const };
    const ranked = rankGaps([
      { ...base, indicator_id: 'm1', rate_ratio: 9, reliability: 'modeled' as const },
      { ...base, indicator_id: 'o1', rate_ratio: 2, reliability: 'reliable' as const },
      { ...base, indicator_id: 'o2', rate_ratio: 3, reliability: 'use_with_caution' as const },
    ]);
    expect(ranked.map((g) => g.indicator_id)).toEqual(['o2', 'o1', 'm1']);
  });

  test('cancer stage-at-diagnosis keeps its source-confirmed 2019-2023 period (CDC USCS chart title), no longer inferred', () => {
    const meta = { source: 'CDC U.S. Cancer Statistics' };
    expect(periodVintage(meta, '2019-2023')).toBe('CDC 2019–2023');
    expect(periodVintage(meta, '2019-2023')).not.toBe('recent five-year period');
  });
});
