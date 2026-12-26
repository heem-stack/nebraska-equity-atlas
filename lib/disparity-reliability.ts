/**
 * disparity-reliability.ts -- the bridge between the disparity statistics and the reliability standard (stat-disparity, 2026-12-23).
 *
 * Contract (fix-reports/reliability-standard.md, request to stat-disparity): every ratio, difference, PAR and index input passes
 * usagePolicy(classifyReliability(cell)).derived; a ratio whose own CV fails is not ranked or starred; standard errors come from
 * classifyReliability(...).se; the Benjamini-Hochberg family contains only comparisons whose inputs are derived. A comparison that
 * fails any of this has NO number (never 0, never Infinity) and says NOT_ENOUGH_RELIABLE.
 * Thresholds live only in lib/reliability.ts; nothing here re-implements them.
 */
import { classifyRatio, classifyReliability, usagePolicy, type ReliabilityInput, type ReliabilityResult } from './reliability';

export const NOT_ENOUGH_RELIABLE = 'Not enough reliable data to compare';
/** model-based estimates (CDC PLACES, SAHIE/SAIPE, modeled mortality) are ranked only among modeled values, never mixed with observed ones */
export const MODELED_NOT_RANKED = 'Modeled estimate: not ranked together with observed values';

export interface PairReliability {
  /** both inputs may feed derived values and the ratio's own precision passes */
  ok: boolean;
  group: ReliabilityResult;
  ref: ReliabilityResult;
  /** standard errors in the unit of the values (null when the source publishes no precision) */
  seGroup: number | null;
  seRef: number | null;
  /** either value is a model-based estimate: usable for display and for derived values with a label, but not ranked with observed values */
  modeled: boolean;
  /** NOT_ENOUGH_RELIABLE when !ok */
  reason: string | null;
}

/**
 * Can this group value be compared with this reference value? `group` and `ref` carry value, moe/se, counts, unit, source_family,
 * geography_level, race and group_population as the standard defines. The reference race defaults to 'all'.
 */
export function pairReliability(group: ReliabilityInput, ref: ReliabilityInput): PairReliability {
  const rg = classifyReliability(group);
  const rr = classifyReliability(ref);
  const dg = usagePolicy(rg, { level: group.geography_level, unit: group.unit, race: group.race ?? null }).derived;
  const dr = usagePolicy(rr, { level: ref.geography_level, unit: ref.unit, race: ref.race ?? 'all' }).derived;
  let ok = dg && dr;
  if (ok) {
    const ratio = classifyRatio(group, ref);
    // a ratio whose own coefficient of variation fails (unreliable / suppressed) is neither ranked nor starred
    if (ratio.status === 'unreliable' || ratio.status === 'suppressed' || ratio.status === 'not_applicable') ok = false;
  }
  return { ok, group: rg, ref: rr, seGroup: rg.se, seRef: rr.se, modeled: rg.status === 'modeled' || rr.status === 'modeled', reason: ok ? null : NOT_ENOUGH_RELIABLE };
}
