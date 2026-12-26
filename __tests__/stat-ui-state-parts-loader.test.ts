/** stat-ui: lib/geo-shard.ts loadStateRows (core + lazy overflow parts). Contract: fix-reports/integration-runbook.md section 7. */
import { encodeShard, loadStateRows, loadStateRowsDetailed, StatePartUnavailableError, type ShardFetcher } from '@/lib/geo-shard';

const key = { level: 'state', id: '31', gid: '31' };
const row = (id: string, domain: string, value: number) => ({ indicator_id: id, domain, geography_id: '31', geography_level: 'state', race_group: 'all', value, year: 2024 });
const core = encodeShard(key, [row('econ_a', 'economics', 1)]);
const vital = { ...encodeShard({ ...key, id: '31.vital' }, [row('vital_a', 'health', 2)]) };
const env = { ...encodeShard({ ...key, id: '31.env' }, [row('env_a', 'environment', 3)]) };
const manifest = { v: 1, core: '31', parts: [{ key: '31.vital', file: 'state/31.vital.json', domains: ['health'] }, { key: '31.env', file: 'state/31.env.json', domains: ['environment'] }] };

function fetcher(files: Record<string, unknown>, calls: string[] = []): ShardFetcher {
  return async (url: string) => {
    calls.push(url);
    const body = files[url];
    return body === undefined ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => body };
  };
}
const FILES = { '/data/geo_shards/state/31.json': core, '/data/geo_shards/state-parts.json': manifest, '/data/geo_shards/state/31.vital.json': vital, '/data/geo_shards/state/31.env.json': env };

describe('loadStateRows', () => {
  it('without a manifest the core is everything', async () => {
    const rows = await loadStateRows(fetcher({ '/data/geo_shards/state/31.json': core }));
    expect(rows.map((r) => r.indicator_id)).toEqual(['econ_a']);
  });
  it('loads the core and every part when no domains are named; rows keep geography_id 31', async () => {
    const rows = await loadStateRows(fetcher(FILES));
    expect(rows.map((r) => r.indicator_id).sort()).toEqual(['econ_a', 'env_a', 'vital_a']);
    expect(new Set(rows.map((r) => r.geography_id))).toEqual(new Set(['31']));
  });
  it('is lazy by domain: only the parts whose domains intersect are fetched (any domain spelling)', async () => {
    const calls: string[] = [];
    const rows = await loadStateRows(fetcher(FILES, calls), { domains: ['health'] });
    expect(rows.map((r) => r.indicator_id).sort()).toEqual(['econ_a', 'vital_a']);
    expect(calls).not.toContain('/data/geo_shards/state/31.env.json');
    const calls2: string[] = [];
    await loadStateRows(fetcher(FILES, calls2), { domains: ['environmental'] }).catch(() => undefined);
    expect(calls2).not.toContain('/data/geo_shards/state/31.vital.json');
  });
  it('a failed part is unavailable, never an empty success: detailed reports it, loadStateRows rejects with the partial rows', async () => {
    const files = { ...FILES } as Record<string, unknown>; delete files['/data/geo_shards/state/31.vital.json'];
    const d = await loadStateRowsDetailed(fetcher(files));
    expect(d.unavailable).toEqual(['31.vital']);
    expect(d.rows.map((r) => r.indicator_id).sort()).toEqual(['econ_a', 'env_a']);
    await expect(loadStateRows(fetcher(files))).rejects.toBeInstanceOf(StatePartUnavailableError);
  });
  it('the core failing rejects', async () => {
    await expect(loadStateRows(fetcher({}))).rejects.toThrow(/31\.json/);
  });
  it('a transient manifest error is not read as "no parts"', async () => {
    const f: ShardFetcher = async (url) => (url.endsWith('state-parts.json') ? { ok: false, status: 500, json: async () => ({}) } : { ok: true, status: 200, json: async () => core });
    await expect(loadStateRows(f)).rejects.toThrow(/state-parts/);
  });
});

import { encodeShardV2 } from '@/lib/geo-shard-v2';
describe('a v2 state file keeps its margin of error', () => {
  it('loadStateRows decodes a v2 core with moe', async () => {
    const v2 = encodeShardV2(key, [{ ...row('econ_v2', 'economics', 5), moe: 1.5 }] as never);
    const rows = await loadStateRows(fetcher({ '/data/geo_shards/state/31.json': v2 }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ indicator_id: 'econ_v2', value: 5, moe: 1.5 });
  });
});
