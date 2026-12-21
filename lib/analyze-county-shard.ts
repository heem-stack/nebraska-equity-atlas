import type { IndicatorRow } from '@/lib/types';
import { decodeShard, shardUrl, type GeoShard } from '@/lib/geo-shard';

// The legacy county ACS rows were removed from geo_indicators_acs_allrace_county.json (data-quality fixes F01/F91,
// scripts/data-quality/reports/supersession.json); the verified replacements live in the per-county shard
// (public/data/geo_shards/county/<fips>.json) under these ids. They are mapped back onto the legacy ids so analyze-client's
// COUNTY_ID_MAP turns them into the acs5_2024.* ids the tools read.
export const COUNTY_SHARD_ID_MAP: Record<string, string> = {
  'acs_poverty_rate_v2':                    'acs_poverty_rate',
  'acs_median_household_income_v2':         'acs_median_household_income',
  'acs_unemployment_rate_v2':               'acs_unemployment_rate',
  'acs5_b25003_homeownership_rate':         'acs_homeownership_rate',
  'acs5_c15002_bachelors_or_higher_rate':   'acs_bachelors_or_higher',
  'acs5_b01001_population':                 'acs_total_population',
};
export const COUNTY_SHARD_RACES = new Set(['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']);
const countyShardCache = new Map<string, Promise<IndicatorRow[]>>();

export function loadCountyShardRows(fips: string): Promise<IndicatorRow[]> {
  let p = countyShardCache.get(fips);
  if (!p) {
    p = fetch(shardUrl('county', fips))
      .then((r) => { if (!r.ok) throw new Error(`county shard ${fips}: HTTP ${r.status}`); return r.json() as Promise<GeoShard>; })
      .then((shard) => {
        // newest non-suppressed value per (indicator, race), one row each, like the legacy county file
        const best = new Map<string, IndicatorRow & { yr: number }>();
        for (const r of decodeShard(shard)) {
          const legacyId = COUNTY_SHARD_ID_MAP[r.indicator_id];
          if (!legacyId || !COUNTY_SHARD_RACES.has(r.race_group) || r.value == null || r.suppressed) continue;
          const yr = Number(r.year) || 0;
          const key = `${legacyId}|${r.race_group}`;
          const prev = best.get(key);
          if (prev && prev.yr >= yr) continue;
          best.set(key, { indicator_id: legacyId, domain: r.domain ?? 'economics', geography_id: fips, geography_level: 'county', race_group: r.race_group, value: r.value, year: yr, yr } as unknown as IndicatorRow & { yr: number });
        }
        return Array.from(best.values()).map(({ yr: _yr, ...row }) => row as IndicatorRow);
      });
    p.catch(() => { countyShardCache.delete(fips); });
    countyShardCache.set(fips, p);
  }
  return p;
}
