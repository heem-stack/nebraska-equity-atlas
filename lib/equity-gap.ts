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

// ─── Types ──────────────────────────────────────────────────────────────────

export type UnitCompatibility = 'compatible' | 'mixed_units' | 'unknown';
export type IndicatorDirection = 'higher_better' | 'lower_better' | 'neutral';

export interface DirectionalEquityGap {
  disadvantage_ratio: number | null; // >1 = Black disadvantaged, <1 = at parity or better; null = cannot compute (zero denominator or neutral direction)
  absolute_gap: number;       // black - white (raw units)
  pct_gap: number;            // ((black - white) / |white|) * 100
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
  year: number;
  objective_id: string;
  description: string;
  direction: 'decrease' | 'increase';
  benchmark_type: 'hp2030' | 'evidence_based';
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

  const b = blackRow.value;
  const w = whiteRow.value;
  if (b === null || b === undefined || w === null || w === undefined || w === 0) return null;

  // Apply direction: white/black for higher_better so >1 always means disadvantaged
  if (direction === 'higher_better') return b > 0 ? w / b : null;
  return b / w; // lower_better and neutral: black/white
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
    : 0;

  let disadvantage_ratio: number | null;
  if (direction === 'lower_better') {
    // CR-L1: return null when white denominator is 0 — division would produce Infinity/NaN, not parity
    disadvantage_ratio = whiteValue > 0 ? blackValue / whiteValue : null;
  } else if (direction === 'higher_better') {
    // CR-L1: return null when black denominator is 0
    disadvantage_ratio = blackValue > 0 ? whiteValue / blackValue : null;
  } else {
    // CR-M4: neutral direction is ambiguous — callers should resolve direction via
    // getIndicatorDirection() before calling this function; return null so neutral
    // indicators are excluded from aggregate scores rather than treated as lower_better
    disadvantage_ratio = null;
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
    ([g, v]) => g !== referenceGroup && v != null,
  ) as [string, number][];

  if (comparisons.length === 0) return null;

  const sumDeviations = comparisons.reduce(
    (acc, [, v]) => acc + Math.abs(v - refValue) / Math.abs(refValue),
    0,
  );

  return Math.round((sumDeviations / comparisons.length) * 1000) / 10; // 1 decimal, % units
}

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
    if (group === referenceGroup || value == null) continue;
    const ratio =
      direction === 'higher_better'
        ? value > 0 ? refValue / value : Infinity
        : refValue !== 0 ? value / refValue : Infinity;
    if (ratio > worstRatio) {
      worstRatio = ratio;
      worstGroup = group;
    }
  }

  if (!worstGroup || !isFinite(worstRatio)) return null;
  return { group: worstGroup, ratio: Math.round(worstRatio * 100) / 100 };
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
 *   Black NE poverty rate = 24.1%, HP2030 target = 7.5% (direction: decrease)
 *   gap = 24.1 − 7.5 = +16.6 pp → does not meet target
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
  const interpretation = meetsTarget
    ? `Meets HP2030 target (${objective_id}): ${value.toFixed(1)} ${direction === 'decrease' ? '≤' : '≥'} ${target}`
    : `Does not meet HP2030 target (${objective_id}): ${absGap.toFixed(1)} ${direction === 'decrease' ? 'above' : 'below'} target of ${target}`;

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
  return Math.min(100, (Math.abs(Math.log(disadvantage_ratio)) / LOG_CEILING) * 100);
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
  return Math.min(100, (Math.abs(cohensD) / 2.0) * 100);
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

  // Component 2: Cohen's d (weight 0.30)
  let comp2: number | null = null;
  if (black.cohens_d !== null && black.cohens_d !== undefined) {
    comp2 = cohensDtoScore(black.cohens_d);
  }

  // Component 3: HP2030 benchmark miss (weight 0.20)
  let comp3: number | null = null;
  if (hp2030) {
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

  return Math.round(Math.max(0, Math.min(100, weightedSum / totalWeight)));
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
  hp2030?: Record<string, HP2030Row>
): number | null {
  const black = rows.filter(r => r.race_group === 'black');
  const white = rows.filter(r => r.race_group === 'white');

  const scores = black.map(b => {
    const w = white.find(r => r.indicator_id === b.indicator_id);
    if (!w) return null;
    // Use per-indicator direction when caller passes 'neutral' (the default)
    const perIndicatorDir: IndicatorDirection =
      direction === 'neutral' ? getIndicatorDirection(b.indicator_id) : direction;
    return computeEquityGapScore(b, w, perIndicatorDir, hp2030);
  }).filter((s): s is number => s !== null);

  // BUG-EGS-ZERO-1 + BUG-RURAL-SCORE: return null (not 0) when fewer than 2 valid
  // Black/White pairs are found. 0 is indistinguishable from true parity and would
  // show "Near Parity" / "Minimal disparity" for rural ZIPs with no Black population
  // data — actively misleading. Callers must render null as "Insufficient data".
  if (scores.length < 2) return null;
  return Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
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
