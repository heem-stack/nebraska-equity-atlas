/**
 * Results: an empty group cell says why it is empty when the pipeline's availability files know (published_by_race.json,
 * suppression_summary.json), and stays a plain dash when they do not. Nothing is typed per indicator.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { encodeShard } from '@/lib/geo-shard';
import { resetCellAvailabilityCache } from '@/lib/cell-availability';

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

// zz_av_a has every group; zz_av_b has no White row (suppressed at the source); zz_av_c has no White row and the pipeline lists nothing for it.
const VALUES: Record<string, Record<string, number>> = {
  zz_av_a: { all: 5, white: 4, black: 40 },
  zz_av_b: { all: 6, black: 30 },
  zz_av_c: { all: 7, black: 20 },
};
const FIXTURE_ROWS = Object.entries(VALUES).flatMap(([id, groups]) =>
  Object.entries(groups).map(([race, value]) => ({
    indicator_id: id, indicator: `Zz ${id}`, domain: 'economics', unit: 'percent_0_100', race_group: race, value, year: 2022, geography_id: '31', geography_level: 'state',
  })),
);

const AVAILABILITY = {
  published: { zz_av_a: { state: { all: 1, white: 1, black: 1 } }, zz_av_b: { state: { all: 1, black: 1 } } },
  suppressed: { zz_av_b: { state: { white: { suppressed: 2, reasons: { low_n: 2 } } } } },
};
let availabilityServed = true;

function stub() {
  const FIXTURE = encodeShard({ level: 'state', id: '31', gid: 'NE' }, FIXTURE_ROWS as never);
  const INDEX = { levels: { state: { '31': { rows: FIXTURE_ROWS.length } } } };
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => INDEX };
    if (u === '/data/geo_shards/state/31.json') return { ok: true, status: 200, json: async () => FIXTURE };
    if (u === '/data/published_by_race.json') return availabilityServed ? { ok: true, status: 200, json: async () => ({ ids: AVAILABILITY.published }) } : notFound;
    if (u === '/data/suppression_summary.json') return availabilityServed ? { ok: true, status: 200, json: async () => ({ ids: AVAILABILITY.suppressed }) } : notFound;
    if (u.startsWith('/data/geo_shards/') || /geo_indicators_|canonical_|equity_gap_|county_equity_index/.test(u)) return notFound;
    const file = path.join(ROOT, u);
    if (!fs.existsSync(file)) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
}

async function mount() {
  stub();
  resetCellAvailabilityCache();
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
  await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
  return { c: container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

const rowOf = (c: HTMLElement, id: string) => Array.from(c.querySelectorAll('table tbody tr')).find((r) => (r.textContent ?? '').includes(`Zz ${id}`)) as HTMLElement | undefined;

describe('Results: an empty group cell names its reason from the availability files', () => {
  test('suppressed-only for the group -> "Suppressed by the source (small numbers)"; a group nothing is known about stays a dash', async () => {
    availabilityServed = true;
    const m = await mount();
    const b = rowOf(m.c, 'zz_av_b');
    expect(b).toBeTruthy();
    const tagged = b!.querySelector('.cell-availability') as HTMLElement | null;
    expect(tagged).toBeTruthy();
    expect(tagged!.getAttribute('aria-label')).toBe('Suppressed by the source (small numbers)');
    expect(tagged!.textContent).toMatch(/Suppressed/);
    // the pipeline lists nothing for zz_av_c: a plain dash, no invented reason
    const c = rowOf(m.c, 'zz_av_c');
    expect(c).toBeTruthy();
    expect(c!.querySelector('.cell-availability')).toBeNull();
    // a row with every group has no empty cell to explain
    expect(rowOf(m.c, 'zz_av_a')!.querySelector('.cell-availability')).toBeNull();
    m.unmount();
  }, 200_000);

  test('availability files that cannot be read: every empty cell is the plain dash', async () => {
    availabilityServed = false;
    const m = await mount();
    expect(m.c.querySelector('.cell-availability')).toBeNull();
    expect(rowOf(m.c, 'zz_av_b')!.textContent).toMatch(/—/);
    m.unmount();
    availabilityServed = true;
  }, 200_000);
});
