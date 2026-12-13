import type { IndicatorRow } from './types';

export type NonRefRace = 'white' | 'black' | 'hispanic' | 'asian' | 'aian' | 'nhpi' | 'multiracial';

export const NON_REF_RACES: NonRefRace[] = [
  'black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial',
];

export const RACE_DISPLAY_NAMES: Record<NonRefRace, string> = {
  black: 'Black', white: 'White', hispanic: 'Hispanic',
  asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: 'Multiracial',
};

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
  /** Per-race average parity scores for this domain */
  raceParityScores: Partial<Record<NonRefRace, number>>;
  /** Per-race average rate ratios for this domain */
  raceAvgRatios: Partial<Record<NonRefRace, number>>;
  avgRateRatio: number;
  /** 0–100 parity score for this domain (average across all non-ref races) */
  parityScore: number;
  indicatorCount: number;
}

export interface RankedIndicator {
  indicator_id: string;
  label: string;
  domain: string;
  /** NE State Average value (reference) */
  refValue: number;
  /** Value per non-reference race */
  raceValues: Partial<Record<NonRefRace, number>>;
  /** Rate ratio = race_value / refValue for each race */
  raceRatios: Partial<Record<NonRefRace, number>>;
  /** 0–100 parity score per race */
  raceParityScores: Partial<Record<NonRefRace, number>>;
  /** Race with the worst (lowest) parity score */
  worstRace: NonRefRace;
  /** Rate ratio of the worst race */
  rate_ratio: number;
  /** 0–100 parity score of the worst race */
  parityScore: number;
  /** Convenience: Black value (may be undefined) */
  black_value?: number;
  year?: number;
}

function parityScore(rateRatio: number): number {
  if (rateRatio <= 0) return 0;
  if (rateRatio >= 1) return Math.max(0, Math.min(100, 100 / rateRatio));
  return Math.max(0, Math.min(100, rateRatio * 100));
}

function classifyRace(raceCode: string): NonRefRace | 'ref' | null {
  const c = raceCode.toLowerCase().trim();
  if (c === 'tot' || c === 'total' || c === 'ne_state_avg' || c === '' ||
      c === 'all' || c === 'all races') return 'ref';
  if (c === 'b' || c === 'bla' || c === 'black' || c === 'black alone' ||
      c === 'black or african american' || c === 'black or african american alone' ||
      c === 'black alone, not hispanic') return 'black';
  if (c === 'w' || c === 'wnh' || c === 'whi' || c === 'w_nh' || c === 'white' ||
      c === 'white alone' || c === 'white, non-hispanic' ||
      (c.startsWith('white') && !c.includes('not'))) return 'white';
  if (c === 'h' || c === 'his' || c === 'hispanic' || c === 'hispanic or latino' ||
      c === 'hispanic (any race)' || c === 'hispanic or latino (any race)') return 'hispanic';
  if (c === 'a' || c === 'asi' || c === 'asian' || c === 'asian alone') return 'asian';
  if (c === 'aia' || c === 'aian' || c === 'american indian' || c === 'native american' ||
      c === 'american indian or alaska native' || c === 'american indian / alaska native' ||
      c === 'american indian/alaska native alone' || c === 'american indian or alaska native alone' ||
      c === 'aian alone, not hispanic' || c === 'american indian / alaska native alone') return 'aian';
  if (c === 'nhp' || c === 'nhpi' || c === 'nhp_pi' ||
      c === 'native hawaiian or pacific islander' ||
      c === 'native hawaiian / pacific islander' ||
      c === 'native hawaiian / pacific islander alone' || c === 'nhpi alone, not hispanic') return 'nhpi';
  if (c === 'mul' || c === 'tom' || c === 'multiracial' || c === 'multiple races' ||
      c === 'two or more races' || c === 'two or more races, not hispanic' || c === 'multi') return 'multiracial';
  return null;
}

export function computeEquityIndex(rows: IndicatorRow[]): EquityIndexResult {
  const indicatorData = new Map<
    string,
    { domain: string; label: string; year?: number; refValue?: number; raceValues: Partial<Record<NonRefRace, number>> }
  >();

  for (const row of rows) {
    if (row.value == null || row.suppressed) continue;
    const raceCode = (row as unknown as { race_code?: string }).race_code ?? row.race_group ?? '';
    const raceKey = classifyRace(raceCode);
    if (!raceKey) continue;

    if (!indicatorData.has(row.indicator_id)) {
      indicatorData.set(row.indicator_id, {
        domain: row.domain,
        label: row.label ?? row.indicator_id,
        year: row.vintage_year ?? undefined,
        raceValues: {},
      });
    }
    const entry = indicatorData.get(row.indicator_id)!;
    if (raceKey === 'ref') {
      if (entry.refValue == null) entry.refValue = row.value as number;
    } else {
      if (entry.raceValues[raceKey] == null) entry.raceValues[raceKey] = row.value as number;
    }
  }

  const ranked: RankedIndicator[] = [];

  for (const [id, entry] of indicatorData) {
    if (entry.refValue == null || entry.refValue === 0) continue;

    const raceRatios: Partial<Record<NonRefRace, number>> = {};
    const raceParity: Partial<Record<NonRefRace, number>> = {};

    for (const race of NON_REF_RACES) {
      const val = entry.raceValues[race];
      if (val != null) {
        const rr = val / entry.refValue;
        raceRatios[race] = rr;
        raceParity[race] = parityScore(rr);
      }
    }

    let worstRace: NonRefRace | null = null;
    let worstPS = Infinity;
    for (const race of NON_REF_RACES) {
      const ps = raceParity[race];
      if (ps != null && ps < worstPS) { worstPS = ps; worstRace = race; }
    }
    if (!worstRace || worstPS === Infinity) continue;

    ranked.push({
      indicator_id: id,
      label: entry.label,
      domain: entry.domain,
      refValue: entry.refValue,
      raceValues: entry.raceValues,
      raceRatios,
      raceParityScores: raceParity,
      worstRace,
      rate_ratio: raceRatios[worstRace]!,
      parityScore: worstPS,
      black_value: entry.raceValues.black,
      year: entry.year,
    });
  }

  ranked.sort((a, b) => a.parityScore - b.parityScore);

  const domainGroups = new Map<string, RankedIndicator[]>();
  for (const ind of ranked) {
    if (!domainGroups.has(ind.domain)) domainGroups.set(ind.domain, []);
    domainGroups.get(ind.domain)!.push(ind);
  }

  const domainScores: DomainScore[] = [];
  for (const [domain, indicators] of domainGroups) {
    const racePS: Partial<Record<NonRefRace, number>> = {};
    const raceRR: Partial<Record<NonRefRace, number>> = {};
    for (const race of NON_REF_RACES) {
      const scores = indicators.map(i => i.raceParityScores[race]).filter((s): s is number => s != null);
      if (scores.length) {
        racePS[race] = scores.reduce((a, b) => a + b, 0) / scores.length;
        const ratios = indicators.map(i => i.raceRatios[race]).filter((r): r is number => r != null);
        raceRR[race] = ratios.reduce((a, b) => a + b, 0) / ratios.length;
      }
    }
    const allScores = NON_REF_RACES.flatMap(r => { const s = racePS[r]; return s != null ? [s] : []; });
    const avgPS = allScores.length ? allScores.reduce((a, b) => a + b, 0) / allScores.length : 0;
    const avgRR = indicators.reduce((s, i) => s + i.rate_ratio, 0) / indicators.length;
    domainScores.push({
      domain,
      raceParityScores: racePS,
      raceAvgRatios: raceRR,
      avgRateRatio: avgRR,
      parityScore: avgPS,
      indicatorCount: indicators.length,
    });
  }
  domainScores.sort((a, b) => a.parityScore - b.parityScore);

  const compositeScore = domainScores.length
    ? domainScores.reduce((s, d) => s + d.parityScore, 0) / domainScores.length
    : 0;

  return { compositeScore, domainScores, rankedIndicators: ranked };
}
