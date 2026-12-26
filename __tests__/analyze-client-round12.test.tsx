/**
 * Round 12 (live re-test 7): L1 type-ahead text follows the geography select, L2 no "not tabulated for Black" beside a Black figure,
 * L3 every statewide-only figure of every card is labelled statewide (all cards at Douglas, Cherry, Omaha, McCook, Archer CDP),
 * L4 a statewide-only card draws a chart titled "Nebraska statewide", L5 GW-3 / GW-4 label the statewide unemployment,
 * M1 CJ-5 template, M2 DM-5 uses the right noun for the geography type.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));
jest.mock('@/components/race-basis-note', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api', () => ({ fetchAvailableYears: async () => [2024, 2023] }));

import AnalyzeClient from '@/components/analyze-client';
import { resetGeoShardCache, buildLocalRows, buildLocalPopulation } from '@/lib/analyze-geo-shard';
import { resetPlaceOptionsCache } from '@/lib/analyze-places';
import type { GeoShard } from '@/lib/geo-shard';
import { geoShardBody, mergedShard, stubEmptyPlace } from './helpers/geo-shard-serve';

// Archer used to be two places: the real one and an empty twin ("Archer CDP", every cell suppressed). The twin was merged into Archer, which now has its own data, so the
// "place with no published value" scenario these tests prove (a card says "Not published for <group> in <place>" and never stands a Nebraska figure in) is served as a fixture.
stubEmptyPlace('city_archer', 'City:Archer', 'Archer');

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

jest.setTimeout(480000);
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
const badgeOf = (c: HTMLElement) => (c.querySelector('.az-num')?.textContent ?? '').split(' ')[0];
const card = (badge: string) => cards().find((c) => badgeOf(c) === badge)!;
const focus = async (race: string) => { await act(async () => { setSelect(banner('az-banner-focus-race'), race); }); };
const geography = async (id: string) => { await act(async () => { setSelect(banner('az-banner-geo'), id); }); await flush(); await flush(); };
const placeInput = () => container.querySelector<HTMLInputElement>('.az-place-search input')!;
async function pickPlace(q: string, name: string) {
  const input = placeInput();
  await act(async () => { input.focus(); });
  await flush();
  await act(async () => { setInput(input, q); });
  await flush();
  const opt = Array.from(container.querySelectorAll<HTMLElement>('.az-place-search [role="option"]')).find((o) => o.textContent === name)!;
  await act(async () => { opt.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
  await flush(); await flush();
}
const textOf = (el: Element) => el.innerHTML.replace(/<\/(span|div|tr|td|th|summary|li|p)>/g, ' </$1>').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
async function runCard(badge: string): Promise<HTMLElement> {
  const c = card(badge);
  expect(c).toBeTruthy();
  await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
  return c;
}
/** the statement itself (needs-statement cards) */
async function statement(badge: string): Promise<string> {
  const c = await runCard(badge);
  const el = c.querySelector('.az-needs-stmt, .az-needs, .az-narr, .az-result-row .rv');
  expect(el).toBeTruthy();
  return textOf(el!);
}
const output = (c: HTMLElement) => textOf(c.querySelector('.az-output')!);
const chartTitle = (c: HTMLElement): string | null => c.querySelector('.az-chart-panel span')?.textContent ?? null;

afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  root = undefined as unknown as Root;
  container = undefined as unknown as HTMLDivElement;
});

type Place = { name: string; display: string; setup: () => Promise<void>; shard: { level: 'county' | 'place'; key: string; gid: string } };
const PLACES: Place[] = [
  { name: 'Douglas County', display: 'Douglas County, NE', setup: async () => geography('31055'), shard: { level: 'county', key: '31055', gid: '31055' } },
  { name: 'Cherry County', display: 'Cherry County, NE', setup: async () => geography('31031'), shard: { level: 'county', key: '31031', gid: '31031' } },
  { name: 'Omaha', display: 'Omaha, NE', setup: async () => geography('City:Omaha'), shard: { level: 'place', key: 'city_omaha', gid: 'City:Omaha' } },
  { name: 'McCook', display: 'McCook, NE', setup: async () => pickPlace('mccook', 'McCook, NE'), shard: { level: 'place', key: 'city_mccook', gid: 'city_mccook' } },
  { name: 'Archer CDP', display: 'Archer, NE', setup: async () => pickPlace('archer', 'Archer, NE'), shard: { level: 'place', key: 'city_archer', gid: 'city_archer' } },
];
const byName = (n: string) => PLACES.find((p) => p.name === n)!;

// ───────────────────────────────────────────────────────────────────────── L1
describe('L1 the type-ahead box follows the geography select', () => {
  it('after a place is picked and the select goes back to Nebraska or to a county, the box no longer shows the old place', async () => {
    await mount();
    await pickPlace('archer', 'Archer, NE');
    expect(placeInput().value).toBe('Archer, NE');
    await geography('NE');
    expect(placeInput().value).toBe('');
    await pickPlace('archer', 'Archer, NE');
    await geography('31055');
    expect(placeInput().value).toBe('');
  });

  it('a city chosen in the select is shown in the box under its label; Nebraska clears it', async () => {
    await mount();
    await geography('City:Omaha');
    expect(placeInput().value).toBe('Omaha, NE');
    await pickPlace('mccook', 'McCook, NE');
    expect(placeInput().value).toBe('McCook, NE');
    await geography('City:Omaha');
    expect(placeInput().value).toBe('Omaha, NE');
    await geography('NE');
    expect(placeInput().value).toBe('');
  });

  it('what the reader types without picking is left alone', async () => {
    await mount();
    await geography('City:Omaha');
    const input = placeInput();
    await act(async () => { input.focus(); });
    await flush();
    await act(async () => { setInput(input, 'arch'); });
    await flush();
    expect(placeInput().value).toBe('arch');
  });
});

// ───────────────────────────────────────────────────────────────────────── M2
describe('M2 DM-5 names the geography by its type', () => {
  it('Archer CDP: "of the CDP", never "of the city"', async () => {
    await mount();
    await byName('Archer CDP').setup();
    await focus('black');
    const t = await statement('DM-5');
    expect(t).toMatch(/its share of the CDP is not published/);
    expect(t).not.toMatch(/of the city/);
  });
  it('Omaha (a city) keeps "of the city"; Douglas County says "of the county"', async () => {
    await mount();
    await byName('Omaha').setup();
    await focus('black');
    expect(await statement('DM-5')).toMatch(/\(\d+(?:\.\d+)?% of the city, ACS 2020–2024\)/);
    await byName('Douglas County').setup();
    expect(await statement('DM-5')).toMatch(/\(\d+(?:\.\d+)?% of the county, ACS 2020–2024\)/);
  });
  it('a place that is not a banner city or a CDP is named by its population (Round 13): McCook, a city of about seven thousand, says "of the city"', async () => {
    await mount();
    await byName('McCook').setup();
    await focus('black');
    const t = await statement('DM-5');
    expect(t).toMatch(/of the city/);
    expect(t).not.toMatch(/of the place/);
  });
});

// ───────────────────────────────────────────────────────────────────────── M1
describe('M1 CJ-5 template', () => {
  const nested = /\([^()]*\([^()]*\)[^()]*\)/;
  it('Omaha: opener names the place, one value in one set of parentheses, the need sentence rests on the place\'s own gap', async () => {
    await mount();
    await byName('Omaha').setup();
    await focus('black');
    const t = await statement('CJ-5');
    expect(t).toMatch(/^In Omaha, NE\b/);
    expect(t).not.toMatch(nested);
    expect(t).toMatch(/poverty rate is 30\.8%, compared with [\d.]+% for White/);
    expect(t).not.toMatch(/30\.8% \(30\.8%/);
    expect(t).toMatch(/The figures shown indicate a need/);
  });
  it.each(['Cherry County', 'McCook', 'Archer CDP'])('%s (no local series): the need sentence is dropped and statewide figures are labelled', async (n) => {
    await mount();
    await byName(n).setup();
    await focus('black');
    const t = await statement('CJ-5');
    expect(t).toMatch(new RegExp(`^In ${byName(n).display.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`));
    expect(t).not.toMatch(/The figures shown indicate a need/);
    expect(t).not.toMatch(nested);
    expect(t).toMatch(/Figures marked statewide describe Nebraska/);
  });
  it('Nebraska: no doubled parentheses, the original opener and closing sentence', async () => {
    await mount();
    await focus('black');
    const t = await statement('CJ-5');
    expect(t).toMatch(/^The loaded criminal justice data for Black Nebraskans:/);
    expect(t).not.toMatch(nested);
    expect(t).toMatch(/poverty rate is 26\.6%, compared with 8\.\d% for White/);
    expect(t).toMatch(/The figures shown indicate a need/);
  });
});

// ───────────────────────────────────────────────────────────────────────── L2
const LEGACY_NE_HEAD = /(?:not separately (?:tabulated|available)|not available|unavailable) for [A-Za-z]+ in (?:ACS|EEO-1|ACS\/BRFSS)[^.|]*\bNE\b/;
describe('L2 a place with no published value does not say "not tabulated for Black in ACS 5-year NE" beside a Black figure', () => {
  it.each(['HI-1', 'HI-3', 'HI-4', 'PH-3'])('%s at Archer CDP: "Not published for Black in Archer, NE", and the Nebraska list is labelled statewide', async (badge) => {
    await mount();
    await byName('Archer CDP').setup();
    await focus('black');
    const c = await runCard(badge);
    const t = output(c);
    expect(t).not.toMatch(LEGACY_NE_HEAD);
    expect(t).toMatch(/Not published for Black in Archer, NE/);
    // every Nebraska race list is introduced as statewide, and says it is not the place
    expect(t).toMatch(/statewide/i);
    expect(t).toMatch(/not Archer, NE/);
  });
  it('Nebraska keeps its own wording (the figure really is not tabulated for the group)', async () => {
    await mount();
    await focus('nhpi');
    const c = await runCard('HI-1');
    expect(output(c)).toMatch(/not separately tabulated for NHPI in ACS 5-year NE/);
  });
});

// ───────────────────────────────────────────────────────────────────────── L3 (PH-3 / SS-4) and L5 (GW-3 / GW-4)
describe('L3 PH-3 and SS-4 at Omaha: the KFF Medicaid figures are Nebraska figures and say so', () => {
  it.each(['PH-3', 'SS-4'])('%s', async (badge) => {
    await mount();
    await byName('Omaha').setup();
    await focus('black');
    const c = await runCard(badge);
    const rows = Array.from(c.querySelectorAll('.az-result-row')).map((r) => textOf(r));
    const medicaid = rows.filter((r) => /Medicaid (Enrollee Share|Overrepresentation)/.test(r));
    expect(medicaid.length).toBeGreaterThan(0);
    for (const r of medicaid) expect(r).toMatch(/statewide|Nebraska/i);
    // the card's own count line names the statewide input too (it read "0 statewide-only" beside the statewide Medicaid figures)
    expect(textOf(c.querySelector('[data-scope-counts]')!)).toMatch(/^1 for Omaha, NE · 0 not published · 1 statewide-only$/);
    expect(textOf(c.querySelector('[data-geography-note]')!)).toMatch(/KFF Medicaid enrollee share by race/);
  });
});

// ───────────────────────────────────────────────────────────────────────── the L3 oracle: all 83 cards
function allowedNumbers(p: Place): { pct: Set<string>; dollars: Set<string>; counts: Set<string> } {
  const pct = new Set<string>(); const dollars = new Set<string>(); const counts = new Set<string>();
  const shard = mergedShard<GeoShard>(p.shard.level, p.shard.key);
  const localRows = buildLocalRows(shard, p.shard.gid);
  const add = (v: number) => {
    pct.add(v.toFixed(1)); pct.add(v.toFixed(2)); pct.add(String(Math.round(v)));
    dollars.add(Math.round(v).toLocaleString('en-US'));
    if (Number.isInteger(v)) counts.add(v.toLocaleString('en-US'));
  };
  for (const r of localRows) add(r.value as number);
  // a gap a card computes from two of the place's own values (focus vs comparison group of one series and year) is the place's too
  const bySeries = new Map<string, number[]>();
  for (const r of localRows) { const k = `${r.indicator_id}|${r.year}`; (bySeries.get(k) ?? bySeries.set(k, []).get(k)!).push(r.value as number); }
  for (const vs of bySeries.values()) for (let i = 0; i < vs.length; i++) for (let j = 0; j < vs.length; j++) if (i !== j) add(Math.abs(vs[i] - vs[j]));
  const pop = buildLocalPopulation(shard);
  if (pop) {
    counts.add(pop.total.toLocaleString('en-US'));
    for (const n of Object.values(pop.byRace)) {
      counts.add(n.toLocaleString('en-US'));
      const share = (n / pop.total) * 100;
      pct.add(share < 0.1 ? share.toFixed(3) : share.toFixed(1));
    }
  }
  return { pct, dollars, counts };
}
/** a row or sentence that names Nebraska / statewide, or is a national Healthy People benchmark, may carry a figure that is not the place's */
const LABELLED = /U\.S\. comparison|statewide|Nebraska|\bNE\b|\bstate\b|HP2030|Healthy People|Project Amount|Threshold|Four-Fifths|4\/5ths|Section 3|\btarget\b|Population Growth 2010|Basis of Population Shares|\bmetro\b|Sarpy|Lancaster/i;
const sentencesOf = (t: string): string[] => t.split(/\n+|(?<=[.!?])\s+(?=[A-Z[(])/).map((s) => s.trim()).filter(Boolean);

/** the units of a card's result: its rows, then the sentences of any prose; notes, citations and tables are left out */
function unitsOf(c: HTMLElement): string[] {
  const out = c.querySelector('.az-output');
  if (!out) return [];
  const clone = out.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('.az-cite, [data-scope-counts], [data-geography-note], table, details').forEach((n) => n.remove());
  const rows = Array.from(clone.querySelectorAll('.az-result-row')).map((r) => textOf(r));
  clone.querySelectorAll('.az-result-row').forEach((n) => n.remove());
  const prose = (clone.innerHTML.replace(/<br\s*\/?>/g, '\n').replace(/<\/(div|p)>/g, '\n</$1>').replace(/<[^>]+>/g, ''));
  return [...rows, ...sentencesOf(prose.replace(/[ \t]+/g, ' '))];
}

/**
 * A card whose every figure is statewide says so once, in its note ("This tool has no Omaha, NE data ... the figures describe Nebraska"),
 * and the chart under it says "Nebraska statewide" (L4). A card that mixes the place's values with statewide ones (the count line reads
 * "N for <place> · M not published · K statewide-only") must label each statewide figure itself: that is the rule checked here.
 */
function unlabelledStatewide(badge: string, c: HTMLElement, p: Place, bad: string[]) {
  const whole = textOf(c.querySelector('.az-output')!);
  if (whole.includes(`This tool has no ${p.display} data`)) return;
  const ok = allowedNumbers(p);
  for (const raw of unitsOf(c)) {
    const unit = raw.split(p.display).join('').split(p.display.replace(/, NE$/, '')).join('');
    if (LABELLED.test(unit)) continue;
    for (const m of unit.matchAll(/\$([\d,]+(?:\.\d+)?)|(\d+(?:\.\d+)?)%|\b(\d{1,3}(?:,\d{3})+)\b/g)) {
      const num = m[1] ?? m[2] ?? m[3];
      const known = m[1] != null ? ok.dollars.has(m[1].replace(/,$/, '').replace(/\.\d+$/, ''))
        : m[2] != null ? ok.pct.has(m[2]) || ok.pct.has(Number(m[2]).toFixed(1))
        : ok.counts.has(m[3]);
      if (!known) { bad.push(`${p.name} ${badge}: ${num} is not a value of the place and the row does not say statewide: "${raw.slice(0, 150)}"`); break; }
    }
  }
}

describe('L3 / L4 / L2 sweep: every card at five places', () => {
  for (const p of PLACES) {
    it(`${p.name}: every figure that is not the place's own is labelled statewide, a statewide-only card draws a statewide chart, no Nebraska-only fallback text`, async () => {
      await mount();
      await p.setup();
      await focus('black');
      const bad: string[] = [];
      const all = cards();
      expect(all.length).toBe(83);
      for (const badge of all.map(badgeOf)) {
        const c = await runCard(badge);
        const text = output(c);
        unlabelledStatewide(badge, c, p, bad);
        // L2: the legacy Nebraska fallback sentence
        if (LEGACY_NE_HEAD.test(text)) bad.push(`${p.name} ${badge}: legacy Nebraska fallback sentence: "${(LEGACY_NE_HEAD.exec(text)![0]).slice(0, 100)}"`);
        // L4: a card whose own note says it has no data for the place draws no chart titled with the place
        const title = chartTitle(c);
        if (title && new RegExp(`This tool has no ${p.display.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} data`).test(text) && !/Nebraska statewide/.test(title)) {
          bad.push(`${p.name} ${badge}: statewide-only card has chart "${title}"`);
        }
      }
      expect(bad).toEqual([]);
    });
  }
});

// ───────────────────────────────────────────────────────────────────────── L4
describe('L4 statewide-only tools draw a chart titled "Nebraska statewide"', () => {
  it('UP-1 and GW-5 (no goal) at Omaha', async () => {
    await mount();
    await byName('Omaha').setup();
    await focus('black');
    for (const badge of ['UP-1', 'GW-5']) {
      const c = await runCard(badge);
      expect(output(c)).toMatch(/This tool has no Omaha, NE data/);
      const t = chartTitle(c);
      expect(t).not.toBeNull();
      expect(t).toMatch(/— Nebraska statewide$/);
    }
  });
  it('a tool that does use the place\'s series keeps the place in its chart title', async () => {
    await mount();
    await byName('Omaha').setup();
    await focus('black');
    const c = await runCard('UP-2');
    expect(output(c)).not.toMatch(/This tool has no Omaha, NE data/);
    expect(chartTitle(c)).toMatch(/— Omaha, NE$/);
  });
});

// ───────────────────────────────────────────────────────────────────────── L5
describe('L5 GW-3 and GW-4 label the statewide unemployment rate', () => {
  async function setType(badge: string, selectId: string, value: string) {
    const sel = card(badge).querySelector<HTMLSelectElement>(`#${selectId}, select`)!;
    await act(async () => { setSelect(sel, value); });
  }
  it.each(['Omaha', 'Douglas County'])('%s GW-3 Workforce: the baseline row says statewide', async (n) => {
    await mount('grants');
    await byName(n).setup();
    await focus('black');
    const c = await runCard('GW-3');
    const row = Array.from(c.querySelectorAll('.az-result-row')).map((r) => textOf(r)).find((r) => /Atlas baseline/.test(r))!;
    expect(row).toMatch(/statewide/i);
    expect(row).toMatch(/5\.0%/);
  });
  it.each(['Omaha', 'Douglas County'])('%s GW-4 Workforce: the target-population sentence says statewide', async (n) => {
    await mount('grants');
    await byName(n).setup();
    await focus('black');
    const t = await statement('GW-4');
    expect(t).toMatch(/statewide unemployment rate 5\.0%/i);
  });
  it('every program type of GW-3 and GW-4, at all five places, passes the statewide-label oracle', async () => {
    const bad: string[] = [];
    for (const p of PLACES) {
      await mount('grants');
      await p.setup();
      await focus('black');
      for (const [badge, selId] of [['GW-3', 'gw3-type'], ['GW-4', 'gw4-type']] as const) {
        const sel = card(badge).querySelector<HTMLSelectElement>('select')!;
        const types = Array.from(sel.options).map((o) => o.value);
        expect(types.length).toBe(4);
        for (const ty of types) {
          await setType(badge, selId, ty);
          const c = await runCard(badge);
          unlabelledStatewide(`${badge}/${ty}`, c, p, bad);
        }
      }
      act(() => root.unmount()); container.remove(); root = undefined as unknown as Root;
    }
    expect(bad).toEqual([]);
  });
});
