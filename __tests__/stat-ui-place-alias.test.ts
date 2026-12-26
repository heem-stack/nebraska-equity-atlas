/**
 * stat-ui: twin place ids (28 "X CDP" spellings and "Boys Town") resolve to their sibling everywhere, so no row is orphaned, and the
 * 'region' level (pooled rural/urban areas) has shard keys. Data file: lib/place-aliases.json (stat-datawriter's; {} = off).
 */
import fs from 'fs';
import path from 'path';
import aliasFile from '@/lib/place-aliases.json';
import {
  getPlaceAliases, isPlaceAlias, isPlaceAliasSlug, placeAliasGroup, resetPlaceAliases, resolvePlaceGid, resolvePlaceSlug, setPlaceAliases, withoutPlaceAliasTwins,
} from '@/lib/place-alias';
import { decodeShard, encodeShard, placeSlug, shardKeyOf, shardUrl } from '@/lib/geo-shard';
import { shardCandidates } from '@/lib/results-format';
import { geoShardTarget } from '@/lib/analyze-geo-shard';
import { placeGeoId, placesFromCrosswalk, searchPlaces } from '@/lib/analyze-places';

const ALIASES = { 'City:Archer CDP': 'City:Archer', 'City:Boys Town': 'City:Boys' };
const base = { indicator_id: 'acs5_b01001_population', indicator: 'Population', domain: 'demographics', unit: 'count', geography_level: 'place', race_group: 'all', raceth_label: 'All' };

afterEach(() => resetPlaceAliases());

describe('the alias file and the off switch', () => {
  it('the bundled file is a flat object of string -> string', () => {
    expect(aliasFile && typeof aliasFile === 'object' && !Array.isArray(aliasFile)).toBe(true);
    for (const [k, v] of Object.entries(aliasFile as Record<string, unknown>)) { expect(typeof k).toBe('string'); expect(typeof v).toBe('string'); }
  });
  it('with no aliases every id resolves to itself', () => {
    setPlaceAliases({});
    expect(getPlaceAliases()).toEqual({});
    expect(resolvePlaceGid('City:Archer CDP')).toBe('City:Archer CDP');
    expect(resolvePlaceSlug('city_archer_cdp')).toBe('city_archer_cdp');
    expect(shardUrl('place', 'city_archer_cdp')).toBe('/data/geo_shards/place/city_archer_cdp.json');
    expect(shardKeyOf({ geography_level: 'place', geography_id: 'City:Archer CDP', geography_name: 'Archer CDP' })).toEqual({ level: 'place', id: 'city_archer_cdp', gid: 'City:Archer CDP', gn: 'Archer CDP' });
    expect(placeAliasGroup('City:Archer')).toEqual([]);
  });
  it('the bundled map is the served file when there is one, and every twin spells a place id whose sibling is a different id', () => {
    const served = path.join(process.cwd(), 'public', 'data', 'place_aliases.json');
    if (fs.existsSync(served)) expect(JSON.parse(fs.readFileSync(served, 'utf8').replace(/^\uFEFF/, ''))).toEqual(aliasFile);
    for (const [twin, sib] of Object.entries(getPlaceAliases())) { expect(twin).toMatch(/^City:/); expect(sib).toMatch(/^City:/); expect(twin).not.toBe(sib); }
  });
});

describe('alias map rules', () => {
  it('resolves chains to the end, ignores self-aliases, cycles and non-strings', () => {
    setPlaceAliases({ 'City:A': 'City:B', 'City:B': 'City:C', 'City:X': 'City:X', 'City:P': 'City:Q', 'City:Q': 'City:P', 'City:N': 5 as unknown as string });
    expect(resolvePlaceGid('City:A')).toBe('City:C');
    expect(resolvePlaceGid('City:B')).toBe('City:C');
    expect(resolvePlaceGid('City:X')).toBe('City:X');
    expect(resolvePlaceGid('City:P')).toBe('City:P');
    expect(resolvePlaceGid('City:Q')).toBe('City:Q');
    expect(resolvePlaceGid('City:N')).toBe('City:N');
    expect(resolvePlaceSlug('city_a')).toBe('city_c');
  });
  it('knows twins and groups', () => {
    setPlaceAliases(ALIASES);
    expect(isPlaceAlias('City:Archer CDP')).toBe(true);
    expect(isPlaceAlias('City:Archer')).toBe(false);
    expect(isPlaceAliasSlug('city_archer_cdp')).toBe(true);
    expect(placeAliasGroup('City:Archer')).toEqual(['City:Archer', 'City:Archer CDP']);
    expect(placeAliasGroup('City:Archer CDP')).toEqual(['City:Archer', 'City:Archer CDP']);
    expect(placeAliasGroup('Archer')).toEqual(['City:Archer', 'City:Archer CDP']);
    expect(placeAliasGroup('City:Omaha')).toEqual([]);
  });
});

describe('an aliased id returns the sibling\u2019s rows (no row is lost)', () => {
  beforeEach(() => setPlaceAliases(ALIASES));

  it('shardKeyOf files a twin\u2019s rows under the sibling\u2019s shard and gid', () => {
    expect(shardKeyOf({ ...base, geography_id: 'City:Archer CDP', geography_name: 'Archer CDP' })).toEqual({ level: 'place', id: 'city_archer', gid: 'City:Archer' });
    expect(shardKeyOf({ ...base, geography_id: 'City:Boys Town' })).toEqual({ level: 'place', id: 'city_boys', gid: 'City:Boys' });
    expect(shardKeyOf({ ...base, geography_id: 'City:Archer', geography_name: 'Archer' })).toEqual({ level: 'place', id: 'city_archer', gid: 'City:Archer', gn: 'Archer' });
    expect(shardKeyOf({ ...base, geography_id: 'City:Omaha', geography_name: 'Omaha' })).toEqual({ level: 'place', id: 'city_omaha', gid: 'City:Omaha', gn: 'Omaha' });
  });

  it('twin rows and sibling rows build ONE shard that holds every row of both', () => {
    const rows = [
      { ...base, geography_id: 'City:Archer', geography_name: 'Archer', year: 2023, value: 100 },
      { ...base, geography_id: 'City:Archer CDP', geography_name: 'Archer CDP', year: 2022, value: 90 },
      { ...base, geography_id: 'City:Archer CDP', geography_name: 'Archer CDP', race_group: 'black', raceth_label: 'Black', year: 2022, value: 3 },
    ];
    const buckets = new Map<string, typeof rows>();
    const keys = new Map<string, NonNullable<ReturnType<typeof shardKeyOf>>>();
    for (const r of rows) { const k = shardKeyOf(r)!; keys.set(k.id, k); buckets.set(k.id, [...(buckets.get(k.id) ?? []), r]); }
    expect([...buckets.keys()]).toEqual(['city_archer']);
    const dec = decodeShard(JSON.parse(JSON.stringify(encodeShard(keys.get('city_archer')!, buckets.get('city_archer')!))));
    expect(dec).toHaveLength(3);
    expect(new Set(dec.map((r) => r.geography_id))).toEqual(new Set(['City:Archer']));
    expect(dec.map((r) => r.value).sort((a, b) => (a as number) - (b as number))).toEqual([3, 90, 100]);
  });

  it('shardUrl, the Results candidates and the Analyze target all land on the sibling\u2019s shard', () => {
    expect(shardUrl('place', 'city_archer_cdp')).toBe('/data/geo_shards/place/city_archer.json');
    expect(shardUrl('place', 'city_archer')).toBe('/data/geo_shards/place/city_archer.json');
    expect(shardUrl('county', 'city_archer_cdp')).toBe('/data/geo_shards/county/city_archer_cdp.json');
    expect(shardCandidates('City:Archer CDP', 'place', null, () => false)).toEqual([{ level: 'place', id: 'city_archer' }]);
    expect(shardCandidates('Boys Town', undefined, null, () => false)).toEqual([{ level: 'place', id: 'city_boys' }, { level: 'place', id: 'boys_town' }]);
    expect(shardCandidates('City:Omaha', 'place', null, () => false)).toEqual([{ level: 'place', id: 'city_omaha' }]);
    expect(geoShardTarget('city_archer_cdp')).toEqual({ level: 'place', key: 'city_archer' });
    expect(geoShardTarget('City:Boys Town')).toEqual({ level: 'place', key: 'city_boys' });
    expect(geoShardTarget('city_omaha')).toEqual({ level: 'place', key: 'city_omaha' });
  });

  it('the sitemap lists the place once, never its twin; the place search keeps the twin\u2019s name findable and its id loads the sibling', () => {
    const cross = [
      { geography_id: 'city_archer', geography_type: 'place', name: 'Archer, NE' },
      { geography_id: 'city_archer_cdp', geography_type: 'place', name: 'Archer CDP, NE' },
      { geography_id: 'city_omaha', geography_type: 'place', name: 'Omaha, NE' },
    ];
    const places = placesFromCrosswalk(cross);
    expect(searchPlaces(places, 'archer cdp').map((p) => p.id)).toEqual(['city_archer_cdp']);
    expect(geoShardTarget(placeGeoId(places.find((p) => p.id === 'city_archer_cdp')!, []))).toEqual({ level: 'place', key: 'city_archer' });
    // lib/seo-geo.ts computeCities (the one source of /nebraska/<place> pages and of app/sitemap.ts) filters its shard list with this
    expect(withoutPlaceAliasTwins(['city_archer', 'city_archer_cdp', 'city_boys', 'city_boys_town', 'city_omaha'])).toEqual(['city_archer', 'city_boys', 'city_omaha']);
  });

  it('seo-geo routes the shard listing through the twin filter and keys its index cache on the alias map', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'lib', 'seo-geo.ts'), 'utf8');
    expect(src).toMatch(/withoutPlaceAliasTwins\(shardIdsOnDisk\(SHARD_DIR, 'place'\)\)/); // the listing also skips part files (stat-ui-seo-geo-parts.test.ts)
    expect(src).toMatch(/JSON\.stringify\(getPlaceAliases\(\)\)/);
  });
});

describe('the bundled alias map against the real site', () => {
  it('no bundled twin is a place page (getCities, the source of /nebraska/<place> and the sitemap)', () => {
    const map = aliasFile as Record<string, string>;
    expect(Object.keys(map).length).toBeGreaterThan(0);
    const { getCities } = require('@/lib/seo-geo') as typeof import('@/lib/seo-geo');
    const shardIds = new Set(getCities().map((c) => c.shardId));
    for (const twin of Object.keys(map)) expect(shardIds.has(placeSlug(twin))).toBe(false);
  }, 280000);
});

describe('the v1 decoder refuses a v2 shard instead of dropping its margin-of-error columns', () => {
  it('throws for v2 and still decodes v1', () => {
    const v1 = encodeShard({ level: 'zcta', id: '68104', gid: '68104' }, [{ ...base, geography_level: 'zcta', geography_id: '68104', year: 2024, value: 1 }]);
    expect(decodeShard(v1)).toHaveLength(1);
    expect(() => decodeShard({ ...(v1 as object), v: 2 } as never)).toThrow(/decodeShardAny/);
  });
});

describe("the 'region' level (pooled rural/urban areas)", () => {
  it('has shard keys: the id keeps its colon in the gid and is a legal file name as the shard id', () => {
    expect(shardKeyOf({ geography_level: 'region', geography_id: 'rural_pool:rucc_4_9', geography_name: 'Nonmetro (RUCC 4-9)' })).toEqual({ level: 'region', id: 'rural_pool_rucc_4_9', gid: 'rural_pool:rucc_4_9', gn: 'Nonmetro (RUCC 4-9)' });
    expect(shardKeyOf({ geography_level: 'region', geography_id: '' })).toBeNull();
    expect(shardUrl('region', 'rural_pool_rucc_4_9')).toBe('/data/geo_shards/region/rural_pool_rucc_4_9.json');
  });
  it('round-trips: the decoded rows carry the pool id as geography_id and level region', () => {
    const k = shardKeyOf({ geography_level: 'region', geography_id: 'rural_pool:rucc_4_9' })!;
    const dec = decodeShard(encodeShard(k, [{ ...base, geography_level: 'region', geography_id: 'rural_pool:rucc_4_9', year: 2024, value: 12 }]));
    expect(dec[0]).toMatchObject({ geography_id: 'rural_pool:rucc_4_9', geography_level: 'region', value: 12 });
  });
  it('a region id is never treated as a place twin', () => {
    setPlaceAliases(ALIASES);
    expect(shardKeyOf({ geography_level: 'region', geography_id: 'rural_pool:x' })?.gid).toBe('rural_pool:x');
  });
});
