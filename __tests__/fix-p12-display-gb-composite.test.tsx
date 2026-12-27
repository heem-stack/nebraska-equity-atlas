/**
 * fix-p12-display item 3: Grant Builder section C. The "gb-unused-selection" paragraph lists every ticked group that is not in a ratio and then said
 * "They appear with every other race group in the 'All race groups and all years' table under each indicator". unusedRaceSelections() also returns
 * the composite group of color (it is never a ratio target or reference), so with Asian AND People of color ticked the plural sentence claimed the
 * composite row exists in every table, while the composite note two lines below (compositeRowAvailability) says that, for a source that publishes no
 * composite series, no table has a composite row. The sentence may only claim what the tables show: none / all / N of M.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SectionCContent, compositeRowAvailability, unusedSelectionSentence, type EquityGapItem } from '../components/grant-builder-client';
import { buildShardGaps, type ShardRowLike } from '../lib/grant-builder-gaps';
import { COMPOSITE_RACE_KEY, buildRaceYearMatrix } from '../lib/grant-builder-race-year';
import { PEOPLE_OF_COLOR_COMPOSITE_LABEL } from '../lib/race-label-constants';
import type { IndicatorMeta, Registry } from '../lib/indicator-registry';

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
  cell(id, 'all', 10), cell(id, 'white', 8), cell(id, 'black', 20), cell(id, 'asian', 9), ...(composite ? [cell(id, COMPOSITE_RACE_KEY, 18)] : []),
];
const build = (withComposite: string[], without: string[]) => {
  const rows = [...withComposite.flatMap((id) => rowsFor(id, true)), ...without.flatMap((id) => rowsFor(id, false))];
  const gaps = buildShardGaps({ rows, referenceRows: rows, domains: ['economics'], domainOf: (d) => d, primaryRaceKey: 'black', comparisonRaceKey: 'white', registry, scope: 'statewide' }) as EquityGapItem[];
  const m = buildRaceYearMatrix({ rows, referenceRows: rows, domains: ['economics'], domainOf: (d) => d, registry, scope: 'statewide', ticked: [COMPOSITE_RACE_KEY, 'asian'] });
  return { gaps, evidence: { local: m, statewide: m } };
};
const ALL_FOUR = ['White', 'Black/African American', 'Asian', PEOPLE_OF_COLOR_COMPOSITE_LABEL];
const render = (gaps: EquityGapItem[], evidence: ReturnType<typeof build>['evidence'] | null) =>
  renderToStaticMarkup(<SectionCContent gaps={gaps} progLabel="CDC" compLabel="Black/African American" builtRaces={ALL_FOUR} registry={registry} evidence={evidence} />);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&ldquo;|&rdquo;|\u201c|\u201d/g, '"').replace(/\s+/g, ' ').trim();
const unusedText = (html: string) => {
  const m = /data-testid="gb-unused-selection"[^>]*>([\s\S]*?)<\/p>/.exec(html);
  expect(m).not.toBeNull();
  return text(m![1]);
};

describe('Section C: the unused-selection paragraph claims only what the tables show about the composite', () => {
  test('source publishes no composite series (no table has a row): the paragraph never says the composite appears; Asian still does', () => {
    const { gaps, evidence } = build([], [WITHOUT]);
    expect(compositeRowAvailability(gaps, evidence).withRow).toHaveLength(0);
    const html = render(gaps, evidence);
    const t = unusedText(html);
    expect(t).toMatch(/Asian, .* are not in the ratios below/);
    expect(t).toMatch(/Asian appears with every other race group/);
    expect(t).not.toMatch(/They appear/);
    expect(t.split('not in the ratios below.')[1]).not.toMatch(/composite/i);
    // and the composite note below agrees: no table has a composite row
    expect(text(html)).toMatch(/no table has a composite row/);
  });

  test('every table has a composite row: the paragraph may say so, in words that match the composite note', () => {
    const { gaps, evidence } = build([WITH], []);
    const t = unusedText(render(gaps, evidence));
    expect(t).toMatch(/Asian appears with every other race group/);
    expect(t).toMatch(/The composite group of color is in that table too\./);
  });

  test('N of M tables have the row: the paragraph gives the same count as the composite note', () => {
    const { gaps, evidence } = build([WITH], [WITHOUT]);
    const html = render(gaps, evidence);
    expect(unusedText(html)).toMatch(/The composite group of color is in that table under 1 of 2 indicators\./);
    expect(text(html)).toMatch(/table under 1 of 2 indicators below/);
  });

  test('evidence still loading or failed: no claim about the composite at all', () => {
    const { gaps } = build([WITH], [WITHOUT]);
    for (const ev of [null, { local: [], statewide: [], loadFailure: 'x' }]) {
      const t = unusedText(render(gaps, ev));
      expect(t).toMatch(/Asian appears with every other race group/);
      // the first sentence only names the composite as "not in the ratios"; the claim sentence after it says nothing about it
      expect(t.split('not in the ratios below.')[1]).not.toMatch(/composite/i);
    }
  });
});

describe('unusedSelectionSentence (pure)', () => {
  const none = { known: true, withRow: [], withoutRow: [{}, {}] } as unknown as Parameters<typeof unusedSelectionSentence>[1];
  const all = { known: true, withRow: [{}, {}], withoutRow: [] } as unknown as Parameters<typeof unusedSelectionSentence>[1];
  const some = { known: true, withRow: [{}], withoutRow: [{}, {}] } as unknown as Parameters<typeof unusedSelectionSentence>[1];
  const unknown = { known: false, withRow: [], withoutRow: [] } as Parameters<typeof unusedSelectionSentence>[1];

  test('composite only: empty (the composite note carries it)', () => {
    for (const a of [none, all, some, unknown]) expect(unusedSelectionSentence([PEOPLE_OF_COLOR_COMPOSITE_LABEL], a)).toBe('');
  });
  test('other groups only: unchanged "It appears" / "They appear" wording', () => {
    expect(unusedSelectionSentence(['Asian'], none)).toMatch(/^It appears with every other race group/);
    expect(unusedSelectionSentence(['Asian', 'Two or more races'], none)).toMatch(/^They appear with every other race group/);
  });
  test('others plus composite: composite named only as far as the availability shows', () => {
    const l = ['Asian', PEOPLE_OF_COLOR_COMPOSITE_LABEL];
    expect(unusedSelectionSentence(l, none)).not.toMatch(/composite/i);
    expect(unusedSelectionSentence(l, unknown)).not.toMatch(/composite/i);
    expect(unusedSelectionSentence(l, all)).toMatch(/composite group of color is in that table too/);
    expect(unusedSelectionSentence(l, some)).toMatch(/under 1 of 3 indicators/);
  });
});
