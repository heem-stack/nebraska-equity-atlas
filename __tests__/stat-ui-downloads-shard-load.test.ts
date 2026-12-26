/**
 * stat-ui (main-split-4): Downloads reads each geography through the parts-aware loader, and a shard or part that does not load is REPORTED
 * (the download stops with a message) instead of being swallowed into a file with gaps.
 */
jest.mock('@/lib/fetch-data', () => ({ fetchData: jest.fn() }));
import { fetchData } from '@/lib/fetch-data';
import { encodeShard, resetPartsManifestCache } from '@/lib/geo-shard';
import { setPlaceAliases, resetPlaceAliases } from '@/lib/place-alias';
import { fetchShardRows, shardFailureMessage, shardIdFor } from '@/components/downloads-client';

const row = (ind: string, domain: string, gid: string, level = 'county') => ({ indicator_id: ind, domain, geography_id: gid, geography_level: level, race_group: 'all', value: 1, year: 2024 });
const shard = (level: string, id: string, gid: string, rows: ReturnType<typeof row>[]) => encodeShard({ level, id, gid }, rows);

let files: Record<string, unknown>;
const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  resetPartsManifestCache();
  (fetchData as jest.Mock).mockReset();
  (fetchData as jest.Mock).mockImplementation(async (url: string) => {
    calls.push(url);
    if (url === '/data/geo_shards/boom.json') throw new Error('network');
    const body = files[url];
    return body === undefined ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => body };
  });
});

const county = (id: string) => ({
  [`/data/geo_shards/county/${id}.json`]: shard('county', id, id, [row('econ_a', 'economics', id)]),
});

describe('fetchShardRows', () => {
  it('returns the rows of the core AND of every part, and no failures', async () => {
    files = {
      ...county('31055'),
      '/data/geo_shards/county-parts.json': { v: 1, level: 'county', parts: [{ key: 'health', domains: ['health'], ids: ['31055'] }] },
      '/data/geo_shards/county/31055.health.json': shard('county', '31055.health', '31055', [row('health_a', 'health', '31055')]),
    };
    const got: string[] = [];
    const failures = await fetchShardRows('county', ['31055'], (rows) => got.push(...rows.map((r) => String(r.indicator_id))));
    expect(failures).toEqual([]);
    expect(got.sort()).toEqual(['econ_a', 'health_a']);
  });

  it('a part that cannot be loaded is returned as a failure naming the part (rows that did load are still delivered)', async () => {
    files = {
      ...county('31055'),
      '/data/geo_shards/county-parts.json': { v: 1, level: 'county', parts: [{ key: 'health', domains: ['health'], ids: ['31055'] }] },
    };
    const got: string[] = [];
    const failures = await fetchShardRows('county', ['31055'], (rows) => got.push(...rows.map((r) => String(r.indicator_id))));
    expect(failures).toEqual([{ id: '31055', parts: ['health'] }]);
    expect(got).toEqual(['econ_a']);
  });

  it('a core file that does not load (404 or network error) is a failure, never silent', async () => {
    files = { ...county('31055') };
    const failures = await fetchShardRows('county', ['31055', '31109'], () => undefined);
    expect(failures).toEqual([{ id: '31109', parts: [] }]);
  });

  it('Nebraska reads the state core plus its parts (the split is on): a missing part is reported', async () => {
    files = {
      '/data/geo_shards/state/31.json': shard('state', '31', '31', [row('econ_a', 'economics', '31', 'state')]),
      '/data/geo_shards/state-parts.json': { v: 1, core: '31', parts: [{ key: 'health', file: 'state/31.health.json', domains: ['health'] }] },
      '/data/geo_shards/state/31.health.json': shard('state', '31.health', '31', [row('health_a', 'health', '31', 'state')]),
    };
    const got: string[] = [];
    expect(await fetchShardRows('state', ['31'], (rows) => got.push(...rows.map((r) => String(r.indicator_id))))).toEqual([]);
    expect(got.sort()).toEqual(['econ_a', 'health_a']);
    delete files['/data/geo_shards/state/31.health.json'];
    expect(await fetchShardRows('state', ['31'], () => undefined)).toEqual([{ id: '31', parts: ['health'] }]);
  });

  it('with no manifest each geography is one file, as before', async () => {
    files = { ...county('31055'), ...county('31109') };
    const failures = await fetchShardRows('county', ['31055', '31109'], () => undefined);
    expect(failures).toEqual([]);
    expect(calls.filter((u) => /county\/\d+\.json$/.test(u)).sort()).toEqual(['/data/geo_shards/county/31055.json', '/data/geo_shards/county/31109.json']);
  });
});

describe('shardFailureMessage', () => {
  it('says no file was made, names the failing parts, and calls it a loading problem', () => {
    const m = shardFailureMessage([{ id: '31', parts: ['health'] }, { id: 'city_omaha', parts: [] }]);
    expect(m).toMatch(/Nebraska \(health\); omaha/);
    expect(m).toMatch(/No file was made/);
    expect(m).toMatch(/loading problem, not an absence of data/);
  });
  it('lists at most five geographies', () => {
    const m = shardFailureMessage(Array.from({ length: 8 }, (_, i) => ({ id: String(31000 + i), parts: [] })));
    expect(m).toMatch(/and 3 more/);
  });
});

describe('a twin place spelling selects its sibling\u2019s shard', () => {
  afterEach(() => resetPlaceAliases());
  it('shardIdFor resolves the alias', () => {
    setPlaceAliases({ 'City:Archer CDP': 'City:Archer' });
    expect(shardIdFor('place', 'Archer CDP')).toBe('city_archer');
    expect(shardIdFor('place', 'City:Archer')).toBe('city_archer');
    expect(shardIdFor('place', 'Omaha')).toBe('city_omaha');
  });
});
