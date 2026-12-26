/**
 * Live bug (Douglas County): "some cards are not changing when races are selected".
 * Choosing Asian in the Compare menu left three Black cards in "Biggest gaps" and added two Asian ones.
 *
 * Root cause: the Compare menu only ever ADDED its pick to the list of groups on show (visibleRaces, seeded with Black),
 * and never took the previous pick out. Every panel that reads that list (gap cards, table columns, the "Compare more
 * groups" chips, the Forest Plot) therefore kept showing Black beside the new group. The CSV also hard-coded "Black/State".
 *
 * Rule these tests pin: whatever group(s) the reader has selected is exactly what the cards, table, plot and CSV show.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { encodeShard } from '@/lib/geo-shard';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
// An indicator with no better/worse direction has no gap tier (stat-disparity, results-client pivotRows), and an id the registry does not know is
// 'neutral'. The fixture ids are not registered, so give them a direction like any real adverse-rate indicator.
jest.mock('@/lib/indicator-directions', () => {
  const actual = jest.requireActual('@/lib/indicator-directions');
  return { ...actual, getIndicatorDirection: (id: string) => (/^zz_/.test(id) ? 'lower_better' : actual.getIndicatorDirection(id)) };
});
jest.mock('@/lib/data-registry', () => ({
  __esModule: true,
  ADDITIONAL_DATA_FILES: [{ url: '/data/zz_fixture_source_file.json', domain: 'economics', shard: true }],
}));

import ResultsClient, { buildCsv, type PivotRow } from '@/components/results-client';
import { getRaceLabel } from '@/lib/canonical/race';
import { chooseFocalGroup, focalAfterChips, gapCardGroups, resolveFocalGroup, shownGroups } from '@/lib/results-groups';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();

// Two indicators in which every group has a clear gap against "all" (5%), none of them a composition (sum is not ~100).
const GROUPS: Record<string, { a: number; b: number }> = {
  all: { a: 5, b: 5 }, white: { a: 4, b: 4 }, black: { a: 50, b: 35 }, hispanic: { a: 20, b: 12 }, asian: { a: 12, b: 30 }, aian: { a: 30, b: 8 },
};
const FIXTURE_ROWS = (['a', 'b'] as const).flatMap((k) =>
  Object.entries(GROUPS).map(([race, v]) => ({
    indicator_id: `zz_gap_${k}`, indicator: `Zz Gap ${k.toUpperCase()}`, domain: 'economics', unit: 'percent_0_100', race_group: race,
    value: v[k], year: 2022, geography_id: '31', geography_level: 'state',
  })),
);

function stub() {
  const FIXTURE = encodeShard({ level: 'state', id: '31', gid: 'NE' }, FIXTURE_ROWS as never);
  const INDEX = { levels: { state: { '31': { rows: FIXTURE_ROWS.length } } } };
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => INDEX };
    if (u === '/data/geo_shards/state/31.json') return { ok: true, status: 200, json: async () => FIXTURE };
    if (u.startsWith('/data/geo_shards/') || /geo_indicators_|canonical_|equity_gap_|county_equity_index/.test(u)) return notFound;
    const file = path.join(ROOT, u);
    if (!fs.existsSync(file)) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
}

async function mount() {
  stub();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(<ResultsClient geo="NE" geoType="state" geos={undefined} races={[]} domains={[]} fundingProgram="" />);
  });
  const deadline = Date.now() + 120_000;
  while (!container.querySelector('table tbody tr') && Date.now() < deadline) {
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  }
  return { c: container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

async function compareWith(c: HTMLElement, race: string) {
  const select = Array.from(c.querySelectorAll('select')).find((s) => /^Compare/.test(s.closest('label')?.textContent ?? '')) as HTMLSelectElement;
  expect(select).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    setter.call(select, race);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

const chip = (c: HTMLElement, race: string) =>
  Array.from(c.querySelectorAll('[aria-label="Race group filter"] button')).find((b) => b.textContent === getRaceLabel(race)) as HTMLButtonElement | undefined;

async function toggleChip(c: HTMLElement, race: string) {
  const b = chip(c, race);
  expect(b).toBeTruthy();
  await act(async () => { b!.click(); });
}

/** The group named on each "Biggest gaps" card ("Asian: 30.0%" -> "Asian"). */
function cardGroups(c: HTMLElement): string[] {
  const items = Array.from(c.querySelectorAll('section[aria-labelledby="biggest-gaps-heading"] ol li'));
  return items.map((li) => (li.querySelectorAll('div')[1]?.querySelector('span')?.textContent ?? '').split(':')[0].trim());
}
const tableHeaders = (c: HTMLElement) => Array.from(c.querySelectorAll('table thead th')).map((th) => th.textContent ?? '').join(' | ');
const pressed = (c: HTMLElement, race: string) => chip(c, race)?.getAttribute('aria-pressed');

describe('results: every panel follows the selected group(s)', () => {
  test('default view: the cards are all for Black; picking Asian replaces them, no Black card stays', async () => {
    const m = await mount();
    const black = getRaceLabel('black');
    const asian = getRaceLabel('asian');

    const before = cardGroups(m.c);
    expect(before.length).toBeGreaterThan(0);
    expect(new Set(before)).toEqual(new Set([black]));

    await compareWith(m.c, 'asian');
    const after = cardGroups(m.c);
    expect(after.length).toBeGreaterThan(0);
    expect(new Set(after)).toEqual(new Set([asian]));          // not "3 Black + 2 Asian"
    expect(after.filter((g) => g === black)).toHaveLength(0);

    // the same selection drives the table columns and the chips
    expect(tableHeaders(m.c)).toContain(asian);
    expect(tableHeaders(m.c)).not.toContain(black);
    expect(pressed(m.c, 'asian')).toBe('true');
    expect(pressed(m.c, 'black')).toBe('false');
    m.unmount();
  }, 180_000);

  test('every group in the Compare menu gets cards for that group only, and switching back restores Black', async () => {
    const m = await mount();
    for (const race of ['hispanic', 'aian', 'asian', 'black']) {
      await compareWith(m.c, race);
      const groups = cardGroups(m.c);
      expect(groups.length).toBeGreaterThan(0);
      expect(new Set(groups)).toEqual(new Set([getRaceLabel(race)]));
      expect(groups.length).toBeLessThanOrEqual(5);
    }
    m.unmount();
  }, 180_000);

  test('"Compare more groups": cards cover the selected groups and nothing else; unticking a group removes its cards', async () => {
    const m = await mount();
    await compareWith(m.c, 'asian');
    await toggleChip(m.c, 'hispanic');
    await toggleChip(m.c, 'aian');
    const allowed = new Set([getRaceLabel('asian'), getRaceLabel('hispanic'), getRaceLabel('aian')]);
    const groups = cardGroups(m.c);
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) expect(allowed.has(g)).toBe(true);
    expect(tableHeaders(m.c)).toContain(getRaceLabel('hispanic'));
    expect(tableHeaders(m.c)).toContain(getRaceLabel('aian'));
    expect(tableHeaders(m.c)).not.toContain(getRaceLabel('black'));

    await toggleChip(m.c, 'hispanic');
    await toggleChip(m.c, 'aian');
    expect(new Set(cardGroups(m.c))).toEqual(new Set([getRaceLabel('asian')]));
    // the last comparison group cannot be unticked: the page always compares something
    await toggleChip(m.c, 'asian');
    expect(pressed(m.c, 'asian')).toBe('true');
    m.unmount();
  }, 180_000);

  test('unticking the chip of the group the Compare menu shows moves the menu to a group that is still on show', async () => {
    const m = await mount();
    await toggleChip(m.c, 'asian');                      // Black and Asian both on
    await toggleChip(m.c, 'black');                      // Black off: Asian remains
    const select = Array.from(m.c.querySelectorAll('select')).find((s) => /^Compare/.test(s.closest('label')?.textContent ?? '')) as HTMLSelectElement;
    expect(select.value).toBe('asian');
    expect(new Set(cardGroups(m.c))).toEqual(new Set([getRaceLabel('asian')]));
    m.unmount();
  }, 180_000);

  test('Forest Plot plots only the selected groups', async () => {
    const m = await mount();
    await compareWith(m.c, 'asian');
    const btn = Array.from(m.c.querySelectorAll('button')).find((b) => b.textContent === 'Forest Plot') as HTMLButtonElement;
    await act(async () => { btn.click(); });
    const labels = Array.from(m.c.querySelectorAll('svg[role="img"] text tspan')).map((t) => t.textContent ?? '');
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.some((l) => l.startsWith('Asian'))).toBe(true);
    expect(labels.some((l) => l.startsWith('Black'))).toBe(false);
    m.unmount();
  }, 180_000);
});

describe('results: pure selection rules (lib/results-groups)', () => {
  test('Compare menu swaps the previous pick for the new one and keeps the extra groups', () => {
    expect(chooseFocalGroup(['all', 'white', 'black'], 'black', 'asian')).toEqual(['all', 'white', 'asian']);
    expect(chooseFocalGroup(['all', 'white', 'black', 'aian'], 'black', 'asian')).toEqual(['all', 'white', 'aian', 'asian']);
    expect(chooseFocalGroup(['all', 'white', 'black', 'asian'], 'black', 'asian')).toEqual(['all', 'white', 'asian']);
    expect(chooseFocalGroup(['all', 'white', 'black'], 'black', 'black')).toEqual(['all', 'white', 'black']);
  });
  test('the focal group is one this place has data for', () => {
    expect(resolveFocalGroup('asian', ['all', 'white', 'black', 'asian'])).toBe('asian');
    expect(resolveFocalGroup('aian', ['all', 'white', 'black', 'asian'])).toBe('black');   // no AIAN data here: fall back, never a blank menu
    expect(resolveFocalGroup('aian', ['all', 'white', 'asian'])).toBe('asian');
    expect(resolveFocalGroup('white', ['all', 'white', 'black'])).toBe('black');
    expect(resolveFocalGroup('black', [])).toBe('black');                                   // before the data loads
  });
  test('shown groups keep the focal group and drop groups without data here; cards never take White or the baseline', () => {
    const avail = ['all', 'white', 'black', 'asian'];
    expect(shownGroups(['all', 'white', 'black', 'aian'], 'black', avail)).toEqual(['all', 'white', 'black']);
    expect(shownGroups(['all', 'white'], 'asian', avail)).toEqual(['all', 'white', 'asian']);
    expect(gapCardGroups(['all', 'white', 'black', 'asian'])).toEqual(['black', 'asian']);
  });
  test('after a chip change the menu stays on a group that is still shown', () => {
    expect(focalAfterChips(['all', 'white', 'asian'], 'black')).toBe('asian');
    expect(focalAfterChips(['all', 'white', 'black', 'asian'], 'black')).toBe('black');
    expect(focalAfterChips(['all', 'white'], 'black')).toBe('black');
  });
});

describe('results: Download CSV matches the selection', () => {
  const row = {
    displayLabel: 'Zz Gap A', domain: 'economics', year: 2022, rateRatio: 4.2, gapTier: 'critical',
    groupValues: { all: 5, white: 4, black: 20, asian: 12 }, groupSuppressed: {}, groupSynthetic: {},
  } as unknown as PivotRow;

  test('columns are the groups on show, and the ratio column names the focal and reference groups', () => {
    const csv = buildCsv([row], { races: ['all', 'white', 'asian'], raceA: 'asian', raceB: 'all' });
    const [head, line] = csv.split('\n');
    expect(head).toContain(getRaceLabel('asian'));
    expect(head).not.toContain(getRaceLabel('black'));
    expect(head).not.toMatch(/Black\/State/);
    expect(head).toContain(`${getRaceLabel('asian')}/${getRaceLabel('all')} Rate Ratio`);
    expect(line.split(',').slice(2, 5)).toEqual(['5', '4', '12']);
  });
  test('with no selection given it still exports every group (old behavior)', () => {
    const head = buildCsv([row]).split('\n')[0];
    for (const r of ['black', 'hispanic', 'asian', 'aian']) expect(head).toContain(getRaceLabel(r));
  });
});
