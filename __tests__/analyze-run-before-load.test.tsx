/**
 * Round 8, R6-1: Run Analysis clicked shortly after a page load used to read the empty tables the page renders while its data
 * downloads, and printed "No race-disaggregated indicator data found" (GW-2) or "poverty rate that is not available for AIAN" (DM-5).
 * Root cause: AnalyzeDataLoader renders the tools with EMPTY data until the files arrive, and Run was enabled. These tests hold the
 * data files back, click Run, and check that no card reports "no data" for data that simply has not arrived, then that the same
 * click returns the real values once the data has resolved. They mount the real loader and the real tool suite; the loader keeps a
 * module-level cache, so every test loads a fresh copy of the modules (and of React) to start from "nothing downloaded yet".
 */
import fs from 'fs';
import path from 'path';
import type { ComponentType, ReactNode } from 'react';

jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));
jest.mock('@/components/race-basis-note', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api', () => ({ fetchAvailableYears: async () => [2024, 2023] }));

(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.setTimeout(60000);

const DATA = path.join(process.cwd(), 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));

type Act = (cb: () => unknown) => Promise<void>;
let act: Act;
let Loader: ComponentType<{ defaultDomain?: string }>;
let root: { render: (n: ReactNode) => void; unmount: () => void };
let h: typeof import('react').createElement;
let container: HTMLDivElement;
let release: () => void = () => {};

function freshApp() {
  jest.isolateModules(() => {
    const R = require('react');
    (global as unknown as { React: unknown }).React = R;
    const dom = require('react-dom/client');
    act = R.act as Act;
    h = R.createElement;
    Loader = require('@/components/analyze-data-loader').default;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = dom.createRoot(container);
  });
}

function installGatedFetch(options: { fail?: boolean } = {}) {
  const gate = new Promise<void>((r) => { release = r; });
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    const file = /\/data\/([^?]+\.json)/.exec(url)?.[1];
    const shard = /geo_shards\/(state|county|place)\/([^/]+)\.json/.exec(url);
    await gate; // every data file waits here until the test releases it
    if (options.fail && !shard) return { ok: false, status: 503, json: async () => ({}) };
    if (shard) return { ok: true, status: 200, json: async () => readJson(`geo_shards/${shard[1]}/${shard[2]}.json`) };
    return { ok: true, status: 200, json: async () => readJson(file!) };
  });
}

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

const card = (badge: string) =>
  Array.from(container.querySelectorAll<HTMLElement>('.az-card')).find((c) => c.querySelector('.az-num')?.textContent?.startsWith(badge))!;
const runBtn = (badge: string) => card(badge).querySelector<HTMLButtonElement>('button.az-run')!;
const click = async (el: HTMLElement) => { await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await wait(0); };
const outText = (badge: string) => card(badge).querySelector('.az-output')!.textContent ?? '';
const status = () => container.querySelector('[role="status"]')?.textContent ?? '';
const NO_DATA = /No race-disaggregated|not available for|not published for|No data|Data not available|no data/i;

async function mountLoader(domain = 'all') {
  await act(async () => { root.render(h(Loader, { defaultDomain: domain })); });
  await wait(0);
}
async function resolveData() {
  release();
  for (let i = 0; i < 200 && status() !== ''; i++) await wait(50);
}

describe('R6-1: no "no data" text for data that has not arrived', () => {
  it('a failed download keeps Run disabled and says the data could not be loaded, not "no data"', async () => {
    freshApp();
    installGatedFetch({ fail: true });
    await mountLoader();
    release();
    for (let i = 0; i < 100 && !/Could not load/.test(status()); i++) await wait(25);
    expect(status()).toMatch(/Could not load the equity data/);
    expect(runBtn('GW-2').disabled).toBe(true);
    expect(runBtn('GW-2').textContent).toMatch(/Data not loaded/);
    await click(runBtn('GW-2'));
    expect(outText('GW-2')).not.toMatch(NO_DATA);
  });

  it('Run is disabled and says the data are loading while the files download (all 83 buttons)', async () => {
    freshApp();
    installGatedFetch();
    await mountLoader();
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button.az-run'));
    expect(buttons.length).toBeGreaterThan(60);
    expect(buttons.every((b) => b.disabled && /Loading data/.test(b.textContent ?? ''))).toBe(true);
    expect(status()).toMatch(/Loading Nebraska equity data/);
  });

  it('clicking Run before the data arrives prints nothing about missing data (GW-2, DM-5)', async () => {
    freshApp();
    installGatedFetch();
    await mountLoader();
    for (const b of ['GW-2', 'DM-5']) {
      await click(runBtn(b));
      expect(outText(b)).not.toMatch(NO_DATA);
      expect(outText(b)).toMatch(/Configure inputs above|Loading/);
    }
  });

  it('once the data resolve, Run is enabled and returns the real values (GW-2; DM-5 for AIAN: 21.9%)', async () => {
    freshApp();
    installGatedFetch();
    await mountLoader();
    await click(runBtn('GW-2'));
    await resolveData();
    expect(runBtn('GW-2').disabled).toBe(false);
    expect(runBtn('GW-2').textContent).toBe('Run Analysis');
    await click(runBtn('GW-2'));
    expect(outText('GW-2')).not.toMatch(/No race-disaggregated/);
    expect(outText('GW-2')).toMatch(/Poverty Rate/);
    const focusSel = container.querySelector<HTMLSelectElement>('#az-banner-focus-race')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(focusSel, 'aian');
      focusSel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click(runBtn('DM-5'));
    expect(outText('DM-5')).toMatch(/poverty rate of 21\.9%/);
    expect(outText('DM-5')).not.toMatch(/not available for AIAN in this geography/);
  });
});
