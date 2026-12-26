/**
 * stat-ui (statistical accuracy sweep): hand-typed figures the /analyze cards printed beside loaded data, each contradicted by the data or by the Census API:
 *  - CV-3 "~82% Black HH broadband - below statewide average": ACS 2020-2024 Black 91.3% vs all races 90.6% (above, not below)
 *  - CP-5 "NE State Avg ~$67,000" (ACS statewide median household income is $76,475), PH-1 "~700/100K" (CDC age-adjusted all-cause 573.1),
 *    GW homeless fallback "Black 1.9x" (HUD PIT ratio 5.14x), CV-2/CV-4 roster and organisation counts with no source in the atlas
 *  - HP2030 benchmark lines printed "by null" and called parity / U.S. comparison values "HP2030 Target" (hp2030_benchmarks.json now carries benchmark_type)
 *  - REI-1 showed a not-rated county's card as if it had a score (rei_scores.json v2 status "not_rated")
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));
jest.mock('@/components/race-basis-note', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api', () => ({ fetchAvailableYears: async () => [2024, 2023] }));
import AnalyzeClient from '@/components/analyze-client';
import { resetGeoShardCache } from '@/lib/analyze-geo-shard';
import { reiTier } from '@/lib/rei-tier';
import { geoShardBody } from './helpers/geo-shard-serve';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.setTimeout(300000);

const DATA = path.join(process.cwd(), 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const src = fs.readFileSync(path.join(process.cwd(), 'components/analyze-client.tsx'), 'utf8');

let container: HTMLDivElement; let root: Root;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const textOf = (el: Element) => el.innerHTML.replace(/<\/(span|div|tr|td|th|summary|li|p)>/g, ' </$1>').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const select = async (id: string, v: string) => { const el = container.querySelector<HTMLSelectElement>(`#${id}`)!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); }); };
async function mount(domain = 'all') {
  resetGeoShardCache();
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    const u = decodeURIComponent(url);
    const gs = geoShardBody(u);
    if (gs !== undefined) return { ok: true, status: 200, json: async () => gs };
    const m = /geo_shards\/(state|county|place)\/([^/]+)\.json/.exec(u);
    if (m) return { ok: true, status: 200, json: async () => readJson(`geo_shards/${m[1]}/${m[2]}.json`) };
    if (/rei_scores/.test(u)) return { ok: true, status: 200, json: async () => readJson('rei_scores.json') };
    return { ok: true, status: 200, json: async () => ({}) };
  });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(<AnalyzeClient data={readJson('canonical_extended_allrace.json')} countyData={[]} toolData={readJson('analyze_tools_data.json')} zctaGaps={{}} defaultDomain={domain} />); });
  await flush(); await flush();
}
async function run(badge: string): Promise<string> {
  const c = Array.from(container.querySelectorAll<HTMLElement>('.az-card')).find((x) => (x.querySelector('.az-num')?.textContent ?? '').split(' ')[0] === badge)!;
  expect(c).toBeTruthy();
  await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush(); await flush();
  return textOf(c.querySelector('.az-output')!);
}
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); });

describe('typed figures are gone from the card source', () => {
  it.each(['~700/100K', 'Black 1.9x, Hispanic 1.5x', 'approx 2x', '~82%', '54/100', '4 of 49', '2 of 7 (28.6%)', '0 of 93 Nebraska counties', '~45 ', 'Approx. +12%', 'Approx. +28%', '?? 7.5', '?? 7.7', '?? 90.0', '?? 65.0'])('analyze-client.tsx has no "%s"', (s) => {
    expect(src).not.toContain(s);
  });
});

describe('CV-3 broadband is the loaded ACS value', () => {
  it('Black focus prints 91.3% against the all-races 90.6% and never calls it below the statewide average', async () => {
    await mount('civic');
    const t = await run('CV-3');
    expect(t).toMatch(/91\.3% Black/);
    expect(t).not.toMatch(/~82%|below statewide average/);
    expect(t).not.toMatch(/54\/100|~45|~18%/);
  });
});

describe('benchmark lines are honest about what the benchmark is', () => {
  it('no card prints "by null" and a parity value is not called an HP2030 target (EC-1, FC-5, GS-2)', async () => {
    await mount('all');
    for (const b of ['EC-1', 'FC-5', 'GS-2', 'FC-4']) {
      const t = await run(b);
      expect(`${b}: ${t}`).not.toMatch(/by null|undefined|NaN/);
    }
    const ec1 = await run('EC-1');
    const mhi = readJson('hp2030_benchmarks.json')['economics.median_household_income_2023'].target as number;
    expect(ec1).toContain(`White non-Hispanic Nebraska value (parity benchmark): $${mhi.toLocaleString('en-US')}`);
    expect(ec1).not.toMatch(/HP2030 Target \(PARITY-MHI\)/);
  });
  it('FC-5 reports homeownership against a U.S. comparison value, not an HP2030 target', async () => {
    await mount('all');
    const t = await run('FC-5');
    const own = readJson('hp2030_benchmarks.json')['economics.homeownership_2023'];
    expect(own.benchmark_type).toBe('national_comparison');
    expect(t).toContain(`% vs ${own.target}% U.S. comparison value`);
    expect(t).not.toContain(`vs ${own.target}% target`);
  });
});

describe('REI-1 respects not-rated places', () => {
  it('a county without a rating says "Not rated" with the reason and prints no score', async () => {
    await mount('all');
    await select('az-banner-geo', '31001');
    const t = await run('DM-6');
    expect(t).toMatch(/Not rated/);
    expect(t).not.toMatch(/\d+\.\d \/ 100/);
    expect(t).not.toMatch(/HIGH equity|MODERATE equity|LOW equity/);
  });
  it('Nebraska is rated, with a tier from lib/rei-tier', async () => {
    await mount('all');
    const t = await run('DM-6');
    const ne = (readJson('rei_scores.json') as Array<{ geo_id: string; rei: number | null; domain_scores: Record<string, number> }>).find((r) => r.geo_id === '31')!;
    expect(ne.rei).not.toBeNull();
    expect(t).toContain(`${ne.rei!.toFixed(1)} / 100 — ${reiTier(ne.rei!, ne.domain_scores)}`);
  });
});

describe('no card prints a placeholder as a value (sweep of every card, three focus groups)', () => {
  it.each(['hispanic', 'aian', 'black'])('%s: no "N/A%%", "%%%%", "by null", undefined, NaN or Infinity; the homeowner cost-burden row never quotes the renter share', async (race) => {
    await mount('all');
    await select('az-banner-focus-race', race);
    const badges = Array.from(container.querySelectorAll('.az-card .az-num')).map((n) => (n.textContent ?? '').split(' ')[0]);
    expect(badges.length).toBeGreaterThan(60);
    const problems: string[] = [];
    for (const b of badges) {
      const t = await run(b);
      for (const re of [/N\/A%/, /%%/, /by null/, /\bundefined\b/, /\bNaN\b/, /Infinity/, /\$-\d/]) { const m = re.exec(t); if (m) problems.push(`${b}: ${re} near "${t.slice(Math.max(0, m.index - 40), m.index + 50)}"`); }
      if (/Homeowner Cost Burden 30%\+[^]*?48\.52%/.test(t)) problems.push(`${b}: homeowner row quotes the renter share`);
    }
    expect(problems).toEqual([]);
  });
});
