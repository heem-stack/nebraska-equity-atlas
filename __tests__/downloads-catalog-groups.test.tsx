/**
 * R1 / R2 for /downloads and /legislation (user requirement 2026-12-21): "it is 0 helpful if indicator labels can not be read in
 * full" and "same indicators need to be grouped by year (no long list of same indicators)".
 *
 *  R2  the catalog was one table row per listed SERIES (1,385) although only 1,284 distinct names exist: "Poverty rate" alone
 *      was ten rows. It is now one row per indicator with its years / vintages as chips inside; the export still covers every
 *      series of the indicators listed, and a Years control lets the user pick all years, the latest year, or a range.
 *  R1  no label is cut with an ellipsis or clipped by nowrap; labels wrap.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import DownloadsClient, {
  applyYearSelection,
  clampYearRange,
  groupCatalog,
  groupYearSpan,
  seriesYears,
  variantChipLabels,
  yearOptionsFor,
  yearShare,
  type CatalogGroup,
} from '@/components/downloads-client';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.join(__dirname, '..');
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'downloads_meta.json'), 'utf8').replace(/^\uFEFF/, ''));
const SERIES = (meta.indicators as Array<{ id: string; domain: string; name?: string; vintage?: string; data_year?: number; rowCount: number; canonical_domain?: string }>);
const canon = (i: { domain: string; canonical_domain?: string }) => i.canonical_domain ?? i.domain;

describe('R2: groupCatalog', () => {
  const groups = groupCatalog(SERIES as never);

  test('every listed series is in exactly one group', () => {
    const keys = groups.flatMap((g) => g.variants.map((v) => `${v.domain}|${v.id}`));
    expect(keys).toHaveLength(SERIES.length);
    expect(new Set(keys).size).toBe(SERIES.length);
  });

  test('there are fewer rows than series, and one group per (canonical domain, indicator label)', () => {
    expect(groups.length).toBeLessThan(SERIES.length);
    const seen = new Set<string>();
    for (const g of groups) {
      const k = `${g.domain}|${g.key}`;
      expect(seen.has(k)).toBe(false);
      seen.add(k);
      for (const v of g.variants) expect(canon(v)).toBe(g.domain);
    }
  });

  test('a group never mixes canonical domains, so the domain filter keeps working', () => {
    for (const g of groups) expect(new Set(g.variants.map(canon)).size).toBe(1);
  });

  test('labels are full: never end in an ellipsis, never a raw id', () => {
    for (const g of groups) {
      expect(g.label.trim().length).toBeGreaterThan(0);
      expect(g.label).not.toMatch(/[…]$|\.\.\.$/);
      expect(g.label).not.toMatch(/^[a-z0-9]+(_[a-z0-9]+)+$/);
    }
  });

  test('variants are sorted latest year first and the default is the latest', () => {
    for (const g of groups) {
      const latest = g.variants.map((v) => seriesYears(v).max ?? -1);
      expect([...latest].sort((a, b) => b - a)).toEqual(latest);
      expect(g.defaultId).toBe(`${g.variants[0].domain}|${g.variants[0].id}`);
    }
  });

  test('chip labels are unique inside a group so no two years look the same', () => {
    for (const g of groups.filter((x) => x.variants.length > 1)) {
      const labels = Object.values(variantChipLabels(g));
      expect(new Set(labels).size).toBe(labels.length);
      for (const l of labels) { expect(l).not.toMatch(/\uFFFD/); expect(l).not.toMatch(/…$/); }
    }
  });

  test('a known repeated indicator is one group: all the "Poverty rate" series of one domain share a row', () => {
    const series = SERIES.filter((s) => (s.name ?? '').toLowerCase() === 'poverty rate' && canon(s) === 'economics');
    expect(series.length).toBeGreaterThan(3);
    const holders = groups.filter((g) => g.variants.some((v) => series.some((s) => s.id === v.id && s.domain === v.domain)));
    expect(holders).toHaveLength(1);
    expect(holders[0].label).toBe('Poverty rate');
    expect(holders[0].variants.length).toBeGreaterThanOrEqual(series.length);
  });
});

describe('seriesYears', () => {
  test.each([
    [{ vintage: '2009-2024', data_year: 2024 }, [2009, 2024]],
    [{ vintage: 'ACS 5-Year 2017\uFFFD2021' }, [2017, 2021]],
    [{ vintage: '2023' }, [2023, 2023]],
    [{ vintage: 'Nebraska Equity Atlas' }, [null, null]],
    [{ vintage: '2019-2024', data_year: 2024 }, [2019, 2024]],
    [{}, [null, null]],
  ])('%j -> %j', (i, want) => {
    const y = seriesYears(i as never);
    expect([y.min, y.max]).toEqual(want);
  });
});

type Row = Parameters<typeof applyYearSelection>[0][number];
const mk = (indicator_id: string, geography_id: string, race_group: string, year: number, measure = ''): Row =>
  ({ indicator_id, indicator_name: indicator_id, domain: 'economics', geography_id, race_group, value: 1, year, measure, unit: 'count', suppressed: false, suppression_reason: '' });

describe('R2: the download still lets the user choose years', () => {
  const rows = [mk('a', '31055', 'All', 2019), mk('a', '31055', 'All', 2023), mk('a', '31055', 'All', 2024), mk('a', '31109', 'All', 2022),
    mk('b', '31055', 'All', 2010), mk('c', '31055', 'All', 0)];
  test('all years keeps every row', () => {
    expect(applyYearSelection(rows, { mode: 'all' })).toEqual(rows);
  });
  test('latest keeps, per series and geography, only the newest year; unknown-year-only series stay', () => {
    const out = applyYearSelection(rows, { mode: 'latest' });
    expect(out.map((r) => `${r.indicator_id}:${r.geography_id}:${r.year}`)).toEqual(['a:31055:2024', 'a:31109:2022', 'b:31055:2010', 'c:31055:0']);
  });
  test('range keeps the years inside it, inclusive, and drops unknown years', () => {
    const out = applyYearSelection(rows, { mode: 'range', from: 2019, to: 2023 });
    expect(out.map((r) => r.year)).toEqual([2019, 2023, 2022]);
  });
  test('yearShare scales a series row estimate to the chosen years', () => {
    const s = { vintage: '2015-2024', rowCount: 1000 } as never;
    expect(yearShare(s, { mode: 'all' })).toBe(1);
    expect(yearShare(s, { mode: 'latest' })).toBeCloseTo(0.1, 5);
    expect(yearShare(s, { mode: 'range', from: 2020, to: 2024 })).toBeCloseTo(0.5, 5);
    expect(yearShare(s, { mode: 'range', from: 2000, to: 2005 })).toBe(0);
    expect(yearShare({ vintage: 'Nebraska Equity Atlas' } as never, { mode: 'latest' })).toBe(1);
  });
  test('yearOptionsFor lists the years the listed series cover, newest first, within a sane window', () => {
    const opts = yearOptionsFor([{ vintage: '2019-2023' }, { vintage: '2024', data_year: 2024 }, { vintage: '1980-2060' }] as never);
    expect(opts[0]).toBe(2030);
    expect(opts).toEqual([...opts].sort((a, b) => b - a));
    expect(opts).toContain(2021);
    expect(opts.every((y) => y >= 1980 && y <= 2030)).toBe(true);
  });
});

describe('Years range stays valid when the catalog filter changes (review finding)', () => {
  test('values outside the offered years snap to the nearest offered year, from <= to', () => {
    const opts = [2015, 2014, 2013, 2012, 2011, 2010];
    expect(clampYearRange(2020, 2024, opts)).toEqual({ from: 2015, to: 2015 });
    expect(clampYearRange(2012, 2024, opts)).toEqual({ from: 2012, to: 2015 });
    expect(clampYearRange(2013, 2014, opts)).toEqual({ from: 2013, to: 2014 });
    expect(clampYearRange(2014, 2011, opts)).toEqual({ from: 2011, to: 2014 }); // swapped
  });
  test('no offered years: the range falls back to the whole window', () => {
    expect(clampYearRange(2020, 2024, [])).toEqual({ from: 2020, to: 2024 });
  });
  test('groupYearSpan uses data_year as well as vintage text', () => {
    expect(groupYearSpan([{ vintage: '', data_year: 2022 }, { vintage: 'ACS 2015-2019' }] as never)).toEqual({ min: 2015, max: 2022 });
    expect(groupYearSpan([{ vintage: 'Nebraska Equity Atlas' }] as never)).toEqual({ min: null, max: null });
  });
});

describe('R1/R2: the catalog table', () => {
  let root: Root | null = null;
  let container: HTMLElement;
  const originalFetch = global.fetch;
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  const rowsEls = () => [...container.querySelectorAll('table[aria-describedby="dl-table-status"] tbody tr')];
  beforeEach(async () => {
    global.fetch = (async (u: RequestInfo | URL) => ({ ok: true, status: 200, json: async () => (String(u).includes('downloads_meta') ? meta : []) })) as unknown as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root!.render(<DownloadsClient />); });
    for (let i = 0; i < 20 && rowsEls().length === 0; i++) await flush();
  });
  afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); global.fetch = originalFetch; });

  const groups = groupCatalog(SERIES as never);

  test('the status line counts indicators (rows) and says how many series they hold', () => {
    const status = container.querySelector('#dl-table-status')!.textContent!;
    expect(status).toContain(`of ${groups.length.toLocaleString()} listed indicators`);
    expect(status).toContain(`${SERIES.length.toLocaleString()} series`);
    expect(status).not.toMatch(/listed series/);
  });

  test('one row per group on the page, in group order', () => {
    const titles = rowsEls().map((r) => r.querySelector('td:first-child > div:first-child')!.textContent);
    expect(titles).toEqual(groups.slice(0, titles.length).map((g) => g.label));
    expect(new Set(titles.map((t, i) => `${t}|${groups[i].domain}`)).size).toBe(titles.length);
  });

  test('a multi-series indicator shows one chip per series, the latest selected, and its details follow the chip', async () => {
    const multi = groups.findIndex((g) => g.variants.length > 1 && groups.indexOf(g) < 50);
    expect(multi).toBeGreaterThanOrEqual(0);
    const g: CatalogGroup = groups[multi];
    const row = rowsEls()[multi];
    const chips = [...row.querySelectorAll('button[data-variant]')] as HTMLButtonElement[];
    expect(chips).toHaveLength(g.variants.length);
    expect(chips[0].getAttribute('aria-pressed')).toBe('true');
    expect(chips.slice(1).every((c) => c.getAttribute('aria-pressed') === 'false')).toBe(true);
    await act(async () => { chips[1].dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const after = [...rowsEls()[multi].querySelectorAll('button[data-variant]')] as HTMLButtonElement[];
    expect(after[1].getAttribute('aria-pressed')).toBe('true');
    expect(after[0].getAttribute('aria-pressed')).toBe('false');
  });

  test('no label in the table is cut: no trailing ellipsis, no nowrap or clipping on cells', () => {
    for (const r of rowsEls()) {
      for (const el of r.querySelectorAll('*')) {
        const st = (el as HTMLElement).style;
        expect(st.whiteSpace).not.toBe('nowrap');
        expect(st.textOverflow).toBe('');
        expect(st.overflow).not.toBe('hidden');
      }
      for (const d of r.querySelectorAll('td:first-child div')) expect((d.textContent ?? '').trim()).not.toMatch(/…$/);
    }
  });

  test('the Years control offers all years, latest year and a range, and drives the download estimate', async () => {
    const sel = container.querySelector('#dl-years') as HTMLSelectElement;
    expect(sel).toBeTruthy();
    expect([...sel.options].map((o) => o.value).slice(0, 3)).toEqual(['all', 'latest', 'range']);
    const btn = () => [...container.querySelectorAll('button')].find((b) => /Download \d/.test(b.textContent ?? ''))!.textContent!;
    const allRows = Number(btn().match(/([\d,]+) rows/)![1].replace(/,/g, ''));
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, 'latest');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const latestRows = Number(btn().match(/([\d,]+) rows/)![1].replace(/,/g, ''));
    expect(latestRows).toBeLessThan(allRows);
    expect(btn()).toMatch(/Download [\d,]+ indicators? \([\d,]+ series\)/);
  });
});

describe('R1: source has no label truncation', () => {
  const dl = fs.readFileSync(path.join(ROOT, 'components', 'downloads-client.tsx'), 'utf8');
  const leg = fs.readFileSync(path.join(ROOT, 'components', 'legislation-client.tsx'), 'utf8');
  const legPage = fs.readFileSync(path.join(ROOT, 'app', 'legislation', 'page.tsx'), 'utf8');
  const dlPage = fs.readFileSync(path.join(ROOT, 'app', 'downloads', 'page.tsx'), 'utf8');
  test.each([['downloads-client', dl], ['legislation-client', leg], ['legislation page', legPage], ['downloads page', dlPage]])('%s: no slice + ellipsis, no text-overflow, no line clamp', (_n, src) => {
    expect(src).not.toMatch(/\.slice\([^)]*\)[^;\n]*\+\s*['"`]…/);
    expect(src).not.toMatch(/\.substring\([^)]*\)[^;\n]*\+\s*['"`]…/);
    expect(src).not.toMatch(/textOverflow|text-overflow|line-clamp|lineClamp|WebkitLineClamp/);
    expect(src).not.toMatch(/function truncate\(/);
  });
});
