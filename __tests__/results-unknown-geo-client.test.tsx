/**
 * The place-not-found state of ResultsClient for a geo value that is not a real place (live retest10/retest11: ?geo=zzz and ?geo=99999 said
 * "No data found for zzz." under a heading that named the raw value). Every unresolvable value now gets the same honest state as an empty
 * value: "We could not find that place", the accepted forms, a link back to search, and no data download for a place that does not exist.
 * The echoed value is shortened so a very long string cannot stretch the box.
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));

import ResultsClient from '@/components/results-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let fetched: string[] = [];
beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    fetched.push(String(url));
    return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
  };
});

async function mount(geo: string, geoType = '') {
  fetched = [];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ResultsClient geo={geo} geoType={geoType} geos={undefined} races={[]} domains={[]} fundingProgram="" />);
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  // the pooled-area picker (a closed list of links, offered on every Results state) is not part of the not-found box this file measures
  const clone = container.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[data-testid="pooled-area-picker"]').forEach((n) => n.remove());
  const text = (clone.textContent ?? '').replace(/\s+/g, ' ');
  const link = container.querySelector('a[href="/search"]') as HTMLAnchorElement | null;
  const out = { text, link, linkText: link?.textContent ?? null, linkClass: link?.className ?? null, html: container.innerHTML, fetchedCount: fetched.length };
  act(() => root.unmount());
  container.remove();
  return out;
}

describe('ResultsClient: a geo that is not a real place', () => {
  test.each([
    ['zzz'],
    ['99999'],
    ['<script>alert(1)</script>'],
    ['city_zz_not_a_place'],
    ['31999'],
    ['31055999999'],
  ])('%j: says "We could not find that place", links back to search, and loads no data', async (geo) => {
    const m = await mount(geo);
    expect(m.text).toContain('We could not find that place.');
    expect(m.text).not.toMatch(/No data found/);
    expect(m.text).toMatch(/5-digit ZIP code/);
    expect(m.linkText).toBe('Return to search');
    expect(m.linkClass).toBe('rc-notfound-link');
    expect(m.html).not.toContain('<script>');
    expect(m.fetchedCount).toBe(0);
  });

  test('an unknown typed city (geoType=city) is not found either', async () => {
    const m = await mount('City:Zzzville', 'city');
    expect(m.text).toContain('We could not find that place.');
    expect(m.fetchedCount).toBe(0);
  });

  test('an empty value is the same state', async () => {
    const m = await mount('');
    expect(m.text).toContain('We could not find that place.');
    expect(m.linkText).toBe('Return to search');
    expect(m.linkClass).toBe('rc-notfound-link');
  });

  test('a very long value is shortened in the message and cannot stretch the box', async () => {
    const long = 'abcdefghij'.repeat(500);
    const m = await mount(long);
    expect(m.text).toContain('We could not find that place.');
    expect(m.text).not.toContain(long.slice(0, 80));
    expect(m.text.length).toBeLessThan(1200);
  });

  test('a short value is still quoted back so the reader can see what was typed', async () => {
    const m = await mount('zzz');
    expect(m.text).toContain('"zzz" is not a place we can look up');
  });
});

describe('ResultsClient: real places still load', () => {
  test.each([
    ['31055', ''], ['68801', ''], ['city_omaha', 'city'], ['3137000', 'place'], ['City:Omaha', 'city'], ['NE', 'state'],
  ])('%s (geoType %s) asks for data and does not show the not-found state at first paint', async (geo, type) => {
    const m = await mount(geo, type);
    expect(m.text).not.toContain('We could not find that place.');
    expect(m.fetchedCount).toBeGreaterThan(0);
  });
});
