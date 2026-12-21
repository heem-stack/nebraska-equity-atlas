/**
 * Compare and Trends must not chart, tabulate or label a suppressed value: rows keep their raw value in the data
 * (suppressed: true) but only the published number reaches a chart mark, table cell or tooltip. They also hide
 * superseded ids from the pickers and show the race and ethnicity basis caption for the chosen indicator.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import CompareClient from '../app/analyze/compare/compare-client';
import TrendsClient from '../app/analyze/trends/trends-client';
import type { IndicatorRow } from '../lib/types';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REGISTRY = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'indicator_registry.json'), 'utf8'));
beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    if (String(url).includes('indicator_registry')) return { ok: true, status: 200, json: async () => REGISTRY };
    return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
  };
});

// registry (data freeze 2026-12-21): acs_mhi_zcta -> acs_mhi_allrace_zcta -> acs_median_household_income_v2 (the keeper)
const KEEPER = 'acs_median_household_income_v2'; // Median household income, usd; not superseded
const SUPERSEDED = 'acs_mhi_allrace_zcta'; // supersededBy the keeper
const SUPERSEDED_OLDER = 'acs_mhi_zcta'; // supersededBy acs_mhi_allrace_zcta (a chain: still hidden)

it('fixture ids still describe the registry: one keeper, two superseded ids', () => {
  const ind = REGISTRY.indicators as Record<string, { supersededBy?: string }>;
  expect(ind[KEEPER]).toBeDefined();
  expect(ind[KEEPER].supersededBy).toBeUndefined();
  expect(ind[SUPERSEDED].supersededBy).toBe(KEEPER);
  expect(ind[SUPERSEDED_OLDER].supersededBy).toBe(SUPERSEDED);
});
const row = (over: Partial<IndicatorRow>): IndicatorRow => ({
  indicator_id: KEEPER, domain: 'economics', geography_id: '68801', race_group: 'black', value: 40000, year: 2023,
  vintage_year: 2023, label: 'Median household income', unit: 'usd', ...over,
} as IndicatorRow);

// the caption mentions "Hispanic" in running text; a plotted series is a legend entry or table row labelled exactly so
const hasLabel = (c: HTMLElement, text: string) =>
  Array.from(c.querySelectorAll('span, td, text, th')).some(e => (e.textContent ?? '').trim() === text);

async function mount(el: React.ReactElement): Promise<{ container: HTMLElement; root: Root }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  await act(async () => { await new Promise(r => setTimeout(r, 100)); });
  return { container, root };
}
async function choose(container: HTMLElement, optionText: RegExp, value?: string) {
  const sel = Array.from(container.querySelectorAll('select')).find(s => Array.from(s.options).some(o => optionText.test(o.textContent ?? '') || o.value === value)) as HTMLSelectElement;
  const opt = Array.from(sel.options).find(o => optionText.test(o.textContent ?? '') || o.value === value)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(sel, opt.value); sel.dispatchEvent(new Event('change', { bubbles: true })); });
}

// the Compare indicator control is a searchable listbox (options wrap; a native select would clip long titles)
async function chooseIndicator(container: HTMLElement, text: RegExp) {
  const input = container.querySelector('input[role="combobox"]') as HTMLInputElement;
  await act(async () => { input.focus(); input.click(); });
  const opt = Array.from(container.querySelectorAll('[role="option"]')).find(o => text.test(o.textContent ?? '')) as HTMLElement;
  await act(async () => { opt.click(); });
}
const indicatorOptionValues = (container: HTMLElement) => {
  const input = container.querySelector('input[role="combobox"]') as HTMLInputElement;
  act(() => { input.focus(); input.click(); });
  const values = Array.from(container.querySelectorAll('[role="option"]')).map(o => o.getAttribute('data-value'));
  act(() => { input.blur(); });
  return values;
};

describe('Compare', () => {
  const data = [
    row({ race_group: 'black', value: 40000 }),
    row({ race_group: 'white', value: 60000 }),
    row({ race_group: 'hispanic', value: 77777, suppressed: true, suppression_reason: 'high_moe' }),
    row({ geography_id: '68802', race_group: 'black', value: 41000 }),
    row({ geography_id: '68802', race_group: 'white', value: 61000 }),
    row({ indicator_id: SUPERSEDED, label: 'Median household income', race_group: 'black', value: 40000 }),
    row({ indicator_id: SUPERSEDED_OLDER, label: 'Median household income', race_group: 'black', value: 40000 }),
  ];
  let container: HTMLElement; let root: Root;
  beforeAll(async () => {
    ({ container, root } = await mount(<CompareClient data={data} geoNames={{ '68801': 'ZIP 68801', '68802': 'ZIP 68802' }} />));
    await chooseIndicator(container, /Median household income/i);
    await choose(container, /ZIP 68801/);
    // Geography B: the second select with ZIP options
    const geoSelects = Array.from(container.querySelectorAll('select')).filter(s => Array.from(s.options).some(o => /ZIP 6880/.test(o.textContent ?? '')));
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(geoSelects[1], '68802'); geoSelects[1].dispatchEvent(new Event('change', { bubbles: true })); });
  });
  afterAll(() => { act(() => root.unmount()); container.remove(); });

  test('a suppressed cell is not charted, tabulated or written anywhere', () => {
    expect(container.querySelector('table')).not.toBeNull();
    expect(container.innerHTML).not.toMatch(/77[,.]?777/);
    expect(hasLabel(container, 'Hispanic')).toBe(false);
    expect(hasLabel(container, 'Black')).toBe(true);
  });
  test('published cells are shown', () => {
    expect(container.textContent).toMatch(/\$40,000/);
    expect(container.textContent).toMatch(/\$61,000/);
  });
  test('a superseded id is not offered beside its keeper', () => {
    const values = indicatorOptionValues(container);
    expect(values).toContain(KEEPER);
    expect(values).not.toContain(SUPERSEDED);
    expect(values).not.toContain(SUPERSEDED_OLDER);
  });
  test('the race and ethnicity basis caption is shown for the chosen indicator', () => {
    expect(container.querySelector('[data-testid="race-basis-note"]')?.textContent).toMatch(/Race and ethnicity basis/);
  });
});

describe('Trends', () => {
  const data = [
    row({ race_group: 'black', value: 40000, vintage_year: 2021 }),
    row({ race_group: 'black', value: 42000, vintage_year: 2022 }),
    row({ race_group: 'white', value: 60000, vintage_year: 2021 }),
    row({ race_group: 'white', value: 61000, vintage_year: 2022 }),
    row({ race_group: 'hispanic', value: 88888, vintage_year: 2021, suppressed: true, suppression_reason: 'high_moe' }),
    row({ race_group: 'hispanic', value: 99999, vintage_year: 2022, suppressed: true, suppression_reason: 'low_n' }),
    row({ indicator_id: SUPERSEDED, race_group: 'black', value: 40000, vintage_year: 2021 }),
    row({ indicator_id: SUPERSEDED, race_group: 'black', value: 42000, vintage_year: 2022 }),
    row({ indicator_id: SUPERSEDED_OLDER, race_group: 'black', value: 40000, vintage_year: 2021 }),
  ];
  let container: HTMLElement; let root: Root;
  beforeAll(async () => {
    ({ container, root } = await mount(<TrendsClient data={data} />));
    await choose(container, /Median household income/i);
  });
  afterAll(() => { act(() => root.unmount()); container.remove(); });

  test('a series whose every cell is suppressed is not plotted, and no raw suppressed value is written', () => {
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.innerHTML).not.toMatch(/88888|99999/);
    // legend lists Black and White only
    expect(container.textContent).toMatch(/Black/);
    expect(container.textContent).toMatch(/White/);
    expect(hasLabel(container, 'Hispanic')).toBe(false);
    expect(hasLabel(container, 'Black')).toBe(true);
  });
  test('a superseded id is not offered beside its keeper, and the domain reads as a label', () => {
    const indicatorSelect = Array.from(container.querySelectorAll('select')).find(s => Array.from(s.options).some(o => /select an indicator/i.test(o.textContent ?? ''))) as HTMLSelectElement;
    const values = Array.from(indicatorSelect.options).map(o => o.value);
    expect(values).toContain(KEEPER);
    expect(values).not.toContain(SUPERSEDED);
    expect(values).not.toContain(SUPERSEDED_OLDER);
    const domainSelect = Array.from(container.querySelectorAll('select')).find(s => Array.from(s.options).some(o => /all domains/i.test(o.textContent ?? ''))) as HTMLSelectElement;
    expect(Array.from(domainSelect.options).map(o => o.textContent)).toContain('Economics');
  });
  test('the race and ethnicity basis caption is shown for the chosen indicator', () => {
    expect(container.querySelector('[data-testid="race-basis-note"]')?.textContent).toMatch(/Race and ethnicity basis/);
  });
});
