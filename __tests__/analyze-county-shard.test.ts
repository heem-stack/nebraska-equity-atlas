/**
 * The legacy county ACS rows were removed from geo_indicators_acs_allrace_county.json; the analyze tools now read the
 * selected county's shard instead. Uses the real Douglas County shard, so a change to the shard format or ids fails here.
 */
import fs from 'fs';
import path from 'path';
import { loadCountyShardRows, COUNTY_SHARD_ID_MAP, COUNTY_SHARD_RACES } from '@/lib/analyze-county-shard';

const SHARD = path.join(process.cwd(), 'public/data/geo_shards/county/31055.json');

describe('loadCountyShardRows (Douglas County)', () => {
  beforeAll(() => {
    const body = JSON.parse(fs.readFileSync(SHARD, 'utf8'));
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => body }));
  });

  it('returns one newest, non-suppressed row per legacy indicator and race group', async () => {
    const rows = await loadCountyShardRows('31055');
    const legacyIds = new Set(Object.values(COUNTY_SHARD_ID_MAP));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(legacyIds.has(r.indicator_id)).toBe(true);
      expect(COUNTY_SHARD_RACES.has(r.race_group)).toBe(true);
      expect(r.geography_id).toBe('31055');
      expect(r.value).not.toBeNull();
    }
    const keys = rows.map((r) => `${r.indicator_id}|${r.race_group}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('carries the Census-verified unemployment values, not the removed legacy ones', async () => {
    const rows = await loadCountyShardRows('31055');
    const get = (race: string) => rows.find((r) => r.indicator_id === 'acs_unemployment_rate' && r.race_group === race);
    expect(get('black')!.value).toBeCloseTo(10.12, 2);
    expect(get('white')!.value).toBeCloseTo(2.79, 2);
  });

  it('does not cache a failed load', async () => {
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }));
    await expect(loadCountyShardRows('31999')).rejects.toThrow('HTTP 503');
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(SHARD, 'utf8')) }));
    await expect(loadCountyShardRows('31999')).resolves.toBeDefined();
  });
});
