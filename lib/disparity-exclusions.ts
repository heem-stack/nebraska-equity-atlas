/**
 * disparity-exclusions.ts -- series that must not produce a rate ratio, gap or ranking until their data is fixed (stat-disparity, 2026-12-23).
 *
 * Source: the stat-apidata verification against api.data.gov (fix-reports/stat-apidata-mismatches.csv). The VALUES of these series are still
 * shown (with their own source notes); only ratios, tiers, Index of Disparity, worst group, PAR% and the biggest-gaps ranking are withheld.
 * Remove an entry when stat-datawriter reports the series corrected and stat-apidata has re-verified it.
 *
 * Released after stat-datawriter batches 1 and 2 and stat-apidata re-verification (2026-12-23): ABS state cells, qwi.avg_annual_earnings, FBI
 * human trafficking, and ALL FBI pooled series for Thurston (31173) and Knox (31107) (tribal police included: offense 1,729/1,729, SHR 342/342,
 * hate 133/133 match the API).
 *
 * Kinds
 *   no_lineage    cannot be reproduced from any source (stored ratios, shares with a mislabelled race slot, totals with a different universe)
 *   wrong_values  values known to be wrong until regenerated
 *   small_n       a race group whose rate rests on too few cases
 *   context_only  detection-driven measures (incidence of female breast, prostate, thyroid and melanoma cancer: more screening finds more cases), requested by topic-cancer
 *   pooled_area   rural/urban pooled areas (shard level 'region'; indicators flagged pooled_area in the registry) are not places: no ratio or rank against counties or cities
 * A further defect, an 'all' row that is only the plain average of the group rows, is detected from the data itself
 * (lib/disparity-stats.ts referenceIsPlainGroupMean), not listed here.
 */

import { POOLED_AREA_INDICATOR_IDS } from './known-pooled-area-ids';

export interface GapExclusionContext { geographyId?: string | null; level?: string | null; year?: number | string | null; race?: string | null; /** the registry flag `pooled_area` of the indicator, when the caller has its meta */ pooledArea?: boolean | null }

const REASON = {
  no_lineage: 'This series cannot be traced to its source yet, so no rate ratio or ranking is shown.',
  wrong_values: 'The values of this series are being corrected, so no rate ratio or ranking is shown.',
  context_only: 'Incidence of this cancer rises with screening, so a lower rate can mean less screening, not better health. Compare its death rate and late-stage share instead; no rate ratio or ranking is shown.',
  pooled_area: 'This is a pooled rural or urban area, not a single place, so it is not ranked or compared with counties and cities and no rate ratio is shown.',
  small_n: 'This group has too few cases in this series for a reliable rate, so no rate ratio or ranking is shown.',
} as const;

const NO_LINEAGE_IDS = new Set([
  'criminal_justice.arrest_representation_ratio_black',
  'criminal_justice.arrest_share_race',
  'justice.arrests',
  'social_justice.nibrs_arrestees_share_race',
  'social_justice.nibrs_offenders_share_race',
  'social_justice.nibrs_victims_share_race',
]);
const NO_LINEAGE_PATTERNS = [/^nea_sj_nibrs_arrests_/]; // counts and the 30 black_rr_* ratios

const WRONG_VALUE_IDS = new Set([
  'nea.qwi_avg_quarterly_earnings',   // monthly earnings from 3 quarters labelled quarterly
  'mortgage_denial_rate',             // HMDA 2022: race labels shifted (NHPI served as multiracial, Asian as other)
]);
/** Legacy QWI 2024 series (qwi_employment_count_2024, qwi_employment_share_2024, qwi_monthly_earnings_2024). */
const WRONG_VALUE_PATTERNS = [/^qwi_.+_2024$/];

/** cfpb_hmda_mortgage_denial_rate_ne_2024 serves multiracial (n=52) and NHPI (n=68) rates the other HMDA series suppress. */
const SMALL_N_BY_RACE: Record<string, Set<string>> = { cfpb_hmda_mortgage_denial_rate_ne_2024: new Set(['multiracial', 'nhpi']) };

/** Cancer incidence rates of screening-sensitive sites (female breast incl. subtypes, prostate, thyroid, melanoma), annual and 5-year pooled, any sex split. */
const SCREENING_SENSITIVE_INCIDENCE = /^cancer\.incidence_rate(_5yr)?\.(female_breast|prostate|thyroid|melanoma)(_|$)/;

/** A pooled-area indicator: the registry flag `pooled_area: true` (embedded as lib/known-pooled-area-ids.ts, proven equal to the registry by a test). NOT the id prefix and NOT
 *  the flag `pooled: true`, which also marks 599 cancer 5-year, 100 disability and 118 other series pooled over TIME: ordinary place series that keep their ratios. */
export const isPooledAreaId = (id: string): boolean => POOLED_AREA_INDICATOR_IDS.has(id);
/** A geography that is a pooled area rather than a place. */
export const isPooledAreaGeography = (level?: string | null, geographyId?: string | null): boolean =>
  String(level ?? '').toLowerCase() === 'region' || /^rural_pool_/.test(String(geographyId ?? ''));

/** The id with and without its domain prefix ('criminal_justice.arrest_share_race' / 'arrest_share_race'). */
const forms = (id: string): string[] => { const i = id.indexOf('.'); return i < 0 ? [id] : [id, id.slice(i + 1)]; };

/** A reader-facing reason when this indicator (in this geography, year and for this race) must not produce ratios or rankings, else null. */
export function gapRankingExclusion(indicatorId: string, ctx: GapExclusionContext = {}): string | null {
  const ids = forms(indicatorId);
  if (ctx.pooledArea === true || ids.some(isPooledAreaId) || isPooledAreaGeography(ctx.level, ctx.geographyId)) return REASON.pooled_area;
  if (ids.some(x => NO_LINEAGE_IDS.has(x) || NO_LINEAGE_PATTERNS.some(r => r.test(x)))) return REASON.no_lineage;
  if (ids.some(x => WRONG_VALUE_IDS.has(x) || WRONG_VALUE_PATTERNS.some(r => r.test(x)))) return REASON.wrong_values;
  // QWI average employment: the county series is wrong (the state series is not listed)
  if (ids.includes('qwi.avg_employment') || ids.includes('avg_employment')) {
    if (String(ctx.level ?? '').toLowerCase() === 'county') return REASON.wrong_values;
  }
  if (SCREENING_SENSITIVE_INCIDENCE.test(indicatorId)) return REASON.context_only;
  if (ctx.race && ids.some(x => SMALL_N_BY_RACE[x]?.has(ctx.race as string))) return REASON.small_n;
  return null;
}
