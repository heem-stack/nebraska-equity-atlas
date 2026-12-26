/**
 * disparity-metrics.ts — Per-race-group disparity statistics for the Results page (Bug R6)
 *
 * Implements:
 *   - Rate Ratio (RR) with direction awareness
 *   - Rate Difference (RD)
 *   - Population Attributable Risk % (PAR%)
 *   - 95% CI for ln(RR) using SE or Poisson approximation from n
 *   - Benjamini-Hochberg FDR correction at q = 0.05
 *
 * References:
 *   - Rothman KJ, Greenland S. Modern Epidemiology, 3rd ed. (2008) — RR, RD, PAR
 *   - Benjamini Y, Hochberg Y. JRSS-B 57(1):289-300 (1995) — BH-FDR
 *   - CDC/NCHS Data Presentation Standards for Proportions (Schiller et al. 2012)
 */

import type { IndicatorDirection } from './equity-gap';
import { canonicalUnit } from './data-guards';
import { pairReliability } from './disparity-reliability';
import type { ReliabilityInput } from './reliability';
import {
  benjaminiHochbergFull,
  directionalRatio,
  lnRRStats,
  parPercent,
  rateDifference,
  referenceIsPlainGroupMean,
  seFromMoe,
} from './disparity-stats';

// The formulas live in ./disparity-stats (the one implementation). This file only assembles the per-group table.

// ─── Types ───────────────────────────────────────────────────────────────────

export interface GroupDisparityRow {
  race: string;
  rate: number | null;
  refRate: number | null;
  /** direction-aware rate ratio (> 1 = worse off than the reference); null when undefined (see rrNote) */
  rr: number | null;
  /** why rr is null although both rates exist: a zero good-outcome rate has no finite ratio */
  rrNote: 'group_rate_zero' | 'reference_not_a_total' | 'not_enough_reliable_data' | null;
  rd: number | null;
  parPct: number | null;
  lnRRci95: [number, number] | null;
  pvalue: number | null;
  /** Benjamini-Hochberg adjusted p-value across the groups of this table */
  adjustedP: number | null;
  significant: boolean | null;
}

export interface GroupDisparityResult {
  rows: GroupDisparityRow[];
  referenceRace: string;
  referenceRate: number | null;
}

export interface GroupDisparityOptions {
  /** unit of the indicator (any spelling lib/data-guards canonicalUnit knows); PAR% needs a rate unit */
  unit?: string | null;
  /** published 90% margins of error per race (same unit as the rates); converted to standard errors (MOE / 1.645) */
  moeByRace?: Record<string, number | null | undefined>;
  /**
   * Apply the reliability standard (lib/reliability.ts, via lib/disparity-reliability.ts): a group whose value or whose reference value is not
   * usable for derived statistics, or whose ratio fails its own CV, gets no ratio, difference, PAR%, CI, p-value or star
   * (rrNote 'not_enough_reliable_data'); standard errors come from the classifier; BH-FDR counts only comparisons that pass.
   * `cells` carries the per-race reliability fields besides the margin of error (counts, group population, suppression flag).
   */
  reliability?: {
    level?: string | null;
    sourceFamily?: ReliabilityInput['source_family'];
    year?: number | string | null;
    cells?: Record<string, Partial<ReliabilityInput>>;
  };
}

// ─── BH-FDR ──────────────────────────────────────────────────────────────────

/**
 * Benjamini-Hochberg FDR correction.
 * Returns array of booleans: true = reject H0 (significant at given q); null stays null.
 * m is the number of NON-null p-values (a null is not a test).
 */
export function benjaminiHochberg(pvalues: (number | null)[], q = 0.05): (boolean | null)[] {
  return benjaminiHochbergFull(pvalues, q).reject;
}

// ─── Core metric computations ─────────────────────────────────────────────────

/** Rate Ratio: group rate ÷ reference rate, direction-aware (> 1 always means disadvantaged).
 *  Infinity when a higher-is-better group rate is exactly 0; null when undefined. */
export function computeRR(
  rate: number,
  refRate: number,
  direction: IndicatorDirection,
): number | null {
  return directionalRatio(rate, refRate, direction);
}

/** Rate Difference: group rate − reference rate (raw units). */
export function computeRD(rate: number, refRate: number): number {
  return rate - refRate;
}

// ─── Main computation ─────────────────────────────────────────────────────────

/**
 * Compute per-race-group disparity statistics for one indicator against the all-race reference.
 *
 * @param groupValues  Map of race slug → rate (from PivotRow.groupValues)
 * @param direction    Indicator direction (higher_better | lower_better | neutral)
 * @param raceOrder    Canonical race order (default: all 8 canonical groups)
 * @param seByRace     Optional: standard error of each race's rate (same unit as the rate); see opts.moeByRace
 * @param nByRace      Optional: EVENT counts per race (Poisson approximation); never a sample size
 * @param populationShareByRace  Optional: each race's share of the population the rate is measured on (0-1), for Levin's
 *                     PAR% (see parPercent()); a race without a share gets no PAR%, never a different formula
 * @param bhQ          BH-FDR q threshold (default 0.05); the family is the tested groups of this one table
 * @param opts         unit (PAR% is defined for rate units only) and moeByRace
 */
export function computeGroupDisparities(
  groupValues: Record<string, number | null>,
  direction: IndicatorDirection,
  raceOrder: readonly string[] = ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'],
  seByRace?: Record<string, number>,
  nByRace?: Record<string, number>,
  populationShareByRace?: Record<string, number | null>,
  bhQ = 0.05,
  opts: GroupDisparityOptions = {},
): GroupDisparityResult {
  const refRace = 'all';
  const refRate = groupValues[refRace] ?? null;
  const unit = canonicalUnit(opts.unit) ?? '';

  const se = (race: string): number | null => {
    const direct = seByRace?.[race];
    if (direct != null && direct > 0) return direct;
    return seFromMoe(opts.moeByRace?.[race]);
  };

  const nonRefRaces = raceOrder.filter(r => r !== refRace);
  // a "total" that is just the average of the group rows is not a population total: no ratio, difference or PAR% against it
  const refNotATotal = referenceIsPlainGroupMean(groupValues, refRace, opts.reliability?.sourceFamily);

  const rows: GroupDisparityRow[] = nonRefRaces.map(race => {
    const rate = groupValues[race] ?? null;

    if (rate == null || refRate == null || refNotATotal) {
      return { race, rate, refRate, rr: null, rrNote: refNotATotal && rate != null && refRate != null ? 'reference_not_a_total' : null, rd: null, parPct: null, lnRRci95: null, pvalue: null, adjustedP: null, significant: null };
    }

    // reliability standard: both values must be usable for derived statistics and the ratio's own precision must pass
    let seGroupRel: number | null | undefined; let seRefRel: number | null | undefined;
    if (opts.reliability) {
      const mk = (r: string, v: number): ReliabilityInput => ({
        unit, source_family: opts.reliability!.sourceFamily ?? null, geography_level: opts.reliability!.level ?? null, year: opts.reliability!.year ?? null,
        race: r, moe: opts.moeByRace?.[r] ?? null, ...(opts.reliability!.cells?.[r] ?? {}), value: v,
      });
      const pr = pairReliability(mk(race, rate), mk(refRace, refRate));
      if (!pr.ok) {
        return { race, rate, refRate, rr: null, rrNote: 'not_enough_reliable_data', rd: null, parPct: null, lnRRci95: null, pvalue: null, adjustedP: null, significant: null };
      }
      seGroupRel = pr.seGroup; seRefRel = pr.seRef;
    }
    const raw = directionalRatio(rate, refRate, direction);
    const rr = raw != null && Number.isFinite(raw) ? raw : null;
    const rrNote: GroupDisparityRow['rrNote'] = raw === Infinity ? 'group_rate_zero' : null;
    const rd = rateDifference(rate, refRate);
    const parPct = parPercent({ rate, refRate, share: populationShareByRace?.[race] ?? null, direction, unit });

    const stats = lnRRStats({
      rate, refRate, direction,
      seRate: opts.reliability ? seGroupRel : se(race), seRef: opts.reliability ? seRefRel : se(refRace),
      eventsRate: nByRace?.[race], eventsRef: nByRace?.[refRace],
    });

    return {
      race, rate, refRate, rr, rrNote, rd, parPct,
      lnRRci95: stats ? stats.ci95 : null,
      pvalue: stats ? stats.p : null,
      adjustedP: null,
      significant: null,
    };
  });

  // Benjamini-Hochberg across the groups tested in this table (nulls are not tests)
  const bh = benjaminiHochbergFull(rows.map(r => r.pvalue), bhQ);
  for (let i = 0; i < rows.length; i++) {
    rows[i].significant = bh.reject[i];
    rows[i].adjustedP = bh.adjusted[i];
  }

  return { rows, referenceRace: refRace, referenceRate: refRate };
}
