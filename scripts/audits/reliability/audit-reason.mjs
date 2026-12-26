/**
 * The reason code the audit ledgers record for a classified value (topic-reliability).
 * lib/reliability.ts answers 'declared_precision_missing' for a rate or share whose series is registered exact_count but whose numerator and denominator
 * are not carried. For exact_count that is not a dropped margin (decision of main, 2026-12-25): the value is itself a count taken from a complete census
 * (the CRDC exposure percentages), so the cell stays unknown on the site but is NOT counted as a data fault. The ledgers record it under
 * 'exact_count_counts_not_carried'; every other series declared moe / se / counts keeps 'declared_precision_missing'.
 */
export const EXACT_COUNT_NOT_CARRIED = 'exact_count_counts_not_carried';
export function auditReasonCode(res, basis) {
  if (res && res.reason_code === 'declared_precision_missing' && basis === 'exact_count') return EXACT_COUNT_NOT_CARRIED;
  return res ? res.reason_code : undefined;
}
