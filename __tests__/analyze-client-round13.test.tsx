/**
 * Round 13 (live re-test 8): G1 the geographic-spatial cards (GS-1, GS-2, GS-4) resolve every input for the selected place and label every
 * statewide row; the permanent sweep (83 cards x Douglas, Cherry, Omaha, McCook, Archer CDP) no longer lets "NE Avg" count as a label;
 * L2 residual: one wording, "Not published for Black in <place>", on every card; WF-2 title and body name the same geography; DM-5 says
 * "city" for a city; the place search backs off while the list keeps failing.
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
import { resetPlaceOptionsCache, geoKind, placesFromCrosswalk } from '@/lib/analyze-places';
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


const rowsOf = (c: HTMLElement): string[] => Array.from(c.querySelectorAll('.az-output .az-result-row')).map((r) => textOf(r));
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ───────────────────────────────────────────────────────────────────────── G1
describe('G1 GS-1, GS-2 and GS-4 resolve each input for the place and label every statewide row', () => {
  it.each(['Archer CDP', 'McCook', 'Cherry County'])('%s: no row prints "NE State Avg" or a statewide race list without saying statewide; unpublished inputs say "Not published for Black in <place>"', async (n) => {
    await mount();
    const p = byName(n);
    await p.setup();
    await focus('black');
    for (const badge of ['GS-1', 'GS-2', 'GS-4']) {
      const c = await runCard(badge);
      for (const r of rowsOf(c)) {
        if (/NE (State )?Avg/.test(r)) expect(`${badge}: ${r}`).toMatch(/statewide/i);
      }
    }
    const gs1 = rowsOf(await runCard('GS-1'));
    for (const label of ['Poverty Rate', 'Median HH Income', 'Uninsured Rate']) {
      const row = gs1.find((r) => r.startsWith(label));
      expect(`${label}: ${row}`).toMatch(new RegExp(`Not published for Black in ${escRe(p.display)}`));
    }
    const pov = gs1.find((r) => r.startsWith('Poverty Rate'))!;
    expect(pov).toMatch(new RegExp(`Nebraska statewide, not ${escRe(p.display)}`));
    const unemp = gs1.find((r) => r.startsWith('Unemployment Rate'))!;
    expect(unemp).toMatch(/Nebraska statewide/);
    expect(textOf((await runCard('GS-1')).querySelector('[data-scope-counts]')!)).toMatch(new RegExp(`^0 for ${escRe(p.display)} · [1-9]\\d* not published · [1-9]\\d* statewide-only$`));
    const gs2 = rowsOf(await runCard('GS-2'));
    expect(gs2.find((r) => r.startsWith('Homeownership'))).toMatch(new RegExp(`Not published for Black in ${escRe(p.display)}.*Nebraska statewide, not ${escRe(p.display)}`));
    const gs4 = rowsOf(await runCard('GS-4'));
    expect(gs4.find((r) => r.startsWith('Uninsured Rate'))).toMatch(new RegExp(`Not published for Black in ${escRe(p.display)}.*Nebraska statewide, not ${escRe(p.display)}`));
  });

  it('Omaha GS-1: the unemployment row is the city\'s own ACS value, the same one WF-5 and GW-2 show, not the statewide EPI 5.0% unlabelled', async () => {
    await mount();
    await byName('Omaha').setup();
    await focus('black');
    const gs1 = rowsOf(await runCard('GS-1'));
    const u = gs1.find((r) => r.startsWith('Unemployment Rate'))!;
    expect(u).toMatch(/10\.8%/);
    expect(u).not.toMatch(/5\.0%/);
    const wf5 = await statement('WF-5');
    expect(wf5).toMatch(/10\.8%/);
  });

  it('Omaha GS-2: the statewide mortgage denial rate is labelled although its text says "NE Avg"', async () => {
    await mount();
    await byName('Omaha').setup();
    await focus('black');
    const gs2 = rowsOf(await runCard('GS-2'));
    const m = gs2.find((r) => r.startsWith('Mortgage Denial Rate'))!;
    expect(m).toMatch(/Nebraska statewide/);
    // the place's own homeownership row stays unlabelled (a label there would be false)
    expect(gs2.find((r) => r.startsWith('Homeownership Rate'))).not.toMatch(/statewide/i);
  });

  it('Nebraska keeps the original GS-1 rows (race-specific fallback text unchanged, no place wording)', async () => {
    await mount();
    await focus('black');
    const c = await runCard('GS-1');
    expect(output(c)).not.toMatch(/Not published for/);
    expect(rowsOf(c).find((r) => r.startsWith('Poverty Rate'))).toMatch(/26\.6%/);
  });
});

// ───────────────────────────────────────────────────────────────────────── L2 residual
describe('L2 residual: one wording, "Not published for Black in <place>"', () => {
  const CARDS: Array<[string, RegExp]> = [
    ['PH-2', /Selected Health Indicator/], ['HI-2', /Selected Insurance Indicator/], ['DM-2', /Median Age/], ['DM-3', /Bachelor/], ['CFW-2', /Female-Headed/], ['SS-2', /Poverty Rate/],
  ];
  it.each(['Archer CDP', 'McCook', 'Cherry County'])('%s: the named cards say it with the place', async (n) => {
    await mount();
    const p = byName(n);
    await p.setup();
    await focus('black');
    for (const [badge] of CARDS) {
      const t = output(await runCard(badge));
      expect(`${badge}: ${t}`).toMatch(new RegExp(`${badge}: .*Not published for Black in ${escRe(p.display)}`));
      expect(t).not.toMatch(LEGACY_PHRASES);
    }
    // CV-3 (stat-ui): its one computed row is broadband, which has county and city series: the place's own figure, or "Not published for Black in <place>", or Nebraska's under a statewide label;
    // the typed civic figures that used to fill the rest are gone, and the card says so
    const cv3 = output(await runCard('CV-3'));
    expect(cv3).toMatch(/Only the broadband row is computed from the atlas database/);
    expect(cv3).toMatch(new RegExp(`Digital Civic Access \\(Broadband\\)(?: — Nebraska statewide)?.*(?:households with a broadband subscription|Not published for Black in ${escRe(p.display)})|Not published for Black in ${escRe(p.display)}`));
    expect(cv3).not.toMatch(LEGACY_PHRASES);
  });
  it('Nebraska keeps its own sentences', async () => {
    await mount();
    await focus('aian');
    expect(output(await runCard('PH-2'))).not.toMatch(/Not published for AIAN in/);
  });
});

// ───────────────────────────────────────────────────────────────────────── WF-2
describe('WF-2 and the other tools with a geography title name the place the figures describe', () => {
  it('Archer CDP: title and body agree (neither says "Nebraska statewide" over a "Not published for Black in Archer, NE")', async () => {
    await mount();
    await byName('Archer CDP').setup();
    await focus('black');
    const c = await runCard('WF-2');
    const t = rowsOf(c).join(' | ');
    expect(t).toMatch(/Not published for Black in Archer, NE/);
    expect(rowsOf(c)[0]).toMatch(/Archer, NE/);
    expect(rowsOf(c)[0]).not.toMatch(/Nebraska statewide/);
  });
  it('Omaha: the earnings of the city are titled with the city, not "Nebraska statewide"', async () => {
    await mount();
    await byName('Omaha').setup();
    await focus('black');
    const c = await runCard('WF-2');
    const first = rowsOf(c)[0];
    expect(first).toMatch(/\$30,847/);
    expect(first).toMatch(/Omaha, NE/);
    expect(first).not.toMatch(/Nebraska statewide/);
  });
  it('a county keeps its county title and Nebraska keeps "Nebraska statewide"', async () => {
    await mount();
    await byName('Douglas County').setup();
    await focus('black');
    expect(rowsOf(await runCard('WF-2'))[0]).toMatch(/Douglas County/);
    await geography('NE');
    expect(rowsOf(await runCard('WF-2'))[0]).toMatch(/Nebraska statewide/);
  });
});

// ───────────────────────────────────────────────────────────────────────── DM-5
describe('DM-5 names a city a city', () => {
  it('McCook (a city of about seven thousand): "of the city"', async () => {
    await mount();
    await byName('McCook').setup();
    await focus('black');
    expect(await statement('DM-5')).toMatch(/\(1\.0% of the city, /);
  });
  it('Archer CDP: still "of the CDP"; Omaha "of the city"; Douglas "of the county"', async () => {
    await mount();
    await byName('Archer CDP').setup();
    await focus('black');
    expect(await statement('DM-5')).toMatch(/its share of the CDP is not published/);
    await geography('City:Omaha');
    expect(await statement('DM-5')).toMatch(/of the city/);
    await geography('31055');
    expect(await statement('DM-5')).toMatch(/of the county/);
  });
});

// ───────────────────────────────────────────────────────────────────────── place search
describe('the place search backs off while the list keeps failing', () => {
  let c: HTMLDivElement;
  let r: Root;
  let nowMs = 1_000_000;
  const fl = () => act(async () => { await new Promise((res) => setTimeout(res, 0)); });
  const crosswalkCalls = () => (global.fetch as jest.Mock).mock.calls.filter((a) => /geo_crosswalk/.test(String(a[0]))).length;
  async function mountSearch() {
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: false, status: 500, json: async () => [] }));
    resetPlaceOptionsCache();
    c = document.createElement('div'); document.body.appendChild(c); r = createRoot(c);
    const PlaceSearch = (await import('@/components/analyze-place-search')).default;
    await act(async () => { r.render(<PlaceSearch onPick={() => undefined} />); });
  }
  const input = () => c.querySelector<HTMLInputElement>('input')!;
  const typeChar = async (s: string) => { await act(async () => { setInput(input(), s); }); await fl(); await fl(); };
  beforeEach(() => { nowMs = 1_000_000; jest.spyOn(Date, 'now').mockImplementation(() => nowMs); });
  afterEach(() => { jest.restoreAllMocks(); act(() => r.unmount()); c.remove(); });

  it('typing "omaha" letter by letter asks for the file once, not once per letter', async () => {
    await mountSearch();
    await act(async () => { input().focus(); });
    await fl(); await fl();
    for (const q of ['o', 'om', 'oma', 'omah', 'omaha']) await typeChar(q);
    expect(crosswalkCalls()).toBe(1);
    expect(c.querySelector('.az-place-status')!.textContent).toMatch(/could not load the list of places/i);
  });
  it('the hint is true: typing again after the cooldown tries again, and so does focusing the box again', async () => {
    await mountSearch();
    await act(async () => { input().focus(); });
    await fl(); await fl();
    await typeChar('om');
    expect(crosswalkCalls()).toBe(1);
    nowMs += 10_000;
    await typeChar('oma');
    expect(crosswalkCalls()).toBe(2);
    await typeChar('omah');
    expect(crosswalkCalls()).toBe(2);
    await act(async () => { input().blur(); });
    await act(async () => { input().focus(); });
    await fl(); await fl();
    expect(crosswalkCalls()).toBe(3);
    expect(c.querySelector('.az-place-status')!.textContent).toMatch(/click in the box|type again/i);
  });
});

// ── helpers shared with the Round 12 sweep (a place's own numbers, the units of a card)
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


// ───────────────────────────────────────────────────────────────────────── the permanent sweep: all 83 cards at five places
/** wording a card at a county or city must not use: it never names the place (R13, L2) */
const LEGACY_PHRASES = /(?:not available|unavailable) for (?:[A-Za-z]+ )?(?:in )?(?:this (?:indicator|geography|tool|group)|the loaded)|race-specific data (?:not available|unavailable)|unavailable for this group|not available for the selected county, city or year|not published for [A-Za-z]+ in (?:the loaded data|this (?:tool|geography|indicator))/i;
const LEGACY_NE_HEAD13 = /(?:not separately (?:tabulated|available)|not available|unavailable) for [A-Za-z]+ in (?:ACS|EEO-1|ACS\/BRFSS)[^.|]*\bNE\b/;

/** every number a statewide series carries, as a card may print it: the oracle's "this figure is Nebraska's" set */
function stateNumbers(): { pct: Set<string>; dollars: Set<string> } {
  const pct = new Set<string>(); const dollars = new Set<string>();
  const add = (v: number) => {
    pct.add(v.toFixed(1)); pct.add(v.toFixed(2)); dollars.add(Math.round(v).toLocaleString('en-US'));
  };
  for (const r of data as Array<{ geography_id: string; value: number }>) if (r.geography_id === 'NE' && typeof r.value === 'number') add(r.value);
  for (const t of Object.values(toolData) as Array<{ allrace: Array<{ value: number }> }>) for (const r of t.allrace) if (typeof r.value === 'number') add(r.value);
  return { pct, dollars };
}
const STATE_NUMS = stateNumbers();
/**
 * "NE State Avg: 7.2%" and "(... 15.5% NE Avg)" label the one figure beside them: that figure is Nebraska's and says so. The label does not
 * reach the other figures of the row ("NE State Avg 10.6% - race-specific: Black 26.6%, ..." prints a statewide race list under a place title).
 */
const NUM13 = String.raw`[~$]?[\d,]+(?:\.\d+)?%?`;
const SELF_LABELLED = new RegExp(String.raw`${NUM13}\s*NE (?:State )?Avg\b|\bNE (?:State )?Avg\b[^\d$~%]{0,40}${NUM13}`, 'gi');

/**
 * The strict oracle. The label "NE Avg" is no label (it sits beside the place's own figures too), so it is removed before the text is
 * tested for "statewide" / "Nebraska". And the reverse: a row titled "Nebraska statewide" whose every figure is the place's own and none
 * is a Nebraska figure is a mislabel (WF-2 titled Omaha's $30,847 "Nebraska statewide").
 */
function strictFindings(badge: string, c: HTMLElement, p: Place, bad: string[]) {
  const whole = textOf(c.querySelector('.az-output')!);
  const ok = allowedNumbers(p);
  const noPlaceData = whole.includes(`This tool has no ${p.display} data`);
  // a card with no figure of the place (count line "0 for <place> ...") has only Nebraska figures, so a "Nebraska statewide" title is right whatever a number happens to equal;
  // the B1 sweep below is the check for such cards (R9 re-test F2: their rows now say it)
  const noFigureOfPlace = /^0 for /.test(c.querySelector('[data-scope-counts]')?.textContent ?? '');
  for (const raw of unitsOf(c)) {
    const unit = raw.split(p.display).join('').split(p.display.replace(/, NE$/, '')).join('');
    const stripped = unit.replace(SELF_LABELLED, ' ');
    const nums = Array.from(stripped.matchAll(/\$([\d,]+(?:\.\d+)?)|(\d+(?:\.\d+)?)%|\b(\d{1,3}(?:,\d{3})+)\b/g));
    if (!noPlaceData && !LABELLED.test(stripped)) {
      for (const m of nums) {
        const num = m[1] ?? m[2] ?? m[3];
        const known = m[1] != null ? ok.dollars.has(m[1].replace(/,$/, '').replace(/\.\d+$/, ''))
          : m[2] != null ? ok.pct.has(m[2]) || ok.pct.has(Number(m[2]).toFixed(1))
          : ok.counts.has(m[3]);
        if (!known) { bad.push(`${p.name} ${badge}: ${num} is not a value of the place and the row does not say statewide: "${raw.slice(0, 150)}"`); break; }
      }
    }
    // the reverse check: a "Nebraska statewide" title over the place's own figures
    const label = unit.split(/[\d$]/)[0];
    const allNums = Array.from(unit.matchAll(/\$([\d,]+(?:\.\d+)?)|(\d+(?:\.\d+)?)%|\b(\d{1,3}(?:,\d{3})+)\b/g));
    if (!noFigureOfPlace && /Nebraska statewide/.test(label) && allNums.length > 0 && !/Threshold|Four-Fifths|4\/5ths|\btarget\b/i.test(unit)) {
      const placeOnly = allNums.every((m) => {
        const num = m[1] ?? m[2] ?? m[3];
        const inPlace = m[1] != null ? ok.dollars.has(m[1].replace(/,$/, '').replace(/\.\d+$/, '')) : m[2] != null ? ok.pct.has(m[2]) || ok.pct.has(Number(m[2]).toFixed(1)) : ok.counts.has(m[3]);
        const inState = m[1] != null ? STATE_NUMS.dollars.has(m[1].replace(/,$/, '').replace(/\.\d+$/, '')) : m[2] != null ? STATE_NUMS.pct.has(m[2]) : false;
        return inPlace && !inState && num !== '';
      });
      if (placeOnly) bad.push(`${p.name} ${badge}: the figures are the place's own but the title says Nebraska statewide: "${raw.slice(0, 150)}"`);
    }
  }
  if (LEGACY_NE_HEAD13.test(whole)) bad.push(`${p.name} ${badge}: legacy Nebraska fallback sentence: "${LEGACY_NE_HEAD13.exec(whole)![0].slice(0, 100)}"`);
  const lp = LEGACY_PHRASES.exec(whole);
  if (lp) bad.push(`${p.name} ${badge}: wording without the place: "${lp[0]}"`);
}

describe('R13 sweep: every card at five places (strict oracle)', () => {
  for (const p of PLACES) {
    it(`${p.name}: no unlabelled statewide figure ("NE Avg" is not a label), no "Nebraska statewide" title over the place's own figure, no wording without the place`, async () => {
      await mount();
      await p.setup();
      await focus('black');
      const bad: string[] = [];
      const all = cards();
      expect(all.length).toBe(83);
      for (const badge of all.map(badgeOf)) strictFindings(badge, await runCard(badge), p, bad);
      expect(bad).toEqual([]);
    });
  }
});

describe('geoKind population rule (Round 14; used only for an id with no place_class, so the tests use ids the crosswalk does not list): "city" or "village" only when the ACS population and the 2020 census count are both clearly on one side of 800', () => {
  const pop = (acs: number | null, census2020: number | null) => ({ acs, census2020 });
  it('banner cities are cities, counties counties, CDPs CDPs whatever their population', () => {
    expect(geoKind('City:Omaha', 'Omaha, NE', pop(500, 500))).toBe('city');
    expect(geoKind('31055', 'Douglas County, NE', pop(500, 500))).toBe('county');
    expect(geoKind('city_archer_cdp', 'Archer CDP, NE', pop(5000, 5000))).toBe('CDP');
  });
  it('both sources at 1,000 or more: city; both at 600 or fewer: village', () => {
    expect(geoKind('city_mccook', 'McCook, NE', pop(7314, 7446))).toBe('city');
    expect(geoKind('city_x', 'X, NE', pop(1000, 1000))).toBe('city');
    expect(geoKind('city_x', 'X, NE', pop(350, 68))).toBe('village');
    expect(geoKind('city_x', 'X, NE', pop(600, 600))).toBe('village');
  });
  it('inside the band 601-999 in either source: place (a 799 / 801 pair is a coin flip, not a class)', () => {
    expect(geoKind('city_x', 'X, NE', pop(799, 801))).toBe('place');
    expect(geoKind('city_x', 'X, NE', pop(801, 801))).toBe('place');
    expect(geoKind('city_x', 'X, NE', pop(799, 799))).toBe('place');
    expect(geoKind('city_x', 'X, NE', pop(601, 500))).toBe('place');
    expect(geoKind('city_x', 'X, NE', pop(999, 2000))).toBe('place');
    expect(geoKind('city_x', 'X, NE', pop(2000, 999))).toBe('place');
  });
  it('ACS and the 2020 census on opposite sides: place', () => {
    expect(geoKind('city_x', 'X, NE', pop(1200, 700))).toBe('place');
    expect(geoKind('city_x', 'X, NE', pop(500, 1200))).toBe('place');
    expect(geoKind('city_x', 'X, NE', pop(793, 1057))).toBe('place');
  });
  it('either figure unknown, or no figures: place', () => {
    expect(geoKind('city_x', 'X, NE', pop(5000, null))).toBe('place');
    expect(geoKind('city_x', 'X, NE', pop(null, 5000))).toBe('place');
    expect(geoKind('city_x', 'X, NE', pop(0, 0))).toBe('place');
    expect(geoKind('city_x', 'X, NE', null)).toBe('place');
    expect(geoKind('city_x', 'X, NE')).toBe('place');
  });
});

describe('the place shard carries the 2020 census count next to the ACS population (Round 14)', () => {
  it('McCook: ACS 7,314 and census 7,446; a place with no census row has census2020 null', () => {
    const pop = buildLocalPopulation(readJson('geo_shards/place/city_mccook.json') as GeoShard)!;
    expect(pop.total).toBe(7314);
    expect(pop.census2020).toBe(7446);
    const shard = readJson('geo_shards/place/city_mccook.json') as GeoShard;
    const withoutCensus = { ...shard, rows: shard.rows.filter((r) => shard.ind[r[0]][0] !== 'dec_pl94171_population') } as GeoShard;
    expect(buildLocalPopulation(withoutCensus)!.census2020).toBeNull();
  });
});

describe('DM-5 noun from both population sources (Round 14)', () => {
  it('McCook (7,314 ACS, 7,446 census): "of the city"', async () => {
    await mount();
    await byName('McCook').setup();
    await focus('black');
    expect(await statement('DM-5')).toMatch(/of the city/);
  });
  it('Terrytown (ACS 793, census 1,057: inside the population band) is a city in the Census files, so "of the city" (Round 15: the class, not the population, decides)', async () => {
    await mount();
    await pickPlace('terrytown', 'Terrytown, NE');
    await focus('black');
    expect(await statement('DM-5')).toMatch(/of the city/);
  });
  it('Archer, NE: the source files call it "Archer CDP", so "of the CDP", never "of the village"', async () => {
    await mount();
    await pickPlace('archer', 'Archer, NE');
    await focus('black');
    const t = await statement('DM-5');
    expect(t).toMatch(/of the CDP/);
    expect(t).not.toMatch(/of the village/);
  });
});

// ───────────────────────────────────────────────────────────────────────── Round 15: census-designated places typed "place"
describe('R15 places the crosswalk types "place" that the Census files class as CDPs', () => {
  it.each([['chalco', 'Chalco, NE'], ['offutt', 'Offutt AFB, NE'], ['woodland park', 'Woodland Park, NE'], ['yankee hill', 'Yankee Hill, NE'], ['king lake', 'King Lake, NE'], ['woodland hills', 'Woodland Hills, NE']])('%s: DM-5 says "of the CDP", not "of the city" or "of the village"', async (q, name) => {
    await mount();
    await pickPlace(q, name);
    await focus('black');
    const t = await statement('DM-5');
    expect(t).toMatch(/of the CDP/);
    expect(t).not.toMatch(/of the (city|village|place)/);
  });
  // the class is the crosswalk's `place_class`, read once the crosswalk has been loaded (the place search loads it before a place can be picked)
  beforeEach(() => { placesFromCrosswalk(crosswalk); });
  it('the class beats the population: Arlington (a village of 1,467) and Bassett (a city of 580)', () => {
    expect(geoKind('city_arlington', 'Arlington, NE', { acs: 1467, census2020: 1300 })).toBe('village');
    expect(geoKind('city_bassett', 'Bassett, NE', { acs: 580, census2020: 538 })).toBe('city');
    expect(geoKind('city_terrytown', 'Terrytown, NE', { acs: 793, census2020: 1057 })).toBe('city');
    expect(geoKind('city_archer', 'Archer, NE', { acs: 53, census2020: 68 })).toBe('CDP');
    expect(geoKind('city_chalco', 'Chalco, NE', { acs: 10595, census2020: 11064 })).toBe('CDP');
    expect(geoKind('city_chalco', 'Chalco, NE')).toBe('CDP');
  });
  it('an id with no class (a legacy twin id) and an id the crosswalk does not list use the conservative population rule; the twin merge left no place without a class', () => {
    // Boys Town was the one place with a null class (no rows in the files); it is now merged into Boys, NE (a village), so the crosswalk lists no class-less place
    const boys = (crosswalk as Array<{ geography_id: string; place_class?: string | null }>).find((x) => x.geography_id === 'city_boys');
    expect(boys?.place_class).toBe('village');
    expect((crosswalk as Array<{ geography_id: string; place_class?: string | null }>).find((x) => x.geography_id === 'city_boys_town')).toBeUndefined();
    expect(geoKind('city_boys_town', 'Boys Town, NE', null)).toBe('place');
    expect(geoKind('city_not_in_crosswalk', 'Nowhere, NE', { acs: 5000, census2020: 5000 })).toBe('city');
    expect(geoKind('city_not_in_crosswalk', 'Nowhere, NE', { acs: 799, census2020: 801 })).toBe('place');
  });
  it('the noun of ten reference geographies (the stopgap table gave the same ten)', () => {
    const noun = (id: string, name: string) => geoKind(id, name);
    expect(noun('city_mccook', 'McCook, NE')).toBe('city');
    expect(noun('city_chalco', 'Chalco, NE')).toBe('CDP');
    expect(noun('city_archer', 'Archer, NE')).toBe('CDP');
    expect(noun('city_archer_cdp', 'Archer CDP, NE')).toBe('CDP');
    expect(noun('city_terrytown', 'Terrytown, NE')).toBe('city');
    expect(noun('city_arlington', 'Arlington, NE')).toBe('village');
    expect(noun('city_bassett', 'Bassett, NE')).toBe('city');
    expect(noun('City:Omaha', 'Omaha, NE')).toBe('city');
    expect(noun('31055', 'Douglas County, NE')).toBe('county');
    expect(noun('city_boys_town', 'Boys Town, NE')).toBe('place');
  });
  it('without a loaded crosswalk (or one that lacks the field) geoKind falls back to the population rule, never throws', () => {
    resetPlaceOptionsCache();
    expect(geoKind('city_arlington', 'Arlington, NE', { acs: 1467, census2020: 1300 })).toBe('city');
    expect(geoKind('city_chalco', 'Chalco, NE')).toBe('place');
    placesFromCrosswalk((crosswalk as Array<Record<string, unknown>>).map(({ place_class: _c, ...r }) => r));
    expect(geoKind('city_chalco', 'Chalco, NE')).toBe('place');
  });
  it('every place entry of the crosswalk carries place_class: city, village or CDP; the retired twins are gone, so it lists exactly the places that have a shard', () => {
    const places = (crosswalk as Array<{ geography_id: string; geography_type: string; place_class?: string | null }>).filter((x) => x.geography_type === 'place');
    const shardIndexPlaces = Object.keys((JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public/data/geo_shards/index.json'), 'utf8')) as { levels: { place: Record<string, unknown> } }).levels.place);
    expect(places.map((x) => x.geography_id).sort()).toEqual(shardIndexPlaces.sort());
    expect(places.filter((x) => !('place_class' in x))).toEqual([]);
    expect(places.filter((x) => x.place_class != null && !['city', 'village', 'CDP'].includes(x.place_class))).toEqual([]);
    expect(places.filter((x) => x.place_class == null).map((x) => x.geography_id)).toEqual([]);
    expect(places.filter((x) => x.geography_id.endsWith('_cdp') && x.place_class !== 'CDP')).toEqual([]);
    expect((crosswalk as Array<{ geography_type: string; place_class?: unknown }>).filter((x) => x.geography_type !== 'place' && 'place_class' in x)).toEqual([]);
  });
  it('a place whose class changed over the years carries the newest one: Preston and Seneca CDP are CDPs', () => {
    expect(geoKind('city_preston', 'Preston, NE')).toBe('CDP');
    expect(geoKind('city_seneca_cdp', 'Seneca CDP, NE')).toBe('CDP');
  });
});

// ───────────────────────────────────────────────────────────────────────── B1 EC-5
describe('B1 a card names the place in a headline only when a figure of it is the place\'s own', () => {
  it.each(['Archer CDP', 'McCook', 'Cherry County'])('%s EC-5: no component is the place\'s own, so the title says Nebraska statewide', async (n) => {
    await mount();
    await byName(n).setup();
    await focus('black');
    const c = await runCard('EC-5');
    const title = rowsOf(c)[0];
    expect(title).toMatch(/^Economic Mobility Score — Nebraska statewide\s*\d+\/100/);
    expect(title).not.toMatch(new RegExp(escRe(byName(n).display.replace(/, NE$/, ''))));
  });
  it.each(['Omaha', 'Douglas County'])('%s EC-5: three components are the place\'s own, the title names the place and the statewide employment component says so', async (n) => {
    await mount();
    await byName(n).setup();
    await focus('black');
    const c = await runCard('EC-5');
    const rows = rowsOf(c);
    expect(rows[0]).toMatch(new RegExp(`^Economic Mobility Score — ${escRe(byName(n).name === 'Omaha' ? 'Omaha, NE' : 'Douglas County')}`));
    expect(rows[0]).toMatch(/employment component: Nebraska statewide/);
    expect(rows.find((r) => r.startsWith('Employment Parity Score'))).toMatch(/Nebraska statewide/);
  });
  it('Nebraska keeps "Nebraska statewide"', async () => {
    await mount();
    await focus('black');
    expect(rowsOf(await runCard('EC-5'))[0]).toMatch(/^Economic Mobility Score — Nebraska statewide/);
  });
});

describe('B1 sweep: a card with no figure of the place (count line starts "0 for") never titles a number with the place', () => {
  for (const p of PLACES) {
    it(`${p.name}: all 83 cards`, async () => {
      await mount();
      await p.setup();
      await focus('black');
      const short = p.display.replace(/, NE$/, '');
      const bad: string[] = [];
      for (const badge of cards().map(badgeOf)) {
        const c = await runCard(badge);
        const counts = c.querySelector('[data-scope-counts]')?.textContent ?? '';
        if (!/^0 for /.test(counts)) continue;
        for (const el of Array.from(c.querySelectorAll('.az-output .az-result-row'))) {
          const label = el.querySelector('.rl')?.textContent ?? '';
          const value = el.querySelector('.rv')?.textContent ?? '';
          if (label.includes(short) && !/statewide/i.test(label) && /\d/.test(value)) bad.push(`${p.name} ${badge}: title names the place over a figure and the card has no figure of the place: "${label} | ${value.slice(0, 60)}"`);
        }
      }
      expect(bad).toEqual([]);
    });
  }
});

// ───────────────────────────────────────────────────────────────────────── Release 9 re-test: F1 and F2
describe('F1 EC-2 "Median Earnings" at a place with no earnings for the group: "Not published for <group> in <place>", the Nebraska figure labelled', () => {
  it.each(['Archer CDP', 'McCook', 'Cherry County'])('%s: the row says it with the place, never "NE State Avg median earnings not disaggregated"', async (n) => {
    await mount();
    const p = byName(n);
    await p.setup();
    await focus('black');
    const c = await runCard('EC-2');
    const earn = rowsOf(c).find((r) => r.startsWith('Median Earnings'))!;
    expect(earn).toBeTruthy();
    expect(earn).toMatch(new RegExp(`^Median Earnings Not published for Black in ${escRe(p.display)}`));
    expect(earn).not.toMatch(/not disaggregated|ACS 5-year NE estimates/);
    // a Nebraska figure beside it says so; the count line and the footer agree with the row
    if (/NE (State )?Avg/.test(earn)) expect(earn).toMatch(new RegExp(`Nebraska statewide, not ${escRe(p.display)}: NE State Avg \\$[\\d,]+`));
    expect(textOf(c.querySelector('[data-scope-counts]')!)).toMatch(new RegExp(`^0 for ${escRe(p.display)} · 1 not published · [1-9]\\d* statewide-only$`));
    expect(textOf(c.querySelector('[data-geography-note]')!)).toMatch(/Not published for .*Median Earnings/);
  });
  it('Omaha and Douglas keep their own earnings row (a value of the place, not relabelled)', async () => {
    for (const n of ['Omaha', 'Douglas County']) {
      await mount();
      await byName(n).setup();
      await focus('black');
      const earn = rowsOf(await runCard('EC-2')).find((r) => r.startsWith('Median Earnings'))!;
      expect(`${n}: ${earn}`).toMatch(/Median Earnings \(Full-Time\) \$/);
      expect(earn).not.toMatch(/Not published/);
      await act(async () => { root.unmount(); }); container.remove();
    }
  });
  it('Nebraska keeps its sentence for a group with no earnings series (no place wording)', async () => {
    await mount();
    await focus('nhpi');
    const earn = rowsOf(await runCard('EC-2')).find((r) => r.startsWith('Median Earnings'));
    if (earn && /not disaggregated/.test(earn)) expect(earn).toBe('Median Earnings NE State Avg median earnings not disaggregated for NHPI in ACS 5-year NE estimates');
    expect(earn ?? '').not.toMatch(/Not published for/);
  });
});

/** a card whose every figure is Nebraska's while a place is selected: its count line reads "0 for <place> · 0 not published · N statewide-only" */
const STATEWIDE_ONLY_COUNTS = /^0 for .* · 0 not published · [1-9]\d* statewide-only$/;
/** a row that names another geography itself (HOLC Omaha, Douglas Co.) states what it describes; it needs no second label */
const NAMES_OTHER_GEO = /Omaha|Douglas|Lincoln|Lancaster|Sarpy|metro/i;
/** a figure is a number that is not just a year ("as of 2024", "ACS 2020–2024") */
const hasFigure = (t: string) => /\d/.test(t.replace(/\b(?:19|20)\d{2}(?:\s*[–-]\s*(?:19|20)?\d{2})?\b/g, ' '));
/** a row is labelled when its title says statewide or its value says "Nebraska statewide" ("below statewide average" in a value is a comparison, not a label) */
const labelled = (rl: string, rv: string) => /statewide/i.test(rl) || /Nebraska statewide/i.test(rv) || /^(?:How to read this|About This )/i.test(rl);
/**
 * cards that deliberately carry no count line at a place: DM-4 is qualitative context with no figure, GW-5 is a statement of the user's own goal,
 * UP-1 and CV-2 have rows that name their own city (HOLC Omaha, Omaha City Council), which a "0 for <place>" count line would contradict at Omaha;
 * their other figure rows say Nebraska statewide (asserted below); DM-6 at a place or county that has its own REI row now carries a count line and "local estimates" with an REI source line (R-2 a14,
 * __tests__/p2-wiring-dm6-county-footer.test.tsx); the card stays listed because Nebraska statewide and a not-rated place with no gaps have none
 */
const NO_COUNT_LINE_OK = new Set(['GW-5', 'DM-4', 'UP-1', 'CV-2', 'DM-6']);

describe('F2 a card whose figures are all statewide says "Nebraska statewide" on each row, not only in the footer note', () => {
  for (const p of PLACES) {
    it(`${p.name}: every figure row of a statewide-only card carries the label; every card carries a geography note; only the listed cards have no count line`, async () => {
      await mount();
      await p.setup();
      await focus('black');
      const bad: string[] = [];
      for (const badge of cards().map(badgeOf)) {
        const c = await runCard(badge);
        const note = c.querySelector('[data-geography-note]');
        if (!note) { bad.push(`${p.name} ${badge}: no geography note on the card`); continue; }
        const counts = c.querySelector('[data-scope-counts]')?.textContent ?? '';
        if (!counts && !NO_COUNT_LINE_OK.has(badge)) bad.push(`${p.name} ${badge}: no count line and not a listed card`);
        if (!STATEWIDE_ONLY_COUNTS.test(counts)) continue;
        for (const el of Array.from(c.querySelectorAll('.az-output .az-result-row'))) {
          const rl = textOf(el.querySelector('.rl')!), rv = textOf(el.querySelector('.rv')!), r = `${rl} ${rv}`;
          if (!hasFigure(r) || labelled(rl, rv) || NAMES_OTHER_GEO.test(r)) continue;
          bad.push(`${p.name} ${badge}: statewide-only card, row without "Nebraska statewide": "${r.slice(0, 130)}"`);
        }
      }
      expect(bad).toEqual([]);
    });
  }

  it.each(PLACES.map((p) => p.name))('%s: ED-2, ED-4 and CV-1 are statewide-only cards with a count line; UP-1 and CV-2 label the rows that name no city', async (n) => {
    await mount();
    const p = byName(n);
    await p.setup();
    await focus('black');
    for (const badge of ['UP-1', 'CV-2']) {
      const c = await runCard(badge);
      expect(c.querySelector('[data-scope-counts]')).toBeNull();
      expect(textOf(c.querySelector('[data-geography-note]')!)).toMatch(/Geography: Nebraska statewide\. This tool has no .* data/);
      const rows = rowsOf(c);
      const named = badge === 'UP-1' ? ['Total HOLC Areas Mapped', 'Dissimilarity Index (Proxy)'] : ['Black NE State Senators', 'Black Mayors / County Exec', 'Black U.S. Congress (NE)'];
      for (const t of named) expect(`${badge}: ${rows.find((r) => r.startsWith(t))}`).toMatch(new RegExp(`${escRe(t)} — Nebraska statewide`));
      // the rows that name their own city keep that title (no "Nebraska statewide" over Omaha's figures)
      for (const r of rows.filter((x) => /^(HOLC "Hazardous"|Black Omaha City Council)/.test(x))) expect(r).not.toMatch(/Nebraska statewide/);
    }
    for (const badge of ['ED-2', 'ED-4', 'CV-1']) {
      const c = await runCard(badge);
      const counts = textOf(c.querySelector('[data-scope-counts]') ?? c);
      expect(`${badge}: ${counts}`).toMatch(new RegExp(`${badge}: 0 for ${escRe(p.display)} · 0 not published · [1-9]\\d* statewide-only`));
      // CV-1 rows that print "not published — sample too small" have no figure but are Nebraska's statement too: every Voter row says so
      const need = badge === 'CV-1' ? rowsOf(c).filter((r) => /^Voter /.test(r)) : [rowsOf(c).find((r) => hasFigure(r) && !NAMES_OTHER_GEO.test(r))!];
      expect(need.length).toBeGreaterThan(0);
      for (const r of need) expect(`${badge}: ${r}`).toMatch(/Nebraska statewide/);
    }
  });

  it.each(PLACES.map((p) => p.name))('%s: the CL-2 "Mortgage Denial" row and the WF-1 "All-Race Comparison" row say Nebraska statewide', async (n) => {
    await mount();
    await byName(n).setup();
    await focus('black');
    const cl2 = rowsOf(await runCard('CL-2')).find((r) => r.startsWith('Mortgage Denial'))!;
    expect(cl2).toMatch(/Nebraska statewide/);
    const wf1 = rowsOf(await runCard('WF-1')).find((r) => r.startsWith('All-Race Comparison'))!;
    expect(wf1).toMatch(/Nebraska statewide/);
  });

  it('Nebraska statewide: no row of these cards gains a label (there is no place to tell it from)', async () => {
    await mount();
    await focus('black');
    // (WF-1 and the EC cards title their own rows "— Nebraska statewide" from their geography input; these six never did)
    for (const badge of ['ED-2', 'ED-4', 'UP-1', 'CV-1', 'CV-2', 'CV-3', 'CL-2']) {
      const c = await runCard(badge);
      expect(c.querySelector('[data-scope-counts]')).toBeNull();
      expect(rowsOf(c).filter((r) => /— Nebraska statewide/.test(r))).toEqual([]);
    }
  });
});
