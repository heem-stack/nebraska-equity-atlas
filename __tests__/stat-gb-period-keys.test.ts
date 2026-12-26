/**
 * stat-gb-coverage D1 (root cause): lib/grant-builder-gaps.ts indexRows() keyed every cell by the END year of its period
 * (vintageYear), so a single-year row ("2016") and a range row ("2002-2016") of the same indicator and race fell on the same
 * key and the later row in file order silently overwrote the earlier one. The figure printed then depended on row order and
 * could pair a range value of one side with a single-year value of the other. Periods are now keyed by their own label;
 * two sides are paired on the identical period, and on the end year only when that is unambiguous on both sides.
 */
import { buildShardGaps, periodVintage, type ShardRowLike } from '../lib/grant-builder-gaps';
import type { IndicatorMeta, Registry } from '../lib/indicator-registry';

const META = {
  label: 'Search rate', unit: 'percent_0_100', kind: 'rate', direction: 'lower_better', comparableAcrossRaces: true,
  domain: 'economics', measureType: 'rate', source: 'Test source', decimals: 1, definition: '', reviewed: true,
} as unknown as IndicatorMeta;
const registry = { get: (id: string) => (id === 'x_rate' ? META : undefined) } as unknown as Pick<Registry, 'get'>;

const row = (race_group: string, year: number | string, value: number, extra: Partial<ShardRowLike> = {}): ShardRowLike =>
  ({ indicator_id: 'x_rate', race_group, year, value, moe: Math.max(Math.abs(value) * 0.02, 0.001), ...extra }); // tight margin of error: these tests are about period pairing, not reliability

const run = (local: ShardRowLike[], state: ShardRowLike[]) =>
  buildShardGaps({
    rows: local, referenceRows: state, domains: ['economics'], domainOf: (d) => d, primaryRaceKey: 'black',
    comparisonRaceKey: 'ne_state_avg', registry, scope: 'county',
  });

describe('period keys: a range and a single year of one indicator never overwrite each other', () => {
  const blackRange = row('black', '2002-2016', 10);
  const blackSingle = row('black', 2016, 30);
  const allRange = row('all', '2002-2016', 5);
  const allSingle = row('all', 2016, 6);

  test('the figure does not depend on row order', () => {
    const a = run([blackRange, blackSingle], [allRange, allSingle]);
    const b = run([blackSingle, blackRange], [allSingle, allRange]);
    const c = run([blackSingle, blackRange], [allRange, allSingle]);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(c).toHaveLength(1);
    // the single-year pair (30 vs 6) and the range pair (10 vs 5) are different measurements: the shorter period wins, deterministically
    for (const g of [a[0], b[0], c[0]]) {
      expect(g.black).toBe(30);
      expect(g.white).toBe(6);
      expect(g.rate_ratio).toBeCloseTo(5, 9);
    }
  });

  test('a range value of one side is never paired with the single-year value of the other when a same-period pair exists', () => {
    const g = run([blackRange, blackSingle], [allRange]);
    expect(g).toHaveLength(1);
    expect(g[0].black).toBe(10);
    expect(g[0].white).toBe(5);
  });

  test('end-year fallback still pairs "2023" with "2019-2023" when that is unambiguous (no regression of existing gaps)', () => {
    const g = run([row('black', '2019-2023', 12)], [row('all', 2023, 4)]);
    expect(g).toHaveLength(1);
    expect(g[0].rate_ratio).toBeCloseTo(3, 9);
  });

  test('a range period is labelled with its own years, not as a 5-year ACS window', () => {
    expect(periodVintage({ source: 'Test source' } as IndicatorMeta, '2002-2016')).toBe('Data years 2002–2016');
    expect(periodVintage({ source: 'Test source' } as IndicatorMeta, '2016')).toBe('Data year 2016');
    expect(periodVintage({ source: 'U.S. Census Bureau, American Community Survey 5-Year' } as IndicatorMeta, '2024')).toBe('ACS 2020–2024');
    expect(periodVintage({ source: 'U.S. Census Bureau, American Community Survey 5-Year' } as IndicatorMeta, '2019-2023')).toBe('ACS 2019–2023');
    expect(periodVintage({ source: 'American Community Survey 1-year' } as IndicatorMeta, '2024')).toBe('ACS 2024');
  });
});

describe('trend sentence never subtracts a pooled range from a single year', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { buildRaceYearMatrix } = require('../lib/grant-builder-race-year');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { trendSentence } = require('../lib/grant-builder-race-year-doc');
  test('periods of a different span than the newest are left out of the change', () => {
    const rows = [row('black', '2002-2016', 10), row('black', 2016, 30), row('black', 2020, 20), row('all', 2016, 6)];
    const m = buildRaceYearMatrix({ rows, referenceRows: [], domainOf: (d: string) => d, registry, scope: 'statewide' });
    const s = trendSentence(m[0], 'black') as string;
    expect(s).toMatch(/Data year 2016 to Data year 2020/);
    expect(s).not.toMatch(/2002/);
  });
});
