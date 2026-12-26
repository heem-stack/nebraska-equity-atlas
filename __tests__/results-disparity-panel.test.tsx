/**
 * Results "Disparity Metrics" panel wired to the shared statistics (stat-disparity, 2026-12-23).
 * Before: every candidate was tested with an ASSUMED SE of 0.30, ranked by |ln(raw RR)| (a group twice as well off outranked one
 * 1.9x worse off), PAR% used Levin with RR vs the all-race total on any unit, and the CI column was the assumed-SE interval.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));

import { DisparityMetricsPanel, comparabilityNote, computePopulationShareByRace, pivotRows } from '@/components/results-client';
import { lnRRStats, parPercent, seFromMoe } from '@/lib/disparity-stats';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Cell = [race: string, value: number, moe: number | null];
function rows(id: string, label: string, unit: string, cells: Cell[]) {
  return cells.map(([race_group, value, moe]) => ({
    indicator_id: id, indicator_label: label, domain: 'economics', geography_id: '31055', geography_level: 'county',
    race_group, value, year: 2023, unit, suppressed: false, moe,
    _meta: { source: 'U.S. Census Bureau, American Community Survey 5-year' },
  }));
}
const DATA = [
  ...rows('acs_poverty_rate_v2', 'Poverty rate TEST', 'percent_0_100', [['all', 10, 0.3], ['black', 25, 2.5], ['white', 8, 0.6], ['asian', 4, 0.5]]),
  ...rows('acs_median_household_income_v2', 'Household income TEST', 'usd', [['all', 60000, 500], ['black', 30000, 3000]]),
  // no margin of error published: the standard lets such values feed derived statistics only at state level
  ...rows('acs_homeownership_rate', 'Homeownership TEST', 'percent_0_100', [['all', 70, null], ['black', 40, null]]).map(r => ({ ...r, geography_level: 'state', geography_id: '31' })),
  ...rows('acs5_2024.median_age', 'Median age TEST', 'years', [['all', 38, null], ['black', 30, null]]),
];

let container: HTMLElement; let root: Root; let text = '';
beforeAll(async () => {
  const pivoted = pivotRows(DATA as never, 'black', 'all');
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(<DisparityMetricsPanel pivotRows={pivoted} populationShareByRace={{ black: 0.05, white: 0.8, asian: 0.03 }} />); });
  text = container.textContent ?? '';
});
afterAll(() => { act(() => root.unmount()); container.remove(); });

test('pivotRows carries the published margin of error per group', () => {
  const p = pivotRows(DATA as never, 'black', 'all').find(r => r.indicator_id === 'acs_poverty_rate_v2')!;
  expect(p.groupMoe).toMatchObject({ all: 0.3, black: 2.5, white: 0.6 });
});

test('no assumed standard error anywhere in the panel', () => {
  expect(text).not.toMatch(/0\.30|SE=0\.30|assumed/i);
});

test('an indicator with no better/worse direction is not ranked', () => {
  expect(text).not.toContain('Median age TEST');
});

test('ranking is by the direction-adjusted ratio, tested first: poverty 2.50x, income 2.00x, then untested homeownership 1.75x, then the group that is better off', () => {
  const at = (s: string) => text.indexOf(s);
  expect(at('Poverty rate TEST')).toBeGreaterThan(-1);
  const order = ['Poverty rate TEST', 'Household income TEST', 'Homeownership TEST'].map(at);
  expect(order[0]).toBeLessThan(order[1]);
  expect(order[1]).toBeLessThan(order[2]);
  // the Asian poverty row (0.40x, far better off) is last, not near the top as |ln RR| = 0.92 would have put it
  const asianPoverty = text.lastIndexOf('Poverty rate TEST');
  expect(asianPoverty).toBeGreaterThan(at('Homeownership TEST'));
});

test('the 95% CI is built from the published margins of error', () => {
  const s = lnRRStats({ rate: 25, refRate: 10, direction: 'lower_better', seRate: seFromMoe(2.5), seRef: seFromMoe(0.3) })!;
  expect(text).toContain(`${s.ci95[0].toFixed(2)}–${s.ci95[1].toFixed(2)}`);
});

test('a comparison with no margin of error is "not tested" with no CI', () => {
  expect(text).toContain('not tested');
  expect(text).toContain('n/a');
});

test('PAR% is Levin vs everyone else, rate indicators only', () => {
  const par = parPercent({ rate: 25, refRate: 10, share: 0.05, direction: 'lower_better', unit: 'percent_0_100' })!;
  expect(par.toFixed(1)).toBe('7.9'); // the old formula gave 7.0
  expect(text).toContain('7.9%');
  expect(text).not.toContain('7.0%');
});

test('pivotRows drops every ratio built on an "all" value that is only the plain average of the group rows', () => {
  const hm = rows('economics.hmda_home_purchase_denial_race_2024', 'Denial TEST', 'percent_0_100', [
    ['all', 15.526775, null], ['black', 13.682678311499272, null], ['white', 7.345137392949089, null], ['asian', 10, null], ['aian', 19.333333333333332, null], ['nhpi', 27.272727272727273, null],
  ]);
  const p = pivotRows(hm.map(r => ({ ...r, _meta: { source: 'Home Mortgage Disclosure Act (HMDA), CFPB' } })) as never, 'black', 'all')[0];
  expect(p.referenceNotATotal).toBe(true);
  expect(p.rateRatio).toBeNull(); expect(p.gapTier).toBeNull(); expect(p.indexOfDisparity).toBeNull(); expect(p.worstGroup).toBeNull();
  expect(comparabilityNote(p)).toMatch(/plain average/);
});

test('series with verified source defects (stat-apidata) produce no ratio, tier, IoD, worst group or ranking, and say why', () => {
  const mk = (id: string, geo = '31055', level = 'county', year = 2023) => rows(id, 'Defect TEST', 'percent_0_100', [['all', 10, 0.3], ['black', 25, 2.5], ['white', 8, 0.6], ['asian', 5, 0.5], ['aian', 12, 1], ['hispanic', 9, 1]])
    .map(r => ({ ...r, geography_id: geo, geography_level: level, year }));
  for (const [id, geo, lvl, yr] of [['justice.arrests', '31055', 'county', 2023], ['nea.qwi_avg_quarterly_earnings', '31055', 'county', 2023], ['mortgage_denial_rate', '31055', 'county', 2022], ] as const) {
    const p = pivotRows(mk(id, geo, lvl, yr) as never, 'black', 'all')[0];
    expect(p.gapExcluded).toBeTruthy();
    expect(p.rateRatio).toBeNull(); expect(p.gapTier).toBeNull(); expect(p.indexOfDisparity).toBeNull(); expect(p.worstGroup).toBeNull();
    expect(comparabilityNote(p)).toBe(p.gapExcluded);
  }
  const ok = pivotRows(mk('nea_cj_fbi_arrests_burglary_rate_per100k_pooled5yr', '31173') as never, 'black', 'all')[0]; // Thurston: released after API re-verification
  expect(ok.gapExcluded).toBeUndefined();
});

test('population share = group count / published total of the same place and year (race-count audit RC-02), never the sum of overlapping groups', () => {
  const c = (race: string, value: number, year = 2024) => ({ indicator_id: 'acs5_b01001_population', race_group: race, value, year, unit: 'count' });
  const shares = computePopulationShareByRace([
    c('all', 1000), c('white', 700), c('black', 60), c('hispanic', 150), c('asian', 30), c('multiracial', 20),
    c('all', 900, 2023), c('black', 90, 2023), // an older year is never added in
  ] as never)!;
  expect(shares.black).toBeCloseTo(0.06, 12);      // the old sum-of-groups denominator (960) gave 0.0625; summing years gave more
  expect(shares.hispanic).toBeCloseTo(0.15, 12);
  expect(shares.all).toBeUndefined();
  // no published total: no share at all (PAR% omitted), not a guessed denominator
  expect(computePopulationShareByRace([c('black', 60), c('white', 700)] as never)).toBeNull();
});

test('source no longer contains the assumed-SE machinery', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'components', 'results-client.tsx'), 'utf8');
  expect(src).not.toMatch(/SE_DEFAULT|function normalCDF|computePAR\([^)]/);
});

// (rows here are already mapped: mapRaw turns the shard fields numerator/denominator (or num/den) and moe_level into `_rel`)
test('counts behind a rate (numerator / denominator / moe_level) reach the reliability check: a rate from 5 cases is withheld, one from 400 is ranked', () => {
  const mk = (cases: number) => ([
    { indicator_id: 'cancer.death_rate.lung', indicator_label: `Cancer death rate TEST ${cases}`, domain: 'health', geography_id: '31', geography_level: 'state', year: 2023, unit: 'rate_per_100k', suppressed: false, _meta: { source: 'NCHS, CDC WONDER' },
      race_group: 'all', value: 40, _rel: { numerator: 4000, denominator: 10_000_000 } },
    { indicator_id: 'cancer.death_rate.lung', indicator_label: `Cancer death rate TEST ${cases}`, domain: 'health', geography_id: '31', geography_level: 'state', year: 2023, unit: 'rate_per_100k', suppressed: false, _meta: { source: 'NCHS, CDC WONDER' },
      race_group: 'black', value: 80, _rel: { numerator: cases, denominator: Math.round(cases / 80 * 100000) } },
  ]);
  const few = pivotRows(mk(5) as never, 'black', 'all')[0];
  expect(few.groupRel?.black).toMatchObject({ numerator: 5 });
  expect(few.rateRatio).toBeNull(); expect(few.ratioNotReliable).toBe(true);
  const many = pivotRows(mk(400) as never, 'black', 'all')[0];
  expect(many.ratioNotReliable).toBe(false);
  expect(many.rateRatio).not.toBeNull();
});

test('source: the "Biggest gaps" cards skip neutral indicators, withheld series and unreliable comparisons', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'components', 'results-client.tsx'), 'utf8');
  const cards = src.slice(src.indexOf('function TopGapsPanel'), src.indexOf('function reliabilityCell'));
  expect(cards).toMatch(/dir === 'neutral' \|\| row\.gapExcluded \|\| row\.referenceNotATotal/);
  expect(cards).toMatch(/pairReliability\(reliabilityCell\(row, race\), reliabilityCell\(row, REF\)\)/);
  expect(cards).toMatch(/pr\.modeled/);
});
