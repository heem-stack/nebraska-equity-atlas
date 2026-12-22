/**
 * Live-test findings D-01..D-13 (Release 1, /analyze domain tool pages): the pure rules behind the fixes.
 *  - near-parity wording only inside a defined tolerance of 1.0 (a 0.27x ratio is never "near parity")
 *  - four-fifths rule needs selection rates (selected / applicants), never workforce shares
 *  - counts are never shown as ratios; a per-100K rate is never shown as a percent
 *  - currency / number formatting (negative dollars, thousands separators)
 *  - overlapping population groups are not summed
 */
import {
  NEAR_PARITY_TOLERANCE, classifyRatio, formatDollars, formatNumber, formatByUnit, fourFifths,
  representationIndex, relativeRepresentationIndex, estimateJailRateRatio, overlapNote, geographyNote,
  currentVintageLabel, isImplausibleZero, tableCellText,
} from '@/lib/analyze-display';

describe('classifyRatio: near parity only inside the tolerance', () => {
  test('tolerance is a defined 5% band around 1.0', () => {
    expect(NEAR_PARITY_TOLERANCE).toBe(0.05);
  });
  test('0.27x where higher is worse (a share of placements) is NOT near parity: it is lower than the comparison group', () => {
    const c = classifyRatio(0.27, false);
    expect(c.band).toBe('lower_than_comparison');
    expect(c.label).not.toMatch(/PARITY/);
    expect(c.adverse).toBe(false);
  });
  test('0.86x mortality (higher is worse) is not near parity either', () => {
    expect(classifyRatio(0.86, false).band).toBe('lower_than_comparison');
  });
  test('1.00x, 0.96x and 1.049x are near parity in both directions', () => {
    for (const lw of [true, false]) {
      for (const rr of [1, 0.96, 1.049, 0.95, 1.05]) expect(classifyRatio(rr, lw).band).toBe('near_parity');
    }
  });
  test('where lower is worse a ratio of 3x is higher than the comparison group, not near parity', () => {
    const c = classifyRatio(3, true);
    expect(c.band).toBe('higher_than_comparison');
    expect(c.adverse).toBe(false);
  });
  test('adverse bands keep their thresholds (higher is worse)', () => {
    expect(classifyRatio(2.5, false).band).toBe('high');
    expect(classifyRatio(1.6, false).band).toBe('moderate');
    expect(classifyRatio(1.3, false).band).toBe('elevated');
    expect(classifyRatio(1.1, false).band).toBe('slight');
  });
  test('adverse bands keep their thresholds (lower is worse)', () => {
    expect(classifyRatio(0.4, true).band).toBe('high');
    expect(classifyRatio(0.6, true).band).toBe('moderate');
    expect(classifyRatio(0.8, true).band).toBe('elevated');
    expect(classifyRatio(0.9, true).band).toBe('slight');
  });
  test('a missing or non-finite ratio is "not computed", never a band', () => {
    for (const v of [null, undefined, NaN, Infinity, 0, -1]) expect(classifyRatio(v as number, false).band).toBe('not_computed');
  });
});

describe('fourFifths: selection rates, not shares', () => {
  test('uses selected / applicants per group and compares to the higher selection rate', () => {
    const r = fourFifths({ selected: 30, applicants: 100 }, { selected: 60, applicants: 100 });
    expect(r.focusRate).toBeCloseTo(0.3);
    expect(r.referenceRate).toBeCloseTo(0.6);
    expect(r.ratio).toBeCloseTo(0.5);
    expect(r.adverseImpactIndicated).toBe(true);
  });
  test('0.8 exactly is not below the threshold; 0.79 is', () => {
    expect(fourFifths({ selected: 40, applicants: 100 }, { selected: 50, applicants: 100 }).adverseImpactIndicated).toBe(false);
    expect(fourFifths({ selected: 79, applicants: 200 }, { selected: 100, applicants: 200 }).adverseImpactIndicated).toBe(true);
  });
  test('the reference is the group with the HIGHEST selection rate even when it is the focus group', () => {
    const r = fourFifths({ selected: 60, applicants: 100 }, { selected: 30, applicants: 100 });
    expect(r.ratio).toBeCloseTo(0.5); // the lower group over the higher group
    expect(r.lowerGroup).toBe('reference');
  });
  test('invalid inputs return null, never NaN: applicants 0, selected > applicants, negatives, non-integers', () => {
    expect(fourFifths({ selected: 5, applicants: 0 }, { selected: 5, applicants: 10 }).ratio).toBeNull();
    expect(fourFifths({ selected: 11, applicants: 10 }, { selected: 5, applicants: 10 }).ratio).toBeNull();
    expect(fourFifths({ selected: -1, applicants: 10 }, { selected: 5, applicants: 10 }).ratio).toBeNull();
    expect(fourFifths({ selected: 1.5, applicants: 10 }, { selected: 5, applicants: 10 }).ratio).toBeNull();
  });
  test('when nobody is selected in either group the rule cannot be evaluated', () => {
    const r = fourFifths({ selected: 0, applicants: 10 }, { selected: 0, applicants: 10 });
    expect(r.ratio).toBeNull();
    expect(r.adverseImpactIndicated).toBe(false);
  });
  test('small samples are flagged (fewer than 30 applicants or fewer than 5 selections in a group)', () => {
    expect(fourFifths({ selected: 3, applicants: 10 }, { selected: 6, applicants: 10 }).smallSample).toBe(true);
    expect(fourFifths({ selected: 30, applicants: 100 }, { selected: 60, applicants: 100 }).smallSample).toBe(false);
  });
});

describe('representation ratios', () => {
  test('representationIndex = share of the outcome / share of the population', () => {
    expect(representationIndex(43.0, 4.8)).toBeCloseTo(8.958, 2);
    expect(representationIndex(7.5, 1.0)).toBeCloseTo(7.5, 3);
    expect(representationIndex(10, 0)).toBeNull();
    expect(representationIndex(null, 5)).toBeNull();
  });
  test('relativeRepresentationIndex compares two groups after removing population size', () => {
    // AIAN 7.5% of placements, 1.0% of the population; White 28.0% of placements, 79.9% of the population
    expect(relativeRepresentationIndex({ outcomePct: 7.5, popPct: 1.0 }, { outcomePct: 28.0, popPct: 79.9 })).toBeCloseTo(21.4, 0);
    expect(relativeRepresentationIndex({ outcomePct: 7.5, popPct: 1.0 }, { outcomePct: 28.0, popPct: null })).toBeNull();
  });
});

describe('estimateJailRateRatio: counts are not a ratio', () => {
  test('Vera average daily jail population 728.62 (Black) vs 986.87 (White) with population shares 4.8 / 79.9', () => {
    const e = estimateJailRateRatio({ focusCount: 728.62, referenceCount: 986.87, focusPopPct: 4.8, referencePopPct: 79.9 });
    expect(e).not.toBeNull();
    expect(e!.ratio).toBeGreaterThan(10);
    expect(e!.ratio).toBeLessThan(15);
    expect(e!.ratio).not.toBeCloseTo(728.62, 0);
  });
  test('null when a population share or a count is missing or zero', () => {
    expect(estimateJailRateRatio({ focusCount: 5, referenceCount: 0, focusPopPct: 4.8, referencePopPct: 79.9 })).toBeNull();
    expect(estimateJailRateRatio({ focusCount: 5, referenceCount: 9, focusPopPct: null, referencePopPct: 79.9 })).toBeNull();
    expect(estimateJailRateRatio({ focusCount: 5, referenceCount: 9, focusPopPct: 0, referencePopPct: 79.9 })).toBeNull();
  });
});

describe('formatting', () => {
  test('negative dollars carry the minus sign before the dollar sign', () => {
    expect(formatDollars(-31766)).toBe('-$31,766');
    expect(formatDollars(77254)).toBe('$77,254');
    expect(formatDollars(0)).toBe('$0');
  });
  test('thousands separators', () => {
    expect(formatNumber(77418)).toBe('77,418');
    expect(formatNumber(229300)).toBe('229,300');
    expect(formatNumber(11000)).toBe('11,000');
    expect(formatNumber(3.6, 2)).toBe('3.60');
  });
  test('formatByUnit never renders a per-100K rate or a count as a percent', () => {
    expect(formatByUnit(670.2, 'rate_per_100k')).toBe('670.2 per 100,000');
    expect(formatByUnit(670.2, '/100K')).toBe('670.2 per 100,000');
    expect(formatByUnit(26.6, 'percent_0_100')).toBe('26.6%');
    expect(formatByUnit(26.6, '%')).toBe('26.6%');
    expect(formatByUnit(728.62, 'count')).toBe('729');
    expect(formatByUnit(77418, '$')).toBe('$77,418');
    expect(formatByUnit(-5, 'usd')).toBe('-$5');
    expect(formatByUnit(null, '%')).toBe('N/A');
  });
});

describe('overlapNote: population shares of overlapping groups are not a partition', () => {
  test('a list that sums above 100% (race groups plus Hispanic origin) gets a basis note, not a total', () => {
    const n = overlapNote([4.8, 79.9, 12.3, 2.5, 1.0, 0.0, 7.6, 4.2]);
    expect(n).not.toBeNull();
    expect(n).toMatch(/overlap/i);
    expect(n).toMatch(/do not (add|sum)/i);
  });
  test('a list that sums to about 100% needs no note', () => {
    expect(overlapNote([60, 30, 10])).toBeNull();
  });
});

describe('geographyNote: every card says where each input comes from', () => {
  const none = { local: [] as string[], missing: [] as string[], stateOnly: [] as string[] };
  test('statewide selection', () => {
    expect(geographyNote({ selectedName: null, ...none, stateOnly: ['A', 'B', 'C'] })).toBe('Geography: Nebraska statewide.');
  });
  test('every input from the place: the place is named, with its source', () => {
    const n = geographyNote({ selectedName: 'Douglas County, NE', ...none, local: ['Poverty', 'Uninsured'], localSource: 'ACS 2020–2024, Census' });
    expect(n).toMatch(/Geography: Douglas County, NE \(local estimates\)\./);
    expect(n).toMatch(/Source of the Douglas County, NE figures: ACS 2020–2024, Census/);
    expect(n).not.toMatch(/statewide/i);
  });
  test('no county or city series at all: says statewide, names the inputs and that it is not the place', () => {
    const n = geographyNote({ selectedName: 'Howard County, NE', ...none, stateOnly: ['Jail Booking Share'] });
    expect(n).toMatch(/Nebraska statewide/);
    expect(n).toMatch(/no county or city series exists for: Jail Booking Share/);
    expect(n).toMatch(/not Howard County, NE/);
  });
  test('mixed: each input is in exactly one named group, and no figure is re-run on statewide data', () => {
    const n = geographyNote({ selectedName: 'Howard County, NE', local: ['Poverty Rate'], missing: ['Uninsured Rate'], stateOnly: ['Jail Booking Share'], localSource: 'ACS 2020–2024' });
    expect(n).toMatch(/\(local estimates\) for: Poverty Rate/);
    expect(n).toMatch(/Not published for Howard County, NE: Uninsured Rate/);
    expect(n).toMatch(/Nebraska statewide \(no county or city series exists for these inputs\): Jail Booking Share/);
    expect(n).not.toMatch(/every figure here is statewide/);
  });
  test('the place has the series but nothing published: says so, claims no statewide substitute', () => {
    const n = geographyNote({ selectedName: 'Arthur County, NE', ...none, missing: ['Uninsured Rate'] });
    expect(n).toMatch(/Not published for Arthur County, NE: Uninsured Rate/);
    expect(n).not.toMatch(/describe Nebraska/);
  });
});

describe('round 5 helpers: vintage labels, suppressed zeros, table cells', () => {
  const d = { currentVintageLabel, isImplausibleZero, tableCellText };
  it('names the ACS series by the years it covers, only for acs5_2024.* ids', () => {
    expect(d.currentVintageLabel('acs5_2024.uninsured', 'Uninsured Rate (ACS 2024)')).toBe('Uninsured Rate (ACS 2020–2024)');
    expect(d.currentVintageLabel('acs5_2024.bachelor_s_or_higher_25', "Bachelor's Degree or Higher (ACS)")).toBe("Bachelor's Degree or Higher (ACS 2020–2024)");
    expect(d.currentVintageLabel('health.sahie_uninsured_allrace_2024', 'Uninsured Rate (SAHIE 2024)')).toBe('Uninsured Rate (SAHIE 2024)');
    expect(d.currentVintageLabel('acs_poverty_rate', 'Poverty Rate (ACS)')).toBe('Poverty Rate (ACS)');
  });
  it('a 0 stored for a group rate is not published; a real count of 0 stays', () => {
    expect(d.isImplausibleZero('education.nscas_math_proficient_race', 0)).toBe(true);
    expect(d.isImplausibleZero('acs5_2024.poverty_rate', 0)).toBe(true);
    expect(d.isImplausibleZero('acs5_2024.poverty_rate', 0.4)).toBe(false);
    expect(d.isImplausibleZero('acs5_2024.public_transit_commute', 0)).toBe(false);
    expect(d.isImplausibleZero('social_justice.jail_booking_race_share', 0)).toBe(false);
  });
  it('table cells: dollars with separators, one decimal otherwise, n/a for missing or suppressed', () => {
    expect(d.tableCellText('acs5_2024.median_household_income', 48119, '$')).toBe('$48,119');
    expect(d.tableCellText('acs5_2024.poverty_rate', 26.625)).toBe('26.6');
    expect(d.tableCellText('acs5_2024.poverty_rate', null)).toBe('n/a');
    expect(d.tableCellText('acs5_2024.poverty_rate', 0)).toBe('n/a');
    expect(d.tableCellText('social_justice.jail_booking_race_share', 0)).toBe('0.0');
  });
});
