/**
 * Grant builder ZIP gaps use lib/data-guards.ts semantics: a ratio is never built from a suppressed, unreliable (CV > 0.40)
 * or zero reference value, and never from mixed units.
 */
import { getZctaGaps, type AllRaceZctaRow } from '@/components/grant-builder-client';

const row = (race: string, value: number | null, extra: Partial<AllRaceZctaRow> = {}): AllRaceZctaRow => ({
  indicator_id: 'acs_poverty_rate', domain: 'economics', geography_id: '68104', geography_name: 'ZCTA5 68104',
  race_group: race, value, year: 2024, source: '/data/x.json', unit: 'percent', ...extra,
});
const gaps = (rows: AllRaceZctaRow[]) => getZctaGaps(rows, '68104', ['economics'], 'black', 'white');

describe('getZctaGaps uses the shared guards', () => {
  test('a published pair yields a rate ratio', () => {
    const g = gaps([row('black', 27.4, { moe: 2 }), row('white', 13.7, { moe: 1 })]);
    expect(g).toHaveLength(1);
    expect(g[0].rate_ratio).toBeCloseTo(2, 5);
  });
  test('an unreliable target (CV > 0.40) produces no ratio', () => {
    expect(gaps([row('black', 31.8, { moe: 22.6 }), row('white', 4.1, { moe: 0.5 })])).toHaveLength(0);
  });
  test('an unreliable reference (CV > 0.40) produces no ratio', () => {
    expect(gaps([row('black', 20, { moe: 1 }), row('white', 5, { moe: 4 })])).toHaveLength(0);
  });
  test('a zero reference never produces a ratio or Infinity', () => {
    expect(gaps([row('black', 12, { moe: 1 }), row('white', 0, { moe: 0.2 })])).toHaveLength(0);
  });
  test('a missing side produces no ratio', () => {
    expect(gaps([row('black', 12, { moe: 1 })])).toHaveLength(0);
  });
  test('rows without a margin of error still work (legacy rows)', () => {
    const g = gaps([row('black', 30), row('white', 10)]);
    expect(g).toHaveLength(1);
    expect(g[0].rate_ratio).toBeCloseTo(3, 5);
  });
});
