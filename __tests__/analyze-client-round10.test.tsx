/**
 * Round 10 (G1): a generated needs statement claims only what a value shown in the statement supports. DM-5 asserted that a group is "excluded
 * from the primary vehicle of family wealth creation" and that disparities "will deepen over the next decade" even when the homeownership rate
 * is not published for the place and group (McCook, Cherry, Arthur). The same pattern was checked in every needs-statement card.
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
import { resetPlaceOptionsCache } from '@/lib/analyze-places';
import { geoShardBody } from './helpers/geo-shard-serve';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATA = path.join(process.cwd(), 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const data = readJson('canonical_extended_allrace.json');
const toolData = readJson('analyze_tools_data.json');
const countyData = [
  ...readJson('geo_indicators_acs_allrace_county.json'),
  ...readJson('geo_indicators_education_allrace_county.json'),
  ...readJson('geo_indicators_health_allrace_county.json'),
];
const crosswalk = readJson('geo_crosswalk.json');

jest.setTimeout(120000);
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

let container: HTMLDivElement;
let root: Root;

async function mount(defaultDomain = 'all') {
  resetGeoShardCache();
  resetPlaceOptionsCache();
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    const u = decodeURIComponent(url);
    const gs = geoShardBody(u);
    if (gs !== undefined) return { ok: true, status: 200, json: async () => gs };
    const m = /geo_shards\/(state|county|place)\/([^/]+)\.json/.exec(u);
    if (m) return { ok: true, status: 200, json: async () => readJson(`geo_shards/${m[1]}/${m[2]}.json`) };
    if (/geo_crosswalk\.json/.test(u)) return { ok: true, status: 200, json: async () => crosswalk };
    if (/rei_scores/.test(u)) return { ok: true, status: 200, json: async () => readJson('rei_scores.json') };
    return { ok: true, status: 200, json: async () => ({}) };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<AnalyzeClient data={data} countyData={countyData} toolData={toolData} zctaGaps={{}} defaultDomain={defaultDomain} />);
  });
  await flush();
  await flush();
}

function setSelect(el: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
function setInput(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const banner = (id: string) => container.querySelector<HTMLSelectElement>(`#${id}`)!;
const cards = () => Array.from(container.querySelectorAll<HTMLElement>('.az-card'));
const card = (badge: string) => cards().find((c) => c.querySelector('.az-num')?.textContent?.startsWith(badge))!;
async function run(badge: string): Promise<string> {
  const c = card(badge);
  expect(c).toBeTruthy();
  await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
  return c.querySelector('.az-output')!.innerHTML.replace(/<\/(span|div|tr|td|th)>/g, ' </$1>').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
}
const focus = async (race: string) => { await act(async () => { setSelect(banner('az-banner-focus-race'), race); }); };
const geography = async (id: string) => { await act(async () => { setSelect(banner('az-banner-geo'), id); }); await flush(); await flush(); };
async function pickPlace(q: string, name: string) {
  const input = container.querySelector<HTMLInputElement>('.az-place-search input')!;
  await act(async () => { input.focus(); });
  await flush();
  await act(async () => { setInput(input, q); });
  await flush();
  const opt = Array.from(container.querySelectorAll<HTMLElement>('.az-place-search [role="option"]')).find((o) => o.textContent === name)!;
  await act(async () => { opt.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
  await flush(); await flush();
}

afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  root = undefined as unknown as Root;
  container = undefined as unknown as HTMLDivElement;
});

const NOTE = 'This statement uses only values loaded in the Atlas; indicators marked not published could not be assessed.';
const UNSOURCED = /excluded from|deepen over|will deepen|systemic inequity|severe and persistent|compounding|disproportionate hardship|will continue to widen|wealth exclusion|persistent economic instability|direct consequence|threatening housing|spatially concentrated|culturally competent investment|elevated (?:\w+ )?(?:poverty|unemployment)|significantly (?:below|lower)|overrepresented in jail|linked to justice system contact/;

describe('R10 DM-5 closing sentences follow the values shown', () => {
  for (const [name, setup] of [
    ['Cherry County', async () => geography('31031')],
    ['Arthur County', async () => geography('31005')],
    ['McCook', async () => pickPlace('mccook', 'McCook, NE')],
  ] as const) {
    it(`${name} (homeownership not published for Black): no "excluded", no prediction, no wealth claim; the neutral sentence closes it`, async () => {
      await mount();
      await setup();
      const t = await run('DM-5');
      expect(t).toMatch(/homeownership|not published/); // the card still ran for the place
      expect(t).not.toMatch(/excluded/);
      expect(t).not.toMatch(/deepen/);
      expect(t).not.toMatch(/primary vehicle of family wealth/);
      expect(t).not.toMatch(/a homeownership rate that is not published/); // the dropped sentence leaves no "not published" claim about wealth
      expect(t).toContain(NOTE);
    });
  }

  it('Douglas County: the wealth-building clause is present, with the numbers already shown', async () => {
    await mount();
    await geography('31055');
    const t = await run('DM-5');
    expect(t).toMatch(/have a homeownership rate of \d+\.\d%, compared with \d+\.\d% for White, a gap in the primary vehicle of family wealth building/);
    expect(t).not.toMatch(/excluded/);
    expect(t).not.toMatch(/deepen/);
    expect(t).toContain(NOTE);
  });

  it('Nebraska statewide: the clause is present with the loaded homeownership values', async () => {
    await mount();
    const t = await run('DM-5');
    expect(t).toMatch(/Black Nebraskans have a homeownership rate of \d+\.\d%, compared with \d+\.\d% for White, a gap in the primary vehicle of family wealth building/);
    expect(t).not.toMatch(/excluded/);
    expect(t).toContain(NOTE);
  });

  it('a group that is NOT behind the comparison group gets no "gap" claim (focus White vs Black at Nebraska)', async () => {
    await mount();
    await focus('white');
    await act(async () => { setSelect(container.querySelectorAll<HTMLSelectElement>('select[aria-label="vs. comparison race"]')[0], 'black'); });
    const t = await run('DM-5');
    expect(t).not.toMatch(/a gap in the primary vehicle/);
    expect(t).toMatch(/homeownership rate of White Nebraskans is \d+\.\d%, compared with \d+\.\d% for Black/);
  });
});

describe('R10 no needs statement asserts a conclusion its values do not support', () => {
  const STATEMENT_CARDS = ['DM-5', 'GS-5', 'WF-5', 'SS-5', 'HI-5', 'CJ-5', 'GW-1'];
  const places: Array<[string, () => Promise<void>]> = [
    ['Nebraska', async () => {}],
    ['Douglas County', async () => geography('31055')],
    ['Cherry County', async () => geography('31031')],
    ['Arthur County', async () => geography('31005')],
    ['McCook', async () => pickPlace('mccook', 'McCook, NE')],
  ];
  for (const [name, setup] of places) {
    for (const race of ['black', 'aian']) {
      it(`${name}, ${race}: none of ${STATEMENT_CARDS.join(', ')} holds an unsourced claim, and each ends with the loaded-values note`, async () => {
        await mount();
        await setup();
        await focus(race);
        const bad: string[] = [];
        for (const badge of STATEMENT_CARDS) {
          if (!card(badge)) continue;
          const t = await run(badge);
          const m = UNSOURCED.exec(t);
          if (m) bad.push(`${badge}: "${m[0]}"`);
          if (!t.includes(NOTE)) bad.push(`${badge}: no loaded-values note`);
        }
        expect(bad).toEqual([]);
      });
    }
  }

  it('GW-1: every area at Nebraska and Cherry County is free of unsourced claims and of typed "nearly 2x" / "barriers" assertions', async () => {
    await mount('grants');
    for (const g of ['NE', '31031']) {
      if (g !== 'NE') await geography(g);
      for (const area of ['Health', 'Employment', 'Housing', 'Education', 'Justice']) {
        const sel = card('GW-1').querySelector<HTMLSelectElement>('select')!;
        await act(async () => { setSelect(sel, area); });
        const t = await run('GW-1');
        expect(t).not.toMatch(UNSOURCED);
        expect(t).not.toMatch(/nearly 2x|significant barriers|elevated\b/);
        expect(t).toContain(NOTE);
      }
    }
  });

  it('WF-5 / SS-5 / HI-5 keep their "indicate a need" sentence at Nebraska (a gap is shown) and drop it where no value is published', async () => {
    await mount();
    for (const badge of ['WF-5', 'SS-5', 'HI-5']) expect(await run(badge)).toMatch(/gaps? shown indicate a need/);
    await geography('31031');
    // Cherry County: poverty and uninsured are not published for Black, so SS-5 and HI-5 show no gap and drop the sentence;
    // WF-5 still shows the statewide EPI unemployment values (labelled statewide), which are a shown gap
    for (const badge of ['SS-5', 'HI-5']) expect(await run(badge)).not.toMatch(/indicate a need/);
    expect(await run('WF-5')).toMatch(/unemployment rate stands at \d\.\d%, compared to \d\.\d% for White/);
  });
});

describe('R10 row-level conclusions tied to no value are gone from every card', () => {
  const ROW_CLAIMS = /structural environmental burden|structural capital access barrier|Civic Desert Indicators|correlates with low civic engagement|economic security is prerequisite/;
  for (const [name, setup] of [['Nebraska', async () => {}], ['Douglas County', async () => geography('31055')]] as Array<[string, () => Promise<void>]>) {
    it(`${name}: all cards`, async () => {
      await mount();
      await setup();
      const bad: string[] = [];
      for (const c of cards()) {
        const btn = c.querySelector<HTMLButtonElement>('button.az-run');
        if (!btn || btn.disabled) continue;
        await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        const text = c.querySelector('.az-output')?.textContent ?? '';
        const m = ROW_CLAIMS.exec(text);
        if (m) bad.push(`${c.querySelector('.az-num')?.textContent}: ${m[0]}`);
      }
      expect(bad).toEqual([]);
    });
  }
});
