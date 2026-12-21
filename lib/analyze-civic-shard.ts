import { decodeShard, shardUrl, type GeoShard } from '@/lib/geo-shard';
import { publishedValue, isSuppressedRow, type GuardRow } from '@/lib/data-guards';

// Statewide CPS Voting and Registration Supplement rows (Nebraska state shard), used by the /analyze civic tools instead of
// hand-typed percentages. Source file: geo_indicators_civic_cps_voting_2008_2024.json.
export const CPS_REGISTERED = 'nea_civ_cps_voter_registered_pct';
export const CPS_TURNOUT = 'nea_civ_cps_voter_turnout_pct';

export interface CpsRow { indicator_id: string; race_group: string; year: number; value: number | null; moe: number | null; suppressed: boolean }

export type CpsFigure =
  | { status: 'published'; value: number; moe: number | null }
  | { status: 'suppressed' | 'unreliable' | 'none'; value?: undefined; moe?: undefined };

let cpsPromise: Promise<CpsRow[]> | null = null;

export function loadCivicCpsRows(): Promise<CpsRow[]> {
  if (!cpsPromise) {
    cpsPromise = fetch(shardUrl('state', '31'))
      .then((r) => { if (!r.ok) throw new Error(`state shard: HTTP ${r.status}`); return r.json() as Promise<GeoShard>; })
      .then((shard) => {
        const out = new Map<string, CpsRow>();
        for (const r of decodeShard(shard)) {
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
  return { status: 'published', value: v, moe: r.moe };
}
