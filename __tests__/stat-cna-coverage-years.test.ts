/**
 * stat-cna-coverage-years: for every CNA indicator (the 20 curated ones and the whole catalog, every domain and topic the shard carries) at
 * geographies of every level, every race group x every year from 2010 to the latest year of the series has an honest answer: a value, a flagged
 * (suppressed / not published / no residents) cell, or an explicit "not published" note. Nothing is a silent blank.
 * No reliability classification runs here (explainCell reads source-level facts only), so the test stays light.
 */
import fs from 'fs';
import path from 'path';
import { decodeShardAny } from '../lib/geo-shard-v2';
import type { GeoShard } from '../lib/geo-shard';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import { domainLabel } from '../lib/data-guards';
import { mergedShard } from './helpers/geo-shard-serve';
import {
  CNA_BINDINGS,
  CNA_RACE_GROUPS,
  TREND_FROM_YEAR,
  blocksForCurated,
  buildCoverage,
  catalogBlocks,
  explainCell,
  trendRows,
  yearCoverage,
  type CoverageRow,
} from '../lib/cna-coverage';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const registry = createRegistry(JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')) as IndicatorRegistry);
const GEOS = [
  ['state', '31'], ['county', '31055'], ['county', '31005'], ['county', '31109'], ['place', 'city_omaha'], ['place', 'city_alvo'],
  ['place', 'city_lincoln'], ['zcta', '68104'], ['zcta', '68801'], ['zcta', '68046'], ['tract', '31055000200'], ['tract', '31001965400'],
].filter(([l, i]) => fs.existsSync(path.join(DATA, 'geo_shards', l, `${i}.json`)));

describe.each(GEOS.map(([l, i]) => [`${l}/${i}`, l, i] as const))('2010 to latest: %s', (_n, level, id) => {
  const shard = mergedShard<GeoShard>(level, id); // core + parts
  const cna = buildCoverage(decodeShardAny(shard) as unknown as CoverageRow[], registry, { level });
  const all = [...Object.values(cna.entries)];

  it('every indicator x race group x year from 2010 to its latest year has a value, a flagged cell or a "not published" note', () => {
    const bad: string[] = [];
    let checked = 0;
    for (const cov of all) {
      const yc = yearCoverage(cov);
      if (!yc.annual || yc.last == null) continue;
      const races = [...new Set<string>([...CNA_RACE_GROUPS, ...cov.races])];
      for (let y = TREND_FROM_YEAR; y <= yc.last; y++) {
        for (const race of races) {
          const e = explainCell(cov, race, y);
          checked++;
          if (!e.note || e.note.length < 8) bad.push(`${cov.id}/${race}/${y}: empty explanation`);
          if (e.kind === 'year_not_published' && !yc.missing.some((m) => m.year === y)) bad.push(`${cov.id}/${y}: gap year not in yearCoverage`);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(checked).toBeGreaterThan(0);
  });

  it('the year matrix lists every year 2010 to latest: a series row or an explicit gap row, in order, none twice', () => {
    const bad: string[] = [];
    for (const cov of all) {
      const yc = yearCoverage(cov);
      if (!yc.annual || yc.last == null) continue;
      const rows = trendRows(cov, { includeGaps: true });
      const keys = rows.map((r) => r.yearKey);
      if (new Set(keys).size !== keys.length) bad.push(`${cov.id}: duplicate year rows`);
      for (let y = Math.max(TREND_FROM_YEAR, yc.first!); y <= yc.last; y++) if (!keys.includes(String(y))) bad.push(`${cov.id}: ${y} missing from the matrix`);
      for (let y = TREND_FROM_YEAR; y < yc.first!; y++) if (!keys.includes(String(y))) bad.push(`${cov.id}: ${y} (before the series starts) has no gap row`);
      for (const r of rows) if (r.gap && r.gap.length < 15) bad.push(`${cov.id}: weak gap text for ${r.yearKey}`);
      if (!yc.note) bad.push(`${cov.id}: no year note`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('every domain of the geography has a reader label (a new topic never shows a raw slug)', () => {
    const bad = [...new Set(all.map((c) => c.domain))].filter((d) => !domainLabel(d) || /_/.test(domainLabel(d)));
    expect(bad).toEqual([]);
  });
});

describe('year coverage on fixtures', () => {
  const rows = (years: number[]): CoverageRow[] => years.map((y) => ({ indicator_id: 'x', race_group: 'black', year: y, value: 5 }));
  const one = (years: number[]) => Object.values(buildCoverage(rows(years), null).entries)[0];

  it('a series that starts after 2010 says so for each earlier year', () => {
    const yc = yearCoverage(one([2015, 2016, 2017]));
    expect(yc.first).toBe(2015);
    expect(yc.missing.map((m) => m.year)).toEqual([2010, 2011, 2012, 2013, 2014]);
    expect(yc.missing[0].reason).toMatch(/series for this indicator starts in 2015/);
    expect(yc.note).toBe('Published 2015\u20132017 (3 years). Not published here: 2010\u20132014 (the series starts in 2015).');
  });
  it('an interior gap is named as a missing release', () => {
    const yc = yearCoverage(one([2010, 2011, 2013]));
    expect(yc.missing).toHaveLength(1);
    expect(yc.missing[0].year).toBe(2012);
    expect(yc.missing[0].reason).toMatch(/source release is missing or not staged/);
    expect(yc.note).toContain('Not published here: 2012');
  });
  it('a complete 2010-to-latest series says every year is present', () => {
    const yc = yearCoverage(one([2010, 2011, 2012, 2013]));
    expect(yc.missing).toEqual([]);
    expect(yc.note).toBe('Published 2010\u20132013 (4 years). Every year from 2010 to 2013 is present.');
  });
  it('pooled and undated series are described, not forced into a year grid', () => {
    const cov = Object.values(buildCoverage([{ indicator_id: 'x', race_group: 'black', year: '2002-2016', value: 5 }, { indicator_id: 'x', race_group: 'black', year: null, value: 6 }], null).entries)[0];
    const yc = yearCoverage(cov);
    expect(yc.annual).toBe(false);
    expect(yc.missing).toEqual([]);
    expect(yc.note).toMatch(/pooled period/);
  });
  it('explainCell separates value, withheld, group-not-in-year, group-not-carried and year-not-published', () => {
    const cov = Object.values(buildCoverage([
      { indicator_id: 'x', race_group: 'black', year: 2012, value: 5 },
      { indicator_id: 'x', race_group: 'black', year: 2013, value: 5, suppressed: true, suppression_reason: 'low_n' },
      { indicator_id: 'x', race_group: 'white', year: 2013, value: 3 },
    ], null).entries)[0];
    expect(explainCell(cov, 'black', 2012).kind).toBe('value');
    expect(explainCell(cov, 'black', 2013)).toEqual({ kind: 'withheld', note: 'sample too small to publish' });
    expect(explainCell(cov, 'white', 2012).kind).toBe('group_not_in_year');
    expect(explainCell(cov, 'asian', 2013).kind).toBe('group_not_carried');
    expect(explainCell(cov, 'black', 2011).kind).toBe('year_not_published');
  });
});

describe('curated indicators cover 2010 to latest at the state level', () => {
  it('each curated indicator reports its year range and gaps', () => {
    const shard = mergedShard<GeoShard>('state', '31');
    const cna = buildCoverage(decodeShardAny(shard) as unknown as CoverageRow[], registry, { level: 'state' });
    for (const k of Object.keys(CNA_BINDINGS)) {
      const { blocks } = blocksForCurated(cna, k);
      expect(blocks.length).toBeGreaterThan(0);
      for (const b of blocks) expect(yearCoverage(b).note.length).toBeGreaterThan(20);
    }
    expect(catalogBlocks(cna).length).toBeGreaterThan(500);
  });
});
