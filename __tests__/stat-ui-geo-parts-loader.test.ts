/**
 * stat-ui (register main-split-4): lib/geo-shard.ts loadGeoRows / loadGeoRowsDetailed read the core plus the overflow parts of ANY level through
 * geo_shards/<level>-parts.json. No manifest = one file, behaviour unchanged; a part that cannot be loaded is reported, never silent.
 */
import fs from 'fs';
import path from 'path';
import {
  encodeShard, GeoPartUnavailableError, loadGeoRows, loadGeoRowsDetailed, loadPartsManifest, partUrl, partsManifestUrl, StatePartUnavailableError, type ShardFetcher,
} from '@/lib/geo-shard';
import { loadGeoShard, loadGeoShardRows, resetGeoShardCache } from '@/lib/analyze-geo-shard';
import { setPlaceAliases, resetPlaceAliases } from '@/lib/place-alias';

const county = (id: string, part?: string) => ({ level: 'county', id: part ? `${id}.${part}` : id, gid: id });
const row = (id: string, domain: string, value: number, gid = '31055') => ({ indicator_id: id, domain, geography_id: gid, geography_level: 'county', race_group: 'all', value, year: 2024 });

const core = encodeShard(county('31055'), [row('econ_a', 'economics', 1)]);
const health = encodeShard(county('31055', 'health'), [row('health_a', 'health', 2)]);
const edu = encodeShard(county('31055', 'education'), [row('edu_a', 'education', 3)]);
// a fake county manifest: Douglas (31055) is split into two parts; Sarpy (31153) has one part; every other county is a single file
const manifest = {
  v: 1, level: 'county',
  parts: [
    { key: 'health', domains: ['health'], ids: ['31055', '31153'] },
    { key: 'education', domains: ['education'], ids: ['31055'] },
  ],
};
const FILES: Record<string, unknown> = {
  '/data/geo_shards/county/31055.json': core,
  '/data/geo_shards/county-parts.json': manifest,
  '/data/geo_shards/county/31055.health.json': health,
  '/data/geo_shards/county/31055.education.json': edu,
  '/data/geo_shards/county/31001.json': encodeShard(county('31001'), [row('econ_a', 'economics', 9, '31001')]),
  '/data/geo_shards/county/31153.json': encodeShard(county('31153'), [row('econ_a', 'economics', 7, '31153')]),
};
function fetcher(files: Record<string, unknown>, calls: string[] = []): ShardFetcher {
  return async (url: string) => {
    calls.push(url);
    const body = files[url];
    return body === undefined ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => body };
  };
}
const ids = (rows: Array<{ indicator_id: string }>) => rows.map((r) => r.indicator_id).sort();

describe('loadGeoRows with a county parts manifest', () => {
  it('returns the rows of ALL parts together with the core', async () => {
    const rows = await loadGeoRows(fetcher(FILES), 'county', '31055');
    expect(ids(rows)).toEqual(['econ_a', 'edu_a', 'health_a']);
    expect(rows.every((r) => r.geography_id === '31055' && r.geography_level === 'county')).toBe(true);
  });
  it('loads only the parts of the domains asked for (any spelling of the domain)', async () => {
    const calls: string[] = [];
    const rows = await loadGeoRows(fetcher(FILES, calls), 'county', '31055', { domains: ['health'] });
    expect(ids(rows)).toEqual(['econ_a', 'health_a']);
    expect(calls).not.toContain('/data/geo_shards/county/31055.education.json');
  });
  it('a county that is not in any part\u2019s ids list is the single file it always was (no part requests)', async () => {
    const calls: string[] = [];
    const rows = await loadGeoRows(fetcher(FILES, calls), 'county', '31001');
    expect(ids(rows)).toEqual(['econ_a']);
    expect(calls.filter((u) => /31001\.[a-z]+\.json$/.test(u))).toEqual([]);
  });
});

describe('a part that cannot be loaded is "could not be loaded", never silent absence', () => {
  const missing = (): Record<string, unknown> => { const f = { ...FILES }; delete f['/data/geo_shards/county/31055.health.json']; return f; };
  it('detailed: the other parts still load and the missing one is named', async () => {
    const d = await loadGeoRowsDetailed(fetcher(missing()), 'county', '31055');
    expect(d.unavailable).toEqual(['health']);
    expect(ids(d.rows)).toEqual(['econ_a', 'edu_a']);
  });
  it('loadGeoRows rejects with GeoPartUnavailableError carrying the partial rows', async () => {
    const err = await loadGeoRows(fetcher(missing()), 'county', '31055').then(() => null, (e) => e);
    expect(err).toBeInstanceOf(GeoPartUnavailableError);
    expect(err).not.toBeInstanceOf(StatePartUnavailableError);
    expect(err.unavailable).toEqual(['health']);
    expect(err.level).toBe('county');
    expect(err.id).toBe('31055');
    expect(ids(err.partial)).toEqual(['econ_a', 'edu_a']);
    expect(err.message).toMatch(/health/);
  });
  it('a part for a county the manifest lists but whose file is missing is reported (31153)', async () => {
    const d = await loadGeoRowsDetailed(fetcher(FILES), 'county', '31153');
    expect(d.unavailable).toEqual(['health']);
  });
  it('a part that is not a shard is unavailable too', async () => {
    const d = await loadGeoRowsDetailed(fetcher({ ...FILES, '/data/geo_shards/county/31055.health.json': { nope: true } }), 'county', '31055');
    expect(d.unavailable).toEqual(['health']);
  });
  it('the analyze loader rejects (a failed load is not cached and not an empty success)', async () => {
    resetGeoShardCache();
    (global as unknown as { fetch: unknown }).fetch = jest.fn(fetcher(missing()));
    await expect(loadGeoShardRows('31055')).rejects.toBeInstanceOf(GeoPartUnavailableError);
  });
});

describe('no manifest = one file, behaviour unchanged', () => {
  const NOFILES = { '/data/geo_shards/county/31055.json': core };
  it('rows come from the core alone', async () => {
    expect(ids(await loadGeoRows(fetcher(NOFILES), 'county', '31055'))).toEqual(['econ_a']);
  });
  it('a 404 manifest is "no parts"; any other manifest failure rejects instead of being read as "no parts"', async () => {
    const f: ShardFetcher = async (url) => (url.endsWith('county-parts.json') ? { ok: false, status: 503, json: async () => ({}) } : { ok: true, status: 200, json: async () => core });
    await expect(loadGeoRows(f, 'county', '31055')).rejects.toThrow(/county-parts/);
  });
  it('a manifest of another level, or a malformed one, is ignored', async () => {
    const other = { ...FILES, '/data/geo_shards/county-parts.json': { ...manifest, level: 'place' } };
    expect(ids(await loadGeoRows(fetcher(other), 'county', '31055'))).toEqual(['econ_a']);
    const bad = { ...FILES, '/data/geo_shards/county-parts.json': { v: 1 } };
    expect(ids(await loadGeoRows(fetcher(bad), 'county', '31055'))).toEqual(['econ_a']);
  });
  it('the core failing rejects; allowMissingCore turns only a 404 into no rows', async () => {
    await expect(loadGeoRows(fetcher({}), 'county', '31055')).rejects.toThrow(/31055\.json/);
    expect(await loadGeoRows(fetcher({}), 'county', '31055', { allowMissingCore: true })).toEqual([]);
    const f503: ShardFetcher = async () => ({ ok: false, status: 503, json: async () => ({}) });
    await expect(loadGeoRows(f503, 'county', '31055', { allowMissingCore: true })).rejects.toThrow(/503/);
  });
  it('skipManifest does not ask for the manifest', async () => {
    const calls: string[] = [];
    await loadGeoRows(fetcher(FILES, calls), 'county', '31055', { skipManifest: true });
    expect(calls).toEqual(['/data/geo_shards/county/31055.json']);
  });
  it('the manifest is fetched once per fetcher and level', async () => {
    const calls: string[] = [];
    const f = fetcher(FILES, calls);
    await loadGeoRows(f, 'county', '31055'); await loadGeoRows(f, 'county', '31001');
    expect(calls.filter((u) => u === partsManifestUrl('county'))).toHaveLength(1);
    expect(await loadPartsManifest(f, 'county')).toMatchObject({ level: 'county' });
  });
});

describe('part file names and other levels', () => {
  it('default file is <level>/<id>.<key>.json; `file` may hold {id}; the state manifest names its files outright', () => {
    expect(partUrl('county', '31055', { key: 'health', domains: [] })).toBe('/data/geo_shards/county/31055.health.json');
    expect(partUrl('county', '31055', { key: 'health', domains: [], file: 'county/health/{id}.json' })).toBe('/data/geo_shards/county/health/31055.json');
    expect(partUrl('state', '31', { key: 'health', domains: [], file: 'state/31.health.json' })).toBe('/data/geo_shards/state/31.health.json');
  });
  it('a place with parts: the part belongs to the sibling when the id is a twin', async () => {
    setPlaceAliases({ 'City:Archer CDP': 'City:Archer' });
    try {
      const pk = { level: 'place', id: 'city_archer', gid: 'City:Archer' };
      const files = {
        '/data/geo_shards/place/city_archer.json': encodeShard(pk, [{ ...row('econ_a', 'economics', 1, 'City:Archer'), geography_level: 'place' }]),
        '/data/geo_shards/place-parts.json': { v: 1, level: 'place', parts: [{ key: 'health', domains: ['health'], ids: ['city_archer'] }] },
        '/data/geo_shards/place/city_archer.health.json': encodeShard({ ...pk, id: 'city_archer.health' }, [{ ...row('health_a', 'health', 2, 'City:Archer'), geography_level: 'place' }]),
      };
      expect(ids(await loadGeoRows(fetcher(files), 'place', 'city_archer_cdp'))).toEqual(['econ_a', 'health_a']);
    } finally { resetPlaceAliases(); }
  });
  it('the state loaders are the same function for state/31', async () => {
    const st = { v: 1, core: '31', parts: [{ key: 'health', file: 'state/31.health.json', domains: ['health'] }] };
    const f = { '/data/geo_shards/state/31.json': encodeShard({ level: 'state', id: '31', gid: '31' }, [{ ...row('econ_a', 'economics', 1, '31'), geography_level: 'state' }]), '/data/geo_shards/state-parts.json': st };
    await expect(loadGeoRows(fetcher(f), 'state', '31')).rejects.toBeInstanceOf(StatePartUnavailableError);
  });
});

describe('readers switched to the generalised loader', () => {
  it('analyze loadGeoShard assembles county rows from core + parts', async () => {
    resetGeoShardCache();
    const f = {
      ...FILES,
      '/data/geo_shards/county/31055.json': encodeShard(county('31055'), [{ ...row('acs_poverty_rate_v2', 'economics', 20), race_group: 'black' }]),
      '/data/geo_shards/county/31055.health.json': encodeShard(county('31055', 'health'), [{ ...row('acs_median_household_income_v2', 'economics', 5), race_group: 'black' }]),
      '/data/geo_shards/county/31055.education.json': encodeShard(county('31055', 'education'), []),
    };
    (global as unknown as { fetch: unknown }).fetch = jest.fn(fetcher(f));
    const loaded = await loadGeoShard('31055');
    expect(loaded.rows.length).toBeGreaterThanOrEqual(2); // one analyze row from the core and one from the part
  });
  it('results-client and analyze-geo-shard no longer fetch a geography shard by URL themselves', () => {
    const rc = fs.readFileSync(path.join(process.cwd(), 'components', 'results-client.tsx'), 'utf8');
    const ag = fs.readFileSync(path.join(process.cwd(), 'lib', 'analyze-geo-shard.ts'), 'utf8');
    expect(rc).toContain('loadGeoRowsDetailed(');
    expect(rc).not.toMatch(/decodeShard\(\(await res\.json\(\)\) as GeoShard\)/);
    expect(ag).toContain('loadGeoRows(');
    expect(ag).not.toMatch(/fetchData\(shardUrl\(/);
  });
});
