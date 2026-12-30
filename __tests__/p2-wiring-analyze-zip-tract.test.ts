/**
 * R-2 a9: the Analyze banner can pick a ZIP code area (611) or a census tract (711), not only a county or a place.
 * Real crosswalk, real shards: every ZIP and tract of the crosswalk must reach its shard through geoShardTarget.
 */
import fs from 'fs';
import path from 'path';
import { geoShardTarget, loadGeoShard, resetGeoShardCache } from '@/lib/analyze-geo-shard';
import { zipsFromCrosswalk, tractsFromCrosswalk, searchZips, searchTracts, areaGeoId } from '@/lib/analyze-areas';
import { geoKind } from '@/lib/analyze-places';
import { geoShardBody } from './helpers/geo-shard-serve';

const DATA = path.join(process.cwd(), 'public/data');
const crosswalk = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_crosswalk.json'), 'utf8'));
const zips = zipsFromCrosswalk(crosswalk);
const tracts = tractsFromCrosswalk(crosswalk);

describe('geoShardTarget reads ZIP and tract banner ids', () => {
  it('maps ZIP:68104 to the zcta shard and Tract:31055000200 to the tract shard', () => {
    expect(geoShardTarget('ZIP:68104')).toEqual({ level: 'zcta', key: '68104' });
    expect(geoShardTarget('Tract:31055000200')).toEqual({ level: 'tract', key: '31055000200' });
  });
  it('rejects ids that are not 5 or 11 digits, and keeps county / city / Nebraska as they were', () => {
    expect(geoShardTarget('ZIP:123')).toBeNull();
    expect(geoShardTarget('ZIP:../x')).toBeNull();
    expect(geoShardTarget('Tract:3105500020')).toBeNull();
    expect(geoShardTarget('31055')).toEqual({ level: 'county', key: '31055' });
    expect(geoShardTarget('City:Omaha')).toEqual({ level: 'place', key: 'city_omaha' });
    expect(geoShardTarget('NE')).toBeNull();
  });
});

describe('the lists come from the crosswalk and every entry has a shard', () => {
  it('611 ZIP code areas and 711 tracts', () => {
    expect(zips).toHaveLength(611);
    expect(tracts).toHaveLength(711);
  });
  it('every ZIP and every tract reaches an existing shard file through areaGeoId and geoShardTarget', () => {
    for (const a of [...zips, ...tracts]) {
      const t = geoShardTarget(areaGeoId(a))!;
      expect(t).not.toBeNull();
      expect(fs.existsSync(path.join(DATA, 'geo_shards', t.level, `${t.key}.json`))).toBe(true);
    }
  });
  it('names read plainly: "ZIP 68104" and "Census Tract 001400, Hall County, NE"; no "ZCTA5"', () => {
    expect(zips.find((z) => z.id === '68104')!.name).toBe('ZIP 68104');
    expect(tracts.find((t) => t.id === '31079001400')!.name).toBe('Census Tract 001400, Hall County, NE');
    expect([...zips, ...tracts].some((a) => /ZCTA/i.test(a.name))).toBe(false);
  });
});

describe('search', () => {
  it('ZIPs: a typed prefix lists at most 8 ZIPs that start with it, in order; nothing for an empty or non-digit query', () => {
    const m = searchZips(zips, '681');
    expect(m.length).toBeGreaterThan(0);
    expect(m.length).toBeLessThanOrEqual(8);
    expect(m.every((z) => z.id.startsWith('681'))).toBe(true);
    expect(m.map((z) => z.id)).toEqual([...m.map((z) => z.id)].sort());
    expect(searchZips(zips, '')).toEqual([]);
    expect(searchZips(zips, 'abc')).toEqual([]);
    expect(searchZips(zips, '68104').map((z) => z.id)).toEqual(['68104']);
  });
  it('tracts: by county name, by tract number, or by the start of the full 11-digit id', () => {
    const butler = searchTracts(tracts, 'butler');
    expect(butler.length).toBeGreaterThan(0);
    expect(butler.every((t) => /Butler County/.test(t.name))).toBe(true);
    expect(searchTracts(tracts, '31079001400').map((t) => t.id)).toEqual(['31079001400']);
    expect(searchTracts(tracts, '001400').some((t) => t.id === '31079001400')).toBe(true);
    expect(searchTracts(tracts, '')).toEqual([]);
  });
});

describe('the banner geography reads its own shard', () => {
  beforeEach(() => {
    resetGeoShardCache();
    (global as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
      const body = geoShardBody(url);
      return body === undefined ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => body };
    });
  });
  it('ZIP:68104 gives Black and White poverty rows at the zcta level, under the id the banner holds', async () => {
    const { rows } = await loadGeoShard('ZIP:68104');
    const pov = rows.filter((r) => r.indicator_id === 'acs5_2024.poverty_rate');
    expect(pov.some((r) => r.race_group === 'black')).toBe(true);
    expect(pov.some((r) => r.race_group === 'white')).toBe(true);
    expect(rows.every((r) => r.geography_id === 'ZIP:68104' && r.geography_level === 'zcta')).toBe(true);
  });
  it('a tract gives rows at the tract level', async () => {
    const { rows } = await loadGeoShard('Tract:31055000200');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.geography_id === 'Tract:31055000200' && r.geography_level === 'tract')).toBe(true);
  });
});

describe('geoKind names the unit in a sentence', () => {
  it('ZIP code and tract; counties and cities as before', () => {
    expect(geoKind('ZIP:68104', 'ZIP 68104')).toBe('ZIP code');
    expect(geoKind('Tract:31055000200', 'Census Tract 000200, Douglas County, NE')).toBe('tract');
    expect(geoKind('31055', 'Douglas County')).toBe('county');
    expect(geoKind('City:Omaha', 'Omaha')).toBe('city');
  });
});
