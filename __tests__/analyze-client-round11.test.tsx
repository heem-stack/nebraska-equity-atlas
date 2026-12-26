/**
 * Round 11 (N1, N2, N3): a generated statement for a place says only what the place's own values support.
 *  (a) every number in a place statement is a value of that place's shard, or the sentence says "statewide";
 *  (b) no "In Nebraska" opener while a county or city is selected;
 *  (c) "gaps shown ... indicate a need" only when a gap against the comparison group is shown (and, for a place, is the place's own);
 *  (d) no empty-value phrases ("where (LMI data unavailable) of residents", "Key documented needs include...").
 * The oracle reads the shard of the selected place, so it does not trust the card's own resolution.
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

jest.setTimeout(240000);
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
const textOf = (el: Element) => el.innerHTML.replace(/<\/(span|div|tr|td|th|summary)>/g, ' </$1>').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
/** the statement itself: the element that holds it, not the counts line, the geography note or the source line */
async function statement(badge: string): Promise<string> {
  const c = card(badge);
  expect(c).toBeTruthy();
  await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
  const el = c.querySelector('.az-needs-stmt, .az-needs, .az-narr, .az-result-row .rv');
  expect(el).toBeTruthy();
  return textOf(el!);
}
async function setArea(area: string) {
  const sel = card('GW-1').querySelector<HTMLSelectElement>('select')!;
  await act(async () => { setSelect(sel, area); });
}

afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  root = undefined as unknown as Root;
  container = undefined as unknown as HTMLDivElement;
});

const NOTE = 'This statement uses only values loaded in the Atlas; indicators marked not published could not be assessed.';

type Place = { name: string; setup: () => Promise<void>; shard?: { level: 'county' | 'place'; key: string; gid: string } };
const PLACES: Place[] = [
  { name: 'Nebraska', setup: async () => {} },
  { name: 'Douglas County', setup: async () => geography('31055'), shard: { level: 'county', key: '31055', gid: '31055' } },
  { name: 'Cherry County', setup: async () => geography('31031'), shard: { level: 'county', key: '31031', gid: '31031' } },
  { name: 'Arthur County', setup: async () => geography('31005'), shard: { level: 'county', key: '31005', gid: '31005' } },
  { name: 'Omaha', setup: async () => geography('City:Omaha'), shard: { level: 'place', key: 'city_omaha', gid: 'City:Omaha' } },
  { name: 'McCook', setup: async () => pickPlace('mccook', 'McCook, NE'), shard: { level: 'place', key: 'city_mccook', gid: 'city_mccook' } },
  { name: 'Archer CDP', setup: async () => pickPlace('archer', 'Archer, NE'), shard: { level: 'place', key: 'city_archer', gid: 'city_archer' } },
];

/** every number the shard of the place can print: rates (1 decimal), dollars (whole), counts, the group's share of the place */
function allowedNumbers(p: Place): { pct: Set<string>; dollars: Set<string>; counts: Set<string> } {
  const pct = new Set<string>(); const dollars = new Set<string>(); const counts = new Set<string>();
  const shard = mergedShard<GeoShard>(p.shard!.level, p.shard!.key);
  for (const r of buildLocalRows(shard, p.shard!.gid)) {
    const v = r.value as number;
    pct.add(v.toFixed(1));
    dollars.add(Math.round(v).toLocaleString('en-US'));
    if (Number.isInteger(v)) counts.add(v.toLocaleString('en-US'));
  }
  const pop = buildLocalPopulation(shard);
  if (pop) {
    counts.add(pop.total.toLocaleString('en-US'));
    for (const [, n] of Object.entries(pop.byRace)) {
      counts.add(n.toLocaleString('en-US'));
      const share = (n / pop.total) * 100;
      pct.add(share < 0.1 ? share.toFixed(3) : share.toFixed(1));
    }
  }
  return { pct, dollars, counts };
}

const sentences = (t: string): string[] => t.split(/(?<=[.!?])\s+(?=[A-Z\[(])/).map((s) => s.trim()).filter(Boolean);
const STATEWIDE = /statewide|Nebraska-wide/i;
/** a sentence that shows a comparison between the focus group and the comparison group */
const COMPARISON = /compared (?:to|with) [\d$]|\d(?:\.\d+)?x (?:the|disparity|gap|rate)|a \d(?:\.\d+)?x |\bvs\b|versus|cents per/;

const STATEMENT_CARDS = ['DM-5', 'GS-5', 'WF-5', 'SS-5', 'HI-5', 'CJ-5', 'CV-5', 'ED-5', 'CFW-3'];

function audit(badge: string, t: string, p: Place, bad: string[]) {
  const tag = (why: string) => bad.push(`${p.name} ${badge}: ${why}: "${t.slice(0, 160)}"`);
  const placeSelected = p.name !== 'Nebraska';
  // (b) opener
  if (placeSelected && /\b[Ii]n Nebraska(?: statewide)?\b/.test(t)) tag('"In Nebraska" opener while a place is selected');
  // (d) empty-value phrases and broken numbers
  if (/\(LMI data unavailable\)|Key documented needs include|faces capacity gaps|NaN|undefined|null|stands at %|N\/A%/.test(t)) tag('empty-value phrase');
  if (!t.includes(NOTE)) tag('no loaded-values note');
  // (c) "gaps shown indicate" needs a shown comparison that is the place's own (or Nebraska's when no place is selected)
  if (/gaps? shown[^.]*indicate/.test(t)) {
    const own = sentences(t).filter((s) => !/gaps? shown/.test(s) && !/not published/i.test(s) && (!placeSelected || !STATEWIDE.test(s)));
    if (!own.some((s) => COMPARISON.test(s))) tag('"gaps shown indicate" with no displayed gap of its own');
  }
  // (a) every number of a place statement is a value of the place's shard, or the sentence says statewide
  if (placeSelected) {
    const ok = allowedNumbers(p);
    for (const s of sentences(t)) {
      if (STATEWIDE.test(s) || s.includes(NOTE)) continue;
      for (const m of s.matchAll(/\$([\d,]+(?:\.\d+)?)|(\d+(?:\.\d+)?)%|\b(\d{1,3}(?:,\d{3})+)\b/g)) {
        if (/^\d+(?:\.\d+)?%$/.test(m[0]) && /30%\+|50%\+/.test(s)) continue;
        if (m[1] != null && !ok.dollars.has(m[1].replace(/,$/, '').replace(/\.\d+$/, ''))) tag(`$${m[1]} is not a value of the place (sentence: ${s.slice(0, 90)})`);
        else if (m[2] != null && !ok.pct.has(Number(m[2]).toFixed(m[2].split('.')[1]?.length === 3 ? 3 : 1))) tag(`${m[2]}% is not a value of the place (sentence: ${s.slice(0, 90)})`);
        else if (m[3] != null && !ok.counts.has(m[3])) tag(`${m[3]} is not a value of the place (sentence: ${s.slice(0, 90)})`);
      }
    }
  }
}

describe('R11 every generated statement, at 7 geographies for Black and AIAN', () => {
  for (const p of PLACES) {
    for (const race of ['black', 'aian']) {
      it(`${p.name}, ${race}: statement cards`, async () => {
        await mount();
        await p.setup();
        await focus(race);
        const bad: string[] = [];
        for (const badge of STATEMENT_CARDS) {
          if (!card(badge)) continue;
          audit(badge, await statement(badge), p, bad);
        }
        expect(bad).toEqual([]);
      });

      it(`${p.name}, ${race}: GW-1 in all 12 program areas`, async () => {
        await mount('grants');
        await p.setup();
        await focus(race);
        const bad: string[] = [];
        const areas = Array.from(card('GW-1').querySelectorAll<HTMLOptionElement>('select option')).map((o) => o.value);
        expect(areas).toHaveLength(12);
        for (const area of areas) {
          await setArea(area);
          audit(`GW-1/${area}`, await statement('GW-1'), p, bad);
        }
        expect(bad).toEqual([]);
      });
    }
  }
});

describe('R11 named defects', () => {
  it('N1 Cherry GS-5 / WF-5: the statewide EPI unemployment is labelled statewide and concludes no county need', async () => {
    await mount();
    await geography('31031');
    const gs5 = await statement('GS-5');
    expect(gs5).toMatch(/statewide[^.]*unemployment|unemployment[^.]*statewide/i);
    expect(gs5).not.toMatch(/gaps shown/);
    expect(gs5).toMatch(/^In Cherry County, NE/);
    const wf5 = await statement('WF-5');
    expect(wf5).toMatch(/statewide/i);
    expect(wf5).not.toMatch(/gaps shown/);
    expect(wf5).toMatch(/^In Cherry County, NE/);
  });

  it('N1 Douglas WF-5: the place\'s own ACS unemployment (10.1% vs 2.8%), not the statewide 5.0%', async () => {
    await mount();
    await geography('31055');
    const wf5 = await statement('WF-5');
    expect(wf5).toContain('10.1%');
    expect(wf5).toContain('2.8%');
    expect(wf5).not.toMatch(/statewide/i);
    const gs5 = await statement('GS-5');
    expect(gs5).toContain('10.1%');
    expect(gs5).not.toMatch(/The statewide unemployment/);
  });

  it('N2 Douglas / Omaha: SS-5, HI-5 and GW-1 open with the selected place', async () => {
    for (const [gid, open] of [['31055', 'Douglas County, NE'], ['City:Omaha', 'Omaha, NE']] as const) {
      await mount();
      await geography(gid);
      for (const badge of ['SS-5', 'HI-5', 'GW-1']) expect(await statement(badge)).toMatch(new RegExp(`^In ${open}, `));
      if (root) act(() => root.unmount());
      container.remove();
    }
  });

  it('Cherry HI-5 / SS-5 / WF-5: "not published" is said once (no "No ... value is published" beside the not-published list)', async () => {
    await mount();
    await geography('31031');
    for (const badge of ['HI-5', 'SS-5', 'WF-5']) {
      const t = await statement(badge);
      expect(t).toMatch(/Not published for Black in Cherry County, NE:/);
      expect(t).not.toMatch(/No (health insurance|social services|workforce) value is published/);
    }
  });

  it('N2 Nebraska keeps "In Nebraska"', async () => {
    await mount();
    for (const badge of ['SS-5', 'HI-5', 'GW-1']) expect(await statement(badge)).toMatch(/^In Nebraska, /);
  });

  it('N3 Cherry GW-1: no "gaps shown" sentence anywhere; areas with no value say so', async () => {
    await mount('grants');
    await geography('31031');
    for (const area of ['Health', 'Civic Engagement', 'Environmental Health', 'Demographics']) {
      await setArea(area);
      const t = await statement('GW-1');
      expect(t).not.toMatch(/gaps shown/);
      expect(t).toMatch(/No values for this program area are published for Cherry County, NE/);
    }
  });

  it('N3 McCook GW-1 Health: no statewide supplemental count printed as the town\'s population', async () => {
    await mount('grants');
    await pickPlace('mccook', 'McCook, NE');
    const t = await statement('GW-1');
    expect(t).not.toContain('74,000');
  });

  it('N3 Douglas GW-1 Health: the gap sentence is present, with the uninsured values shown', async () => {
    await mount('grants');
    await geography('31055');
    const t = await statement('GW-1');
    expect(t).toMatch(/an uninsured rate of 11\.8%, compared with \d\.\d% for White/);
    expect(t).toMatch(/gaps shown indicate a need for targeted health-focused programming in Douglas County, NE/);
  });
});

describe('R11 Grant Builder narrative templates carry no empty-value or typed-need phrases', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'components/grant-builder-client.tsx'), 'utf8');
  const a = src.indexOf('const PROGRAM_NARRATIVE_TEMPLATES');
  const b = src.indexOf('const PROGRAM_TYPE_SUBJECT_DOMAINS');
  const templates = src.slice(a, b);
  it('no "(LMI data unavailable)" in a sentence, no "Key documented needs include", no "faces capacity gaps"', () => {
    expect(templates).not.toMatch(/Key documented needs include|faces capacity gaps/);
    expect(src).not.toMatch(/'\(LMI data unavailable\)'/);
  });
  it('the LMI sentence is a bracketed applicant prompt when no LMI is entered', () => {
    expect(src).toMatch(/\[Enter the LMI percentage from HUD CHAS\]/);
  });
});

describe('R11 CV-4: the typed statewide reference rows say so, at a place and at Nebraska', () => {
  for (const p of [PLACES[0], PLACES[1], PLACES[2]]) {
    it(`${p.name}: every typed row of CV-4 is labelled a Nebraska statewide reference; only the poverty row is the place's own`, async () => {
      await mount();
      await p.setup();
      const c = card('CV-4');
      await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
      await flush();
      const labels = Array.from(c.querySelectorAll('.az-result-row .rl')).map((e) => e.textContent ?? '');
      const typed = labels.filter((l) => !/Poverty Rate|Reference Values/.test(l));
      expect(typed.length).toBeGreaterThanOrEqual(4);
      for (const l of typed) expect(l).toMatch(/Nebraska statewide reference/);
    });
  }
});
