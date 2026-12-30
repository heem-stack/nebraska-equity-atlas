/**
 * R-2 a9: the Analyze banner has a ZIP code box and a census tract box beside the place search. Mounts the real AnalyzeClient on the real data.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: () => (props: { rows: unknown; label: string; unit: string; hp2030Target: number | null }) =>
    require('react').createElement('div', { 'data-chart': JSON.stringify({ label: props.label, unit: props.unit, rows: props.rows, hp2030Target: props.hp2030Target }) }),
}));
jest.mock('@/components/race-basis-note', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api', () => ({ fetchAvailableYears: async () => [2024, 2023] }));

import AnalyzeClient from '@/components/analyze-client';
import { resetGeoShardCache } from '@/lib/analyze-geo-shard';
import { resetPlaceOptionsCache } from '@/lib/analyze-places';
import { resetAreaListsCache } from '@/lib/analyze-areas';
import { geoShardBody } from './helpers/geo-shard-serve';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATA = path.join(process.cwd(), 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const data = readJson('canonical_extended_allrace.json');
const toolData = readJson('analyze_tools_data.json');
const countyData = [readJson('geo_indicators_acs_allrace_county.json'), readJson('geo_indicators_education_allrace_county.json'), readJson('geo_indicators_health_allrace_county.json')].flat();
const crosswalk = readJson('geo_crosswalk.json');

jest.setTimeout(120000);
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const fetched: string[] = [];
let container: HTMLDivElement;
let root: Root;

async function mount() {
  resetGeoShardCache(); resetPlaceOptionsCache(); resetAreaListsCache();
  fetched.length = 0;
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    const u = decodeURIComponent(url);
    fetched.push(u);
    const gs = geoShardBody(u);
    if (gs !== undefined) return { ok: true, status: 200, json: async () => gs };
    if (/geo_crosswalk\.json/.test(u)) return { ok: true, status: 200, json: async () => crosswalk };
    if (/rei_scores/.test(u)) return { ok: true, status: 200, json: async () => readJson('rei_scores.json') };
    return { ok: true, status: 200, json: async () => ({}) };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<AnalyzeClient data={data} countyData={countyData} toolData={toolData} zctaGaps={{}} defaultDomain="all" />); });
  await flush(); await flush();
}
afterEach(() => { act(() => root.unmount()); container.remove(); });

function setInput(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
function setSelect(el: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
const box = (kind: 'zip' | 'tract') => container.querySelector<HTMLElement>(`.az-area-search[data-kind="${kind}"]`)!;
const boxInput = (kind: 'zip' | 'tract') => box(kind).querySelector<HTMLInputElement>('input')!;
const boxOptions = (kind: 'zip' | 'tract') => Array.from(box(kind).querySelectorAll<HTMLElement>('[role="option"]'));
async function type(kind: 'zip' | 'tract', q: string) {
  await act(async () => { boxInput(kind).focus(); });
  await flush();
  await act(async () => { setInput(boxInput(kind), q); });
  await flush();
}
async function pick(kind: 'zip' | 'tract', q: string, name: string) {
  await type(kind, q);
  const opt = boxOptions(kind).find((o) => o.textContent === name);
  expect(opt).toBeTruthy();
  await act(async () => { opt!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
  await flush(); await flush();
}
const geoSelect = () => container.querySelector<HTMLSelectElement>('#az-banner-geo')!;
const card = (badge: string) => Array.from(container.querySelectorAll<HTMLElement>('.az-card')).find((c) => c.querySelector('.az-num')?.textContent?.startsWith(badge))!;

describe('the banner offers ZIP code and census tract pickers', () => {
  it('both boxes are labelled, empty at load, and fetch nothing until first used', async () => {
    await mount();
    expect(box('zip').querySelector('label')!.textContent).toBe('Find a ZIP code:');
    expect(box('tract').querySelector('label')!.textContent).toBe('Find a census tract:');
    expect(fetched.some((u) => /geo_crosswalk/.test(u))).toBe(false);
    expect(boxOptions('zip')).toHaveLength(0);
  });

  it('typing 6810 lists ZIP codes that start with it; picking one loads only that ZIP shard and selects it in the banner', async () => {
    await mount();
    await type('zip', '6810');
    const names = boxOptions('zip').map((o) => o.textContent!);
    expect(names.length).toBeGreaterThan(0);
    expect(names.length).toBeLessThanOrEqual(8);
    expect(names.every((n) => /^ZIP 6810\d$/.test(n))).toBe(true);
    await pick('zip', '68104', 'ZIP 68104');
    expect(geoSelect().value).toBe('ZIP:68104');
    expect(fetched.filter((u) => /geo_shards\/zcta\//.test(u))).toContain('/data/geo_shards/zcta/68104.json');
    expect(fetched.filter((u) => /geo_shards\/(county|place|tract)\//.test(u))).toEqual([]);
    expect(container.querySelector('.az-geo-banner')!.textContent).toContain('ZIP code-level');
    expect(boxInput('zip').value).toBe('ZIP 68104');
  });

  it('a card run for a ZIP counts figures for that ZIP, and names it', async () => {
    await mount();
    await pick('zip', '68104', 'ZIP 68104');
    const c = card('DM-5');
    await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush();
    const out = c.querySelector('.az-output')!;
    const m = /(\d+) for (ZIP 68104) · (\d+) not published · (\d+) statewide-only/.exec(out.querySelector('[data-scope-counts]')?.textContent ?? '');
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThan(0);
    expect(out.textContent).toContain('ZIP 68104');
  });

  it('a census tract: search by county name, pick, load only that tract shard', async () => {
    await mount();
    await type('tract', 'hall');
    const names = boxOptions('tract').map((o) => o.textContent!);
    expect(names.length).toBeGreaterThan(0);
    expect(names.every((n) => /Hall County/.test(n))).toBe(true);
    await pick('tract', '31079001400', 'Census Tract 001400, Hall County, NE');
    expect(geoSelect().value).toBe('Tract:31079001400');
    expect(fetched.filter((u) => /geo_shards\/tract\//.test(u))).toContain('/data/geo_shards/tract/31079001400.json');
    expect(container.querySelector('.az-geo-banner')!.textContent).toContain('Tract-level');
  });

  it('choosing a county in the select afterwards clears the ZIP box and shows the county', async () => {
    await mount();
    await pick('zip', '68104', 'ZIP 68104');
    await act(async () => { setSelect(geoSelect(), '31055'); });
    await flush();
    expect(boxInput('zip').value).toBe('');
    expect(geoSelect().value).toBe('31055');
  });
});

describe('phone rules', () => {
  it('the phone block of globals.css gives the new boxes and their options the same 44 px as the place search', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'app/globals.css'), 'utf8');
    expect(css).toMatch(/\.az-area-option\s*\{[^}]*min-height:\s*44px/);
    expect(css).toMatch(/\.az-area-search\s*\{[^}]*width:\s*100%/);
  });
});
