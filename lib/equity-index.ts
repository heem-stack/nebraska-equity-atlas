/**
 * Shapes for the /analyze/index page (composite parity score, domain table by race, worst-disparity bars).
 *
 * ONE definition of the index: this file does no scoring of its own. v1 re-scored the canonical statewide rows here with a third,
 * different formula (reference = "NE State Average", direction ignored, population counts and shares scored as if they were
 * outcomes: 59.19 for Nebraska, with "DEM002 white -5.59" at the top of the worst-disparity list). The numbers now come straight from
 * public/data/rei_scores.json (the score, per-domain parity, per-group parity) and public/data/rei_inputs.json (the group values),
 * both written by scripts/data-quality/build-rei-*.mjs (method: scripts/data-quality/rei-method.mjs):
 *   reference = White in the same place, direction applied, parity = 100 * min(1, performance relative to White).
 * So the statewide number on this page, the badge on Results and the Analyze REI card are always the same number.
 */

import { TWO_OR_MORE_RACES_LABEL } from './race-label-constants';

export type NonRefRace = 'black' | 'hispanic' | 'asian' | 'aian' | 'nhpi' | 'multiracial';

/** The comparison groups. White is the reference group and has no score of its own. */
export const NON_REF_RACES: NonRefRace[] = ['black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];

export const RACE_DISPLAY_NAMES: Record<NonRefRace | 'white', string> = {
  black: 'Black', white: 'White', hispanic: 'Hispanic',
  asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: TWO_OR_MORE_RACES_LABEL,
};

export interface EquityIndexResult {
  /** Racial Equity Index, 0-100 (100 = every group at or better than White on every indicator) */
  compositeScore: number;
  /** Per-domain parity, worst first */
  domainScores: DomainScore[];
  /** All scored indicators, worst group parity first */
  rankedIndicators: RankedIndicator[];
}

export interface DomainScore {
  domain: string;
  /** mean parity of each comparison group across this domain's indicators */
  raceParityScores: Partial<Record<NonRefRace, number>>;
  /** mean directional rate ratio of each comparison group (> 1 = worse off than White) */
  raceAvgRatios: Partial<Record<NonRefRace, number>>;
  /** mean over indicators of the worst group's directional rate ratio */
  avgRateRatio: number;
  /** 0-100 parity for the domain (mean of its indicators' parity) */
  parityScore: number;
  indicatorCount: number;
}

export interface RankedIndicator {
  indicator_id: string;
  label: string;
  domain: string;
  /** White value (the reference) */
  refValue: number;
  /** group values */
  raceValues: Partial<Record<NonRefRace, number>>;
  /** directional rate ratio per group: > 1 = the group is worse off than White (direction applied) */
  raceRatios: Partial<Record<NonRefRace, number>>;
  /** 0-100 parity per group */
  raceParityScores: Partial<Record<NonRefRace, number>>;
  /** group with the lowest parity */
  worstRace: NonRefRace;
  /** directional rate ratio of the worst group */
  rate_ratio: number;
  /** parity (0-100) of the worst group */
  parityScore: number;
  black_value?: number;
  year?: number | string;
}

/** The slice of rei_scores.json this module reads. */
export interface ReiScoreLite {
  geo_id: string;
  status?: 'rated' | 'not_rated';
  rei: number | null;
  domains?: Record<string, { parity?: number; indicators?: Array<{ indicator_id: string; year?: string; parity: number; race_parity: Record<string, number> }> }>;
}
/** The slice of rei_inputs.json this module reads. */
export interface ReiInputsLite {
  indicators: Record<string, { label: string; direction: 'higher_better' | 'lower_better'; domain: string }>;
  geos: Record<string, { cells: Record<string, { year: string; ref: { v: number | null }; groups: Record<string, { v: number | null }> }> }>;
}

/** directional rate ratio (> 1 = worse off than the reference); null when undefined or infinite. */
export function directionalRatio(value: number, ref: number, direction: 'higher_better' | 'lower_better'): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(ref) || ref <= 0 || value < 0) return null;
  const rr = direction === 'higher_better' ? (value === 0 ? Infinity : ref / value) : value / ref;
  return Number.isFinite(rr) ? rr : null;
}

const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;

/**
 * Build the page model from one RATED geography. Returns null when the geography is not rated (no score, no bars: never a made-up number).
 */
export function equityIndexFromRei(score: ReiScoreLite | undefined, inputs: ReiInputsLite): EquityIndexResult | null {
  if (!score || score.status === 'not_rated' || score.rei == null || !score.domains) return null;
  const cells = inputs.geos[score.geo_id]?.cells ?? {};
  const ranked: RankedIndicator[] = [];
  const domainScores: DomainScore[] = [];
  for (const [domain, d] of Object.entries(score.domains)) {
    const inds = d.indicators ?? [];
    const racePar: Record<string, number[]> = {};
    const raceRr: Record<string, number[]> = {};
    const worstRrs: number[] = [];
    for (const i of inds) {
      const meta = inputs.indicators[i.indicator_id];
      const cell = cells[i.indicator_id];
      if (!meta || !cell || cell.ref.v == null) continue;
      const refValue = cell.ref.v;
      const raceValues: Partial<Record<NonRefRace, number>> = {};
      const raceRatios: Partial<Record<NonRefRace, number>> = {};
      const raceParityScores: Partial<Record<NonRefRace, number>> = {};
      let worstRace: NonRefRace | null = null;
      for (const race of NON_REF_RACES) {
        const p = i.race_parity[race];
        if (p == null) continue; // a group that was not used for this indicator (suppressed, too small, missing)
        raceParityScores[race] = p;
        (racePar[race] ??= []).push(p);
        const v = cell.groups[race]?.v;
        if (v != null) {
          raceValues[race] = v;
          const rr = directionalRatio(v, refValue, meta.direction);
          if (rr != null) { raceRatios[race] = rr; (raceRr[race] ??= []).push(rr); }
        }
        if (worstRace == null || p < (raceParityScores[worstRace] as number)) worstRace = race;
      }
      if (!worstRace) continue;
      const worstRr = raceRatios[worstRace] ?? 1;
      worstRrs.push(worstRr);
      ranked.push({
        indicator_id: i.indicator_id, label: meta.label, domain, refValue, raceValues, raceRatios, raceParityScores,
        worstRace, rate_ratio: worstRr, parityScore: raceParityScores[worstRace] as number, black_value: raceValues.black, year: i.year ?? cell.year,
      });
    }
    domainScores.push({
      domain,
      raceParityScores: Object.fromEntries(Object.entries(racePar).map(([r, a]) => [r, mean(a)])) as Partial<Record<NonRefRace, number>>,
      raceAvgRatios: Object.fromEntries(Object.entries(raceRr).map(([r, a]) => [r, mean(a)])) as Partial<Record<NonRefRace, number>>,
      avgRateRatio: worstRrs.length ? mean(worstRrs) : 1,
      parityScore: d.parity ?? mean(inds.map((i) => i.parity)),
      indicatorCount: inds.length,
    });
  }
  ranked.sort((a, b) => a.parityScore - b.parityScore || a.indicator_id.localeCompare(b.indicator_id));
  domainScores.sort((a, b) => a.parityScore - b.parityScore || a.domain.localeCompare(b.domain));
  return { compositeScore: score.rei, domainScores, rankedIndicators: ranked };
}
