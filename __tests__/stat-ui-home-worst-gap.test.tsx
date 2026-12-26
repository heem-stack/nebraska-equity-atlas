/**
 * stat-ui (statistical accuracy sweep): the home page "Top Statewide Racial Equity Gaps" table named, as the "Highest Disparity Group", whichever group was
 * furthest from the state average in EITHER direction, so a group doing far BETTER than average (poverty ratio 0.40 = 2.5x on the good side) outranked a
 * group doing worse (1.5x). The adverse side depends on the indicator: higher is worse for poverty, lower is worse for income and homeownership.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import HomeStats from '@/components/home-stats';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const stats = {
  totalIndicators: 1, totalDomains: 1, totalRaceGroups: 9, totalGeoUnits: 1,
  headline_indicators: [
    { indicator_id: 'acs_poverty_rate', domain: 'economics', label: 'Poverty Rate', unit: 'percent_0_100', black: 15, white: 5, rate_ratio: 3, vintage: 'ACS 2020–2024',
      rates_by_race: { ne_state_avg: { label: 'NE State Avg', rate: 10, rr: 1 }, asian: { label: 'Asian', rate: 4, rr: 0.4 }, black: { label: 'Black', rate: 15, rr: 1.5 } } },
    { indicator_id: 'acs_median_household_income', domain: 'economics', label: 'Median Household Income', unit: 'usd', black: 1, white: 1, rate_ratio: 1, vintage: 'ACS 2020–2024',
      rates_by_race: { ne_state_avg: { label: 'NE State Avg', rate: 100000, rr: 1 }, asian: { label: 'Asian', rate: 180000, rr: 1.8 }, black: { label: 'Black', rate: 70000, rr: 0.7 } } },
  ],
};

it('names the group on the adverse side of each indicator', async () => {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: true, json: async () => stats }));
  const el = document.createElement('div'); document.body.appendChild(el);
  const root: Root = createRoot(el);
  await act(async () => { root.render(<HomeStats />); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const rows = Array.from(el.querySelectorAll('table tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent ?? ''));
  const pov = rows.find((r) => r[0].startsWith('Poverty Rate'))!;
  const inc = rows.find((r) => r[0].startsWith('Median Household Income'))!;
  expect(pov[1]).toBe('Black'); // not Asian, whose poverty is 2.5x BETTER than average
  expect(pov[4]).toBe('1.50×');
  expect(inc[1]).toBe('Black'); // not Asian, whose income is 1.8x above average
  expect(inc[4]).toBe('0.70×');
  act(() => root.unmount());
});
