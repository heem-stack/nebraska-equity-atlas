/**
 * /results table: RES-4 (keyboard sorting), RES-5 (th scope), RES-6 (non-comparable note) and the label rules:
 * R1 no indicator label is ever cut off (the Forest Plot used to slice labels to 20/28 characters + "…"),
 * R2 the same indicator across years / measures shows once (the Forest Plot used to plot every year of it).
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { encodeShard } from '@/lib/geo-shard';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/data-registry', () => ({
  __esModule: true,
  ADDITIONAL_DATA_FILES: [{ url: '/data/zz_fixture_source_file.json', domain: 'economics', shard: true }],
}));

import ResultsClient, { wrapLabel, comparabilityNote, qualifyDuplicateLabels } from '@/components/results-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();

const LONG = 'Zz Residents Without Reliable Broadband Internet Subscription At Home Per Household Headed By Someone Over Sixty Five';
const MEASURE_TWO = 'Zz Two Measures Indicator';

type R = { id: string; label: string; unit: string; year: number; race: string; value: number; measure?: string };
const rows: object[] = [];
const add = (r: R) => rows.push({
  indicator_id: r.id, indicator: r.label, domain: 'economics', unit: r.unit, race_group: r.race, value: r.value,
  year: r.year, geography_id: '31', geography_level: 'state', ...(r.measure ? { measure: r.measure } : {}),
});
// the same long-labelled indicator in three years (black gap grows each year)
for (const [year, black] of [[2020, 20], [2021, 25], [2022, 30]] as const) {
  for (const [race, value] of [['all', 10], ['white', 9], ['black', black]] as const) add({ id: 'zz_long', label: LONG, unit: 'percent_0_100', year, race, value });
}
// a plain one-year rate
for (const [race, value] of [['all', 10], ['white', 9], ['black', 14]] as const) add({ id: 'zz_plain', label: 'Zz Plain Rate', unit: 'percent_0_100', year: 2022, race, value });
// a headcount (never comparable across races)
for (const [race, value] of [['all', 500], ['white', 400], ['black', 60]] as const) add({ id: 'zz_count', label: 'Zz Petitions Count', unit: 'count', year: 2022, race, value, measure: 'petitions_filed' });
// one indicator with two measures, two years each
for (const year of [2021, 2022]) {
  for (const [m, black] of [['measure_a', 40], ['measure_b', 15]] as const) {
    for (const [race, value] of [['all', 10], ['white', 10], ['black', black]] as const) add({ id: 'zz_two', label: MEASURE_TWO, unit: 'percent_0_100', year, race, value, measure: m });
  }
}
const FIXTURE = encodeShard({ level: 'state', id: '31', gid: 'NE' }, rows as never);
const SHARD_INDEX = { levels: { state: { '31': { rows: rows.length } } } };

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => SHARD_INDEX };
    if (u === '/data/geo_shards/state/31.json') return { ok: true, status: 200, json: async () => FIXTURE };
    if (u.startsWith('/data/geo_shards/') || /geo_indicators_|canonical_|equity_gap_|county_equity_index/.test(u)) return notFound;
    const file = path.join(ROOT, u);
    if (!fs.existsSync(file)) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
});

const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
};
const btn = (c: ParentNode, re: RegExp) =>
  Array.from(c.querySelectorAll('button')).find(b => re.test(b.textContent ?? '')) as HTMLButtonElement | undefined;

describe('wrapLabel', () => {
  test('wraps at word boundaries, loses no text, never ends a line with an ellipsis', () => {
    const lines = wrapLabel(LONG, 40);
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.join(' ')).toBe(LONG);
    for (const l of lines) { expect(l.length).toBeLessThanOrEqual(40); expect(l.endsWith('…')).toBe(false); }
  });
  test('a short label is one line, unchanged', () => {
    expect(wrapLabel('Poverty rate', 40)).toEqual(['Poverty rate']);
  });
  test('a single over-long word is split rather than cut', () => {
    const word = 'x'.repeat(95);
    const lines = wrapLabel(word, 40);
    expect(lines.join('')).toBe(word);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(40);
  });
});

describe('qualifyDuplicateLabels', () => {
  const it = (label: string, qualifier: string, race = 'Black') => ({ label: `${race} — ${label}`, race, qualifier });
  test('two different indicators with the same label are told apart by their source, as the table does', () => {
    const out = qualifyDuplicateLabels([it('Unemployment rate', 'BLS LAUS, 2025'), it('Unemployment rate', 'ACS 5-year, 2024'), it('Poverty rate', 'ACS 5-year, 2024')]);
    expect(out.map(o => o.label)).toEqual([
      'Black — Unemployment rate (BLS LAUS, 2025)',
      'Black — Unemployment rate (ACS 5-year, 2024)',
      'Black — Poverty rate',
    ]);
  });
  test('the same label for different races is not a duplicate; a duplicate with no source is left alone', () => {
    expect(qualifyDuplicateLabels([it('Poverty rate', 'S', 'Black'), it('Poverty rate', 'S', 'White')]).map(o => o.label)).toEqual(['Black — Poverty rate', 'White — Poverty rate']);
    expect(qualifyDuplicateLabels([it('X', ''), it('X', '')]).map(o => o.label)).toEqual(['Black — X', 'Black — X']);
  });
});

describe('comparabilityNote (RES-6)', () => {
  test('a headcount measure gets the note; a rate does not', () => {
    expect(comparabilityNote({ measure: 'petitions_filed', indicator_id: 'x', notComparable: false, isComposition: false })).toMatch(/not comparable across races/i);
    expect(comparabilityNote({ measure: 'rate', indicator_id: 'x', notComparable: false, isComposition: false })).toBeNull();
  });
  test('a registry-flagged indicator gets the note; a share-of-total composition does not (it has its own "n/a" explanation)', () => {
    expect(comparabilityNote({ measure: 'm', indicator_id: 'x', notComparable: true, isComposition: false })).toMatch(/not comparable across races/i);
    expect(comparabilityNote({ measure: 'm', indicator_id: 'x', notComparable: true, isComposition: true })).toBeNull();
  });
});

describe('statewide results table', () => {
  let container: HTMLElement;
  let root: Root;
  beforeAll(async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<ResultsClient geo="NE" geoType="state" geos={undefined} races={[]} domains={[]} fundingProgram="" />);
    });
    const deadline = Date.now() + 120_000;
    while (!container.querySelector('table tbody tr') && Date.now() < deadline) {
      await act(async () => { await new Promise(r => setTimeout(r, 300)); });
    }
    await click(btn(container, /^Show statistics$/)); // every optional column header too
  }, 150_000);
  afterAll(() => { act(() => root.unmount()); container.remove(); });

  test('RES-5: every column header in the table has scope="col"', () => {
    const ths = Array.from(container.querySelectorAll('table[aria-label^="Equity indicators"] thead th'));
    expect(ths.length).toBeGreaterThanOrEqual(11);
    expect(ths.filter(t => t.getAttribute('scope') !== 'col').map(t => t.textContent)).toEqual([]);
  });

  test('RES-4: Indicator, Domain and Rate Ratio each hold a real, focusable button and keep aria-sort on the th', () => {
    for (const name of [/^Indicator/, /^Domain/, /^Rate Ratio/]) {
      const th = Array.from(container.querySelectorAll('table[aria-label^="Equity indicators"] thead th')).find(t => name.test(t.textContent ?? ''));
      expect(th).toBeTruthy();
      const b = th!.querySelector('button');
      expect(b).not.toBeNull();
      expect(b!.getAttribute('type')).toBe('button');
      expect(b!.tabIndex).toBeGreaterThanOrEqual(0);
      expect(th!.getAttribute('aria-sort')).toMatch(/^(none|ascending|descending)$/);
      expect(th!.hasAttribute('onclick')).toBe(false);
    }
  });

  test('RES-4: activating a sort button re-sorts, updates aria-sort, and keeps keyboard focus on that same button', async () => {
    const th = () => Array.from(container.querySelectorAll('table[aria-label^="Equity indicators"] thead th')).find(t => /^Indicator/.test(t.textContent ?? ''))!;
    const before = th().querySelector('button') as HTMLButtonElement;
    before.focus();
    expect(document.activeElement).toBe(before);
    await click(before); // what Enter / Space does on a native button
    expect(th().getAttribute('aria-sort')).toBe('descending'); // first activation of a new key: SortKey default direction is descending
    const after = th().querySelector('button') as HTMLButtonElement;
    expect(after).toBe(before); // same DOM node: the header is not re-created on every render
    expect(document.activeElement).toBe(after);
    await click(after);
    expect(th().getAttribute('aria-sort')).toBe('ascending');
  });

  test('RES-6: the headcount row says counts are not comparable across races; the rate rows do not', () => {
    const rowOf = (re: RegExp) => Array.from(container.querySelectorAll('table tbody tr.rc-row')).find(r => re.test(r.textContent ?? ''));
    expect(rowOf(/Zz Petitions Count/)?.textContent).toMatch(/not comparable across races/i);
    expect(rowOf(/Zz Plain Rate/)?.textContent).not.toMatch(/not comparable across races/i);
  });

  test('R2: a three-year indicator is ONE table row with a "3 yrs" control; two measures x two years is one row too', () => {
    const body = Array.from(container.querySelectorAll('table tbody tr.rc-row'));
    const long = body.filter(r => (r.textContent ?? '').includes(LONG));
    expect(long).toHaveLength(1);
    expect(long[0].textContent).toMatch(/3 yrs/);
    expect(body.filter(r => (r.textContent ?? '').includes(MEASURE_TWO))).toHaveLength(1);
  });

  test('RES-4: on small screens the visually-hidden header is revealed while a sort button has keyboard focus, with a ring that has 3:1 contrast', () => {
    const css = Array.from(document.querySelectorAll('style')).map(st => st.textContent ?? '').join('\n');
    expect(css).toMatch(/\.rc-table thead:focus-within/);
    expect(css).toMatch(/button\.rc-sort:focus-visible\s*\{[^}]*#005EA2/);
  });

  test('R1: the label box wraps even an unbroken run of text (white-space normal, overflow-wrap anywhere) so it never forces a sideways scroll at 375 px', () => {
    const span = Array.from(container.querySelectorAll('table tbody td.rc-indicator > span')).find(c => (c.textContent ?? '').includes('Zz Residents')) as HTMLElement;
    expect(span).toBeTruthy();
    expect(span.style.whiteSpace).toBe('normal');
    expect(span.style.overflowWrap).toBe('anywhere');
  });

  test('R1: the full indicator label is in the table cell, not shortened', () => {
    const cell = Array.from(container.querySelectorAll('table tbody td.rc-indicator')).find(c => (c.textContent ?? '').includes('Zz Residents'));
    expect(cell?.textContent).toContain(LONG);
    expect(cell?.textContent).not.toContain('…');
  });

  describe('Forest Plot', () => {
    let items: string[];
    beforeAll(async () => {
      await click(btn(container, /^Forest Plot$/));
      const svg = container.querySelector('svg[aria-label^="Forest plot"]');
      expect(svg).not.toBeNull();
      // one entry per <text>; a wrapped label is several <tspan> lines
      items = Array.from(svg!.querySelectorAll('text')).map(t => {
        const spans = Array.from(t.querySelectorAll('tspan')).map(s => s.textContent ?? '');
        return (spans.length ? spans.join(' ') : t.textContent ?? '').trim();
      });
    });

    test('R1: the long label appears in full, and nothing in the plot is cut with an ellipsis', () => {
      expect(items.some(t => t.includes(`Black — ${LONG}`))).toBe(true);
      expect(items.filter(t => t.includes('…'))).toEqual([]);
    });

    test('R2: the three years of the long indicator are ONE entry per race, and it carries its latest-year ratio (30/10)', () => {
      const entries = items.filter(t => t.includes(LONG));
      expect(entries.filter(t => t.startsWith('Black —'))).toHaveLength(1);
      expect(entries.filter(t => t.startsWith('White —'))).toHaveLength(1);
      expect(entries).toHaveLength(2); // Black and White, one each: not 3 years x 2 groups
      expect(items).toContain('3.00×');
      expect(items).not.toContain('2.00×'); // 2020's ratio must not be plotted as a separate entry
      expect(items).not.toContain('2.50×'); // nor 2021's
    });

    test('R2: an indicator with two measures is plotted once (its widest gap), not once per measure and year', () => {
      const entries = items.filter(t => t.includes(MEASURE_TWO));
      expect(entries.filter(t => t.startsWith('Black —'))).toHaveLength(1);
      expect(entries).toHaveLength(2); // Black and White, one each: not 2 measures x 2 years x 2 groups
      expect(items).toContain('4.00×'); // measure_a 40/10, latest year
    });

    test('RES-6: a headcount indicator is not plotted at all', () => {
      expect(items.filter(t => t.includes('Zz Petitions Count'))).toEqual([]);
    });
  });
});
