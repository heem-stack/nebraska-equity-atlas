/**
 * REI-NE tier labels, shared by the Results header badge and the REI score card so the two always
 * agree. REI is 100 minus the mean domain Index of Disparity, and a mean can hide one very bad domain
 * (Wahoo: REI 83 "Strong equity" while its Social Justice IoD is 61). A strong overall score is
 * therefore downgraded to "Mixed equity" whenever any domain's IoD exceeds MIXED_DOMAIN_IOD.
 */
export const MIXED_DOMAIN_IOD = 50;

export type DomainIod = Record<string, number> | undefined | null;

export function worstDomain(domainScores: DomainIod): { domain: string; iod: number; equity: number } | null {
  if (!domainScores) return null;
  let best: { domain: string; iod: number; equity: number } | null = null;
  for (const [domain, iod] of Object.entries(domainScores)) {
    if (typeof iod !== 'number' || Number.isNaN(iod)) continue;
    if (!best || iod > best.iod) best = { domain, iod, equity: Math.round(100 - iod) };
  }
  return best;
}

function isMixed(rei: number, domainScores: DomainIod): boolean {
  const worst = worstDomain(domainScores);
  return rei >= 70 && worst != null && worst.iod > MIXED_DOMAIN_IOD;
}

export function reiTier(rei: number, domainScores?: DomainIod): string {
  if (isMixed(rei, domainScores)) return 'Mixed equity';
  if (rei >= 70) return 'Strong equity';
  if (rei >= 50) return 'Moderate equity';
  if (rei >= 30) return 'Significant disparity';
  return 'Severe disparity';
}

export function reiColor(rei: number, domainScores?: DomainIod): string {
  if (isMixed(rei, domainScores)) return '#FDB81E';
  if (rei >= 70) return '#00A91C';
  if (rei >= 50) return '#FDB81E';
  if (rei >= 30) return '#C05600';
  return '#D54309';
}
