/**
 * census-verify / lib / classify.mjs  (pure functions, no I/O, no network: unit-tested by __tests__/census-verify-classify.test.ts)
 *
 * classify({ served, api, alts, tol }) compares ONE served value with the API-derived value and assigns a root cause.
 *
 *   served: { value: number|null, suppressed?: boolean, reason?: string|null, unit?: string, moe?: number|null }
 *   api:    { value: number|null, moe?: number|null, den?: number|null, sentinel?: boolean, kind: 'rate'|'count'|'median', coded?: string|null,
 *             suppressByRule?: string|null }      // suppressByRule = the site's documented rule fired (e.g. 'low_n' when den < 100)
 *   alts:   [{ label: 'race:black'|'year:-1'|'year:+1'|'geo:<id>'|'white_alone_incl_hispanic'|..., value: number|null }]
 *   tol:    { pctAbs: 0.0051, relAbs: ..., }  (defaults below)
 *
 * returns { status: 'match'|'rounding'|'suppressed_ok'|'mismatch'|'coverage_gap'|'unverifiable',
 *           root_cause, severity: 'critical'|'high'|'medium'|'low'|'info', abs_diff, rel_diff }
 */
import { isSentinel } from './eval.mjs';

export const ROOT_CAUSES = {
  match: 'match',
  rounding: 'rounding_display_precision',
  unit_scale: 'unit_scale_percent_fraction_rate',
  sentinel_leak: 'margin_of_error_or_suppression_sentinel_leaked_as_value',
  value_without_source: 'served_value_but_api_has_no_estimate',
  vintage_offset: 'vintage_year_label_off_by_one',
  wrong_race_code: 'wrong_race_code_or_race_overlap',
  white_alone_vs_nh: 'white_alone_vs_white_non_hispanic',
  wrong_universe: 'wrong_variable_or_universe_or_denominator',
  aggregation: 'derived_aggregate_not_equal_to_api_value',
  stale_or_unexplained: 'unexplained_numeric_difference',
  suppression_policy: 'suppressed_by_site_rule_api_has_value',
  dropped_valid: 'served_null_unsuppressed_api_has_value',
  missing_row: 'api_value_not_served',
  geo_mismatch: 'geography_id_mismatch',
  duplicate_conflict: 'duplicate_rows_disagree_merge_dedup',
  top_coded: 'top_or_bottom_coded_median_served_as_measured',
  moe_missing: 'served_moe_missing_or_off',
};

export const DEFAULT_TOL = { pctAbs: 0.0051, countAbs: 0.5, medianAbs: 0.5, moeRel: 0.02 };

const close = (a, b, abs, rel = 0) => Math.abs(a - b) <= Math.max(abs, rel * Math.abs(b));

export function severityFor(absDiff, relDiff, kind) {
  if (relDiff === null || relDiff === undefined || !Number.isFinite(relDiff)) return absDiff > 1 ? 'high' : 'medium';
  if (relDiff > 0.25 || (kind === 'rate' && absDiff > 5)) return 'critical';
  if (relDiff > 0.05 || (kind === 'rate' && absDiff > 1)) return 'high';
  if (relDiff > 0.005) return 'medium';
  return 'low';
}

/** Decimal places of a number as written (60.5 -> 1, 61.423 -> 3, 7 -> 0). */
export function decimalsOf(x) {
  if (!Number.isFinite(x)) return 0;
  const s = String(x);
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

export function classify({ served, api, alts = [], tol = DEFAULT_TOL }) {
  const kind = api.kind || 'rate';
  const sv = served.value;
  const av = api.value;
  const mk = (status, root_cause, severity, extra = {}) => ({ status, root_cause, severity, abs_diff: extra.abs_diff ?? null, rel_diff: extra.rel_diff ?? null, ...extra });

  // 1. sentinel leak: a Census sentinel (or its MOE-flag cousin) served as if it were a measurement
  if (typeof sv === 'number' && isSentinel(sv)) return mk('mismatch', ROOT_CAUSES.sentinel_leak, 'critical');

  // 2. API has no estimate
  if (av === null || av === undefined) {
    if (sv === null || sv === undefined) return mk('match', ROOT_CAUSES.match, 'info');
    return mk('mismatch', ROOT_CAUSES.value_without_source, 'critical');
  }

  // 3. served is null
  if (sv === null || sv === undefined) {
    if (served.suppressed || served.reason) {
      // documented rules: low_n (denominator < 100), high_moe (median CV > 0.4), top/bottom coded
      if (!api.suppressByRule && (served.reason === 'low_n' || served.reason === 'high_moe')) {
        return mk('coverage_gap', ROOT_CAUSES.suppression_policy, 'low', { note: `served suppressed (${served.reason}) but the site rule does not fire on the API cell` });
      }
      return mk('suppressed_ok', ROOT_CAUSES.suppression_policy, 'info', { rule: api.suppressByRule ?? null });
    }
    return mk('coverage_gap', ROOT_CAUSES.dropped_valid, 'medium');
  }

  // 4. numeric comparison
  const abs = api.tolAbs ?? (kind === 'rate' ? tol.pctAbs : kind === 'median' ? tol.medianAbs : tol.countAbs);
  const d = Math.abs(sv - av);
  const rel = av === 0 ? (d === 0 ? 0 : Infinity) : d / Math.abs(av);
  if (d <= abs) return mk('match', ROOT_CAUSES.match, 'info', { abs_diff: d, rel_diff: rel });

  // rounding: the served value carries fewer decimals than the API value and the difference is within one unit in its last place
  // (half an ulp is plain rounding; up to one ulp is double rounding, e.g. 3-decimal then 2-decimal, which the pipeline does)
  const dec = decimalsOf(sv);
  const ulp = 10 ** -dec;
  if (kind !== 'count' && ulp <= 1 && d < ulp - 1e-9) return mk('rounding', ROOT_CAUSES.rounding, 'low', { abs_diff: d, rel_diff: rel, note: d > 0.5 * ulp ? 'double rounding (> half unit in last place)' : '' });
  if (kind === 'count' && d <= 0.5 + 1e-9) return mk('rounding', ROOT_CAUSES.rounding, 'low', { abs_diff: d, rel_diff: rel });

  // 5. diagnosis of a real difference: scale, vintage, race, universe
  const base = { abs_diff: d, rel_diff: rel };
  for (const k of Math.abs(av) < 1e-9 ? [] : [100, 0.01, 1000, 0.001, 100000, 0.00001]) {   // a zero API value is 'close' to zero x any factor: no scale diagnosis
    if (close(sv, av * k, abs * Math.max(1, k), 0.002)) return mk('mismatch', ROOT_CAUSES.unit_scale, 'critical', { ...base, note: `served = api x ${k}` });
  }
  for (const a of alts) {
    if (a.value === null || a.value === undefined) continue;
    if (!close(sv, a.value, abs, 0.0005)) continue;
    if (a.label.startsWith('year:')) return mk('mismatch', ROOT_CAUSES.vintage_offset, severityFor(d, rel, kind) === 'low' ? 'medium' : severityFor(d, rel, kind), { ...base, note: `served equals API at ${a.label}` });
    if (a.label === 'white_alone_incl_hispanic') return mk('mismatch', ROOT_CAUSES.white_alone_vs_nh, severityFor(d, rel, kind), { ...base, note: 'served White equals White alone (A), not non-Hispanic (H)' });
    if (a.label.startsWith('race:')) return mk('mismatch', ROOT_CAUSES.wrong_race_code, severityFor(d, rel, kind), { ...base, note: `served equals API for ${a.label}` });
    if (a.label.startsWith('geo:')) return mk('mismatch', ROOT_CAUSES.geo_mismatch, severityFor(d, rel, kind), { ...base, note: `served equals API for ${a.label}` });
    return mk('mismatch', ROOT_CAUSES.wrong_universe, severityFor(d, rel, kind), { ...base, note: `served equals alternative ${a.label}` });
  }
  if (api.coded) return mk('mismatch', ROOT_CAUSES.top_coded, 'medium', { ...base, note: api.coded });
  return mk('mismatch', ROOT_CAUSES.stale_or_unexplained, severityFor(d, rel, kind), base);
}

/** Aggregate classified comparisons into a summary keyed by root cause (used for the summary table). */
export function summarize(items) {
  const out = {};
  for (const it of items) {
    const key = it.root_cause;
    const o = (out[key] ??= { root_cause: key, count: 0, severity: {}, series: new Set(), geos: new Set(), years: new Set(), pipeline_steps: new Set() });
    o.count++;
    o.severity[it.severity] = (o.severity[it.severity] || 0) + 1;
    o.series.add(it.indicator_id);
    o.geos.add(`${it.geo_level}:${it.geo_id}`);
    o.years.add(it.year);
    if (it.pipeline_step) o.pipeline_steps.add(it.pipeline_step);
  }
  return Object.values(out).map((o) => ({ ...o, series: o.series.size, geos: o.geos.size, years: o.years.size, pipeline_steps: [...o.pipeline_steps].join('; ') }));
}
