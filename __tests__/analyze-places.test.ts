/**
 * Round 9 (F4): the place list behind the /analyze geography search. 622 places, spelled as the crosswalk spells them, each with its shard.
 */
import fs from 'fs';
import path from 'path';
import { placesFromCrosswalk, searchPlaces, placeGeoId, plain } from '@/lib/analyze-places';
import { geoShardTarget } from '@/lib/analyze-geo-shard';
import { resolvePlaceSlug } from '@/lib/place-alias';
import GEO_OPTIONS from '@/public/data/analyze_geo_options.json';

const DATA = path.join(process.cwd(), 'public/data');
const crosswalk = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_crosswalk.json'), 'utf8'));
const places = placesFromCrosswalk(crosswalk);
// The crosswalk is the list: its place entries (593 once the 28 twin "X CDP" spellings and "Boys Town" were folded into their siblings by
// public/data/place_aliases.json), never a number typed here.
const CROSSWALK_PLACES = (crosswalk as Array<{ geography_type?: string }>).filter((e) => e.geography_type === 'place').length;

describe('placesFromCrosswalk', () => {
  it('lists every place of the crosswalk (incl. the census-designated places) and nothing else', () => {
    expect(CROSSWALK_PLACES).toBeGreaterThan(500);
    expect(places).toHaveLength(CROSSWALK_PLACES);
    expect(new Set(places.map((p) => p.id)).size).toBe(CROSSWALK_PLACES);
    expect(places.some((p) => /^\d/.test(p.name) || /ZCTA|Tract/i.test(p.name))).toBe(false);
  });

  it('every place has a place shard under its id', () => {
    const missing = places.filter((p) => !fs.existsSync(path.join(DATA, 'geo_shards', 'place', `${resolvePlaceSlug(p.id)}.json`))); // a twin place ("Archer CDP") has no shard of its own: its rows are in its sibling's
    expect(missing).toEqual([]);
  });

  it('CDP names are spelled "Berea CDP, NE": CDP in capitals, the name in its own casing', () => {
    const cdps = places.filter((p) => /\bCDP\b/i.test(p.name));
    expect(cdps.length).toBeGreaterThan(0);
    for (const p of cdps) {
      expect(p.name).toMatch(/^[A-Z][^,]* CDP, NE$/);
      expect(p.name).not.toBe(p.name.toUpperCase());
    }
    expect(places.find((p) => p.id === 'city_berea_cdp')!.name).toBe('Berea CDP, NE');
  });

  it('names keep their own casing: McCook, O\'Neill, St. Paul', () => {
    const names = new Set(places.map((p) => p.name));
    for (const n of ["McCook, NE", "O'Neill, NE", 'St. Paul, NE', 'Omaha, NE']) expect(names.has(n)).toBe(true);
  });

  it('is sorted by name', () => {
    const names = places.map(plain);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  });
});

describe('searchPlaces', () => {
  it('"arch" finds Archer first (its twin spelling "Archer CDP" is folded into it); never more than 8', () => {
    const r = searchPlaces(places, 'arch');
    expect(r[0].name).toBe('Archer, NE');
    expect(r.some((p) => p.id === 'city_archer_cdp')).toBe(false);
    expect(r.length).toBeLessThanOrEqual(8);
  });

  it('"mccook" finds McCook; case and punctuation do not matter', () => {
    expect(searchPlaces(places, 'MCCOOK')[0].id).toBe('city_mccook');
    expect(searchPlaces(places, "oneill")[0].name).toBe("O'Neill, NE");
    expect(searchPlaces(places, 'st. paul')[0].name).toBe('St. Paul, NE');
  });

  it('a word inside a name matches ("island" -> Grand Island)', () => {
    expect(searchPlaces(places, 'island').map((p) => p.name)).toContain('Grand Island, NE');
  });

  it('an empty or unmatched query matches nothing', () => {
    expect(searchPlaces(places, '')).toEqual([]);
    expect(searchPlaces(places, '   ')).toEqual([]);
    expect(searchPlaces(places, 'zzzzqq')).toEqual([]);
  });

  it('"cdp" lists census-designated places', () => {
    const r = searchPlaces(places, 'cdp', 100);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((p) => /CDP/.test(p.name))).toBe(true);
  });
});

describe('placeGeoId and geoShardTarget', () => {
  const known = (GEO_OPTIONS as unknown as { cities: { id: string }[] }).cities.map((c) => ({ id: c.id, shardKey: geoShardTarget(c.id)?.key ?? null }));

  it('the ten cities of the select keep their "City:" id', () => {
    const omaha = places.find((p) => p.id === 'city_omaha')!;
    expect(placeGeoId(omaha, known)).toBe('City:Omaha');
    const gi = places.find((p) => p.id === 'city_grand_island')!;
    expect(placeGeoId(gi, known)).toBe('City:Grand Island');
  });

  it('every other place uses its shard id, and that id is its shard', () => {
    const berea = places.find((p) => p.id === 'city_berea_cdp')!;
    expect(placeGeoId(berea, known)).toBe('city_berea_cdp');
    expect(geoShardTarget('city_berea_cdp')).toEqual({ level: 'place', key: 'city_berea_cdp' });
    expect(geoShardTarget('city_archer_cdp')).toEqual({ level: 'place', key: 'city_archer' }); // a twin id (an old link) reads its sibling's shard (lib/place-aliases.json)
    expect(geoShardTarget("city_o'neill")).toEqual({ level: 'place', key: "city_o'neill" });
  });

  it('every place of the crosswalk resolves to a shard that exists', () => {
    for (const p of places) {
      const id = placeGeoId(p, known);
      const t = geoShardTarget(id)!;
      expect(t.level).toBe('place');
      expect(fs.existsSync(path.join(DATA, 'geo_shards', 'place', `${t.key}.json`))).toBe(true);
    }
  });
});
