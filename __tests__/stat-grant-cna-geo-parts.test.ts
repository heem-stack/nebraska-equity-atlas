/**
 * stat-grant-cna: the contract Grant Builder and the CNA rely on when a county (or any non-state) shard is split into a core and parts
 * (lib/geo-shard.ts loadGeoRowsDetailed / loadGeoRows; manifest geo_shards/<level>-parts.json, 404 = not split).
 *
 *  Grant Builder calls  loadGeoRowsDetailed(fetcher, level, id, { allowMissingCore: true })  and turns `unavailable` into "could not be loaded".
 *  The CNA calls        loadGeoRows(fetcher, level, id)  and reads ONLY a rejection ending in "HTTP 404" as "the Atlas has no shard" (null).
 * These tests use a fake county manifest (Douglas 31055 split into two parts) and pin exactly what each caller depends on.
 */
import { encodeShard, loadGeoRows, loadGeoRowsDetailed, GeoPartUnavailableError, type ShardFetcher } from '@/lib/geo-shard';

const key = (id: string, part?: string) => ({ level: 'county', id: part ? `${id}.${part}` : id, gid: id });
const row = (indicator: string, domain: string, value: number, gid = '31055') => ({ indicator_id: indicator, domain, geography_id: gid, geography_level: 'county', race_group: 'all', value, year: 2024 });

const FILES: Record<string, unknown> = {
  '/data/geo_shards/county-parts.json': {
    v: 1, level: 'county',
    parts: [
      { key: 'health', domains: ['health'], ids: ['31055'] },
      { key: 'education', domains: ['education'], ids: ['31055'] },
    ],
  },
  '/data/geo_shards/county/31055.json': encodeShard(key('31055'), [row('econ_a', 'economics', 1)]),
  '/data/geo_shards/county/31055.health.json': encodeShard(key('31055', 'health'), [row('health_a', 'health', 2)]),
  '/data/geo_shards/county/31055.education.json': encodeShard(key('31055', 'education'), [row('edu_a', 'education', 3)]),
  '/data/geo_shards/county/31001.json': encodeShard(key('31001'), [row('econ_a', 'economics', 9, '31001')]),
};
function fetcher(files: Record<string, unknown>, calls: string[] = []): ShardFetcher {
  return async (url: string) => {
    calls.push(url);
    const body = files[url];
    return body === undefined ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => body };
  };
}
const ids = (rows: Array<{ indicator_id: string }>) => rows.map((r) => r.indicator_id).sort();
const without = (...urls: string[]) => { const f = { ...FILES }; for (const u of urls) delete f[u]; return f; };

describe('Grant Builder: loadGeoRowsDetailed(…, { allowMissingCore: true }) on a split county', () => {
  it('returns the rows of ALL parts together with the core, nothing unavailable', async () => {
    const d = await loadGeoRowsDetailed(fetcher(FILES), 'county', '31055', { allowMissingCore: true });
    expect(ids(d.rows)).toEqual(['econ_a', 'edu_a', 'health_a']);
    expect(d.unavailable).toEqual([]);
  });
  it('a part that cannot be loaded is named as unavailable (the caller says "could not be loaded"), and the other parts still arrive', async () => {
    const d = await loadGeoRowsDetailed(fetcher(without('/data/geo_shards/county/31055.health.json')), 'county', '31055', { allowMissingCore: true });
    expect(d.unavailable).toEqual(['health']);
    expect(ids(d.rows)).toEqual(['econ_a', 'edu_a']);
    // rows alone would read as "no health figures": the caller must look at unavailable
    expect(d.rows.some((r) => r.indicator_id === 'health_a')).toBe(false);
  });
  it('a part that fails with a server error is unavailable too (not only a 404)', async () => {
    const f: ShardFetcher = async (url) => url.endsWith('31055.education.json') ? { ok: false, status: 503, json: async () => ({}) } : fetcher(FILES)(url);
    const d = await loadGeoRowsDetailed(f, 'county', '31055', { allowMissingCore: true });
    expect(d.unavailable).toEqual(['education']);
  });
  it('a county with no shard at all (404 on the core) is no rows and nothing unavailable; the manifest is not what is missing', async () => {
    const d = await loadGeoRowsDetailed(fetcher(FILES), 'county', '31999', { allowMissingCore: true });
    expect(d).toEqual({ rows: [], unavailable: [] });
  });
  it('a county that is not listed in any part is the single file it always was (no part requests)', async () => {
    const calls: string[] = [];
    const d = await loadGeoRowsDetailed(fetcher(FILES, calls), 'county', '31001', { allowMissingCore: true });
    expect(ids(d.rows)).toEqual(['econ_a']);
    expect(calls.filter((u) => /31001\.[a-z]+\.json$/.test(u))).toEqual([]);
  });
  it('no manifest (404) leaves every level exactly as before: one file, rows as they are', async () => {
    const f = without('/data/geo_shards/county-parts.json');
    const d = await loadGeoRowsDetailed(fetcher(f), 'county', '31055', { allowMissingCore: true });
    expect(ids(d.rows)).toEqual(['econ_a']);
    expect(d.unavailable).toEqual([]);
  });
  it('the manifest is asked for once per level when the same fetcher is reused (the page keeps one fetcher)', async () => {
    const calls: string[] = [];
    const f = fetcher(FILES, calls);
    await loadGeoRowsDetailed(f, 'county', '31055', { allowMissingCore: true });
    await loadGeoRowsDetailed(f, 'county', '31001', { allowMissingCore: true });
    expect(calls.filter((u) => u.endsWith('county-parts.json'))).toHaveLength(1);
  });
});

describe('CNA: loadGeoRows(…) on a split county', () => {
  it('resolves with every part\u2019s rows', async () => {
    expect(ids(await loadGeoRows(fetcher(FILES), 'county', '31055'))).toEqual(['econ_a', 'edu_a', 'health_a']);
  });
  it('a missing part rejects with a GeoPartUnavailableError that is NOT read as "no shard" (its message does not end in HTTP 404)', async () => {
    const err = await loadGeoRows(fetcher(without('/data/geo_shards/county/31055.health.json')), 'county', '31055').then(() => null, (e) => e);
    expect(err).toBeInstanceOf(GeoPartUnavailableError);
    expect((err as GeoPartUnavailableError).unavailable).toEqual(['health']);
    expect((err as Error).message).not.toMatch(/HTTP 404$/); // the CNA maps only /HTTP 404$/ to null
    expect((err as GeoPartUnavailableError).partial.map((r) => r.indicator_id).sort()).toEqual(['econ_a', 'edu_a']);
  });
  it('a county with no shard (404 on the core) rejects with a message ending in HTTP 404: the CNA maps that to null', async () => {
    const err = await loadGeoRows(fetcher(FILES), 'county', '31999').then(() => null, (e) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/HTTP 404$/);
  });
  it('a core that fails with a server error rejects and is not read as "no shard"', async () => {
    const f: ShardFetcher = async (url) => url.endsWith('31055.json') ? { ok: false, status: 500, json: async () => ({}) } : fetcher(FILES)(url);
    const err = await loadGeoRows(f, 'county', '31055').then(() => null, (e) => e);
    expect((err as Error).message).toMatch(/HTTP 500$/);
  });
});
