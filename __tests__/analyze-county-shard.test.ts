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

describe('loadCountyShardRows: no stale or unreliable estimate (live-test D-07, Howard County AIAN income $4,318)', () => {
  const HOWARD = path.join(process.cwd(), 'public/data/geo_shards/county/31093.json');
  beforeAll(() => {
    const body = JSON.parse(fs.readFileSync(HOWARD, 'utf8'));
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => body }));
  });

  it('does not fall back to an older year when the newest year of that group is suppressed', async () => {
    const rows = await loadCountyShardRows('31093');
    const aianIncome = rows.find((r) => r.indicator_id === 'acs_median_household_income' && r.race_group === 'aian');
    expect(aianIncome).toBeUndefined(); // 2013-2024 suppressed; the only published rows are 2011-2012 (value 4,318, margin 59,223)
    expect(JSON.stringify(rows)).not.toContain('4318');
  });

  it('every race group of an indicator comes from the same (newest published) year', async () => {
    const rows = await loadCountyShardRows('31093');
    const byInd = new Map<string, Set<number>>();
    for (const r of rows) byInd.set(r.indicator_id, (byInd.get(r.indicator_id) ?? new Set()).add(Number(r.year)));
    for (const [, years] of byInd) expect(years.size).toBe(1);
  });

  it('carries the margin of error so buildCanMap can apply the CV > 0.40 rule', async () => {
    const rows = await loadCountyShardRows('31093');
    const white = rows.find((r) => r.indicator_id === 'acs_median_household_income' && r.race_group === 'white');
    expect(white).toBeDefined();
    expect((white as unknown as { moe?: number }).moe).toBeGreaterThan(0);
  });
});
