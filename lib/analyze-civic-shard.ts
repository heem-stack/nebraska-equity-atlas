import { loadStateRowsDetailed } from '@/lib/geo-shard';
import { fetchData } from '@/lib/fetch-data';
import { publishedValue, isSuppressedRow, type GuardRow } from '@/lib/data-guards';

// Statewide CPS Voting and Registration Supplement rows (Nebraska state shard), used by the /analyze civic tools instead of
// hand-typed percentages. Source file: geo_indicators_civic_cps_voting_2008_2024.json.
export const CPS_REGISTERED = 'nea_civ_cps_voter_registered_pct';
export const CPS_TURNOUT = 'nea_civ_cps_voter_turnout_pct';

export interface CpsRow { indicator_id: string; race_group: string; year: number; value: number | null; moe: number | null; suppressed: boolean }

/**
 * One reliability rule for every published CPS estimate: a 90% margin of error wider than this many percentage points is shown
 * with a "low reliability" flag (live re-test B-10: Black 2020 registration, +/-22.7 pts, was published as plain fact while the
 * 2022 and 2024 estimates were withheld). Estimates the source suppresses, or whose coefficient of variation exceeds 0.40,
 * are not shown at all.
 */
export const LOW_RELIABILITY_MOE_PTS = 10;

export type CpsFigure =
  | { status: 'published'; value: number; moe: number | null; lowReliability: boolean }
  | { status: 'suppressed' | 'unreliable' | 'none'; value?: undefined; moe?: undefined; lowReliability?: undefined };

let cpsPromise: Promise<CpsRow[]> | null = null;

export function loadCivicCpsRows(): Promise<CpsRow[]> {
  if (!cpsPromise) {
    // the civic domain is the one these rows belong to: core plus only that overflow part; an unavailable part rejects (a failed load is retried, never cached as empty)
    cpsPromise = loadStateRowsDetailed(fetchData as unknown as Parameters<typeof loadStateRowsDetailed>[0], { domains: ['civic'] })
      .then((res) => { if (res.unavailable.length) throw new Error(`state shard part(s) unavailable: ${res.unavailable.join(', ')}`); return res.rows; })
      .then((rows) => {
        const out = new Map<string, CpsRow>();
        for (const r of rows) {
          if (r.indicator_id !== CPS_REGISTERED && r.indicator_id !== CPS_TURNOUT) continue;
          const year = Number(r.year);
          if (!Number.isFinite(year)) continue;
          out.set(`${r.indicator_id}|${r.race_group}|${year}`, {
            indicator_id: r.indicator_id, race_group: r.race_group, year,
            value: typeof r.value === 'number' ? r.value : null,
            moe: typeof r.moe === 'number' ? r.moe : null,
            suppressed: isSuppressedRow(r as unknown as GuardRow),
          });
        }
        return Array.from(out.values());
      });
    cpsPromise.catch(() => { cpsPromise = null; });
  }
  return cpsPromise;
}

/** UI race key -> shard race group; null when the survey does not publish that group. */
export function cpsRaceKey(uiKey: string): string | null {
  switch (uiKey) {
    case 'ne_state_avg': return 'all';
    case 'black': case 'white': case 'hispanic': case 'asian': case 'aian': case 'nhpi': case 'multiracial': return uiKey;
    default: return null;
  }
}

/** One figure for (indicator, group, year); suppressed / too-imprecise estimates never return a number. */
export function cpsFigure(rows: CpsRow[], indicatorId: string, raceKey: string | null, year: number): CpsFigure {
  if (raceKey == null) return { status: 'none' };
  const r = rows.find((x) => x.indicator_id === indicatorId && x.race_group === raceKey && x.year === year);
  if (!r) return { status: 'none' };
  if (r.suppressed || r.value == null) return { status: 'suppressed' };
  const v = publishedValue({ value: r.value, moe: r.moe, suppressed: false, unit: 'percent_0_100' });
  if (v == null) return { status: 'unreliable' };
  return { status: 'published', value: v, moe: r.moe, lowReliability: r.moe != null && r.moe > LOW_RELIABILITY_MOE_PTS };
}

type PublishedFigure = Extract<CpsFigure, { status: 'published' }>;

/**
 * Is the difference between two published estimates larger than its margin of error? The 90% margin of error of a difference of
 * two independent estimates is sqrt(moe1^2 + moe2^2). null when either margin of error is unknown.
 */
export function differenceWithinMargin(a: PublishedFigure, b: PublishedFigure): { diff: number; moe: number; within: boolean } | null {
  if (a.moe == null || b.moe == null) return null;
  const diff = a.value - b.value;
  const moe = Math.sqrt(a.moe * a.moe + b.moe * b.moe);
  return { diff, moe, within: Math.abs(diff) <= moe };
}
