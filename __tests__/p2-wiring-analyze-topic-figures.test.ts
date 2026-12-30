/**
 * R-2 a10: the figures of a topic's headline measure for the selected geography. One year, one row per published group, nothing borrowed from
 * an older year, nothing made up for a group the shard has no value for.
 */
import { headlineFigure, RACE_ORDER } from '@/lib/analyze-topic-figures';
import { ANALYZE_TOPICS } from '@/lib/analyze-topics';
import { loadGeoRows, type DecodedRow, type ShardFetcher } from '@/lib/geo-shard';
import { geoShardBody } from './helpers/geo-shard-serve';

const row = (race: string, year: number | string, value: number | null, extra: Partial<DecodedRow> = {}): DecodedRow => ({
  indicator_id: 'x', geography_id: '31', geography_level: 'state', race_group: race, year, value, ...extra,
});

describe('headlineFigure', () => {
  it('uses the newest year in which any group is published, and only the groups published in that year', () => {
    const f = headlineFigure([row('black', 2020, 10), row('white', 2018, 5), row('black', 2018, 9), row('hispanic', 2020, null, { suppressed: true }), row('asian', 2020, 7)], 'x');
    expect(f.year).toBe(2020);
    expect(f.groups.map((g) => [g.race, g.value])).toEqual([['black', 10], ['asian', 7]]);
  });
  it('lists groups in the fixed order (Black, White, Hispanic, Asian, AIAN, NHPI, Two or more), ignores the all-residents group and unknown groups', () => {
    const f = headlineFigure([row('asian', 2022, 1), row('all', 2022, 9), row('white', 2022, 2), row('martian', 2022, 3), row('black', 2022, 4), row('multiracial', 2022, 5)], 'x');
    expect(f.groups.map((g) => g.race)).toEqual(['black', 'white', 'asian', 'multiracial']);
    expect(RACE_ORDER).toEqual(['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']);
  });
  it('a series with no published group gives no year and no groups; other series are ignored', () => {
    const f = headlineFigure([row('black', 2022, null, { suppressed: true }), { ...row('black', 2022, 3), indicator_id: 'other' }], 'x');
    expect(f).toEqual({ id: 'x', year: null, yearLabel: null, groups: [] });
  });
  it('carries the source quality flag (County Health Rankings "Unreliable") to the group so the panel can badge it', () => {
    const f = headlineFigure([row('black', 2025, 10, { quality_flag: 'chr_unreliable_flag' }), row('white', 2025, 5)], 'x');
    expect(f.groups.map((g) => [g.race, g.qualityFlag])).toEqual([['black', 'chr_unreliable_flag'], ['white', undefined]]);
  });
  it('a five-year window ("2019-2023") counts as its end year and is shown as written', () => {
    const f = headlineFigure([row('black', '2014-2018', 3), row('black', '2019-2023', 4), row('white', '2019-2023', 5)], 'x');
    expect([f.year, f.yearLabel, f.groups.map((g) => g.value)]).toEqual([2023, '2019-2023', [4, 5]]);
  });
  it('carries the margin of error and the counts of the row, for the reliability mark', () => {
    const f = headlineFigure([row('black', 2022, 12.5, { moe: 3.2, numerator: 40, denominator: 320 })], 'x');
    expect(f.groups[0]).toMatchObject({ race: 'black', value: 12.5, moe: 3.2, numerator: 40, denominator: 320 });
  });
});

describe('the real Nebraska shard gives every topic headline a same-year figure for Black and White residents', () => {
  const fetcher: ShardFetcher = (async (url: string) => {
    const body = geoShardBody(url);
    return body === undefined ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => body };
  }) as unknown as ShardFetcher;
  it('each headline id: a year, and a published Black and White value', async () => {
    const rows = await loadGeoRows(fetcher, 'state', '31');
    const bad: string[] = [];
    for (const t of ANALYZE_TOPICS) for (const id of t.headline) {
      const f = headlineFigure(rows, id);
      const races = f.groups.map((g) => g.race);
      if (!f.year) bad.push(`${id}: no year`);
      for (const r of ['black', 'white']) if (!races.includes(r)) bad.push(`${id}: no ${r} in ${f.year}`);
    }
    expect(bad).toEqual([]);
  });
});
