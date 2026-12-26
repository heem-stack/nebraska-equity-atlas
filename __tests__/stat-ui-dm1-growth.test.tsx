/**
 * stat-ui (statistical accuracy sweep): the DM-1 "Population Growth (2010-2020)" row printed hand-typed figures
 * ("Approx. +12%" Black, "+28%" Hispanic). Census PL 94-171 (api.census.gov, verified 2026-12-23) gives Black (non-Hispanic race alone)
 * 80,959 -> 94,405 = +16.6% and Hispanic 167,405 -> 234,715 = +40.2%. The figures now come from lib/analyze-decennial.ts, which
 * is checked here against the state shard (dec_pl94171_population) so they cannot drift again.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));
jest.mock('@/components/race-basis-note', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api', () => ({ fetchAvailableYears: async () => [2024, 2023] }));

import AnalyzeClient from '@/components/analyze-client';
import { DECENNIAL_POP, decennialGrowthPct } from '@/lib/analyze-decennial';
import type { GeoShard } from '@/lib/geo-shard';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.setTimeout(240000);

const DATA = path.join(process.cwd(), 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));

describe('DECENNIAL_POP equals the state shard (itself equal to the Census API)', () => {
  const sh: GeoShard = readJson('geo_shards/state/31.json');
  const idx = sh.ind.findIndex((x) => x[0] === 'dec_pl94171_population');
  const pct = sh.ind.findIndex((x) => x[0] === 'dec_pl94171_population_change_2010_2020_pct');
  it('counts and published change match for every group', () => {
    for (const [race, v] of Object.entries(DECENNIAL_POP)) {
      const get = (i: number, y: number) => sh.rows.find((r) => r[0] === i && sh.race[r[1]][0] === race && Number(r[2]) === y)?.[3];
      expect(`${race} 2010 ${get(idx, 2010)}`).toBe(`${race} 2010 ${v.y2010}`);
      expect(`${race} 2020 ${get(idx, 2020)}`).toBe(`${race} 2020 ${v.y2020}`);
      if (race !== 'other') expect(decennialGrowthPct(race)!).toBeCloseTo(get(pct, 2020) as number, 1);
    }
  });
});

describe('DM-1 prints the verified growth, not typed text', () => {
  let container: HTMLDivElement; let root: Root;
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const textOf = (el: Element) => el.innerHTML.replace(/<\/(span|div|tr|td|th|summary|li|p)>/g, ' </$1>').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  async function dm1(race: string): Promise<string> {
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<AnalyzeClient data={readJson('canonical_extended_allrace.json')} countyData={[]} toolData={readJson('analyze_tools_data.json')} zctaGaps={{}} defaultDomain="all" />); });
    await flush(); await flush();
    const sel = container.querySelector<HTMLSelectElement>('#az-banner-focus-race')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, race); sel.dispatchEvent(new Event('change', { bubbles: true })); });
    const c = Array.from(container.querySelectorAll<HTMLElement>('.az-card')).find((x) => (x.querySelector('.az-num')?.textContent ?? '').split(' ')[0] === 'DM-1')!;
    await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush();
    return textOf(c.querySelector('.az-output')!);
  }
  afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); });

  it.each([['black', '+16.6%', '+12%'], ['hispanic', '+40.2%', '+28%']])('%s shows %s (not the stale typed %s)', async (race, want, stale) => {
    const t = await dm1(race);
    expect(t).toContain(want);
    expect(t).not.toContain(`Approx. ${stale}`);
    expect(t).toMatch(/PL 94-171/);
  });
});
