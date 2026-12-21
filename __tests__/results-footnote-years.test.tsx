/**
 * Live test D8: the /results footnote said "1 measure (4 data points across years)" for the eviction indicator, whose four
 * data points are four measures in the single year 2018. "across years" is only true when the rows span more than one year.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { encodeShard } from '@/lib/geo-shard';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/data-registry', () => ({
  __esModule: true,
  ADDITIONAL_DATA_FILES: [{ url: '/data/zz_fixture_source_file.json', domain: 'economics', shard: true }],
}));

import ResultsClient from '@/components/results-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();

type R = { id: string; label: string; unit: string; year: number; value: number; measure?: string };
const mk = (list: R[]) => list.map((r) => ({
  indicator_id: r.id, indicator: r.label, domain: 'economics', unit: r.unit, race_group: 'all', value: r.value,
  year: r.year, geography_id: '31', geography_level: 'state', ...(r.measure ? { measure: r.measure } : {}),
}));

function stub(rows: object[]) {
  const FIXTURE = encodeShard({ level: 'state', id: '31', gid: 'NE' }, rows as never);
  const INDEX = { levels: { state: { '31': { rows: rows.length } } } };
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => INDEX };
    if (u === '/data/geo_shards/state/31.json') return { ok: true, status: 200, json: async () => FIXTURE };
    if (u.startsWith('/data/geo_shards/') || /geo_indicators_|canonical_|equity_gap_|county_equity_index/.test(u)) return notFound;
    const file = path.join(ROOT, u);
    if (!fs.existsSync(file)) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
}

async function mount(rows: object[]) {
  stub(rows);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<ResultsClient geo="NE" geoType="state" geos={undefined} races={[]} domains={[]} fundingProgram="" />);
  });
  const deadline = Date.now() + 120_000;
  while (!container.querySelector('table tbody tr') && Date.now() < deadline) {
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  }
  return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

// The fetch stub also serves the real statewide files, so narrow the table to the fixture the way a reader would: search.
async function search(c: HTMLElement, text: string) {
  const input = c.querySelector('input[aria-label="Search indicators by name or domain"]') as HTMLInputElement;
  expect(input).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const footnote = (c: HTMLElement) => Array.from(c.querySelectorAll('span')).map((s) => s.textContent ?? '').find((t) => /\d+ measures?\b/.test(t) && /data points/.test(t)) ?? '';

describe('results footnote: "across years" only when the data spans years', () => {
  test('four measures of one indicator, all in 2018: data points are counted without "across years"', async () => {
    const m = await mount(mk([
      { id: 'zz_evict', label: 'Zz Eviction Filings', unit: 'count', year: 2018, value: 5960, measure: 'filings' },
      { id: 'zz_evict', label: 'Zz Eviction Filings', unit: 'rate', year: 2018, value: 6.5, measure: 'rate_per_100' },
      { id: 'zz_evict', label: 'Zz Eviction Filings', unit: 'count', year: 2018, value: 91717, measure: 'renting_households' },
      { id: 'zz_evict', label: 'Zz Eviction Filings', unit: 'count', year: 2018, value: 5254, measure: 'threats' },
    ]));
    await search(m.container, 'Zz Eviction');
    const t = footnote(m.container);
    expect(t).toMatch(/\(4 data points\)/);
    expect(t).not.toMatch(/across years/);
    m.unmount();
  }, 150_000);

  test('one indicator in three years keeps "across years"', async () => {
    const m = await mount(mk([2019, 2020, 2021].map((year, i) => ({ id: 'zz_years', label: 'Zz Rate Over Years', unit: 'percent_0_100', year, value: 10 + i }))));
    await search(m.container, 'Zz Rate Over Years');
    const t = footnote(m.container);
    expect(t).toMatch(/\(3 data points across years\)/);
    m.unmount();
  }, 150_000);
});
