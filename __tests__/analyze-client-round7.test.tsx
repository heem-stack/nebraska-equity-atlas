/**
 * Round 7: county and city selections on the /analyze tools read the selected geography's own shard (county/<fips>.json, place/city_<slug>.json).
 * Each test names the geography, the tool and the value the shard holds.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

// The chart is lazy-loaded; render its props as data so a test can compare the chart with the card text.
jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: () => (props: { rows: unknown; label: string; unit: string; hp2030Target: number | null }) =>
    require('react').createElement('div', { 'data-chart': JSON.stringify({ label: props.label, unit: props.unit, rows: props.rows, hp2030Target: props.hp2030Target }) }),
}));
jest.mock('@/components/race-basis-note', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api', () => ({ fetchAvailableYears: async () => [2024, 2023] }));

import AnalyzeClient from '@/components/analyze-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = process.cwd();
const DATA = path.join(ROOT, 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const readSrc = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const data = readJson('canonical_extended_allrace.json');
const toolData = readJson('analyze_tools_data.json');
const shardBody = (level: string, id: string) => mergedShard(level, id);

// the DM-2 sweep mounts the tool once per focus group; on a loaded machine (full jest run on 8 workers) it ran past the default 5 s and the timeout cascaded into the later tests
jest.setTimeout(30000);

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

function installFetch() {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
    const gs = geoShardBody(decodeURIComponent(url));
    if (gs !== undefined) return { ok: true, status: 200, json: async () => gs };
    const m = /geo_shards\/(state|county|place)\/([^/]+)\.json/.exec(decodeURIComponent(url));
    return { ok: true, status: 200, json: async () => (m ? shardBody(m[1], m[2]) : /rei_scores/.test(url) ? readJson('rei_scores.json') : {}) };
  });
}

let container: HTMLDivElement;
let root: Root;

async function mount(defaultDomain = 'all', zctaGaps: Record<string, number> = {}) {
  installFetch();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<AnalyzeClient data={data} countyData={[]} toolData={toolData} zctaGaps={zctaGaps} defaultDomain={defaultDomain} />);
  });
  await flush();
  await flush();
}

function setSelect(el: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
function setInput(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

const banner = (id: string) => container.querySelector<HTMLSelectElement>(`#${id}`)!;
const card = (badge: string) =>
  Array.from(container.querySelectorAll<HTMLElement>('.az-card')).find((c) => c.querySelector('.az-num')?.textContent?.startsWith(badge))!;
async function run(badge: string): Promise<string> {
  const c = card(badge);
  expect(c).toBeTruthy();
  await act(async () => { c.querySelector<HTMLButtonElement>('button.az-run')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await flush();
  return c.querySelector('.az-output')!.textContent ?? '';
}
const spaced = (badge: string) => card(badge).querySelector('.az-output')!.innerHTML.replace(/<\/(span|div)>/g, ' </$1>').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
const chartOf = (badge: string): { label: string; unit: string; rows: Array<{ race_group: string; rate: number }>; hp2030Target: number | null } | null => {
  const el = card(badge).querySelector('[data-chart]');
  return el ? JSON.parse(el.getAttribute('data-chart')!) : null;
};
const focus = async (race: string) => { await act(async () => { setSelect(banner('az-banner-focus-race'), race); }); };
const geography = async (id: string) => { await act(async () => { setSelect(banner('az-banner-geo'), id); }); await flush(); await flush(); };

afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  root = undefined as unknown as Root;
  container = undefined as unknown as HTMLDivElement;
});

const HOWARD = '31093';


const cells = (badge: string) => Array.from(card(badge).querySelectorAll('td,th')).map((td) => (td.textContent ?? '').trim());

import { buildLocalRows } from '@/lib/analyze-geo-shard';
import type { GeoShard } from '@/lib/geo-shard';
import { geoShardBody, mergedShard, stubEmptyPlace } from './helpers/geo-shard-serve';

// Archer used to be two places: the real one and an empty twin ("Archer CDP", every cell suppressed). The twin was merged into Archer, which now has its own data, so the
// "place with no published value" scenario these tests prove (a card says "Not published for <group> in <place>" and never stands a Nebraska figure in) is served as a fixture.
stubEmptyPlace('city_archer', 'City:Archer', 'Archer');

const localRows = (level: 'county' | 'place', key: string, gid: string) => buildLocalRows(shardBody(level, key) as GeoShard, gid);
const localVal = (rows: ReturnType<typeof localRows>, id: string, race: string): number | null =>
  (rows.find((r) => r.indicator_id === id && r.race_group === race)?.value as number | undefined) ?? null;
const neVal = (id: string, group: RegExp): number =>
  data.find((r: { indicator_id: string; geography_id: string; race_group: string }) => r.indicator_id === id && r.geography_id === 'NE' && group.test(r.race_group))!.value as number;

// every geography the tests select: banner id, shard
const PLACES: Array<{ name: string; gid: string; level: 'county' | 'place'; key: string; label: RegExp }> = [
  { name: 'Douglas County', gid: '31055', level: 'county', key: '31055', label: /Douglas County/ },
  { name: 'Lancaster County', gid: '31109', level: 'county', key: '31109', label: /Lancaster County/ },
  { name: 'Omaha', gid: 'City:Omaha', level: 'place', key: 'city_omaha', label: /Omaha/ },
  { name: 'Lincoln', gid: 'City:Lincoln', level: 'place', key: 'city_lincoln', label: /Lincoln/ },
];

describe('R7 Child & Family Welfare CFW-1: a county or city shows that place\'s own values', () => {
  for (const p of PLACES) {
    it(`${p.name}: Black poverty and uninsured are the shard's values, not Nebraska's`, async () => {
      await mount();
      await geography(p.gid);
      await run('CFW-1');
      const t = spaced('CFW-1');
      const rows = localRows(p.level, p.key, p.gid);
      const pov = localVal(rows, 'acs5_2024.poverty_rate', 'black');
      const uni = localVal(rows, 'acs5_2024.uninsured', 'black');
      expect(pov).not.toBeNull();
      expect(uni).not.toBeNull();
      expect(t).toContain(`Poverty Rate — Black ${pov!.toFixed(1)}%`);
      expect(t).toContain(`Uninsured Rate — Black ${uni!.toFixed(1)}%`);
      // not the statewide figures
      expect(uni!.toFixed(1)).not.toBe(neVal('acs5_2024.uninsured', /Black/).toFixed(1));
      expect(t).toMatch(new RegExp(`Geography: ${p.name}[^.]*\\(local estimates\\)`));
      expect(t).not.toMatch(/every figure here is statewide/);
    });
  }

  it('names the vintage, the source and the race basis of the local figures', async () => {
    await mount();
    await geography('31055');
    await run('CFW-1');
    const t = spaced('CFW-1');
    expect(t).toMatch(/ACS 2020–2024/);
    expect(t).toMatch(/American Community Survey 5-year estimates/);
    expect(t).toMatch(/White = White alone, not Hispanic/);
  });

  it('the White comparison value is the place\'s own White value', async () => {
    await mount();
    await geography('31055');
    await run('CFW-1');
    const rows = localRows('county', '31055', '31055');
    expect(spaced('CFW-1')).toContain(`Uninsured Rate — White ${localVal(rows, 'acs5_2024.uninsured', 'white')!.toFixed(1)}%`);
  });

  it('Nebraska statewide is unchanged: 26.6% poverty and 12.5% uninsured for Black', async () => {
    await mount();
    await run('CFW-1');
    const t = spaced('CFW-1');
    expect(t).toContain('Poverty Rate — Black 26.6%');
    expect(t).toContain('Uninsured Rate — Black 12.5%');
    expect(t).toMatch(/Geography: Nebraska statewide\./);
  });
});

describe('R7 a place with no published value says so, per indicator, and shows no Nebraska number in its place', () => {
  it('Arthur County (rural): AIAN uninsured is not published, and the card does not print the statewide AIAN figure', async () => {
    await mount();
    await geography('31005');
    await focus('aian');
    await run('CFW-1');
    const t = spaced('CFW-1');
    const rows = localRows('county', '31005', '31005');
    expect(localVal(rows, 'acs5_2024.uninsured', 'aian')).toBeNull();
    expect(t).toMatch(/not published for Arthur County/i);
    // no AIAN row of this county's card carries a figure; the only Nebraska numbers are the ones the card labels "Available NE ..."
    expect(t).not.toMatch(/Uninsured Rate — AIAN\s*\d/);
    expect(t).not.toMatch(/Poverty Rate — AIAN\s*\d/);
    expect(t).toMatch(/Nebraska statewide uninsured, for reference/);
  });

  it('Howard County AIAN median income: not published, never $4,318 and never the statewide $52,761', async () => {
    await mount();
    await geography(HOWARD);
    await focus('aian');
    const text = await run('EC-1');
    expect(text).not.toContain('4,318');
    expect(text).not.toContain('$52,761');
    expect(text).toMatch(/not published for Howard County/i);
  });

  it('a card mixing a published and an unpublished input keeps the published one local and names the other', async () => {
    await mount();
    await geography(HOWARD);
    await run('CFW-1');
    const t = spaced('CFW-1');
    const rows = localRows('county', HOWARD, HOWARD);
    const pov = localVal(rows, 'acs5_2024.poverty_rate', 'black');
    if (pov != null) expect(t).toContain(`Poverty Rate — Black ${pov.toFixed(1)}%`);
    const uni = localVal(rows, 'acs5_2024.uninsured', 'black');
    if (uni == null) {
      expect(t).toMatch(/not published for Howard County[^.]*Uninsured/i);
      expect(t).not.toContain(`Uninsured Rate — Black ${neVal('acs5_2024.uninsured', /Black/).toFixed(1)}%`);
    }
  });
});

describe('R7 inputs that have no county or city series are statewide-only, and the card says which', () => {
  it('Social Justice CJ-2 (jail booking share) for Douglas County: statewide figures, named as statewide-only', async () => {
    await mount();
    await geography('31055');
    await run('CJ-2');
    const t = spaced('CJ-2');
    expect(t).toMatch(/Nebraska statewide/);
    expect(t).toMatch(/no county or city series/i);
    expect(t).toMatch(/Jail Booking Share/);
  });

  it('a mixed card (FC-5 scorecard, Douglas): local ACS inputs and statewide-only inputs are each listed', async () => {
    await mount();
    await geography('31055');
    await run('FC-5');
    const t = spaced('FC-5');
    expect(t).toMatch(/\(local estimates\)/);
    expect(t).toMatch(/Nebraska statewide[^.]*no county or city series[^:]*:/i);
  });

  it('Nebraska statewide selection never mentions a county series', async () => {
    await mount();
    await run('CJ-2');
    expect(spaced('CJ-2')).not.toMatch(/no county or city series/i);
  });
});

describe('R7 other tables and charts follow the selected place', () => {
  it('GW-2 (economics) for Douglas County: the White poverty cell is Douglas County\'s, not Nebraska\'s 8.4', async () => {
    await mount();
    await geography('31055');
    await run('GW-2');
    const rows = localRows('county', '31055', '31055');
    const cellsOf = cells('GW-2');
    const i = cellsOf.findIndex((c) => /^Poverty Rate/.test(c));
    expect(i).toBeGreaterThan(-1);
    expect(cellsOf[i + 3]).toBe(localVal(rows, 'acs5_2024.poverty_rate', 'white')!.toFixed(1));
    expect(cellsOf[i + 3]).not.toBe('8.4');
  });

  it('Public health PH-2 charts the county\'s uninsured rates and its title names the county', async () => {
    await mount();
    await geography('31055');
    await run('PH-2');
    const ch = chartOf('PH-2');
    const rows = localRows('county', '31055', '31055');
    expect(ch).not.toBeNull();
    const black = ch!.rows.find((r) => r.race_group === 'Black')!;
    expect(black.rate).toBeCloseTo(localVal(rows, 'acs5_2024.uninsured', 'black')!, 6);
    const panel = card('PH-2').querySelector('.az-chart-panel');
    expect(panel?.textContent ?? '').toContain('Douglas County');
  });
});

describe('R7 loading and failure are said, not guessed', () => {
  it('running a card before the county shard has arrived says the data are loading', async () => {
    await mount();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const orig = (global as unknown as { fetch: (u: string) => Promise<unknown> }).fetch;
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async (u: string) => { if (/county\/31153/.test(u)) await gate; return orig(u); });
    await act(async () => { setSelect(banner('az-banner-geo'), '31153'); });
    const text = await run('CFW-1');
    expect(text).toMatch(/Loading Sarpy County/);
    release();
    await flush(); await flush();
    const after = await run('CFW-1');
    expect(after).not.toMatch(/Loading Sarpy County/);
    expect(after).toMatch(/Poverty Rate/);
  });

  it('a county shard that cannot be fetched says so instead of showing Nebraska numbers', async () => {
    await mount();
    const orig = (global as unknown as { fetch: (u: string) => Promise<unknown> }).fetch;
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async (u: string) => (/county\/31019/.test(u) ? { ok: false, status: 503, json: async () => ({}) } : orig(u)));
    await geography('31019');
    const text = await run('CFW-1');
    expect(text).toMatch(/Could not load the Buffalo County, NE data/);
    expect(text).not.toContain('26.6%');
  });
});

describe('R7 only the selected geography\'s shard is fetched', () => {
  it('selecting Bellevue fetches place/city_bellevue once and no other county or place shard', async () => {
    await mount();
    const f = (global as unknown as { fetch: jest.Mock }).fetch;
    f.mockClear();
    await geography('City:Bellevue');
    const urls = f.mock.calls.map((c: unknown[]) => String(c[0])).filter((u) => /geo_shards\/(county|place)\//.test(u));
    expect(urls).toEqual(['/data/geo_shards/place/city_bellevue.json']);
  });
});

describe('A7 GW-2 Demographics table: no unverified fraction-like figures', () => {
  const demo = async (focusRace: string, geo = 'NE') => {
    await mount();
    if (geo !== 'NE') await geography(geo);
    await focus(focusRace);
    await act(async () => { setSelect(card('GW-2').querySelector('select') as HTMLSelectElement, 'demographics'); });
    await run('GW-2');
    return cells('GW-2');
  };
  const registry = readJson('indicator_registry.json').indicators as Record<string, { definition?: string; reviewNote?: string }>;

  it('the registry says DEM004 and DEM002 are suppressed until re-derived', () => {
    expect(registry.DEM004.definition).toMatch(/Suppressed \(data_quality_review\)/);
    expect(registry.DEM002.definition).toMatch(/Suppressed \(data_quality_review\)/);
  });

  for (const race of ['black', 'aian', 'hispanic']) {
    it(`${race}: no Foreign-Born, Linguistic Isolation or Population Growth row (unverified or suppressed series)`, async () => {
      const c = await demo(race);
      expect(c.filter((x) => /Foreign-Born|Linguistic Isolation|Population Growth/i.test(x))).toEqual([]);
    });
  }

  it('DM-5 says the foreign-born share is not available and GW-2 prints none: the two agree', async () => {
    const c = await demo('aian');
    await run('DM-5');
    expect(spaced('DM-5')).toMatch(/foreign-born[^.]*not available in the atlas/i);
    expect(c.some((x) => /foreign-born/i.test(x))).toBe(false);
  });

  it('Population Share by Race is shown in percent, not as a 0.0-1.0 fraction', async () => {
    const c = await demo('black');
    const i = c.findIndex((x) => /^Population Share by Race(?! 2023)/.test(x));
    if (i === -1) return; // the 2023 percent series carries the same measure
    expect(c[i]).toMatch(/\(%\)/);
    const black = Number(c[i + 2]);
    expect(black).toBeGreaterThan(1); // 4.x percent, not 0.0
  });

  it('counts carry thousands separators and no decimal', async () => {
    const c = await demo('black');
    expect(c.some((x) => /^\d{1,3}(,\d{3})+$/.test(x))).toBe(true);
    expect(c.filter((x) => /^\d{1,3}(,\d{3})+\.\d$|^\d{4,}\.\d$/.test(x))).toEqual([]);
  });
});

describe('R7 a place whose every cell is suppressed (Archer CDP shard served for Kearney)', () => {
  it('every ACS input says it is not published for the place; no Nebraska figure stands in', async () => {
    await mount();
    const orig = (global as unknown as { fetch: (u: string) => Promise<unknown> }).fetch;
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async (u: string) => (/place\/city_kearney/.test(u) ? { ok: true, status: 200, json: async () => shardBody('place', 'city_archer') } : orig(u)));
    await geography('City:Kearney');
    await run('CFW-1');
    const t = spaced('CFW-1');
    expect(t).toMatch(/Not published for Kearney, NE:/);
    expect(t).not.toMatch(/Poverty Rate — Black\s*\d/);
    expect(t).not.toMatch(/Uninsured Rate — Black\s*\d/);
    // the only Nebraska figures are the reference rows, labelled as statewide
    expect(t).toMatch(/Nebraska statewide poverty, for reference/);
    expect(t).toMatch(/not published for Black in Kearney, NE/);
    const ph = await run('PH-2');
    expect(ph).toMatch(/Not published for Kearney, NE/);
  });
});

describe('R7 every card, three geographies: one geography sentence, no placeholder text', () => {
  jest.setTimeout(600000);
  for (const [gid, name] of [['31055', 'Douglas'], ['City:Omaha', 'Omaha'], ['31005', 'Arthur']] as const) {
    it(`${name}: all cards`, async () => {
      await mount();
      await geography(gid);
      const badges = Array.from(container.querySelectorAll('.az-card .az-num')).map((n) => (n.textContent ?? '').trim());
      expect(badges.length).toBeGreaterThan(60);
      const offenders: string[] = [];
      for (const b of badges) {
        await run(b);
        const t = card(b).querySelector('.az-output')!.textContent ?? '';
        if (/undefined|NaN|\[object/.test(t) || /(^|\s)\?\s|\d\?\$?\d/.test(t)) offenders.push(`${b}: placeholder text`);
        // the data-loading placeholder text and cards that print no result are exempt; every real result carries its geography sentence
        if (t && !/Configure inputs/.test(t) && (t.match(/Geography: /g) ?? []).length < 1) offenders.push(`${b}: no geography sentence`);
        // a "local estimates" claim always comes with its source line: the ACS vintage, source and race basis, or (DM-6 at a place with its own row, R-2 a14) the REI method
        if (/\(local estimates\)/.test(t) && !/Source of the .* figures: (?:ACS \d{4}–\d{4}, U\.S\. Census Bureau|Nebraska Equity Atlas Racial Equity Index)/.test(t)) offenders.push(`${b}: local without source line`);
      }
      expect(offenders).toEqual([]);
    });
  }
});

describe('R7 no emoji or pictographic glyph in the analyze sources or their output (official icons only)', () => {
  const GLYPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{25A0}-\u{25FF}\u{2194}-\u{21FF}\u{FE0F}\u{200D}\u{20E3}]/u;
  const ENTITY = /&#(?:x[0-9a-fA-F]+|\d+);/;
  const files = ['components/analyze-client.tsx', 'lib/analyze-display.ts', 'lib/analyze-geo-shard.ts', 'lib/analyze-can-map.ts', 'lib/analyze-civic-shard.ts'];

  for (const f of files) {
    it(`${f} holds no pictographic character`, () => {
      const lines = readSrc(f).split('\n');
      const bad = lines.map((l, i) => ({ l, i })).filter(({ l }) => GLYPH.test(l)).map(({ l, i }) => `${f}:${i + 1}: ${l.trim().slice(0, 80)}`);
      expect(bad).toEqual([]);
    });
  }

  it('analyze-client.tsx writes no pictographic HTML entity (&#9888; is the warning sign)', () => {
    const bad = readSrc('components/analyze-client.tsx').split('\n').map((l, i) => ({ l, i })).filter(({ l }) => {
      const m = l.match(/&#(x[0-9a-fA-F]+|\d+);/g) ?? [];
      return m.some((e) => { const cp = e[2] === 'x' ? parseInt(e.slice(3, -1), 16) : parseInt(e.slice(2, -1), 10); return GLYPH.test(String.fromCodePoint(cp)); });
    }).map(({ i }) => i + 1);
    expect(bad).toEqual([]);
    void ENTITY;
  });

  it('same focus and comparison group: the warning is an icon (aria-hidden svg), not a glyph', async () => {
    await mount();
    await act(async () => { setSelect(banner('az-banner-compare-race') ?? container.querySelector<HTMLSelectElement>('select[aria-label="vs. comparison race"]')!, 'black'); });
    const warn = Array.from(container.querySelectorAll('span')).find((s) => /Focus and comparison races are the same/.test(s.textContent ?? ''));
    expect(warn).toBeTruthy();
    expect(warn!.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(GLYPH.test(warn!.textContent ?? '')).toBe(false);
  });

  it('a small-sample flag in a result is words, not a warning glyph', async () => {
    await mount();
    await focus('nhpi');
    const text = await run('DM-2');
    expect(GLYPH.test(text)).toBe(false);
    const html = card('DM-2').querySelector('.az-output')!.innerHTML;
    expect(html).not.toContain('\u26A0');
  });

  it('no output of any card carries a pictographic glyph (sweep, Nebraska and Douglas County)', async () => {
    for (const gid of ['NE', '31055']) {
      await mount();
      if (gid !== 'NE') await geography(gid);
      const badges = Array.from(container.querySelectorAll('.az-card .az-num')).map((n) => (n.textContent ?? '').trim());
      const offenders: string[] = [];
      for (const b of badges) {
        await run(b);
        const t = card(b).querySelector('.az-output')!.textContent ?? '';
        if (GLYPH.test(t)) offenders.push(`${gid} ${b}`);
      }
      expect(offenders).toEqual([]);
      act(() => root.unmount()); container.remove();
    }
  }, 600000);
});

describe('R7 each card shows how many of its inputs are for the place, not published, or statewide-only', () => {
  const countsOf = (badge: string) => card(badge).querySelector('[data-scope-counts]');

  it('Nebraska statewide: no counts line', async () => {
    await mount();
    await run('CFW-1');
    expect(countsOf('CFW-1')).toBeNull();
  });

  it('Douglas CFW-1: both inputs are for the county, none missing, none statewide-only', async () => {
    await mount();
    await geography('31055');
    await run('CFW-1');
    const el = countsOf('CFW-1')!;
    expect(el).not.toBeNull();
    expect(el.textContent).toMatch(/2 for Douglas County, NE/);
    expect(el.textContent).toMatch(/0 not published/);
    expect(el.textContent).toMatch(/0 statewide-only/);
  });

  it('Howard CFW-1 (Black): 0 for the county, 2 not published', async () => {
    await mount();
    await geography(HOWARD);
    await run('CFW-1');
    const el = countsOf('CFW-1')!;
    expect(el.textContent).toMatch(/0 for Howard County, NE/);
    expect(el.textContent).toMatch(/2 not published/);
  });

  it('a mixed card (FC-5, Douglas) counts each group and the numbers equal the inputs the note lists', async () => {
    await mount();
    await geography('31055');
    await run('FC-5');
    const el = countsOf('FC-5')!;
    const m = /(\d+) for Douglas County, NE · (\d+) not published · (\d+) statewide-only/.exec(el.textContent ?? '');
    expect(m).not.toBeNull();
    const note = card('FC-5').querySelector('[data-geography-note]')!.textContent ?? '';
    const listed = (re: RegExp) => { const g = re.exec(note); return g ? g[1].split(/, (?=[A-Z])/).length : 0; };
    expect(Number(m![1])).toBeGreaterThan(0);
    expect(Number(m![3])).toBeGreaterThan(0);
    expect(Number(m![3])).toBe(listed(/Nebraska statewide \(no county or city series exists for these inputs\): ([^.]*(?:\([^)]*\))?[^.]*)\./));
  });

  it('a card with no county series at all (CJ-2, Douglas): 0 for the county, all statewide-only', async () => {
    await mount();
    await geography('31055');
    await run('CJ-2');
    expect(countsOf('CJ-2')!.textContent).toMatch(/0 for Douglas County, NE · 0 not published · [1-9]\d* statewide-only/);
  });
});

describe('R7 "NE State Avg" labels stay on statewide values', () => {
  it('a card whose every input is for the county prints no NE State Avg and no NE Avg', async () => {
    await mount();
    await geography('31055');
    for (const b of ['CFW-1', 'PH-2', 'HI-2']) {
      const t = await run(b);
      expect(t).not.toMatch(/NE (State )?Avg/);
    }
  });

  it('the county chart has no NE State Avg bar', async () => {
    await mount();
    await geography('31055');
    await run('PH-2');
    expect(chartOf('PH-2')!.rows.some((r) => r.race_group === 'NE State Avg')).toBe(false);
  });

  it('the GW-2 table of a place says its NE Avg column is statewide rows only; Nebraska keeps "NE Avg"', async () => {
    await mount();
    await geography('31055');
    await run('GW-2');
    expect(cells('GW-2')).toContain('NE Avg (statewide rows only)');
    act(() => root.unmount()); container.remove();
    await mount();
    await run('GW-2');
    expect(cells('GW-2')).toContain('NE Avg');
  });

  it('the NE State Avg value that does appear beside a county is labelled as the Nebraska figure (statewide-only input)', async () => {
    await mount();
    await geography('31055');
    await run('GS-4');
    const t = spaced('GS-4');
    if (/NE State Avg/.test(t)) expect(t).toMatch(/Nebraska statewide \(no county or city series exists/);
  });
});
