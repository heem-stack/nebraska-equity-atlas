/**
 * fix-layout D4 (live re-test of Phase 1): the Grant Builder section C note said the composite group of color "appears with every other race
 * group in the 'All race groups and all years' table under each indicator", but for Health and Civic Engagement the source publishes no
 * composite series, so no table has a composite row. The note must be true: it states the composite row only where a table has one, and each
 * indicator whose table has none says so. The no-ratio rule and the source-defined label are unchanged.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import { SectionCContent, compositeDocSentence, compositeRowAvailability, type EquityGapItem } from '../components/grant-builder-client';
import { buildShardGaps, type ShardRowLike } from '../lib/grant-builder-gaps';
import { COMPOSITE_RACE_KEY, buildRaceYearMatrix } from '../lib/grant-builder-race-year';
import { COMPOSITE_NO_RATIO_SENTENCE } from '../lib/grant-builder-race-year-doc';
import { PEOPLE_OF_COLOR_COMPOSITE_LABEL } from '../lib/race-label-constants';
import type { IndicatorMeta, Registry } from '../lib/indicator-registry';

// the glossary popover needs the browser; Section C only wraps a few labels in it
jest.mock('@/components/glossary-term', () => ({ GlossaryTerm: ({ children }: { children: unknown }) => children }));
(globalThis as unknown as { React: typeof React }).React = React;

const WITH = 'plain_with_composite';
const WITHOUT = 'plain_without_composite';
const meta = (label: string) => ({
  label, unit: 'percent_0_100', kind: 'rate', direction: 'lower_better', comparableAcrossRaces: true,
  domain: 'economics', measureType: 'rate', source: 'Test source', decimals: 1, definition: '', reviewed: true,
}) as unknown as IndicatorMeta;
const registry = {
  get: (id: string) => (id === WITH ? meta('Poverty rate') : id === WITHOUT ? meta('Uninsured rate') : undefined),
  raceBasis: () => ({ code: 'acs_iteration' }),
} as unknown as Registry;
const cell = (id: string, race: string, value: number): ShardRowLike =>
  ({ indicator_id: id, race_group: race, year: 2023, value, moe: Math.max(value * 0.02, 0.001) }) as ShardRowLike;
const rowsFor = (id: string, composite: boolean): ShardRowLike[] => [
  cell(id, 'all', 10), cell(id, 'white', 8), cell(id, 'black', 20), ...(composite ? [cell(id, COMPOSITE_RACE_KEY, 18)] : []),
];
const build = (withComposite: string[], without: string[]) => {
  const rows = [...withComposite.flatMap((id) => rowsFor(id, true)), ...without.flatMap((id) => rowsFor(id, false))];
  const gaps = buildShardGaps({ rows, referenceRows: rows, domains: ['economics'], domainOf: (d) => d, primaryRaceKey: 'black', comparisonRaceKey: 'white', registry, scope: 'statewide' }) as EquityGapItem[];
  const m = buildRaceYearMatrix({ rows, referenceRows: rows, domains: ['economics'], domainOf: (d) => d, registry, scope: 'statewide', ticked: [COMPOSITE_RACE_KEY] });
  return { gaps, evidence: { local: m, statewide: m } };
};
const BUILT = ['White', 'Black/African American', PEOPLE_OF_COLOR_COMPOSITE_LABEL];
const render = (gaps: EquityGapItem[], evidence: ReturnType<typeof build>['evidence'] | null, builtRaces = BUILT) =>
  renderToStaticMarkup(<SectionCContent gaps={gaps} progLabel="CDC" compLabel="Black/African American" builtRaces={builtRaces} registry={registry} evidence={evidence} />);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&ldquo;|&rdquo;|\u201c|\u201d/g, '"').replace(/\s+/g, ' ');
const COMPOSITE_PROMISE = /appears? with every other race group/i;

describe('compositeRowAvailability: which indicator tables actually carry a composite row', () => {
  test('counts the indicators whose evidence has a composite series and names the ones that do not', () => {
    const { gaps, evidence } = build([WITH], [WITHOUT]);
    expect(gaps).toHaveLength(2);
    const a = compositeRowAvailability(gaps, evidence);
    expect(a.known).toBe(true);
    expect(a.withRow.map((g) => g.label)).toEqual(['Poverty rate']);
    expect(a.withoutRow.map((g) => g.label)).toEqual(['Uninsured rate']);
  });

  test('evidence not loaded (null) is unknown, not "none"', () => {
    const { gaps } = build([WITH], []);
    expect(compositeRowAvailability(gaps, null).known).toBe(false);
  });

  test('a load failure is unknown too (an empty matrix says nothing about the source)', () => {
    const { gaps } = build([WITH], []);
    expect(compositeRowAvailability(gaps, { local: [], statewide: [], loadFailure: 'x' }).known).toBe(false);
  });
});

describe('Section C composite wording is true for what the tables show', () => {
  test('no indicator has a composite row: the page says nothing is published, and never promises a row', () => {
    const { gaps, evidence } = build([], [WITHOUT]);
    const html = render(gaps, evidence);
    const t = text(html);
    expect(html).not.toMatch(COMPOSITE_PROMISE);
    expect(t).not.toMatch(/is in the "All race groups and all years" table under each indicator/);
    expect(html).toContain('data-testid="gb-composite-note"');
    expect(t).toContain(COMPOSITE_NO_RATIO_SENTENCE);
    expect(t).toMatch(/not publish(ed)? (it|this)/i);
    expect(html).toContain('data-testid="gb-composite-not-published"');
    // the table itself has no composite row
    expect(text(html)).not.toContain('overlaps the groups above');
  });

  test('every indicator has a composite row: the old promise is true and no per-indicator "not published" line appears', () => {
    const { gaps, evidence } = build([WITH], []);
    const html = render(gaps, evidence);
    expect(text(html)).toMatch(/is in the "All race groups and all years" table under each indicator/);
    expect(html).not.toContain('data-testid="gb-composite-not-published"');
    expect(text(html)).toContain('overlaps the groups above');
  });

  test('mixed: the note says how many tables have the row, and only the indicator without one carries the not-published line', () => {
    const { gaps, evidence } = build([WITH], [WITHOUT]);
    const html = render(gaps, evidence);
    const t = text(html);
    expect(t).toMatch(/1 of 2 indicators/);
    expect(html).not.toMatch(COMPOSITE_PROMISE);
    expect((html.match(/data-testid="gb-composite-not-published"/g) ?? []).length).toBe(1);
    expect(t).toMatch(/Composite group of color: not published for this indicator/);
    // the per-indicator line sits with the indicator that lacks the series, not the other one
    const withoutBlock = html.slice(html.indexOf('Uninsured rate'));
    expect(withoutBlock).toContain('gb-composite-not-published');
    const withBlock = html.slice(html.indexOf('Poverty rate'), html.indexOf('Uninsured rate'));
    expect(withBlock).not.toContain('gb-composite-not-published');
  });

  test('evidence still loading: the note is hedged to "where the source publishes it", with no count', () => {
    const { gaps } = build([WITH], [WITHOUT]);
    const html = render(gaps, null);
    expect(html).not.toMatch(COMPOSITE_PROMISE);
    expect(text(html)).toMatch(/where the source publishes it/);
    expect(html).not.toContain('gb-composite-not-published');
  });

  test('the unused-selection note no longer promises the composite appears in every table (other groups keep their sentence)', () => {
    const { gaps, evidence } = build([], [WITHOUT]);
    const html = render(gaps, evidence, ['White', 'Black/African American', PEOPLE_OF_COLOR_COMPOSITE_LABEL]);
    const unused = /data-testid="gb-unused-selection"[^>]*>([\s\S]*?)<\/p>/.exec(html);
    expect(unused).not.toBeNull();
    expect(text(unused![1])).toMatch(/is not in the ratios below/);
    expect(text(unused![1])).not.toMatch(/appears/);

    const asian = build([], [WITHOUT]);
    const html2 = render(asian.gaps, asian.evidence, ['White', 'Black/African American', 'Asian']);
    expect(text(html2)).toMatch(/Asian is not in the ratios below\. It appears with every other race group/);
  });

  test('fix-p12-display: with another unused group ticked as well (Asian + composite) and no composite series, the plural "They appear" no longer covers the composite', () => {
    const { gaps, evidence } = build([], [WITHOUT]);
    const html = render(gaps, evidence, ['White', 'Black/African American', 'Asian', PEOPLE_OF_COLOR_COMPOSITE_LABEL]);
    const unused = /data-testid="gb-unused-selection"[^>]*>([\s\S]*?)<\/p>/.exec(html);
    expect(unused).not.toBeNull();
    const t = text(unused![1]);
    expect(t).not.toMatch(/They appear/);
    expect(t).toMatch(/Asian appears with every other race group/);
    expect(t.split('not in the ratios below.')[1]).not.toMatch(/composite/i);
  });

  test('the no-ratio rule and the source-defined row label are unchanged where a composite row exists', () => {
    const { gaps, evidence } = build([WITH], []);
    const html = render(gaps, evidence);
    const t = text(html);
    expect(t).toContain(COMPOSITE_NO_RATIO_SENTENCE);
    expect(t).toMatch(/\(overlaps the groups above\)/);
    // no ratio sign in the composite table row
    const row = /<tr[^>]*>(?:(?!<\/tr>)[\s\S])*overlaps the groups above[\s\S]*?<\/tr>/.exec(html);
    expect(row).not.toBeNull();
    expect(row![0]).not.toMatch(/\d\.\d\d×/);
  });
});

describe('the Word-file / narrative sentence says only what Section C2 holds', () => {
  const none = { known: true, withRow: [], withoutRow: [{}] };
  test('none published: no composite row; all published: the plain sentence; mixed: counts; unknown: hedged', () => {
    expect(compositeDocSentence(none)).toMatch(/publishes no composite value.*no composite row/);
    expect(compositeDocSentence({ known: true, withRow: [{}], withoutRow: [] })).toBe('Its own published values are in Section C2.');
    expect(compositeDocSentence({ known: true, withRow: [{}], withoutRow: [{}, {}] })).toMatch(/for 1 of the 3 indicators listed; the source publishes none for the others/);
    expect(compositeDocSentence({ known: false, withRow: [], withoutRow: [] })).toMatch(/where the source publishes them/);
  });

  test('the narrative line in the component goes through it, and keeps the no-ratio sentence first', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'components', 'grant-builder-client.tsx'), 'utf8');
    expect(src).toContain('Composite group: ${COMPOSITE_NO_RATIO_SENTENCE} ${compositeDocSentence(compositeRowAvailability(topGaps, raceYear))}');
    expect(src).not.toContain('Its own published values are in Section C2.` : \'\'');
  });
});
