/**
 * RES-3: /results?...&page=2 loaded at page 1. The results table kept its page in `useState(1)` and never read the
 * address; a reset-to-page-1 effect also runs when the row count changes, which includes the moment the rows first
 * load, so a naive "start from the URL" would be undone immediately. The page now starts from `?page=` (clamped to the
 * valid range, junk means 1), the first load keeps it, a later filter change resets it, and the address follows the
 * page (page 1 carries no `page` param).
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

// 45 indicators, rate ratio = 1 + i/10, so the default sort (rate ratio, descending) is i = 45 ... 1:
// page 1 = 45..26, page 2 = 25..6, page 3 = 5..1 (20 per page).
const label = (i: number) => `Zz Paged ${String(i).padStart(2, '0')}`;
const fixtureRows: object[] = [];
for (let i = 1; i <= 45; i++) {
  for (const [race, value] of [['all', 10], ['white', 10], ['black', 10 + i]] as const) {
    fixtureRows.push({
      indicator_id: `zz_paged_${i}`, indicator: label(i), domain: 'economics', unit: 'percent_0_100',
      race_group: race, value, year: 2022, geography_id: '31', geography_level: 'state',
    });
  }
}
const FIXTURE = encodeShard({ level: 'state', id: '31', gid: 'NE' }, fixtureRows as never);
const SHARD_INDEX = { levels: { state: { '31': { rows: fixtureRows.length } } } };

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => SHARD_INDEX };
    if (u === '/data/geo_shards/state/31.json') return { ok: true, status: 200, json: async () => FIXTURE };
    if (u.startsWith('/data/geo_shards/') || /geo_indicators_|canonical_|equity_gap_|county_equity_index/.test(u)) return notFound;
    const file = path.join(ROOT, u);
    if (!fs.existsSync(file)) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
});

async function renderAt(search: string): Promise<{ container: HTMLElement; root: Root }> {
  window.history.replaceState(null, '', `/results?geo=NE&geoType=state${search}`);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ResultsClient geo="NE" geoType="state" geos={undefined} races={[]} domains={[]} fundingProgram="" />);
  });
  const deadline = Date.now() + 120_000;
  while (!container.querySelector('table tbody tr') && Date.now() < deadline) {
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
  }
  await act(async () => { await new Promise(r => setTimeout(r, 300)); });
  return { container, root };
}

const tableLabels = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('table tbody tr'))
    .map(r => /Zz Paged (\d\d)/.exec(r.textContent ?? '')?.[1])
    .filter(Boolean)
    .map(Number);
const pageText = (c: HTMLElement) => /Page (\d+) of (\d+)/.exec(c.textContent ?? '')?.slice(1, 3).map(Number);
const urlPage = () => new URLSearchParams(window.location.search).get('page');
const btn = (c: HTMLElement, re: RegExp) =>
  Array.from(c.querySelectorAll('button')).find(b => re.test(b.textContent ?? '')) as HTMLButtonElement;
const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };

describe('?page= on load', () => {
  const mounted: Array<{ container: HTMLElement; root: Root }> = [];
  afterEach(() => { for (const m of mounted.splice(0)) { act(() => m.root.unmount()); m.container.remove(); } });
  const open = async (search: string) => { const m = await renderAt(search); mounted.push(m); return m.container; };

  test('no page param: page 1, the top 20 gaps, and the address stays clean', async () => {
    const c = await open('');
    expect(pageText(c)).toEqual([1, 3]);
    expect(tableLabels(c)).toEqual(Array.from({ length: 20 }, (_, k) => 45 - k));
    expect(urlPage()).toBeNull();
  }, 150_000);

  test('&page=2 opens page 2 (rows 25..6), not page 1', async () => {
    const c = await open('&page=2');
    expect(pageText(c)).toEqual([2, 3]);
    expect(tableLabels(c)).toEqual(Array.from({ length: 20 }, (_, k) => 25 - k));
    expect(urlPage()).toBe('2');
  }, 150_000);

  test('&page=3 opens the last, short page', async () => {
    const c = await open('&page=3');
    expect(pageText(c)).toEqual([3, 3]);
    expect(tableLabels(c)).toEqual([5, 4, 3, 2, 1]);
  }, 150_000);

  test('a page past the end is clamped to the last page, and the address says so', async () => {
    const c = await open('&page=99');
    expect(pageText(c)).toEqual([3, 3]);
    expect(urlPage()).toBe('3');
  }, 150_000);

  test.each(['0', '-4', 'abc', '2.5', ''])('junk page=%p means page 1 and the param is dropped', async (junk) => {
    const c = await open(`&page=${junk}`);
    expect(pageText(c)).toEqual([1, 3]);
    expect(urlPage()).toBeNull();
  }, 150_000);

  test('other address params and the hash survive a page change', async () => {
    const c = await open('&page=2&races=black,white');
    await click(btn(c, /Next/));
    expect(pageText(c)).toEqual([3, 3]);
    const q = new URLSearchParams(window.location.search);
    expect(q.get('page')).toBe('3');
    expect(q.get('geo')).toBe('NE');
    expect(q.get('geoType')).toBe('state');
    expect(q.get('races')).toBe('black,white');
  }, 150_000);

  test('Next/Prev keep the address and the page in step; page 1 carries no param', async () => {
    const c = await open('');
    await click(btn(c, /Next/));
    expect(urlPage()).toBe('2');
    expect(tableLabels(c)[0]).toBe(25);
    await click(btn(c, /Next/));
    expect(urlPage()).toBe('3');
    await click(btn(c, /Prev/));
    expect(urlPage()).toBe('2');
    await click(btn(c, /Prev/));
    expect(pageText(c)).toEqual([1, 3]);
    expect(urlPage()).toBeNull();
  }, 150_000);

  test('changing the filter resets to page 1 and drops the param', async () => {
    const c = await open('&page=2');
    const search = c.querySelector('input[type="search"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(search, 'Zz Paged 4');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // "Zz Paged 4" matches 40..45: 6 rows, one page
    expect(tableLabels(c)).toEqual([45, 44, 43, 42, 41, 40]);
    expect(urlPage()).toBeNull();
  }, 150_000);
  test('a page past the end is clamped for real: Prev from "page 99" goes to page 2, not 98', async () => {
    const c = await open('&page=99');
    expect(pageText(c)).toEqual([3, 3]);
    await click(btn(c, /Prev/));
    expect(pageText(c)).toEqual([2, 3]);
    expect(urlPage()).toBe('2');
    expect(tableLabels(c)[0]).toBe(25);
  }, 150_000);

  test('a number too large for a safe integer still means "the last page"', async () => {
    const c = await open('&page=99999999999999999999');
    expect(pageText(c)).toEqual([3, 3]);
    expect(urlPage()).toBe('3');
  }, 150_000);

  test('the address is edited in place: other params keep their exact spelling, the hash survives, and a page-less address is never rewritten', async () => {
    const spy = jest.spyOn(window.history, 'replaceState');
    window.history.replaceState(null, '', '/results?geo=NE&geoType=state&races=black,white&q=a%20b#h');
    spy.mockClear();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted.push({ container, root });
    await act(async () => {
      root.render(<ResultsClient geo="NE" geoType="state" geos={undefined} races={['black', 'white']} domains={[]} fundingProgram="" />);
    });
    for (let i = 0; i < 60 && !container.querySelector('table tbody tr'); i++) await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    expect(spy).not.toHaveBeenCalled(); // nothing to change on page 1 -> no replaceState (Next would treat it as a navigation)
    await click(btn(container, /Next/));
    expect(window.location.search).toBe('?geo=NE&geoType=state&races=black,white&q=a%20b&page=2');
    expect(window.location.hash).toBe('#h');
    await click(btn(container, /Prev/));
    expect(window.location.search).toBe('?geo=NE&geoType=state&races=black,white&q=a%20b');
    spy.mockRestore();
  }, 150_000);

  test('switching to the Forest Plot and back does not bring an old page back', async () => {
    const c = await open('&page=3');
    expect(pageText(c)).toEqual([3, 3]);
    await click(btn(c, /^Forest Plot$/));
    expect(c.querySelector('table tbody tr')).toBeNull();
    expect(urlPage()).toBeNull();
    await click(btn(c, /^Table View$/));
    expect(pageText(c)).toEqual([1, 3]);
  }, 150_000);
});
