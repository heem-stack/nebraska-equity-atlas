/**
 * /analyze/compare is wired to the geography shards (CMP-1, CMP-1b): all 14 domains, the registry's indicators, five
 * geography levels for A and B, one shard fetch per chosen geography, and honest loading / error / empty states.
 * fetch is served from public/data on disk, so this is the real data, not a fixture.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import CompareDataLoader from '../app/analyze/compare/compare-data-loader';
import { shardToCompareRows, seriesFor, defaultCompareYear, buildCatalog, type CompareRow } from '../lib/compare-data';
import { createRegistry } from '../lib/indicator-registry';
import type { GeoShard } from '../lib/geo-shard';
import { CANONICAL_DOMAINS } from '../lib/data-guards';
import { mergedShard } from './helpers/geo-shard-serve';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.setTimeout(60000);
const DATA = path.join(__dirname, '..', 'public', 'data');
const read = (rel: string) => JSON.parse(fs.readFileSync(path.join(DATA, rel), 'utf8'));
const requested: string[] = [];
let failShards = false;

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url);
    requested.push(u);
    const rel = u.replace(/^\/data\//, '');
    if (failShards && rel.startsWith('geo_shards/') && !rel.endsWith('index.json')) return { ok: false, status: 503, json: async () => { throw new Error('503'); } };
    const file = path.join(DATA, decodeURIComponent(rel));
    if (!u.startsWith('/data/') || !fs.existsSync(file)) return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')) };
  };
});

async function mount(el: React.ReactElement): Promise<{ container: HTMLElement; root: Root }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(el); });
  return { container, root };
}
const settle = (ms = 400) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, label: string, ms = 8000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for: ${label}`);
    await settle(50);
  }
}
const sel = (c: HTMLElement, id: string) => c.querySelector(`#${id}`) as HTMLSelectElement;
async function pick(select: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(select, value); select.dispatchEvent(new Event('change', { bubbles: true })); });
}
const optionValues = (s: HTMLSelectElement) => Array.from(s.options).map((o) => o.value).filter(Boolean);

// the Indicator control is a searchable listbox: open it, read or click its options
const CATALOG = buildCatalog(createRegistry(read('indicator_registry.json')), read('downloads_meta.json').indicators);
const combo = (c: HTMLElement) => c.querySelector('#cmp-indicator') as HTMLInputElement;
const indicatorOptions = (c: HTMLElement) => Array.from(c.querySelectorAll('[role="option"]')) as HTMLElement[];
async function openPicker(c: HTMLElement) { await act(async () => { combo(c).focus(); combo(c).click(); }); }
async function closePicker(c: HTMLElement) { await act(async () => { combo(c).blur(); }); }
async function pickIndicator(c: HTMLElement, registryId: string) {
  const entry = CATALOG.entries.find((e) => e.variants.some((v) => v.ids.includes(registryId)));
  if (!entry) throw new Error(`no catalog entry holds ${registryId}`);
  await openPicker(c);
  const opt = indicatorOptions(c).find((o) => o.getAttribute('data-value') === entry.id);
  if (!opt) throw new Error(`option ${entry.id} not offered`);
  await act(async () => { opt.click(); });
}

// a real indicator that both counties publish for the same year, found from the shards themselves
function findShared(geoA: string, geoB: string, domain: string, unit?: string): { id: string; label: string } {
  const a = shardToCompareRows(mergedShard<GeoShard>('county', geoA));
  const b = shardToCompareRows(mergedShard<GeoShard>('county', geoB));
  const reg = read('indicator_registry.json').indicators as Record<string, { domain: string; unit: string; label: string; supersededBy?: string; hidden?: boolean }>;
  const ids = Array.from(new Set(a.map((r) => r.indicator_id)));
  for (const id of ids) {
    const m = reg[id];
    if (!m || m.domain !== domain || m.supersededBy || m.hidden || (unit && m.unit !== unit)) continue;
    const ra = a.filter((r) => r.indicator_id === id); const rb = b.filter((r) => r.indicator_id === id);
    if (ra.some((r) => r.measure) || rb.some((r) => r.measure)) continue;
    const y = defaultCompareYear(ra, rb, id, '');
    if (y == null) continue;
    const both = (rows: CompareRow[]) => seriesFor(rows, { geoId: rows[0]?.geography_id ?? '', indicatorId: id, measure: '', year: y }).cells.filter((c) => c.race === 'black' || c.race === 'white').length;
    if (both(ra) === 2 && both(rb) === 2) return { id, label: m.label };
  }
  throw new Error(`no shared ${domain} indicator for ${geoA} and ${geoB}`);
}

describe('CompareDataLoader on the real shards', () => {
  let container: HTMLElement; let root: Root;
  beforeAll(async () => {
    ({ container, root } = await mount(<CompareDataLoader />));
    await until(() => optionValues(sel(container, 'cmp-geo-a')).length > 1000, 'geography options');
  });
  afterAll(() => { act(() => root.unmount()); container.remove(); });

  test('the four selects keep their accessible names', () => {
    const labelFor = (id: string) => (container.querySelector(`label[for="${id}"]`)?.textContent ?? '').trim();
    expect(labelFor('cmp-domain')).toBe('Domain');
    expect(labelFor('cmp-indicator')).toBe('Indicator');
    expect(labelFor('cmp-geo-a')).toBe('Geography A');
    expect(labelFor('cmp-geo-b')).toBe('Geography B');
    // Domain, Geography A and B are selects; Indicator is the searchable combobox (an input), so 3 selects + 1 combobox
    expect(container.querySelectorAll('select')).toHaveLength(3);
    expect(combo(container).getAttribute('role')).toBe('combobox');
  });

  test('all 14 canonical domains are offered', () => {
    const values = optionValues(sel(container, 'cmp-domain'));
    expect(CANONICAL_DOMAINS).toHaveLength(14);
    for (const d of CANONICAL_DOMAINS) expect(values).toContain(d);
    expect(new Set(values).size).toBe(values.length);
  });

  test('the indicator list is the registry\'s: one option per indicator, grouped by domain, none twice', async () => {
    await openPicker(container);
    const values = indicatorOptions(container).map((o) => o.getAttribute('data-value'));
    expect(values.length).toBe(CATALOG.entries.length);
    expect(values.length).toBeGreaterThan(400);
    expect(new Set(values).size).toBe(values.length);
    const labels = indicatorOptions(container).map((o) => (o.textContent ?? '').trim());
    expect(new Set(labels).size).toBeGreaterThan(values.length - 40); // a title repeats only across domains
    for (const l of labels) { expect(l).not.toMatch(/…|\.\.\.$/); expect(l).not.toMatch(/_/); }
    expect(container.querySelectorAll('[role="group"]').length).toBeGreaterThanOrEqual(11);
    // the longest title is present in full, not cut
    const longest = CATALOG.entries.reduce((a, b) => (b.label.length > a.label.length ? b : a));
    expect(labels).toContain(longest.label);
    await closePicker(container);
  });

  test('typing in the box narrows the list; years of one indicator are never separate entries', async () => {
    await openPicker(container);
    const input = combo(container);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(input, 'told you have copd'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    const labels = indicatorOptions(container).map((o) => (o.textContent ?? '').trim());
    expect(labels).toEqual(['Ever told you have COPD']); // four question versions (2011, 2012-2018, 2019-2020, 2021-2025), one entry
    await closePicker(container);
  });

  test('Geography A and B each offer statewide, counties, cities, ZIP codes and tracts', () => {
    for (const id of ['cmp-geo-a', 'cmp-geo-b']) {
      const groups = Array.from(sel(container, id).querySelectorAll('optgroup')).map((g) => g.label);
      expect(groups).toEqual(['Statewide', 'Counties', 'Cities and towns', 'ZIP codes (ZCTA)', 'Census tracts']);
      const values = optionValues(sel(container, id));
      for (const v of ['31', '31055', 'city_omaha', '68105', '31001965400']) expect(values).toContain(v);
    }
  });

  test('the legacy county and city files are never requested', () => {
    expect(requested.filter((u) => /geo_indicators_county_allrace|geo_indicators_city\.json/.test(u))).toEqual([]);
    expect(requested).toEqual(expect.arrayContaining(['/data/geo_shards/index.json']));
  });

  test('Release 2: every domain, including the three that had no shard data, offers indicators; nothing says "Results page only"', async () => {
    const labels = Array.from(sel(container, 'cmp-domain').options).map((o) => o.textContent ?? '');
    expect(labels.filter((t) => /Results page only|not available by place/.test(t))).toEqual([]);
    for (const d of ['social_justice', 'child_family_welfare', 'environmental_health']) {
      await pick(sel(container, 'cmp-domain'), d);
      await settle();
      expect(container.textContent).not.toMatch(/not yet available in side-by-side compare|published in whole-state source files/i);
      await openPicker(container);
      expect(indicatorOptions(container).length).toBeGreaterThan(0);
      await closePicker(container);
    }
    await pick(sel(container, 'cmp-domain'), '');
  });

  test('the few indicators that cannot be compared by place are named, with the honest reason, not hidden', async () => {
    await settle();
    expect(container.textContent).toMatch(/more cannot be compared by place/i);
    const details = container.querySelector('details');
    expect(details).not.toBeNull();
    expect(details!.textContent).toMatch(/Which indicators are these\?/);
    expect(details!.querySelectorAll('li').length).toBe(CATALOG.legacyOnly);
    expect(CATALOG.unavailable.length).toBe(CATALOG.legacyOnly);
    expect(CATALOG.legacyOnly).toBeLessThan(40);
  });

  test('two counties: one shard fetch each, two charts, a value table with units and thousands separators', async () => {
    const { id } = findShared('31055', '31109', 'economics', 'usd');
    await pick(sel(container, 'cmp-domain'), 'economics');
    await pickIndicator(container, id);
    const before = requested.length;
    await pick(sel(container, 'cmp-geo-a'), '31055');
    await pick(sel(container, 'cmp-geo-b'), '31109');
    await until(() => container.querySelector('table') != null, 'value table');
    const shardFetches = requested.slice(before).filter((u) => u.startsWith('/data/geo_shards/') && !u.endsWith('index.json') && !u.endsWith('-parts.json') && !/\/\w+\.[a-z_]+\.json$/.test(u)); // cores only: the overflow parts of a split county (31055.economy.json) are fetched too
    expect(shardFetches.sort()).toEqual(['/data/geo_shards/county/31055.json', '/data/geo_shards/county/31109.json']);
    expect(container.querySelectorAll('svg[role="img"], [role="img"] svg').length).toBeGreaterThanOrEqual(2);
    const table = container.querySelector('table')!.textContent ?? '';
    expect(table).toMatch(/\$\d{1,3}(,\d{3})+/);
    expect(table).not.toMatch(/\d{5,}\.\d{2}/); // never 40000.00
    expect(table).not.toMatch(/NaN|undefined|null/);
    expect(container.querySelector('[data-testid="race-basis-note"]')).not.toBeNull();
    // selecting them again does not refetch
    const n = requested.length;
    await pick(sel(container, 'cmp-geo-a'), '31109');
    await pick(sel(container, 'cmp-geo-a'), '31055');
    await settle();
    expect(requested.length).toBe(n);
  });

  test('statewide against a county works (state shard)', async () => {
    const { label } = findShared('31055', '31109', 'economics', 'usd');
    await pick(sel(container, 'cmp-geo-a'), '31');
    await until(() => /Nebraska \(statewide\)/.test(container.querySelector('h2')?.textContent ?? ''), 'statewide heading');
    await until(() => container.querySelector('table') != null, 'table with state');
    expect(requested).toContain('/data/geo_shards/state/31.json');
    expect(container.textContent).toContain(label); // the chosen indicator is written out in full
  }, 20000);

  test('ACS 5-year and 1-year twins are one entry: an Estimate type control and a Year control, not two list rows', async () => {
    await pick(sel(container, 'cmp-domain'), 'economics');
    await pickIndicator(container, 'acs_poverty_rate_v2');
    await pick(sel(container, 'cmp-geo-a'), '31055');
    await pick(sel(container, 'cmp-geo-b'), '31109');
    await until(() => container.querySelector('#cmp-variant') != null && container.querySelector('table') != null, 'estimate control');
    const variant = container.querySelector('#cmp-variant') as HTMLSelectElement;
    expect(Array.from(variant.options).map((o) => o.textContent)).toEqual(['ACS 5-year estimates', 'ACS 1-year estimates']);
    const year = container.querySelector('#cmp-year') as HTMLSelectElement;
    expect(year).not.toBeNull();
    const years = Array.from(year.options).map((o) => o.value);
    expect(years.length).toBeGreaterThan(3);
    expect(years[0]).toBe(year.value); // newest year is the default
    expect(Number(years[0])).toBeGreaterThanOrEqual(2023);
    await pick(variant, '1yr');
    await until(() => (container.querySelector('#cmp-variant') as HTMLSelectElement)?.value === '1yr', 'variant switched');
    expect(container.querySelector('table')).not.toBeNull();
  }, 30000);

  test('the versions of one question share one Year list that spans all of them', async () => {
    await pick(sel(container, 'cmp-domain'), 'health');
    await openPicker(container);
    const input = combo(container);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(input, 'told you have copd'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { indicatorOptions(container)[0].click(); });
    await pick(sel(container, 'cmp-geo-a'), '31');
    await pick(sel(container, 'cmp-geo-b'), '31055');
    await until(() => container.querySelector('#cmp-year') != null, 'year control');
    const years = Array.from((container.querySelector('#cmp-year') as HTMLSelectElement).options).map((o) => o.value);
    expect(years.some((y) => Number(y) <= 2012)).toBe(true);
    expect(years.some((y) => Number(y) >= 2021)).toBe(true);
    expect(new Set(years).size).toBe(years.length);
  }, 30000);

  test('a failed shard shows an error naming the geography, with a retry, and the page stays usable', async () => {
    failShards = true;
    await pick(sel(container, 'cmp-geo-b'), '31153'); // Sarpy County: not fetched yet
    await until(() => /could not load/i.test(container.textContent ?? ''), 'error message');
    expect(container.textContent).toMatch(/Sarpy County/);
    expect(Array.from(container.querySelectorAll('button')).some((b) => /try again/i.test(b.textContent ?? ''))).toBe(true);
    failShards = false;
    const retry = Array.from(container.querySelectorAll('button')).find((b) => /try again/i.test(b.textContent ?? ''))!;
    await act(async () => { retry.click(); });
    await until(() => !/could not load/i.test(container.textContent ?? ''), 'recovery');
  });
});
