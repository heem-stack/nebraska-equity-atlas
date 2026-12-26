/**
 * Round 12 (F1): the place type-ahead survives a stale cached /data/geo_crosswalk.json.
 *
 * A browser that stored the pre-Release-7 crosswalk (1,232 entries, no places) under "max-age=31536000, immutable" answers a default
 * fetch() from that copy for up to a year. The client asks for revalidation itself (cache "no-cache"); when the list still holds no place
 * it asks once more with cache "reload"; when that fails too it says the list could not be loaded instead of "No place matches".
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { loadPlaceOptions, resetPlaceOptionsCache } from '@/lib/analyze-places';
import PlaceSearch from '@/components/analyze-place-search';
const PLACE_COUNT = (JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/data/geo_crosswalk.json'), 'utf8')) as Array<{ geography_type: string }>).filter((x) => x.geography_type === 'place').length; // the twin merge took it from 622 to 593

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NEW_SHAPE = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/data/geo_crosswalk.json'), 'utf8')) as Array<{ geography_type: string }>;
/** the pre-Release-7 file: 1,232 entries, every one a ZCTA (no counties, tracts or places) */
const OLD_SHAPE = Array.from({ length: 1232 }, (_, i) => ({ geography_id: String(68000 + i), geography_type: 'zcta', name: `ZCTA ${68000 + i}`, parent_county: '', parent_cbsa: '' }));

type Mode = 'revalidate' | 'reload-only' | 'never';
/**
 * A fetch that behaves like the browser: a default request is answered from the stale cache entry; "no-cache" revalidates ('revalidate'),
 * "reload" always reaches the network, and with mode 'reload-only' a proxy answers "no-cache" from its stale copy too.
 */
function installFetch(mode: Mode) {
  const calls: Array<{ url: string; cache?: string }> = [];
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, cache: init?.cache });
    const fresh = mode === 'revalidate' ? init?.cache === 'no-cache' || init?.cache === 'reload' || init?.cache === 'no-store'
      : mode === 'reload-only' ? init?.cache === 'reload'
      : false;
    return { ok: true, status: 200, json: async () => (fresh ? NEW_SHAPE : OLD_SHAPE) };
  });
  return calls;
}

beforeEach(() => resetPlaceOptionsCache());

describe('loadPlaceOptions with a stale cached crosswalk', () => {
  it('a default fetch would be answered by the stale file (the failure the live re-test saw)', async () => {
    const calls = installFetch('revalidate');
    const r = await fetch('/data/geo_crosswalk.json');
    const rows = (await r.json()) as Array<{ geography_type: string }>;
    expect(rows).toHaveLength(1232);
    expect(rows.filter((x) => x.geography_type === 'place')).toHaveLength(0);
    expect(calls[0].cache).toBeUndefined();
  });

  it('asks for revalidation, so the places load even though a default request is stale', async () => {
    const calls = installFetch('revalidate');
    const places = await loadPlaceOptions();
    expect(places).toHaveLength(PLACE_COUNT);
    expect(places.some((p) => p.name === 'Archer, NE')).toBe(true);
    expect(places.some((p) => p.name === 'Archer CDP, NE')).toBe(false); // the empty twin was merged into Archer
    expect(calls).toHaveLength(1);
    expect(calls[0].cache).toBe('no-cache');
  });

  it('self-heals: when the revalidated list still has no place it refetches once with cache "reload"', async () => {
    const calls = installFetch('reload-only');
    const places = await loadPlaceOptions();
    expect(places).toHaveLength(PLACE_COUNT);
    expect(calls.map((c) => c.cache)).toEqual(['no-cache', 'reload']);
  });

  it('rejects (and does not cache the empty list) when even a reload has no place', async () => {
    const calls = installFetch('never');
    await expect(loadPlaceOptions()).rejects.toThrow(/no places/i);
    expect(calls.map((c) => c.cache)).toEqual(['no-cache', 'reload']);
    // a later use tries again, and succeeds once the file is right
    installFetch('revalidate');
    await expect(loadPlaceOptions()).resolves.toHaveLength(PLACE_COUNT);
  });
});

describe('PlaceSearch with a stale cached crosswalk', () => {
  let container: HTMLDivElement;
  let root: Root;
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  function setInput(el: HTMLInputElement, value: string) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  async function mount(selectedName = '') {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(<PlaceSearch onPick={() => undefined} selectedName={selectedName} />); });
  }
  async function type(q: string) {
    const input = container.querySelector<HTMLInputElement>('input')!;
    await act(async () => { input.focus(); });
    await flush();
    await act(async () => { setInput(input, q); });
    await flush(); await flush();
  }
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('lists the places when the stale entry is bypassed', async () => {
    installFetch('revalidate');
    await mount();
    await type('archer');
    const options = Array.from(container.querySelectorAll('[role="option"]')).map((o) => o.textContent);
    expect(options).toEqual(expect.arrayContaining(['Archer, NE']));
    expect(container.querySelector('.az-place-status')!.textContent).not.toMatch(/No place matches/);
  });

  it('says the list could not be loaded (never "No place matches") when the list has no place at all', async () => {
    installFetch('never');
    await mount();
    await type('omaha');
    const status = container.querySelector('.az-place-status')!.textContent ?? '';
    expect(status).toMatch(/could not load the list of places/i);
    expect(status).not.toMatch(/No place matches/);
  });
});
