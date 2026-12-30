/**
 * RES-1: /results?geo=3137000&geoType=place rendered the raw FIPS "3137000" in the h1, breadcrumb and the
 * server-rendered <title>. resolveGeoName had no branch for a 7-digit Nebraska place FIPS (the id the data layer
 * uses; public/data/geo_place_bridge.json is the authority). Worse, 97 of the 593 place FIPS start with five digits
 * that happen to be a county FIPS (3100380 = Agnew starts 31003 = Antelope County), so the IPUMS-truncation branch
 * would have named them as a county.
 */
import fs from 'fs';
import path from 'path';

jest.mock('@/components/results-client', () => ({ __esModule: true, default: () => null }));

import { resolveGeoName } from '@/lib/geo-name';
import placeAliases from '../lib/place-aliases.json';
import { generateMetadata } from '../app/results/page';

interface BridgeRow { place_fips: string; name: string; city_id: string; crosswalk_id: string; in_crosswalk: boolean }
const bridge: BridgeRow[] = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''),
);

// the bridge keeps the machine name ("Boys"); the reader name is the crosswalk display_name ("Boys Town, NE") where there is one
const bridgeReaderName = (b: BridgeRow): string => {
  const cw = crosswalkPlaces.find((p) => p.geography_id === b.crosswalk_id);
  return cw?.display_name ? cw.display_name.replace(/,\s*NE$/, '') : b.name;
};

describe('resolveGeoName: Nebraska place FIPS', () => {
  test('3137000 with geoType=place is Omaha', () => {
    expect(resolveGeoName('3137000', 'place')).toBe('Omaha, Nebraska');
  });

  test('also resolves with no geoType, geoType=city, and geoType=cdp', () => {
    expect(resolveGeoName('3137000')).toBe('Omaha, Nebraska');
    expect(resolveGeoName('3137000', 'city')).toBe('Omaha, Nebraska');
    expect(resolveGeoName('3137000', 'cdp')).toBe('Omaha, Nebraska');
  });

  test('matches the in-app city_omaha / City:Omaha forms exactly (one name per place)', () => {
    expect(resolveGeoName('3137000', 'place')).toBe(resolveGeoName('city_omaha', 'place'));
    expect(resolveGeoName('3137000', 'place')).toBe(resolveGeoName('City:Omaha', 'place'));
  });

  test('every place in geo_place_bridge.json resolves to "<name>, Nebraska" (no raw FIPS left)', () => {
    expect(bridge.length).toBeGreaterThan(500);
    const wrong = bridge
      .filter((b) => resolveGeoName(b.place_fips, 'place') !== `${bridgeReaderName(b)}, Nebraska`)
      .map((b) => `${b.place_fips} -> ${resolveGeoName(b.place_fips, 'place')} (want ${bridgeReaderName(b)}, Nebraska)`);
    expect(wrong).toEqual([]);
  });

  test('place FIPS whose first five digits are a county FIPS are not renamed as that county', () => {
    // Agnew 3100380 starts 31003 (Antelope County)
    expect(resolveGeoName('3100380', 'place')).toBe('Agnew, Nebraska');
    expect(resolveGeoName('3100380')).toBe('Agnew, Nebraska');
    const collide = bridge.filter((b) => /^31(0[0-9][13579]|1[0-7][13579]|18[135])$/.test(b.place_fips.slice(0, 5)));
    expect(collide.length).toBeGreaterThan(50);
    for (const b of collide) expect(resolveGeoName(b.place_fips, 'place')).not.toMatch(/County/);
  });

  test('an unknown 7-digit id is not given a made-up name', () => {
    expect(resolveGeoName('3199999', 'place')).toBe('3199999');
    expect(resolveGeoName('3199999')).toBe('3199999');
  });

  test('existing forms are unchanged', () => {
    expect(resolveGeoName('31055')).toBe('Douglas County, Nebraska');
    expect(resolveGeoName('68102')).toBe('ZIP Code 68102, Nebraska');
    expect(resolveGeoName('31055000200', 'tract')).toMatch(/^Census Tract 2, Douglas County/);
    expect(resolveGeoName('NE')).toBe('Nebraska (Statewide)');
    expect(resolveGeoName('city_omaha')).toBe('Omaha, Nebraska');
  });
});

describe('server-rendered <title> for a place-FIPS URL', () => {
  test('generateMetadata names the place, not the raw FIPS', async () => {
    const md = await generateMetadata({ searchParams: { geo: '3137000', geoType: 'place' } });
    expect(md.title).toBe('Omaha, Nebraska Equity Data');
    expect(String(md.description)).toContain('Omaha, Nebraska');
    expect(String(md.title)).not.toContain('3137000');
  });
});

// ── R2: CDP and Mc-names kept their casing (the page used to title-case the slug: "Archer Cdp", "Mccook") ──────────
interface CrosswalkRow { geography_id: string; geography_type: string; name: string; display_name?: string }
// The crosswalk keeps a machine key in `name` ("Boys, NE": the shard ids resolve a place by it) and adds `display_name` ("Boys Town, NE") where the Census name differs.
const readerName = (p: CrosswalkRow): string => p.display_name ?? p.name;
const crosswalk: CrosswalkRow[] = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''),
);
const crosswalkPlaces = crosswalk.filter((r) => r.geography_type === 'place');

describe('resolveGeoName: place ids keep the name the crosswalk gives them', () => {
  test('Archer CDP keeps "CDP"', () => {
    expect(resolveGeoName('city_archer_cdp')).toBe('Archer CDP, Nebraska');
    expect(resolveGeoName('city_archer_cdp', 'place')).toBe('Archer CDP, Nebraska');
    expect(resolveGeoName('City:Archer CDP')).toBe('Archer CDP, Nebraska');
  });

  test('Mc names, AFB and abbreviations are not flattened by title-casing', () => {
    expect(resolveGeoName('city_mccook')).toBe('McCook, Nebraska');
    expect(resolveGeoName('city_mccool_junction')).toBe('McCool Junction, Nebraska');
    expect(resolveGeoName('city_offutt_afb')).toBe('Offutt AFB, Nebraska');
    expect(resolveGeoName('city_st._libory_cdp')).toBe('St. Libory CDP, Nebraska');
  });

  test('every place in geo_crosswalk.json resolves to its own name, "Name, Nebraska"', () => {
    // 593 places: the crosswalk held 622 until the 29 twin spellings ("City:Archer CDP" beside "City:Archer", "City:Boys Town" beside "City:Boys") were retired on purpose: they are ONE place each, so the
    // sibling keeps the crosswalk entry and lib/place-aliases.json maps the twin id to it (every reader and the shard builder resolve the alias). The next test pins that the drop is exactly the alias list.
    expect(crosswalkPlaces.length).toBeGreaterThanOrEqual(593);
    const wrong = crosswalkPlaces
      .filter((p) => resolveGeoName(p.geography_id) !== readerName(p).replace(/,\s*NE$/, ', Nebraska'))
      .map((p) => `${p.geography_id} -> ${resolveGeoName(p.geography_id)} (want ${readerName(p).replace(/,\s*NE$/, ', Nebraska')})`);
    expect(wrong).toEqual([]);
  });

  test('the 29 retired twin places are exactly the alias list: no twin in the crosswalk, every sibling in it, and the twin id still resolves to its own name', () => {
    const ids = new Set(crosswalkPlaces.map((p) => p.geography_id));
    const slug = (x: string) => x.replace(/[\s:]+/g, '_').toLowerCase();
    const pairs = Object.entries(placeAliases as Record<string, string>);
    expect(pairs.length).toBe(29);
    for (const [twin, sibling] of pairs) {
      expect(ids.has(slug(twin))).toBe(false);
      expect(ids.has(slug(sibling))).toBe(true);
      expect(resolveGeoName(slug(twin))).toMatch(/, Nebraska$/);
    }
    expect(ids.size).toBe(crosswalkPlaces.length); // no duplicate place id
  });

  test('Boys Town (Census place 3106015, a village) reads "Boys Town", not the machine key "Boys"', () => {
    expect(resolveGeoName('city_boys')).toBe('Boys Town, Nebraska');
    expect(resolveGeoName('3106015', 'place')).toBe('Boys Town, Nebraska');
    expect(crosswalkPlaces.find((p) => p.geography_id === 'city_boys')?.display_name).toBe('Boys Town, NE');
  });

  test('an id the tables do not know still reads as a name, with CDP in capitals', () => {
    expect(resolveGeoName('city_zz_new_place_cdp')).toBe('Zz New Place CDP, Nebraska');
  });

  test('the server-rendered <title> and description keep the casing', async () => {
    const md = await generateMetadata({ searchParams: { geo: 'city_archer_cdp' } });
    expect(md.title).toBe('Archer CDP, Nebraska Equity Data');
    expect(String(md.description)).toContain('Archer CDP, Nebraska');
    expect(String(md.title)).not.toMatch(/Cdp/);
  });
});

describe('placeShardIdForFips: the bridge from a Census place code to the shard / crosswalk id', () => {
  const { placeShardIdForFips } = require('@/lib/geo-name') as typeof import('@/lib/geo-name');
  test('Omaha and Lincoln', () => {
    expect(placeShardIdForFips('3137000')).toBe('city_omaha');
    expect(placeShardIdForFips('3128000')).toBe('city_lincoln');
  });
  test('every place in geo_place_bridge.json maps to its own crosswalk_id (the shard id)', () => {
    const wrong = bridge.filter((b) => placeShardIdForFips(b.place_fips) !== b.crosswalk_id).map((b) => `${b.place_fips} -> ${placeShardIdForFips(b.place_fips)} (want ${b.crosswalk_id})`);
    expect(wrong).toEqual([]);
  });
  test('unknown codes and other shapes map to null', () => {
    expect(placeShardIdForFips('3199999')).toBeNull();
    expect(placeShardIdForFips('31055')).toBeNull();
    expect(placeShardIdForFips('')).toBeNull();
    expect(placeShardIdForFips('city_omaha')).toBeNull();
  });
});
