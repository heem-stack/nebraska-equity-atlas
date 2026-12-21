/**
 * The /results loader reads rows for entries flagged `shard: true` from ONE per-geography shard
 * (public/data/geo_shards/<level>/<id>.json) instead of the entry's source file, and treats a missing
 * shard as "no extra rows". A fixture shard stands in for the real ones.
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
const requested: string[] = [];

const rowsFor = (race: string, value: number) => ({
  indicator_id: 'zz_fixture_rate', indicator: 'Zz Fixture Rate', domain: 'economics', unit: 'percent_0_100',
  race_group: race, value, year: 2022, geography_id: '31005', geography_level: 'county',
});
const FIXTURE = encodeShard({ level: 'county', id: '31005', gid: '31005' }, [rowsFor('all', 10), rowsFor('white', 9), rowsFor('black', 31)]);
const SHARD_INDEX = { levels: { county: { '31005': { rows: 3 } } } };

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    requested.push(u);
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => SHARD_INDEX };
    if (u === '/data/geo_shards/county/31005.json') return { ok: true, status: 200, json: async () => FIXTURE };
    if (u.startsWith('/data/geo_shards/')) return notFound;
    const file = path.join(ROOT, u);
    if (!fs.existsSync(file)) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
});

async function renderPage(geo: string, geoType: string): Promise<{ container: HTMLElement; root: Root }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ResultsClient geo={geo} geoType={geoType} geos={undefined} races={[]} domains={[]} fundingProgram="" />);
  });
  const deadline = Date.now() + 120_000;
  while (!container.querySelector('#results-headline') && Date.now() < deadline) {
    await act(async () => { await new Promise(r => setTimeout(r, 500)); });
  }
  return { container, root };
}

describe('sharded entries', () => {
  let container: HTMLElement;
  let root: Root;
  beforeAll(async () => {
    requested.length = 0;
    ({ container, root } = await renderPage('31005', 'county'));
  }, 150_000);
  afterAll(() => { act(() => root.unmount()); container.remove(); });

  test('the county shard is fetched, the entry source file is not', () => {
    expect(requested).toContain('/data/geo_shards/county/31005.json');
    expect(requested).not.toContain('/data/zz_fixture_source_file.json');
  });

  test('shard rows reach the page through the normal pivot', () => {
    expect(container.textContent).toMatch(/Zz Fixture Rate/);
  });
});

describe('a geography with no shard', () => {
  test('renders normally and asks the index before any shard file', async () => {
    requested.length = 0;
    const { container, root } = await renderPage('Wahoo', 'city');
    expect(container.querySelector('#results-headline')).not.toBeNull();
    expect(requested.filter(u => u.startsWith('/data/geo_shards/') && u !== '/data/geo_shards/index.json')).toEqual([]);
    act(() => root.unmount()); container.remove();
  }, 150_000);
});
