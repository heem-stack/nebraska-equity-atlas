/**
 * stat-grant-cna: the Grant Builder race table agrees with the ranked gaps on reliability.
 *
 * Found by stat-gb-coverage once the state shard was read with its parts: the race tables withheld any value whose margin of error is over
 * 30% of the value (a quick coefficient-of-variation check), while the ranked gaps use the full classifier (lib/reliability.ts), which judges
 * a percentage by its interval width. The gap then quoted a figure ("use with caution") that the table and trend of the same document said was
 * not shown. Real case: CDC DHDS "Current smoker, adults without a disability", Black adults, Nebraska, 2022: 10.7%, margin of error 5.65.
 *
 * Rule now: the cells the quick check flags are run through the full classifier with the same inputs the gaps give it; reliable and
 * use_with_caution are published (use_with_caution carries its flag into every printed line); anything the classifier rates unreliable or
 * suppressed stays withheld. Nothing is loosened for a cell the classifier rates unreliable.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SectionCContent, type EquityGapItem } from '../components/grant-builder-client';
import { buildShardGaps, type ShardRowLike } from '../lib/grant-builder-gaps';
import { CAUTION_SENTENCE, buildRaceYearMatrix, coverageRecords, raceSummarySentence, raceTable, raceTableLines, trendLines, trendOf } from '../lib/grant-builder-race-year';
import { trendSentence } from '../lib/grant-builder-race-year-doc';
import { classifyGapCell, cvIsUnreliable } from '../lib/grant-builder-reliability';
import { decodeShard, type GeoShard } from '../lib/geo-shard';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import { resolveDomainAlias, resolveUiFilterSlug } from '../lib/canonical/domains';

// the glossary popover needs the browser; Section C only wraps a few labels in it
jest.mock('@/components/glossary-term', () => ({ GlossaryTerm: ({ children }: { children: unknown }) => children }));

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const registry = createRegistry(JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')) as IndicatorRegistry);
const domainOf = (raw: string) => resolveUiFilterSlug(resolveDomainAlias(raw));

const ID = 'dd.dhds.health.smoking_status.current_smoker.without_disability';
const WORD = /estimate with a wide margin of error/;
const DOMAINS = ['health'];

// the real rows of that one indicator (the state shard part that holds the disability-health indicators)
const part = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', 'state', '31.health_disability.json'), 'utf8')) as GeoShard;
const rows = (decodeShard(part) as unknown as ShardRowLike[]).filter((r) => r.indicator_id === ID);
const black2022 = rows.find((r) => r.race_group === 'black' && String(r.year) === '2022')!;

const matrixOf = (rs: ShardRowLike[]) => buildRaceYearMatrix({ rows: rs, domainOf, registry, scope: 'statewide' });
const gapsOf = (rs: ShardRowLike[], race = 'black') =>
  buildShardGaps({ rows: rs, domains: DOMAINS, domainOf, primaryRaceKey: race, comparisonRaceKey: 'ne_state_avg', registry, scope: 'statewide' });

describe('the real case: CDC DHDS current smoker without a disability, Black adults, Nebraska, 2022 (10.7%, margin of error 5.65)', () => {
  it('is the cell it is described as, and is flagged by the quick check but rated use_with_caution by the full classifier', () => {
    expect(black2022.value).toBe(10.7);
    expect(Number(black2022.moe)).toBe(5.65);
    expect(cvIsUnreliable(10.7, 5.65)).toBe(true); // the old table rule withheld it
    const meta = registry.get(ID)!;
    const r = classifyGapCell({ value: 10.7, moe: 5.65, unit: meta.unit, source: meta.source, scope: 'statewide', race: 'black', year: '2022' });
    expect(r.status).toBe('use_with_caution');
  });

  it('the ranked gap quotes it, and says so with a caution', () => {
    const gap = gapsOf(rows).find((g) => g.indicator_id === ID)!;
    expect(gap).toBeDefined();
    expect(gap.black).toBeCloseTo(10.7, 9);
    expect(gap.reliability).toBe('use_with_caution');
  });

  it('the race table, the trend and the records show the same value, with the caution flag (never a plain value, never withheld)', () => {
    const ind = matrixOf(rows).find((i) => i.indicator_id === ID)!;
    const cell = ind.races.find((r) => r.race === 'black')!.cells[ind.periods.findIndex((p) => p.period === '2022')];
    expect(cell.status).toBe('published');
    expect(cell.value).toBeCloseTo(10.7, 9);
    expect(cell.caution).toBe(true);

    const table = raceTable(ind)!;
    expect(table.period).toBe('2022');
    const row = table.rows.find((r) => r.race === 'black')!;
    expect(row.status).toBe('published');
    expect(row.value).toBeCloseTo(10.7, 9);
    expect(row.caution).toBe(true);
    const bullet = raceTableLines(table, 'Nebraska').find((l) => l.startsWith('- Black'))!;
    expect(bullet).toMatch(/10\.7/);
    expect(bullet).toMatch(WORD);

    const tl = trendLines(ind, ['black']).find((l) => l.startsWith('- Black'))!;
    expect(tl).toMatch(/2022: 10\.7%\*/); // a many-cell trend marks the value; its heading says once what the mark means
    expect(trendLines(ind, ['black'])[0]).toMatch(/A value marked \* is an estimate with a wide margin of error\./);
    expect(trendOf(ind, 'black').find((p) => p.period === '2022')!.caution).toBe(true);

    expect(raceSummarySentence(table)).toMatch(/Black[^(]*10\.7%[^)]*estimate with a wide margin of error\)/);
    const rec = coverageRecords([ind]).find((r) => r.race_key === 'black' && r.period === '2022')!;
    expect(rec.status).toBe('published');
    expect(rec.caution).toBe(true);
  });

  it('table and gap agree: the gap value is a published cell of the table series, and a reliable cell carries no flag', () => {
    const ind = matrixOf(rows).find((i) => i.indicator_id === ID)!;
    const gap = gapsOf(rows).find((g) => g.indicator_id === ID)!;
    const series = ind.races.find((r) => r.race === 'black')!;
    expect(series.cells.some((c) => c.status === 'published' && Math.abs((c.value as number) - gap.black) < 1e-6)).toBe(true);
    // a published value the classifier rates reliable carries no flag (all residents, 2021: 11.0 with a margin of 0.85)
    const plain = ind.races.find((r) => r.race === 'all')!.cells.find((c) => c.period === '2021')!;
    expect(plain.status).toBe('published');
    expect(plain.value).toBeCloseTo(11, 9);
    expect(plain.caution).toBeUndefined();
    // and a Black cell whose CV is under 30% but whose margin is still wide (2021: 16.6, margin 6.8) is flagged, as the gaps would flag it
    const wide = series.cells.find((c) => c.period === '2021')!;
    expect(wide.status).toBe('published');
    expect(wide.caution).toBe(true);
  });
});

describe('a cell the full classifier rates unreliable stays withheld, in the table and in the gaps', () => {
  const worse = rows.map((r) => (r === black2022 ? ({ ...r, moe: 25 } as ShardRowLike) : r)); // 10.7 with a margin of 25: CV 142%

  it('the classifier rates it unreliable (so the case is not vacuous)', () => {
    const meta = registry.get(ID)!;
    const r = classifyGapCell({ value: 10.7, moe: 25, unit: meta.unit, source: meta.source, scope: 'statewide', race: 'black', year: '2022' });
    expect(['unreliable', 'suppressed']).toContain(r.status);
  });

  it('the table withholds it with a reason and no value, and prints no number for it', () => {
    const ind = matrixOf(worse).find((i) => i.indicator_id === ID)!;
    const cell = ind.races.find((r) => r.race === 'black')!.cells[ind.periods.findIndex((p) => p.period === '2022')];
    expect(cell.status).toBe('unreliable');
    expect(cell.value).toBeNull();
    expect(cell.caution).toBeUndefined();
    expect(cell.reason).toMatch(/too imprecise/);
    const tl = trendLines(ind, ['black']).find((l) => l.startsWith('- Black'))!;
    expect(tl).toMatch(/2022: not shown \(/);
    expect(tl).not.toMatch(/2022: 10\.7/);
  });

  it('the ranked gap does not use it either (it falls back to an older year or is dropped, never quotes 10.7)', () => {
    const gap = gapsOf(worse).find((g) => g.indicator_id === ID);
    if (gap) expect(Math.abs(gap.black - 10.7)).toBeGreaterThan(1e-6);
  });

  it('every ranked gap of the real rows is a published cell of the table, both ways of rating agree', () => {
    const ind = matrixOf(rows).find((i) => i.indicator_id === ID)!;
    for (const race of ['black', 'white', 'hispanic', 'asian', 'aian', 'multiracial', 'other']) {
      const gap = gapsOf(rows, race).find((g) => g.indicator_id === ID);
      if (!gap) continue;
      const s = ind.races.find((r) => r.race === race)!;
      expect(s.cells.some((c) => c.status === 'published' && Math.abs((c.value as number) - gap.black) < 1e-6)).toBe(true);
    }
  });
});

// ── every cell that carries a margin of error is rated by the full classifier, not only the ones whose CV is over 30% ──────────────────────
const withMoe = (value: number, moe: number) => rows.map((r) => (r === black2022 ? ({ ...r, value, moe } as ShardRowLike) : r));
const rate = (value: number, moe: number) => {
  const meta = registry.get(ID)!;
  return classifyGapCell({ value, moe, unit: meta.unit, source: meta.source, scope: 'statewide', race: 'black', year: '2022' }).status;
};
const blackCell2022 = (rs: ShardRowLike[]) => {
  const ind = matrixOf(rs).find((i) => i.indicator_id === ID)!;
  return { ind, cell: ind.races.find((r) => r.race === 'black')!.cells[ind.periods.findIndex((p) => p.period === '2022')] };
};

describe('cells whose margin of error is under 30% of the value are rated by the classifier too', () => {
  // a percentage's reliability is its interval / effective sample size, not its CV: 50% with a margin of 16.45 points (CV 20%) rests on about 25 people
  const UNREL: [number, number] = [50, 16.45];
  it('a cell with CV under 30% that the classifier rates unreliable stays withheld, with the classifier\'s own reason', () => {
    expect(cvIsUnreliable(...UNREL)).toBe(false);
    expect(rate(...UNREL)).toBe('unreliable');
    const { ind, cell } = blackCell2022(withMoe(...UNREL));
    expect(cell.status).toBe('unreliable');
    expect(cell.value).toBeNull();
    expect(cell.caution).toBeUndefined();
    expect(cell.reason).toMatch(/too imprecise to publish under the Atlas reliability standard: 95% interval is 0\.3\d wide, 0\.30 or more, NCHS presentation standards$/);
    expect(cell.reason).not.toMatch(/coefficient of variation is above/);
    expect(cell.reason).not.toMatch(/[()]/);
    const tl = trendLines(ind, ['black']).find((l) => l.startsWith('- Black'))!;
    expect(tl).toMatch(/2022: not shown/);
    expect(tl).not.toMatch(/2022: 50/);
  });

  // 20% with a margin of 8 points: CV 24% -> the classifier's medium reliability band (15% to 30%): use with caution
  const CAUT: [number, number] = [20, 8];
  it('a cell with CV under 30% that the classifier rates use_with_caution is published and flagged', () => {
    expect(cvIsUnreliable(...CAUT)).toBe(false);
    expect(rate(...CAUT)).toBe('use_with_caution');
    const { ind, cell } = blackCell2022(withMoe(...CAUT));
    expect(cell.status).toBe('published');
    expect(cell.value).toBe(20);
    expect(cell.caution).toBe(true);
    expect(trendLines(ind, ['black']).find((l) => l.startsWith('- Black'))).toMatch(/2022: 20\.0%\*/);
    const bullet = raceTableLines(raceTable(ind)!, 'Nebraska').find((l) => l.startsWith('- Black'))!;
    expect(bullet).toMatch(/20\.0%/);
    expect(bullet).toMatch(/estimate with a wide margin of error/);
  });

  it('a cell the classifier rates reliable carries no flag, and one with no margin of error is published as the source gives it', () => {
    expect(rate(20, 2)).toBe('reliable');
    expect(blackCell2022(withMoe(20, 2)).cell.caution).toBeUndefined();
    const noMoe = rows.map((r) => (r === black2022 ? ({ ...r, moe: null } as ShardRowLike) : r));
    const { cell } = blackCell2022(noMoe);
    expect(cell.status).toBe('published');
    expect(cell.caution).toBeUndefined();
  });

  it('the trend sentence says when an end value is an estimate with a wide margin of error', () => {
    const { ind } = blackCell2022(rows);
    expect(trendSentence(ind, 'black')).toMatch(/Both the first and the last value are estimates with a wide margin of error, so the size of the change is uncertain/);
  });
});

// ── the flag reaches the screen and the exports ────────────────────────────────────────────────────────────────────────────────────────────
describe('the caution flag reaches the page, the Excel sheet and the GeoJSON', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '..', 'components', 'grant-builder-client.tsx'), 'utf8');
  const local = matrixOf(rows);
  const gap = { ...(gapsOf(rows)[0] as object), indicator_id: ID, registry_id: ID, label: registry.get(ID)!.label } as EquityGapItem;

  it('Section C prints the marker on the flagged value, its tooltip, and the one footnote with the same sentence as the gaps', () => {
    const html = renderToStaticMarkup(
      <SectionCContent gaps={[gap]} progLabel="CDBG" compLabel="Black/African American" builtRaces={['Black/African American', 'Nebraska State Average']} registry={registry} evidence={{ local, statewide: local }} />,
    );
    expect(html).toContain('data-testid="gb-caution-mark"');
    expect(html).toContain(`title="${CAUTION_SENTENCE}"`);
    expect(html).toContain('data-testid="gb-caution-note"');
    expect(html).toContain('data-testid="gb-caution-note-trend"');
    expect(html).toMatch(/10\.7%<sup[^>]*>\*<\/sup>/);
    expect(CAUTION_SENTENCE).toBe('Estimate with a wide margin of error.');
    // the page footnote is the sentence the ranked gap carries
    expect(gapsOf(rows).find((g) => g.indicator_id === ID)!.reliability).toBe('use_with_caution');
  });

  it('Section C prints no marker for a series without a flagged cell', () => {
    const plain = matrixOf(rows.map((r) => ({ ...r, moe: null }) as ShardRowLike));
    const html = renderToStaticMarkup(
      <SectionCContent gaps={[gap]} progLabel="CDBG" compLabel="x" builtRaces={['Black/African American', 'Nebraska State Average']} registry={registry} evidence={{ local: plain, statewide: plain }} />,
    );
    expect(html).not.toContain('gb-caution-mark');
    expect(html).not.toContain('gb-caution-note');
  });

  it('the Excel sheet has a Reliability note column filled from the record flag; the GeoJSON values carry it', () => {
    const xlsx = src.slice(src.indexOf('function handleExportXlsx'), src.indexOf('async function handleExportDocx'));
    expect(xlsx).toMatch(/'Reason there is no value', 'Reliability note', 'Ratio computed\?'/);
    expect(xlsx).toMatch(/cell\(r\.reason \?\? ''\), cell\(r\.caution \? CAUTION_SENTENCE : ''\)/);
    const geo = src.slice(src.indexOf('async function handleExportGeojson'), src.indexOf('// ============= Render'));
    expect(geo).toMatch(/\.\.\.\(p\.caution \? \{ reliability_note: CAUTION_SENTENCE \} : \{\}\)/);
    // the records the sheet is built from
    const rec = coverageRecords(local, 20, false).find((r) => r.race_key === 'black' && r.period === '2022')!;
    expect(rec.caution).toBe(true);
    expect(coverageRecords(local, 20, false).filter((r) => r.caution).length).toBeGreaterThan(0);
  });
});
