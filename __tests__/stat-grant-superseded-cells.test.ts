/**
 * Release gate B6 (2026-12-25): the Grant Builder and the CNA silently dropped 230 published values because the registry marks
 * acs5_c18120_employment_ratio_*_pct as superseded by wf_acs_employment_rate_*, and those replacements publish the all-races row only
 * while the superseded ids also publish every race group. A superseded series is now dropped only where its replacement carries EVERY
 * cell of it (lib/superseded-cells.ts); otherwise it stays under its own id.
 */
import { dropCoveredSuperseded, splitCoveredSuperseded } from '../lib/superseded-cells';
import { buildShardGaps, type ShardRowLike } from '../lib/grant-builder-gaps';
import { buildRaceYearMatrix } from '../lib/grant-builder-race-year';
import { buildCoverage, type CoverageRow } from '../lib/cna-coverage';
import type { IndicatorMeta, Registry } from '../lib/indicator-registry';

const OLD = 'acs5_test_employment_ratio_pct';
const KEEPER = 'wf_test_employment_rate';
const THIN_OLD = 'acs5_test_thin_old_pct';
const THIN_KEEPER = 'wf_test_thin_keeper';

const m = (over: Record<string, unknown>) => ({
  label: 'Employment rate', unit: 'percent_0_100', kind: 'share', direction: 'higher_better', comparableAcrossRaces: true,
  domain: 'economics', measureType: 'share', source: 'U.S. Census Bureau, American Community Survey', decimals: 1, definition: '', reviewed: true, ...over,
}) as unknown as IndicatorMeta;
const META: Record<string, IndicatorMeta> = {
  [OLD]: m({ supersededBy: KEEPER }),
  [KEEPER]: m({ comparableAcrossRaces: false }),
  [THIN_OLD]: m({ supersededBy: THIN_KEEPER }),
  [THIN_KEEPER]: m({ comparableAcrossRaces: true }),
};
const registry = { get: (id: string) => META[id], raceBasis: () => ({ code: 'unverified' }) } as unknown as Pick<Registry, 'get' | 'raceBasis'>;

const row = (indicator_id: string, race_group: string, value: number, year = 2023, extra: Record<string, unknown> = {}) =>
  ({ indicator_id, race_group, year, value, geography_id: '31', moe: Math.max(value * 0.02, 0.001), ...extra }) as ShardRowLike;
const RACES: [string, number][] = [['all', 60], ['white', 62], ['black', 51], ['hispanic', 58]];
const oldRows = RACES.map(([r, v]) => row(OLD, r, v));
const keeperAllOnly = [row(KEEPER, 'all', 60)];

describe('the helper: a superseded series is dropped only when the replacement carries every cell', () => {
  test('replacement publishes the all row only -> the whole superseded series (every race) stays', () => {
    const rows = [...oldRows, ...keeperAllOnly];
    const { kept, covered } = splitCoveredSuperseded(rows, registry);
    expect(covered).toEqual([]);
    expect(kept).toHaveLength(rows.length);
    expect(dropCoveredSuperseded(rows, registry)).toBe(rows);
  });

  test('replacement carries every cell -> the superseded series is dropped and reported with its replacement', () => {
    const rows = [...oldRows, ...RACES.map(([r, v]) => row(KEEPER, r, v))];
    const { kept, covered } = splitCoveredSuperseded(rows, registry);
    expect(covered).toEqual([{ id: OLD, measure: '', keeper: KEEPER, rows: RACES.length }]);
    expect(kept.every((r) => r.indicator_id === KEEPER)).toBe(true);
  });

  test('one uncovered cell (another year, race or measure) keeps the series; a suppressed replacement cell still covers', () => {
    const full = RACES.map(([r, v]) => row(KEEPER, r, v));
    expect(splitCoveredSuperseded([...oldRows, row(OLD, 'black', 50, 2022), ...full], registry).covered).toEqual([]);
    expect(splitCoveredSuperseded([...oldRows, row(OLD, 'asian', 40), ...full], registry).covered).toEqual([]);
    // a measure is its own series: the m2 series has no keeper twin and stays, the base series is covered
    const withM2 = splitCoveredSuperseded([...oldRows, row(OLD, 'black', 51, 2023, { measure: 'm2' }), ...full], registry);
    expect(withM2.covered.map((c) => `${c.id}|${c.measure}`)).toEqual([`${OLD}|`]);
    expect(withM2.kept.some((r) => r.indicator_id === OLD && r.measure === 'm2')).toBe(true);
    const suppressedKeeper = RACES.map(([r]) => row(KEEPER, r, 0, 2023, { value: null, suppressed: true }));
    expect(splitCoveredSuperseded([...oldRows, ...suppressedKeeper], registry).covered.map((c) => c.id)).toEqual([OLD]);
  });

  test('no registry, or nothing superseded -> the same array', () => {
    expect(dropCoveredSuperseded(oldRows, null)).toBe(oldRows);
    expect(dropCoveredSuperseded([row(KEEPER, 'all', 60)], registry)).toHaveLength(1);
  });
});

describe('Grant Builder and CNA keep the race values of a series its replacement does not fully carry', () => {
  const rows = [...oldRows, ...keeperAllOnly];

  test('Grant Builder race-year matrix carries every race of the superseded id (plus the replacement as values only)', () => {
    const matrix = buildRaceYearMatrix({ rows, referenceRows: rows, domains: ['economics'], domainOf: (d) => d, registry, scope: 'statewide' });
    const old = matrix.find((i) => i.indicator_id === OLD);
    expect(old).toBeDefined();
    expect(old!.races.map((r) => r.race).sort()).toEqual(['all', 'black', 'hispanic', 'white']);
    const black = old!.races.find((r) => r.race === 'black')!;
    expect(black.cells.find((c) => c.period.includes('2023'))?.value).toBeCloseTo(51);
    expect(matrix.find((i) => i.indicator_id === KEEPER)).toBeDefined();
  });

  test('Grant Builder gaps: Black vs the State Average is computed from the superseded id', () => {
    const gaps = buildShardGaps({ rows, referenceRows: rows, domains: ['economics'], domainOf: (d) => d, primaryRaceKey: 'black', comparisonRaceKey: 'ne_state_avg', registry, scope: 'statewide' });
    const g = gaps.find((x) => x.indicator_id === OLD);
    expect(g).toBeDefined();
  });

  test('CNA coverage offers the superseded id with every race cell and does not list it as excluded', () => {
    const cov = buildCoverage(rows as unknown as CoverageRow[], registry, { level: 'state' });
    const entry = Object.values(cov.entries).find((e) => e.id === OLD);
    expect(entry).toBeDefined();
    expect(Object.keys(entry!.byRace).sort()).toEqual(['all', 'black', 'hispanic', 'white']);
    expect(cov.excluded.find((x) => x.id === OLD)).toBeUndefined();
  });

  test('when the replacement carries every cell, the CNA lists the superseded id as excluded with its reason', () => {
    const full = [...oldRows, ...RACES.map(([r, v]) => row(KEEPER, r, v))];
    const cov = buildCoverage(full as unknown as CoverageRow[], registry, { level: 'state' });
    expect(Object.values(cov.entries).find((e) => e.id === OLD)).toBeUndefined();
    expect(cov.excluded.find((x) => x.id === OLD)?.reason).toBe(`superseded by ${KEEPER}, which carries the same cells`);
    const matrix = buildRaceYearMatrix({ rows: full, referenceRows: full, domains: ['economics'], domainOf: (d) => d, registry, scope: 'statewide' });
    expect(matrix.find((i) => i.indicator_id === OLD)).toBeUndefined();
  });
});

describe('a placeholder registry measure label does not make every block read "Undefined: December"', () => {
  test('blocks of different indicators keep their own titles, qualified by the measure', () => {
    const labels: Record<string, string> = { fcc_a: 'No provider at 100/10, rural part', fcc_b: 'No provider at 25/3, rural part' };
    const reg = {
      get: (id: string, measure?: string) => (labels[id] ? ({ ...m({ comparableAcrossRaces: false, unit: 'count', measureType: 'count' }), label: measure ? `Undefined: ${measure}` : labels[id] }) : undefined),
      raceBasis: () => ({ code: 'unverified' }),
    } as unknown as Pick<Registry, 'get' | 'raceBasis'>;
    const rows = ['fcc_a', 'fcc_b'].map((id) => row(id, 'all', 5, 2020, { measure: 'December' }));
    const cov = buildCoverage(rows as unknown as CoverageRow[], reg, { level: 'state' });
    const titles = Object.values(cov.entries).map((e) => e.title).sort();
    expect(titles).toEqual(['No provider at 100/10, rural part (December)', 'No provider at 25/3, rural part (December)']);
  });
});
