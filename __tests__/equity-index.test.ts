/**
 * lib/equity-index.ts builds the /analyze/index model from rei_scores.json + rei_inputs.json and scores nothing itself.
 * v1 re-scored canonical rows with a third formula (reference "NE State Average", direction ignored, population counts and shares
 * treated as outcomes): 59.19 for Nebraska with "DEM002 white -5.59" first in the worst-disparity list.
 */
import fs from 'fs';
import path from 'path';
import { equityIndexFromRei, directionalRatio, NON_REF_RACES, type ReiScoreLite, type ReiInputsLite } from '@/lib/equity-index';

const DATA = path.join(__dirname, '..', 'public', 'data');
const readJson = <T,>(f: string): T => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));

const inputs: ReiInputsLite = {
  indicators: { inc: { label: 'Median household income', direction: 'higher_better', domain: 'economics' }, pov: { label: 'Poverty rate', direction: 'lower_better', domain: 'economics' }, alg: { label: 'Algebra', direction: 'higher_better', domain: 'education' }, cal: { label: 'Calculus', direction: 'higher_better', domain: 'education' } },
  geos: {
    '31001': { cells: {
      inc: { year: '2022', ref: { v: 100 }, groups: { black: { v: 50 }, hispanic: { v: 130 } } },
      pov: { year: '2022', ref: { v: 10 }, groups: { black: { v: 20 }, hispanic: { v: 10 } } },
      alg: { year: '2023-24', ref: { v: 10 }, groups: { black: { v: 9 }, hispanic: { v: 5 } } },
      cal: { year: '2023-24', ref: { v: 2 }, groups: { black: { v: 1 }, hispanic: { v: 2 } } },
    } },
  },
};
const score: ReiScoreLite = {
  geo_id: '31001', status: 'rated', rei: 77.5,
  domains: {
    economics: { parity: 75, indicators: [{ indicator_id: 'inc', parity: 75, race_parity: { black: 50, hispanic: 100 }, year: '2022' }, { indicator_id: 'pov', parity: 75, race_parity: { black: 50, hispanic: 100 }, year: '2022' }] },
    education: { parity: 80, indicators: [{ indicator_id: 'alg', parity: 70, race_parity: { black: 90, hispanic: 50 }, year: '2023-24' }, { indicator_id: 'cal', parity: 75, race_parity: { black: 50, hispanic: 100 }, year: '2023-24' }] },
  },
};

describe('equityIndexFromRei', () => {
  test('uses the score as given and orders domains and indicators worst first', () => {
    const r = equityIndexFromRei(score, inputs)!;
    expect(r.compositeScore).toBe(77.5);
    expect(r.domainScores.map((d) => d.domain)).toEqual(['economics', 'education']);
    expect(r.rankedIndicators.map((i) => [i.indicator_id, i.parityScore])).toEqual([['alg', 50], ['cal', 50], ['inc', 50], ['pov', 50]]);
  });
  test('rate ratios are directional against White (> 1 = worse), values and White reference come from the inputs', () => {
    const r = equityIndexFromRei(score, inputs)!;
    const inc = r.rankedIndicators.find((i) => i.indicator_id === 'inc')!;
    const pov = r.rankedIndicators.find((i) => i.indicator_id === 'pov')!;
    expect(inc.refValue).toBe(100);
    expect(inc.raceRatios).toEqual({ black: 2, hispanic: 100 / 130 }); // income: lower is worse -> White / group
    expect(pov.raceRatios).toEqual({ black: 2, hispanic: 1 }); // poverty: higher is worse -> group / White
    expect(inc.worstRace).toBe('black');
    expect(inc.rate_ratio).toBe(2);
  });
  test('domain race parity is the mean of the indicators the group was actually scored on; White is never a column', () => {
    const r = equityIndexFromRei(score, inputs)!;
    const edu = r.domainScores.find((d) => d.domain === 'education')!;
    expect(edu.raceParityScores).toEqual({ black: 70, hispanic: 75 });
    expect(NON_REF_RACES).not.toContain('white');
    expect(edu.indicatorCount).toBe(2);
  });
  test('a not-rated or missing geography produces no model (no number is invented)', () => {
    expect(equityIndexFromRei({ geo_id: '31009', status: 'not_rated', rei: null }, inputs)).toBeNull();
    expect(equityIndexFromRei(undefined, inputs)).toBeNull();
  });
  test('directionalRatio rejects unusable inputs', () => {
    expect([directionalRatio(0, 10, 'higher_better'), directionalRatio(5, 0, 'lower_better'), directionalRatio(-1, 5, 'lower_better')]).toEqual([null, null, null]);
  });
});

describe('the committed statewide model', () => {
  const scores = readJson<ReiScoreLite[]>('rei_scores.json');
  const real = readJson<ReiInputsLite>('rei_inputs.json');
  const model = equityIndexFromRei(scores.find((s) => s.geo_id === '31'), real)!;
  test('is the REI statewide row: same composite as rei_scores.json, no population-composition indicator, every bar has a label and a White reference', () => {
    expect(model.compositeScore).toBe(scores.find((s) => s.geo_id === '31')!.rei);
    expect(model.rankedIndicators.length).toBeGreaterThan(20);
    for (const i of model.rankedIndicators) {
      expect(i.label.length).toBeGreaterThan(3);
      expect(i.refValue).toBeGreaterThan(0);
      expect(i.parityScore).toBeGreaterThanOrEqual(0);
      expect(i.parityScore).toBeLessThanOrEqual(100);
      expect(i.indicator_id).not.toMatch(/^DEM\d|^acs5?_b01001|total_population|race_share|_population$/i);
    }
    const sorted = [...model.rankedIndicators].sort((a, b) => a.parityScore - b.parityScore);
    expect(model.rankedIndicators.map((i) => i.parityScore)).toEqual(sorted.map((i) => i.parityScore));
  });
});
