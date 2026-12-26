/**
 * stat-ui (stat-datawriter chain55): shard rows now carry `moe` with a `moe_basis`. 'handbook_derived' is an approximate margin the
 * pipeline derived itself (the source did not publish one); 'published' and 'replicate_weights' are the source's own. The Results page
 * must say how many figures on screen rest on an approximate margin, and say nothing when none do.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { encodeShard, decodeShard } from '@/lib/geo-shard';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/data-registry', () => ({
  __esModule: true,
  ADDITIONAL_DATA_FILES: [{ url: '/data/zz_fixture_source_file.json', domain: 'health', shard: true }],
}));

import ResultsClient from '@/components/results-client';
import type { IndicatorRegistry } from '@/lib/indicator-registry';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PUBLIC = path.join(__dirname, '..', 'public');
const REG_DOC: IndicatorRegistry = {
  schemaVersion: 1,
  indicators: {
    zz_moe_rate: { label: 'Zz margin rate', domain: 'health', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, source: 'U.S. Census Bureau, American Community Survey' },
  },
};
const cell = (race: string, raw: string, value: number, basis?: string) => ({
  indicator_id: 'zz_moe_rate', indicator: 'Zz margin rate', domain: 'health', unit: 'percent_0_100', race_group: race, raceth_label: raw, value, year: 2022,
  geography_id: '31005', geography_level: 'county', moe: 1.5, ...(basis ? { moe_basis: basis } : {}),
});
const shardOf = (rows: ReturnType<typeof cell>[]) => encodeShard({ level: 'county', id: '31005', gid: '31005' }, rows);
const fileCache = new Map<string, unknown>();
const serve = (shard: unknown) => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/indicator_registry.json') return { ok: true, status: 200, json: async () => REG_DOC };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => ({ levels: { county: { '31005': { rows: 3 } } } }) };
    if (u === '/data/geo_shards/county/31005.json') return { ok: true, status: 200, json: async () => shard };
    if (u.startsWith('/data/geo_shards/')) return notFound;
    const file = path.join(PUBLIC, u);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return notFound;
    if (!fileCache.has(file)) fileCache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => fileCache.get(file) };
  };
};
async function mountResults(races: string[]) {
  const container = document.createElement('div'); document.body.appendChild(container);
  const rootEl = createRoot(container);
  await act(async () => { rootEl.render(<ResultsClient geo="31005" geoType="county" geos={undefined} races={races} domains={[]} fundingProgram="" />); });
  const deadline = Date.now() + 120_000;
  while (!container.querySelector('#results-headline') && Date.now() < deadline) await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 800)); });
  return { container, root: rootEl };
}

describe('the shard keeps the margin basis', () => {
  it('moe_basis survives encode and decode beside its margin, and is dropped when the row has no margin', () => {
    const withBasis = decodeShard(shardOf([cell('black', 'Black', 10, 'handbook_derived')]));
    expect(withBasis[0]).toMatchObject({ moe: 1.5, moe_basis: 'handbook_derived' });
    const noMargin = decodeShard(shardOf([{ ...cell('black', 'Black', 10, 'handbook_derived'), moe: undefined as unknown as number }]));
    expect(noMargin[0].moe_basis).toBeUndefined();
  });
});

describe('ResultsClient: approximate margins of error', () => {
  let m: { container: HTMLElement; root: Root };
  afterEach(() => { act(() => m.root.unmount()); m.container.remove(); });

  it('names the count of figures that rest on a derived margin, and only those', async () => {
    serve(shardOf([cell('all', 'All', 12, 'published'), cell('white', 'White', 11, 'published'), cell('black', 'Black', 18, 'handbook_derived')]));
    m = await mountResults(['black']);
    const note = m.container.querySelector('[data-testid="moe-basis-note"]');
    expect(note).not.toBeNull();
    expect(note!.textContent).toMatch(/for 1 figure below/);
    expect(note!.textContent).toMatch(/estimated one with a standard Census Bureau formula/);
  }, 150_000);

  it('shows no note when every margin is the source\'s own', async () => {
    serve(shardOf([cell('all', 'All', 12, 'published'), cell('white', 'White', 11, 'replicate_weights'), cell('black', 'Black', 18, 'published')]));
    m = await mountResults(['black']);
    expect(m.container.querySelector('[data-testid="moe-basis-note"]')).toBeNull();
  }, 150_000);

  it('shows no note for rows that carry no basis at all', async () => {
    serve(shardOf([cell('all', 'All', 12), cell('white', 'White', 11), cell('black', 'Black', 18)]));
    m = await mountResults(['black']);
    expect(m.container.querySelector('[data-testid="moe-basis-note"]')).toBeNull();
  }, 150_000);
});
