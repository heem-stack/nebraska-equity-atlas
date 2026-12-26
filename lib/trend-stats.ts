/**
 * trend-stats.ts -- may two vintages of the same series be compared, and is the change real? (stat-disparity, 2026-12-24)
 *
 * Rules (ACS Handbook "Comparing ACS data over time"; project data standard):
 *   - ACS 5-year estimates of consecutive years share 4 of their 5 sample years, so they are NOT independent: the Census MOE test for a
 *     difference does not apply and a change between neighbouring vintages is never called significant. Only non-overlapping windows
 *     (end years at least `windowYears` apart: 2014 and 2019, 2019 and 2024) are tested.
 *   - 1-year and annual series have windowYears = 1: any two different years are independent.
 *   - A definition or boundary break between the two years (tract boundaries 2010 -> 2020, a question or category change, a model change)
 *     makes the pair not comparable at all, whatever the numbers.
 *   - The test is the Census rule |A - B| > sqrt(MOE_A^2 + MOE_B^2) at 90%; without both margins of error the change is reported untested.
 */

export type VintageStatus = 'tested' | 'untested' | 'overlapping_windows' | 'definition_break' | 'same_year' | 'missing';

export interface VintagePoint { year: number | null | undefined; value: number | null | undefined; moe?: number | null }
export interface VintageComparison {
  status: VintageStatus;
  /** later - earlier, in the unit of the value (null when not computable) */
  change: number | null;
  /** only for status 'tested' */
  significant: boolean | null;
  threshold: number | null;
  reason: string;
}

export function compareVintages(
  a: VintagePoint, b: VintagePoint,
  opts: { windowYears?: number; breakYears?: ReadonlyArray<number> } = {},
): VintageComparison {
  const none = (status: VintageStatus, reason: string): VintageComparison => ({ status, change: null, significant: null, threshold: null, reason });
  if (a.value == null || b.value == null || !Number.isFinite(a.value) || !Number.isFinite(b.value) || a.year == null || b.year == null) return none('missing', 'A value or its year is missing');
  if (a.year === b.year) return none('same_year', 'Both figures are from the same year');
  const [e, l] = a.year < b.year ? [a, b] : [b, a];
  const window = opts.windowYears ?? 1;
  const change = (l.value as number) - (e.value as number);
  const brk = (opts.breakYears ?? []).find((y) => y > (e.year as number) && y <= (l.year as number));
  if (brk != null) return { status: 'definition_break', change: null, significant: null, threshold: null, reason: `The definition or boundaries changed in ${brk}, so ${e.year} and ${l.year} are not comparable` };
  if ((l.year as number) - (e.year as number) < window) {
    return { status: 'overlapping_windows', change, significant: null, threshold: null, reason: `These ${window}-year estimates share data (${e.year} and ${l.year} overlap), so a change between them cannot be tested` };
  }
  const haveMoe = typeof e.moe === 'number' && typeof l.moe === 'number' && e.moe > 0 && l.moe > 0;
  if (!haveMoe) return { status: 'untested', change, significant: null, threshold: null, reason: 'No margin of error is published for one of the two figures' };
  const threshold = Math.sqrt((e.moe as number) ** 2 + (l.moe as number) ** 2);
  return { status: 'tested', change, significant: Math.abs(change) > threshold, threshold, reason: 'Census 90% rule: the change is larger than the combined margin of error' };
}
