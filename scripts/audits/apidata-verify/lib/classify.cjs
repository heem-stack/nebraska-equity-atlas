'use strict';
/**
 * Pure comparison + root-cause classification logic for the stat-apidata audit.
 * No network, no file IO (unit-tested in __tests__/apidata-verify-classify.test.ts with fixtures).
 *
 * compare(served, source, unit) -> { match, absDiff, relDiff, tol }
 * classify({ served, source, unit, candidates, servedNum, servedDen, sentinelSet }) -> { match, rootCause, severity, absDiff, relDiff }
 *
 * candidates: { [hypothesisName]: alternativeSourceValue } supplied by the source module. The first hypothesis whose
 *   alternative value matches the served value (within tolerance) names the root cause. Hypothesis names that the
 *   classifier maps to root causes: year_minus1, year_plus1, other_race, other_geo, statewide_value, pooled_vs_single,
 *   denominator_covered_pop, denominator_total_pop, hispanic_included, hispanic_excluded, stale_cache.
 */

const SENTINELS = new Set([-666666666, -999999999, -888888888, -222222222, -333333333, -555555555, -777777777, 999999999]); // Census-style large sentinels only: small negatives (-99, -999, -9999) can be real values

const ROOT = {
  match: 'match',
  sentinel_leak: 'suppression_sentinel_leakage',
  unit_x100: 'unit_scale_x100',
  unit_div100: 'unit_scale_div100',
  unit_x1000: 'unit_scale_x1000',
  unit_div1000: 'unit_scale_div1000',
  unit_per1000_vs_100k: 'unit_scale_per1000_vs_per100k',
  double_count: 'duplicated_rows_double_count',
  half: 'partial_sum_missing_component',
  year_minus1: 'year_offset',
  year_plus1: 'year_offset',
  other_race: 'race_category_mapping_error',
  hispanic_included: 'race_category_mapping_error_hispanic_handling',
  hispanic_excluded: 'race_category_mapping_error_hispanic_handling',
  other_geo: 'geography_mapping_error',
  statewide_value: 'statewide_value_shown_for_place',
  pooled_vs_single: 'year_window_mismatch',
  denominator_covered_pop: 'wrong_denominator_or_population_base',
  denominator_total_pop: 'wrong_denominator_or_population_base',
  stale_cache: 'stale_cached_file',
  rate_recompute: 'rate_computed_from_count_with_wrong_base',
  served_missing: 'coverage_gap_served_missing',
  source_missing: 'served_value_without_source_value',
  unclassified: 'unclassified_value_disagreement',
};

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Tolerance by unit: counts exact; dollars +/-0.5 (rounded source); rates/percents half a unit of the displayed rounding. */
function tolerance(unit, source) {
  const u = String(unit || '').toLowerCase();
  const s = Math.abs(num(source) ?? 0);
  if (u === 'count' || u === 'people' || u === 'persons') return 0.5; // exact integers
  if (u.includes('dollar') || u === 'usd' || u === '$') return Math.max(0.5, s * 1e-6);
  if (u.includes('per_100k') || u.includes('per100k') || u.includes('per_1000') || u.includes('per_10k')) return Math.max(0.051, s * 1e-4);
  if (u === 'percent' || u === 'pct' || u === 'rate' || u === 'ratio' || u === 'index' || u === 'years') return Math.max(0.0051, s * 1e-4);
  return Math.max(0.0051, s * 1e-4);
}

function compare(served, source, unit) {
  const a = num(served), b = num(source);
  if (a === null || b === null) return { match: a === b, absDiff: null, relDiff: null, tol: null };
  const tol = tolerance(unit, b);
  const absDiff = Math.abs(a - b);
  const relDiff = b !== 0 ? absDiff / Math.abs(b) : (a === 0 ? 0 : Infinity);
  return { match: absDiff <= tol, absDiff, relDiff, tol };
}

function severityFor({ rootCause, relDiff, absDiff, servedNull, sourceNull }) {
  if (rootCause === ROOT.sentinel_leak) return 'critical';
  if (rootCause === ROOT.statewide_value) return 'critical';
  if (rootCause === ROOT.match) return 'none';
  if (servedNull || sourceNull) return rootCause === ROOT.served_missing ? 'medium' : 'high';
  if (relDiff === null) return 'medium';
  if (relDiff >= 0.5 || !Number.isFinite(relDiff)) return 'critical';
  if (relDiff >= 0.1) return 'high';
  if (relDiff >= 0.01) return 'medium';
  return 'low';
}

function nearRatio(r, target, eps = 0.02) { return Number.isFinite(r) && Math.abs(r / target - 1) <= eps; }

function classify(input) {
  const { served, source, unit, candidates = {}, servedNum, servedDen, rateScale = 1e5, sentinelSet = SENTINELS } = input;
  const a = num(served), b = num(source);
  if (a !== null && sentinelSet.has(a) && (b === null || b !== a)) {
    return { match: false, rootCause: ROOT.sentinel_leak, severity: 'critical', absDiff: null, relDiff: null };
  }
  if (a === null && b === null) return { match: true, rootCause: ROOT.match, severity: 'none', absDiff: 0, relDiff: 0 };
  if (a === null) return { match: false, rootCause: ROOT.served_missing, severity: severityFor({ rootCause: ROOT.served_missing, servedNull: true }), absDiff: null, relDiff: null };
  if (b === null) return { match: false, rootCause: ROOT.source_missing, severity: severityFor({ rootCause: ROOT.source_missing, sourceNull: true }), absDiff: null, relDiff: null };
  const c = compare(a, b, unit);
  if (c.match) return { match: true, rootCause: ROOT.match, severity: 'none', absDiff: c.absDiff, relDiff: c.relDiff };

  // 1) named hypotheses from the source module
  for (const [name, alt] of Object.entries(candidates)) {
    const alt2 = num(alt);
    if (alt2 !== null && compare(a, alt2, unit).match) {
      const rootCause = ROOT[name] || ROOT.unclassified;
      return { match: false, rootCause, severity: severityFor({ rootCause, relDiff: c.relDiff, absDiff: c.absDiff }), absDiff: c.absDiff, relDiff: c.relDiff, hypothesis: name };
    }
  }
  // 2) rate recomputed from the served numerator/denominator
  const sn = num(servedNum), sd = num(servedDen);
  if (sn !== null && sd !== null && sd !== 0) {
    const recomputed = (sn / sd) * rateScale;
    if (!compare(a, recomputed, unit).match) {
      return { match: false, rootCause: ROOT.rate_recompute, severity: severityFor({ rootCause: ROOT.rate_recompute, relDiff: c.relDiff }), absDiff: c.absDiff, relDiff: c.relDiff, hypothesis: 'served_rate_not_num_over_den' };
    }
  }
  // 3) pure scale relationships
  const ratio = b !== 0 ? a / b : NaN;
  const scaleTests = [[100, 'unit_x100'], [0.01, 'unit_div100'], [1000, 'unit_x1000'], [0.001, 'unit_div1000'], [2, 'double_count'], [0.5, 'half']];
  for (const [t, key, eps] of scaleTests) {
    if (nearRatio(ratio, t, eps || 0.02)) {
      const rootCause = ROOT[key];
      return { match: false, rootCause, severity: severityFor({ rootCause, relDiff: c.relDiff }), absDiff: c.absDiff, relDiff: c.relDiff, hypothesis: `ratio~${t}` };
    }
  }
  return { match: false, rootCause: ROOT.unclassified, severity: severityFor({ rootCause: ROOT.unclassified, relDiff: c.relDiff }), absDiff: c.absDiff, relDiff: c.relDiff };
}

module.exports = { compare, classify, tolerance, severityFor, ROOT, SENTINELS };
