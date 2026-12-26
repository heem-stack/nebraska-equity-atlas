/**
 * Round 9: labels (F1), the GW-2 geography note (F2), the place search (F4), DM-5 for a place (F5) and GW-4 (typed benchmarks).
 * The mount passes the three legacy county files the page passes (the loader does): with `countyData={[]}` the empty indicator ids of the
 * education county file were never present, which hid the F2 bug.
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
import { findRawIdText } from './support/table-checks';
import { resetGeoShardCache } from '@/lib/analyze-geo-shard';
import { resetPlaceOptionsCache } from '@/lib/analyze-places';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = process.cwd();
const DATA = path.join(ROOT, 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const data = readJson('canonical_extended_allrace.json');
const toolData = readJson('analyze_tools_data.json');
const countyData = [
  ...readJson('geo_indicators_acs_allrace_county.json'),
  ...readJson('geo_indicators_education_allrace_county.json'),
  ...readJson('geo_indicators_health_allrace_county.json'),
];
const crosswalk = readJson('geo_crosswalk.json') as Array<{ geography_id: string; geography_type: string; name: string }>;

jest.setTimeout(120000);
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

const fetched: string[] = [];
function installFetch() {
  fetched.length = 0;
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    const u = decodeURIComponent(url);
    fetched.push(u);
    const gs = geoShardBody(u);
    if (gs !== undefined) return { ok: true, status: 200, json: async () => gs };
    const m = /geo_shards\/(state|county|place)\/([^/]+)\.json/.exec(u);
    if (m) return { ok: true, status: 200, json: async () => readJson(`geo_shards/${m[1]}/${m[2]}.json`) };
    if (/geo_crosswalk\.json/.test(u)) return { ok: true, status: 200, json: async () => crosswalk };
    if (/rei_scores/.test(u)) return { ok: true, status: 200, json: async () => readJson('rei_scores.json') };
    return { ok: true, status: 200, json: async () => ({}) };
  });
}

let container: HTMLDivElement;
let root: Root;

async function mount(defaultDomain = 'all') {
  resetGeoShardCache();
  resetPlaceOptionsCache();
  installFetch();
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
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

const banner = (id: string) => container.querySelector<HTMLSelectElement>(`#${id}`)!;
const cards = () => Array.from(container.querySelectorAll<HTMLElement>('.az-card'));
const card = (badge: string) => cards().find((c) => c.querySelector('.az-num')?.textContent?.startsWith(badge))!;
async function run(badge: string): Promise<HTMLElement> {
  const c = card(badge);
  expect(c).toBeTruthy();
  await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
  return c.querySelector<HTMLElement>('.az-output')!;
}
const spaced = (el: Element) => el.innerHTML.replace(/<\/(span|div|tr|td|th|li|p|summary|details)>/g, ' </$1>').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
const focus = async (race: string) => { await act(async () => { setSelect(banner('az-banner-focus-race'), race); }); };
const geography = async (id: string) => { await act(async () => { setSelect(banner('az-banner-geo'), id); }); await flush(); await flush(); };
const counts = (el: Element) => {
  const m = /(\d+) for (.+?) · (\d+) not published · (\d+) statewide-only/.exec(el.querySelector('[data-scope-counts]')?.textContent ?? '');
  return m ? { local: Number(m[1]), place: m[2], missing: Number(m[3]), state: Number(m[4]) } : null;
};
const note = (el: Element) => el.querySelector<HTMLElement>('[data-geography-note]')!;

afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  root = undefined as unknown as Root;
  container = undefined as unknown as HTMLDivElement;
});

const DOUGLAS = '31055', CHERRY = '31031';

describe('R9 F1 GW-2 for a county or city names every series with a reader label', () => {
  for (const [name, gid] of [['Douglas County', DOUGLAS], ['Cherry County', CHERRY], ['Omaha', 'City:Omaha']] as const) {
    it(`${name}: no raw or humanised id anywhere in the card (table, counts line, note)`, async () => {
      await mount();
      await geography(gid);
      const out = await run('GW-2');
      expect(findRawIdText(spaced(out))).toEqual([]);
      expect(spaced(out)).not.toMatch(/Acs5/);
    });
  }

  it('Douglas County: the unemployment row reads "Unemployment Rate (ACS 2020–2024)"', async () => {
    await mount();
    await geography(DOUGLAS);
    const out = await run('GW-2');
    expect(spaced(out)).toContain('Unemployment Rate (ACS 2020–2024)');
    expect(note(out).textContent).toContain('Unemployment Rate (%)');
  });
});

describe('R9 F2 the GW-2 geography note lists real inputs and classifies them', () => {
  it('Douglas County: the 6 series of the county are "for Douglas", none is "not published", the rest are statewide-only', async () => {
    await mount();
    await geography(DOUGLAS);
    const out = await run('GW-2');
    const c = counts(out)!;
    expect(c).toMatchObject({ local: 6, place: 'Douglas County, NE', missing: 0 });
    expect(c.state).toBeGreaterThan(10);
    const n = note(out).textContent!;
    expect(n).not.toMatch(/Not published for Douglas/);
    expect(n).toMatch(/Nebraska statewide \(no county or city series exists for these inputs\)/);
    // the table rows are the 6 county series
    const rows = Array.from(out.querySelectorAll('tbody tr'));
    expect(rows).toHaveLength(6);
  });

  it('a long list shows at most 6 names, then "and N more" that opens the rest', async () => {
    await mount();
    await geography(DOUGLAS);
    const out = await run('GW-2');
    const c = counts(out)!;
    const details = note(out).querySelector('details.az-more')!;
    expect(details).toBeTruthy();
    expect(details.querySelector('summary')!.textContent).toBe(`and ${c.state - 6} more`);
    // the names behind "and N more" are all still in the page
    expect(details.textContent!.length).toBeGreaterThan(50);
  });

  it('Cherry County: every county series is "not published" for Black, by its proper name; the legacy duplicates are not listed', async () => {
    await mount();
    await geography(CHERRY);
    const out = await run('GW-2');
    const c = counts(out)!;
    expect(c).toMatchObject({ local: 0, place: 'Cherry County, NE' });
    expect(c.missing).toBeGreaterThanOrEqual(6);
    const n = note(out).textContent!;
    expect(n).toMatch(/Not published for Cherry County, NE: [^.]*Poverty Rate \(%\)/);
    expect(n).toMatch(/Unemployment Rate \(%\)/);
    // a superseded 2019–2023 single-release series is covered by the current series' row: not a separate "not published"
    const notPub = /Not published for Cherry County, NE: (.*?) \(the place has this series/.exec(n)![1];
    expect(notPub).not.toMatch(/Black alone vs White alone/);
    expect(notPub).not.toMatch(/\(2023 fresh\)/);
    // the table says so instead of "try a different domain"
    expect(spaced(out)).toMatch(/No Black value is published for Cherry County, NE in this domain/);
  });

  it('Omaha: 6 for Omaha, none not published, statewide-only inputs named in the note', async () => {
    await mount();
    await geography('City:Omaha');
    const out = await run('GW-2');
    expect(counts(out)).toMatchObject({ local: 6, place: 'Omaha, NE', missing: 0 });
    expect(counts(out)!.state).toBeGreaterThan(10);
  });

  it('Nebraska statewide: no counts line, no county names', async () => {
    await mount();
    const out = await run('GW-2');
    expect(counts(out)).toBeNull();
    expect(spaced(out)).toContain('Geography: Nebraska statewide');
  });
});

describe('R9 every card, at four geographies, prints no raw indicator id', () => {
  for (const [name, gid] of [['Nebraska', 'NE'], ['Douglas County', DOUGLAS], ['Cherry County', CHERRY], ['Omaha', 'City:Omaha']] as const) {
    it(`${name}: all cards`, async () => {
      await mount();
      if (gid !== 'NE') await geography(gid);
      const bad: string[] = [];
      for (const c of cards()) {
        const btn = c.querySelector<HTMLButtonElement>('button.az-run');
        if (!btn || btn.disabled) continue;
        const badge = c.querySelector('.az-num')?.textContent ?? '?';
        await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        const out = c.querySelector('.az-output');
        const hits = out ? findRawIdText(spaced(out)) : [];
        if (hits.length) bad.push(`${badge}: ${hits.slice(0, 3).join(' | ')}`);
      }
      expect(bad).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// F4: the place search
// ---------------------------------------------------------------------------------------------------------------------------------
function setInput(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const placeInput = () => container.querySelector<HTMLInputElement>('.az-place-search input')!;
const options = () => Array.from(container.querySelectorAll<HTMLElement>('.az-place-search [role="option"]'));
async function typePlace(q: string) {
  await act(async () => { placeInput().focus(); });
  await flush();
  await act(async () => { setInput(placeInput(), q); });
  await flush();
}
async function pickPlace(q: string, name: string) {
  await typePlace(q);
  const opt = options().find((o) => o.textContent === name);
  expect(opt).toBeTruthy();
  await act(async () => { opt!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
  await flush();
  await flush();
}
const placeShardFetches = () => fetched.filter((u) => /geo_shards\/place\//.test(u)).sort();
// A place's shard is its core file plus the overflow parts the level's manifest (geo_shards/place-parts.json) names for it (Omaha: .economy, .health,
// .education), so "loads only that shard" means exactly those files and nothing of any other place.
const placeParts = (readJson('geo_shards/place-parts.json') as { parts?: Array<{ key: string; file?: string; ids?: string[] }> }).parts ?? [];
const ownPlaceShards = (id: string) => [
  `/data/geo_shards/place/${id}.json`,
  ...placeParts.filter((p) => !p.ids || p.ids.includes(id)).map((p) => `/data/geo_shards/${(p.file ?? `place/{id}.${p.key}.json`).replace(/^\/+/, '').replace(/\{id\}/g, id)}`),
].sort();

describe('R9 F4 the geography search offers every place that has a shard', () => {
  it('the select keeps its short list (Nebraska, 93 counties, 10 cities); 622 plain options are never rendered', async () => {
    await mount();
    expect(banner('az-banner-geo').querySelectorAll('option').length).toBeLessThan(110);
    expect(container.querySelectorAll('[role="option"]').length).toBeLessThanOrEqual(8);
  });

  it('before first use the status line is empty (not "Loading places…")', async () => {
    await mount();
    expect(container.querySelector('.az-place-status')!.textContent).toBe('');
  });

  it('the list of places is fetched on first use, not at page load', async () => {
    await mount();
    expect(fetched.some((u) => /geo_crosswalk/.test(u))).toBe(false);
    await typePlace('arch');
    expect(fetched.filter((u) => /geo_crosswalk/.test(u))).toHaveLength(1);
  });

  it('typing "arch" lists Archer in the proper casing (its empty twin "Archer CDP" was merged into it), at most 8 options', async () => {
    await mount();
    await typePlace('arch');
    const names = options().map((o) => o.textContent);
    expect(names).toEqual(expect.arrayContaining(['Archer, NE']));
    expect(names).not.toContain('Archer CDP, NE');
    expect(names.length).toBeLessThanOrEqual(8);
    expect(placeInput().getAttribute('role')).toBe('combobox');
    expect(placeInput().getAttribute('aria-expanded')).toBe('true');
  });

  it('says so when nothing matches', async () => {
    await mount();
    await typePlace('zzzzqq');
    expect(options()).toHaveLength(0);
    expect(container.querySelector('.az-place-status')!.textContent).toMatch(/No place matches/);
  });

  it('the arrow keys and Enter pick a place', async () => {
    await mount();
    await typePlace('mccook');
    await act(async () => { placeInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await flush(); await flush();
    expect(banner('az-banner-geo').value).toBe('city_mccook');
  });

  it('a failed list shows a message and the next use retries', async () => {
    await mount();
    const ok = (global as unknown as { fetch: jest.Mock }).fetch;
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }));
    await act(async () => { placeInput().focus(); });
    await flush(); await flush();
    expect(container.querySelector('.az-place-status')!.textContent).toMatch(/Could not load the list of places/);
    (global as unknown as { fetch: unknown }).fetch = ok;
    await act(async () => { placeInput().blur(); placeInput().focus(); });
    await flush(); await flush();
    expect(container.querySelector('.az-place-status')!.textContent).not.toMatch(/Could not load/);
  });

  it('Archer CDP: selecting it loads only that shard; every figure is "not published", none is a Nebraska number', async () => {
    await mount();
    await pickPlace('archer', 'Archer, NE');
    expect(banner('az-banner-geo').value).toBe('city_archer');
    expect(banner('az-banner-geo').selectedOptions[0].textContent).toBe('Archer, NE');
    expect(placeShardFetches()).toEqual(ownPlaceShards('city_archer'));
    const cfw = await run('CFW-1');
    const t = spaced(cfw);
    expect(t).toMatch(/Not published for Archer, NE/i);
    expect(t).not.toMatch(/Poverty Rate — Black\s*\d/);
    expect(t).not.toMatch(/Uninsured Rate — Black\s*\d/);
    expect(counts(cfw)).toMatchObject({ local: 0, place: 'Archer, NE' });
    expect(counts(cfw)!.missing).toBeGreaterThanOrEqual(2);
    const dm5 = spaced(await run('DM-5'));
    expect(dm5).toContain("Archer's Black population"); // the place is now named Archer (its CDP class is in the noun: "of the CDP")
    expect(dm5).toMatch(/not published for Black in Archer/);
    expect(dm5).not.toMatch(/Nebraska's Black population/);
    expect(findRawIdText(t + dm5)).toEqual([]);
  });

  it('Archer CDP GW-2: no row is published, so each county / city series is "not published for Archer CDP" and the card still names the place', async () => {
    await mount();
    await pickPlace('archer', 'Archer, NE');
    const out = await run('GW-2');
    const c = counts(out)!;
    expect(c).toMatchObject({ local: 0, place: 'Archer, NE' });
    expect(c.missing).toBeGreaterThanOrEqual(5);
    const t = spaced(out);
    expect(t).toMatch(/No Black value is published for Archer, NE in this domain/);
    expect(t).toMatch(/Not published for Archer, NE: [^.]*Poverty Rate \(%\)/);
    expect(t).not.toMatch(/published for Nebraska statewide in this domain/);
    expect(findRawIdText(t)).toEqual([]);
  });

  it('after a place is picked the status line does not claim "No place matches" for the picked name', async () => {
    await mount();
    await pickPlace('archer', 'Archer, NE');
    expect(container.querySelector('.az-place-status')!.textContent).not.toMatch(/No place matches/);
    expect(placeInput().value).toBe('Archer, NE');
  });

  it('Omaha: picking it in the search is the same selection as the select\'s Omaha', async () => {
    await mount();
    await pickPlace('omaha', 'Omaha, NE');
    expect(banner('az-banner-geo').value).toBe('City:Omaha');
    expect(placeShardFetches()).toEqual(ownPlaceShards('city_omaha'));
    expect(placeShardFetches().length).toBeGreaterThan(1); // Omaha has overflow parts: the core alone is not its data
    const t = spaced(await run('CFW-1'));
    expect(t).toContain('Geography: Omaha, NE (local estimates)');
  });

  it('McCook: a town that is not in the select; its own shard, its own name', async () => {
    await mount();
    await pickPlace('mccook', 'McCook, NE');
    expect(banner('az-banner-geo').value).toBe('city_mccook');
    expect(placeShardFetches()).toEqual(ownPlaceShards('city_mccook'));
    const out = await run('GW-2');
    const c = counts(out)!;
    expect(c.place).toBe('McCook, NE');
    expect(c.local + c.missing).toBeGreaterThan(0);
    // the note names McCook, never another place, as the place of the figures
    expect(spaced(out)).not.toMatch(/Geography: (Douglas|Lancaster|Omaha|Lincoln)/);
    expect(note(out).textContent).toMatch(/^Geography: McCook, NE/);
    expect(findRawIdText(spaced(out))).toEqual([]);
  });

  it('the shard is loaded when the place is selected, and only that one', async () => {
    await mount();
    expect(placeShardFetches()).toEqual([]);
    await pickPlace('hastings', 'Hastings, NE');
    expect(placeShardFetches()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// F5: DM-5 names the place
// ---------------------------------------------------------------------------------------------------------------------------------
import { buildLocalPopulation } from '@/lib/analyze-geo-shard';
import type { GeoShard } from '@/lib/geo-shard';
import { geoShardBody, mergedShard, stubEmptyPlace } from './helpers/geo-shard-serve';

// Archer used to be two places: the real one and an empty twin ("Archer CDP", every cell suppressed). The twin was merged into Archer, which now has its own data, so the
// "place with no published value" scenario these tests prove (a card says "Not published for <group> in <place>" and never stands a Nebraska figure in) is served as a fixture.
stubEmptyPlace('city_archer', 'City:Archer', 'Archer');
const sharePct = (level: string, key: string, race: string) => {
  const p = buildLocalPopulation(mergedShard<GeoShard>(level, key))!;
  return (p.byRace[race] / p.total) * 100;
};

describe('R9 F5 DM-5 for a county or city names the place and uses the place\'s population share', () => {
  it('Douglas County: "Douglas County\'s Black population (10.6% of the county, ACS 2020–2024)", not Nebraska\'s', async () => {
    await mount();
    await geography(DOUGLAS);
    const t = spaced(await run('DM-5'));
    const pct = sharePct('county', DOUGLAS, 'black').toFixed(1);
    expect(t).toContain(`Douglas County's Black population (${pct}% of the county, ACS 2020–2024) shows measurable disparities`);
    expect(t).not.toMatch(/Nebraska's Black population/);
    expect(t).toMatch(/Black residents of Douglas County experience a poverty rate of 29\.0%/);
    expect(t).not.toMatch(/4\.8% of the state/);
  });

  it('Omaha: the city\'s own share', async () => {
    await mount();
    await geography('City:Omaha');
    const t = spaced(await run('DM-5'));
    expect(t).toContain(`Omaha's Black population (${sharePct('place', 'city_omaha', 'black').toFixed(1)}% of the city, ACS 2020–2024) shows measurable disparities`);
  });

  it('a place whose group count is not published says the share is statewide-only', async () => {
    await mount();
    await geography('31005'); // Arthur County: no Black residents counted
    const t = spaced(await run('DM-5'));
    expect(t).toMatch(/Arthur County's Black population \(its share of the county is not published in the atlas; statewide, Black Nebraskans are 4\.8% of the state\)/);
    expect(t).not.toMatch(/Nebraska's Black population/);
  });

  it('the AIAN focus group uses the AIAN count of the place', async () => {
    await mount();
    await geography(DOUGLAS);
    await focus('aian');
    const t = spaced(await run('DM-5'));
    expect(t).toContain(`Douglas County's AIAN population (${sharePct('county', DOUGLAS, 'aian').toFixed(1)}% of the county`);
  });

  it('Nebraska statewide keeps "Nebraska\'s Black population (4.8% of the state)"', async () => {
    await mount();
    const t = spaced(await run('DM-5'));
    expect(t).toMatch(/Nebraska's Black population \(4\.8% of the state\) shows measurable disparities/);
    expect(t).toMatch(/Black Nebraskans experience a poverty rate of 26\.6%/);
  });

  it('the counts line counts the place\'s population among its inputs (poverty, income, homeownership, population)', async () => {
    await mount();
    await geography(DOUGLAS);
    const out = await run('DM-5');
    expect(counts(out)).toMatchObject({ local: 4, missing: 0, state: 0 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// GW-4: no typed benchmarks
// ---------------------------------------------------------------------------------------------------------------------------------
describe('R9 GW-4 shows no typed cost, wage or overhead benchmark', () => {
  const TYPED = /4,200|7,800|22–28|18–22|1,200–\$3,500|7,500 per|850–\$1,400|125–200|1,800–\$3,200|25–40\/hr|200–350|15–20%|de minimis/;
  for (const type of ['Workforce Development', 'Housing', 'Health', 'Education']) {
    it(`${type}: says the atlas holds no program cost benchmarks and prints none`, async () => {
      await mount('grants');
      const sel = card('GW-4').querySelector<HTMLSelectElement>('select')!;
      await act(async () => { setSelect(sel, type); });
      const t = spaced(await run('GW-4'));
      expect(t).not.toMatch(TYPED);
      expect(t).toContain(`Program cost benchmarks (${type}): not available in the atlas`);
      expect(t).toMatch(/NLIHC 2026: Nebraska 2BR housing wage = \$\d+\.\d{2}\/hr/);
    });
  }

  it('Black focus: "Black Nebraskans, unemployment rate 5.0% (1.9x the White rate)", never "face 5.0% Black unemployment"', async () => {
    await mount('grants');
    const t = spaced(await run('GW-4'));
    expect(t).not.toMatch(/face .* Black unemployment/);
    expect(t).toMatch(/Target population: Black Nebraskans, unemployment rate 5\.0% \(\d\.\dx the White rate\) — [^.]*EPI/);
    expect(t).toMatch(/Wage reference from the atlas: median earnings of workers 16\+ are \$[\d,]+, compared with \$[\d,]+ for White/);
  });

  it('Douglas County: the wage reference is the county\'s own median earnings', async () => {
    await mount('grants');
    await geography(DOUGLAS);
    const t = spaced(await run('GW-4'));
    expect(t).toContain('$32,138, compared with $54,236 for White');
  });

  it('a group with no published earnings says so instead of printing a figure', async () => {
    await mount('grants');
    await geography(CHERRY);
    const t = spaced(await run('GW-4'));
    // Round 13 (L2): the line names the place, like every other card (it said "in this geography")
    expect(t).toMatch(/Median earnings of workers 16\+ are not published for Black in Cherry County, NE/);
  });
});

describe('R9 every card at a searched place prints no raw indicator id', () => {
  for (const [q, name] of [['archer', 'Archer, NE'], ['mccook', 'McCook, NE']] as const) {
    it(`${name}: all cards`, async () => {
      await mount();
      await pickPlace(q, name);
      const bad: string[] = [];
      for (const c of cards()) {
        const btn = c.querySelector<HTMLButtonElement>('button.az-run');
        if (!btn || btn.disabled) continue;
        const badge = c.querySelector('.az-num')?.textContent ?? '?';
        await act(async () => { btn.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        const out = c.querySelector('.az-output');
        const hits = out ? findRawIdText(spaced(out)) : [];
        if (hits.length) bad.push(`${badge}: ${hits.slice(0, 3).join(' | ')}`);
        // no card may name another place as the place of its figures
        if (out && /Geography: (Douglas|Lancaster|Omaha|Lincoln)/.test(spaced(out))) bad.push(`${badge}: names another place`);
      }
      expect(bad).toEqual([]);
    });
  }
});
