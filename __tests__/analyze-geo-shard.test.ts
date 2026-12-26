/**
 * Round 7: county and city values for the /analyze tools come from the selected geography's own shard. Uses the real shards, the real
 * registry and the real statewide rows, so a change to ids, vintages or the shard format fails here.
 */
import fs from 'fs';
import path from 'path';
import { LOCAL_SERIES, LOCAL_ANALYZE_IDS, LOCAL_SERIES_SOURCE, LEGACY_LOCAL_IDS, buildLocalRows, geoShardTarget, loadGeoShardRows, acsFiveYearLabel } from '@/lib/analyze-geo-shard';
import type { GeoShard } from '@/lib/geo-shard';
import { resolvePlaceSlug } from '@/lib/place-alias';
import { mergedShard } from './helpers/geo-shard-serve';

const DATA = path.join(process.cwd(), 'public/data');
const readJson = (f: string) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const shard = (level: string, id: string): GeoShard => mergedShard<GeoShard>(level, id);

function mockFetchWith(files: Record<string, unknown>) {
  const fn = jest.fn(async (url: string) => {
    const m = /geo_shards\/(county|place|state)\/([^/]+)\.json/.exec(url);
    const body = m ? files[`${m[1]}/${decodeURIComponent(m[2])}`] : undefined;
    return body === undefined ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => body };
  });
  (global as unknown as { fetch: unknown }).fetch = fn;
  return fn;
}

describe('geoShardTarget', () => {
  it('maps a county id, a city id and Nebraska', () => {
    expect(geoShardTarget('31055')).toEqual({ level: 'county', key: '31055' });
    expect(geoShardTarget('City:Omaha')).toEqual({ level: 'place', key: 'city_omaha' });
    expect(geoShardTarget('City:Grand Island')).toEqual({ level: 'place', key: 'city_grand_island' });
    expect(geoShardTarget('NE')).toBeNull();
  });

  it('every city of the banner has a place shard under that name', () => {
    const cities = readJson('analyze_geo_options.json').cities as Array<{ id: string }>;
    expect(cities.length).toBeGreaterThan(0);
    for (const c of cities) {
      const t = geoShardTarget(c.id)!;
      expect(fs.existsSync(path.join(DATA, 'geo_shards', t.level, `${t.key}.json`))).toBe(true);
    }
  });
});

describe('the series table agrees with the registry and with the statewide rows the tools read', () => {
  const registry = readJson('indicator_registry.json').indicators as Record<string, { unit?: string; race_basis?: string; source?: string; kind?: string }>;
  const canon = readJson('canonical_extended_allrace.json') as Array<{ indicator_id: string; geography_id: string; race_group: string; value: number | null }>;
  // Nebraska's rows are the core shard plus the overflow parts the manifest lists (lib/geo-shard.ts loadStateRows); the split is on when state-parts.json exists
  const stateFiles: GeoShard[] = [shard('state', '31')];
  if (fs.existsSync(path.join(DATA, 'geo_shards', 'state-parts.json'))) {
    for (const p of readJson('geo_shards/state-parts.json').parts as Array<{ file: string }>) stateFiles.push(readJson(`geo_shards/${p.file}`));
  }
  const stateRows = new Map<string, Map<number, Map<string, number>>>();
  for (const state of stateFiles) {
    for (const [i, ri, yr, val, s] of state.rows) {
      if (val == null || s > 0) continue;
      const id = state.ind[i][0];
      const race = state.race[ri][0];
      if (!stateRows.has(id)) stateRows.set(id, new Map());
      const byYear = stateRows.get(id)!;
      if (!byYear.has(Number(yr))) byYear.set(Number(yr), new Map());
      byYear.get(Number(yr))!.set(race, val);
    }
  }
  const RACE_NAME: Record<string, string> = { black: 'Black alone', white: 'White alone, not Hispanic', hispanic: 'Hispanic or Latino', aian: 'American Indian/Alaska Native alone', asian: 'Asian alone' };

  it('has one entry per shard id and no tool id twice', () => {
    expect(new Set(LOCAL_SERIES.map((s) => s.shardId)).size).toBe(LOCAL_SERIES.length);
    const all = LOCAL_SERIES.flatMap((s) => s.analyzeIds);
    expect(new Set(all).size).toBe(all.length);
  });

  for (const s of LOCAL_SERIES) {
    it(`${s.shardId} is in the registry as an ACS race-iteration series with the Census source`, () => {
      const e = registry[s.shardId];
      expect(e).toBeDefined();
      expect(e.race_basis).toBe('acs_iteration');
      expect(e.source).toMatch(/^U\.S\. Census Bureau, American Community Survey/);
      expect(e.unit).toBeTruthy();
    });

    it(`${s.shardId}: the state shard value equals the statewide ${s.analyzeIds[0]} value for every group the tools publish`, () => {
      const byYear = stateRows.get(s.shardId);
      expect(byYear).toBeDefined();
      const latest = byYear!.get(Math.max(...byYear!.keys()))!;
      let compared = 0;
      for (const [k, name] of Object.entries(RACE_NAME)) {
        const row = canon.find((r) => r.geography_id === 'NE' && s.analyzeIds.includes(r.indicator_id) && r.race_group === name);
        if (!row || row.value == null) continue;
        expect(latest.get(k)).toBeCloseTo(row.value, 1); // the shard rounds rates to 2 decimals
        compared++;
      }
      // the unemployment ids are not carried in the statewide canonical file (the tools read the legacy ACS series there)
      if (!/unemployment/.test(s.shardId)) expect(compared).toBeGreaterThanOrEqual(4);
    });
  }

  it('the source line names Census ACS 5-year and the race basis', () => {
    expect(LOCAL_SERIES_SOURCE.name).toMatch(/American Community Survey 5-year/);
    expect(LOCAL_SERIES_SOURCE.raceBasis).toMatch(/White alone, not Hispanic/);
    expect(acsFiveYearLabel(2024)).toBe('ACS 2020–2024');
  });

  it('every legacy county-file id maps to a canonical id of the table', () => {
    for (const target of Object.values(LEGACY_LOCAL_IDS)) expect(LOCAL_ANALYZE_IDS.has(target)).toBe(true);
  });
});

describe('buildLocalRows', () => {
  it('Douglas County: one same-year row per tool id and group, canonical ids, uninsured now included, no "all" group', () => {
    const rows = buildLocalRows(shard('county', '31055'), '31055');
    const unins = rows.filter((r) => r.indicator_id === 'acs5_2024.uninsured');
    expect(unins.map((r) => r.race_group).sort()).toEqual(['aian', 'asian', 'black', 'hispanic', 'multiracial', 'nhpi', 'white']);
    expect(new Set(unins.map((r) => r.year)).size).toBe(1);
    expect(unins[0].year).toBe(2024);
    expect(rows.every((r) => LOCAL_ANALYZE_IDS.has(r.indicator_id) && r.geography_id === '31055' && r.value != null)).toBe(true);
    expect(rows.some((r) => r.race_group === 'all')).toBe(false);
    const keys = rows.map((r) => `${r.indicator_id}|${r.race_group}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('Douglas uninsured values equal the shard values (no invented numbers)', () => {
    const sh = shard('county', '31055');
    const rows = buildLocalRows(sh, '31055');
    const black = rows.find((r) => r.indicator_id === 'acs5_2024.uninsured' && r.race_group === 'black')!;
    const src = sh.rows.find((r) => sh.ind[r[0]][0] === 'acs5_c27001_uninsured_pct' && sh.race[r[1]][0] === 'black' && Number(r[2]) === 2024 && r[3] != null)!;
    expect(black.value).toBe(src[3]);
  });

  it('Omaha (place shard): rows carry the city id and level', () => {
    const rows = buildLocalRows(shard('place', 'city_omaha'), 'City:Omaha');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.geography_id === 'City:Omaha' && r.geography_level === 'place')).toBe(true);
    expect(rows.some((r) => r.indicator_id === 'acs5_2024.uninsured')).toBe(true);
  });

  it('Archer (place shard): homeownership is all suppressed and poverty is only a 2012 estimate, so neither is returned', () => {
    // 'city_archer_cdp' is a twin spelling of the same place (public/data/place_aliases.json): it reads the sibling's shard
    for (const key of ['city_archer', 'city_archer_cdp']) {
      const rows = buildLocalRows(shard('place', resolvePlaceSlug(key)), 'City:Archer');
      expect(rows.some((r) => r.indicator_id === 'acs5_2024.homeownership')).toBe(false);
      expect(rows.some((r) => r.indicator_id === 'acs5_2024.poverty_rate')).toBe(false);
      expect(rows.every((r) => Number(r.year) >= 2024)).toBe(true);
    }
  });

  it('a rural county keeps only published cells (Arthur: most groups suppressed)', () => {
    const sh = shard('county', '31005');
    const rows = buildLocalRows(sh, '31005');
    const pub = sh.rows.filter((r) => sh.ind[r[0]][0] === 'acs5_c27001_uninsured_pct' && r[4] === 0 && r[3] != null && Number(r[2]) === 2024).length;
    expect(rows.filter((r) => r.indicator_id === 'acs5_2024.uninsured').length).toBeLessThanOrEqual(pub);
    expect(rows.filter((r) => r.indicator_id === 'acs5_2024.uninsured').length).toBeLessThan(7);
  });

  it('Howard County AIAN income is not taken from the pre-2013 estimate ($4,318, margin $59,223)', () => {
    const rows = buildLocalRows(shard('county', '31093'), '31093');
    expect(rows.find((r) => r.indicator_id === 'acs5_2024.median_household_income' && r.race_group === 'aian')).toBeUndefined();
    expect(JSON.stringify(rows)).not.toContain('4318');
  });

  it('every group of a series comes from the same year and carries its margin of error', () => {
    const rows = buildLocalRows(shard('county', '31093'), '31093');
    const byInd = new Map<string, Set<number>>();
    for (const r of rows) byInd.set(r.indicator_id, (byInd.get(r.indicator_id) ?? new Set()).add(Number(r.year)));
    for (const [, years] of byInd) expect(years.size).toBe(1);
    const white = rows.find((r) => r.indicator_id === 'acs5_2024.median_household_income' && r.race_group === 'white');
    expect((white as unknown as { moe?: number }).moe).toBeGreaterThan(0);
  });

  it('carries the Census-verified Douglas County unemployment values (the removed legacy rows said otherwise)', () => {
    const rows = buildLocalRows(shard('county', '31055'), '31055');
    const get = (race: string) => rows.find((r) => r.indicator_id === 'acs5_2024.unemployment_rate' && r.race_group === race)!.value as number;
    expect(get('black')).toBeCloseTo(10.12, 2);
    expect(get('white')).toBeCloseTo(2.79, 2);
  });

  it('the tools that read two ids for one series get both', () => {
    const rows = buildLocalRows(shard('county', '31055'), '31055');
    const a = rows.find((r) => r.indicator_id === 'acs5_2024.bachelors_or_higher' && r.race_group === 'black')!;
    const b = rows.find((r) => r.indicator_id === 'acs5_2024.bachelor_s_or_higher_25' && r.race_group === 'black')!;
    expect(a.value).toBe(b.value);
  });
});

describe('loadGeoShardRows', () => {
  it('fetches only the selected geography shard, once', async () => {
    const f = mockFetchWith({ 'county/31109': shard('county', '31109') });
    const rows = await loadGeoShardRows('31109');
    await loadGeoShardRows('31109');
    expect(rows.length).toBeGreaterThan(0);
    // the geography's file once (a second load is cached), plus the level's parts manifest once (404 = not split); no other shard
    const urls = f.mock.calls.map((c) => c[0]);
    expect(urls.filter((u) => u !== '/data/geo_shards/county-parts.json')).toEqual(['/data/geo_shards/county/31109.json']);
    expect(urls.filter((u) => u === '/data/geo_shards/county-parts.json').length).toBeLessThanOrEqual(1);
  });

  it('fetches the place shard for a city', async () => {
    const f = mockFetchWith({ 'place/city_lincoln': shard('place', 'city_lincoln') });
    const rows = await loadGeoShardRows('City:Lincoln');
    expect(f.mock.calls[0][0]).toBe('/data/geo_shards/place/city_lincoln.json');
    expect(rows.every((r) => r.geography_id === 'City:Lincoln')).toBe(true);
  });

  it('Nebraska has no shard to load', async () => {
    const f = mockFetchWith({});
    await expect(loadGeoShardRows('NE')).resolves.toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });

  it('does not cache a failed load, and rejects a body that is not a shard', async () => {
    mockFetchWith({});
    await expect(loadGeoShardRows('31999')).rejects.toThrow('HTTP 404');
    mockFetchWith({ 'county/31999': {} });
    await expect(loadGeoShardRows('31999')).rejects.toThrow('not a shard');
    mockFetchWith({ 'county/31999': shard('county', '31055') });
    await expect(loadGeoShardRows('31999')).resolves.toBeDefined();
  });
});
