/**
 * grant-builder-reliability.ts -- the reliability rules of the Grant Builder and CNA gaps (stat-grant-cna, contract: fix-reports\reliability-standard.md,
 * implementation lib/reliability.ts). Pure helpers so buildShardGaps, the CNA coverage rows and the text builders apply ONE rule:
 *
 *  1. a gap enters the candidate list only when BOTH its target and its reference cell have usagePolicy(...).derived === true;
 *  2. the gap carries the WORST status of its two inputs (`reliability`); the strongest-gap picker ignores a gap whose status is not
 *     reliable or use_with_caution;
 *  3. text: reliable as before; use_with_caution adds "Estimate with a wide margin of error."; modeled says it is modeled; an unusable cell is
 *     never quoted, and the sentence is replaced by NO_RELIABLE_MESSAGE or thinDataSentence();
 *  4. the generated document footnote carries RELIABILITY_LEGEND.
 */
import {
  classifyReliability,
  inferSourceFamily,
  usagePolicy,
  worstStatus,
  NO_RELIABLE_MESSAGE,
  type ReliabilityResult,
  type ReliabilityStatus,
} from './reliability';
import { RELIABILITY_LEGEND, thinDataSentence } from './reliability-display';

export { RELIABILITY_LEGEND, NO_RELIABLE_MESSAGE, thinDataSentence };

export type GapScopeLike = 'tract' | 'zip' | 'city' | 'county' | 'statewide';

/** lib/reliability.ts geography level of a gap scope */
export function reliabilityLevel(scope: GapScopeLike | undefined): 'tract' | 'zcta' | 'place' | 'county' | 'state' {
  switch (scope) {
    case 'tract': return 'tract';
    case 'zip': return 'zcta';
    case 'city': return 'place';
    case 'county': return 'county';
    default: return 'state';
  }
}

export interface GapCellInput {
  value: number;
  moe?: number | null;
  /** registry unit of the value as stored in the shard ('percent_0_100', 'proportion', 'usd', 'rate_per_100k', ...) */
  unit: string;
  /** registry `source` text (used to infer the source family: ACS, CRDC, HMDA ...) */
  source?: string | null;
  scope: GapScopeLike | undefined;
  race: string;
  year?: number | string | null;
  suppressed?: boolean | null;
  suppression_reason?: string | null;
}

const FAMILY_CACHE = new Map<string, ReturnType<typeof inferSourceFamily>>();
function familyOf(source: string | null | undefined) {
  const key = source ?? '';
  let f = FAMILY_CACHE.get(key);
  if (f === undefined) { f = inferSourceFamily(source); FAMILY_CACHE.set(key, f); }
  return f;
}

/**
 * the reliability result of one cell of a gap (target or reference). The 95% interval is NOT computed unless `withCi` is true: gating thousands
 * of shard cells per geography with interval maths made buildShardGaps minutes slow, and the gate needs only the status.
 */
export function classifyGapCell(c: GapCellInput, withCi = false): ReliabilityResult {
  return classifyReliability({
    value: c.value,
    moe: c.moe ?? null,
    unit: c.unit,
    source_family: familyOf(c.source),
    geography_level: reliabilityLevel(c.scope),
    race: c.race,
    year: c.year ?? null,
    suppressed: c.suppressed ?? null,
    suppression_reason: c.suppression_reason ?? null,
    noCi: !withCi,
  });
}

/** true when the cell may enter a derived value (a gap): the standard's `derived` flag, with the geography and race context */
export function cellIsDerivable(result: Pick<ReliabilityResult, 'status'>, scope: GapScopeLike | undefined, race: string): boolean {
  return usagePolicy(result, { level: reliabilityLevel(scope), race: race === 'ne_state_avg' ? 'all' : race }).derived;
}

/** the status of a gap built from two cells: the worst of the two */
export function gapReliability(target: Pick<ReliabilityResult, 'status'>, reference: Pick<ReliabilityResult, 'status'>): ReliabilityStatus {
  return worstStatus([target.status, reference.status]);
}

/** the strongest-gap picker and any "key figure" may use only these gaps */
export function isGapRatioUsable(status: ReliabilityStatus | undefined): boolean {
  return status === undefined || status === 'reliable' || status === 'use_with_caution';
}

/** the clause appended to a figure line; '' for a reliable (or unclassified) gap */
export function reliabilityClause(status: ReliabilityStatus | undefined): string {
  switch (status) {
    case 'use_with_caution': return 'Estimate with a wide margin of error.';
    case 'modeled': return 'A modeled estimate, not a direct count.';
    case 'unknown': return 'The source does not report a margin of error for this value.';
    default: return '';
  }
}

/** "about 12.3% (95% interval 8.0 to 16.6)" for a use_with_caution value; the bare formatted value otherwise; null when it must not be quoted */
export function cautiousValueText(formatted: string, result: Pick<ReliabilityResult, 'status' | 'ci95'>, digits = 1, suffix = ''): string | null {
  switch (result.status) {
    case 'reliable': return formatted;
    case 'use_with_caution': {
      const ci = result.ci95;
      return ci ? `about ${formatted} (95% interval ${ci[0].toFixed(digits)}${suffix} to ${ci[1].toFixed(digits)}${suffix})` : `about ${formatted}`;
    }
    case 'modeled': return `a modeled estimate of ${formatted}`;
    default: return null;
  }
}

/**
 * Fast pre-check for bulk tables (the all-years race tables carry tens of thousands of cells; classifyReliability costs milliseconds each):
 * an estimate whose coefficient of variation (SE = MOE / 1.645, ACS 90% convention) is above 30% is unreliable under the standard (30-40%
 * unreliable, above 40% suppressed). It mirrors only the CV rule: the proportion-interval and event-count rules are applied by
 * classifyGapCell to the cells that enter a RANKED gap.
 */
export function cvIsUnreliable(value: number, moe: number | null | undefined): boolean {
  if (moe == null || !Number.isFinite(moe) || moe <= 0 || !Number.isFinite(value) || value === 0) return false;
  return moe / 1.645 / Math.abs(value) > 0.3;
}
