/**
 * disparity-rank.ts -- ONE ranking of group gaps, for every page that lists "biggest gaps" (session stat-disparity, 2026-12-23).
 *
 * Why it exists: components/results-client.tsx ranked candidates by |ln(raw RR)| (a group twice as well off outranked one 1.9x worse
 * off, and a higher_better indicator was ranked on the un-inverted ratio) and marked them "significant" from an ASSUMED standard
 * error of 0.30, so significance was only a function of the ratio. This module ranks by the direction-aware ratio and tests only
 * where a real standard error exists; everything else is "not tested" (null), never a made-up significance.
 *
 *   order     disadvantaged groups first (rr > 1), by rr descending (Infinity first); then everyone else (rr <= 1) by rr
 *             descending; groups with no ratio last. Ties keep a deterministic order: |rate difference| descending, then key, race.
 *   rank      competition ranking (1, 2, 2, 4): equal ratios share a rank; null for groups with no ratio.
 *   test      two-sided z test of ln(RR) with SE from the published margins of error (lnRRStats), Benjamini-Hochberg across the
 *             tested candidates of THIS list only (that family is the list the reader sees).
 */
import { directionalRatio, lnRRStats, rateDifference, benjaminiHochbergFull, type Direction } from './disparity-stats';
import { pairReliability, NOT_ENOUGH_RELIABLE, MODELED_NOT_RANKED } from './disparity-reliability';
import type { ReliabilityInput } from './reliability';

export interface GapCandidate {
  key: string;
  race: string;
  rate: number | null;
  refRate: number | null;
  direction: Direction;
  /** standard errors of the two rates (MOE / 1.645); omit when no margin of error is published */
  seRate?: number | null;
  seRef?: number | null;
  /**
   * Reliability inputs of the two values (lib/reliability.ts). When BOTH are given the standard applies: a comparison whose inputs are not
   * 'derived' (unreliable, suppressed, no residents, unknown below county-all) or whose own ratio CV fails has no ratio, no rank, no star and is
   * left out of the Benjamini-Hochberg family; the standard errors come from the classifier instead of seRate/seRef.
   */
  groupInput?: ReliabilityInput;
  refInput?: ReliabilityInput;
}
export interface RankedGap extends GapCandidate {
  rr: number | null;
  rd: number | null;
  p: number | null;
  adjustedP: number | null;
  /** true / false after BH-FDR; null = not tested (no standard error) */
  significant: boolean | null;
  rank: number | null;
  /** NOT_ENOUGH_RELIABLE when the reliability standard withheld this comparison */
  withheld?: string;
}

export function rankGaps(candidates: ReadonlyArray<GapCandidate>, q = 0.05): RankedGap[] {
  const rows: RankedGap[] = candidates.map((c) => {
    let seRate = c.seRate; let seRef = c.seRef;
    if (c.groupInput && c.refInput) {
      const pr = pairReliability(c.groupInput, c.refInput);
      if (!pr.ok) return { ...c, rr: null, rd: null, p: null, adjustedP: null, significant: null, rank: null, withheld: NOT_ENOUGH_RELIABLE };
      if (pr.modeled) return { ...c, rr: null, rd: null, p: null, adjustedP: null, significant: null, rank: null, withheld: MODELED_NOT_RANKED };
      seRate = pr.seGroup; seRef = pr.seRef;
    }
    const rr = directionalRatio(c.rate, c.refRate, c.direction);
    const stats = c.rate != null && c.refRate != null
      ? lnRRStats({ rate: c.rate, refRate: c.refRate, direction: c.direction, seRate, seRef })
      : null;
    return { ...c, rr, rd: rateDifference(c.rate, c.refRate), p: stats ? stats.p : null, adjustedP: null, significant: null, rank: null };
  });
  const bh = benjaminiHochbergFull(rows.map((r) => r.p), q);
  rows.forEach((r, i) => { r.significant = bh.reject[i]; r.adjustedP = bh.adjusted[i]; });
  const tier = (r: RankedGap) => (r.rr == null ? 2 : r.rr > 1 ? 0 : 1);
  rows.sort((a, b) => {
    const t = tier(a) - tier(b);
    if (t) return t;
    if (a.rr != null && b.rr != null && a.rr !== b.rr) return a.rr > b.rr ? -1 : 1;
    const d = Math.abs(b.rd ?? 0) - Math.abs(a.rd ?? 0);
    if (d) return d;
    return a.key.localeCompare(b.key) || a.race.localeCompare(b.race);
  });
  let lastRr: number | null = null; let lastRank = 0;
  rows.forEach((r, i) => {
    if (r.rr == null) return;
    if (r.rr !== lastRr) { lastRank = i + 1; lastRr = r.rr; }
    r.rank = lastRank;
  });
  return rows;
}

// ─── ranking of groups by estimate, honest about margins of error ────────────────────────────────────────────────

export interface MarginItem { key: string; value: number; moe?: number | null }
export interface MarginRank {
  key: string;
  /** best and worst rank this item could hold: the number of groups CLEARLY ahead of it + 1, and n minus the number clearly behind it */
  rankBest: number;
  rankWorst: number;
  /** rankBest === rankWorst: the position is certain at 90% confidence; otherwise it is statistically tied with its neighbours */
  certain: boolean;
  /** "2" or "2-4" */
  label: string;
  /** true when some comparison could not be tested because a margin of error is missing (those are decided by the estimate alone) */
  untested: boolean;
}

/**
 * Rank groups by their estimates without pretending that statistically indistinguishable groups have different ranks.
 * Group j is CLEARLY ahead of group i when it is ahead by more than sqrt(MOE_i^2 + MOE_j^2) (the Census 90% rule for comparing two
 * published estimates). Items with a missing margin of error are decided by the estimate alone and flagged `untested`.
 * `order` 'desc' ranks the highest value first (rank 1 = highest), 'asc' the lowest first.
 */
export function rankWithMargins(items: ReadonlyArray<MarginItem>, order: 'desc' | 'asc' = 'desc'): MarginRank[] {
  const n = items.length;
  const sign = order === 'desc' ? 1 : -1;
  const out = items.map((a): MarginRank => {
    let ahead = 0; let behind = 0; let untested = false;
    for (const b of items) {
      if (b === a) continue;
      const diff = sign * (b.value - a.value); // > 0: b is ahead of a
      const haveMoe = typeof a.moe === 'number' && typeof b.moe === 'number' && a.moe > 0 && b.moe > 0;
      if (!haveMoe) untested = true;
      const threshold = haveMoe ? Math.sqrt((a.moe as number) ** 2 + (b.moe as number) ** 2) : 0;
      if (diff > threshold) ahead++; else if (-diff > threshold) behind++;
    }
    const rankBest = 1 + ahead; const rankWorst = n - behind;
    return { key: a.key, rankBest, rankWorst, certain: rankBest === rankWorst, label: rankBest === rankWorst ? String(rankBest) : `${rankBest}-${rankWorst}`, untested };
  });
  return out.sort((x, y) => x.rankBest - y.rankBest || x.rankWorst - y.rankWorst || x.key.localeCompare(y.key));
}
