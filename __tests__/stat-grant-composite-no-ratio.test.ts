/**
 * Decision stat-ui-21 (main, 2026-12-25): in Grant Builder the 'People of color' / 'Composite of groups of color' option stays selectable as a
 * target population, but it NEVER yields a ratio or a gap, against the Nebraska State Average or against another group (it overlaps the other
 * groups and its definition is source-specific). It is shown with its own value and its source-defined label; the needs statement uses only that
 * value and, where the same series publishes it, the White value; saved selections made before the rename still resolve.
 */
import fs from 'fs';
import path from 'path';
import { RACE_GROUP_RULES } from '../lib/race-labels';
import { PEOPLE_OF_COLOR_COMPOSITE_LABEL, PEOPLE_OF_COLOR_DEFINED_LABEL } from '../lib/race-label-constants';
import {
  RACE_LABEL_TO_KEY,
  REFERENCE_RACE_LABEL,
  buildShardGaps,
  compositeSelected,
  deriveRaceKeys,
  unusedRaceSelections,
  type ShardRowLike,
} from '../lib/grant-builder-gaps';
import {
  COMPOSITE_RACE_KEY,
  buildRaceYearMatrix,
  coverageRecords,
  raceSummarySentence,
  raceTable,
  raceTableLines,
  trendLines,
} from '../lib/grant-builder-race-year';
import { COMPOSITE_NO_RATIO_SENTENCE, compositeFigureParagraph, type RaceYearEvidence } from '../lib/grant-builder-race-year-doc';
import type { IndicatorMeta, Registry } from '../lib/indicator-registry';

const POC_LABEL = PEOPLE_OF_COLOR_COMPOSITE_LABEL;
const LEGACY_POC_LABEL = 'People of Color'; // the label an older saved selection carries

const meta = (source: string) => ({
  label: 'Poverty rate', unit: 'percent_0_100', kind: 'rate', direction: 'lower_better', comparableAcrossRaces: true,
  domain: 'economics', measureType: 'rate', source, decimals: 1, definition: '', reviewed: true,
}) as unknown as IndicatorMeta;
const NEA_ID = 'nea_poverty_20240101'; // matches the National Equity Atlas rule in lib/race-group-labels.json
const PLAIN_ID = 'plain_poverty_rate';
const registry = {
  get: (id: string) => (id === NEA_ID ? meta('National Equity Atlas') : id === PLAIN_ID ? meta('Test source') : undefined),
} as unknown as Pick<Registry, 'get'>;

const cell = (indicator_id: string, race_group: string, value: number, year = 2023): ShardRowLike =>
  ({ indicator_id, race_group, year, value, moe: Math.max(value * 0.02, 0.001) }) as ShardRowLike;
const rowsFor = (id: string): ShardRowLike[] => [
  cell(id, 'all', 10), cell(id, 'white', 8), cell(id, 'black', 20), cell(id, COMPOSITE_RACE_KEY, 18),
];
const matrixFor = (id: string) =>
  buildRaceYearMatrix({ rows: rowsFor(id), referenceRows: rowsFor(id), domains: ['economics'], domainOf: (d) => d, registry, scope: 'statewide', ticked: [COMPOSITE_RACE_KEY] });

describe('the composite option is selectable and old saved selections still resolve', () => {
  test('both spellings map to the same composite key; the page offers the composite label', () => {
    expect(RACE_LABEL_TO_KEY[POC_LABEL]).toBe(COMPOSITE_RACE_KEY);
    expect(RACE_LABEL_TO_KEY[LEGACY_POC_LABEL]).toBe(COMPOSITE_RACE_KEY);
    expect(compositeSelected([POC_LABEL])).toBe(true);
    expect(compositeSelected([LEGACY_POC_LABEL, REFERENCE_RACE_LABEL])).toBe(true);
    expect(compositeSelected(['Black/African American'])).toBe(false);
    const client = fs.readFileSync(path.join(__dirname, '..', 'components', 'grant-builder-client.tsx'), 'utf8');
    expect(client).toMatch(/^\s*PEOPLE_OF_COLOR_COMPOSITE_LABEL,$/m); // still one of the RACE_GROUPS checkboxes
  });
});

describe('the composite is never the target or the reference of a ratio', () => {
  test.each([
    [[POC_LABEL], null, null],
    [[LEGACY_POC_LABEL], null, null],
    [[REFERENCE_RACE_LABEL, POC_LABEL], 'ne_state_avg', null],
    [[POC_LABEL, REFERENCE_RACE_LABEL], 'ne_state_avg', null],
    [[REFERENCE_RACE_LABEL, POC_LABEL, 'Black/African American'], 'black', 'ne_state_avg'],
    [[POC_LABEL, 'Black/African American'], 'black', 'ne_state_avg'],
    [['Black/African American', POC_LABEL], 'black', 'ne_state_avg'],
    [['Black/African American', 'White', POC_LABEL], 'black', 'white'],
  ])('%j -> target %s, reference %s', (selected, primary, comparison) => {
    const k = deriveRaceKeys(selected as string[]);
    expect(k.primaryRaceKey).toBe(primary);
    expect(k.comparisonRaceKey).toBe(comparison);
    expect(k.primaryRaceKey).not.toBe(COMPOSITE_RACE_KEY);
    expect(k.comparisonRaceKey).not.toBe(COMPOSITE_RACE_KEY);
  });

  test('a ticked composite is reported as not in the ratios (it is carried in the race tables)', () => {
    expect(unusedRaceSelections([REFERENCE_RACE_LABEL, POC_LABEL])).toEqual([POC_LABEL]);
  });

  test('with the composite alone selected, no ranked gap is generated', () => {
    const { primaryRaceKey, comparisonRaceKey } = deriveRaceKeys([POC_LABEL]);
    const gaps = buildShardGaps({ rows: rowsFor(PLAIN_ID), referenceRows: rowsFor(PLAIN_ID), domains: ['economics'], domainOf: (d) => d, primaryRaceKey, comparisonRaceKey, registry, scope: 'statewide' });
    expect(gaps).toEqual([]);
  });

  test('with the composite and Black selected, the gap is Black against the State Average and never involves the composite', () => {
    const { primaryRaceKey, comparisonRaceKey } = deriveRaceKeys([POC_LABEL, 'Black/African American']);
    const gaps = buildShardGaps({ rows: rowsFor(PLAIN_ID), referenceRows: rowsFor(PLAIN_ID), domains: ['economics'], domainOf: (d) => d, primaryRaceKey, comparisonRaceKey, registry, scope: 'statewide' });
    expect(gaps).toHaveLength(1);
    expect(gaps[0].black).toBe(20); // Black value
    expect(gaps[0].white).toBe(10); // the State Average, not the composite's 18
    expect(JSON.stringify(gaps[0])).not.toContain('18');
  });
});

describe('the race table shows the composite value with no ratio, no verdict, in every output', () => {
  const ind = matrixFor(PLAIN_ID)[0];
  const table = raceTable(ind)!;
  const poc = table.rows.find((r) => r.race === COMPOSITE_RACE_KEY)!;

  test('the composite row has a value but no ratio and no better/worse reading; the other groups keep theirs', () => {
    expect(poc.composite).toBe(true);
    expect(poc.status).toBe('published');
    expect(poc.value).toBe(18);
    expect(poc.ratio).toBeNull();
    expect(poc.verdict).toBe('not_compared');
    const black = table.rows.find((r) => r.race === 'black')!;
    expect(black.ratio).toBeCloseTo(2, 9);
    expect(black.verdict).toBe('worse');
  });

  test('the Word/text lines give the composite its own value and no multiplier or fares-worse words', () => {
    const lines = raceTableLines(table);
    const line = lines.find((l) => l.startsWith(`- ${poc.label}`))!;
    expect(line).toContain('18.0%');
    expect(line).not.toMatch(/×|fares (worse|better)|about the same/);
    expect(line).toContain('no ratio is computed');
    expect(raceSummarySentence(table)).toMatch(/value shown without a ratio: [^.]*18\.0%/);
    expect(raceSummarySentence(table)).not.toMatch(/Composite[^;.]*\(\d\.\d\d×\)/);
  });

  test('the long-form (Excel) records carry no ratio or reading for the composite', () => {
    const recs = coverageRecords([ind]).filter((r) => r.race_key === COMPOSITE_RACE_KEY);
    expect(recs.length).toBeGreaterThan(0);
    for (const r of recs) { expect(r.rate_ratio).toBeNull(); expect(r.reading).toBe('not_compared'); }
  });

  test('the trend names the composite by its series label', () => {
    const t = trendLines(ind, [COMPOSITE_RACE_KEY]).join('\n');
    expect(t).toContain(poc.label);
  });
});

describe('the label is the one the source defines', () => {
  test('National Equity Atlas series: all groups other than non-Hispanic White; any other series: definition not published', () => {
    const nea = raceTable(matrixFor(NEA_ID)[0])!.rows.find((r) => r.race === COMPOSITE_RACE_KEY)!;
    const plain = raceTable(matrixFor(PLAIN_ID)[0])!.rows.find((r) => r.race === COMPOSITE_RACE_KEY)!;
    expect(nea.label).toContain(PEOPLE_OF_COLOR_DEFINED_LABEL);
    expect(plain.label).toContain(PEOPLE_OF_COLOR_COMPOSITE_LABEL);
    expect(plain.label).not.toContain('all groups other than');
    expect(RACE_GROUP_RULES.filter((r) => r.race === COMPOSITE_RACE_KEY).length).toBeGreaterThanOrEqual(2);
  });
});

describe('the needs statement uses the composite value and, when published, White: never a ratio', () => {
  const evidenceOf = (id: string, scope: 'statewide' | 'city' = 'statewide'): RaceYearEvidence => {
    const m = scope === 'statewide'
      ? matrixFor(id)
      : buildRaceYearMatrix({ rows: rowsFor(id), referenceRows: rowsFor(id), domains: ['economics'], domainOf: (d) => d, registry, scope, ticked: [] });
    return { local: m, statewide: m };
  };

  test('own value, source label, White from the same series, the no-ratio sentence', () => {
    const p = compositeFigureParagraph(evidenceOf(NEA_ID, 'city'), { areaName: 'Omaha' })!;
    expect(p).toContain(PEOPLE_OF_COLOR_DEFINED_LABEL);
    expect(p).toContain('18.0%');
    expect(p).toContain('White at 8.0%');
    expect(p).toContain('Omaha');
    expect(p).toContain(COMPOSITE_NO_RATIO_SENTENCE);
    expect(p).not.toMatch(/×|times|ratio of|fares (worse|better)|gap of/i);
  });

  test('a statewide figure does not repeat the area name; the newest period of equally good candidates wins', () => {
    expect(compositeFigureParagraph(evidenceOf(NEA_ID), { areaName: 'Nebraska (Statewide)' })).not.toContain('(Nebraska (Statewide))');
    const reg2 = { get: (id: string) => (id === 'old_rate' || id === 'new_rate' ? meta('Test source') : undefined) } as unknown as Pick<Registry, 'get'>;
    const old = buildRaceYearMatrix({ rows: [cell('old_rate', 'all', 10, 2012), cell('old_rate', 'white', 8, 2012), cell('old_rate', COMPOSITE_RACE_KEY, 18, 2012)], referenceRows: [], domains: ['economics'], domainOf: (d) => d, registry: reg2, scope: 'statewide', ticked: [] });
    const fresh = buildRaceYearMatrix({ rows: [cell('new_rate', 'all', 10, 2023), cell('new_rate', 'white', 8, 2023), cell('new_rate', COMPOSITE_RACE_KEY, 19, 2023)], referenceRows: [], domains: ['economics'], domainOf: (d) => d, registry: reg2, scope: 'statewide', ticked: [] });
    const p = compositeFigureParagraph({ local: [...old, ...fresh], statewide: [...old, ...fresh] })!;
    expect(p).toContain('19.0%');
    expect(p).toContain('2023');
  });

  test('without a White value in the series the comparison sentence is omitted', () => {
    const m = buildRaceYearMatrix({
      rows: [cell(PLAIN_ID, 'all', 10), cell(PLAIN_ID, COMPOSITE_RACE_KEY, 18)], referenceRows: rowsFor(PLAIN_ID), domains: ['economics'], domainOf: (d) => d, registry, scope: 'statewide', ticked: [],
    });
    const p = compositeFigureParagraph({ local: m, statewide: m })!;
    expect(p).toContain('18.0%');
    expect(p).not.toContain('White');
  });

  test('no composite value anywhere -> null (the page says there is no figure instead of inventing one)', () => {
    const m = buildRaceYearMatrix({ rows: [cell(PLAIN_ID, 'all', 10), cell(PLAIN_ID, 'black', 20)], referenceRows: rowsFor(PLAIN_ID), domains: ['economics'], domainOf: (d) => d, registry, scope: 'statewide', ticked: [] });
    expect(compositeFigureParagraph({ local: m, statewide: m })).toBeNull();
    expect(compositeFigureParagraph(null)).toBeNull();
  });

  test('the client wires the composite into the narrative, the page caption and the Word file', () => {
    const client = fs.readFileSync(path.join(__dirname, '..', 'components', 'grant-builder-client.tsx'), 'utf8');
    expect(client).toContain("compositeFigureParagraph(raceYear,");
    expect(client).toContain("compositeSelected(builtRaces) && (builtPrimaryKey == null || builtPrimaryKey === 'ne_state_avg')");
    expect(client).toContain('data-testid="gb-composite-note"');
    expect(client).toContain('Composite group: ${COMPOSITE_NO_RATIO_SENTENCE}');
  });
});
