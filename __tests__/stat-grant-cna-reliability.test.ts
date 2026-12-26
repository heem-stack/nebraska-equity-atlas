/**
 * stat-grant-cna: the Grant Builder / CNA reliability rules (contract: fix-reports/reliability-standard.md; implementation lib/reliability.ts).
 * A gap needs two derivable cells; its status is the worse of the two; only reliable / use_with_caution gaps can be the key figure;
 * unusable cells are never quoted.
 */
import {
  cautiousValueText,
  cellIsDerivable,
  classifyGapCell,
  gapReliability,
  isGapRatioUsable,
  reliabilityClause,
  reliabilityLevel,
  RELIABILITY_LEGEND,
  cvIsUnreliable,
} from '../lib/grant-builder-reliability';

const ACS = 'U.S. Census Bureau, American Community Survey 5-Year Estimates';
const cell = (value: number, moe: number | null, over: Record<string, unknown> = {}) =>
  classifyGapCell({ value, moe, unit: 'percent_0_100', source: ACS, scope: 'county', race: 'black', year: 2024, ...over });

describe('grant builder reliability helpers', () => {
  test('levels map to the standard geography levels', () => {
    expect(reliabilityLevel('zip')).toBe('zcta');
    expect(reliabilityLevel('city')).toBe('place');
    expect(reliabilityLevel('statewide')).toBe('state');
    expect(reliabilityLevel(undefined)).toBe('state');
  });

  test('a tight estimate is reliable and derivable; a wide one needs caution but is derivable; a very wide one is not', () => {
    const tight = cell(30, 3);          // SE 1.8, CV 6%
    const wide = cell(30, 8);           // SE 4.9, CV 16%
    const veryWide = cell(30, 20);      // SE 12.2, CV 41%+ -> suppressed / unreliable
    expect(tight.status).toBe('reliable');
    expect(wide.status).toBe('use_with_caution');
    expect(['unreliable', 'suppressed']).toContain(veryWide.status);
    expect(cellIsDerivable(tight, 'county', 'black')).toBe(true);
    expect(cellIsDerivable(wide, 'county', 'black')).toBe(true);
    expect(cellIsDerivable(veryWide, 'county', 'black')).toBe(false);
  });

  test('a suppressed cell and a zero-resident group never enter a gap', () => {
    const sup = cell(12, 1, { suppressed: true, suppression_reason: 'low_n' });
    expect(cellIsDerivable(sup, 'zip', 'black')).toBe(false);
    const empty = classifyGapCell({ value: 0, moe: 5, unit: 'percent_0_100', source: ACS, scope: 'zip', race: 'black', year: 2024 });
    expect(['use_with_caution', 'unreliable', 'suppressed', 'not_applicable']).toContain(empty.status);
    if (empty.status !== 'use_with_caution') expect(cellIsDerivable(empty, 'zip', 'black')).toBe(false);
  });

  test('a value without margin of error or counts is derivable only at state level (or county, all races)', () => {
    const noMoe = classifyGapCell({ value: 12, moe: null, unit: 'percent_0_100', source: 'Nebraska Department of Education', scope: 'zip', race: 'black', year: 2024 });
    expect(noMoe.status).toBe('unknown');
    expect(cellIsDerivable(noMoe, 'zip', 'black')).toBe(false);
    expect(cellIsDerivable(noMoe, 'tract', 'black')).toBe(false);
    expect(cellIsDerivable(noMoe, 'statewide', 'black')).toBe(true);
    expect(cellIsDerivable(noMoe, 'county', 'ne_state_avg')).toBe(true); // the State Average reference row is an all-races row
    expect(cellIsDerivable(noMoe, 'county', 'black')).toBe(false);
  });

  test('a gap has the worse status of its two cells, and only reliable / caution gaps are usable for the key figure', () => {
    const good = cell(30, 3), caution = cell(30, 8);
    expect(gapReliability(good, good)).toBe('reliable');
    expect(gapReliability(good, caution)).toBe('use_with_caution');
    expect(isGapRatioUsable('reliable')).toBe(true);
    expect(isGapRatioUsable('use_with_caution')).toBe(true);
    expect(isGapRatioUsable('modeled')).toBe(false);
    expect(isGapRatioUsable('unknown')).toBe(false);
    expect(isGapRatioUsable('unreliable')).toBe(false);
    expect(isGapRatioUsable(undefined)).toBe(true); // a legacy gap that carries no status is unchanged
  });

  test('wording: reliable plain, caution with interval, modeled labelled, unusable never quoted', () => {
    expect(reliabilityClause('reliable')).toBe('');
    expect(reliabilityClause('use_with_caution')).toBe('Estimate with a wide margin of error.');
    expect(reliabilityClause('modeled')).toMatch(/modeled estimate/);
    expect(cautiousValueText('12.3%', { status: 'reliable', ci95: null })).toBe('12.3%');
    expect(cautiousValueText('12.3%', { status: 'use_with_caution', ci95: [8, 16.6] }, 1, '%')).toBe('about 12.3% (95% interval 8.0% to 16.6%)');
    expect(cautiousValueText('12.3%', { status: 'modeled', ci95: null })).toBe('a modeled estimate of 12.3%');
    for (const status of ['unreliable', 'suppressed', 'not_applicable', 'unknown'] as const) expect(cautiousValueText('12.3%', { status, ci95: null })).toBeNull();
  });

  test('the legend sentence for generated documents is the standard one', () => {
    expect(RELIABILITY_LEGEND).toMatch(/never ranked or used in gaps, scores or generated text/);
  });

  test('the fast CV pre-check used by the all-years tables', () => {
    expect(cvIsUnreliable(30, 3)).toBe(false);   // CV 6%
    expect(cvIsUnreliable(30, 9)).toBe(false);   // CV 18%
    expect(cvIsUnreliable(30, 17)).toBe(true);   // CV 34%
    expect(cvIsUnreliable(0, 5)).toBe(false);    // zero estimates are handled by publishedValue / the full classifier
    expect(cvIsUnreliable(30, null)).toBe(false);
  });
});
