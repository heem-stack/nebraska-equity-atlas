import { publishedValue, safeRateRatio, type GuardRow } from '@/lib/data-guards';

export interface BudgetEquityEstimate {
  per_capita_usd: number;
  /** shared suppression flags (lib/data-guards.ts): a flagged estimate keeps its raw value but is never shown or compared */
  suppressed?: boolean | number | string | null;
  suppression_reason?: string | null;
  moe?: number | null;
}

// Per-capita dollars of an equity estimate, or null when the estimate is flagged suppressed/unreliable.
export function publishedPerCapita(e: BudgetEquityEstimate | undefined): number | null {
  if (!e) return null;
  return publishedValue({ value: e.per_capita_usd, unit: 'usd', suppressed: e.suppressed, suppression_reason: e.suppression_reason, moe: e.moe } as GuardRow, 'usd');
}

// focal / reference ratio of two like-unit values; null for a missing, suppressed or zero reference (never Infinity/NaN),
// and for a zero focal value (no estimate), rounded like the figures it replaces.
export function guardedRatio(focal: number | null, reference: number | null, unit: string, digits: number): number | null {
  if (!focal) return null;
  const r = safeRateRatio({ value: focal, unit }, { value: reference, unit });
  return r == null ? null : +r.toFixed(digits);
}
