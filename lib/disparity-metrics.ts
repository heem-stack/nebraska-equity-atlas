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
import { computePAR } from './equity-gap';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface GroupDisparityRow {
  race: string;
  rate: number | null;
  refRate: number | null;
  rr: number | null;
  rd: number | null;
  parPct: number | null;
  lnRRci95: [number, number] | null;
  pvalue: number | null;
  significant: boolean | null;
}

export interface GroupDisparityResult {
  rows: GroupDisparityRow[];
  referenceRace: string;
  referenceRate: number | null;
}

// ─── BH-FDR ──────────────────────────────────────────────────────────────────

/**
 * Benjamini-Hochberg FDR correction.
 * Returns array of booleans: true = reject H0 (significant at given q).
 */
export function benjaminiHochberg(pvalues: (number | null)[], q = 0.05): (boolean | null)[] {
  const m = pvalues.length;
  if (m === 0) return [];

  const indexed = pvalues.map((p, i) => ({ p, i }));
  const valid = indexed.filter(x => x.p != null) as { p: number; i: number }[];
  valid.sort((a, b) => a.p - b.p);

  const result: (boolean | null)[] = pvalues.map(p => (p == null ? null : false));

  let lastReject = -1;
  for (let k = 0; k < valid.length; k++) {
    if (valid[k].p <= ((k + 1) / m) * q) {
      lastReject = k;
    }
  }

  for (let k = 0; k <= lastReject; k++) {
    result[valid[k].i] = true;
  }

  return result;
}

// ─── Core metric computations ─────────────────────────────────────────────────

/** Rate Ratio: group rate ÷ reference rate.
 *  For higher_better: inverted so >1 always means disadvantaged group. */
export function computeRR(
  rate: number,
  refRate: number,
  direction: IndicatorDirection,
): number | null {
  if (refRate === 0) return null;
  const raw = rate / refRate;
  return direction === 'higher_better' ? refRate / rate : raw;
}

/** Rate Difference: group rate − reference rate (raw units). */
export function computeRD(rate: number, refRate: number): number {
  return rate - refRate;
}

/**
 * 95% CI for ln(RR) using standard error of ln(RR).
 * When SE is provided directly (from canonical_estimates), uses it.
 * When n (sample count) is provided, approximates SE via Poisson: SE ≈ sqrt(1/count).
 * Returns [lowerRR, upperRR] on the original RR scale.
 */
export function computeLnRRCI(
  rr: number,
  seGroup?: number,
  seRef?: number,
  nGroup?: number,
  nRef?: number,
): [number, number] | null {
  if (rr <= 0) return null;
  const lnRR = Math.log(rr);

  let seLnRR: number | null = null;

  if (seGroup != null && seRef != null && seGroup > 0 && seRef > 0) {
    seLnRR = Math.sqrt((seGroup / rr) ** 2 + (seRef / rr) ** 2);
  } else if (nGroup != null && nRef != null && nGroup > 0 && nRef > 0) {
    seLnRR = Math.sqrt(1 / nGroup + 1 / nRef);
  }

  if (seLnRR == null) return null;

  const z95 = 1.96;
  return [
    Math.exp(lnRR - z95 * seLnRR),
    Math.exp(lnRR + z95 * seLnRR),
  ];
}

/**
 * Approximate two-sided p-value from z-score (normal approximation).
 * z = ln(RR) / SE(ln(RR))
 */
function pFromZ(z: number): number {
  const absZ = Math.abs(z);
  // Rational approximation for the standard normal CDF tail
  const p = 0.3275911;
  const a = [0.254829592, -0.284496736, 1.421413741, -1.453152027, 1.061405429];
  const t = 1 / (1 + p * absZ);
  let poly = 0;
  for (let i = 4; i >= 0; i--) poly = poly * t + a[i];
  const tail = poly * t * Math.exp(-absZ * absZ / 2);
  return 2 * tail;
}

// ─── Main computation ─────────────────────────────────────────────────────────

/**
 * Compute per-race-group disparity statistics for one indicator.
 *
 * @param groupValues  Map of race slug → rate (from PivotRow.groupValues)
 * @param direction    Indicator direction (higher_better | lower_better | neutral)
 * @param raceOrder    Canonical race order (default: all 8 canonical groups)
 * @param seByRace     Optional: SE per race from canonical_estimates
 * @param nByRace      Optional: sample count per race
 * @param populationShareByRace  Optional: each race's share of the total population (0-1),
 *                     required for genuine Levin's PAR% (see computePAR() in ./equity-gap).
 *                     When a race has no share on file, its PAR% is omitted (null), never
 *                     guessed via a different formula under the same label.
 * @param bhQ          BH-FDR q threshold (default 0.05)
 */
export function computeGroupDisparities(
  groupValues: Record<string, number | null>,
  direction: IndicatorDirection,
  raceOrder: readonly string[] = ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'],
  seByRace?: Record<string, number>,
  nByRace?: Record<string, number>,
  populationShareByRace?: Record<string, number | null>,
  bhQ = 0.05,
): GroupDisparityResult {
  const refRace = 'all';
  const refRate = groupValues[refRace] ?? null;

  const nonRefRaces = raceOrder.filter(r => r !== refRace);

  const rows: GroupDisparityRow[] = nonRefRaces.map(race => {
    const rate = groupValues[race] ?? null;

    if (rate == null || refRate == null) {
      return { race, rate, refRate, rr: null, rd: null, parPct: null, lnRRci95: null, pvalue: null, significant: null };
    }

    const rr = computeRR(rate, refRate, direction);
    const rd = computeRD(rate, refRate);
    // computeRR() already direction-adjusts so rr > 1 always means "disadvantaged" — genuine
    // Levin's PAR% (computePAR) only when a real population share exists for this race; null
    // otherwise, never a different formula silently standing in under the same "PAR%" label.
    const share = populationShareByRace?.[race] ?? null;
    const parPct = rr != null && rr > 1 ? computePAR(rr, share) : null;

    const ci = rr != null
      ? computeLnRRCI(
          rr,
          seByRace?.[race],
          seByRace?.[refRace],
          nByRace?.[race],
          nByRace?.[refRace],
        )
      : null;

    let pvalue: number | null = null;
    if (ci != null && rr != null && rr > 0) {
      const lnRR = Math.log(rr);
      const lnLower = Math.log(ci[0]);
      const lnUpper = Math.log(ci[1]);
      const se = (lnUpper - lnLower) / (2 * 1.96);
      if (se > 0) pvalue = pFromZ(lnRR / se);
    }

    return { race, rate, refRate, rr, rd, parPct, lnRRci95: ci, pvalue, significant: null };
  });

  // Apply BH-FDR across all groups
  const pvals = rows.map(r => r.pvalue);
  const sigs = benjaminiHochberg(pvals, bhQ);
  for (let i = 0; i < rows.length; i++) {
    rows[i].significant = sigs[i];
  }

  return { rows, referenceRace: refRace, referenceRate: refRate };
}
