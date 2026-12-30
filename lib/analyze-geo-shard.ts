import type { IndicatorRow } from '@/lib/types';
import { decodeShard, loadGeoRows, type DecodedRow, type GeoShard, type ShardFetcher } from '@/lib/geo-shard';
import { fetchData } from '@/lib/fetch-data';
import { resolvePlaceSlug } from '@/lib/place-alias';

/**
 * County and city values for the /analyze tools, read from the selected geography's own shard
 * (public/data/geo_shards/county/<fips>.json, public/data/geo_shards/place/city_<slug>.json). Only the selected geography's
 * shard is fetched, on selection; nothing is bundled.
 *
 * ONE table maps the shard's indicator ids to the ids the tools read. Each pair was checked against the data: the state shard
 * (state/31.json) value of every shard id equals the statewide `acs5_2024.*` value the tools read for the same group
 * (Black, White not Hispanic, Hispanic, AIAN, Asian), so a county or city figure is the same series as the statewide one.
 * __tests__/analyze-geo-shard.test.ts re-checks that equality, that every shard id is in indicator_registry.json, and the
 * registry's unit and race basis, so the table cannot drift from the data.
 */
export interface LocalSeries {
  /** indicator id inside the county / place shards */
  shardId: string;
  /** the registry's label of that series (indicator_registry.json is too large for the browser; __tests__/analyze-labels.test.ts checks this copy against it) */
  label: string;
  /** ids the tools read for this series; the first is the canonical one */
  analyzeIds: readonly string[];
}

export const LOCAL_SERIES: readonly LocalSeries[] = [
  { shardId: 'acs_poverty_rate_v2', label: 'Poverty rate', analyzeIds: ['acs5_2024.poverty_rate'] },
  { shardId: 'acs_median_household_income_v2', label: 'Median household income', analyzeIds: ['acs5_2024.median_household_income'] },
  { shardId: 'acs_unemployment_rate_v2', label: 'Unemployment rate', analyzeIds: ['acs5_2024.unemployment_rate'] },
  { shardId: 'acs5_b25003_homeownership_rate', label: 'Homeownership rate', analyzeIds: ['acs5_2024.homeownership'] },
  { shardId: 'acs5_c15002_bachelors_or_higher_rate', label: "Adults 25+ with a bachelor's degree or higher", analyzeIds: ['acs5_2024.bachelors_or_higher', 'acs5_2024.bachelor_s_or_higher_25'] },
  { shardId: 'acs5_b01001_population', label: 'Population', analyzeIds: ['acs5_2024.population'] },
  { shardId: 'acs5_c27001_uninsured_pct', label: 'Uninsured rate, all ages', analyzeIds: ['acs5_2024.uninsured'] },
  { shardId: 'acs5_b25077_median_home_value', label: 'Median home value ($)', analyzeIds: ['acs5_2024.median_home_value'] },
  { shardId: 'acs5_b01002_median_age', label: 'Median age (years)', analyzeIds: ['acs5_2024.median_age'] },
  { shardId: 'acs_per_capita_income_v2', label: 'Per capita income', analyzeIds: ['acs5_2024.per_capita_income'] },
  { shardId: 'acs_snap_receipt_rate', label: 'Households receiving SNAP', analyzeIds: ['acs5_2024.snap_households'] },
  { shardId: 'acs_commute_share_public_transit', label: 'Commute: public transportation', analyzeIds: ['acs5_2024.public_transit_commute'] },
  { shardId: 'acs5_b11001_female_householder_family_pct', label: 'Households that are female-householder families, no spouse', analyzeIds: ['acs5_2024.female_householder_no_spouse_households'] },
  { shardId: 'acs5_b28009_persons_computer_broadband_pct', label: 'Population in households with a computer and broadband subscription', analyzeIds: ['acs5_2024.broadband_subscription'] },
  { shardId: 'acs_median_earnings_all_workers', label: 'Median earnings, all workers', analyzeIds: ['acs5_2024.median_earnings_workers_16'] },
];

/**
 * The few legacy county-file rows (geo_indicators_acs_allrace_county.json) that remain carry the old `acs_*` ids; they are the same
 * series as the canonical ids on the right.
 */
export const LEGACY_LOCAL_IDS: Readonly<Record<string, string>> = {
  acs_poverty_rate: 'acs5_2024.poverty_rate',
  acs_homeownership_rate: 'acs5_2024.homeownership',
  acs_median_household_income: 'acs5_2024.median_household_income',
  acs_bachelors_or_higher: 'acs5_2024.bachelors_or_higher',
  acs_total_population: 'acs5_2024.population',
  acs_unemployment_rate: 'acs5_2024.unemployment_rate',
};

/** every tool-side id that has a county / city series in the shards */
export const LOCAL_ANALYZE_IDS: ReadonlySet<string> = new Set(LOCAL_SERIES.flatMap((s) => s.analyzeIds));

const SHARD_TO_ANALYZE = new Map(LOCAL_SERIES.map((s) => [s.shardId, s.analyzeIds] as const));

/** The one source and race basis of every series in LOCAL_SERIES (the registry says `acs_iteration` for each). */
export const LOCAL_SERIES_SOURCE = {
  name: 'U.S. Census Bureau, American Community Survey 5-year estimates (county, place, ZIP code area and tract shards)',
  raceBasis: 'White = White alone, not Hispanic; Hispanic = any race; Black, AIAN, Asian, NHPI and Two or more races = race alone, any ethnicity',
} as const;

/** "ACS 2020–2024" for the 5-year estimate that ends in `year` */
export function acsFiveYearLabel(year: number): string {
  return `ACS ${year - 4}–${year}`;
}

/** a shard, or the rows loadGeoRows already assembled from its core and parts */
const decodedRows = (s: GeoShard | DecodedRow[]): DecodedRow[] => (Array.isArray(s) ? s : decodeShard(s));

export const SHARD_RACES = new Set(['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']);

export type GeoShardTarget = { level: 'county' | 'place' | 'zcta' | 'tract'; key: string };

/**
 * shard of a banner geography id: "31055" -> county/31055, "City:Grand Island" -> place/city_grand_island; null for Nebraska.
 * A place chosen in the place search carries its own shard id from geo_crosswalk.json ("city_archer_cdp", "city_st._libory"): that id is the shard key.
 */
export function geoShardTarget(geoId: string): GeoShardTarget | null {
  if (/^31\d{3}$/.test(geoId)) return { level: 'county', key: geoId };
  // a ZIP code area or census tract chosen in the banner (R-2 a9): "ZIP:68104" -> zcta/68104, "Tract:31055000200" -> tract/31055000200
  const zip = /^ZIP:(\d{5})$/.exec(geoId);
  if (zip) return { level: 'zcta', key: zip[1] };
  const tract = /^Tract:(31\d{9})$/.exec(geoId);
  if (tract) return { level: 'tract', key: tract[1] };
  // a twin place ("city_archer_cdp" beside "city_archer") reads its sibling's shard (lib/place-aliases.json); the rows keep the id the caller chose
  if (/^city_[^/\\?#]+$/.test(geoId)) return { level: 'place', key: resolvePlaceSlug(geoId) };
  if (geoId.startsWith('City:')) {
    const slug = geoId.slice(5).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return slug ? { level: 'place', key: resolvePlaceSlug(`city_${slug}`) } : null;
  }
  return null;
}

/**
 * One row per (tool id, race group), all from the SAME year: the newest year in which any race group has a published value. A group
 * that is suppressed (or unreliable) in that year gets no row rather than an older year's value: the pre-2013 Howard County AIAN
 * income of $4,318 (margin of error $59,223) was being shown next to 2024 White income. The margin of error is carried so
 * buildCanMap's CV > 0.40 rule (publishedValue) still applies. The "all" group is not carried: a county average must never be
 * labelled "NE State Avg".
 */
export function buildLocalRows(shard: GeoShard | DecodedRow[], geoId: string, level?: GeoShardTarget['level']): IndicatorRow[] {
  const published: Array<{ shardId: string; race: string; value: number; yr: number; moe: number | null; unit?: string; domain?: string }> = [];
  const newest = new Map<string, number>();
  for (const r of decodedRows(shard)) {
    if (!SHARD_TO_ANALYZE.has(r.indicator_id) || !SHARD_RACES.has(r.race_group) || r.value == null || r.suppressed) continue;
    const yr = Number(r.year) || 0;
    const moe = typeof r.moe === 'number' && Number.isFinite(r.moe) ? r.moe : null;
    published.push({ shardId: r.indicator_id, race: r.race_group, value: r.value, yr, moe, unit: r.unit, domain: r.domain });
    if (yr > (newest.get(r.indicator_id) ?? 0)) newest.set(r.indicator_id, yr);
  }
  // A series whose newest published year is older than the geography's current year is dropped, not shown: the cards name the
  // current ACS vintage (ACS 2020–2024), and a 2012 poverty rate (Archer, from 2012; every later year suppressed) is not that.
  const currentYear = Math.max(0, ...newest.values());
  const best = new Map<string, { p: (typeof published)[number] }>();
  for (const p of published) {
    if (p.yr !== newest.get(p.shardId) || p.yr < currentYear) continue;
    best.set(`${p.shardId}|${p.race}`, { p });
  }
  const shardLevel = level ?? (Array.isArray(shard) ? geoShardTarget(geoId)?.level : shard.level);
  const rowLevel = shardLevel === 'place' || shardLevel === 'zcta' || shardLevel === 'tract' ? shardLevel : 'county';
  const rows: IndicatorRow[] = [];
  for (const { p } of best.values()) {
    for (const id of SHARD_TO_ANALYZE.get(p.shardId)!) {
      rows.push({ indicator_id: id, domain: p.domain ?? 'economics', geography_id: geoId, geography_level: rowLevel, race_group: p.race, value: p.value, year: p.yr, moe: p.moe ?? undefined, unit: p.unit } as unknown as IndicatorRow);
    }
  }
  return rows;
}

/** The place's own population by race (ACS 5-year, B01001): the share a group is of the place, for the DM-5 needs statement. */
export interface LocalPopulation {
  year: number;
  /** all residents of the place */
  total: number;
  /** residents of each published group (race alone; Hispanic any race) */
  byRace: Record<string, number>;
  /** the 2020 decennial census count of the place (PL 94-171), a second source for "how big is this place"; null when the shard has none */
  census2020: number | null;
}

/** The newest year's population by race of the shard, or null when the shard has no published total (Archer CDP: every value suppressed). */
export function buildLocalPopulation(shard: GeoShard | DecodedRow[]): LocalPopulation | null {
  const all = decodedRows(shard);
  const rows = all.filter((r) => r.indicator_id === 'acs5_b01001_population' && r.value != null && !r.suppressed);
  const year = Math.max(0, ...rows.map((r) => Number(r.year) || 0));
  if (!year) return null;
  const newest = rows.filter((r) => Number(r.year) === year);
  const total = newest.find((r) => r.race_group === 'all')?.value;
  if (typeof total !== 'number' || !(total > 0)) return null;
  const byRace: Record<string, number> = {};
  for (const r of newest) if (SHARD_RACES.has(r.race_group)) byRace[r.race_group] = r.value as number;
  const census = all.find((r) => r.indicator_id === 'dec_pl94171_population' && r.race_group === 'all' && Number(r.year) === 2020 && typeof r.value === 'number' && !r.suppressed)?.value;
  return { year, total, byRace, census2020: typeof census === 'number' && census > 0 ? census : null };
}

export interface LoadedGeoShard { rows: IndicatorRow[]; population: LocalPopulation | null }

const cache = new Map<string, Promise<LoadedGeoShard>>();

/** Rows and population of the selected county or city; rejects when the shard cannot be fetched (a failed load is not cached). */
export function loadGeoShard(geoId: string): Promise<LoadedGeoShard> {
  const t = geoShardTarget(geoId);
  if (!t) return Promise.resolve({ rows: [], population: null });
  let p = cache.get(geoId);
  if (!p) {
    // the core plus the parts of the level's manifest, when it has one (lib/geo-shard.ts loadGeoRows); a part that cannot be loaded rejects, it is not "no data"
    p = loadGeoRows(fetchData as unknown as ShardFetcher, t.level, t.key)
      .then((decoded) => ({ rows: buildLocalRows(decoded, geoId, t.level), population: buildLocalPopulation(decoded) }));
    p.catch(() => { cache.delete(geoId); });
    cache.set(geoId, p);
  }
  return p;
}

/** test hook: forget the shards fetched so far */
export function resetGeoShardCache(): void { cache.clear(); }

/** Rows of the selected county or city; rejects when the shard cannot be fetched (a failed load is not cached). */
export function loadGeoShardRows(geoId: string): Promise<IndicatorRow[]> {
  return loadGeoShard(geoId).then((x) => x.rows);
}
