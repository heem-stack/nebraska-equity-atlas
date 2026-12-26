/**
 * REI-NE tier labels, shared by the Results header badge, the REI score card and the Analyze REI tool so they always agree.
 *
 * Scale (scripts/data-quality/rei-method.mjs is the source of truth; __tests__/rei-method.test.ts asserts these constants match it):
 * a score is a PARITY score, 0-100, higher = more equitable. 100 means every group is at parity with, or better than, White on every
 * indicator; 50 means the groups fare, on average, as badly as a directional rate ratio of 2.0 relative to White.
 *
 * Cut points are the site's own rate-ratio bands (Results page: 1.0-1.1 near parity, 1.1-1.5 moderate, above 1.5 large, above 2 severe),
 * converted with parity = 100 / RR: RR 1.1 -> 91, RR 1.5 -> 67, RR 2.0 -> 50. The tier is decided on the WHOLE-NUMBER score the reader
 * sees, so a displayed 91 is never labelled with the band below it.
 *
 * A mean can hide one very bad domain, so a strong overall score is downgraded to "Mixed equity" when any domain scores below
 * MIXED_DOMAIN_PARITY (the "large disparity" band).
 *
 * A geography with too little reliable race-by-race data is NOT RATED: it has no score and no tier (see isRated / notRatedReason).
 */
export const TIER_CUTS = { strong: 91, moderate: 67, significant: 50 } as const;
export const MIXED_DOMAIN_PARITY = 67;
export const NOT_RATED_LABEL = 'Not rated';

/** domain_scores of rei_scores.json: parity per domain (higher = more equitable) */
export type DomainParity = Record<string, number> | undefined | null;

/** The slice of a rei_scores.json row the display needs. */
export interface ReiRowLite {
  status?: 'rated' | 'not_rated';
  rei: number | null;
  reason?: string | null;
}

/** true only for a row that carries a real score. Rows from the pre-v2 file (no status) count as rated when rei is a number. */
export function isRated(row: ReiRowLite | null | undefined): row is ReiRowLite & { rei: number } {
  return !!row && row.status !== 'not_rated' && typeof row.rei === 'number' && Number.isFinite(row.rei);
}

/** the sentence that explains why a place has no composite score; `cause` comes from rei_scores.json (scripts/data-quality/build-rei-scores.mjs notRatedDetail) */
export function notRatedSentence(row: { cause?: string | null; gaps?: unknown[] } | null | undefined): string {
  const why =
    row?.cause === 'no_denominator' ? 'too few groups have published population counts of at least 100'
    : row?.cause === 'small_or_suppressed' ? 'too few groups are large enough to be reported without suppression'
    : 'too few groups have race-specific values reported for this place';
  return `A composite score is not shown because ${why}. ${row?.gaps && row.gaps.length ? 'The Black–White gaps listed are the ones that can be verified for this place.' : 'No individual Black–White gap can be verified for this place either.'}`;
}

export function notRatedReason(row: ReiRowLite | null | undefined): string {
  return row?.reason?.trim() || 'Too few race-specific values are reliable enough to score this place.';
}

export function worstDomain(domainScores: DomainParity): { domain: string; iod: number; equity: number } | null {
  if (!domainScores) return null;
  let best: { domain: string; parity: number } | null = null;
  for (const [domain, parity] of Object.entries(domainScores)) {
    if (typeof parity !== 'number' || Number.isNaN(parity)) continue;
    if (!best || parity < best.parity) best = { domain, parity };
  }
  return best ? { domain: best.domain, iod: Math.round(100 - best.parity), equity: Math.round(best.parity) } : null;
}

function isMixed(rei: number, domainScores: DomainParity): boolean {
  const worst = worstDomain(domainScores);
  return Math.round(rei) >= TIER_CUTS.strong && worst != null && worst.equity < MIXED_DOMAIN_PARITY;
}

export function reiTier(rei: number, domainScores?: DomainParity): string {
  const s = Math.round(rei);
  if (isMixed(rei, domainScores)) return 'Mixed equity';
  if (s >= TIER_CUTS.strong) return 'Strong equity';
  if (s >= TIER_CUTS.moderate) return 'Moderate equity';
  if (s >= TIER_CUTS.significant) return 'Significant disparity';
  return 'Severe disparity';
}

export function reiColor(rei: number, domainScores?: DomainParity): string {
  const s = Math.round(rei);
  if (isMixed(rei, domainScores)) return '#FDB81E';
  if (s >= TIER_CUTS.strong) return '#00A91C';
  if (s >= TIER_CUTS.moderate) return '#FDB81E';
  if (s >= TIER_CUTS.significant) return '#C05600';
  return '#D54309';
}

/** colour for a per-domain or per-group parity bar, on the same cut points */
export function parityColor(parity: number): string {
  const s = Math.round(parity);
  if (s >= TIER_CUTS.strong) return '#00A91C';
  if (s >= TIER_CUTS.moderate) return '#C05600';
  return '#D54309';
}

const slug = (s: string) => s.toLowerCase().replace(/^city[_:\s]+/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/**
 * Find the rei_scores.json row for a page's geography id. EXACT matches only:
 * state '31', county FIPS '31055' (also the last 5 digits of a long IPUMS-style code), or a city by name ('city_omaha', 'City:Omaha').
 * v1 also accepted any id that merely ENDED WITH the row id (geo.endsWith(e.geo_id)), so every ZIP ending in "31" (68131, 68031...)
 * showed the Nebraska statewide score as if it were the ZIP's.
 */
export function findReiRow<T extends { geo_id: string; geo_type?: string }>(rows: T[], geo: string | null | undefined): T | null {
  if (!geo) return null;
  const g = String(geo).trim();
  const direct = rows.find((r) => r.geo_id === g);
  if (direct) return direct;
  if (g.length > 10 && /\d{5}$/.test(g)) { const five = g.slice(-5); const m = rows.find((r) => r.geo_id === five); if (m) return m; }
  if (/^(city[_:]|City:)/i.test(g)) { const s = slug(g); const m = rows.find((r) => (r.geo_type === 'city' || r.geo_type === 'place') && slug(r.geo_id) === s); if (m) return m; }
  return null;
}
