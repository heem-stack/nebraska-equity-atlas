/**
 * Downloads page: per-geography export from the sharded Census pipeline (geo_shards).
 * Covers the planning rules (which shards, when to refuse an oversized export) and row mapping
 * (suppressed cells export as blank + a reason, never as 0).
 */
jest.mock('@/lib/fetch-data', () => ({ fetchData: jest.fn() }));
import { fetchData } from '@/lib/fetch-data';
import { planShardLoad, mapShardRow, shardIdFor, MAX_SHARD_EXPORT_ROWS } from '@/components/downloads-client';

const INDEX = {
  levels: {
    state: { '31': { rows: 1000 } },
    county: { '31055': { rows: 5000 }, '31109': { rows: 4000 } },
    zcta: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [String(68000 + i), { rows: 5000 }])),
    place: { city_omaha: { rows: 2000 }, 'city_st._paul': { rows: 100 } },
    tract: { '31055000100': { rows: 800 } },
  },
};
beforeEach(() => {
  (fetchData as jest.Mock).mockReset();
  (fetchData as jest.Mock).mockResolvedValue({ ok: true, json: async () => INDEX });
});

describe('shardIdFor', () => {
  test('place names normalise like the /results search', () => {
    expect(shardIdFor('place', 'Omaha')).toBe('city_omaha');
    expect(shardIdFor('place', 'City:Omaha')).toBe('city_omaha');
    expect(shardIdFor('place', 'St. Paul')).toBe('city_st._paul');
    expect(shardIdFor('zcta', ' 68104 ')).toBe('68104');
  });
});

describe('planShardLoad', () => {
  test('state is the single state shard', async () => {
    const p = await planShardLoad('state', '', 'all');
    expect(p).toMatchObject({ level: 'state', ids: ['31'], rows: 1000 });
  });
  test('an id selects exactly that geography', async () => {
    expect(await planShardLoad('county', '31055', 'all')).toMatchObject({ ids: ['31055'], rows: 5000 });
    expect(await planShardLoad('city', 'Omaha', 'all')).toMatchObject({ level: 'place', ids: ['city_omaha'] });
    expect(await planShardLoad('zip', '68100', 'all')).toMatchObject({ level: 'zcta', ids: ['68100'] });
  });
  test('an unknown id yields no shards but is not an error (legacy rows may still exist)', async () => {
    const p = await planShardLoad('zip', '99999', 'all');
    expect(p?.ids).toEqual([]);
  });
  test('all ZIPs of every domain is refused as too large; one domain is allowed', async () => {
    const all = await planShardLoad('zip', '', 'all');
    expect(all!.rows).toBeGreaterThan(MAX_SHARD_EXPORT_ROWS);
    expect(all!.message).toMatch(/too many/);
    const one = await planShardLoad('zip', '', 'housing');
    expect(one!.message).toBeUndefined();
  });
  test('levels without shards (cbsa, school...) return null', async () => {
    expect(await planShardLoad('cbsa', '', 'all')).toBeNull();
  });
  test('a missing index returns null', async () => {
    (fetchData as jest.Mock).mockResolvedValue({ ok: false, json: async () => null });
    expect(await planShardLoad('zip', '68104', 'all')).toBeNull();
  });
});

describe('mapShardRow', () => {
  const base = { indicator_id: 'acs_poverty_rate_v2', indicator: 'Poverty rate', geography_id: '68104', race_group: 'aian', raceth_label: 'Native American', year: 2024, unit: 'percent' };
  test('a published value keeps its number, unit and clean title', () => {
    const r = mapShardRow({ ...base, value: 12.5 } as any, 'economics');
    expect(r).toMatchObject({ indicator_name: 'Poverty rate', race_group: 'Native American', value: 12.5, unit: 'percent', year: 2024, suppression_reason: '' });
  });
  test('a suppressed cell exports blank with its reason, never 0', () => {
    const r = mapShardRow({ ...base, value: null, suppressed: true, suppression_reason: 'low_n' } as any, 'economics');
    expect(r.value).toBeNull();
    expect(r.suppressed).toBe(true);
    expect(r.suppression_reason).toBe('low_n');
  });
  test('a flagged cell keeps its raw value but is marked suppressed with the producer reason', () => {
    const r = mapShardRow({ ...base, value: 3501, suppressed: true, suppression_reason: 'top_coded', moe: 50 } as any, 'housing');
    expect(r.value).toBe(3501);
    expect(r.suppressed).toBe(true);
    expect(r.suppression_reason).toBe('top_coded');
  });
  test('a published cell is not suppressed', () => {
    const r = mapShardRow({ ...base, value: 12.5, moe: 1.2 } as any, 'economics');
    expect(r.suppressed).toBe(false);
    expect(r.suppression_reason).toBe('');
  });
  test('an unflagged cell the page rule rejects (CV > 0.40) is marked suppressed too', () => {
    const r = mapShardRow({ ...base, value: 31.8, moe: 22.6 } as any, 'economics');
    expect(r.value).toBe(31.8);
    expect(r.suppressed).toBe(true);
    expect(r.suppression_reason).toBe('unreliable_estimate');
  });
});
