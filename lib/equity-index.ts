import type { IndicatorRow } from './types';

export interface EquityIndexResult {
  /** Composite score 0–100 (100 = perfect parity, 0 = maximum disparity) */
  compositeScore: number;
  /** Per-domain average equity scores, sorted worst-first */
  domainScores: DomainScore[];
  /** All indicators ranked worst disparity first */
  rankedIndicators: RankedIndicator[];
}

export interface DomainScore {
  domain: string;
  avgRateRatio: number;
  /** 0–100 parity score for this domain */
  parityScore: number;
  indicatorCount: number;
}

export interface RankedIndicator {
  indicator_id: string;
  label: string;
  domain: string;
  black_value: number;
  white_value: number;
  rate_ratio: number;
  /** 0–100 parity score for this indicator */
  parityScore: number;
  year?: number;
}

function parityScore(rateRatio: number): number {
  // rr=1 → score=100 (parity); rr=2 → score=50; rr=0 → score=0
  // We use min/max clamp and handle both above-1 and below-1 disparities
  if (rateRatio <= 0) return 0;
  if (rateRatio >= 1) return Math.max(0, Math.min(100, 100 / rateRatio));
  // rr < 1 means black < white — disparity still present
  return Math.max(0, Math.min(100, rateRatio * 100));
}

export function computeEquityIndex(rows: IndicatorRow[]): EquityIndexResult {
  // Build black/white value pairs per indicator
  const indicatorMap = new Map<
    string,
    { domain: string; label: string; black?: number; white?: number; year?: number }
  >();

  for (const row of rows) {
    if (row.value == null || row.suppressed) continue;

    const raceCode = (row as unknown as { race_code?: string }).race_code ?? row.race_group ?? '';
    const isBlack = raceCode === 'B' || raceCode === 'BLA' || raceCode === 'black' ||
      raceCode === 'Black or African American';
    const isWhite = raceCode === 'W' || raceCode === 'WNH' || raceCode === 'WHI' ||
      raceCode === 'white' || (raceCode.startsWith('White') && !raceCode.includes('Not'));

    if (!isBlack && !isWhite) continue;

    if (!indicatorMap.has(row.indicator_id)) {
      indicatorMap.set(row.indicator_id, {
        domain: row.domain,
        label: row.label ?? row.indicator_id,
        year: row.vintage_year ?? undefined,
      });
    }

    const entry = indicatorMap.get(row.indicator_id)!;
    if (isBlack && entry.black == null) entry.black = row.value as number;
    if (isWhite && entry.white == null) entry.white = row.value as number;
  }

  // Build ranked indicators
  const ranked: RankedIndicator[] = [];

  for (const [id, entry] of indicatorMap) {
    if (entry.black == null || entry.white == null || entry.white === 0) continue;
    const rr = entry.black / entry.white;
    ranked.push({
      indicator_id: id,
      label: entry.label,
      domain: entry.domain,
      black_value: entry.black,
      white_value: entry.white,
      rate_ratio: rr,
      parityScore: parityScore(rr),
      year: entry.year,
    });
  }

  // Sort worst disparity first (furthest from rr=1)
  ranked.sort((a, b) => Math.abs(b.rate_ratio - 1) - Math.abs(a.rate_ratio - 1));

  // Compute domain averages
  const domainGroups = new Map<string, RankedIndicator[]>();
  for (const ind of ranked) {
    if (!domainGroups.has(ind.domain)) domainGroups.set(ind.domain, []);
    domainGroups.get(ind.domain)!.push(ind);
  }

  const domainScores: DomainScore[] = [];
  for (const [domain, indicators] of domainGroups) {
    const avgRR = indicators.reduce((s, i) => s + i.rate_ratio, 0) / indicators.length;
    domainScores.push({
      domain,
      avgRateRatio: avgRR,
      parityScore: parityScore(avgRR),
      indicatorCount: indicators.length,
    });
  }
  domainScores.sort((a, b) => a.parityScore - b.parityScore); // worst first

  // Composite: average of domain parity scores
  const compositeScore = domainScores.length
    ? domainScores.reduce((s, d) => s + d.parityScore, 0) / domainScores.length
    : 0;

  return { compositeScore, domainScores, rankedIndicators: ranked };
}
