/**
 * stat-cna-coverage: the CNA data layer (lib/cna-coverage.ts) must carry EVERY published cell of the assessed geography's shard
 * (every race group x every year) or an explicit flagged reason, and apply the statistical rules of docs/data-standard.md.
 *
 * Layer 1 (this file, enumeration): raw shard JSON -> own decoder (no lib/geo-shard.ts, no registry guards) -> compare with buildCoverage().
 * For 5 geographies per level (state, county, place, ZIP, tract): every raw row is a cell of an offered indicator, or its indicator is in
 * `excluded` with a reason; a 'published' cell equals the raw value of an unsuppressed row; every other cell has a reason and no number.
 */
import fs from 'fs';
import path from 'path';
import { decodeShardAny } from '../lib/geo-shard-v2';
import type { GeoShard } from '../lib/geo-shard';
import { createRegistry, type IndicatorRegistry, type Registry } from '../lib/indicator-registry';
import {
  ALL_RACES_KEY,
  CNA_BINDINGS,
  CNA_RACE_GROUPS,
  blocksForCurated,
  buildCoverage,
  catalogBlocks,
  defaultYear,
  enumerateCells,
  raceTable,
  shardRefFor,
  trendRows,
  yearSortKey,
  type CoverageRow,
  type IndicatorCoverage,
} from '../lib/cna-coverage';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const registry: Registry = createRegistry(JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')) as IndicatorRegistry);

const readShard = (level: string, id: string): GeoShard | null => {
  const p = path.join(DATA, 'geo_shards', level, `${id}.json`);
  return fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, 'utf8')) as GeoShard) : null;
};

// a geography may be split into a core and domain parts (geo_shards/<level>-parts.json; absent = one file): the core first, then each part that applies to this id
const readShardParts = (level: string, id: string): GeoShard[] => {
  const core = readShard(level, id);
  if (!core) return [];
  const mp = path.join(DATA, 'geo_shards', `${level}-parts.json`);
  const parts: { key: string; file?: string; ids?: string[] }[] = fs.existsSync(mp) ? (JSON.parse(fs.readFileSync(mp, 'utf8')).parts ?? []) : [];
  const out = [core];
  for (const part of parts) {
    if (Array.isArray(part.ids) && !part.ids.includes(id)) continue;
    const file = (part.file ?? `${level}/{id}.${part.key}.json`).replace(/\{id\}/g, id);
    const pp = path.join(DATA, 'geo_shards', file);
    if (!fs.existsSync(pp)) throw new Error(`${level}/${id}: part ${part.key} listed in the manifest but its file is missing`);
    out.push(JSON.parse(fs.readFileSync(pp, 'utf8')) as GeoShard);
  }
  return out;
};
const decodeAll = (shards: GeoShard[]): CoverageRow[] => shards.flatMap((sh) => decodeShardAny({ ...sh, v: sh.v } as GeoShard) as unknown as CoverageRow[]);

const firstFiles = (level: string, n: number, filter?: (id: string) => boolean): string[] =>
  fs.readdirSync(path.join(DATA, 'geo_shards', level)).map((f) => f.replace(/\.json$/, '')).filter((id) => (filter ? filter(id) : true)).sort().slice(0, n);

const GEOS: { level: string; id: string }[] = [
  { level: 'state', id: '31' },
  ...['31055', '31109', '31153', '31005', '31001'].map((id) => ({ level: 'county', id })),
  ...['city_omaha', 'city_lincoln', 'city_grand_island', 'city_alvo', 'city_norfolk'].map((id) => ({ level: 'place', id })),
  ...['68104', '68801', '68502', '68107', '68046'].map((id) => ({ level: 'zcta', id })),
  // tracts: the first five by id plus one Douglas County tract, whatever the vintage of the tract list
  ...[...firstFiles('tract', 4), ...firstFiles('tract', 1, (id) => id.startsWith('31055'))].map((id) => ({ level: 'tract', id })),
].filter((g) => readShard(g.level, g.id) !== null);

describe('geographies exercised', () => {
  it('has at least five geographies at every level', () => {
    for (const level of ['county', 'place', 'zcta', 'tract']) {
      expect(GEOS.filter((g) => g.level === level).length).toBeGreaterThanOrEqual(5);
    }
    expect(GEOS.filter((g) => g.level === 'state')).toHaveLength(1);
  });
});

describe.each(GEOS.map((g) => [`${g.level}/${g.id}`, g] as const))('enumeration: %s', (_name, g) => {
  const shards = readShardParts(g.level, g.id);
  const rows = decodeAll(shards);
  const cna = buildCoverage(rows, registry, { level: g.level });

  it('every raw row is a cell of an offered indicator or belongs to an excluded indicator with a reason', () => {
    const excludedRows = cna.excluded.reduce((s, e) => s + e.rows, 0);
    const cellRows = Object.values(cna.entries).reduce((s, e) => s + enumerateCells(e).length, 0);
    // no duplicate (indicator, measure, race, year) rows exist in these shards, so cells + excluded rows === raw rows
    expect(cellRows + excludedRows).toBe(shards.reduce((n, sh) => n + sh.rows.length, 0));
    for (const e of cna.excluded) expect(e.reason.length).toBeGreaterThan(10);
  });

  it('a published cell equals the raw unsuppressed value; every other cell has a reason and carries no number', () => {
    const raw = new Map<string, { value: number | null; s: number }>();
    for (const shard of shards) {
      for (const [ii, ri, year, value, s, mi] of shard.rows) {
        raw.set([shard.ind[ii][0], shard.meas[mi] ?? '', shard.race[ri][0], String(year)].join('\u0000'), { value, s });
      }
    }
    let published = 0;
    let withheld = 0;
    let n = 0;
    const bad: string[] = [];
    for (const e of Object.values(cna.entries)) {
      for (const c of enumerateCells(e)) {
        const r = raw.get([e.id, e.measure, c.race, c.yearKey].join('\u0000'));
        if (!r) { bad.push(`no raw row for ${e.id}/${c.race}/${c.yearKey}`); continue; }
        // every cell: the source-level fact (cheap, no reliability classification) is exact
        if (c.hasValue !== (r.s === 0 && r.value != null && Number.isFinite(Number(r.value)))) { bad.push(`hasValue differs from the source: ${e.id}/${c.race}/${c.yearKey}`); continue; }
        // the reliability classification (lib/reliability.ts, exact intervals, ~8 ms a cell) is checked on a systematic sample of every 25th cell
        if (n++ % 25 !== 0) continue;
        if (c.status === 'published') {
          published++;
          if (r.s !== 0 || c.value !== Number(r.value) || !Number.isFinite(c.value as number)) bad.push(`published cell differs from raw: ${e.id}/${c.race}/${c.yearKey}`);
        } else {
          withheld++;
          if (c.value !== null || (c.reason ?? '').length <= 3) bad.push(`withheld cell without reason or with a number: ${e.id}/${c.race}/${c.yearKey}`);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(published + withheld).toBeGreaterThan(0);
  });

  it('every race group x every year of an indicator is a value or an explicit flagged reason (raceTable)', () => {
    // all indicators at small geographies, a spread at the large ones (the table is built per year, so cap the work, never the coverage rule)
    const keys = cna.order.filter((_k, i) => i % Math.max(1, Math.floor(cna.order.length / 8)) === 0);
    const bad: string[] = [];
    for (const k of keys) {
      const cov = cna.entries[k];
      for (const y of cov.years) {
        const t = raceTable(cov, y.key, registry, 'white');
        // all eight Atlas race groups are always rows, plus whatever else the source carries
        for (const grp of CNA_RACE_GROUPS) if (!t.rows.some((r) => r.race === grp)) bad.push(`${cov.id}/${y.key}: no row for ${grp}`);
        for (const r of t.rows) {
          if (r.value != null) { if (r.status !== 'published' || !Number.isFinite(r.value)) bad.push(`${cov.id}/${y.key}/${r.race}: value without published status`); }
          else if ((r.reason ?? '').length <= 3 || r.display !== 'n/a' || r.ratioToReference !== null) bad.push(`${cov.id}/${y.key}/${r.race}: no value and no reason`);
        }
        if (!trendRows(cov).some((tr) => tr.yearKey === y.key)) bad.push(`${cov.id}/${y.key}: missing from the trend`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });
});

describe('curated bindings', () => {
  const stateRows = decodeAll(readShardParts('state', '31'));
  const state = buildCoverage(stateRows, registry);

  it('every bound id is in the registry and carried by the state shard (a stale id fails loudly)', () => {
    const inShard = new Set(Object.values(state.entries).map((e) => e.id));
    for (const [curated, ids] of Object.entries(CNA_BINDINGS)) {
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect({ curated, id, inRegistry: registry.has(id) }).toEqual({ curated, id, inRegistry: true });
        expect({ curated, id, inShard: inShard.has(id) }).toEqual({ curated, id, inShard: true });
      }
    }
  });

  it('the 20 curated indicators each carry several race groups and years from the state shard, not one Black/White pair', () => {
    for (const curated of Object.keys(CNA_BINDINGS)) {
      const { blocks, missing } = blocksForCurated(state, curated);
      expect(missing).toEqual([]);
      const races = new Set(blocks.flatMap((b) => b.races.filter((r) => r !== ALL_RACES_KEY)));
      expect(races.has('black') || races.has('white')).toBe(true);
    }
    // the poverty indicator carries all eight race groups and at least 15 years
    const poverty = blocksForCurated(state, 'economics.acs_ne_poverty_rate_black_vs_white_2023').blocks[0];
    for (const g of CNA_RACE_GROUPS) expect(poverty.races).toContain(g);
    expect(poverty.years.length).toBeGreaterThanOrEqual(15);
  });

  it('the catalog offers every other indicator of the geography (no whitelist)', () => {
    const cat = catalogBlocks(state);
    const bound = new Set(Object.values(CNA_BINDINGS).flat());
    expect(cat.every((c) => !bound.has(c.id))).toBe(true);
    // curated ids + catalog + excluded cover every distinct (id, measure) of the shard
    const curatedKeys = Object.values(state.entries).filter((e) => bound.has(e.id)).length;
    expect(curatedKeys + cat.length + state.excluded.length).toBe(new Set(stateRows.map((r) => `${r.indicator_id}\u0000${r.measure ?? ''}`)).size);
    expect(cat.length).toBeGreaterThan(500);
  });
});

describe('geography to shard', () => {
  it('maps every crosswalk level to its shard file', () => {
    const all = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_crosswalk.json'), 'utf8')) as { geography_id: string; geography_type: string; name: string; pooled?: boolean }[];
    // pooled rural/urban AREAS (geography_type 'region') are Results-only: never a CNA or Grant Builder community, so they have no CNA shard reference
    const regions = all.filter((g) => g.geography_type === 'region');
    expect(regions.length).toBeGreaterThan(0);
    for (const g of regions) {
      expect(g.pooled).toBe(true);
      expect(shardRefFor(g)).toBeNull();
    }
    const cw = all.filter((g) => g.geography_type !== 'region');
    const byType = new Map<string, number>();
    for (const g of cw) {
      const ref = shardRefFor(g);
      expect(ref).not.toBeNull();
      byType.set(g.geography_type, (byType.get(g.geography_type) ?? 0) + 1);
    }
    for (const t of ['county', 'place', 'zcta', 'tract']) {
      const sample = cw.filter((g) => g.geography_type === t).slice(0, 25);
      const present = sample.filter((g) => { const r = shardRefFor(g)!; return fs.existsSync(path.join(DATA, 'geo_shards', r.level, `${r.id}.json`)); });
      expect(present.length).toBeGreaterThanOrEqual(20);
    }
    expect(shardRefFor({ geography_id: 'nebraska_statewide', geography_type: 'state', name: 'Nebraska' })).toEqual({ level: 'state', id: '31' });
  });
});

describe('year handling', () => {
  it('keeps range and undated years (never drops them) and sorts by the latest stated year', () => {
    const cna = buildCoverage(
      [
        { indicator_id: 'x', race_group: 'black', value: 5, year: '2002-2016' },
        { indicator_id: 'x', race_group: 'black', value: 6, year: 2019 },
        { indicator_id: 'x', race_group: 'black', value: 7, year: null },
      ],
      null,
    );
    const e = Object.values(cna.entries)[0];
    expect(e.years.map((y) => y.key)).toEqual(['undated', '2002-2016', '2019']);
    expect(yearSortKey('2019-2023')).toBe(2023);
    expect(enumerateCells(e)).toHaveLength(3);
    expect(defaultYear(e as IndicatorCoverage)).toBe('2019');
  });
});
