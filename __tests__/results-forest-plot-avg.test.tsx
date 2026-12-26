/**
 * RES-2: on /results (statewide) with a `races=` URL param -- the form Search links in with -- the Forest Plot
 * button stayed disabled ("Select NE State Average ...") even after the NE State Avg toggle was clicked.
 *
 * Root cause: two race states that never met. `activeRaces` was seeded once from the URL's races and had no setter
 * call anywhere, yet it scopes the pivot (rowsForPivot) and the reference race; the race buttons and the Compare
 * menu only wrote `visibleRaces` / `compareRace`. So with races=black,white the NE State Avg ('all') rows were never
 * in the pivot, the Forest Plot guard (`!activeRaces.includes('all')`) could never clear, and a Compare choice
 * outside the URL's races was ignored. The Forest Plot itself needs only rows that carry an 'all' value.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { encodeShard } from '@/lib/geo-shard';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
// An indicator with no better/worse direction has no gap tier (stat-disparity, results-client pivotRows), and an id the registry does not know is
// 'neutral'. The fixture ids are not registered, so give them a direction like any real adverse-rate indicator.
jest.mock('@/lib/indicator-directions', () => {
  const actual = jest.requireActual('@/lib/indicator-directions');
  return { ...actual, getIndicatorDirection: (id: string) => (/^zz_/.test(id) ? 'lower_better' : actual.getIndicatorDirection(id)) };
});
jest.mock('@/lib/data-registry', () => ({
  __esModule: true,
  ADDITIONAL_DATA_FILES: [{ url: '/data/zz_fixture_source_file.json', domain: 'economics', shard: true }],
}));

import ResultsClient from '@/components/results-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();

const row = (id: string, label: string, race: string, value: number) => ({
  indicator_id: id, indicator: label, domain: 'economics', unit: 'percent_0_100',
  race_group: race, value, year: 2022, geography_id: '31', geography_level: 'state',
});
const rowsFor = (id: string, label: string, v: Record<string, number>) =>
  Object.entries(v).map(([race, value]) => row(id, label, race, value));
const FIXTURE = encodeShard({ level: 'state', id: '31', gid: 'NE' }, [
  ...rowsFor('zz_fixture_rate_a', 'Zz Fixture Rate A', { all: 10, white: 9, black: 31, hispanic: 14 }),
  ...rowsFor('zz_fixture_rate_b', 'Zz Fixture Rate B', { all: 12, white: 11, black: 20, hispanic: 18 }),
]);
const NO_AVG_FIXTURE = encodeShard({ level: 'state', id: '31', gid: 'NE' },
  rowsFor('zz_fixture_rate_a', 'Zz Fixture Rate A', { white: 9, black: 31, hispanic: 14 }));
let served = FIXTURE;
const SHARD_INDEX = { levels: { state: { '31': { rows: 8 } } } };

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => SHARD_INDEX };
    if (u === '/data/geo_shards/state/31.json') return { ok: true, status: 200, json: async () => served };
    // Hermetic: only the fixture shard exists, so the two fixture indicators are the whole page (page 1, no real
    // statewide data to page them out). Only the small shared lookup files are served from disk.
    if (u.startsWith('/data/geo_shards/') || /geo_indicators_|canonical_|equity_gap_|county_equity_index/.test(u)) return notFound;
    const file = path.join(ROOT, u);
    if (!fs.existsSync(file)) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
});

async function renderStatewide(races: string[]): Promise<{ container: HTMLElement; root: Root }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ResultsClient geo="NE" geoType="state" geos={undefined} races={races} domains={[]} fundingProgram="" />);
  });
  const deadline = Date.now() + 120_000;
  while (!container.querySelector('#results-headline') && Date.now() < deadline) {
    await act(async () => { await new Promise(r => setTimeout(r, 500)); });
  }
  return { container, root };
}

const buttonByText = (c: HTMLElement, re: RegExp) =>
  Array.from(c.querySelectorAll('button')).find(b => re.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
const raceChip = (c: HTMLElement, re: RegExp) =>
  Array.from(c.querySelectorAll('[role="group"][aria-label="Race group filter"] button')).find(b => re.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined) => {
  expect(el).toBeDefined();
  await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
};

describe('Forest Plot on the statewide page, URL carries races=black,white', () => {
  let container: HTMLElement;
  let root: Root;
  beforeAll(async () => { ({ container, root } = await renderStatewide(['black', 'white'])); }, 150_000);
  afterAll(() => { act(() => root.unmount()); container.remove(); });

  test('the fixture rows reach the table', () => {
    expect(container.textContent).toMatch(/Zz Fixture Rate A/);
  });

  test('the Forest Plot button is enabled on load, before any toggle is touched', () => {
    expect(raceChip(container, /NE State Avg/)?.getAttribute('aria-pressed')).toBe('false');
    const b = buttonByText(container, /^Forest Plot$/);
    expect(b).toBeDefined();
    expect(b!.disabled).toBe(false);
  });

  test('NE State Avg starts off, then the toggle turns it on', async () => {
    expect(raceChip(container, /NE State Avg/)?.getAttribute('aria-pressed')).toBe('false');
    await click(raceChip(container, /NE State Avg/));
    expect(raceChip(container, /NE State Avg/)?.getAttribute('aria-pressed')).toBe('true');
  });

  test('the Forest Plot button is enabled after the toggle (and does not depend on it)', () => {
    const b = buttonByText(container, /^Forest Plot$/);
    expect(b).toBeDefined();
    expect(b!.disabled).toBe(false);
    expect(b!.title).toBe('');
  });

  test('the Forest Plot renders its SVG with the Black rate ratios against the NE State Avg', async () => {
    await click(buttonByText(container, /^Forest Plot$/));
    const svg = container.querySelector('svg[aria-label^="Forest plot"]');
    expect(svg).not.toBeNull();
    const text = svg!.textContent ?? '';
    expect(text).toMatch(/Black/);
    expect(text).toMatch(/3\.10×/); // Black 31 / NE average 10
    expect(container.textContent).not.toMatch(/Not enough data for forest plot/);
    // and back to the table
    await click(buttonByText(container, /^Table View$/));
    expect(container.querySelector('svg[aria-label^="Forest plot"]')).toBeNull();
  });
});

describe('the Compare menu and race chips act on the data, not only on the display', () => {
  let container: HTMLElement;
  let root: Root;
  beforeAll(async () => { ({ container, root } = await renderStatewide(['black'])); }, 150_000);
  afterAll(() => { act(() => root.unmount()); container.remove(); });

  test('the NE State Avg column has values once it is toggled on (its rows are in the pivot)', async () => {
    await click(raceChip(container, /NE State Avg/));
    const headers = Array.from(container.querySelectorAll('table thead th')).map(h => h.textContent ?? '');
    const avgCol = headers.findIndex(h => /NE State Avg/.test(h));
    expect(avgCol).toBeGreaterThanOrEqual(0);
    const bodyRow = Array.from(container.querySelectorAll('table tbody tr')).find(r => /Zz Fixture Rate A/.test(r.textContent ?? ''));
    expect(bodyRow).toBeDefined();
    const cell = bodyRow!.querySelectorAll('td')[avgCol];
    expect(cell?.textContent ?? '').toMatch(/10/);
  });

  test('choosing Hispanic in Compare makes Hispanic the focal group even though the URL named only black', async () => {
    const select = Array.from(container.querySelectorAll('select')).find(s => /Hispanic/.test(s.textContent ?? '')) as HTMLSelectElement;
    expect(select).toBeDefined();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, 'hispanic');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.querySelector('#results-headline')?.textContent ?? '').toMatch(/Hispanic/);
  });
});

describe('Forest Plot when the place has no NE State Avg figures at all', () => {
  let container: HTMLElement;
  let root: Root;
  beforeAll(async () => { served = NO_AVG_FIXTURE; ({ container, root } = await renderStatewide(['black', 'white'])); }, 150_000);
  afterAll(() => { served = FIXTURE; act(() => root.unmount()); container.remove(); });

  test('the button is disabled and says why (there is nothing to plot against)', () => {
    expect(container.textContent).toMatch(/Zz Fixture Rate A/);
    const b = buttonByText(container, /^Forest Plot$/);
    expect(b).toBeDefined();
    expect(b!.disabled).toBe(true);
    expect(b!.title).toMatch(/no NE State Avg figures/);
  });
});

describe('a link that names only White (the default focal group, Black, is not in the URL)', () => {
  let container: HTMLElement;
  let root: Root;
  beforeAll(async () => { ({ container, root } = await renderStatewide(['white'])); }, 150_000);
  afterAll(() => { act(() => root.unmount()); container.remove(); });

  test('the headline compares Black (the Compare menu shows Black) and the table has a real rate ratio, not an empty one', () => {
    expect(container.querySelector('#results-headline')?.textContent ?? '').toMatch(/Black/);
    expect(container.querySelector('#results-headline')?.textContent ?? '').not.toMatch(/not enough/i);
    const ratio = Array.from(container.querySelectorAll('table tbody td[data-label="Rate ratio"]')).map(t => t.textContent);
    expect(ratio.some(t => t && t !== '—')).toBe(true);
  });
});
