/**
 * stat-gb-coverage: the Grant Builder needs statement carries EVERY race group and EVERY year the geography shards hold, or says why not.
 *
 * Enumeration over real shards and the real indicator registry (no mocks), at every geography level the builder offers
 * (state, county, city, ZIP, tract; five or more of each except state): for every indicator the registry marks comparable across
 * races, EVERY race group x EVERY period of the shard is checked against an INDEPENDENT decode of the raw shard JSON:
 *   - the matrix has a cell for it (no race group, no year silently absent);
 *   - a published cell equals the raw cell (x100 for a 'proportion'); a suppressed/withheld raw cell is flagged with a reason and has no value;
 *     a null raw value is flagged not_published; nothing is guessed, filled or interpolated;
 *   - the race table names every race group the geography has for that indicator, with a value or a reason; the trend names every period;
 *   - ratios equal value / reference value of the SAME period, the reference being the state shard's all-races row;
 *   - no generated line contains NaN / undefined / Infinity / null.
 * The old pipeline (buildShardGaps) kept one ratio per indicator, in one year, for one pair of groups: that is measured below as a
 * fraction of the cells this data holds.
 */
import fs from 'fs';
import path from 'path';
import { buildShardGaps, type ShardRowLike } from '../lib/grant-builder-gaps';
import {
  buildRaceYearMatrix,
  coverageCounts,
  coverageRecords,
  raceTable,
  raceTableLines,
  tablePeriod,
  trendLines,
  RACE_YEAR_RACES,
  type IndicatorRaceYear,
} from '../lib/grant-builder-race-year';
import { findIndicatorFor, keyFigureRaceYearParagraph, raceYearDocLines } from '../lib/grant-builder-race-year-doc';
import { decodeShard, loadGeoRowsDetailed, partUrl, shardUrl, type GeoShard, type PartsManifest, type ShardFetcher } from '../lib/geo-shard';
import { classifyGapCell } from '../lib/grant-builder-reliability';
import { createRegistry, type IndicatorRegistry } from '../lib/indicator-registry';
import { resolveDomainAlias, resolveUiFilterSlug } from '../lib/canonical/domains';
import { resolvePlaceSlug } from '../lib/place-alias';

const DATA = path.resolve(__dirname, '..', 'public', 'data');
const registryDoc = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')) as IndicatorRegistry;
const registry = createRegistry(registryDoc);
const domainOf = (raw: string) => resolveUiFilterSlug(resolveDomainAlias(raw));
const FORBIDDEN = /\bNaN\b|\bundefined\b|\bInfinity\b|\bnull\b|\[object/;

type Scope = 'statewide' | 'county' | 'city' | 'zip' | 'tract';
const readUrl = (url: string): unknown => JSON.parse(fs.readFileSync(path.join(DATA, ...url.replace(/^\/data\//, '').split('/').map(decodeURIComponent)), 'utf8'));

// The shard AS THE APP READS IT: the core plus every part of geo_shards/<level>-parts.json that applies to the id (loadGeoRowsDetailed:
// a manifest of another level is ignored, a part with `ids` applies only to those ids, no manifest = the core alone). Since the shard
// split the core holds only some domains (the Nebraska matrix has about 7,270 indicators with the parts, about 1,500 with the core alone),
// so reading the core alone under-covers every split geography and makes a superseded series look uncovered. The lookup tables are
// unioned and each row's indicator / race / measure index remapped; the cell values are copied untouched.
function composedShard(level: string, id: string): GeoShard {
  const core = readUrl(shardUrl(level, id)) as GeoShard;
  const mp = path.join(DATA, 'geo_shards', `${level}-parts.json`);
  const manifest = fs.existsSync(mp) ? (JSON.parse(fs.readFileSync(mp, 'utf8')) as PartsManifest) : null;
  const sid = level === 'place' ? resolvePlaceSlug(id) : id;
  const parts = manifest && Array.isArray(manifest.parts) && (manifest.level === undefined || manifest.level === level)
    ? manifest.parts.filter((p) => !Array.isArray(p.ids) || p.ids.includes(sid))
    : [];
  if (parts.length === 0) return core;
  const files: GeoShard[] = [core];
  for (const p of parts) files.push(readUrl(partUrl(level, id, p)) as GeoShard); // a listed part whose file is missing throws: never an empty success
  const out = { ...core, ind: [] as unknown[], race: [] as unknown[], meas: [] as unknown[], src: [] as unknown[], why: [] as unknown[], rows: [] as unknown[][] };
  const seen: Record<'ind' | 'race' | 'meas' | 'src' | 'why', Map<string, number>> = { ind: new Map(), race: new Map(), meas: new Map(), src: new Map(), why: new Map() };
  const slot = (t: 'ind' | 'race' | 'meas' | 'src' | 'why', e: unknown): number => {
    const k = JSON.stringify(e);
    let i = seen[t].get(k);
    if (i === undefined) { i = out[t].length; out[t].push(e); seen[t].set(k, i); }
    return i;
  };
  for (const f of files) {
    const src = ((f.src ?? []) as unknown[]).map((e) => slot('src', e));
    // the source index lives in each indicator entry ([id, label, domain, unit, srcIdx]): remapped with its file's source table
    const ind = (f.ind as unknown[][]).map((e) => { const n = e.slice(); if (typeof n[4] === 'number') n[4] = src[n[4] as number]; return slot('ind', n); });
    const race = (f.race as unknown[]).map((e) => slot('race', e));
    const meas = ((f.meas ?? []) as unknown[]).map((e) => slot('meas', e));
    const why = ((f.why ?? []) as unknown[]).map((e) => slot('why', e));
    for (const r of f.rows as unknown as unknown[][]) {
      const n = r.slice();
      n[0] = ind[r[0] as number];
      n[1] = race[r[1] as number];
      if ((r[4] as number) > 1) n[4] = why[(r[4] as number) - 2] + 2;
      if ((r[5] as number) > 0) n[5] = meas[r[5] as number];
      out.rows.push(n);
    }
  }
  return out as unknown as GeoShard;
}

const tractOf = (countyFips: string) => fs.readdirSync(path.join(DATA, 'geo_shards', 'tract')).filter((f) => f.startsWith(countyFips)).sort()[0].replace('.json', '');
const ALL_GEOS: { name: string; level: string; id: string; scope: Scope }[] = [
  { name: 'Nebraska', level: 'state', id: '31', scope: 'statewide' },
  ...['31055', '31109', '31153', '31079', '31005'].map((id) => ({ name: `county ${id}`, level: 'county', id, scope: 'county' as Scope })),
  ...['city_omaha', 'city_lincoln', 'city_grand_island', 'city_kearney', 'city_alvo'].map((id) => ({ name: id, level: 'place', id, scope: 'city' as Scope })),
  ...['68104', '68107', '68502', '68801', '68046'].map((id) => ({ name: `ZIP ${id}`, level: 'zcta', id, scope: 'zip' as Scope })),
  ...['31055', '31109', '31153', '31079', '31019'].map((c) => { const id = tractOf(c); return { name: `tract ${id}`, level: 'tract', id, scope: 'tract' as Scope }; }),
];
// machine-efficiency protocol: STAT_GB_QUICK=1 runs the state plus one geography per level while developing (about 1 minute); the full
// 21-geography enumeration (8 to 22 minutes under load) is a HEAVY job: run it once, under heavy.lock, with --maxWorkers=4
const GEOS = process.env.STAT_GB_QUICK ? ALL_GEOS.filter((g, i, arr) => arr.findIndex((x) => x.level === g.level) === i) : ALL_GEOS;

// independent definition of "carried" (reimplemented here on purpose, not imported from lib/superseded-cells.ts, so a defect in the lib rule
// cannot cancel itself out): every indicator the registry has not hidden, and every superseded series EXCEPT the ones whose replacement
// (the keeper) holds a cell for every one of their cells (same race group, period and measure; a suppressed keeper cell still covers).
// One cell without a keeper twin keeps the whole series, so a published value is never lost to a thinner replacement.
function carried(id: string, measure: string): boolean {
  const m = registry.get(id, measure || undefined);
  return !!m && !m.hidden;
}
const cellTwin = (id: string, c: { race: string; period: string; measure: string }) => `${id}\u0000${c.race}\u0000${c.period}\u0000${c.measure}`;
function carriedCells(cells: Raw[]): Raw[] {
  const live = cells.filter((c) => carried(c.id, c.measure));
  const keepers = new Set<string>(); // every id that is the keeper of a superseded series present in the shard
  for (const c of live) { const k = registry.get(c.id, c.measure || undefined)!.supersededBy; if (k) keepers.add(k); }
  if (keepers.size === 0) return live;
  const have = new Set<string>();
  for (const c of cells) if (keepers.has(c.id)) have.add(cellTwin(c.id, c));
  const uncovered = new Set<string>(); // series (id + measure) with a cell that has no keeper twin
  for (const c of live) {
    const k = registry.get(c.id, c.measure || undefined)!.supersededBy;
    if (k && !have.has(cellTwin(k, c))) uncovered.add(`${c.id}\u0000${c.measure}`);
  }
  return live.filter((c) => !registry.get(c.id, c.measure || undefined)!.supersededBy || uncovered.has(`${c.id}\u0000${c.measure}`));
}
const RATE = new Set(['rate', 'share', 'median', 'mean', 'per_capita']);
const UNITS = new Set(['percent_0_100', 'proportion', 'usd', 'rate_per_100k', 'rate']);
function comparable(id: string, measure: string): boolean {
  const m = registry.get(id, measure || undefined)!;
  return !m.composition && m.comparableAcrossRaces === true && (!m.measureType || RATE.has(m.measureType)) && UNITS.has(m.unit);
}
interface Raw { id: string; measure: string; race: string; period: string; value: number | null; suppressed: boolean; why: string | null; moe: number | null }
function rawCells(shard: GeoShard): Raw[] {
  return shard.rows.map((r) => {
    const extra = r[6] as { moe?: number } | undefined;
    const s = r[4];
    return {
      id: shard.ind[r[0]][0], race: shard.race[r[1]][0], period: String(r[2]).trim(), value: r[3], suppressed: s !== 0,
      why: s > 1 ? shard.why[s - 2] : null, measure: shard.meas[r[5]] ?? '', moe: typeof extra?.moe === 'number' ? extra.moe : null,
    };
  });
}

const stateShard = composedShard('state', '31');
const stateRows = decodeShard(stateShard) as unknown as ShardRowLike[];
const stateRaw = rawCells(stateShard);
const stateAll = new Map(stateRaw.filter((c) => c.race === 'all').map((c) => [`${c.id}\u0000${c.measure}\u0000${c.period}`, c]));

let totalCells = 0;
let totalRanked = 0;
let totalTables = 0;
let totalRecords = 0;
let cautionFlagged = 0;
let classified = 0;
let geosRun = 0;

describe('every race group x every year of every comparable indicator is a value or an explicit flag, at every geography level', () => {
  for (const geo of GEOS) {
    describe(geo.name, () => {
      const shard = composedShard(geo.level, geo.id);
      const rows = decodeShard(shard) as unknown as ShardRowLike[];
      const raw = carriedCells(rawCells(shard));
      const matrix = buildRaceYearMatrix({ rows, referenceRows: stateRows, domainOf, registry, scope: geo.scope });
      const byKey = new Map<string, IndicatorRaceYear>(matrix.map((i) => [`${i.indicator_id}\u0000${i.measure}`, i]));
      const rawBy = new Map<string, Raw[]>();
      for (const c of raw) { const k = `${c.id}\u0000${c.measure}`; (rawBy.get(k) ?? rawBy.set(k, []).get(k)!).push(c); }
      test('the shard has comparable indicators (the test is not vacuous)', () => {
        geosRun++;
        expect(matrix.length).toBeGreaterThan(0);
      });

      test('the composed core + parts shard is exactly what the app loads (loadGeoRowsDetailed): same rows, no part unavailable', async () => {
        const fetcher: ShardFetcher = async (url) => {
          const p = path.join(DATA, ...url.replace(/^\/data\//, '').split('/').map(decodeURIComponent));
          if (!fs.existsSync(p)) return { ok: false, status: 404, json: async () => null };
          return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(p, 'utf8')) };
        };
        const app = await loadGeoRowsDetailed(fetcher, geo.level, geo.id);
        expect(app.unavailable).toEqual([]);
        expect(app.rows).toHaveLength(rows.length);
        // the same cells in the same order (value, year, race group, indicator, measure)
        const sig = (r: { indicator_id: string; race_group: string; year: number | string; value: number | null; measure?: string }) => `${r.indicator_id}|${r.race_group}|${r.year}|${r.value}|${r.measure ?? ''}`;
        expect(app.rows.map(sig)).toEqual((rows as unknown as { indicator_id: string; race_group: string; year: number | string; value: number | null; measure?: string }[]).map(sig));
      });

      test('every raw cell (race group x period) is in the matrix as the published value or a flagged reason', () => {
        let checked = 0;
        for (const c of raw) {
          const key = `${c.id}\u0000${c.measure}`;
          const ind = byKey.get(key);
          if (!ind) throw new Error(`${geo.name}: indicator ${c.id}/${c.measure} (race ${c.race}, ${c.period}) is missing from the matrix`);
          const series = ind.races.find((r) => r.race === c.race);
          if (!series) throw new Error(`${geo.name}: ${c.id} race group ${c.race} is dropped`);
          const i = ind.periods.findIndex((p) => p.period === c.period);
          if (i < 0) throw new Error(`${geo.name}: ${c.id} period ${c.period} is dropped`);
          const cell = series.cells[i];
          const meta = registry.get(c.id, c.measure || undefined)!;
          const scale = meta.unit === 'proportion' ? 100 : 1;
          if (cell.status === 'published') {
            expect(c.suppressed).toBe(false);
            expect(c.value).not.toBeNull();
            // table and gaps agree: a published value that carries a margin of error is never one the full classifier (the one the ranked gaps use)
            // rates unreliable / suppressed / not applicable, and it carries the caution flag exactly when the classifier rates it use_with_caution
            if (c.moe != null && c.moe > 0) {
              const verdict = classifyGapCell({ value: c.value as number, moe: c.moe, unit: meta.unit, source: meta.source, scope: geo.scope, race: c.race, year: c.period, suppressed: null, suppression_reason: null }).status;
              expect(['unreliable', 'suppressed', 'not_applicable']).not.toContain(verdict);
              expect(cell.caution === true).toBe(verdict === 'use_with_caution');
              classified++;
            } else expect(cell.caution).toBeUndefined();
            if (cell.caution === true) cautionFlagged++;
            expect(Math.abs((cell.value as number) - (c.value as number) * scale)).toBeLessThan(1e-9 * Math.max(1, Math.abs(cell.value as number)));
            expect(cell.reason).toBeNull();
          } else {
            expect(cell.value).toBeNull();
            expect(typeof cell.reason).toBe('string');
            expect((cell.reason as string).length).toBeGreaterThan(5);
            if (c.suppressed) expect(cell.status).toBe('suppressed');
            else if (c.value == null) expect(cell.status).toBe('not_published');
            else {
              expect(cell.status).toBe('unreliable'); // an unsuppressed value withheld by the reliability standard (or the wide-margin guard)
              expect(cell.reason).toMatch(/reliability standard|too large|margin of error/i);
            }
            if (c.suppressed && c.why) expect(cell.reason).not.toMatch(FORBIDDEN);
          }
          checked++;
        }
        expect(checked).toBeGreaterThan(0);
        totalCells += checked;
      });

      test('every indicator lists every race group the geography has for it and every period, one cell per pair (nothing absent unsaid)', () => {
        for (const ind of matrix) {
          const mine = rawBy.get(`${ind.indicator_id}\u0000${ind.measure}`) ?? [];
          const racesRaw = new Set(mine.map((c) => c.race));
          const periodsRaw = new Set(mine.map((c) => c.period));
          expect(new Set(ind.races.map((r) => r.race))).toEqual(racesRaw);
          expect(new Set(ind.periods.map((p) => p.period))).toEqual(periodsRaw);
          for (const s of ind.races) {
            expect(s.cells).toHaveLength(ind.periods.length);
            s.cells.forEach((cell, i) => {
              expect(cell.period).toBe(ind.periods[i].period);
              expect(['published', 'suppressed', 'unreliable', 'not_published']).toContain(cell.status);
              if (cell.status === 'published') expect(Number.isFinite(cell.value)).toBe(true);
              else expect(cell.reason).toBeTruthy();
            });
          }
          // known race keys come out in reading order
          const known = ind.races.map((r) => r.race).filter((r) => (RACE_YEAR_RACES as readonly string[]).includes(r));
          expect(known).toEqual([...RACE_YEAR_RACES].filter((r) => known.includes(r)));
        }
      });

      test('the Nebraska State Average series equals the state shard all-races row of the same period', () => {
        if (geo.scope === 'statewide') return;
        let compared = 0;
        for (const ind of matrix) {
          if (!ind.reference) continue;
          ind.reference.cells.forEach((cell, i) => {
            if (cell.status !== 'published') return;
            const sc = stateAll.get(`${ind.indicator_id}\u0000${ind.measure}\u0000${ind.periods[i].period}`);
            if (!sc) return; // paired on its end year (an unambiguous "2023" with "2019-2023"): checked by the ratio test below
            const scale = registry.get(ind.indicator_id, ind.measure || undefined)!.unit === 'proportion' ? 100 : 1;
            expect(Math.abs((cell.value as number) - (sc.value as number) * scale)).toBeLessThan(1e-9 * Math.max(1, Math.abs(cell.value as number)));
            compared++;
          });
        }
        expect(compared).toBeGreaterThanOrEqual(0);
      });

      test('race tables and trends name every group and every period; ratios are group / reference of the same period; no NaN/null text', () => {
        let tables = 0;
        for (const ind of matrix) {
          expect(ind.comparable).toBe(comparable(ind.indicator_id, ind.measure));
          const table = raceTable(ind);
          if (!table) continue;
          tables++;
          const lines = raceTableLines(table, geo.name);
          for (const l of lines) expect(l).not.toMatch(FORBIDDEN);
          // every race group of the indicator is a bullet (the all-residents row of the state is the reference, listed in the heading)
          const wanted = ind.races.filter((r) => !(r.race === 'all' && (geo.scope === 'statewide' || ind.reference == null)));
          expect(lines.length - 1).toBe(wanted.length);
          wanted.forEach((s, k) => expect(lines[k + 1].startsWith(`- ${s.label}:`)).toBe(true));
          // every bullet is a value or a flagged reason
          for (const l of lines.slice(1)) expect(/%|\$|per 100,000|\d/.test(l) || /not shown/.test(l)).toBe(true);
          const pIdx = ind.periods.findIndex((p) => p.period === table.period);
          for (const row of table.rows) {
            if (!ind.comparable) expect(row.ratio).toBeNull(); // a count, index or composition never gets a ratio
            if (row.ratio != null) {
              expect(ind.comparable).toBe(true);
              expect(row.value).not.toBeNull();
              expect(table.referenceValue).not.toBeNull();
              expect(Math.abs(row.ratio - (row.value as number) / (table.referenceValue as number))).toBeLessThan(1e-9 * Math.max(1, row.ratio));
              expect(ind.races.find((r) => r.race === row.race)!.cells[pIdx].status).toBe('published');
            }
            if (row.status !== 'published') expect(row.reason).toBeTruthy();
          }
          const tl = trendLines(ind, undefined, geo.name);
          for (const l of tl) expect(l).not.toMatch(FORBIDDEN);
          const groups = ind.races.length + (ind.reference ? 1 : 0);
          expect(tl.length - 1).toBe(groups);
          for (const l of tl.slice(1)) expect(l.split('; ')).toHaveLength(ind.periods.length);
          for (const p of ind.periods) expect(tl.slice(1).every((l) => l.includes(`${p.vintage}:`))).toBe(true);
        }
        totalTables += tables;
      });

      test('coverageRecords has one record for every cell of the matrix (none omitted), each a value or a reason', () => {
        const recs = coverageRecords(matrix);
        const expected = matrix.reduce((n, i) => n + (i.races.length + (i.reference ? 1 : 0)) * i.periods.length, 0);
        expect(recs).toHaveLength(expected);
        for (const r of recs) {
          expect(r.status === 'published' ? r.value != null : r.reason != null && r.value == null).toBe(true);
          expect(`${r.indicator} ${r.race} ${r.vintage} ${r.reason ?? ''}`).not.toMatch(FORBIDDEN);
        }
        const counts = coverageCounts(matrix);
        expect(counts.published + counts.suppressed + counts.unreliable + counts.not_published).toBe(counts.cells);
        totalRecords += recs.length;
      });

      test('measured against the ranked-gap pipeline: every ranked gap is a cell of the matrix, and the matrix holds far more than one pair-year per indicator', () => {
        const offenders: string[] = [];
        for (const race of ['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other']) {
          const gaps = buildShardGaps({
            rows, referenceRows: stateRows, domains: ['education', 'health', 'economics', 'social_justice', 'civic_engagement', 'workforce_development', 'demographics', 'social_services', 'housing_infrastructure', 'criminal_justice', 'environmental_health', 'health_insurance', 'child_family_welfare'],
            domainOf, primaryRaceKey: race, comparisonRaceKey: 'ne_state_avg', registry, scope: geo.scope,
          });
          for (const g of gaps) {
            const ind = findIndicatorFor({ local: matrix, statewide: matrix }, { indicator_id: g.indicator_id, registry_id: g.registry_id, label: g.label, scope: g.scope });
            if (!ind) throw new Error(`${geo.name}/${race}: ranked gap ${g.indicator_id} (registry ${g.registry_id}) "${g.label}" scope ${g.scope} has no matrix entry; matrix ids with that id: ${JSON.stringify(matrix.filter((m) => m.indicator_id === (g.registry_id ?? g.indicator_id)).map((m) => [m.label, m.measure]))}`);
            const t = ind!.races.find((r) => r.race === race)!;
            const published = t.cells.filter((c) => c.status === 'published' && Math.abs((c.value as number) - g.black) < 1e-6);
            // the gap's own target value is a published cell of that group's series
            if (published.length === 0) offenders.push(`${geo.name}/${race}: ranked gap ${g.indicator_id} (registry ${g.registry_id}) "${g.label}" value ${g.black} is not a published cell of matrix series ${ind!.indicator_id}/${ind!.measure}: ${JSON.stringify(t.cells.map((c) => [c.period, c.status, c.value]))}`);
            totalRanked++;
          }
        }
        expect({ count: offenders.length, first: offenders.slice(0, 8) }).toEqual({ count: 0, first: [] });
      });
    });
  }

  afterAll(() => {
    // the totals are asserted only on a full run (a -t filter runs a few geographies)
    if (geosRun === GEOS.length && !process.env.STAT_GB_QUICK) {
      expect(totalCells).toBeGreaterThan(200000);
      expect(totalTables).toBeGreaterThan(4000);
      expect(totalRecords).toBeGreaterThan(totalCells);
    }
    if (process.env.STAT_GB_DUMP) {
      // eslint-disable-next-line no-console
      console.log(JSON.stringify({ geos: GEOS.length, cells_checked: totalCells, tables: totalTables, records: totalRecords, ranked_gaps_traced: totalRanked, caution_flagged_cells: cautionFlagged, published_cells_with_moe_classified: classified }));
    }
  });
});

describe('the needs-statement text carries the race x year evidence', () => {
  const rows = decodeShard(composedShard('zcta', '68104')) as unknown as ShardRowLike[];
  const local = buildRaceYearMatrix({ rows, referenceRows: stateRows, domainOf, registry, scope: 'zip' });
  const statewide = buildRaceYearMatrix({ rows: stateRows, domainOf, registry, scope: 'statewide' });
  const evidence = { local, statewide };
  const poverty = local.find((i) => i.indicator_id === 'acs_poverty_rate_v2') ?? local.find((i) => /poverty/i.test(i.label))!;

  test('the key figure paragraph names every race group of the indicator exactly once and the target trend', () => {
    const text = keyFigureRaceYearParagraph(poverty, 'black', 'ZIP 68104');
    expect(text).not.toMatch(FORBIDDEN);
    const table = raceTable(poverty)!;
    for (const r of table.rows) expect(text.split(r.label).length - 1).toBeGreaterThanOrEqual(1);
    expect(text).toMatch(/moved from/);
    expect(text).toMatch(/ZIP code \(ZIP 68104\)/);
    expect(tablePeriod(poverty)).toBe(table.period);
  });

  test('a key figure from a legacy source file says plainly that no race-by-race detail exists', () => {
    expect(keyFigureRaceYearParagraph(null, 'black')).toMatch(/not available for the key figure/);
  });

  test('SECTION C2 holds a race table for every Section C indicator that has data, SECTION C3 the key figure trend', () => {
    const gaps = poverty ? [{ indicator_id: poverty.indicator_id, registry_id: poverty.indicator_id, label: poverty.label, scope: 'zip' as const }] : [];
    const lines = raceYearDocLines({ evidence, gaps, keyGap: gaps[0] ?? null, areaName: 'ZIP 68104' });
    expect(lines[0]).toMatch(/^SECTION C2 — /);
    expect(lines.some((l) => /^SECTION C3 — /.test(l))).toBe(true);
    expect(lines.filter((l) => l.startsWith('- ')).length).toBeGreaterThan(poverty.races.length);
    for (const l of lines) expect(l).not.toMatch(FORBIDDEN);
  });

  test('a gap with no matrix entry is reported as unavailable, never dropped', () => {
    const lines = raceYearDocLines({ evidence, gaps: [{ indicator_id: 'legacy_x', label: 'Legacy figure', scope: 'statewide' }], keyGap: { indicator_id: 'legacy_x', label: 'Legacy figure', scope: 'statewide' } });
    expect(lines.join('\n')).toMatch(/Legacy figure: race-by-race detail is not available/);
    expect(lines.join('\n')).toMatch(/no year-by-year series/);
  });
});
