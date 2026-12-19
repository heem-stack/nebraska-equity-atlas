/**
 * Confidence/magnitude-aware strength classification for auto-generated
 * narrative text (Grant Builder, and eventually CNA Builder — same deferred
 * bug class, documented separately for that tool).
 *
 * Root cause this fixes: Grant Builder's narrative templates previously
 * hardcoded strength adjectives ("severe," "persistent," "significant")
 * per grant program, with zero connection to the actual computed rate
 * ratio or to whether any reliable gap data existed at all for the
 * selected location. A trivial 1.05x rate ratio got the same "severe
 * disparities" language as an 8x ratio, and the narrative could assert
 * disparities even when the tool's own data panel found none.
 *
 * No sample-size or margin-of-error field exists anywhere in the current
 * data files (checked public/data/home_stats.json and
 * geo_indicators_acs_allrace_zcta.json — both carry a point value only),
 * so this classifies by rate-ratio magnitude and by whether any gap data
 * was found at all, rather than a statistical confidence interval that
 * the data doesn't support. `hasData` should be `false` whenever the
 * caller's own gap list is empty — never fabricate a tier from no input.
 */

export type StrengthTier = 'minimal' | 'moderate' | 'substantial' | 'severe' | 'insufficient_data';

/** Symmetric around parity (1.0): a ratio of 0.4 and a ratio of 2.5 are the
 *  same magnitude of gap in opposite directions. */
export function classifyStrength(rateRatio: number | null, hasData: boolean): StrengthTier {
  if (!hasData || rateRatio == null || rateRatio <= 0 || !isFinite(rateRatio)) {
    return 'insufficient_data';
  }
  const magnitude = rateRatio >= 1 ? rateRatio : 1 / rateRatio;
  if (magnitude >= 3.0) return 'severe';
  if (magnitude >= 2.0) return 'substantial';
  if (magnitude >= 1.3) return 'moderate';
  return 'minimal';
}

/** Single-word adjective for each real (non-"insufficient_data") tier, for
 *  dropping into a narrative template in place of a hardcoded severity word. */
export const STRENGTH_ADJECTIVE: Record<Exclude<StrengthTier, 'insufficient_data'>, string> = {
  severe: 'severe',
  substantial: 'substantial',
  moderate: 'moderate',
  minimal: 'modest',
};

/** Given a list of items each carrying a `rate_ratio`, returns the one with
 *  the largest magnitude (distance from parity) — not just the first one —
 *  so strength classification reflects the strongest evidence available
 *  regardless of how the caller's list happened to be ordered.
 *
 *  Uses the same symmetric-around-1.0 magnitude as classifyStrength() above
 *  (`max(r, 1/r)`), not `abs(r - 1)`: the latter is NOT symmetric under
 *  r -> 1/r (e.g. abs(0.4-1)=0.6 vs abs(1.8-1)=0.8 would wrongly rank a 1.8x
 *  gap above a 2.5x gap in the opposite direction, 0.4 = 1/2.5), which could
 *  pick a less-severe gap as "strongest" and understate the narrative. */
export function strongestRateRatio<T extends { rate_ratio: number }>(items: readonly T[]): T | null {
  if (items.length === 0) return null;
  const magnitude = (r: number) => (r >= 1 ? r : 1 / r);
  return items.reduce((max, item) =>
    magnitude(item.rate_ratio) > magnitude(max.rate_ratio) ? item : max,
  );
}
