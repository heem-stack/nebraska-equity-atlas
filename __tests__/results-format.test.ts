import { inferUnit, formatValueWithUnit, formatRateDiffWithUnit, normalizeRawUnit, unitOf, applyIndicatorRegistry, isUnstableBase, looksLikeCompositionShare, isCompositionShareIndicator, shardCandidates } from '../lib/results-format';
import { validateUnitCompatibility } from '../lib/equity-gap';

describe('p-prefixed IPUMS measures are 0-1 proportions, not 0-100 percents', () => {
  test('pPOV_100_ipums is a proportion', () => {
    expect(inferUnit('pPOV_100_ipums', 'nea_economics_poverty')).toBe('proportion');
  });
  test('age-banded poverty proportion measures', () => {
    expect(inferUnit('pPOV_200_65PLS_ipums', 'nea_economics_poverty')).toBe('proportion');
    expect(inferUnit('pPOV_150_18TO24_ipums', 'nea_economics_poverty')).toBe('proportion');
  });
  test('CRDC school discipline share is a proportion', () => {
    expect(inferUnit('pCRDC_schdisc', 'school_discipline')).toBe('proportion');
  });
  test('a 0.1234 proportion renders as 12.3%, never 0.1%', () => {
    expect(formatValueWithUnit(0.1234, 'proportion')).toBe('12.3%');
    expect(formatValueWithUnit(0.0356, 'proportion')).toBe('3.6%');
  });
  test('a proportion rate difference renders in percentage points', () => {
    expect(formatRateDiffWithUnit(0.13, 'proportion')).toBe('+13.00 pts');
    expect(formatRateDiffWithUnit(-0.052, 'proportion')).toBe('-5.20 pts');
  });
  test('proportion pairs stay comparable so Rate Ratios still compute', () => {
    const row = (value: number) => ({ unit: 'proportion', value } as never);
    expect(validateUnitCompatibility(row(0.2), row(0.1))).toBe('compatible');
  });
});

describe('existing unit behavior is unchanged', () => {
  test('pct_ and _pct measures remain 0-100 percents', () => {
    expect(inferUnit('pct_below_poverty', 'poverty_rate')).toBe('percent_0_100');
    expect(inferUnit('poverty_rate_pct', 'acs_poverty_rate_2024')).toBe('percent_0_100');
    expect(formatValueWithUnit(26.63, 'percent_0_100')).toBe('26.6%');
  });
  test('income growth rates stay fractions', () => {
    expect(inferUnit('ernincgro50th_ipums', 'nea_economics_income_growth')).toBe('fraction');
  });
  test('dollars and counts unchanged', () => {
    expect(inferUnit('median_household_income', 'acs5_2022.median_household_income')).toBe('usd');
    expect(formatValueWithUnit(58266, 'usd')).toBe('$58,266');
    expect(formatRateDiffWithUnit(-2505, 'usd')).toBe('-$2,505');
  });
});

import { isAbsoluteCountMeasure, hasScaleMismatch, isBracketFloorIncome, isUnreliableByCv } from '../lib/results-format';
import { createRegistry, type IndicatorMeta } from '../lib/indicator-registry';

describe('raw headcounts are never ratio-able rates', () => {
  test.each([
    'petitions_filed', 'adjudicated_count', 'adjudicated', 'placed_on_probation', 'motions_to_revoke',
    'probation_revoked', 'placed_out_of_home', 'satisfactory_release', 'recidivated', 'not_recidivated',
    'juvenile_court_cases', 'without_counsel',
  ])('JJ 2025 count measure %s is an absolute count', (m) => {
    expect(isAbsoluteCountMeasure(m, 'nea_jj_petitions_2025')).toBe(true);
  });
  test('NIBRS arrests are raw counts mislabeled "proportion" (values 45-21,535)', () => {
    expect(isAbsoluteCountMeasure('proportion', 'justice.arrests')).toBe(true);
  });
  test.each([
    'abs_employer_firm_receipts', 'abs_employer_firm_payroll', 'abs_nonemployer_receipts', 'cbp_annual_payroll',
    'nonemployer_receipts', 'abs_employer_firms', 'abs_nonemployer_firms', 'abs_employer_firm_employment',
    'cbp_employment', 'cbp_establishments', 'nonemployer_establishments',
  ])('business dollar total / firm count %s is never ratio-able (safety net if the registry is missing)', (id) => {
    expect(isAbsoluteCountMeasure('value', id)).toBe(true);
    expect(isAbsoluteCountMeasure(undefined, id)).toBe(true);
  });
  test('per-firm and share business ids are not caught by the safety net', () => {
    expect(isAbsoluteCountMeasure('value', 'nea.business_revenue_per_firm')).toBe(false);
    expect(isAbsoluteCountMeasure('value', 'abs_employer_firm_share')).toBe(false);
  });
  test('real rates and shares stay ratio-able', () => {
    expect(isAbsoluteCountMeasure('adjudicated_pct', 'nea_jj_petitions_2025')).toBe(false);
    expect(isAbsoluteCountMeasure('recidivism_pct', 'nea_jj_recidivism_2025')).toBe(false);
    expect(isAbsoluteCountMeasure('motions_to_revoke_per_100_placed', 'nea_jj_probation_2025')).toBe(false);
    expect(isAbsoluteCountMeasure('rate_per_100k', 'justice.jail')).toBe(false);
    expect(isAbsoluteCountMeasure('poverty_rate_pct', 'acs_poverty_rate_2024')).toBe(false);
  });
  test('existing absolute-count rules still hold', () => {
    expect(isAbsoluteCountMeasure('employment_count', 'x')).toBe(true);
    expect(isAbsoluteCountMeasure(undefined, 'qwi.avg_employment')).toBe(true);
    expect(isAbsoluteCountMeasure('nWAGE_x', 'median_wage')).toBe(true);
  });
});

describe('mixed-scale guard for ratio-based metrics', () => {
  test('dollars beside a 0-1 share are mixed scales', () => {
    expect(hasScaleMismatch([67270, 45560, 0.0571])).toBe(true);
  });
  test('ordinary disparities are not flagged', () => {
    expect(hasScaleMismatch([0.07, 0.36, 0.2, 0.28, 0.01172])).toBe(false);
    expect(hasScaleMismatch([67270, 45560, 52000])).toBe(false);
  });
  test('missing, zero and single values never flag', () => {
    expect(hasScaleMismatch([null, 0, 12])).toBe(false);
    expect(hasScaleMismatch([5])).toBe(false);
  });
});

describe('pct_/p_-named measures that actually store 0-1 proportions', () => {
  test.each([
    ['pct_highpov_primschls', 'nea_economics_school_poverty'],
    ['pct_lowpov_allschls', 'nea_school_poverty_20230103'],
    ['pct_in_high_poverty_neighborhood', 'nea_neighborhood_poverty_20230105'],
    ['p_student_cat_of_total_cat', 'nea_chronic_absenteeism_20250806'],
    ['pct_future_ready_lc', 'nea_future_ready_jobs_20230814'],
    ['race_p_hrnt', 'SS005'],
  ])('%s is a proportion', (m, id) => {
    expect(inferUnit(m, id)).toBe('proportion');
  });
  test('true 0-100 pct_ measures stay percents', () => {
    expect(inferUnit('pct_below_poverty', 'poverty_rate')).toBe('percent_0_100');
    expect(inferUnit('pct_poverty', 'acs_poverty_zcta')).toBe('percent_0_100');
  });
  test('a 0.2857 school-poverty share renders 28.6%, not 0.3%', () => {
    expect(formatValueWithUnit(0.2857, inferUnit('pct_highpov_primschls', 'nea_economics_school_poverty'))).toBe('28.6%');
  });
});

describe('raw unit strings from the data files map onto the display vocabulary', () => {
  test.each([
    ['percent', 'percent_0_100'], ['%', 'percent_0_100'], ['rate', 'percent_0_100'], ['per_100', 'percent_0_100'],
    ['dollars', 'usd'], ['usd', 'usd'], ['per_100k', 'rate_per_100k'], ['per 100,000', 'rate_per_100k'],
    ['persons', 'count'], ['deaths', 'count'], ['rate_of_change', 'fraction'], ['years', 'years'], ['ratio', 'ratio'],
    ['usd_per_hour', 'usd_per_hour'],
  ])('%s -> %s', (raw, unit) => { expect(normalizeRawUnit(raw)).toBe(unit); });
  test('empty and missing fall back to inference', () => {
    expect(normalizeRawUnit('')).toBeUndefined();
    expect(normalizeRawUnit(undefined)).toBeUndefined();
    expect(unitOf({ unit: '', measure: 'poverty_rate_pct', indicator_id: 'x' })).toBe('percent_0_100');
    expect(unitOf({ unit: 'percent', measure: '', indicator_id: 'poverty_rate' })).toBe('percent_0_100');
  });
  test('Omaha poverty (raw unit "percent", no measure) renders with a % sign', () => {
    expect(formatValueWithUnit(25.32, unitOf({ unit: 'percent', indicator_id: 'poverty_rate' }))).toBe('25.3%');
  });
  test('years and ratios format with their unit', () => {
    expect(formatValueWithUnit(78.4, 'years')).toBe('78.4 yrs');
    expect(formatValueWithUnit(5.43, 'ratio')).toBe('5.43×');
  });
});

describe('IPUMS count and proportion naming conventions', () => {
  test.each(['nEMP_ipums', 'nHHOWN_ipums', 'nAge_ipums', 'NMALL_ipums', 'Nemp_civ_16pls_ipums', 'nEMP_ipums__emp_meas01_4'])('%s is an absolute count', (m) => {
    expect(isAbsoluteCountMeasure(m, 'nea_employment_20220725')).toBe(true);
  });
  test('p-prefixed siblings and real measures are not counts', () => {
    expect(isAbsoluteCountMeasure('pEMP_ipums', 'nea_employment_20220725')).toBe(false);
    expect(isAbsoluteCountMeasure('MED_AGE_ipums', 'x')).toBe(false);
    expect(isAbsoluteCountMeasure('HHINC_20_CURRdlrs_ipums', 'x')).toBe(false);
  });
  test('capital-P IPUMS shares are proportions', () => {
    expect(inferUnit('Pemp_civ_16pls_ipums', 'nea_economics_workforce')).toBe('proportion');
    expect(inferUnit('PVEHICHH_ZERO_ipums', 'nea_car_access_20230113')).toBe('proportion');
  });
});

describe('indicator registry is authoritative over inference', () => {
  const reg = {
    get: (id: string, m?: string) => {
      if (id === 'SS006') return { unit: 'proportion', comparableAcrossRaces: true };
      if (id === 'cnt') return { unit: 'count', comparableAcrossRaces: false };
      if (id === 'denom') return { unit: 'count', comparableAcrossRaces: false, hidden: true };
      if (id === 'chg') return { unit: 'percent_change', comparableAcrossRaces: true };
      if (id === 'multi') return m === 'share' ? { unit: 'proportion', comparableAcrossRaces: true } : { unit: 'count', comparableAcrossRaces: false };
      return undefined;
    },
  };
  const row = (indicator_id: string, extra: Record<string, unknown> = {}) => ({ indicator_id, unit: 'count', ...extra }) as { indicator_id: string; unit: string; measure?: string; _notComparable?: boolean };
  test('sets unit and comparability from the registry, and drops hidden rows', () => {
    const out = applyIndicatorRegistry([row('SS006'), row('cnt'), row('denom'), row('chg'), row('unknown')], reg);
    expect(out.map(r => [r.indicator_id, r.unit, r._notComparable])).toEqual([
      ['SS006', 'proportion', false], ['cnt', 'count', true], ['chg', 'percent_0_100', false], ['unknown', 'count', undefined],
    ]);
  });
  test('per-measure overrides win over the indicator default', () => {
    const out = applyIndicatorRegistry([row('multi', { measure: 'share' }), row('multi', { measure: 'n' })], reg);
    expect(out.map(r => [r.unit, r._notComparable])).toEqual([['proportion', false], ['count', true]]);
  });
  test('rows the registry already agrees with are returned unchanged (same object)', () => {
    const r = row('SS006', { unit: 'proportion', _notComparable: false });
    expect(applyIndicatorRegistry([r], reg)[0]).toBe(r);
  });
});

describe('unstable reference guard for the headline cards', () => {
  test('a ~0% state average makes the ratio noise', () => {
    expect(isUnstableBase(0.0004, 'proportion')).toBe(true);
    expect(isUnstableBase(0.2, 'percent_0_100')).toBe(true);
  });
  test('ordinary bases and other units are fine', () => {
    expect(isUnstableBase(0.12, 'proportion')).toBe(false);
    expect(isUnstableBase(11.0, 'percent_0_100')).toBe(false);
    expect(isUnstableBase(0.001, 'usd')).toBe(false);
  });
});

describe('composition shares are not rates', () => {
  test('per-race slices of one total are detected', () => {
    expect(looksLikeCompositionShare([62, 14, 12, 6, 4, 2], 'percent_0_100')).toBe(true);
    expect(looksLikeCompositionShare([0.62, 0.14, 0.12, 0.06, 0.04, 0.02], 'proportion')).toBe(true);
  });
  test('real rates and short lists are left alone', () => {
    expect(looksLikeCompositionShare([11, 25, 8, 14, 20], 'percent_0_100')).toBe(false);
    expect(looksLikeCompositionShare([50, 50], 'percent_0_100')).toBe(false);
    expect(looksLikeCompositionShare([40000, 30000, 20000, 10000], 'usd')).toBe(false);
  });
});

describe('share-named indicators', () => {
  test.each([
    'economics.eeo1_share_executives', 'education.ipeds_bachelors_share', 'economics.abs_employer_firms_share_race',
    'criminal_justice.arrest_share_race', 'population.race_share_2023', 'acs_racial_composition_zcta', 'arrests_share_pct',
  ])('%s is a composition', id => expect(isCompositionShareIndicator(id)).toBe(true));
  test.each([
    'acs_poverty_rate', 'demographics.nativity_foreign_born_share', 'health.usda_lila_black_share', 'economics.acs_ne_housing_pre1940_share_2023', undefined,
  ])('%s is not', id => expect(isCompositionShareIndicator(id as string | undefined)).toBe(false));
});

describe('shardCandidates', () => {
  const county = (f: string) => f === '31055' || f === '31109';
  test('state, county, zip, tract and city searches map to shard keys', () => {
    expect(shardCandidates('NE', 'state', null, county)).toEqual([{ level: 'state', id: '31' }]);
    expect(shardCandidates('31055', 'county', null, county)).toEqual([{ level: 'county', id: '31055' }]);
    expect(shardCandidates('68104', 'zcta', null, county)).toEqual([{ level: 'zcta', id: '68104' }]);
    expect(shardCandidates('31001965400', undefined, null, county)).toEqual([{ level: 'tract', id: '31001965400' }]);
    expect(shardCandidates('Douglas County', undefined, '31055', county)).toEqual([{ level: 'county', id: '31055' }]);
  });
  test('city names use the page normalisation', () => {
    expect(shardCandidates('Omaha', 'city', null, county)[0]).toEqual({ level: 'place', id: 'city_omaha' });
    expect(shardCandidates('City:North Platte', 'city', null, county)).toEqual([{ level: 'place', id: 'city_north_platte' }]);
    expect(shardCandidates('city_lincoln', 'city', null, county)).toEqual([{ level: 'place', id: 'city_lincoln' }]);
  });
  test('a bare 5-digit id with no type tries the likelier level first', () => {
    expect(shardCandidates('31109', undefined, null, county)[0].level).toBe('county');
    expect(shardCandidates('68502', undefined, null, county)[0].level).toBe('zcta');
  });
});

describe('isBracketFloorIncome (Census open-ended bottom-bracket artifact)', () => {
  test.each([
    ['acs_median_earnings_all_workers', 2499],
    ['acs_median_earnings_ftyr_female', 2499],
    ['acs_median_earnings_ftyr_male', 4999],
    ['acs_median_household_income_v2', 2499],
    ['acs_mhi_allrace_zcta', 2499],
    ['median_household_income', 1],
  ])('%s = %d is a bracket floor', (id, v) => {
    expect(isBracketFloorIncome(id, v)).toBe(true);
  });
  test.each([
    ['acs_median_earnings_all_workers', 5000],
    ['acs_median_earnings_all_workers', 41234],
    ['acs_median_household_income_v2', 68000],
    ['acs_earnings_ratio_female_to_male_ftyr', 0.73],
    ['acs_poverty_rate_v2', 3],
    ['acs_median_earnings_all_workers', 0],
    ['acs_median_earnings_all_workers', null],
    ['acs_median_earnings_all_workers', '2499'],
    [undefined, 2499],
  ])('%s = %s is NOT suppressed', (id, v) => {
    expect(isBracketFloorIncome(id as string | undefined, v)).toBe(false);
  });
});

describe('registry label and number format reach the rows (single reader-label source)', () => {
  const doc = {
    schemaVersion: 1,
    indicators: {
      acs5_b25003_homeownership_rate: { label: 'Homeownership rate', unit: 'percent_0_100', unitLabel: 'percent', decimals: 1, comparableAcrossRaces: true },
      acs_median_household_income_v2: { label: 'Median household income', unit: 'usd', unitLabel: 'dollars', decimals: 0, comparableAcrossRaces: true },
      stroke: { label: 'Stroke death rate', unit: 'rate_per_100k', unitLabel: 'rate per 100,000', decimals: 1, comparableAcrossRaces: true },
      cnt: { label: 'Households', unit: 'count', unitLabel: 'count', decimals: 0, comparableAcrossRaces: false },
    },
  } as unknown as Parameters<typeof createRegistry>[0];
  const registry = createRegistry(doc);
  type R = { indicator_id: string; unit?: string; measure?: string; _notComparable?: boolean; _label?: string; _meta?: IndicatorMeta };
  test('registered rows get the registry label and metadata; unknown ids stay untouched', () => {
    const rows: R[] = [{ indicator_id: 'acs5_b25003_homeownership_rate' }, { indicator_id: 'not_registered' }];
    const out = applyIndicatorRegistry(rows, registry);
    expect(out[0]._label).toBe('Homeownership rate');
    expect(out[0]._meta).toBeDefined();
    expect(out[1]._label).toBeUndefined();
    expect(out[1]._meta).toBeUndefined();
  });
  test.each([
    ['acs5_b25003_homeownership_rate', 61.234, '61.2%'],
    ['acs_median_household_income_v2', 68123.6, '$68,124'],
    ['stroke', 49.5, '49.5 per 100k'],
    ['cnt', 12345.2, '12,345'],
  ])('%s formats through the registry: %s -> %s', (id, v, expected) => {
    const row: R = { indicator_id: id };
    applyIndicatorRegistry([row], registry);
    expect(formatValueWithUnit(v as number, unitOf(row as { indicator_id: string }), row._meta)).toBe(expected);
  });
  test('without registry metadata the legacy per-unit formatter is the fallback', () => {
    expect(formatValueWithUnit(61.234, 'percent_0_100')).toBe('61.2%');
    expect(formatValueWithUnit(68123.6, 'usd')).toBe('$68,124');
  });
});

describe('isUnreliableByCv (CV > 40% from a 90% margin of error)', () => {
  test('ZIP 68801 Black unemployment 31.8 with moe 22.6 has CV 0.43 and is unreliable', () => {
    expect(isUnreliableByCv(31.8, 22.6)).toBe(true);
  });
  test('a precise estimate is kept (CV 0.10)', () => {
    expect(isUnreliableByCv(10, 1.645)).toBe(false);
  });
  test('the boundary: CV exactly 0.40 is kept, just above is suppressed', () => {
    expect(isUnreliableByCv(10, 6.58)).toBe(false);
    expect(isUnreliableByCv(10, 6.6)).toBe(true);
  });
  test.each([[null, 5], [10, null], [0, 5], [10, 0], [10, -3], ['n/a', 4], [10, 'x'], [undefined, undefined]])(
    'not judged when value or moe is missing or non-positive: %s / %s',
    (v, m) => { expect(isUnreliableByCv(v, m)).toBe(false); },
  );
  test('numeric strings are parsed', () => {
    expect(isUnreliableByCv('31.8', '22.6')).toBe(true);
  });
});

describe('normalizeGeoParam', () => {
  const { normalizeGeoParam } = jest.requireActual('@/lib/results-format') as typeof import('@/lib/results-format');
  test('state FIPS 31 with no or state geoType is the statewide search', () => {
    expect(normalizeGeoParam('31', '')).toBe('NE');
    expect(normalizeGeoParam('31', undefined)).toBe('NE');
    expect(normalizeGeoParam('31', 'state')).toBe('NE');
    expect(normalizeGeoParam(' 31 ', 'State')).toBe('NE');
  });
  test('everything else is left alone', () => {
    expect(normalizeGeoParam('NE', '')).toBe('NE');
    expect(normalizeGeoParam('31055', 'county')).toBe('31055');
    expect(normalizeGeoParam('31', 'county')).toBe('31');
    expect(normalizeGeoParam('68104', 'zcta')).toBe('68104');
    expect(normalizeGeoParam('City:Omaha', 'city')).toBe('City:Omaha');
  });
});

describe('suppression categories, source and measure labels', () => {
  const f = jest.requireActual('@/lib/results-format') as typeof import('@/lib/results-format');
  test('every pipeline reason code lands in one of the four reader categories', () => {
    const expected: Record<string, string> = {
      low_n: 'small_sample', high_moe: 'small_sample', small_denominator: 'small_sample', suppressed: 'small_sample',
      api_bracket_floor: 'coded', api_bracket_cap: 'coded', bottom_coded: 'coded', top_coded: 'coded',
      zero_population: 'zero_population',
      api_no_estimate: 'not_published', no_estimate: 'not_published', not_published: 'not_published', source_month_missing: 'not_published',
      incomplete_year: 'not_published', agency_not_reporting: 'not_published', zcta_not_defined_for_vintage: 'not_published',
    };
    for (const [code, cat] of Object.entries(expected)) expect([code, f.suppressionCategory(code)]).toEqual([code, cat]);
    expect(f.suppressionCategory(undefined)).toBe('small_sample');
    expect(f.suppressionCategory(null)).toBe('small_sample');
    for (const cat of Object.keys(f.SUPPRESSION_LEGEND)) expect(f.SUPPRESSION_LEGEND[cat as keyof typeof f.SUPPRESSION_LEGEND].length).toBeGreaterThan(10);
  });
  test('a jail indicator with no estimate means the county jail was not in the survey sample', () => {
    expect(f.suppressionCategory('api_no_estimate', 'nea_cj_jail_rate_per100k')).toBe('not_sampled');
    expect(f.suppressionCategory('county_jail_not_in_asj_sample')).toBe('not_sampled');
    expect(f.suppressionCategory('api_no_estimate', 'acs_unemployment_rate')).toBe('not_published');
    expect(f.suppressionCategory('low_n', 'nea_cj_jail_rate_per100k')).toBe('small_sample');
  });
  test('source labels drop file-name plumbing and are never empty', () => {
    expect(f.cleanSourceLabel('/data/geo_indicators_health_r1_allrace.json')).toBe('Health');
    expect(f.cleanSourceLabel('/data/pipeline_staging/economic_r1_allrace.json')).toBe('Economic');
    expect(f.cleanSourceLabel('/data/geo_indicators_workforce.json')).toBe('Workforce');
    expect(f.cleanSourceLabel('/data/geo_indicators_economics_acs5_labor_state_county_2015_2024.json')).toBe('Economics ACS 5-year Labor');
    expect(f.cleanSourceLabel('/data/geo_indicators_bls_laus_county.json')).toBe('BLS LAUS');
    expect(f.cleanSourceLabel('/data/geo_indicators_allrace.json')).not.toBe('');
    expect(f.cleanSourceLabel('')).toBe('Source');
  });
  test('trailing unit words are not part of a measure name', () => {
    expect(f.stripTrailingUnitWord('Median Household Income Usd')).toBe('Median Household Income');
    expect(f.stripTrailingUnitWord('Poverty Rate Percent')).toBe('Poverty Rate');
    expect(f.stripTrailingUnitWord('Percent')).toBe('Percent');
    expect(f.stripTrailingUnitWord('Overall')).toBe('Overall');
  });
  test('jail indicators are recognised by id or label', () => {
    expect(f.isJailIndicator('criminal_justice.jail_rate_per100k_race', undefined)).toBe(true);
    expect(f.isJailIndicator('x', 'Jail population by race')).toBe(true);
    expect(f.isJailIndicator('justice.jailed_flag', 'Arrests')).toBe(false);
    expect(f.isJailIndicator('nea_sj_prison_rate', 'Prison rate')).toBe(false);
  });
});

describe('a zero share with a wide margin of error is not a usable estimate', () => {
  const { isZeroWithWideMoe } = jest.requireActual('@/lib/results-format') as typeof import('@/lib/results-format');
  test('0.0% with a margin above 9 points is unreliable', () => {
    expect(isZeroWithWideMoe(0, 16.98, 'percent_0_100')).toBe(true);
    expect(isZeroWithWideMoe(0, 9.01, 'percent_0_100')).toBe(true);
    expect(isZeroWithWideMoe(0, 0.1, 'proportion')).toBe(true); // 10 points
  });
  test('margins of 9 points or less are real information and stay shown', () => {
    expect(isZeroWithWideMoe(0, 9, 'percent_0_100')).toBe(false);
    expect(isZeroWithWideMoe(0, 4.93, 'percent_0_100')).toBe(false);
    expect(isZeroWithWideMoe(0, 0.4, 'percent_0_100')).toBe(false);
    expect(isZeroWithWideMoe(0, 0.09, 'proportion')).toBe(false);
  });
  test('non-zero values, other units and missing margins are left alone', () => {
    expect(isZeroWithWideMoe(2.5, 16, 'percent_0_100')).toBe(false);
    expect(isZeroWithWideMoe(0, 16, 'count')).toBe(false);
    expect(isZeroWithWideMoe(0, undefined, 'percent_0_100')).toBe(false);
    expect(isZeroWithWideMoe(null, 16, 'percent_0_100')).toBe(false);
  });
});

describe('the registry names each row\'s domain, and a jobs count never shows a dollar sign', () => {
  const { applyIndicatorRegistry: apply, dropSupersededCells, filesHoldingDomains, normalizeRequestedDomain, registryUnitToDisplay } =
    jest.requireActual('@/lib/results-format') as typeof import('@/lib/results-format');
  const { formatIndicatorValue } = jest.requireActual('@/lib/indicator-registry') as typeof import('@/lib/indicator-registry');
  const metaOf: Record<string, Record<string, unknown>> = {
    unemp: { unit: 'percent_0_100', comparableAcrossRaces: true, domain: 'workforce' },
    arrests: { unit: 'rate_per_100k', comparableAcrossRaces: true, domain: 'criminal_justice' },
    jobs: { unit: 'jobs', comparableAcrossRaces: false, domain: 'economics' },
  };
  const reg = { get: (id: string) => metaOf[id] as never };
  const row = (indicator_id: string, domain: string) => ({ indicator_id, domain, unit: 'usd' }) as { indicator_id: string; domain: string; unit: string };

  test('registry domain replaces the file or shard tag; an unregistered id keeps its tag', () => {
    const out = apply([row('unemp', 'economics'), row('arrests', 'justice'), row('mystery', 'other')], reg);
    expect(out.map(r => [r.indicator_id, r.domain])).toEqual([['unemp', 'workforce'], ['arrests', 'criminal_justice'], ['mystery', 'other']]);
  });

  test('a jobs unit is a plain count in the display vocabulary and formats without a currency symbol', () => {
    expect(registryUnitToDisplay('jobs')).toBe('count');
    const [r] = apply([row('jobs', 'economics')], reg);
    expect(r.unit).toBe('count');
    const text = formatIndicatorValue({ unit: 'jobs', decimals: 0 } as never, 12345);
    expect(text).toBe('12,345');
    expect(text).not.toMatch(/\$/);
    expect(formatIndicatorValue({ unit: 'count', decimals: 0 } as never, 12345)).toBe('12,345');
  });

  test('old ?domains= spellings resolve to the registry domain', () => {
    expect(normalizeRequestedDomain('justice')).toBe('criminal_justice');
    expect(normalizeRequestedDomain('Justice ')).toBe('criminal_justice');
    expect(normalizeRequestedDomain('housing')).toBe('housing');
    expect(normalizeRequestedDomain('criminal_justice')).toBe('criminal_justice');
  });

  describe('a superseded id never shows beside its keeper', () => {
    type R = { indicator_id: string; geography_id: string; year: number; race_group: string; measure?: string; value: number | null; _meta?: { supersededBy?: string } };
    const old = (extra: Partial<R> = {}): R => ({ indicator_id: 'acs_mhi_zcta', geography_id: '68801', year: 2023, race_group: 'black', value: 40000, _meta: { supersededBy: 'acs_mhi_allrace_zcta' }, ...extra });
    const keep = (extra: Partial<R> = {}): R => ({ indicator_id: 'acs_mhi_allrace_zcta', geography_id: '68801', year: 2023, race_group: 'black', value: 40000, ...extra });
    test('the superseded cell is dropped where the keeper has the same cell', () => {
      const out = dropSupersededCells([old(), keep()]);
      expect(out.map(r => r.indicator_id)).toEqual(['acs_mhi_allrace_zcta']);
    });
    test('it stays where the keeper has no cell for that geography, year or race', () => {
      const rows = [old({ year: 2019 }), old({ geography_id: '68802' }), old({ race_group: 'white' }), keep()];
      expect(dropSupersededCells(rows)).toHaveLength(4);
    });
    test('a suppressed keeper cell still counts as present, so the old raw value is not shown in its place', () => {
      const out = dropSupersededCells([old(), keep({ value: null })]);
      expect(out.map(r => r.indicator_id)).toEqual(['acs_mhi_allrace_zcta']);
    });
    test('rows with nothing superseded come back as the same array', () => {
      const rows = [keep()];
      expect(dropSupersededCells(rows)).toBe(rows);
    });
  });

  test('a requested domain reaches every file that holds one of its indicators', () => {
    const registry = {
      ids: () => ['a', 'b', 'c'],
      get: (id: string) => ({ a: { domain: 'housing', files: ['geo_indicators_tract.json'] }, b: { domain: 'infrastructure', files: ['pipeline_staging/x.json'] }, c: { domain: 'health', files: ['geo_indicators_health.json'] } } as Record<string, { domain: string; files: string[] }>)[id],
    };
    const fold = (s: string) => (s === 'housing' || s === 'infrastructure' ? 'housing_infrastructure' : s);
    expect([...filesHoldingDomains(registry, ['housing_infrastructure'], fold)].sort()).toEqual(['geo_indicators_tract.json', 'pipeline_staging/x.json']);
    expect([...filesHoldingDomains(registry, ['health'], fold)]).toEqual(['geo_indicators_health.json']);
  });
});

describe('a zero reference value has no rate ratio', () => {
  const { computeRateRatio } = jest.requireActual('@/lib/equity-gap') as typeof import('@/lib/equity-gap');
  const { pivotRows } = jest.requireActual('@/components/results-client') as typeof import('@/components/results-client');
  const ind = (race: string, value: number | null) => ({ indicator_id: 'zz_rate', indicator_label: 'Zz rate', geography_id: '31005', geography_level: 'county', race_group: race, year: 2022, value, unit: 'percent_0_100', domain: 'economics', suppressed: false }) as never;
  test.each(['lower_better', 'higher_better', 'neutral'] as const)('computeRateRatio is null for a 0 reference (%s)', (direction) => {
    expect(computeRateRatio(ind('black', 6), ind('white', 0), direction)).toBeNull();
  });
  test('pivotRows shows no ratio and no gap tier when the reference is 0', () => {
    const [p] = pivotRows([ind('all', 0), ind('white', 0), ind('black', 6)], 'black', 'all');
    expect(p.rateRatio).toBeNull();
    expect(p.gapTier).toBeNull();
    expect(p.blackValue).toBe(6);
    expect(p.whiteValue).toBe(0);
  });
});

describe('the /results place URL contract', () => {
  const { resolveGeoLevel, isRecognizableGeo, normalizeGeoParam: norm } = jest.requireActual('@/lib/results-format') as typeof import('@/lib/results-format');
  const { resolveGeoName } = jest.requireActual('@/lib/geo-name') as typeof import('@/lib/geo-name');
  test('state: NE and 31 (no type, or state) are the statewide search', () => {
    expect(norm('NE', '')).toBe('NE');
    expect(norm('31', '')).toBe('NE');
    expect(norm('31', 'state')).toBe('NE');
    expect(resolveGeoName('31')).toBe('Nebraska (Statewide)');
  });
  test('tract: an 11-digit id is a tract with no type; geoType=tract and level=tract say the same', () => {
    expect(resolveGeoLevel('31055000200', '', null)).toBe('tract');
    expect(resolveGeoLevel('31055000200', 'tract', null)).toBe('tract');
    expect(resolveGeoLevel('31055000200', undefined, 'tract')).toBe('tract');
    expect(resolveGeoLevel('31055000200', 'census_tract', null)).toBe('tract');
  });
  test('an explicit geoType wins over level; level only fills a missing geoType', () => {
    expect(resolveGeoLevel('31055', 'county', 'zcta')).toBe('county');
    expect(resolveGeoLevel('31055', '', 'county')).toBe('county');
    expect(resolveGeoLevel('68801', '', 'ZIP')).toBe('zip');
  });
  test('county and ZIP ids are told apart by the id, so they need no type', () => {
    expect(resolveGeoLevel('31055', '', null)).toBe('');
    expect(resolveGeoLevel('68801', '', null)).toBe('');
    expect(resolveGeoName('31055')).toBe('Douglas County, Nebraska');
    expect(resolveGeoName('68801')).toBe('ZIP Code 68801, Nebraska');
  });
  test('the header names the tract, not its county, for an 11-digit id with or without a type', () => {
    expect(resolveGeoName('31055000200')).toBe(resolveGeoName('31055000200', 'tract'));
    expect(resolveGeoName('31055000200')).not.toBe('Douglas County, Nebraska');
  });
  test('an unrecognised 6-digit id is not renamed to a ZIP code; a long county-prefixed id still names its county', () => {
    expect(resolveGeoName('123456')).toBe('123456');
    expect(resolveGeoName('3105500')).toBe('Douglas County, Nebraska');
  });
  test('city and county names: letters (City:Omaha, Omaha, Douglas County) are recognised', () => {
    for (const g of ['City:Omaha', 'Omaha', 'city_lincoln', 'Douglas County', "Keya Paha"]) expect(isRecognizableGeo(g, 'city')).toBe(true);
    expect(resolveGeoName('City:Omaha', 'city')).toBe('Omaha, Nebraska');
  });
  test('place FIPS (7 digits), county, ZIP and tract shapes are recognised; other shapes are not found', () => {
    for (const g of ['3128000', '31055', '68801', '31055000200', 'NE', '31']) expect(isRecognizableGeo(g)).toBe(true);
    for (const g of ['', '123456', '3105500020', '310550002000', '??', '<script>']) expect(isRecognizableGeo(g)).toBe(false);
    expect(isRecognizableGeo('1000000000000000', 'us')).toBe(true);
    expect(isRecognizableGeo('1000000000000000', '')).toBe(false);
  });
});

describe('a whole-county row filed under another geo_type is county data', () => {
  const { countyFipsOfMislabeledRow } = jest.requireActual('@/lib/results-format') as typeof import('@/lib/results-format');
  const { resolveGeoName } = jest.requireActual('@/lib/geo-name') as typeof import('@/lib/geo-name');
  test("Douglas County's eviction rows (type 5, 17-digit code) resolve to county 31055", () => {
    expect(countyFipsOfMislabeledRow('county_subdivision', 'Douglas County', '05000000000031055', resolveGeoName)).toBe('31055');
  });
  test('a real county row, an unnamed row, a name that disagrees with the id, and a subdivision are left alone', () => {
    expect(countyFipsOfMislabeledRow('county', 'Douglas County', '31055', resolveGeoName)).toBeNull();
    expect(countyFipsOfMislabeledRow('county_subdivision', undefined, '05000000000031055', resolveGeoName)).toBeNull();
    expect(countyFipsOfMislabeledRow('county_subdivision', 'Lancaster County', '05000000000031055', resolveGeoName)).toBeNull();
    expect(countyFipsOfMislabeledRow('county_subdivision', 'Elkhorn township', '3105587654', resolveGeoName)).toBeNull();
    expect(countyFipsOfMislabeledRow('zcta', 'Douglas County, NE', '68104', resolveGeoName)).toBeNull();
  });
});
