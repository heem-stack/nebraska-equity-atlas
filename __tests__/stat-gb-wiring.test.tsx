/**
 * stat-gb-coverage: the race x year evidence is wired into every output of the Grant Builder (page, narrative, Word, Excel, GeoJSON).
 * Source checks pin the wiring (the component is a 4,000-line client file); the render check runs the real Section C component on real data.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SectionCContent, type EquityGapItem } from '../components/grant-builder-client';
import { buildShardGaps, unusedRaceSelections, type ShardRowLike } from '../lib/grant-builder-gaps';
import { buildRaceYearMatrix, coverageRecords, raceTable } from '../lib/grant-builder-race-year';
import { needsStatementParagraphs } from '../lib/grant-builder-docx';
import { decodeShard, type GeoShard } from '../lib/geo-shard';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import { resolveDomainAlias, resolveUiFilterSlug } from '../lib/canonical/domains';

// the glossary popover needs the browser; Section C only wraps a few labels in it
jest.mock('@/components/glossary-term', () => ({ GlossaryTerm: ({ children }: { children: unknown }) => children }));

const ROOT = path.resolve(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'components', 'grant-builder-client.tsx'), 'utf8');
const DATA = path.join(ROOT, 'public', 'data');
const registry = createRegistry(JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')) as IndicatorRegistry);
const domainOf = (raw: string) => resolveUiFilterSlug(resolveDomainAlias(raw));
const rows = (level: string, id: string) => decodeShard(JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', level, `${id}.json`), 'utf8')) as GeoShard) as unknown as ShardRowLike[];

describe('the race x year evidence reaches every output', () => {
  test('the component builds the matrix for all five geography levels', () => {
    expect(src).toMatch(/from '@\/lib\/grant-builder-race-year'/);
    expect(src).toMatch(/async function getRaceYearEvidence\(/);
    // statewide, county, city, tract and ZIP each publish the evidence of the geography they built
    expect((src.match(/await publishEvidence\(/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(src).toMatch(/level: 'county'[^}]*scope: 'county'/);
    expect(src).toMatch(/level: 'place'[^}]*scope: 'city'/);
    expect(src).toMatch(/level: 'tract'[^}]*scope: 'tract'/);
    expect(src).toMatch(/level: 'zcta'[^}]*scope: 'zip'/);
    expect(src).toMatch(/setRaceYear\(null\)/); // a new Build never shows the previous geography's evidence
  });

  test('the narrative carries the race-by-race and year-by-year view of the key figure', () => {
    expect(src).toMatch(/keyFigureRaceYearParagraph\(findIndicatorFor\(raceYear, strongestGap\)/);
  });

  test('the Word file carries Section C2 (every race group) and C3 (every year of the key figure)', () => {
    expect(src).toMatch(/raceYearDocLines\(\{ evidence: raceYear, gaps: topGaps, keyGap: keyFigureGap\(\)/);
    const items = needsStatementParagraphs(['SECTION C2 — ALL RACE GROUPS, BY INDICATOR', 'x', 'SECTION C3 — TREND OVER ALL YEARS (KEY FIGURE)', 'y']);
    expect(items.filter((i) => i.kind === 'heading').map((i) => i.text)).toEqual(['SECTION C2 — ALL RACE GROUPS, BY INDICATOR', 'SECTION C3 — TREND OVER ALL YEARS (KEY FIGURE)']);
  });

  test('the Excel and GeoJSON exports carry the WHOLE ranked list, not its first 8, and the all-races-all-years sheet', () => {
    const xlsx = src.slice(src.indexOf('function handleExportXlsx'), src.indexOf('async function handleExportDocx'));
    expect(xlsx).toMatch(/const dataRows = narrativeGaps/);
    expect(xlsx).not.toMatch(/const dataRows = topGaps/);
    expect(xlsx).toMatch(/ss:Name="All races and years"/);
    expect(xlsx).toMatch(/coverageRecords\(m, 20, false\)/);
    const geo = src.slice(src.indexOf('async function handleExportGeojson'), src.indexOf('// ============= Render'));
    expect(geo).toMatch(/features: narrativeGaps\.map/);
    expect(geo).toMatch(/race_year:/);
  });

  test('the page renders the all-races table under every Section C indicator', () => {
    expect(src).toMatch(/evidence=\{raceYear\}/);
    expect(src).toMatch(/<RaceYearDetails ind=\{findIndicatorFor\(evidence, gap\)\} loadFailure=\{evidence\.loadFailure\}( compositeTicked=\{compositeSelected\(builtRaces\)\})? \/>/);
  });
});

describe('Section C renders every race group and every year of a real ZIP (render, no mocks)', () => {
  const zip = rows('zcta', '68104');
  const state = rows('state', '31');
  const local = buildRaceYearMatrix({ rows: zip, referenceRows: state, domainOf, registry, scope: 'zip' });
  const statewide = buildRaceYearMatrix({ rows: state, domainOf, registry, scope: 'statewide' });
  const gaps = buildShardGaps({
    rows: zip, referenceRows: state, domains: ['economics', 'housing_infrastructure', 'education', 'health', 'health_insurance'], domainOf,
    primaryRaceKey: 'black', comparisonRaceKey: 'ne_state_avg', registry, scope: 'zip',
  }).slice(0, 4) as EquityGapItem[];

  test('every gap has a details block listing all its race groups and all its periods', () => {
    expect(gaps.length).toBeGreaterThan(0);
    const html = renderToStaticMarkup(
      <SectionCContent gaps={gaps} progLabel="CDBG" compLabel="Black/African American" builtRaces={['Black/African American', 'Nebraska State Average']} registry={registry} evidence={{ local, statewide }} />,
    );
    expect((html.match(/data-testid="gb-race-year"/g) ?? []).length).toBe(gaps.length);
    for (const g of gaps) {
      const ind = local.find((i) => i.indicator_id === g.indicator_id && i.label === g.label)!;
      for (const s of ind.races) expect(html).toContain(s.label);
      for (const p of ind.periods) expect(html).toContain(p.vintage);
    }
    expect(html).not.toMatch(/NaN|undefined|Infinity|\bnull\b/);
  });

  test('a figure from a legacy source file says no race-year detail exists', () => {
    const legacy = { ...gaps[0], indicator_id: 'legacy_only', registry_id: undefined, label: 'Legacy figure' } as EquityGapItem;
    const html = renderToStaticMarkup(
      <SectionCContent gaps={[legacy]} progLabel="CDBG" compLabel="x" builtRaces={['Black/African American', 'Nebraska State Average']} registry={registry} evidence={{ local, statewide }} />,
    );
    expect(html).toMatch(/gb-race-year-none/);
    expect(html).toMatch(/holds one target and one reference group for one year/);
  });

  test('a flagged cell is shown as a reason, never as a zero', () => {
    const ind = local.find((i) => raceTable(i)?.rows.some((r) => r.status !== 'published'))!;
    const html = renderToStaticMarkup(
      <SectionCContent gaps={[{ ...gaps[0], indicator_id: ind.indicator_id, registry_id: ind.indicator_id, label: ind.label }]} progLabel="x" compLabel="x" builtRaces={['Black/African American', 'Nebraska State Average']} registry={registry} evidence={{ local, statewide }} />,
    );
    expect(html).toMatch(/Not shown: /);
  });

  test('ticking more than two groups is reported, not silently ignored', () => {
    expect(unusedRaceSelections(['Nebraska State Average', 'Black/African American', 'Asian', 'Hispanic/Latino'])).toEqual(['Asian', 'Hispanic/Latino']);
    expect(unusedRaceSelections(['White', 'Black/African American', 'Asian'])).toEqual(['Asian']);
    expect(unusedRaceSelections(['Nebraska State Average', 'Black/African American'])).toEqual([]);
    const html = renderToStaticMarkup(
      <SectionCContent gaps={gaps} progLabel="x" compLabel="x" builtRaces={['Nebraska State Average', 'Black/African American', 'Asian']} registry={registry} evidence={{ local, statewide }} />,
    );
    expect(html).toMatch(/gb-unused-selection/);
  });
});

describe('load failures and export size (gb-coverage-4, gb-coverage-5)', () => {
  test('a failed registry or shard load is reported as a failed load, never as a legacy source file', () => {
    expect(src).toMatch(/loadFailure: 'the indicator registry could not be loaded'/);
    expect(src).toMatch(/figures file could not be loaded/);
    const gap = { indicator_id: 'x', label: 'X', domain: 'economics', black: 1, white: 1, rate_ratio: 1, unit: 'percent_0_100', vintage: 'ACS 2020–2024', scope: 'zip' } as EquityGapItem;
    const html = renderToStaticMarkup(
      <SectionCContent gaps={[gap]} progLabel="x" compLabel="x" builtRaces={['Black/African American', 'Nebraska State Average']} registry={registry} evidence={{ local: [], statewide: [], loadFailure: 'the ZIP code figures file could not be loaded' }} />,
    );
    expect(html).toMatch(/gb-race-year-failed/);
    expect(html).toMatch(/could not be loaded \(the ZIP code figures file could not be loaded\)/);
    expect(html).not.toMatch(/gb-race-year-none/);
  });

  test('the Excel file is assembled from Blob parts (rows in chunks), not one string', () => {
    const xlsx = src.slice(src.indexOf('function handleExportXlsx'), src.indexOf('async function handleExportDocx'));
    expect(xlsx).toMatch(/new Blob\(\[xmlHead, \.\.\.recChunks,/);
    expect(xlsx).toMatch(/i \+= 2000/);
    expect(xlsx).not.toMatch(/const recRows = records/);
  });

  test('reference_value is the value the ratio is against, also when the geography\'s own all-residents row is the reference', () => {
    const zip = rows('zcta', '68104');
    // no state rows at all: the geography's own all-residents row becomes the reference
    const m = buildRaceYearMatrix({ rows: zip, referenceRows: [], domainOf, registry, scope: 'zip' });
    const recs = coverageRecords(m, 20, false).filter((r) => r.rate_ratio != null);
    expect(recs.length).toBeGreaterThan(0);
    for (const r of recs) {
      expect(r.reference_value).not.toBeNull();
      expect(Math.abs((r.value as number) / (r.reference_value as number) - (r.rate_ratio as number))).toBeLessThan(1e-9 * Math.max(1, r.rate_ratio as number));
    }
  });
});
