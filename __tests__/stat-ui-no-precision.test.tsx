/**
 * stat-ui: a series whose source publishes no precision (registry `precision_basis: source_publishes_none`, or a family that publishes none such as QWI)
 * reads "Source publishes no precision" on Results (cell badge), Analyze, Compare and trends (note) and Downloads (list marker), in the same words,
 * instead of an unexplained blank or the generic "Reliability not reported". Nothing is claimed for a series whose basis is merely unstated.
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
import PrecisionNote from '@/components/precision-note';
import { createRegistry, type IndicatorRegistry } from '@/lib/indicator-registry';
import {
  cellReliabilityMarked, noPrecisionIndicators, indicatorPublishesNoPrecision, registryPublishesNoPrecision, isNoPrecisionBasis, modeledIndicators, registryIsModeled, MODELED_NOTE,
  SOURCE_NO_PRECISION_BADGE, SOURCE_NO_PRECISION_NOTE,
} from '@/lib/cell-precision';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = { unit: 'percent_0_100', geography_level: 'county', race: 'black', year: 2024, source_family: 'acs' as const };

describe('cellReliabilityMarked', () => {
  it('a value whose registry basis is source_publishes_none says so, and keeps its number', () => {
    const c = cellReliabilityMarked({ ...base, value: 12.5, precision_basis: 'source_publishes_none' }, '12.5%');
    expect(c.noPrecision).toBe(true);
    expect(c.badge).toBe(SOURCE_NO_PRECISION_BADGE);
    expect(c.badge).toBe('Source publishes no precision');
    expect(c.text).toBe('12.5%');
    expect(c.shownNumber).toBe(true);
    expect(c.title).toContain(SOURCE_NO_PRECISION_NOTE);
  });
  it('the legacy spelling source_publishes_no_precision is read the same way', () => {
    expect(cellReliabilityMarked({ ...base, value: 3, precision_basis: 'source_publishes_no_precision' }, '3.0%').noPrecision).toBe(true);
    expect(isNoPrecisionBasis('source_publishes_no_precision')).toBe(true);
    expect(isNoPrecisionBasis('SOURCE_PUBLISHES_NONE')).toBe(true);
  });
  it('a family that publishes none (QWI) is marked with no registry field at all', () => {
    const c = cellReliabilityMarked({ unit: 'count', value: 4200, geography_level: 'county', race: 'all', source_family: 'qwi' as never, year: 2024 }, '4,200');
    expect(c.noPrecision).toBe(true);
    expect(c.badge).toBe(SOURCE_NO_PRECISION_BADGE);
  });
  it('an unstated basis is NOT claimed as "no precision": the cell stays as the standard decides', () => {
    const c = cellReliabilityMarked({ ...base, value: 5 }, '5.0%');
    expect(c.status).toBe('unknown');
    expect(c.noPrecision).toBe(false);
    expect(c.badge).toBeNull();
  });
  it('a series that declares a margin of error but carries none is a data fault, never "the source publishes none"', () => {
    const c = cellReliabilityMarked({ ...base, value: 5, precision_basis: 'moe' }, '5.0%');
    expect(c.noPrecision).toBe(false);
    expect(c.badge).not.toBe(SOURCE_NO_PRECISION_BADGE);
  });
  it('a value with a margin of error is unchanged (reliable, or cautioned, or withheld)', () => {
    expect(cellReliabilityMarked({ ...base, value: 20, moe: 1 }, '20.0%')).toMatchObject({ badge: null, noPrecision: false, shownNumber: true });
    expect(cellReliabilityMarked({ ...base, value: 20, moe: 9 }, '20.0%')).toMatchObject({ badge: 'Use with caution', noPrecision: false });
    expect(cellReliabilityMarked({ ...base, value: 40, moe: 60 }, '40.0%')).toMatchObject({ badge: 'Unreliable', noPrecision: false, shownNumber: false });
  });
  it('a margin of error on the row wins over the registry basis', () => {
    const c = cellReliabilityMarked({ ...base, value: 20, moe: 1, precision_basis: 'source_publishes_none' }, '20.0%');
    expect(c.noPrecision).toBe(false);
    expect(c.badge).toBeNull();
  });
});

const REG_DOC: IndicatorRegistry = {
  schemaVersion: 1,
  indicators: {
    zz_np_a: { label: 'Zz No Precision A', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, precision_basis: 'source_publishes_none' },
    zz_np_b: { label: 'Zz No Precision B', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, precision_basis: 'source_publishes_no_precision' },
    zz_np_c: { label: 'Zz No Precision C', domain: 'economics', unit: 'count', decimals: 0, kind: 'count', direction: 'neutral', comparableAcrossRaces: false, precision_basis: 'source_publishes_none' },
    zz_np_d: { label: 'Zz No Precision D', domain: 'economics', unit: 'count', decimals: 0, kind: 'count', direction: 'neutral', comparableAcrossRaces: false, precision_basis: 'source_publishes_none' },
    zz_np_hidden: { label: 'Zz Hidden', domain: 'economics', unit: 'count', decimals: 0, kind: 'count', direction: 'neutral', comparableAcrossRaces: false, precision_basis: 'source_publishes_none', hidden: true },
    zz_np_old: { label: 'Zz Superseded', domain: 'economics', unit: 'count', decimals: 0, kind: 'count', direction: 'neutral', comparableAcrossRaces: false, precision_basis: 'source_publishes_none', supersededBy: 'zz_np_a' },
    zz_measured: { label: 'Zz Measured', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, precision_basis: 'moe' },
    zz_unstated: { label: 'Zz Unstated', domain: 'economics', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true },
  },
};
const registry = createRegistry(REG_DOC);

describe('noPrecisionIndicators and PrecisionNote', () => {
  it('lists only visible registered series whose source publishes none, once each, in order', () => {
    const found = noPrecisionIndicators(['zz_np_b', 'zz_measured', 'zz_np_a', 'zz_np_a', 'zz_unstated', 'zz_np_hidden', 'zz_np_old', 'not_registered'], registry);
    expect(found.map((f) => f.id)).toEqual(['zz_np_b', 'zz_np_a']);
    expect(found.map((f) => f.label)).toEqual(['Zz No Precision B', 'Zz No Precision A']);
    expect(indicatorPublishesNoPrecision(registry.get('zz_np_a'))).toBe(true);
    expect(indicatorPublishesNoPrecision(registry.get('zz_measured'))).toBe(false);
    expect(indicatorPublishesNoPrecision(undefined)).toBe(false);
  });

  const render = async (ids: string[]) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<PrecisionNote ids={ids} registry={registry} />); });
    const out = { html: container.innerHTML, text: (container.textContent ?? '').replace(/\s+/g, ' '), note: container.querySelector('[data-testid="precision-note"]') };
    act(() => root.unmount());
    container.remove();
    return out;
  };

  it('prints the shared wording for the series shown, naming up to three and counting the rest', async () => {
    const r = await render(['zz_np_a', 'zz_np_b', 'zz_np_c', 'zz_np_d', 'zz_measured']);
    expect(r.note).not.toBeNull();
    expect(r.text).toContain('Source publishes no precision (4 indicators here)');
    expect(r.text).toContain('Zz No Precision A; Zz No Precision B; Zz No Precision C; and 1 more');
    expect(r.text).not.toContain('Zz Measured');
    expect(r.text).toContain(SOURCE_NO_PRECISION_NOTE);
  });
  it('one series reads without a count', async () => {
    const r = await render(['zz_np_a', 'zz_measured']);
    expect(r.text).toContain('Source publishes no precision: Zz No Precision A.');
    expect(r.text).not.toMatch(/indicators here/);
  });
  it('renders nothing when none of the series is such a series, or when no id is given', async () => {
    expect((await render(['zz_measured', 'zz_unstated', 'zz_np_hidden'])).html).toBe('');
    expect((await render([])).html).toBe('');
  });
});

describe('every screen that shows series carries the marker', () => {
  const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  it('Analyze, trends and Compare render the note beside the race-basis caption', () => {
    expect(read('components/analyze-client.tsx')).toMatch(/<RaceBasisNote ids=\{toolIndicatorIds\} \/><PrecisionNote ids=\{toolIndicatorIds\} \/>/);
    expect(read('app/analyze/trends/trends-client.tsx')).toMatch(/<PrecisionNote ids=\{\[indicatorId\]\} registry=\{registry\} \/>/);
    expect(read('app/analyze/compare/compare-client.tsx')).toMatch(/<PrecisionNote ids=\{activeIds\} registry=\{registry\} \/>/);
  });
  it('Results prints the marked cell and hands the registry basis to the classifier', () => {
    const src = read('components/results-client.tsx');
    expect(src).toMatch(/cellReliabilityMarked\(reliabilityCell\(row, race\)/);
    expect(src).toMatch(/precision_basis: row\.meta\?\.precision_basis \?\? null/);
    expect(src).not.toMatch(/\bcellReliability\(reliabilityCell/);
  });
  it('Downloads marks the list row from the registry and says what the mark means in the data dictionary', () => {
    const src = read('components/downloads-client.tsx');
    expect(src).toMatch(/registryPublishesNoPrecision\(precisionRegistry, chosen\.id\)/);
    expect(src).toMatch(/data-no-precision="true"/);
    expect(src).toMatch(/\{SOURCE_NO_PRECISION_BADGE\}&rdquo; in the list/);
  });
  it('the registry type knows the field', () => {
    expect(read('lib/indicator-registry.ts')).toMatch(/precision_basis\?: string;/);
  });
});

// ── the rendered Results table ─────────────────────────────────────────────────────────────────────────────────────────────
const ROOT = path.join(__dirname, '..', 'public');
const cache = new Map<string, unknown>();
const cell = (id: string, label: string, race: string, value: number, extra: Record<string, unknown> = {}) => ({
  indicator_id: id, indicator: label, domain: 'economics', unit: 'percent_0_100',
  race_group: race, value, year: 2022, geography_id: '31005', geography_level: 'county', ...extra,
});
const FIXTURE = encodeShard({ level: 'county', id: '31005', gid: '31005' }, [
  cell('zz_np_a', 'Zz No Precision A', 'all', 10), cell('zz_np_a', 'Zz No Precision A', 'white', 9), cell('zz_np_a', 'Zz No Precision A', 'black', 14),
  cell('zz_measured', 'Zz Measured', 'all', 10, { moe: 0.5 }), cell('zz_measured', 'Zz Measured', 'white', 9, { moe: 1.2 }), cell('zz_measured', 'Zz Measured', 'black', 14, { moe: 1.4 }),
  cell('zz_unstated', 'Zz Unstated', 'all', 10), cell('zz_unstated', 'Zz Unstated', 'white', 9), cell('zz_unstated', 'Zz Unstated', 'black', 14),
]);
const SHARD_INDEX = { levels: { county: { '31005': { rows: 9 } } } };

beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    if (u === '/data/indicator_registry.json') return { ok: true, status: 200, json: async () => REG_DOC };
    if (u === '/data/geo_shards/index.json') return { ok: true, status: 200, json: async () => SHARD_INDEX };
    if (u === '/data/geo_shards/county/31005.json') return { ok: true, status: 200, json: async () => FIXTURE };
    if (u.startsWith('/data/geo_shards/')) return notFound;
    const file = path.join(ROOT, u);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
});

describe('ResultsClient: the table cell of a series whose source publishes no precision', () => {
  let container: HTMLElement;
  let root: Root;
  beforeAll(async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<ResultsClient geo="31005" geoType="county" geos={undefined} races={[]} domains={[]} fundingProgram="" />);
    });
    const deadline = Date.now() + 120_000;
    while (!container.querySelector('#results-headline') && Date.now() < deadline) {
      await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    }
    await act(async () => { await new Promise((r) => setTimeout(r, 800)); });
    const inp = container.querySelector('input[placeholder*="Search indicators"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(inp, 'Zz'); inp.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 800)); });
  }, 150_000);
  afterAll(() => { act(() => root.unmount()); container.remove(); });

  const row = (label: string) => Array.from(container.querySelectorAll('tbody tr')).find((r) => (r.textContent ?? '').includes(label)) as HTMLElement | undefined;

  it('marks every value of the no-precision series with the badge, the number kept', () => {
    const r = row('Zz No Precision A');
    expect(r).toBeDefined();
    const badges = Array.from(r!.querySelectorAll('.rel-badge[data-no-precision="true"]'));
    expect(badges.length).toBeGreaterThanOrEqual(3);
    for (const b of badges) {
      expect(b.textContent).toBe('Source publishes no precision');
      expect(b.getAttribute('title')).toContain(SOURCE_NO_PRECISION_NOTE);
    }
    expect(r!.textContent).toMatch(/14(\.0)?%/);
  });
  it('a series with a published margin of error and a series with an unstated basis carry no such badge', () => {
    expect(row('Zz Measured')!.querySelector('[data-no-precision]')).toBeNull();
    expect(row('Zz Unstated')!.querySelector('[data-no-precision]')).toBeNull();
    expect((row('Zz Unstated')!.textContent ?? '')).not.toContain('Source publishes no precision');
  });
});

describe('noPrecisionIndicators fails closed', () => {
  it('a registry that throws for an id (not loaded, malformed) lists nothing and does not throw', () => {
    const broken = { get: () => { throw new TypeError('registry not ready'); }, label: () => '' };
    expect(() => noPrecisionIndicators(['a', 'b'], broken)).not.toThrow();
    expect(noPrecisionIndicators(['a', 'b'], broken)).toEqual([]);
    expect(() => registryPublishesNoPrecision(broken, 'a')).not.toThrow();
    expect(registryPublishesNoPrecision(broken, 'a')).toBe(false);
    expect(registryPublishesNoPrecision(null, 'a')).toBe(false);
    expect(registryPublishesNoPrecision(registry, 'zz_np_a')).toBe(true);
  });
});

describe('modeled estimates (registry precision_basis: modeled)', () => {
  const doc: IndicatorRegistry = {
    schemaVersion: 1,
    indicators: {
      zz_mod_a: { label: 'Zz Modeled A', domain: 'health', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, precision_basis: 'modeled' },
      zz_mod_hidden: { label: 'Zz Modeled Hidden', domain: 'health', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, precision_basis: 'modeled', hidden: true },
      zz_np_a: { label: 'Zz No Precision A', domain: 'health', unit: 'percent_0_100', decimals: 1, kind: 'share', direction: 'lower_better', comparableAcrossRaces: true, precision_basis: 'source_publishes_none' },
    },
  };
  const reg = createRegistry(doc);
  it('a cell of a modeled series reads "Modeled estimate" with its number, never "no precision"', () => {
    const c = cellReliabilityMarked({ ...base, value: 12.5, precision_basis: 'modeled' }, '12.5%');
    expect(c.badge).toBe('Modeled estimate');
    expect(c.status).toBe('modeled');
    expect(c.shownNumber).toBe(true);
    expect(c.noPrecision).toBe(false);
  });
  it('lists only visible modeled series', () => {
    expect(modeledIndicators(['zz_mod_a', 'zz_mod_hidden', 'zz_np_a'], reg).map((x) => x.id)).toEqual(['zz_mod_a']);
    expect(registryIsModeled(reg, 'zz_mod_a')).toBe(true);
    expect(registryIsModeled(reg, 'zz_np_a')).toBe(false);
    expect(registryIsModeled(null, 'zz_mod_a')).toBe(false);
  });
  it('PrecisionNote prints a modeled note beside (or instead of) the no-precision note', async () => {
    const run = async (ids: string[]) => {
      const container = document.createElement('div'); document.body.appendChild(container);
      const root = createRoot(container);
      await act(async () => { root.render(<PrecisionNote ids={ids} registry={reg} />); });
      const out = { text: (container.textContent ?? '').replace(/\s+/g, ' '), modeled: !!container.querySelector('[data-testid="modeled-note"]') };
      act(() => root.unmount()); container.remove(); return out;
    };
    const both = await run(['zz_mod_a', 'zz_np_a']);
    expect(both.text).toContain('Source publishes no precision: Zz No Precision A.');
    expect(both.text).toContain('Modeled estimate: Zz Modeled A.');
    expect(both.text).toContain(MODELED_NOTE);
    const only = await run(['zz_mod_a']);
    expect(only.modeled).toBe(true);
    expect(only.text).not.toContain('Source publishes no precision');
  });
  it('Downloads marks a modeled list row and the dictionary says what the mark means', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'components/downloads-client.tsx'), 'utf8');
    expect(src).toMatch(/registryIsModeled\(precisionRegistry, chosen\.id\)/);
    expect(src).toMatch(/data-modeled="true"/);
    expect(src).toMatch(/\{MODELED_BADGE\}&rdquo; is a model-based estimate/);
  });
});
