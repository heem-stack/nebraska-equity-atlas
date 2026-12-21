/**
 * Downloads catalog table: the DOM holds one page of rows (bounded), while search and domain filters still work on the full
 * catalog, so every registry id stays findable. No raw ids as titles.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import DownloadsClient, { CATALOG_PAGE_SIZE } from '@/components/downloads-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PUBLIC = path.join(__dirname, '..', 'public');
const meta = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'downloads_meta.json'), 'utf8').replace(/^\uFEFF/, ''));

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url);
    if (u.includes('downloads_meta')) return { ok: true, status: 200, json: async () => meta };
    return { ok: true, status: 200, json: async () => [] };
  };
});

let root: Root | null = null;
let container: HTMLElement;
const bodyRows = () => container.querySelectorAll('table[aria-describedby="dl-table-status"] tbody tr').length;
const status = () => container.querySelector('#dl-table-status')?.textContent ?? '';
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(<DownloadsClient />); });
  for (let i = 0; i < 20 && bodyRows() === 0; i++) await flush();
}
afterEach(() => { act(() => root?.unmount()); root = null; container?.remove(); });

const click = (el: Element | null) => act(() => { (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const button = (label: RegExp) => [...container.querySelectorAll('button')].find((b) => label.test(b.getAttribute('aria-label') ?? b.textContent ?? '')) ?? null;

describe('Downloads indicator table paging', () => {
  test('default view renders at most one page of rows and says how many exist', async () => {
    await mount();
    expect(bodyRows()).toBeGreaterThan(0);
    expect(bodyRows()).toBeLessThanOrEqual(CATALOG_PAGE_SIZE);
    expect(status()).toMatch(/Showing 1–\d+ of [\d,]+ listed indicators \([\d,]+ series; page 1 of \d+\)/);
  });

  test('next page shows other rows; previous returns', async () => {
    await mount();
    const first = container.querySelector('table[aria-describedby="dl-table-status"] tbody tr td')?.textContent;
    await click(button(/next page/i));
    expect(status()).toMatch(/page 2 of/);
    expect(container.querySelector('table[aria-describedby="dl-table-status"] tbody tr td')?.textContent).not.toBe(first);
    await click(button(/previous page/i));
    expect(status()).toMatch(/page 1 of/);
  });

  test('search runs on the full catalog: the last id alphabetically is found by its id', async () => {
    const ids: string[] = meta.indicators.map((i: { id: string }) => i.id).sort();
    const target = ids[ids.length - 1];
    await mount();
    const input = container.querySelector('#dl-search') as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(input, target);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.textContent).toContain(target);
    expect(bodyRows()).toBeLessThanOrEqual(CATALOG_PAGE_SIZE);
  });

  test('titles are never raw ids', async () => {
    await mount();
    const titles = [...container.querySelectorAll('table[aria-describedby="dl-table-status"] tbody tr td:first-child > div:first-child')].map((d) => d.textContent ?? '');
    expect(titles.length).toBeGreaterThan(0);
    for (const t of titles) expect(t).not.toMatch(/^[a-z0-9]+(_[a-z0-9]+)+$/);
  });
});
