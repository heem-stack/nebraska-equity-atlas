/**
 * disparity-stats.ts -- the ONE implementation of the disparity statistics (session stat-disparity, 2026-12-23).
 *
 * lib/equity-gap.ts, lib/disparity-metrics.ts and (via them) every page that shows a rate ratio, rate difference,
 * PAR%, confidence interval, p-value, significance star or ranking import from here. No copy of these formulas may
 * live anywhere else. Pure functions, no I/O, edge-runtime safe. Verified to 1e-9 against an independent
 * numpy/scipy/statsmodels oracle (scripts/audits/disparity-verify/oracle.py, __tests__/disparity-oracle.test.ts).
 *
 * Conventions
 *   direction   'higher_better' | 'lower_better' | 'neutral' (see lib/indicator-directions.ts)
 *   ratio       direction-aware: > 1 ALWAYS means the group is worse off than the reference
 *               lower_better / neutral : group / reference
 *               higher_better          : reference / group   (group 0 with reference > 0 -> Infinity, the worst case)
 *   a ratio is only defined for non-negative values; a negative value, a missing value or a ZERO REFERENCE (any direction) -> null
 *
 * References: Rothman & Greenland, Modern Epidemiology 3e (RR, RD, PAR); Levin 1953 (PAR); Benjamini & Hochberg 1995;
 * U.S. Census Bureau ACS Handbook ch. 8 (published MOE = 1.645 x SE, so SE = MOE / 1.645).
 */

export type Direction = 'higher_better' | 'lower_better' | 'neutral';

/** Two-sided 95% normal critical value, exact (NOT the rounded 1.96: the CI and the p-value must agree on whether 1 is inside). */
export const Z_95 = 1.959963984540054;
/** ACS publishes a 90% margin of error: MOE = 1.645 x standard error. */
export const ACS_MOE_Z = 1.645;

/** Standard error of an ACS estimate from its published 90% margin of error; null for a missing or non-positive MOE. */
export function seFromMoe(moe: number | null | undefined): number | null {
  if (moe == null || !Number.isFinite(moe) || moe <= 0) return null;
  return moe / ACS_MOE_Z;
}

// ─── ratio and difference ──────────────────────────────────────────────────────────────

/** Direction-aware rate ratio (see file header). Infinity is a legitimate result (group 0 on a good outcome). */
export function directionalRatio(group: number | null | undefined, reference: number | null | undefined, direction: Direction): number | null {
  if (group == null || reference == null || !Number.isFinite(group) || !Number.isFinite(reference)) return null;
  if (group < 0 || reference < 0) return null;
  // a zero reference (the all-race / White rate itself is 0) is a data gap, not a benchmark: no ratio in ANY direction
  if (reference === 0) return null;
  if (direction === 'higher_better') return group === 0 ? Infinity : reference / group;
  return group / reference;
}

/** Rate difference in raw units: group - reference. */
export function rateDifference(group: number | null | undefined, reference: number | null | undefined): number | null {
  if (group == null || reference == null || !Number.isFinite(group) || !Number.isFinite(reference)) return null;
  return group - reference;
}

// ─── normal distribution ───────────────────────────────────────────────────────────────

const SQRT_PI = Math.sqrt(Math.PI);

/** erfc(x) for x >= 0, relative error < 1e-12: Maclaurin series of erf below 1.5, continued fraction above. */
function erfcNonNegative(x: number): number {
  if (x === 0) return 1;
  if (x < 1.5) {
    let term = x; let sum = x;
    for (let n = 1; n < 200; n++) {
      term *= -x * x / n;
      const add = term / (2 * n + 1);
      sum += add;
      if (Math.abs(add) < 1e-18 * Math.abs(sum)) break;
    }
    return 1 - (2 / SQRT_PI) * sum;
  }
  if (x > 27) return 0; // exp(-x^2) underflows
  // erfc(x) = exp(-x^2) / (sqrt(pi) * (x + (1/2)/(x + 1/(x + (3/2)/(x + 2/(x + ...))))))
  let t = x;
  for (let n = 400; n >= 1; n--) t = x + (n / 2) / t;
  return Math.exp(-x * x) / (SQRT_PI * t);
}

/** Two-sided p-value of a standard-normal z: 2 * (1 - Phi(|z|)). Null for a non-finite z. */
export function normalTwoSidedP(z: number): number | null {
  if (!Number.isFinite(z)) return null;
  return Math.min(1, erfcNonNegative(Math.abs(z) / Math.SQRT2));
}

// ─── ln(RR): standard error, confidence interval, z, p ─────────────────────────────────

export interface LnRRInput {
  /** the group's rate and the reference rate on the ORIGINAL scale */
  rate: number; refRate: number; direction: Direction;
  /** standard errors of the two rates (same unit as the rates): from published MOEs via seFromMoe() */
  seRate?: number | null; seRef?: number | null;
  /** event counts (numerators) for the Poisson approximation, used only when the standard errors are missing */
  eventsRate?: number | null; eventsRef?: number | null;
}
export interface LnRRStats {
  lnRR: number;
  seLnRR: number;
  /** [lower, upper] on the ratio scale */
  ci95: [number, number];
  z: number;
  /** two-sided p-value for H0: RR = 1 */
  p: number;
  basis: 'moe' | 'poisson';
}

/**
 * 95% CI, z and p of ln(RR) for a direction-aware ratio of two independent estimates.
 *   delta method:  SE(ln RR) = sqrt( (SE_group / rate)^2 + (SE_ref / refRate)^2 )   (the SE of ln(x) is SE(x)/x; inverting
 *                  the ratio for higher_better changes the sign of ln RR, not its SE)
 *   Poisson:       SE(ln RR) = sqrt( 1/events_group + 1/events_ref )   (events must be COUNTS of cases, not a sample size)
 * The two estimates are treated as independent. When the reference is the all-race total (which contains the group) this is
 * conservative: the interval is somewhat wider than the exact one for a group that is a large share of the total.
 * Null whenever the ratio is undefined, zero or infinite, or no usable standard error exists.
 */
export function lnRRStats(i: LnRRInput): LnRRStats | null {
  const rr = directionalRatio(i.rate, i.refRate, i.direction);
  if (rr == null || !Number.isFinite(rr) || rr <= 0) return null;
  let se: number | null = null; let basis: LnRRStats['basis'] = 'moe';
  if (i.seRate != null && i.seRef != null && i.seRate > 0 && i.seRef > 0 && i.rate > 0 && i.refRate > 0) {
    se = Math.sqrt((i.seRate / i.rate) ** 2 + (i.seRef / i.refRate) ** 2);
  } else if (i.eventsRate != null && i.eventsRef != null && i.eventsRate > 0 && i.eventsRef > 0) {
    se = Math.sqrt(1 / i.eventsRate + 1 / i.eventsRef); basis = 'poisson';
  }
  if (se == null || !(se > 0) || !Number.isFinite(se)) return null;
  const lnRR = Math.log(rr);
  const z = lnRR / se;
  const p = normalTwoSidedP(z);
  if (p == null) return null;
  return { lnRR, seLnRR: se, ci95: [Math.exp(lnRR - Z_95 * se), Math.exp(lnRR + Z_95 * se)], z, p, basis };
}

// ─── multiple comparisons ───────────────────────────────────────────────────────────────

/**
 * Benjamini-Hochberg step-up. `m` is the number of tests actually performed: null p-values are NOT tests and are not counted
 * (counting them silently lowers power). Returns, per input position, reject (null for a null p) and the BH-adjusted p-value
 * (monotone, capped at 1). Ties are handled by the step-up rule: every p <= the largest passing order statistic is rejected.
 */
export function benjaminiHochbergFull(pvalues: ReadonlyArray<number | null | undefined>, q = 0.05): { reject: (boolean | null)[]; adjusted: (number | null)[] } {
  const valid: { p: number; i: number }[] = [];
  pvalues.forEach((p, i) => { if (p != null && Number.isFinite(p)) valid.push({ p, i }); });
  const reject: (boolean | null)[] = pvalues.map(() => null);
  const adjusted: (number | null)[] = pvalues.map(() => null);
  const m = valid.length;
  if (m === 0) return { reject, adjusted };
  valid.sort((a, b) => a.p - b.p || a.i - b.i);
  let last = -1;
  for (let k = 0; k < m; k++) if (valid[k].p <= ((k + 1) / m) * q) last = k;
  let running = 1;
  for (let k = m - 1; k >= 0; k--) {
    running = Math.min(running, (valid[k].p * m) / (k + 1));
    adjusted[valid[k].i] = Math.min(1, running);
  }
  const cutoff = last >= 0 ? valid[last].p : -1;
  for (let k = 0; k < m; k++) reject[valid[k].i] = valid[k].p <= cutoff && last >= 0;
  return { reject, adjusted };
}

// ─── population attributable risk ───────────────────────────────────────────────────────

/** Units on which a population attributable risk is defined: an adverse-event rate per population. */
const PAR_RATE_UNITS = new Set(['percent_0_100', 'proportion', 'rate_per_100k', 'rate_per_1k', 'rate_per_10k', 'rate']);
/** Units whose complement (top - value) is the opposite outcome, so a higher_better share can be restated as a risk. */
const PAR_COMPLEMENT_TOP: Record<string, number> = { percent_0_100: 100, proportion: 1 };

export interface ParInput {
  rate: number | null | undefined;
  /** the reference rate: the all-race (everyone) rate that INCLUDES this group */
  refRate: number | null | undefined;
  /** the group's share of the population the rate is measured on (0-1) */
  share: number | null | undefined;
  direction: Direction;
  /** canonical unit (lib/data-guards canonicalUnit) */
  unit: string | null | undefined;
}

/**
 * Levin's population attributable risk of group membership, in percent: the share of the all-population adverse rate that
 * would disappear if the group had the rate of everyone else.
 *
 *   PAR% = p (RR - 1) / (1 + p (RR - 1)),  p = the group's population share, RR = rate(group) / rate(everyone ELSE)
 *
 * The reference in this app is the all-race total, which contains the group, so rate(everyone else) is recovered from
 * rate(all) = p * rate(group) + (1 - p) * rate(else), and the formula collapses to (rate(all) - rate(else)) / rate(all).
 * Using RR = rate(group) / rate(all) in Levin's formula directly (what this app did before) understates the PAR.
 *
 * Defined only for an adverse-outcome rate: lower_better percent / proportion / per-N rates, and higher_better percent /
 * proportion (restated as the complement, e.g. 100 - graduation rate = non-graduation). Medians, dollars, counts, indices and
 * neutral indicators have no attributable risk (null). Also null when the group is not worse off than everyone else, when the
 * share is missing or outside (0, 1), or when the inputs are inconsistent (the group's share alone would exceed the total).
 */
export function parPercent(i: ParInput): number | null {
  const unit = i.unit ?? '';
  if (i.rate == null || i.refRate == null || i.share == null) return null;
  if (!PAR_RATE_UNITS.has(unit) || i.direction === 'neutral') return null;
  if (!(i.share > 0 && i.share < 1)) return null;
  let g = i.rate; let r = i.refRate;
  if (i.direction === 'higher_better') {
    const top = PAR_COMPLEMENT_TOP[unit];
    if (top == null) return null;
    g = top - g; r = top - r;
  }
  if (!Number.isFinite(g) || !Number.isFinite(r) || g < 0 || r <= 0) return null;
  const rest = (r - i.share * g) / (1 - i.share);
  if (rest < 0) return null;
  const par = ((r - rest) / r) * 100;
  return par > 0 ? par : null;
}

// ─── is the "all" value a real total? ──────────────────────────────────────────────────

/** Keys of a group map that are totals / aggregates, not race groups. */
const TOTAL_KEYS = new Set(['all', 'ne_state_avg', 'people_of_color', 'unknown']);

/**
 * True when the all-population value equals the PLAIN (unweighted) average of the race-group values. A real population total is a
 * weighted average (the large group dominates), so an exact plain average means the file computed its "total" as the mean of the
 * rows (seen in legacy series: NAEP, HMDA home-purchase denial 2024/2025 served 15.53 vs the true 8.31, all-cause mortality 'all' below
 * White, absent_over_20_days, students_disciplined, low_birth_weight). Every ratio, difference or PAR% against such a "total" is wrong,
 * so callers show no ratio and say why. Needs >= 4 distinct non-zero group values (zeros and tiny counts match any mean by chance) and
 * agrees within the rounding of the stored values.
 */
/** Source families whose published 'all' row is a real total (a separate table or an exact count): the plain-mean test never applies to them, so a chance match cannot hide a valid ratio. */
export const TRUSTED_TOTAL_FAMILIES = new Set(['acs', 'decennial', 'pep', 'lodes']);

export function referenceIsPlainGroupMean(groupValues: Record<string, number | null | undefined>, refKey = 'all', sourceFamily?: string | null): boolean {
  if (sourceFamily && TRUSTED_TOTAL_FAMILIES.has(sourceFamily)) return false;
  const ref = groupValues[refKey];
  if (ref == null || !Number.isFinite(ref) || ref === 0) return false;
  const vals = Object.entries(groupValues).filter(([k, v]) => !TOTAL_KEYS.has(k) && k !== refKey && v != null && Number.isFinite(v)).map(([, v]) => v as number);
  const distinct = new Set(vals.filter(v => v !== 0).map(v => Math.round(v * 1e6) / 1e6));
  if (distinct.size < 4) return false;
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const tol = 5e-4 * Math.abs(mean) + (Math.abs(mean) >= 1 ? 0.0051 : 0.000051);
  return Math.abs(ref - mean) <= tol;
}
