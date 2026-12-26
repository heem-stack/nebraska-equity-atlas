/**
 * equity-gap.ts — Government-grade racial equity gap computation
 *
 * Fixes five critical statistical bugs in the Nebraska Equity Atlas:
 *   STAT-BUG-1: Corrupted rate_ratios from unit mixing (USD ÷ count = meaningless)
 *   STAT-BUG-2: equity_gap_score missing from canonical data
 *   STAT-BUG-3: CDC/NCHS suppression rules not enforced
 *   STAT-BUG-4: Rate ratio direction not respected (income 2× ≠ poverty 2×)
 *   STAT-BUG-5: HP2030 benchmark comparison not implemented
 *
 * Methodology references:
 *   - AHRQ National Healthcare Quality & Disparities Report 2023 (AHRQ Pub. No. 23-0040)
 *   - Robert Wood Johnson Foundation County Health Rankings 2024 Technical Notes
 *   - CDC Health Equity Guiding Principles for Inclusive Communication (2021)
 *   - Healthy People 2030 Methodology, HHS ODPHP (2022)
 *   - CDC/NCHS Data Presentation Standards for Proportions (Schiller et al. 2012)
 *   - Cohen J. Statistical Power Analysis for the Behavioral Sciences. 2nd ed. 1988.
 *   - Gordis Epidemiology, 5th ed. — rate ratio definition
 */

import type { IndicatorRow } from './types';
import { getIndicatorDirection } from './indicator-directions';
import { PEOPLE_OF_COLOR_COMPOSITE_LABEL, TWO_OR_MORE_RACES_LABEL } from './race-label-constants';
import {
  Z_95,
  benjaminiHochbergFull,
  directionalRatio,
  parPercent,
} from './disparity-stats';

// Every disparity formula (ratio, difference, PAR%, ln(RR) CI, p-value, BH-FDR) lives in ./disparity-stats: the one
// implementation. This file keeps the equity-gap SCORE, suppression, HP2030 and multi-race orchestration on top of it.

// ─── Types ──────────────────────────────────────────────────────────────────

export type UnitCompatibility = 'compatible' | 'mixed_units' | 'unknown';
export type IndicatorDirection = 'higher_better' | 'lower_better' | 'neutral';

export interface DirectionalEquityGap {
  disadvantage_ratio: number | null; // >1 = Black disadvantaged, <1 = at parity or better; null = cannot compute (zero denominator or neutral direction)
  absolute_gap: number;       // black - white (raw units)
  pct_gap: number | null;     // ((black - white) / |white|) * 100; null when white is 0 (a percent change from zero is undefined, not 0%)
  direction: IndicatorDirection;
  /** BUG-INVERSE-LABEL: 'disparity' = Black is worse off given indicator direction
   *  (e.g. lower income on a higher_better indicator); 'favorable' = Black better off;
   *  'parity' = effectively equal; null = cannot determine (neutral direction). */
  gapLabel: 'disparity' | 'favorable' | 'parity' | null;
}

export interface SuppressionResult {
  suppressed: boolean;
  reason: string | null;
}

export interface HP2030Row {
  target: number;
  /** null on non-hp2030 benchmarks (parity / national comparison have no HP2030 target year) */
  year: number | null;
  objective_id: string;
  description: string;
  direction: 'decrease' | 'increase';
  /** 'hp2030' = an official Healthy People 2030 target; 'parity' = parity with a reference group; 'national_comparison' = a national figure. Only 'hp2030' may be called an HP2030 target. */
  benchmark_type: string;
  applies_to: 'black' | 'rate_ratio';
  baseline_national?: number;
  baseline_year?: number;
  source_url?: string;
}

export interface BenchmarkResult {
  meetsTarget: boolean;
  gap: number;          // positive = how far from target in the wrong direction
  targetValue: number;
  direction: 'decrease' | 'increase';
  objective_id: string;
  interpretation: string;
}

// ─── STAT-BUG-1: Unit compatibility validation ──────────────────────────────

/**
 * Unit dimensions that are comparable in a Black/White rate ratio.
 * Any indicator whose unit field is NOT in this set, or where black and
 * white units differ, cannot produce a valid rate_ratio.
 *
 * Statistical justification (Gordis Epidemiology, 5th ed.):
 *   A rate ratio RR = Incidence(exposed) / Incidence(nonexposed).
 *   Both numerator and denominator must be measures of the SAME quantity
 *   in the SAME units. Dividing USD totals by count values produces a
 *   dimensionally incoherent quantity with no epidemiologic or policy
 *   interpretation — it is not a ratio, it is a unit conversion artifact.
 *
 * The "usd_and_count" and "usd_and_percent" units in this dataset are
 * multi-value indicators where the pipeline stored the wrong sub-value
 * for one race group. These MUST return null for rate_ratio.
 */
const COMPARABLE_UNIT_DIMS = new Set([
  'percent_0_100',
  'rate',            // registry 'rate' (per N people): comparable between race groups
  'proportion',      // 0-1 share (IPUMS p*_ipums, pCRDC_*): a ratio of two proportions is a valid rate ratio
  'percent_of_ami',
  'rate_per_100k',
  'rate_per_1k',
  'rate_per_10k',
  'usd',
  'usd_per_year',
  'usd_per_capita',
  'index',
  'years',
  'score',
  'count',           // valid only when both values share the same population denominator
  'usd_total_applied', // comparable when both represent same loan type/geography
]);

export function validateUnitCompatibility(
  blackRow: IndicatorRow,
  whiteRow: IndicatorRow
): UnitCompatibility {
  const bu = (blackRow.unit ?? '').trim().toLowerCase();
  const wu = (whiteRow.unit ?? '').trim().toLowerCase();

  if (!bu || !wu) return 'unknown';

  // Units differ → automatically mixed (multi-sub-unit indicator)
  if (bu !== wu) return 'mixed_units';

  // Both units identical; check if the shared unit is a comparable dimension
  return COMPARABLE_UNIT_DIMS.has(bu) ? 'compatible' : 'mixed_units';
}

/**
 * Compute rate_ratio only when units are compatible.
 * Returns null for mixed-unit pairs to prevent the 754,000× corruption.
 *
 * When null is returned, callers should display the absolute_gap or
 * disadvantage_ratio from computeDirectionalEquityGap() instead.
 *
 * Statistical note: the direction parameter controls whether we report
 * black/white (lower_better / neutral) or white/black (higher_better),
 * ensuring the ratio always represents "Black disadvantage relative to White"
 * on a scale where >1 = disadvantaged.
 */
export function computeRateRatio(
  blackRow: IndicatorRow,
  whiteRow: IndicatorRow,
  direction: IndicatorDirection = 'neutral'
): number | null {
  const compat = validateUnitCompatibility(blackRow, whiteRow);
  if (compat === 'mixed_units') return null;

  // One shared implementation (disparity-stats directionalRatio): white/black for higher_better so >1 always means
  // disadvantaged; a higher_better group value of exactly 0 is Infinity (the worst case, not "unknown"); a negative or
  // missing value or a zero denominator is null.
  return directionalRatio(blackRow.value, whiteRow.value, direction);
}

// ─── STAT-BUG-4: Directional equity gap ────────────────────────────────────

/**
 * Compute the directional equity gap — always reporting Black disadvantage
 * on a consistent scale regardless of whether higher or lower is better.
 *
 * Convention (AHRQ NHDR 2023 Measure 1.1 and RWJF CHR 2024 Technical Notes):
 *   disadvantage_ratio > 1.0  → Black is worse off than White
 *   disadvantage_ratio = 1.0  → parity
 *   disadvantage_ratio < 1.0  → Black is better off (or at parity)
 *
 * For lower_better indicators (poverty rate, incarceration, uninsured):
 *   disadvantage_ratio = black / white
 *   (>1 means Black has proportionally MORE of a bad outcome)
 *
 * For higher_better indicators (income, graduation, insurance coverage):
 *   disadvantage_ratio = white / black
 *   (>1 means White has proportionally MORE of a good outcome)
 *
 * Example:
 *   Poverty rate: Black 24.1%, White 8.3% → lower_better → 24.1/8.3 = 2.90
 *   Per capita income: Black $40,637, White $38,109 → higher_better → 38,109/40,637 = 0.94
 *   (Black actually earns MORE → disadvantage_ratio < 1 → at parity or advantaged)
 */
export function computeDirectionalEquityGap(
  blackValue: number,
  whiteValue: number,
  direction: IndicatorDirection
): DirectionalEquityGap {
  const absolute_gap = blackValue - whiteValue;
  const pct_gap = whiteValue !== 0
    ? (absolute_gap / Math.abs(whiteValue)) * 100
    : null;

  let disadvantage_ratio: number | null;
  if (direction === 'neutral') {
    // CR-M4: neutral direction is ambiguous — callers should resolve direction via
    // getIndicatorDirection() before calling this function; return null so neutral
    // indicators are excluded from aggregate scores rather than treated as lower_better
    disadvantage_ratio = null;
  } else {
    // CR-L1: a zero denominator (or a zero higher_better group, an infinite ratio) is "cannot compute", not parity
    const raw = directionalRatio(blackValue, whiteValue, direction);
    disadvantage_ratio = raw != null && Number.isFinite(raw) ? raw : null;
  }

  // BUG-INVERSE-LABEL: derive gapLabel from disadvantage_ratio and direction so callers
  // never need to re-derive direction themselves (which led to "Inverse" being shown for
  // higher_better indicators where Black < White — a Disparity, not Black being better).
  let gapLabel: DirectionalEquityGap['gapLabel'];
  if (direction === 'neutral') {
    gapLabel = null; // cannot determine disadvantage without a known direction
  } else if (disadvantage_ratio !== null) {
    if (disadvantage_ratio > 1) gapLabel = 'disparity';
    else if (disadvantage_ratio < 1) gapLabel = 'favorable';
    else gapLabel = 'parity';
  } else {
    // disadvantage_ratio is null (zero denominator) — derive from absolute_gap + direction
    if (direction === 'lower_better') {
      gapLabel = absolute_gap > 0 ? 'disparity' : absolute_gap < 0 ? 'favorable' : 'parity';
    } else {
      // higher_better: negative absolute_gap means Black < White → disadvantaged
      gapLabel = absolute_gap < 0 ? 'disparity' : absolute_gap > 0 ? 'favorable' : 'parity';
    }
  }

  return { disadvantage_ratio, absolute_gap, pct_gap, direction, gapLabel };
}

// ─── Multi-group: Index of Disparity ────────────────────────────────────────

/**
 * Compute the Index of Disparity (IoD) across all racial/ethnic groups.
 *
 * Definition (Harper & Lynch 2005; AHRQ NHDR 2023 Technical Notes §2.3):
 *   IoD = (1/k) × Σ_{i=1}^{k} |R_i − R_ref| / R_ref × 100
 *
 * Where:
 *   k     = number of comparison groups with valid (non-suppressed) data
 *   R_i   = value for comparison group i
 *   R_ref = reference group value (typically White)
 *
 * Interpretation:
 *   0   = perfect equity across all groups
 *   50  = groups are on average 50% away from the reference rate
 *   100+ = severe multi-group disparity
 *
 * Statistical note (Bruce/Gedeck practical-statistics, Ch. 3):
 *   Analogous to between-group variance in ANOVA but on a normalised
 *   0–100 percent-of-reference scale, making it directly interpretable
 *   in a policy context — unlike the raw F-statistic from ANOVA.
 */
export function computeIndexOfDisparity(
  groupValues: Record<string, number | null>,
  referenceGroup: string,
): number | null {
  const refValue = groupValues[referenceGroup];
  if (refValue == null || refValue === 0) return null;

  const comparisons = Object.entries(groupValues).filter(
    ([g, v]) => g !== referenceGroup && v != null && isComparisonGroup(g),
  ) as [string, number][];

  if (comparisons.length === 0) return null;

  const sumDeviations = comparisons.reduce(
    (acc, [, v]) => acc + Math.abs(v - refValue) / Math.abs(refValue),
    0,
  );

  // Unrounded: rounding happens once, where the number is displayed (callers use toFixed(1)).
  return (sumDeviations / comparisons.length) * 100; // % units
}

/**
 * Keys of a groupValues map that are NOT race/ethnicity groups of their own: totals and aggregates that overlap the real
 * groups ('people_of_color' is every non-White group together, 'all'/'ne_state_avg' the whole population). Counting them as
 * "a group" in an index or a "worst group" search double counts people.
 */
const NON_GROUP_KEYS = new Set(['all', 'ne_state_avg', 'people_of_color', 'unknown', '__ref__']);
export const isComparisonGroup = (key: string): boolean => !NON_GROUP_KEYS.has(key);

/**
 * Find the group furthest from equity relative to the reference group.
 * "Worst" = highest direction-adjusted ratio (>1 means disadvantaged).
 */
export function findWorstGroup(
  groupValues: Record<string, number | null>,
  referenceGroup: string,
  direction: IndicatorDirection,
): { group: string; ratio: number } | null {
  const refValue = groupValues[referenceGroup];
  if (refValue == null || refValue === 0) return null;

  let worstGroup: string | null = null;
  let worstRatio = -Infinity;

  for (const [group, value] of Object.entries(groupValues)) {
    if (group === referenceGroup || value == null || !isComparisonGroup(group)) continue;
    const ratio = directionalRatio(value, refValue, direction);
    if (ratio == null) continue;
    // a tie is broken by the canonical race order, never by object insertion order
    const better = ratio > worstRatio || (ratio === worstRatio && worstGroup != null && raceOrderIndex(group) < raceOrderIndex(worstGroup));
    if (better) {
      worstRatio = ratio;
      worstGroup = group;
    }
  }

  if (!worstGroup) return null;
  // Infinity is a legitimate, intentional result here — a group with value 0 on a
  // higher_better indicator is the most severe disparity the scale can express, not an
  // unknown. Do NOT coerce to null: null gets silently absorbed by `?? 0`-style fallbacks in
  // callers, which would make the single most severe row disappear from "Top Gaps" instead of
  // topping it (verified against this branch's TopGapsPanel below before choosing this design).
  // unrounded (Infinity stays Infinity): the ratio is rounded where it is displayed, so a ranking by it never ties on rounding
  return { group: worstGroup, ratio: worstRatio };
}

function raceOrderIndex(group: string): number {
  const i = (RACE_GROUPS as string[]).indexOf(group);
  return i < 0 ? RACE_GROUPS.length : i;
}

// ─── STAT-BUG-3: Suppression rules ──────────────────────────────────────────

/**
 * Apply CDC/NCHS small-numbers suppression rules.
 *
 * Rules (CDC/NCHS Data Presentation Standards for Proportions,
 * Schiller et al. 2012, Table 1; NCHS Guidance for Presenting Small Numbers,
 * Stata & Parker 2017):
 *
 *   Rule 1 — Suppress if value is null (no data).
 *   Rule 2 — Suppress if already flagged suppressed = true by the pipeline.
 *   Rule 3 — Suppress if Relative Standard Error (RSE) > 30%.
 *             RSE = (Standard Error / Estimate) × 100.
 *             An RSE > 30% indicates the estimate is unreliable for public
 *             reporting (NCHS standard; also used by CDC WONDER, BLS, ACS).
 *   Rule 4 — Suppress if the rse_flag field is true (set by pipeline).
 *   Rule 5 — Suppress if quality_tier = 'suppressed' (pipeline tier flag).
 *
 * Note: We do NOT suppress on count < 10 alone here because the IndicatorRow
 * does not carry a raw numerator count field. The pipeline's suppressed flag
 * covers that case. If raw numerator counts are added to IndicatorRow, add:
 *   if (row.numerator_count !== null && row.numerator_count < 10) suppress.
 *
 * Display rule: suppressed values must show "N/A (insufficient data)"
 * rather than any numeric value, per CDC public data standards.
 */
export function shouldSuppress(row: IndicatorRow): SuppressionResult {
  // Rule 1: null value
  if (row.value === null || row.value === undefined) {
    return { suppressed: true, reason: 'value_null' };
  }

  // Rule 2: pipeline-set suppression flag
  if (row.suppressed === true) {
    return {
      suppressed: true,
      reason: row.suppression_reason ?? 'suppressed_by_pipeline',
    };
  }

  // Rule 3: RSE > 30%
  if (row.rse !== null && row.rse !== undefined && row.rse > 30) {
    return {
      suppressed: true,
      reason: `rse_exceeds_30pct (RSE=${row.rse.toFixed(1)}%)`,
    };
  }

  // Rule 4: RSE flag
  if (row.rse_flag === true) {
    return { suppressed: true, reason: 'rse_flag_set' };
  }

  // Rule 5: quality tier
  if (row.quality_tier === 'suppressed') {
    return { suppressed: true, reason: 'quality_tier_suppressed' };
  }

  return { suppressed: false, reason: null };
}

/**
 * Returns the user-facing display string for a suppressed indicator value.
 * Always use this function — never display the raw value when suppressed.
 */
export function formatSuppressedDisplay(reason: string | null): string {
  if (!reason) return 'N/A (insufficient data)';
  if (reason.includes('rse')) {
    return 'N/A (estimate unreliable — high relative standard error)';
  }
  if (reason.includes('value_null')) return 'N/A (data not available)';
  return 'N/A (insufficient data)';
}

// ─── STAT-BUG-5: HP2030 benchmark comparison ────────────────────────────────

/**
 * Compare a Black population rate against its HP2030 or evidence-based benchmark.
 *
 * Returns null if no benchmark exists for this indicator.
 *
 * Methodology (HHS ODPHP Healthy People 2030 Methodology, 2022, Section 4):
 *   For 'decrease' objectives (lower is better):
 *     meetsTarget = value ≤ target
 *     gap = value − target  (positive = how much worse than target)
 *
 *   For 'increase' objectives (higher is better):
 *     meetsTarget = value ≥ target
 *     gap = target − value  (positive = how much below target)
 *
 * Example (poverty):
 *   Black NE poverty rate = 24.1%, HP2030 target (SDOH-01) = 8.0% (direction: decrease)
 *   gap = 24.1 − 8.0 = +16.1 pp → does not meet target
 */
export function compareToHP2030Benchmark(
  value: number,
  indicator_id: string,
  benchmarks: Record<string, HP2030Row>
): BenchmarkResult | null {
  const bench = benchmarks[indicator_id];
  if (!bench) return null;

  const { target, direction, objective_id } = bench;

  let meetsTarget: boolean;
  let gap: number;

  if (direction === 'decrease') {
    meetsTarget = value <= target;
    gap = value - target;
  } else {
    meetsTarget = value >= target;
    gap = target - value;
  }

  const absGap = Math.abs(gap);
  // only an official HP2030 objective is an "HP2030 target"; other benchmark kinds are named for what they are
  const what = bench.benchmark_type === 'parity' ? 'parity benchmark'
    : bench.benchmark_type === 'national_comparison' ? 'national comparison'
    : bench.benchmark_type === 'hp2030' ? 'HP2030 target' : 'benchmark';
  const interpretation = meetsTarget
    ? `Meets ${what} (${objective_id}): ${value.toFixed(1)} ${direction === 'decrease' ? '≤' : '≥'} ${target}`
    : `Does not meet ${what} (${objective_id}): ${absGap.toFixed(1)} ${direction === 'decrease' ? 'above' : 'below'} ${what === 'HP2030 target' ? 'target' : 'the benchmark'} of ${target}`;

  return { meetsTarget, gap, targetValue: target, direction, objective_id, interpretation };
}

// ─── STAT-BUG-2: Composite equity gap score (0–100) ─────────────────────────

/**
 * Normalize a disadvantage_ratio to a 0–100 component score using natural
 * log transformation.
 *
 * Log transform rationale (AHRQ Composite Measures Guide, 2015, p.8):
 *   - log(1) = 0  → parity = 0 score (correct)
 *   - log(2) ≈ 0.693 → typical 2× gap → score ≈ 30
 *   - log(5) ≈ 1.609 → severe 5× gap → score ≈ 70
 *   - log(10) ≈ 2.303 → extreme 10× gap → score = 100 (ceiling)
 *   - Symmetric: ratio of 0.5 (Black advantaged) also scores ~30
 *     but disadvantage_ratio convention already handles direction
 *
 * Max meaningful equity gap in government reporting is ~10× (Patel et al.
 * 2016, Health Affairs); beyond this, methodological issues dominate.
 */
function ratioToScore(disadvantage_ratio: number): number {
  if (disadvantage_ratio <= 0) return 0;
  const LOG_CEILING = Math.log(10); // ≈ 2.303
  // Only a DISADVANTAGE scores: ratio <= 1 (Black at parity or better off) is 0. The previous |ln(ratio)| gave a group that
  // is twice as well off the same score as one twice as badly off ("Substantial disparity" for an advantage).
  return Math.min(100, (Math.max(0, Math.log(disadvantage_ratio)) / LOG_CEILING) * 100);
}

/**
 * Normalize Cohen's d (standardized effect size) to a 0–100 component score.
 *
 * Cohen (1988) thresholds for social science / public health research:
 *   |d| = 0.2 → small effect    → score ≈ 10
 *   |d| = 0.5 → medium effect   → score = 25
 *   |d| = 0.8 → large effect    → score = 40
 *   |d| = 2.0 → extreme effect  → score = 100 (ceiling)
 *
 * Ceiling at d=2.0: in population health data, an effect size > 2.0
 * almost always reflects total structural exclusion rather than
 * a gradated disparity.
 */
function cohensDtoScore(cohensD: number): number {
  // cohensD is oriented so that POSITIVE = Black worse off; an advantage scores 0 (see computeEquityGapScoreRaw)
  return Math.min(100, (Math.max(0, cohensD) / 2.0) * 100);
}

/**
 * Cohen's h effect size between two proportions (Cohen 1988 ch. 6): h = 2 asin(sqrt(p1)) - 2 asin(sqrt(p2)), oriented so
 * POSITIVE = the first group is worse off. The 0.2 / 0.5 / 0.8 benchmarks apply to h. Defined only for percent / proportion
 * units: for any other unit there is no standard deviation on file, so there is no effect size (null). The old
 * IndicatorRow.cohens_d for non-proportions divided by sqrt((a^2+b^2)/2), which is a root-mean-square of the two VALUES, not
 * a standard deviation, and was therefore not an effect size at all.
 */
export function cohensHDisadvantage(blackValue: number, whiteValue: number, unit: string | null | undefined, direction: IndicatorDirection): number | null {
  if (direction === 'neutral') return null;
  const u = (unit ?? '').trim().toLowerCase();
  const top = u === 'percent_0_100' || u === 'percent' ? 100 : u === 'proportion' ? 1 : null;
  if (top == null) return null;
  const pb = Math.min(1, Math.max(0, blackValue / top));
  const pw = Math.min(1, Math.max(0, whiteValue / top));
  const h = 2 * (Math.asin(Math.sqrt(pb)) - Math.asin(Math.sqrt(pw)));
  return direction === 'lower_better' ? h : -h;
}

/**
 * STAT-BUG-2: Compute the composite equity gap score for a single
 * Black/White indicator pair at a specific geography.
 *
 * Score range: 0 (no disparity) to 100 (maximum disparity)
 *
 * Component weights and sources:
 * ┌─────────────────────────────────────────────────────────────────┐
 * │ Component          Weight  Measure            Source            │
 * ├─────────────────────────────────────────────────────────────────┤
 * │ Disadvantage ratio  0.50   Relative disparity  AHRQ NHDR 2023   │
 * │ Cohen's d           0.30   Effect size         Cohen 1988       │
 * │ HP2030 benchmark    0.20   Target miss flag    HP2030 ODPHP     │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * Missing components: weights are redistributed proportionally to
 * available components. This avoids penalizing indicators that lack
 * HP2030 benchmarks (most infrastructure/civic indicators).
 *
 * Score interpretation (consistent with RWJF County Health Rankings):
 *   0–19   Minimal disparity (within measurement error)
 *   20–39  Moderate disparity
 *   40–59  Substantial disparity
 *   60–79  Severe disparity
 *   80–100 Extreme disparity
 *
 * @param black        - The Black race group IndicatorRow
 * @param white        - The White race group IndicatorRow
 * @param direction    - Whether higher or lower values are better for this indicator
 * @param hp2030       - Optional: full HP2030 benchmarks map (keyed by indicator_id)
 */
export function computeEquityGapScore(
  black: IndicatorRow,
  white: IndicatorRow,
  direction: IndicatorDirection = 'neutral',
  hp2030?: Record<string, HP2030Row>
): number | null {
  const raw = computeEquityGapScoreRaw(black, white, direction, hp2030);
  return raw == null ? null : Math.round(raw);
}

/** The composite score before display rounding (0-100); aggregate it, rank by it, round once at the end. */
export function computeEquityGapScoreRaw(
  black: IndicatorRow,
  white: IndicatorRow,
  direction: IndicatorDirection = 'neutral',
  hp2030?: Record<string, HP2030Row>
): number | null {
  // Resolve direction from per-indicator map when neutral/unspecified
  const resolvedDirection: IndicatorDirection =
    direction === 'neutral'
      ? getIndicatorDirection(black.indicator_id)
      : direction;

  // Suppress check — cannot score suppressed values
  const blackSupp = shouldSuppress(black);
  const whiteSupp = shouldSuppress(white);
  // CR-M3: return null for suppressed pairs — score 0 is indistinguishable from true parity;
  // null allows aggregates to exclude these pairs rather than dragging the average toward 0
  if (blackSupp.suppressed || whiteSupp.suppressed) return null;

  const bVal = black.value!;
  const wVal = white.value!;

  // Component 1: Directional disadvantage ratio (weight 0.50)
  let comp1: number | null = null;
  const compat = validateUnitCompatibility(black, white);
  if (compat !== 'mixed_units') {
    const { disadvantage_ratio } = computeDirectionalEquityGap(bVal, wVal, resolvedDirection);
    // disadvantage_ratio is null when denominator is 0 (CR-L1) or direction is neutral (CR-M4)
    if (disadvantage_ratio !== null) {
      comp1 = ratioToScore(disadvantage_ratio);
    }
  }

  // Component 2: Cohen's h effect size (weight 0.30), recomputed here from the two published values (proportion units only)
  // so it always describes THIS Black/White pair and is oriented by direction. row.cohens_d is ignored: it was computed
  // against the all-race reference, unsigned, and for non-proportions was not an effect size (see cohensHDisadvantage).
  let comp2: number | null = null;
  if (compat !== 'mixed_units') {
    const h = cohensHDisadvantage(bVal, wVal, black.unit ?? white.unit, resolvedDirection);
    if (h !== null) comp2 = cohensDtoScore(h);
  }

  // Component 3: HP2030 benchmark miss (weight 0.20)
  let comp3: number | null = null;
  // only an official HP2030 target is something to "miss": 'parity' and 'national_comparison' entries are comparison values
  // (a parity benchmark such as White median income would score every Black value 100 by construction)
  if (hp2030 && hp2030[black.indicator_id]?.benchmark_type === 'hp2030') {
    const bench = compareToHP2030Benchmark(bVal, black.indicator_id, hp2030);
    if (bench !== null) {
      comp3 = bench.meetsTarget ? 0 : 100;
    }
  }

  // Weighted average with proportional redistribution for missing components
  const slots: Array<{ score: number; weight: number }> = [
    ...(comp1 !== null ? [{ score: comp1, weight: 0.50 }] : []),
    ...(comp2 !== null ? [{ score: comp2, weight: 0.30 }] : []),
    ...(comp3 !== null ? [{ score: comp3, weight: 0.20 }] : []),
  ];

  // BUG-EGS-ZERO-1 (single-pair form): return null instead of 0 — no score components
  // means we cannot distinguish "true parity" from "insufficient data to score"
  if (slots.length === 0) return null;

  const totalWeight = slots.reduce((s, c) => s + c.weight, 0);
  const weightedSum = slots.reduce((s, c) => s + c.score * c.weight, 0);

  return Math.max(0, Math.min(100, weightedSum / totalWeight));
}

/**
 * Convenience: compute equity gap score from an array of IndicatorRows
 * for all matching Black/White pairs within the array (legacy interface).
 *
 * This overload handles the original call signature used in components
 * that pass all rows for a geography. It uses 'neutral' direction by
 * default — prefer the two-row overload with an explicit direction when
 * per-indicator direction is known.
 */
export function computeEquityGapScoreFromRows(
  rows: IndicatorRow[],
  direction: IndicatorDirection = 'neutral',
  hp2030?: Record<string, HP2030Row>,
  focalRace = 'black',
  refRace = 'white'
): number | null {
  const focal = rows.filter(r => r.race_group === focalRace);
  const ref = rows.filter(r => r.race_group === refRace);

  const scores = focal.map(f => {
    const r = ref.find(row => row.indicator_id === f.indicator_id);
    if (!r) return null;
    // Use per-indicator direction when caller passes 'neutral' (the default)
    const perIndicatorDir: IndicatorDirection =
      direction === 'neutral' ? getIndicatorDirection(f.indicator_id) : direction;
    return computeEquityGapScoreRaw(f, r, perIndicatorDir, hp2030); // unrounded: the mean is rounded once, below
  }).filter((s): s is number => s !== null);

  // BUG-EGS-ZERO-1 + BUG-RURAL-SCORE: return null (not 0) when fewer than 2 valid
  // Black/White pairs are found. 0 is indistinguishable from true parity and would
  // show "Near Parity" / "Minimal disparity" for rural ZIPs with no Black population
  // data — actively misleading. Callers must render null as "Insufficient data".
  if (scores.length < 2) return null;
  return Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
}

// ─── 7-Race equity gap: types, constants, and calculations ──────────────────

/**
 * The nine canonical race/ethnicity groups in the Nebraska Equity Atlas.
 *
 * Data sources (iter.duckdb cx__dl_trackc_nea_all_indicators_nebraska_geos_long):
 *   raceth=1  → white
 *   raceth=2  → black
 *   raceth=3  → hispanic  (label: "Latino")
 *   raceth=4  → other     (unlabeled; ~280 rows; Census "other" category)
 *   raceth=5  → aian      (label: "Native American")
 *   raceth=6  → multiracial (label: "Mixed/other")
 *   raceth=7  → people_of_color (label: "People of color" — PoC aggregate)
 *   raceth=8  → asian     (label: "Asian American")
 *   raceth=9  → nhpi      (label: "Pacific Islander")
 *   raceth=0  → used as the Nebraska state-average reference, not a group
 *
 * These match the race_group values in canonical_indicators_raw / canonical_disparities
 * and the RACE_LABEL_TO_GROUP / RACE_CODE_TO_GROUP maps in lib/data.ts.
 */
export type RaceGroup =
  | 'black'
  | 'white'
  | 'hispanic'
  | 'asian'
  | 'aian'
  | 'nhpi'
  | 'multiracial'
  | 'people_of_color'
  | 'other';

/** Ordered list of all 9 race groups. */
export const RACE_GROUPS: RaceGroup[] = [
  'black',
  'white',
  'hispanic',
  'asian',
  'aian',
  'nhpi',
  'multiracial',
  'people_of_color',
  'other',
];

/**
 * CSS color tokens for each race group, matching the design system tokens
 * (`--race-black`, `--race-white`, etc.) defined in globals.css.
 */
export const RACE_COLORS: Record<RaceGroup, string> = {
  black:            '#1E3A5F',
  white:            '#6B7280',
  hispanic:         '#92400E',
  asian:            '#065F46',
  aian:             '#7C3D12',
  nhpi:             '#1E40AF',
  multiracial:      '#5B21B6',
  people_of_color:  '#374151',
  other:            '#9CA3AF',
};

/** Human-readable labels for each race group. */
export const RACE_LABELS: Record<RaceGroup, string> = {
  black:            'Black / African American',
  white:            'White',
  hispanic:         'Hispanic / Latino',
  asian:            'Asian American',
  aian:             'Native American',
  nhpi:             'Pacific Islander',
  multiracial:      TWO_OR_MORE_RACES_LABEL,
  people_of_color:  PEOPLE_OF_COLOR_COMPOSITE_LABEL,
  other:            'Other',
};

/** Per-group equity metrics relative to a reference value. */
export interface RaceGroupMetrics {
  /** Rate Ratio: group_rate / ref_rate (flipped for higher_better so >1 = disadvantaged). */
  rate_ratio: number | null;
  /** Rate Difference: group_rate − ref_rate (raw units). */
  rate_difference: number | null;
  /**
   * Population Attributable Risk % (Levin's formula):
   *   PAR% = p(r−1) / [p(r−1)+1] × 100
   * where p = group population share, r = rate_ratio.
   * Meaningful only when rate_ratio > 1 (disadvantaged) and p is known.
   */
  par_pct: number | null;
  /** Wilson score 95% CI for the group rate (for proportions only). */
  wilson_ci: [number, number] | null;
  /** Equity interpretation given direction. */
  gap_label: 'disparity' | 'favorable' | 'parity' | null;
}

/** Full multi-race equity gap result for one indicator × geography. */
export interface MultiRaceEquityGap {
  /** Reference used: Nebraska state average preferred; White fallback. */
  reference_group: 'nebraska_avg' | 'white';
  reference_value: number | null;
  direction: IndicatorDirection;
  by_group: Partial<Record<RaceGroup, RaceGroupMetrics>>;
  /** Index of Disparity across all groups with valid data (0–100, percent). */
  index_of_disparity: number | null;
  /** Between-Group Variance (population-weighted). */
  between_group_variance: number | null;
  /** Number of groups with valid (non-null) data included. */
  valid_group_count: number;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Wilson score 95% confidence interval for a proportion (0–1 scale).
 *
 * Wilson (1927) / Newcombe (1998): preferred over Wald CI for proportions
 * because it stays within [0, 1] and behaves well near 0 and 1.
 *
 * @param p  Observed proportion (0–1)
 * @param n  Sample size
 * @param z  z-score for desired confidence level (default 1.96 → 95% CI)
 */
export function wilsonCI(p: number, n: number, z = Z_95): [number, number] | null {
  if (n <= 0 || p < 0 || p > 1) return null;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const spread = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, centre - spread), Math.min(1, centre + spread)];
}

/**
 * 95% CI for a 2×2 table RISK (rate) ratio via the log method (Katz).
 *   RR = [a/(a+b)] / [c/(c+d)]
 *   se(ln RR) = sqrt(1/a - 1/(a+b) + 1/c - 1/(c+d))
 *   CI = exp(ln(RR) ± 1.96 × se)
 * (The previous sqrt(1/a + 1/b + 1/c + 1/d) is the standard error of the ODDS ratio and made every risk-ratio interval too wide.)
 *
 * @param a  Exposed cases
 * @param b  Exposed non-cases
 * @param c  Unexposed cases
 * @param d  Unexposed non-cases
 */
export function rateRatioCI(
  a: number, b: number, c: number, d: number,
): [number, number] | null {
  if (a <= 0 || b <= 0 || c <= 0 || d <= 0) return null;
  const rr = (a / (a + b)) / (c / (c + d));
  if (rr <= 0) return null;
  const se = Math.sqrt(1 / a - 1 / (a + b) + 1 / c - 1 / (c + d));
  return [Math.exp(Math.log(rr) - Z_95 * se), Math.exp(Math.log(rr) + Z_95 * se)];
}

/**
 * Compute Rate Ratio for a single group vs a reference value.
 * Returns direction-adjusted ratio so >1 always means the group is disadvantaged.
 */
export function computeGroupRateRatio(
  groupRate: number,
  refRate: number,
  direction: IndicatorDirection,
): number | null {
  return directionalRatio(groupRate, refRate, direction);
}

/**
 * Levin's formula, as published: PAR% = p(r−1) / [p(r−1)+1] × 100, where p = the exposed group's share of the population
 * and r = the rate ratio of the exposed group to the UNEXPOSED group (everyone outside it).
 *
 * Do NOT pass a ratio to the all-race total: the total contains the group, so that ratio is not Levin's r and the result
 * is too small. Use parPercent() (disparity-stats), which takes the group rate, the all-race rate and the share and does
 * the conversion, gates on unit and direction, and is what every page must call. Kept only for the textbook formula.
 */
export function computePAR(
  rateRatio: number | null,
  populationShare: number | null,
): number | null {
  if (rateRatio == null || populationShare == null) return null;
  if (rateRatio <= 0 || populationShare < 0 || populationShare > 1) return null;
  const numerator = populationShare * (rateRatio - 1);
  return (numerator / (numerator + 1)) * 100;
}

/**
 * Between-Group Variance (BGV) — population-weighted variance of group rates.
 *
 * BGV = Σ [ p(g) × (rate(g) − rate_avg)² ]
 *
 * where rate_avg is the population-weighted mean of all group rates.
 */
export function computeBetweenGroupVariance(
  groupRates: Partial<Record<RaceGroup, number | null>>,
  populationShares: Partial<Record<RaceGroup, number | null>>,
): number | null {
  const pairs: Array<{ rate: number; share: number }> = [];
  for (const g of RACE_GROUPS) {
    if (!isComparisonGroup(g)) continue; // 'people_of_color' overlaps the other groups: counting it double-weights people
    const r = groupRates[g];
    const p = populationShares[g];
    if (r != null && p != null && p >= 0) {
      pairs.push({ rate: r, share: p });
    }
  }
  if (pairs.length < 2) return null;

  const totalShare = pairs.reduce((s, p) => s + p.share, 0);
  if (totalShare === 0) return null;

  const weightedMean = pairs.reduce((s, p) => s + p.rate * (p.share / totalShare), 0);
  return pairs.reduce(
    (s, p) => s + (p.share / totalShare) * Math.pow(p.rate - weightedMean, 2),
    0,
  );
}

/**
 * Benjamini-Hochberg FDR correction.
 *
 * @param pValues  Raw p-values for all comparisons
 * @param fdr      Desired false discovery rate (default 0.05)
 */
export function benjaminiHochberg(
  pValues: number[],
  fdr = 0.05,
): Array<{ pValue: number; significant: boolean }> {
  const { reject } = benjaminiHochbergFull(pValues, fdr);
  return pValues.map((p, i) => ({ pValue: p, significant: reject[i] === true }));
}

// ─── Main multi-race equity gap computation ───────────────────────────────────

/**
 * Compute equity gap metrics for all 7 race groups vs a reference.
 *
 * Reference selection:
 *   1. If `nebraskaAvgValue` is provided and non-null, use it as the reference.
 *   2. Otherwise fall back to the White group value.
 *
 * @param groupValues       Map of race group → observed rate (may be null)
 * @param direction         Whether higher or lower values are better
 * @param nebraskaAvgValue  Nebraska state average (preferred reference)
 * @param populationShares  Optional: map of race group → share of total population (0–1)
 */
export function computeMultiRaceEquityGap(
  groupValues: Partial<Record<RaceGroup, number | null>>,
  direction: IndicatorDirection,
  nebraskaAvgValue?: number | null,
  populationShares?: Partial<Record<RaceGroup, number | null>>,
  /** canonical unit of the values; needed for PAR% (rate units only), omitted -> no PAR% */
  unit?: string | null,
): MultiRaceEquityGap {
  const whiteValue = groupValues['white'] ?? null;
  const refValue: number | null =
    nebraskaAvgValue != null ? nebraskaAvgValue : whiteValue;
  const reference_group: 'nebraska_avg' | 'white' =
    nebraskaAvgValue != null ? 'nebraska_avg' : 'white';

  const by_group: Partial<Record<RaceGroup, RaceGroupMetrics>> = {};
  let valid_group_count = 0;

  for (const group of RACE_GROUPS) {
    const gVal = groupValues[group];
    if (gVal == null || refValue == null) continue;

    valid_group_count++;

    const rate_ratio = computeGroupRateRatio(gVal, refValue, direction);
    const rate_difference = gVal - refValue;
    const pShare = populationShares?.[group] ?? null;
    const par_pct = parPercent({ rate: gVal, refRate: refValue, share: pShare, direction, unit });

    let gap_label: RaceGroupMetrics['gap_label'];
    if (direction === 'neutral') {
      gap_label = null;
    } else if (rate_ratio != null) {
      if (rate_ratio > 1.0) gap_label = 'disparity';
      else if (rate_ratio < 1.0) gap_label = 'favorable';
      else gap_label = 'parity';
    } else {
      if (direction === 'lower_better') {
        gap_label = rate_difference > 0 ? 'disparity' : rate_difference < 0 ? 'favorable' : 'parity';
      } else {
        gap_label = rate_difference < 0 ? 'disparity' : rate_difference > 0 ? 'favorable' : 'parity';
      }
    }

    by_group[group] = { rate_ratio, rate_difference, par_pct, wilson_ci: null, gap_label };
  }

  // Build IoD input: use a sentinel '__ref__' key when reference is Nebraska avg
  const iodInput: Record<string, number | null> = {};
  if (reference_group === 'nebraska_avg') {
    iodInput['__ref__'] = refValue;
    for (const g of RACE_GROUPS) {
      const v = groupValues[g];
      if (v != null) iodInput[g] = v;
    }
  } else {
    for (const g of RACE_GROUPS) {
      const v = groupValues[g];
      if (v != null) iodInput[g] = v;
    }
  }

  const index_of_disparity = refValue != null
    ? computeIndexOfDisparity(
        iodInput,
        reference_group === 'nebraska_avg' ? '__ref__' : 'white',
      )
    : null;

  const between_group_variance =
    populationShares != null
      ? computeBetweenGroupVariance(groupValues, populationShares)
      : null;

  return {
    reference_group,
    reference_value: refValue,
    direction,
    by_group,
    index_of_disparity,
    between_group_variance,
    valid_group_count,
  };
}

// ─── Equity gap score interpretation ────────────────────────────────────────

export interface ScoreInterpretation {
  tier: 'minimal' | 'moderate' | 'substantial' | 'severe' | 'extreme';
  label: string;
  color: string;
}

/**
 * Map a 0–100 equity gap score to a human-readable tier.
 * Thresholds consistent with RWJF County Health Rankings disparity tiers.
 */
export function interpretEquityGapScore(score: number): ScoreInterpretation {
  if (score < 20) return { tier: 'minimal',    label: 'Minimal disparity',    color: '#2e8b57' };
  if (score < 40) return { tier: 'moderate',   label: 'Moderate disparity',   color: '#f4a261' };
  if (score < 60) return { tier: 'substantial', label: 'Substantial disparity', color: '#e76f51' };
  if (score < 80) return { tier: 'severe',     label: 'Severe disparity',     color: '#c0392b' };
  return              { tier: 'extreme',    label: 'Extreme disparity',    color: '#7b1818' };
}
