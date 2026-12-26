/**
 * Renders ResultsClient against a fixture county shard to pin two display guarantees on the real page:
 *  - a zero reference value produces no rate ratio anywhere (table, gap cards, forest plot): no Infinity, NaN or
 *    "x" multiple for it, and it never appears among the biggest-gap cards;
 *  - a suppressed cell keeps its raw value in the data but that number is never written to the page (text,
 *    attributes, tooltips, labels).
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

import ResultsClient from '@/components/results-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();

const cell = (id: string, label: string, race: string, value: number, extra: Record<string, unknown> = {}) => ({
  indicator_id: id, indicator: label, domain: 'economics', unit: 'percent_0_100',
  race_group: race, value, year: 2022, geography_id: '31005', geography_level: 'county', ...extra,
});
const FIXTURE = encodeShard({ level: 'county', id: '31005', gid: '31005' }, [
  // a normal gap: Black 31 against an average of 10 (a real, large ratio, so the gap cards are not empty)
  // published margins of error (the reliability standard needs them for a race-specific county ratio to be shown at all)
  cell('smoking_prevalence', 'Zz Ordinary Rate', 'all', 10, { moe: 0.5 }), cell('smoking_prevalence', 'Zz Ordinary Rate', 'white', 9, { moe: 1.2 }), cell('smoking_prevalence', 'Zz Ordinary Rate', 'black', 31, { moe: 3 }),
  // zero reference: the Nebraska-average and White cells are 0, Black is 6
  cell('zz_zero_ref_rate', 'Zz Zero Reference Rate', 'all', 0), cell('zz_zero_ref_rate', 'Zz Zero Reference Rate', 'white', 0), cell('zz_zero_ref_rate', 'Zz Zero Reference Rate', 'black', 6),
  // suppressed Black cell that still carries a raw value in the data
  cell('zz_hidden_rate', 'Zz Hidden Rate', 'all', 11.2), cell('zz_hidden_rate', 'Zz Hidden Rate', 'white', 12.5),
  cell('zz_hidden_rate', 'Zz Hidden Rate', 'black', 77.7, { suppressed: true, suppression_reason: 'low_n' }),
  // F97-style: Black cell is a raw 0 kept with suppression reason high_moe (pipeline suppresses a 0% with a wide margin)
  cell('zz_f97_rate', 'Zz Wide Margin Rate', 'all', 10), cell('zz_f97_rate', 'Zz Wide Margin Rate', 'white', 9),
  cell('zz_f97_rate', 'Zz Wide Margin Rate', 'black', 0, { suppressed: true, suppression_reason: 'high_moe', moe: 16.98 }),
]);
const SHARD_INDEX = { levels: { county: { '31005': { rows: 12 } } } };

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => SHARD_INDEX };
    if (u === '/data/geo_shards/county/31005.json') return { ok: true, status: 200, json: async () => FIXTURE };
    if (u.startsWith('/data/geo_shards/')) return notFound;
    const file = path.join(ROOT, u);
    if (!fs.existsSync(file)) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
});

describe('fixture county: zero reference and suppressed values', () => {
  let container: HTMLElement;
  let root: Root;
  let htmlBeforeSearch = '';
  let textBeforeSearch = '';
  beforeAll(async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<ResultsClient geo="31005" geoType="county" geos={undefined} races={[]} domains={[]} fundingProgram="" />);
    });
    const deadline = Date.now() + 120_000;
    while (!container.querySelector('#results-headline') && Date.now() < deadline) {
      await act(async () => { await new Promise(r => setTimeout(r, 500)); });
    }
    await act(async () => { await new Promise(r => setTimeout(r, 800)); });
    htmlBeforeSearch = container.innerHTML;
    textBeforeSearch = (container.textContent ?? '').replace(/\s+/g, ' ');
    // the table pages at 20 rows: narrow it to the fixture indicators
    const inp = container.querySelector('input[placeholder*="Search indicators"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(inp, 'Zz'); inp.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { await new Promise(r => setTimeout(r, 800)); });
  }, 150_000);
  afterAll(() => { act(() => root.unmount()); container.remove(); });

  const rowText = (label: string) =>
    Array.from(container.querySelectorAll('tbody tr')).map(r => (r.textContent ?? '').replace(/\s+/g, ' ')).find(t => t.includes(label)) ?? '';

  test('the fixture rows reach the page', () => {
    expect(rowText('Zz Ordinary Rate')).not.toBe('');
    expect(rowText('Zz Zero Reference Rate')).not.toBe('');
    expect(rowText('Zz Hidden Rate')).not.toBe('');
  });

  test('a zero reference gets no ratio: the row shows its values but no multiple, Infinity or NaN', () => {
    const t = rowText('Zz Zero Reference Rate');
    expect(t).toMatch(/6\.0%/);
    expect(t).not.toMatch(/Infinity|NaN|undefined/);
    expect(t).not.toMatch(/\d\.\d{1,2}\s?[x×]/);
  });

  test('a zero reference never reaches the biggest-gap cards or any chart label', () => {
    // the ordinary 3.10x gap is a real card; the zero-reference indicator is not one
    const cards = textBeforeSearch.slice(textBeforeSearch.indexOf('Biggest gaps'), textBeforeSearch.indexOf('Compare'));
    expect(cards).toMatch(/Zz Ordinary Rate/);
    expect(cards).not.toMatch(/Zz Zero Reference Rate/);
    expect(textBeforeSearch).not.toMatch(/Infinity|NaN/);
    expect(htmlBeforeSearch).not.toMatch(/Infinity|>NaN</);
    expect(container.innerHTML).not.toMatch(/Infinity|>NaN</);
  });

  test('a suppressed cell never writes its raw value to the page, in text or in any attribute', () => {
    expect(htmlBeforeSearch).not.toMatch(/77\.7/);
    expect(container.innerHTML).not.toMatch(/77\.7/);
    // the unsuppressed neighbours of the same row are shown
    const t = rowText('Zz Hidden Rate');
    expect(t).toMatch(/12\.5%/);
    expect(t).toMatch(/11\.2%/);
    // and the suppressed cell shows its reason glyph instead of a number
    expect(t).toMatch(/†/);
  });

  test('an F97-style row (raw 0 kept, suppressed high_moe) never reaches a cell, a gap card, the forest plot or a ratio', async () => {
    const t = rowText('Zz Wide Margin Rate');
    expect(t).toMatch(/10\.0%/);
    expect(t).toMatch(/9\.0%/);
    expect(t).toMatch(/†/);
    // Black's cell is the suppression glyph, not "0.0%", and the row has no ratio
    expect(t).not.toMatch(/\b0\.0%/);
    expect(t).not.toMatch(/\d\.\d{1,2}\s?[x×]|Infinity|NaN/);
    // not among the biggest-gap cards
    const cards = textBeforeSearch.slice(textBeforeSearch.indexOf('Biggest gaps'), textBeforeSearch.indexOf('Compare'));
    expect(cards).not.toMatch(/Zz Wide Margin Rate/);
    // forest plot: the indicator is not plotted
    const btn = Array.from(container.querySelectorAll('button')).find(b => /forest plot/i.test(b.textContent ?? ''));
    expect(btn).toBeTruthy();
    await act(async () => { btn!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await act(async () => { await new Promise(r => setTimeout(r, 400)); });
    // (the plot lists the ordinary Black gap as its control; White's own valid 0.90x entry for this indicator may appear)
    expect(container.textContent).toMatch(/Black\s*—\s*Zz Ordinary Rate/);
    expect(container.textContent).not.toMatch(/Black\s*—\s*Zz Wide Margin Rate/);
    expect(container.innerHTML).not.toMatch(/Infinity|NaN/);
  });
});
