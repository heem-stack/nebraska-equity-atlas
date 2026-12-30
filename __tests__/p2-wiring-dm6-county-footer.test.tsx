/**
 * R-2 a14: DM-6 (Racial Equity Index scorecard) at a county that has its own REI row. The card used to say "This tool has no <county> data" over
 * the county's own score. It now says "local estimates" and carries a source line for the REI (the REI is not an ACS series).
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: () => (props: { rows: unknown }) => require('react').createElement('div', { 'data-chart': JSON.stringify({ rows: props.rows }) }),
}));
jest.mock('@/components/race-basis-note', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api', () => ({ fetchAvailableYears: async () => [2024, 2023] }));

import AnalyzeClient from '@/components/analyze-client';
import { resetGeoShardCache } from '@/lib/analyze-geo-shard';
import { resetPlaceOptionsCache } from '@/lib/analyze-places';
import { geoShardBody } from './helpers/geo-shard-serve';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATA = path.join(process.cwd(), 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const data = readJson('canonical_extended_allrace.json');
const toolData = readJson('analyze_tools_data.json');
const countyData = [readJson('geo_indicators_acs_allrace_county.json'), readJson('geo_indicators_education_allrace_county.json'), readJson('geo_indicators_health_allrace_county.json')].flat();
const rei = readJson('rei_scores.json') as Array<{ geo_id: string; status?: string; rei?: number | null }>;

jest.setTimeout(120000);
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
let container: HTMLDivElement;
let root: Root;

async function mount() {
  resetGeoShardCache(); resetPlaceOptionsCache();
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    const u = decodeURIComponent(url);
    const gs = geoShardBody(u);
    if (gs !== undefined) return { ok: true, status: 200, json: async () => gs };
    if (/rei_scores/.test(u)) return { ok: true, status: 200, json: async () => rei };
    return { ok: true, status: 200, json: async () => ({}) };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<AnalyzeClient data={data} countyData={countyData} toolData={toolData} zctaGaps={{}} defaultDomain="demographics" />); });
  await flush(); await flush();
}
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); (root as unknown) = undefined; });

async function runDm6(geo: string) {
  const sel = container.querySelector<HTMLSelectElement>('#az-banner-geo')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, geo); sel.dispatchEvent(new Event('change', { bubbles: true })); });
  await flush(); await flush();
  const c = Array.from(container.querySelectorAll<HTMLElement>('.az-card')).find((x) => x.querySelector('.az-num')?.textContent?.startsWith('DM-6'))!;
  await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
  return c.querySelector('.az-output')!;
}
const note = (el: Element) => (el.querySelector('[data-geography-note]')?.textContent ?? '').replace(/\s+/g, ' ');
const countsOf = (el: Element) => el.querySelector('[data-scope-counts]')?.textContent ?? '';
const rated = (geo: string) => { const r = rei.find((x) => x.geo_id === geo); return !!r && r.status !== 'not_rated' && typeof r.rei === 'number'; };

describe('DM-6 at a county with its own REI row', () => {
  it('the fixture counties really have a rated REI row (Douglas, Lancaster)', () => {
    expect(rated('31055')).toBe(true);
    expect(rated('31109')).toBe(true);
  });

  for (const [geo, name] of [['31055', 'Douglas County'], ['31109', 'Lancaster County']] as const) {
    it(`${name}: local estimates, a REI source line, a count line, never "This tool has no ${name} data"`, async () => {
      await mount();
      const out = await runDm6(geo);
      const n = note(out);
      expect(n).not.toMatch(/This tool has no/);
      expect(n).toMatch(new RegExp(`Geography: ${name}, NE \\(local estimates\\)`));
      expect(n).toMatch(new RegExp(`Source of the ${name}, NE figures: Nebraska Equity Atlas Racial Equity Index`));
      expect(countsOf(out)).toMatch(new RegExp(`^1 for ${name}, NE · 0 not published · 0 statewide-only$`));
      expect(out.textContent).toMatch(/Overall Racial Equity Index Score/);
    });
  }

  it('a city with its own rated row (Omaha) and a county with a not-rated row that lists gaps (Colfax) also say local estimates, with the REI source line', async () => {
    expect(rated('city_omaha')).toBe(true);
    const colfax = rei.find((x) => x.geo_id === '31037') as unknown as { status: string; gaps?: unknown[] };
    expect(colfax.status).toBe('not_rated');
    expect((colfax.gaps ?? []).length).toBeGreaterThan(0);
    for (const geo of ['City:Omaha', '31037']) {
      await mount();
      const out = await runDm6(geo);
      const n = note(out);
      expect(n).not.toMatch(/This tool has no/);
      const m = /Geography: (.+?) \(local estimates\)/.exec(n);
      expect(m).not.toBeNull();
      expect(n).toContain(`Source of the ${m![1]} figures: Nebraska Equity Atlas Racial Equity Index`);
      expect(countsOf(out)).toMatch(/^1 for .+ · 0 not published · 0 statewide-only$/);
      act(() => root.unmount()); container.remove();
    }
    (root as unknown) = undefined;
  });

  it('a county with no rated REI row of its own still says the figures are Nebraska\'s', async () => {
    await mount();
    const geoWithout = '31005'; // Arthur
    expect(rated(geoWithout)).toBe(false);
    const out = await runDm6(geoWithout);
    expect(note(out)).not.toMatch(/\(local estimates\)/);
  });

  it('Nebraska statewide is unchanged', async () => {
    await mount();
    const out = await runDm6('NE');
    expect(note(out)).toBe('Geography: Nebraska statewide.');
  });
});
