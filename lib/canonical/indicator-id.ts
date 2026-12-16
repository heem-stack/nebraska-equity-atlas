/**
 * Canonical indicator-id normalization — rebuilt against `fix/main-canonical-reconciliation`.
 *
 * Rebuilt from scratch: the prior branch's design assumed vintage-prefixed
 * dotted ids (e.g. "acs5_2022.median_household_income") with a fixed
 * VINTAGE_PREFIXES allowlist. That assumption does not hold here — vintage
 * lives in its own `vintage`/`vintage_year` field on every file inspected
 * (canonical_extended.json, canonical_extended_allrace.json,
 * geo_indicators_justice_canonical.json, the staging fork files), and the
 * dot-prefix on this branch is a source/domain-ish tag instead, e.g.
 * "civic.cps_volunteering_ne_coverage", "nea.poverty_deep_150pct",
 * "justice.arrest_given_stop", "health.sahie_uninsured_allrace". A fixed
 * vintage-prefix allowlist would silently misparse every one of these.
 *
 * Note: this prefix is NOT a reliable domain signal on its own — e.g.
 * "justice.arrest_given_stop" has prefix "justice" but its row's `domain`
 * field is "social_justice". Prefer a row's real `domain` field (via
 * lib/canonical/domains.ts) when one exists; fall back to prefix-based
 * inference (lib/data.ts's STAGING_PREFIX_TO_DOMAIN) only for the staging
 * fork files, which have no `domain` field at all.
 *
 * downloads_meta.json's indicators[].id uses a third, non-dotted shape:
 * underscore-separated with an optional trailing 8-digit datestamp, e.g.
 * "nea_automation_risk_20230705" vs "acs_edu_bachelors_zcta" (no datestamp).
 */

export type IndicatorIdParts = {
  raw: string;
  /** Text before the first '.', when the id is dotted. Not a reliable domain signal on its own. */
  prefix?: string;
  /** Dotted suffix, or the datestamp-stripped id when there is no dot. */
  metric: string;
};

const TRAILING_DATESTAMP = /_\d{8}$/;

export function normalizeIndicatorId(raw: string): IndicatorIdParts {
  const dot = raw.indexOf('.');
  if (dot !== -1) {
    return { raw, prefix: raw.slice(0, dot), metric: raw.slice(dot + 1) };
  }
  return { raw, metric: raw.replace(TRAILING_DATESTAMP, '') };
}

/** The normalized metric key, for grouping/deduping the same metric across id spellings. */
export function metricKey(raw: string): string {
  return normalizeIndicatorId(raw).metric;
}
