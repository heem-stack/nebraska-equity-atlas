/**
 * REI card and badge: a rated place shows the score, tier, range, rank and per-group PARITY bars (v1 inverted the group bars: it drew 100 - value of
 * a number that was already a disparity); a not-rated place shows "Not rated: insufficient data" with the reason and never a number; a ZIP that
 * merely ends in 31 shows nothing (v1 showed the Nebraska score).
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const ROWS = [
  { geo_id: '31', geo_type: 'state', name: 'Nebraska', status: 'rated', rei: 59.57, reason: null, n_domains: 3, domain_scores: { economics: 53.11, education: 64.28, health: 95 }, group_parity: { black: 51.36, hispanic: 70.04, aian: 44.79 }, race_disparity: { black: 51.36, hispanic: 70.04, aian: 44.79 }, domains: {}, rei_range: [52.05, 67.3], rank: null, rank_of: null, confidence: 'low' },
  { geo_id: '31055', geo_type: 'county', name: 'Douglas', status: 'rated', rei: 51.27, reason: null, n_domains: 2, domain_scores: { economics: 46.73, education: 55.82 }, group_parity: { black: 47.44, hispanic: 63 }, race_disparity: { black: 47.44, hispanic: 63 }, domains: {}, rei_range: [44.24, 59.34], rank: 5, rank_of: 5, confidence: 'low' },
  { geo_id: '31009', geo_type: 'county', name: 'Blaine', status: 'not_rated', rei: null, reason: 'No domain has at least two indicators with reliable race-by-race data', n_domains: 0, domain_scores: {}, group_parity: {}, race_disparity: {}, domains: {}, cause: 'no_denominator', gaps: [{ indicator_id: 'poverty_rate', label: 'Poverty rate', unit: 'percent_0_100', year: '2022', white: 4.1, black: 12.3, rr: 3, n_black: 410, n_white: 4625 }], gaps_unreliable: 3 },
];
const TREND = { geos: { '31055': { series: [ { year: 2014, rei: 40.2, n_domains: 2, comparable: false }, { year: 2019, rei: 47.5, n_domains: 3, comparable: true }, { year: 2024, rei: 51.3, n_domains: 3, comparable: true } ] } } };
jest.mock('@/lib/fetch-data', () => ({ fetchData: jest.fn(async (url: string) => ({ ok: true, json: async () => (/rei_trend/.test(url) ? TREND : ROWS) })) }));
jest.mock('@/components/glossary-term', () => ({ GlossaryTerm: ({ children }: { children: React.ReactNode }) => <>{children}</>, GlossaryIcon: () => null }));

import ReiScoreCard from '@/components/rei-score-card';
import ReiScoreBadge from '@/components/rei-score-badge';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function mount(el: React.ReactElement): Promise<{ root: Root; box: HTMLElement }> {
  const box = document.createElement('div'); document.body.appendChild(box);
  const root = createRoot(box);
  await act(async () => { root.render(el); });
  await act(async () => { await Promise.resolve(); });
  return { root, box };
}

test('a rated county: score, tier, range, rank and group parity (not inverted)', async () => {
  const { root, box } = await mount(<ReiScoreCard geo="31055" />);
  const t = box.textContent ?? '';
  expect(t).toContain('51');
  expect(t).toContain('Significant disparity');
  expect(t).toContain('Range 44–59');
  expect(t).toContain('Rank 5 of 5 rated counties');
  expect(t).toContain('100 = parity with White');
  // group parity values are shown as given (47 and 63), not as 100 - value (53 and 37)
  expect(t).toMatch(/Black\s*47/);
  expect(t).toMatch(/Hispanic\/Latino\s*63/);
  expect(t).not.toMatch(/Black\s*53/);
  await act(async () => root.unmount());
});

test('the trend: only years on the same domains are drawn, labelled ACS-only and not the headline; a place without a trend shows none', async () => {
  const { root, box } = await mount(<ReiScoreCard geo="31055" />);
  const t = box.textContent ?? '';
  expect(t).toContain('REI by year (ACS indicators only)');
  expect(t).toContain('2019: 48 → 2024: 51');
  expect(t).not.toContain('2014: 40');
  expect(t).toContain('it is not the headline score above');
  expect(t).toContain('2010–2014'.replace('2010', '2010'));
  await act(async () => root.unmount());
  const b = await mount(<ReiScoreCard geo="31" />);
  expect(b.box.textContent).not.toContain('REI by year');
  await act(async () => b.root.unmount());
});

test('a not-rated county: "Not rated: insufficient data", the reason, no score and no tier', async () => {
  const { root, box } = await mount(<ReiScoreCard geo="31009" />);
  const t = box.textContent ?? '';
  expect(t).toContain('Not rated: insufficient data');
  expect(t).toContain('A composite score is not shown because too few groups have published population counts');
  expect(t).toContain('Verified Black–White gaps in this place');
  expect(t).toContain('Under this rule 1 of 2 Nebraska counties in the index can be rated.');
  expect(t).toContain('Poverty rate (2022): Black 12.3% vs White 4.1%');
  expect(t).toContain('3.00× worse off');
  expect(t).toContain('3 other Black–White comparisons here could not be verified');
  expect(t).not.toMatch(/Strong equity|Moderate equity|Significant disparity|Severe disparity|Mixed equity/);
  expect(box.querySelector('svg')).toBeNull();
  await act(async () => root.unmount());
});

test('a ZIP code ending in 31 shows no card (v1 showed the Nebraska statewide score)', async () => {
  const { root, box } = await mount(<ReiScoreCard geo="68131" />);
  expect(box.textContent).toBe('');
  await act(async () => root.unmount());
});

test('badge: rated shows REI and tier; not rated shows "not rated" and no number', async () => {
  const a = await mount(<ReiScoreBadge geo="31055" />);
  expect(a.box.textContent).toContain('REI 51');
  expect(a.box.textContent).toContain('Significant disparity');
  await act(async () => a.root.unmount());
  const b = await mount(<ReiScoreBadge geo="31009" />);
  expect(b.box.textContent).toContain('not rated');
  expect(b.box.textContent).not.toMatch(/REI \d/);
  await act(async () => b.root.unmount());
});
