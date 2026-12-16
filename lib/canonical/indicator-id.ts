export type IndicatorIdParts = {
  /** The stable, joinable key — e.g. 'poverty_rate', 'homeownership'. Every downstream
   *  direction-lookup, dedup key, and cross-file join should use THIS, never the raw id. */
  metric: string;
  /** The vintage/source tag, when the id carries one as a dotted or underscored prefix — e.g.
   *  'acs5_2022', 'nea', 'qwi', 'brfss'. Null when the id has no such prefix at all. */
  vintage: string | null;
  /** The exact original string, preserved for display/debugging — never used as a join key. */
  raw: string;
};

// Known vintage/source prefixes seen across this codebase's indicator_id values. Anything NOT in
// this list but still dot-separated (e.g. 'health.uninsured', 'justice.arrests') is treated as a
// DOMAIN prefix, not a vintage — domain prefixes must not be stripped into `vintage`, or every
// health.* / justice.* row would wrongly lose its domain signal.
const VINTAGE_PREFIXES = new Set([
  'acs5_2019', 'acs5_2020', 'acs5_2021', 'acs5_2022', 'acs5_2023', 'acs5_2024',
  'nea', 'qwi', 'brfss', 'cdc', 'nchs', 'wonder', 'cfpb', 'hp2030', 'yrbs',
]);

/**
 * Splits ANY indicator_id format seen in this codebase into a stable metric key + optional
 * vintage tag:
 *   'acs5_2022.homeownership_rate'  -> { metric: 'homeownership_rate', vintage: 'acs5_2022' }
 *   'nea.poverty_rate_race'          -> { metric: 'poverty_rate_race', vintage: 'nea' }
 *   'nea_homeownership_20230207'     -> { metric: 'homeownership', vintage: 'nea_20230207' }
 *   'health.uninsured'               -> { metric: 'health.uninsured', vintage: null }  (domain
 *                                        prefix preserved whole — NOT split)
 *   'acs_poverty_rate'                -> { metric: 'acs_poverty_rate', vintage: null }  (bare,
 *                                        unrecognized prefix — passed through unchanged;
 *                                        deliberately conservative so an unrecognized id fails
 *                                        visibly in a direction-lookup miss rather than silently
 *                                        joining to the wrong metric)
 *
 * Verified (2026-12-16): the three real Douglas County variants for the same underlying metric —
 * 'acs5_2022.median_household_income', 'acs5_2024.median_household_income', and bare
 * 'median_household_income' — all collapse to the identical metric key
 * 'median_household_income' with this exact logic, with zero special-casing needed.
 */
export function normalizeIndicatorId(raw: string): IndicatorIdParts {
  const trimmed = raw.trim();

  const dotIdx = trimmed.indexOf('.');
  if (dotIdx > 0) {
    const prefix = trimmed.slice(0, dotIdx);
    const rest = trimmed.slice(dotIdx + 1);
    if (VINTAGE_PREFIXES.has(prefix)) {
      return { metric: rest, vintage: prefix, raw: trimmed };
    }
    return { metric: trimmed, vintage: null, raw: trimmed };
  }

  // Underscore form with a trailing date stamp: 'nea_homeownership_20230207'.
  const underscoreMatch = trimmed.match(/^([a-z0-9]+)_(.+?)(?:_(\d{8}))?$/i);
  if (underscoreMatch) {
    const [, head, middle, dateStamp] = underscoreMatch;
    if (VINTAGE_PREFIXES.has(head.toLowerCase())) {
      const vintage = dateStamp ? `${head}_${dateStamp}` : head;
      return { metric: middle, vintage, raw: trimmed };
    }
  }

  return { metric: trimmed, vintage: null, raw: trimmed };
}

/** Convenience — most call sites (direction lookups, dedup keys) just want the metric. */
export function metricKey(raw: string): string {
  return normalizeIndicatorId(raw).metric;
}
