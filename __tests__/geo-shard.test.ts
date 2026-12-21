import fs from 'fs';
import path from 'path';
import { encodeShard, decodeShard, shardKeyOf, shardUrl } from '@/lib/geo-shard';
import { ADDITIONAL_DATA_FILES } from '@/lib/data-registry';

describe('geo-shard codec', () => {
  const base = { indicator_id: 'acs5_x', indicator: 'X rate', domain: 'housing', unit: 'percent', geography_level: 'zcta', geography_id: '68104' };

  test('shardKeyOf normalises ids per level', () => {
    expect(shardKeyOf({ geography_level: 'state', geography_id: 'NE' })).toEqual({ level: 'state', id: '31', gid: '31' });
    expect(shardKeyOf({ geography_level: 'county', geography_id: '31055' })).toEqual({ level: 'county', id: '31055', gid: '31055' });
    expect(shardKeyOf({ geography_level: 'zcta', geography_id: '68104' })?.id).toBe('68104');
    expect(shardKeyOf({ geography_level: 'tract', geography_id: '31055000100' })?.id).toBe('31055000100');
    expect(shardKeyOf({ geography_level: 'place', geography_id: 'City:Omaha', geography_name: 'Omaha' })).toEqual({ level: 'place', id: 'city_omaha', gid: 'City:Omaha', gn: 'Omaha' });
    expect(shardKeyOf({ geography_level: 'place', geography_id: "City:O'Neill" })?.id).toBe("city_o'neill");
    expect(shardKeyOf({ geography_level: 'nope', geography_id: '1' })).toBeNull();
    expect(shardKeyOf({ geo_type: 'county', geo_code_long: '04000000000310055' })?.id).toBe('10055'.length === 5 ? '10055' : '');
  });

  test('round trip keeps every value, suppression state, reason, measure and extras', () => {
    const rows = [
      { ...base, race_group: 'black', raceth_label: 'Black', year: 2024, value: 12.5 },
      { ...base, race_group: 'white', raceth_label: 'White', year: 2024, value: '9.25' },
      { ...base, race_group: 'aian', raceth_label: 'Native American', year: 2024, value: null, suppressed: true, suppression_reason: 'low_n' },
      { ...base, race_group: 'nhpi', raceth_label: 'Pacific Islander', year: 2024, value: null, suppressed: true },
      { ...base, race_group: 'all', raceth_label: 'All', year: 2023, value: 0, measure: 'count', period: '2019-2023', quality_flag: 'omaha_pd_partial' },
    ];
    const shard = encodeShard({ level: 'zcta', id: '68104', gid: '68104' }, rows);
    const dec = decodeShard(JSON.parse(JSON.stringify(shard)));
    expect(dec).toHaveLength(5);
    expect(dec[0]).toMatchObject({ indicator_id: 'acs5_x', indicator: 'X rate', domain: 'housing', unit: 'percent', geography_id: '68104', geography_level: 'zcta', race_group: 'black', raceth_label: 'Black', value: 12.5, year: 2024 });
    expect(dec[1].value).toBe(9.25);
    expect(dec[2]).toMatchObject({ value: null, suppressed: true, suppression_reason: 'low_n' });
    expect(dec[3]).toMatchObject({ value: null, suppressed: true });
    expect(dec[3].suppression_reason).toBeUndefined();
    expect(dec[4]).toMatchObject({ value: 0, measure: 'count', period: '2019-2023', quality_flag: 'omaha_pd_partial', year: 2023 });
    expect(dec[0].suppressed).toBeUndefined();
  });

  test('moe and tract_boundaries survive the round trip (CV display rule needs moe)', () => {
    const rows = [
      { ...base, race_group: 'black', raceth_label: 'Black', year: 2024, value: 31.8, moe: 22.6 },
      { ...base, race_group: 'white', raceth_label: 'White', year: 2024, value: 4.1 },
      { ...base, race_group: 'all', raceth_label: 'All', year: 2017, value: 7, moe: 1.2, tract_boundaries: '2010' },
    ];
    const dec = decodeShard(JSON.parse(JSON.stringify(encodeShard({ level: 'zcta', id: '68801', gid: '68801' }, rows))));
    expect(dec[0].moe).toBe(22.6);
    expect(dec[1].moe).toBeUndefined();
    expect(dec[2]).toMatchObject({ moe: 1.2, tract_boundaries: '2010' });
  });

  test('place shards keep City:<Name> as geography_id and the place name', () => {
    const k = shardKeyOf({ geography_level: 'place', geography_id: 'City:Omaha', geography_name: 'Omaha' })!;
    const dec = decodeShard(encodeShard(k, [{ ...base, geography_level: 'place', geography_id: 'City:Omaha', geography_name: 'Omaha', race_group: 'all', year: 2024, value: 1 }]));
    expect(dec[0]).toMatchObject({ geography_id: 'City:Omaha', geography_level: 'place', geography_name: 'Omaha' });
  });

  test('the compact format is much smaller than row-per-cell JSON', () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({ ...base, race_group: 'black', raceth_label: 'Black', year: 2015 + (i % 10), value: i / 7, measure: '' }));
    const shard = encodeShard({ level: 'zcta', id: '68104', gid: '68104' }, rows);
    expect(JSON.stringify(shard).length).toBeLessThan(JSON.stringify(rows).length / 4);
  });

  test('domains are canonicalised so the catalog and /results agree', () => {
    const k = { level: 'state', id: '31', gid: '31' };
    const dec = decodeShard(encodeShard(k, [
      { ...base, geography_level: 'state', geography_id: '31', domain: 'justice', race_group: 'all', year: 2024, value: 1 },
      { ...base, geography_level: 'state', geography_id: '31', domain: 'criminal_justice', race_group: 'all', year: 2024, value: 2 },
      { ...base, geography_level: 'state', geography_id: '31', domain: 'demographic', race_group: 'all', year: 2024, value: 3 },
    ]));
    expect(dec.map((d) => d.domain)).toEqual(['criminal_justice', 'criminal_justice', 'demographics']);
  });

  test('shardUrl encodes unsafe characters', () => {
    expect(shardUrl('place', "city_o'neill")).toBe("/data/geo_shards/place/city_o'neill.json");
    expect(shardUrl('place', 'city_st._paul')).toBe('/data/geo_shards/place/city_st._paul.json');
    expect(shardUrl('zcta', '68104')).toBe('/data/geo_shards/zcta/68104.json');
  });
});

// Registry <-> shard index consistency (cheap: reads index.json only; the full source re-count
// lives in scripts/data-pull/wiring/verify-shards.mjs).
describe('registered shard entries', () => {
  const root = path.resolve(__dirname, '..');
  const shardEntries = (ADDITIONAL_DATA_FILES as any[]).filter((e) => e.shard === true);
  const indexPath = path.join(root, 'public', 'data', 'geo_shards', 'index.json');

  test('every shard-flagged entry is covered by geo_shards/index.json and has its shard files', () => {
    if (shardEntries.length === 0) return; // nothing registered yet
    expect(fs.existsSync(indexPath)).toBe(true);
    const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    const built = new Set<string>(index.sources);
    for (const e of shardEntries) expect(built.has(String(e.url).replace(/^\/data\//, ''))).toBe(true);
    for (const [level, ids] of Object.entries<any>(index.levels)) {
      for (const id of Object.keys(ids)) expect(fs.existsSync(path.join(root, 'public', 'data', 'geo_shards', level, `${id}.json`))).toBe(true);
    }
  });
});
