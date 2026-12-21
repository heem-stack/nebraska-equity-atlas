// Display rules for /budget that are easy to get wrong in the page itself: how a tiny ratio is printed,
// which group is "most underserved" in a domain whose spending is a burden, and when data is a placeholder.

/**
 * Domains where a HIGHER per-capita figure means MORE system contact or cost (not more benefit).
 * In these, the lowest-cost group is not "underserved".
 */
export const BURDEN_DOMAINS: ReadonlySet<string> = new Set(['criminal_justice']);

/**
 * A focal ÷ reference ratio for a table cell. A real ratio is never shown as "0.0×" because it was
 * rounded: a 0.4% share against an 81% share is 0.005, printed "<0.01×". "No data" is only for a ratio that
 * could not be computed (a missing or zero reference share), and an exact 0 means no dollars at all.
 */
export function formatDisparity(r: number | null | undefined): string {
  if (r == null || !Number.isFinite(r)) return 'No data';
  if (r === 0) return '0×';
  // Real ratios this small are not noise: a 0.37% share against a 90% share is 0.0041. Two significant digits keep
  // the rows of a table distinguishable (0.0041, 0.0058, ...). "<0.01" printed the same value in every row, and a
  // leading "<" is fragile for text extractors, so a bound is spelled out and only used below 0.0001.
  if (r < 0.0001) return 'under 0.0001×';
  if (r < 0.1) return `${Number(r.toPrecision(2))}×`;
  if (r < 1) return `${r.toFixed(2)}×`;
  return `${r.toFixed(1)}×`;
}

/** A share (0-1) as a percent. Under 1% it keeps a second decimal so 0.37% and 0.51% do not read "0.4%" and "0.5%". */
export function formatShare(share: number): string {
  const pct = share * 100;
  return pct < 1 ? `${pct.toFixed(2)}%` : `${pct.toFixed(1)}%`;
}

/** Dollars with thousands separators ($2,191), never $2191. `digits` is the number of decimals. */
export function formatUsd(n: number, digits = 0): string {
  const abs = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${n < 0 ? '-' : ''}$${abs}`;
}

export interface GroupEstimate {
  label: string;
  perCapita: number;
}

export interface GroupHighlight extends GroupEstimate {
  /** 'underserved' = lowest per-capita investment; 'highest-burden' = highest per-capita system cost */
  kind: 'underserved' | 'highest-burden';
}

/** The group to call out for a domain, respecting the direction of the domain. null when there are no estimates. */
export function groupToHighlight(domain: string, estimates: GroupEstimate[]): GroupHighlight | null {
  if (estimates.length === 0) return null;
  if (BURDEN_DOMAINS.has(domain)) {
    const top = estimates.reduce((a, b) => (b.perCapita > a.perCapita ? b : a));
    return { kind: 'highest-burden', label: top.label, perCapita: top.perCapita };
  }
  const low = estimates.reduce((a, b) => (b.perCapita < a.perCapita ? b : a));
  return { kind: 'underserved', label: low.label, perCapita: low.perCapita };
}

/** True when a data file's own metadata says it is synthetic / illustrative / a placeholder, not real records. */
export function isPlaceholderData(meta: { is_synthetic?: boolean; source?: string } | null | undefined): boolean {
  if (!meta) return false;
  if (meta.is_synthetic === true) return true;
  return typeof meta.source === 'string' && /illustrative|placeholder|synthetic/i.test(meta.source);
}
