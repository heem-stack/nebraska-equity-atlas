/**
 * (1) A value withheld because the source coded the group wrongly (place 2022 bachelor_degree_rate / owner_occupancy_rate, AIAN cells that were
 *     White alone) reads "No estimate", not a small-sample suppression and not a zero.
 * (2) lib/analyze-geo-shard.ts only ever loads county and place shards, so it never reads state/31.json and needs no state-parts handling;
 *     the state level goes through loadStateRows (lib/geo-shard.ts).
 */
import { suppressionCategory, SUPPRESSION_LEGEND } from '@/lib/results-format';
import { geoShardTarget } from '@/lib/analyze-geo-shard';

describe('source race-mapping error suppression', () => {
  it('maps to no_estimate with its own legend text', () => {
    const reason = 'source_race_mapping_error_aian_cells_were_white_alone_pending_regeneration';
    expect(suppressionCategory(reason, 'acs5_b15002_bachelors_pct')).toBe('no_estimate');
    expect(SUPPRESSION_LEGEND.no_estimate).toMatch(/^No estimate/);
    expect(SUPPRESSION_LEGEND.no_estimate).toMatch(/not zero/);
  });
  it('ordinary small-sample reasons are unchanged', () => {
    expect(suppressionCategory('low_n')).toBe('small_sample');
    expect(suppressionCategory(null)).toBe('small_sample');
  });
});

describe('analyze-geo-shard targets', () => {
  it('never targets the state shard', () => {
    for (const id of ['31', 'NE', 'nebraska', 'state', '']) expect(geoShardTarget(id)).toBeNull();
    expect(geoShardTarget('31055')).toEqual({ level: 'county', key: '31055' });
    for (const id of ['31055', 'city_omaha']) expect(['county', 'place']).toContain(geoShardTarget(id)!.level);
  });
});
