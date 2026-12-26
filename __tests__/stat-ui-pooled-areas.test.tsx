/**
 * stat-ui: pooled rural / urban areas (shard level 'region') as a /results geography, and only there.
 *  - the id contract (rural_pool_<key> or rural_pool:<key>, any case) names a pool; anything else with that prefix is not a place;
 *  - the known-pools table equals public/data/geo_rural_classification.json and geo_shards/index.json (a new pool cannot be missed);
 *  - /results loads the region shard through loadGeoRows, shows the pooled-data caveat, offers the picker, and rates no gap, ranking or REI score;
 *  - every indicator of a region shard carries the registry `pooled` flag and is excluded from ratios, gap tiers and rankings;
 *  - Compare and Search never offer a pooled area.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';

jest.mock('@/components/results-choropleth-map', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/data-registry', () => ({
  __esModule: true,
  ADDITIONAL_DATA_FILES: [{ url: '/data/geo_indicators_rural_pooled_acs5_2017_2024.json', domain: 'rural', shard: true }],
}));

import ResultsClient from '@/components/results-client';
import { KNOWN_POOLED_AREAS } from '@/lib/known-pooled-areas';
import {
  pooledAreaKey, isPooledAreaGeo, pooledAreaShardId, pooledAreaRowId, pooledAreaLabel, pooledAreaHref,
  POOLED_AREA_GROUP_LABEL, POOLED_AREA_CAVEAT, POOLED_AREA_LEVEL,
} from '@/lib/pooled-areas';
import { shardCandidates, resolveGeoLevel } from '@/lib/results-format';
import { isKnownGeo, resolveGeoName } from '@/lib/geo-name';
import { gapRankingExclusion, isPooledAreaId } from '@/lib/disparity-exclusions';
import { loadGeoRows, type ShardFetcher } from '@/lib/geo-shard';

(global as unknown as { React: typeof React }).React = React;
(global as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PUBLIC = path.join(__dirname, '..', 'public');
const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(PUBLIC, rel), 'utf8'));
const classification = readJson('data/geo_rural_classification.json') as { pools: Record<string, { label: string; level: string; role: string }> };
const shardIndex = readJson('data/geo_shards/index.json') as { levels: Record<string, Record<string, unknown>> };
const registry = readJson('data/indicator_registry.json') as { indicators: Record<string, { pooled?: boolean; pooled_area?: boolean }> };

describe('the pooled-area id contract', () => {
  test.each([
    ['rural_pool_frontier', 'frontier'],
    ['rural_pool:frontier', 'frontier'],
    ['RURAL_POOL_FRONTIER', 'frontier'],
    [' rural_pool:rucc_4_5 ', 'rucc_4_5'],
  ])('%j names the pool %s', (geo, key) => {
    expect(pooledAreaKey(geo)).toBe(key);
    expect(pooledAreaKey(geo, 'region')).toBe(key);
    expect(isPooledAreaGeo(geo)).toBe(true);
  });

  test.each([['rural_pool_zzz'], ['rural_pool:'], ['rural_pool_frontier; drop'], ['frontier'], ['city_omaha'], ['31055'], ['NE'], [''], ['rural_pool_frontier_extra']])(
    '%j names no pool', (geo) => { expect(pooledAreaKey(geo)).toBeNull(); },
  );

  test('a type other than region never turns a pool id into a place', () => {
    for (const t of ['county', 'city', 'place', 'zcta', 'tract', 'state']) expect(pooledAreaKey('rural_pool_frontier', t)).toBeNull();
  });

  test('the level and the shard are the region shard, never sliced', () => {
    expect(resolveGeoLevel('rural_pool_frontier', undefined)).toBe(POOLED_AREA_LEVEL);
    expect(resolveGeoLevel('rural_pool:frontier', '')).toBe('region');
    expect(shardCandidates('rural_pool_frontier', 'region', null, () => false)).toEqual([{ level: 'region', id: 'rural_pool_frontier' }]);
    expect(shardCandidates('rural_pool:rucc_4_5', '', null, () => false)).toEqual([{ level: 'region', id: 'rural_pool_rucc_4_5' }]);
    expect(pooledAreaShardId('frontier')).toBe('rural_pool_frontier');
    expect(pooledAreaRowId('frontier')).toBe('rural_pool:frontier');
    expect(pooledAreaHref('frontier')).toBe('/results?geo=rural_pool_frontier&geoType=region');
  });

  test('the page names it and recognises it; an unknown pool is not found', () => {
    for (const a of KNOWN_POOLED_AREAS) {
      expect(isKnownGeo(pooledAreaShardId(a.key))).toBe(true);
      expect(isKnownGeo(pooledAreaRowId(a.key), 'region')).toBe(true);
      expect(resolveGeoName(pooledAreaShardId(a.key), 'region')).toBe(a.label);
      expect(isKnownGeo(pooledAreaShardId(a.key), 'county')).toBe(false);
    }
    expect(isKnownGeo('rural_pool_zzz')).toBe(false);
    expect(isKnownGeo('rural_pool:')).toBe(false);
  });
});

describe('the known pooled areas equal the data', () => {
  test('the table is exactly the pools of geo_rural_classification.json, in order, with their labels', () => {
    const fromFile = Object.entries(classification.pools).map(([key, p]) => ({ key, label: p.label, basis: p.level, role: p.role }));
    expect(KNOWN_POOLED_AREAS.map((a) => ({ ...a }))).toEqual(fromFile);
  });
  test('every pool has a region shard listed in the shard index, and every region shard is a pool', () => {
    const indexed = Object.keys(shardIndex.levels.region ?? {}).sort();
    expect(indexed).toEqual(KNOWN_POOLED_AREAS.map((a) => pooledAreaShardId(a.key)).sort());
  });
  test('every region shard names itself exactly as the table does, and carries its own id', () => {
    for (const a of KNOWN_POOLED_AREAS) {
      const s = readJson(`data/geo_shards/region/${pooledAreaShardId(a.key)}.json`) as { level: string; id: string; gid: string; gn: string };
      expect(s.level).toBe('region');
      expect(s.id).toBe(pooledAreaShardId(a.key));
      expect(s.gid).toBe(pooledAreaRowId(a.key));
      expect(s.gn).toBe(a.label);
      expect(pooledAreaLabel(a.key)).toBe(a.label);
    }
  });
});

describe('the pooled flag is honoured: no ratio, tier or ranking', () => {
  const regionIndicators = (() => {
    const ids = new Set<string>();
    for (const a of KNOWN_POOLED_AREAS) {
      const s = readJson(`data/geo_shards/region/${pooledAreaShardId(a.key)}.json`) as { ind: [string][] };
      for (const i of s.ind) ids.add(i[0]);
    }
    return [...ids];
  })();

  test('there are region-only indicators', () => { expect(regionIndicators.length).toBeGreaterThanOrEqual(23); });
  const flagged = regionIndicators.filter((id) => registry.indicators[id]?.pooled_area === true);
  const unflagged = regionIndicators.filter((id) => !flagged.includes(id));
  test('the rural_pool_* series carry the registry area flag (pooled_area) and are pooled-area ids', () => {
    const pools = regionIndicators.filter((id) => id.startsWith('rural_pool_'));
    expect(pools.length).toBeGreaterThanOrEqual(23);
    for (const id of pools) { expect(registry.indicators[id]?.pooled_area).toBe(true); expect(isPooledAreaId(id)).toBe(true); }
  });
  test('the rural_fcc_* area-table series are NOT pooled_area: they are county series that also exist as pooled region rows, and flagging them would hide real county values from Compare and rankings; their region rows are excluded by level', () => {
    // every region-only series without the flag is one of them (the flag marks the series that exist only as pooled areas)
    expect(unflagged.length).toBeGreaterThan(0);
    expect(unflagged.every((id) => id.startsWith('rural_fcc_'))).toBe(true);
    expect(flagged.length).toBeGreaterThanOrEqual(53);
    for (const id of unflagged) {
      expect(registry.indicators[id]?.pooled_area).not.toBe(true);
      expect(isPooledAreaId(id)).toBe(false); // a county series keeps its ratios and its Compare rows
      expect(gapRankingExclusion(id, { level: 'county', geographyId: '31055' })).toBeNull();
      expect(gapRankingExclusion(id, { level: 'region', geographyId: 'rural_pool:frontier' })).toMatch(/pooled rural or urban area/); // the pooled region rows stay out of ranking and ratios
    }
    // and they do have county rows (the county file the registry's FCC series come from)
    const county = readJson('data/geo_indicators_rural_fcc_area_table_county_2016_2021.json') as Array<{ indicator_id: string; geography_level: string }>;
    expect(county.filter((r) => r.indicator_id === 'rural_fcc_pop_total' && r.geography_level === 'county').length).toBeGreaterThan(0);
  });
  test('every one is excluded from ratios and rankings at the region level; the flagged ones at any level', () => {
    for (const id of regionIndicators) expect(gapRankingExclusion(id, { level: 'region' })).toMatch(/pooled rural or urban area/);
    for (const id of flagged.filter(isPooledAreaId)) expect(gapRankingExclusion(id, { level: 'county' })).toMatch(/pooled rural or urban area/);
    expect(gapRankingExclusion('acs5_b17001_poverty_rate', { level: 'region', geographyId: 'rural_pool:frontier' })).toMatch(/pooled rural or urban area/);
  });
  test('a region shard decodes through loadGeoRows with level region and its own id on every row', async () => {
    const fetcher: ShardFetcher = async (url: string) => {
      const u = String(url).split('?')[0];
      const f = path.join(PUBLIC, u);
      if (!fs.existsSync(f)) return { ok: false, status: 404, json: async () => { throw new Error('404'); } } as unknown as Response;
      return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(f, 'utf8')) } as unknown as Response;
    };
    const rows = await loadGeoRows(fetcher, 'region', 'rural_pool_frontier');
    expect(rows.length).toBe((shardIndex.levels.region.rural_pool_frontier as { rows: number }).rows);
    expect(new Set(rows.map((r) => r.geography_level))).toEqual(new Set(['region']));
    expect(new Set(rows.map((r) => r.geography_id))).toEqual(new Set(['rural_pool:frontier']));
  });
});

describe('Compare and Search never offer a pooled area', () => {
  const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  test('only the Results page and its client import the pooled-area picker or helpers', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(path.join(__dirname, '..', dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) { if (!/node_modules|\.next/.test(e.name)) walk(rel); continue; }
        if (!/\.(ts|tsx)$/.test(e.name)) continue;
        if (/known-pooled-areas|pooled-areas'|pooled-area-picker/.test(read(rel))) offenders.push(rel);
      }
    };
    for (const d of ['app', 'components', 'lib']) walk(d);
    expect(offenders.sort()).toEqual([
      'app/results/page.tsx',
      'components/pooled-area-picker.tsx',
      'components/results-client.tsx',
      'lib/geo-name.ts',
      'lib/pooled-areas.ts',
      'lib/results-format.ts',
    ]);
  });
  test('the results page shows no REI badge for a pooled area', () => {
    expect(read('app/results/page.tsx')).toMatch(/geoName && !isPooledArea && <ReiScoreBadge/);
  });
});

// ── the rendered page ──────────────────────────────────────────────────────────────────────────────────────────────────────
const cache = new Map<string, unknown>();
let fetched: string[] = [];
beforeAll(() => {
  (global as unknown as { fetch: unknown }).fetch = async (url: string) => {
    const u = String(url).split('?')[0];
    fetched.push(u);
    const notFound = { ok: false, status: 404, json: async () => { throw new Error('404'); } };
    const file = path.join(PUBLIC, u);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return notFound;
    if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    return { ok: true, status: 200, json: async () => cache.get(file) };
  };
});

async function mountResults(geo: string, geoType: string) {
  fetched = [];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ResultsClient geo={geo} geoType={geoType} geos={undefined} races={[]} domains={[]} fundingProgram="" />);
  });
  const deadline = Date.now() + 120_000;
  while (!container.querySelector('#results-headline') && Date.now() < deadline) {
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  }
  await act(async () => { await new Promise((r) => setTimeout(r, 800)); });
  return { container, root, fetched: [...fetched] };
}

describe('ResultsClient on a pooled area', () => {
  let container: HTMLElement;
  let root: Root;
  let loaded: string[] = [];
  beforeAll(async () => {
    const m = await mountResults('rural_pool_frontier', '');
    container = m.container; root = m.root; loaded = m.fetched;
  }, 150_000);
  afterAll(() => { act(() => root.unmount()); container.remove(); });
  const text = () => (container.textContent ?? '').replace(/\s+/g, ' ');

  test('loads the region shard of that pool (through loadGeoRows), not a place shard', () => {
    expect(loaded).toContain('/data/geo_shards/region/rural_pool_frontier.json');
    expect(loaded.some((u) => /geo_shards\/(county|place|zcta|tract)\//.test(u))).toBe(false);
  });
  test('does not show the place-not-found state and names the area', () => {
    expect(text()).not.toContain('We could not find that place.');
    expect(container.querySelector('#results-headline')?.textContent ?? '').toContain('Frontier counties');
  });
  test('shows the pooled-data caveat, visibly (not inside a collapsed panel)', () => {
    const caveat = container.querySelector('[data-testid="pooled-area-caveat"]') as HTMLElement | null;
    expect(caveat).not.toBeNull();
    expect(caveat!.closest('details')).toBeNull();
    expect(caveat!.textContent).toContain('Pooled area: several counties combined, not a single place');
    expect(caveat!.textContent).toContain(POOLED_AREA_CAVEAT);
    expect(caveat!.textContent).toMatch(/never averaged/);
    expect(caveat!.textContent).toMatch(/not ranked, has no REI score/);
  });
  test('offers the group as a geography (a closed disclosure, so the data stays above the fold), with every pool and the current one marked', () => {
    const picker = container.querySelector('[data-testid="pooled-area-picker"]') as HTMLDetailsElement;
    expect(picker).not.toBeNull();
    expect(picker.open).toBe(false);
    expect(picker.querySelector('summary')?.textContent).toBe(POOLED_AREA_GROUP_LABEL);
    const links = Array.from(picker.querySelectorAll('a'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual(KNOWN_POOLED_AREAS.map((a) => pooledAreaHref(a.key)));
    expect(links.map((a) => a.textContent)).toEqual(KNOWN_POOLED_AREAS.map((a) => a.label));
    const current = links.filter((a) => a.getAttribute('aria-current') === 'page');
    expect(current.map((a) => a.textContent)).toEqual([pooledAreaLabel('frontier')]);
  });
  test('rates no gap: no gap legend, no top-gaps cards, no rate ratio or tier word on the page', () => {
    expect(text()).not.toMatch(/Colors: Large gap/);
    expect(text()).toContain('not compared with a county, city or the state');
    expect(text()).toContain('not ranked, not scored in the REI');
    expect(text()).not.toMatch(/\d+(\.\d+)?× (Large|Moderate|Small) gap/);
    expect(text()).not.toMatch(/Biggest gaps/i);
  });
  test('the long per-row exclusion note is said once (in the caveat), not repeated in every indicator cell', () => {
    const cells = Array.from(container.querySelectorAll('tbody tr td:first-child'));
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.some((c) => /This is a pooled rural or urban area/.test(c.textContent ?? ''))).toBe(false);
  });
  test('shows no icon-only or emoji glyphs in the caveat text', () => {
    const caveat = container.querySelector('[data-testid="pooled-area-caveat"]')!.textContent ?? '';
    expect(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(caveat)).toBe(false);
  });
});

describe('ResultsClient on an ordinary place keeps the picker closed and shows no pooled caveat', () => {
  let container: HTMLElement;
  let root: Root;
  beforeAll(async () => {
    const m = await mountResults('NE', 'state');
    container = m.container; root = m.root;
  }, 150_000);
  afterAll(() => { act(() => root.unmount()); container.remove(); });
  test('the picker is offered but closed, and there is no caveat', () => {
    const picker = container.querySelector('[data-testid="pooled-area-picker"]') as HTMLDetailsElement;
    expect(picker).not.toBeNull();
    expect(picker.open).toBe(false);
    expect(container.querySelector('[data-testid="pooled-area-caveat"]')).toBeNull();
    expect(picker.querySelectorAll('a[aria-current]').length).toBe(0);
  });
});
