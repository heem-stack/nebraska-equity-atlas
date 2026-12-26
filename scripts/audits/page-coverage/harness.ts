/**
 * page-coverage harness (topic-page-coverage session, Phase 1, 2026-12-23).
 *
 * Makes "100 percent data coverage on all pages" measurable. For every page type it computes what EXISTS in the data
 * (every geo shard under public/data/geo_shards, indicator_registry.json, downloads_meta.json, ...) and what the REAL page
 * code paths SHOW (lib/seo-geo, lib/compare-data buildCatalog, lib/domain-chips, lib/data-guards, lib/analyze-geo-shard,
 * app/sitemap, components/analyze-client TOOLS, components/search-sidebar GEO_TYPES, ...), and emits a gap ledger.
 *
 * Read-only: reads public/data and the repo, writes nothing (the CLI writes the reports). Definitions of "100 percent" per page
 * type are in PAGE_TYPES below and in fix-reports/page-coverage.md.
 */
import fs from 'fs';
import path from 'path';
import { createRegistry, type Registry } from '../../../lib/indicator-registry';
import { decodeShard as decodeV1Shard } from '../../../lib/geo-shard';
import { placesFromCrosswalk } from '../../../lib/analyze-places';

import { buildCatalog, normalizeRaceGroup, RACE_ORDER, COMPARE_LEVELS, type CompareLevel } from '../../../lib/compare-data';
import { domainChips } from '../../../lib/domain-chips';
import { indicatorCount } from '../../../lib/data-guards';
import { LOCAL_SERIES } from '../../../lib/analyze-geo-shard';
import {
  MEASURES, POPULATION_MEASURE, TABLE_ROWS, getAllGeos, getCell, getCounties, getCities, getZips, geoShardTable, passesQualityGate,
  readShardTable, MIN_DISPLAY_POPULATION, usableValue,
} from '../../../lib/seo-geo';
import sitemap from '../../../app/sitemap';

export type Level = 'state' | 'county' | 'place' | 'zcta' | 'tract';
export const LEVELS: Level[] = ['state', 'county', 'place', 'zcta', 'tract'];

/** page type -> what 100 percent means (written into the report) */
export const PAGE_TYPES: Record<string, string> = {
  sitemap: 'every sitemap URL resolves to an existing page file or geography; the sitemap count equals the page count',
  seo_geo: 'every county has a page; every place/ZIP that passes the documented quality gate has a page; every shard value of the six page measures for a visible race group is shown, or hidden for a documented policy reason',
  results: 'every geography in the crosswalk or shard index resolves to a shard; every shard indicator with a published value reaches the page (no silent drops); the page-claimed indicator count equals the data',
  compare: 'every registry indicator with shard rows at a level is selectable in the Compare picker at that level; unavailable ones are named',
  downloads: 'every registry indicator is in downloads_meta with the same level coverage as the shards; every file the catalog names exists; row totals equal the data',
  analyze: 'every registry indicator is reachable from an Analyze tool or is listed as reachable only through Results/Compare; every Analyze domain page lists at least one tool',
  search: 'every geography level has a Search geography type; every canonical domain has a chip whose count equals the registry; every race group in the data has a filter option',
  home: 'headline counts equal the registry and the data',
  race_labels: 'every race key present in a shard maps to a canonical group with the right label',
  grant_cna: 'see stat-coverage-harness (gb-coverage, cna-coverage sessions): every shard cell carried or excluded with a reason',
};

export interface Gap {
  page_type: string; page: string; geography_level: string; geography_id: string; domain: string; indicator: string; race: string; year: string;
  exists_in_data: number; shown_on_page: number; reason: string; klass: string; owner: string; detail?: string;
}

/** stable identity of a gap (counts inside the reason text may change); only WRONG and NOT_WIRED gaps are gated */
export const gapKey = (g: Gap): string => [g.page_type, g.page, g.geography_level, g.geography_id, g.domain, g.page_type === 'analyze' ? '' : g.indicator].join('|');
export const GATED = new Set(['WRONG', 'NOT_WIRED']);
export interface Metric { key: string; value: number; of?: number; higherIsBetter: boolean; note?: string }

export interface Data {
  root: string; reg: Registry; regDoc: { indicators: Record<string, any> };
  crosswalk: Array<{ geography_id: string; geography_type: string; name: string }>;
  shardIndex: { levels: Record<string, Record<string, unknown>> };
  downloads: any; analyzeOptions: any; toolsConfig: any; canonicalExt: any[]; home: any;
}

const J = (root: string, f: string) => JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', f), 'utf8'));

export function openData(root: string): Data {
  const regDoc = J(root, 'indicator_registry.json');
  return {
    root, regDoc, reg: createRegistry(regDoc), crosswalk: J(root, 'geo_crosswalk.json'), shardIndex: J(root, 'geo_shards/index.json'),
    downloads: J(root, 'downloads_meta.json'), analyzeOptions: J(root, 'analyze_indicator_options.json'), toolsConfig: J(root, 'analyze_tools_config.json'),
    canonicalExt: J(root, 'canonical_extended_allrace.json'), home: J(root, 'home_stats.json'),
  };
}

// ─── shard scan ────────────────────────────────────────────────────────────────
interface IndAgg {
  id: string; label: string; domain: string;
  perLevel: Record<string, { geos: number; pub: number; supp: number; nonComparableRows: number }>;
  races: Set<string>; years: Set<string>;
  /** year-depth cells: key = ((levelIdx*16 + raceIdx)*512 + (year-1900)) -> published / suppressed row counts */
  cells: Map<number, { pub: number; supp: number }>;
}
export interface Scan {
  ind: Map<string, IndAgg>;
  geos: Array<{ level: Level; id: string; nInd: number; nPub: number; nSupp: number; domains: Record<string, number>; empty: boolean }>;
  raceLabels: Map<string, number>; rowsByLevel: Record<string, number>; geosScanned: Record<string, number>;
}
export const YEAR_FLOOR = 2010;
const RACE_IDX = ['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'people_of_color', 'all', 'unknown', 'unreported'];
export const raceIdx = (r: string): number => { const i = RACE_IDX.indexOf(r); return i < 0 ? 15 : i; };
export const raceOfIdx = (i: number): string => RACE_IDX[i] ?? 'other_key';
/** period end year of a shard year value: 2024, '2024', '2020-2024' -> 2024; non-year values (e.g. 'pooled') -> null */
export function yearOf(y: unknown): number | null {
  if (typeof y === 'number') return y > 1900 && y < 2400 ? y : null;
  const m = /(\d{4})(?!.*\d{4})/.exec(String(y)); const n = m ? Number(m[1]) : NaN; return n > 1900 && n < 2400 ? n : null;
}
// Same rule as components/results-client.tsx isNonComparableCountMeasure (not exported); __tests__/page-coverage.test.ts pins both
const NON_COMPARABLE = /^U_|^[Nn]_|^dif_/;

export interface ScanOpts { levels?: Level[]; perLevel?: number; anchors?: Array<{ level: Level; id: string }>; seed?: number }

/** seeded sample of ids so a CI run is reproducible; anchors always included */
export function pickIds(data: Data, level: Level, opts: ScanOpts): string[] {
  const all = Object.keys(data.shardIndex.levels[level] ?? {}).sort();
  if (!opts.perLevel || opts.perLevel >= all.length) return all;
  let s = (opts.seed ?? 20261223) >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const chosen = new Set<string>((opts.anchors ?? []).filter((a) => a.level === level && all.includes(a.id)).map((a) => a.id));
  while (chosen.size < Math.min(opts.perLevel, all.length)) chosen.add(all[Math.floor(rnd() * all.length)]);
  return [...chosen].sort();
}

/** bump when the summary shape or the accumulation rules change: invalidates every cached shard summary */
export const SCAN_VERSION = 5;
export interface ShardSummary {
  v: number; key: string; empty: boolean; rows: number;
  /** per indicator id in this geography (core + parts) */
  ind: Record<string, { label: string; domain: string; geos: number; pub: number; supp: number; nc: number; races: string[]; years: string[]; cells: Array<[number, number, number]> }>;
  raceLabels: Record<string, number>;
  geo: { nInd: number; nPub: number; nSupp: number; domains: Record<string, number> };
}
export interface ScanStats { hits: number; misses: number; missing: number; parseMs: number; mergeMs: number; bytesParsed: number }
export interface ScanCacheOpts { dir?: string; /** called once, before the first cache miss beyond `heavyAfter`, so the caller can take the machine-wide heavy lock */ onHeavy?: () => void; heavyAfter?: number; verify?: boolean }

/** Every file that holds rows of ONE geography: the core shard plus the parts the manifests name. Same resolution as
 *  scripts/data-pull/wiring/lib/state-parts.mjs readGeoShardRows (state: geo_shards/state-parts.json; other levels: geo_shards/<level>-parts.json,
 *  `ids` limits a part to some shards, `file` may carry {id}); tested to list exactly the files that function reads. */
export function shardFiles(shardsRoot: string, level: string, id: string): string[] {
  const core = path.join(shardsRoot, level, `${encodeURIComponent(id)}.json`);
  const files = [core];
  let m: { parts?: Array<{ key: string; file?: string; ids?: string[] }> } | null = null;
  try { m = JSON.parse(fs.readFileSync(path.join(shardsRoot, level === 'state' ? 'state-parts.json' : `${level}-parts.json`), 'utf8')); } catch { /* not split */ }
  for (const p of m?.parts ?? []) {
    if (level !== 'state' && p.ids && !p.ids.includes(id)) continue;
    files.push(path.join(shardsRoot, p.file ? p.file.replace('{id}', id) : `${level}/${id}.${p.key}.json`));
  }
  return files;
}

/** Rows of one geography = core + every part, decoded with the v1 codec. Same result as scripts/data-pull/wiring/lib/state-parts.mjs readGeoShardRows
 *  (ts-jest cannot import that ES-module helper, so the resolution is mirrored in shardFiles; __tests__/page-coverage-split.test.ts runs the real
 *  helper in a node subprocess and requires identical rows for the real state split and a split Douglas County). */
export function readRows(shardsRoot: string, level: string, id: string): DecodedRowLike[] {
  let rows: DecodedRowLike[] = [];
  for (const f of shardFiles(shardsRoot, level, id)) rows = rows.concat(decodeV1Shard(JSON.parse(fs.readFileSync(f, 'utf8'))) as unknown as DecodedRowLike[]);
  return rows;
}

/** cache key of a geography: size:mtime of the core and of every part, in order */
export function shardKey(shardsRoot: string, level: string, id: string): { key: string; bytes: number } | null {
  let bytes = 0; const bits: string[] = [];
  for (const f of shardFiles(shardsRoot, level, id)) { let st: fs.Stats; try { st = fs.statSync(f); } catch { return null; } bytes += st.size; bits.push(`${st.size}:${Math.round(st.mtimeMs)}`); }
  return { key: bits.join('|'), bytes };
}

/** Summarise ONE geography (core + parts via readRows, so a split shard is never missed): everything the scan needs, as small JSON.
 *  The summary is what is cached; the 777 MB of shards is only parsed on a miss. */
export function summarizeShard(shardsRoot: string, level: Level, id: string, key: string): ShardSummary {
  const rows = readRows(shardsRoot, level, id);
  const sum: ShardSummary = { v: SCAN_VERSION, key, empty: rows.length === 0, rows: rows.length, ind: {}, raceLabels: {}, geo: { nInd: 0, nPub: 0, nSupp: 0, domains: {} } };
  const cellMaps = new Map<string, Map<number, [number, number]>>();
  const pubInd = new Set<string>(); const dom: Record<string, Set<string>> = {};
  const li = LEVELS.indexOf(level);
  for (const r of rows) {
    const iid = r.indicator_id; const domain = r.domain ?? '';
    let a = sum.ind[iid];
    if (!a) { a = { label: r.indicator ?? '', domain, geos: 1, pub: 0, supp: 0, nc: 0, races: [], years: [], cells: [] }; sum.ind[iid] = a; cellMaps.set(iid, new Map()); }
    // the same indicator id can carry different domain / label tags on different rows of one shard: take the smallest so the result does not depend on row order (core vs parts)
    if (domain && (!a.domain || domain < a.domain)) a.domain = domain;
    if (r.indicator && (!a.label || r.indicator < a.label)) a.label = r.indicator;
    const normRace = normalizeRaceGroup(r.race_group);
    if (!a.races.includes(normRace)) a.races.push(normRace);
    const lk = `${r.race_group}|${r.raceth_label ?? ''}`; sum.raceLabels[lk] = (sum.raceLabels[lk] ?? 0) + 1;
    const ys = String(r.year); if (!a.years.includes(ys)) a.years.push(ys);
    const published = r.value != null && !r.suppressed;
    const yn = yearOf(r.year);
    if (yn != null) { const cm = cellMaps.get(iid)!; const ck = ((li * 16 + raceIdx(normRace)) * 512) + (yn - 1900); let c = cm.get(ck); if (!c) { c = [0, 0]; cm.set(ck, c); } if (published) c[0]++; else c[1]++; }
    if (r.measure && NON_COMPARABLE.test(r.measure)) a.nc++;
    if (published) { a.pub++; sum.geo.nPub++; pubInd.add(iid); (dom[domain] ??= new Set()).add(iid); } else { a.supp++; sum.geo.nSupp++; }
  }
  for (const [iid, cm] of cellMaps) sum.ind[iid].cells = [...cm].map(([k, [p, q]]) => [k, p, q]);
  sum.geo.nInd = pubInd.size; sum.geo.domains = Object.fromEntries(Object.entries(dom).map(([k, v]) => [k, v.size]));
  return sum;
}
interface DecodedRowLike { indicator_id: string; indicator?: string; domain?: string; race_group: string; raceth_label?: string; value: number | null; year: number | string; suppressed?: true; measure?: string }

export const DEFAULT_CACHE_DIR = path.join(process.env.USERPROFILE ?? process.env.HOME ?? '.', 'gate-scratch', 'page-coverage-cache');

function readSummary(cacheFile: string, key: string): ShardSummary | null {
  try { const j = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as ShardSummary; return j.v === SCAN_VERSION && j.key === key ? j : null; } catch { return null; }
}
function writeAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, text);
  for (let n = 0; ; n++) { try { fs.renameSync(tmp, file); return; } catch (e) { if (n >= 4) { try { fs.unlinkSync(tmp); } catch { /* ignore */ } return; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); } }
}

/** Incremental scan: a shard is re-parsed only when its (size, mtime) key or SCAN_VERSION changed; otherwise its small cached summary is merged.
 *  Merging cached summaries gives byte-identical aggregates to a full parse (verified by --verify-cache and __tests__/page-coverage-cache.test.ts). */
export function scanShards(data: Data, opts: ScanOpts = {}, onProgress?: (level: string, i: number, n: number) => void, cache: ScanCacheOpts = {}): Scan & { stats: ScanStats } {
  const scan: Scan & { stats: ScanStats } = { ind: new Map(), geos: [], raceLabels: new Map(), rowsByLevel: {}, geosScanned: {}, stats: { hits: 0, misses: 0, missing: 0, parseMs: 0, mergeMs: 0, bytesParsed: 0 } };
  const dir = cache.dir ?? DEFAULT_CACHE_DIR; let heavyCalled = false;
  for (const level of opts.levels ?? LEVELS) {
    const ids = pickIds(data, level, opts);
    scan.geosScanned[level] = ids.length; scan.rowsByLevel[level] = 0;
    ids.forEach((id, gi) => {
      if (onProgress && gi % 100 === 0) onProgress(level, gi, ids.length);
      const shardsRoot = path.join(data.root, 'public', 'data', 'geo_shards');
      const sk = shardKey(shardsRoot, level, id);
      if (!sk) { scan.stats.missing++; scan.geos.push({ level, id, nInd: 0, nPub: 0, nSupp: 0, domains: {}, empty: true }); return; }
      const key = sk.key; const cfile = path.join(dir, level, `${encodeURIComponent(id)}.json`);
      let sum = cache.verify ? null : readSummary(cfile, key);
      const t0 = Date.now();
      if (sum) scan.stats.hits++;
      else {
        if (!heavyCalled && scan.stats.misses >= (cache.heavyAfter ?? 150) && cache.onHeavy) { heavyCalled = true; cache.onHeavy(); }
        sum = summarizeShard(shardsRoot, level, id, key); scan.stats.misses++; scan.stats.bytesParsed += sk.bytes; scan.stats.parseMs += Date.now() - t0;
        writeAtomic(cfile, JSON.stringify(sum));
      }
      const m0 = Date.now();
      scan.rowsByLevel[level] += sum.rows;
      for (const [iid, x] of Object.entries(sum.ind)) {
        let a = scan.ind.get(iid);
        if (!a) { a = { id: iid, label: x.label, domain: x.domain, perLevel: {}, races: new Set(), years: new Set(), cells: new Map() }; scan.ind.set(iid, a); }
        const pl = (a.perLevel[level] ??= { geos: 0, pub: 0, supp: 0, nonComparableRows: 0 });
        pl.geos += x.geos; pl.pub += x.pub; pl.supp += x.supp; pl.nonComparableRows += x.nc;
        for (const r of x.races) a.races.add(r); for (const y of x.years) a.years.add(y);
        for (const [k, p, q] of x.cells) { let c = a.cells.get(k); if (!c) { c = { pub: 0, supp: 0 }; a.cells.set(k, c); } c.pub += p; c.supp += q; }
      }
      for (const [k, n] of Object.entries(sum.raceLabels)) scan.raceLabels.set(k, (scan.raceLabels.get(k) ?? 0) + n);
      scan.geos.push({ level, id, nInd: sum.geo.nInd, nPub: sum.geo.nPub, nSupp: sum.geo.nSupp, domains: sum.geo.domains, empty: sum.empty });
      scan.stats.mergeMs += Date.now() - m0;
    });
  }
  return scan;
}

// ─── evaluators ────────────────────────────────────────────────────────────────
export interface Result { gaps: Gap[]; metrics: Metric[]; facts: Record<string, unknown> }
const gap = (g: Partial<Gap> & Pick<Gap, 'page_type' | 'page' | 'reason' | 'klass' | 'owner'>): Gap => ({
  geography_level: '*', geography_id: '*', domain: '', indicator: '', race: '*', year: '*', exists_in_data: 1, shown_on_page: 0, ...g,
});
export const OWNERS = {
  ui: 'stat-ui', data: 'stat-datawriter', main: 'main-session-decision', disparity: 'stat-disparity', gbcna: 'stat-grant-cna',
};
/** classes: DATA_MISSING | NOT_WIRED | WRONG | NOT_PUBLISHED_FLAG | POLICY (documented, honest) */

const canon = (d: string | undefined | null) => (d ?? '').toLowerCase();

export function evalSitemap(data: Data): Result {
  const gaps: Gap[] = []; const root = data.root;
  const urls = sitemap().map((e) => e.url.replace('https://neequityatlas.com', '') || '/');
  const geoPaths = new Set(getAllGeos().map((g) => g.path));
  let ok = 0;
  for (const u of urls) {
    const route = u === '/' ? '' : u.replace(/^\//, '');
    const isGeo = route.startsWith('nebraska/') && route !== 'nebraska';
    const fine = isGeo ? geoPaths.has(u) : fs.existsSync(path.join(root, 'app', route, 'page.tsx'));
    if (fine) ok++; else gaps.push(gap({ page_type: 'sitemap', page: u, reason: 'sitemap URL does not resolve to a page', klass: 'WRONG', owner: OWNERS.ui, exists_in_data: 0 }));
  }
  const dynamicRoutes = ['results', 'search', 'budget', 'legislation', 'downloads'];
  return { gaps, metrics: [{ key: 'sitemap.urls_resolving', value: ok, of: urls.length, higherIsBetter: true }, { key: 'sitemap.url_count', value: urls.length, higherIsBetter: true }], facts: { urls: urls.length, dynamicRoutes } };
}

export function evalSeoGeo(data: Data, opts: { maxPages?: number } = {}): Result {
  const gaps: Gap[] = []; const metrics: Metric[] = [];
  const counties = getCounties(), cities = getCities(), zips = getZips();
  // geographies WITHOUT a page (policy: quality gate) -- listed honestly
  const placeIds = Object.keys(data.shardIndex.levels.place ?? {}); const zctaIds = Object.keys(data.shardIndex.levels.zcta ?? {});
  const countyIds = Object.keys(data.shardIndex.levels.county ?? {});
  const missingCounty = countyIds.filter((id) => /^31\d{3}$/.test(id) && !counties.some((c) => c.fips === id));
  for (const id of missingCounty) gaps.push(gap({ page_type: 'seo_geo', page: `/nebraska/<county ${id}>`, geography_level: 'county', geography_id: id, reason: 'county shard exists but the county has no /nebraska page', klass: 'NOT_WIRED', owner: OWNERS.ui }));
  gaps.push(gap({ page_type: 'seo_geo', page: '/nebraska/<place>', geography_level: 'place', geography_id: `${placeIds.length - cities.length} of ${placeIds.length}`, reason: 'place has no SEO page: fails the quality gate (lib/seo-geo PAGE_MIN_*); /results still answers it. Needs on-page honesty: the /nebraska hub should state how many places are not listed and why', klass: 'POLICY', owner: OWNERS.ui, exists_in_data: placeIds.length - cities.length, shown_on_page: 0 }));
  gaps.push(gap({ page_type: 'seo_geo', page: '/nebraska/<zip>', geography_level: 'zcta', geography_id: `${zctaIds.length - zips.length} of ${zctaIds.length}`, reason: 'ZIP has no SEO page: fails the quality gate; /results still answers it', klass: 'POLICY', owner: OWNERS.ui, exists_in_data: zctaIds.length - zips.length, shown_on_page: 0 }));
  // cell level on every page that exists
  const geos = getAllGeos(); const lim = opts.maxPages ? geos.slice(0, opts.maxPages) : geos;
  let cellsExist = 0, cellsShown = 0; const hidden = new Map<string, number>();
  for (const g of lim) {
    const t = geoShardTable(g);
    if (!passesQualityGate(t.table) && g.kind !== 'county') gaps.push(gap({ page_type: 'seo_geo', page: g.path, geography_level: g.kind === 'zip' ? 'zcta' : 'place', geography_id: g.slug, reason: 'thin page kept in the sitemap on purpose (main decision: the sitemap stays at 333 unless a page is genuinely empty): admitted on each group\'s newest value; the table the page DISPLAYS (latest ACS vintage) fails PAGE_MIN_*. Admitting on the displayed vintage would drop 11 places and 7 ZIPs (300 to 282 pages)', klass: 'POLICY', owner: OWNERS.main }));
    for (const m of MEASURES) for (const r of TABLE_ROWS) {
      const raw = t.table[m.id]?.[r];
      if (raw == null) continue;
      cellsExist++;
      if (getCell(t.table, m, r) != null) { cellsShown++; continue; }
      const pop = t.table[POPULATION_MEASURE.id]?.[r] ?? 0;
      const why = m.id === POPULATION_MEASURE.id ? 'population_unusable' : pop < MIN_DISPLAY_POPULATION ? `group_population_under_${MIN_DISPLAY_POPULATION}` : usableValue(m.kind, raw) == null ? 'exact_0_or_100_percent_small_sample_artifact' : 'other';
      hidden.set(`${g.kind}|${why}`, (hidden.get(`${g.kind}|${why}`) ?? 0) + 1);
    }
  }
  for (const [k, n] of hidden) { const [kind, why] = k.split('|'); gaps.push(gap({ page_type: 'seo_geo', page: `/nebraska/<${kind}>`, geography_level: kind === 'zip' ? 'zcta' : kind, reason: `${n} cells hidden: ${why} (shown as a dash; page notes the policy)`, klass: why === 'other' ? 'WRONG' : 'POLICY', owner: OWNERS.ui, exists_in_data: n, shown_on_page: 0 })); }
  metrics.push({ key: 'seo_geo.pages', value: geos.length, higherIsBetter: true }, { key: 'seo_geo.counties_with_page', value: counties.length, of: countyIds.filter((i) => /^31\d{3}$/.test(i)).length, higherIsBetter: true },
    { key: 'seo_geo.cells_shown', value: cellsShown, of: cellsExist, higherIsBetter: true });
  return { gaps, metrics, facts: { counties: counties.length, cities: cities.length, zips: zips.length, placeShards: placeIds.length, zctaShards: zctaIds.length, cellsExist, cellsShown, hidden: Object.fromEntries(hidden) } };
}

export function evalGeographies(data: Data, scan: Scan): Result {
  const gaps: Gap[] = []; const metrics: Metric[] = [];
  const cwByType = (t: string) => data.crosswalk.filter((r) => r.geography_type === t);
  const typeToLevel: Record<string, Level> = { county: 'county', place: 'place', city: 'place', zcta: 'zcta', tract: 'tract', state: 'state' };
  const types = new Set(data.crosswalk.map((r) => r.geography_type));
  const facts: Record<string, unknown> = { crosswalkTypes: Object.fromEntries([...types].map((t) => [t, cwByType(t).length])) };
  for (const [t, level] of Object.entries(typeToLevel)) {
    const rows = cwByType(t); if (!rows.length) continue;
    const have = new Set(Object.keys(data.shardIndex.levels[level] ?? {}));
    const noShard = rows.filter((r) => !have.has(r.geography_id) && !have.has(String(r.geography_id)));
    if (level !== 'place' && noShard.length) gaps.push(gap({ page_type: 'results', page: '/results', geography_level: level, geography_id: `${noShard.length} of ${rows.length}`, reason: `crosswalk geographies with no shard (Results shows no sharded data): ${noShard.slice(0, 6).map((r) => r.geography_id).join(', ')}...`, klass: 'DATA_MISSING', owner: OWNERS.data, exists_in_data: 0 }));
    metrics.push({ key: `results.crosswalk_${level}_with_shard`, value: rows.length - (level === 'place' ? 0 : noShard.length), of: rows.length, higherIsBetter: true, note: level === 'place' ? 'place ids differ in form (city_<slug>) so this level is checked by name below' : undefined });
  }
  // shards with zero published rows
  for (const g of scan.geos) if (g.empty || g.nPub === 0) gaps.push(gap({ page_type: 'results', page: '/results', geography_level: g.level, geography_id: g.id, reason: 'shard has no published value: page renders the no-data state', klass: 'NOT_PUBLISHED_FLAG', owner: OWNERS.ui, exists_in_data: 0 }));
  const perLevel: Record<string, { n: number; min: number; median: number; max: number }> = {};
  for (const level of LEVELS) {
    const v = scan.geos.filter((g) => g.level === level).map((g) => g.nInd).sort((a, b) => a - b);
    if (v.length) perLevel[level] = { n: v.length, min: v[0], median: v[Math.floor(v.length / 2)], max: v[v.length - 1] };
  }
  facts.indicatorsWithDataPerGeo = perLevel;
  return { gaps, metrics, facts };
}

export function evalIndicatorReach(data: Data, scan: Scan): Result {
  const gaps: Gap[] = []; const metrics: Metric[] = []; const facts: Record<string, unknown> = {};
  const fullScan = LEVELS.every((l) => (scan.geosScanned[l] ?? 0) >= Object.keys(data.shardIndex.levels[l] ?? {}).length);
  const reg = data.reg; const regIds = reg.ids().filter((id) => { const m = reg.get(id); return m && !m.supersededBy && !m.hidden; });
  const dl = new Map<string, any>(data.downloads.indicators.map((i: any) => [i.id, i]));
  const cat = buildCatalog(reg, data.downloads.indicators);
  const analyzeIds = new Set<string>([...(data.analyzeOptions.indicators ?? []).map((i: any) => i.id), ...LOCAL_SERIES.map((s) => s.shardId), ...data.canonicalExt.map((r: any) => r.indicator_id)]);
  for (const t of Object.values<any>(data.toolsConfig.tools ?? {})) if (t.default_indicator) analyzeIds.add(t.default_indicator);
  const pooledOnly = new Set(cat.pooledAreaOnly.map((u) => u.id)); // exist only at region level: named on Compare, never offered per place
  const servesLevel = new Map<string, Set<CompareLevel>>();
  for (const e of cat.entries) for (const v of e.variants) for (const id of v.ids) servesLevel.set(id, new Set(e.levels));
  // shard ids missing from the registry
  const unregistered = [...scan.ind.keys()].filter((id) => !reg.has(id));
  for (const id of unregistered) gaps.push(gap({ page_type: 'results', page: '/results', indicator: id, domain: scan.ind.get(id)!.domain, reason: 'shard indicator is not in indicator_registry.json (label humanised, no unit/direction/race basis)', klass: 'DATA_MISSING', owner: OWNERS.data }));
  let nShard = 0, cmpOk = 0, dlOk = 0, resOk = 0, anOk = 0, noRows = 0;
  const byDomain: Record<string, { reg: number; shard: number; compare: number; downloads: number; results: number; analyze: number }> = {};
  for (const id of regIds) {
    const m = reg.get(id)!; const d = canon(m.domain) || 'unknown';
    const b = (byDomain[d] ??= { reg: 0, shard: 0, compare: 0, downloads: 0, results: 0, analyze: 0 });
    b.reg++;
    const a = scan.ind.get(id);
    const levelsWithData = a ? LEVELS.filter((l) => (a.perLevel[l]?.pub ?? 0) > 0) : [];
    if (levelsWithData.length) { nShard++; b.shard++; }
    // results: any comparable published row
    const comparable = a ? LEVELS.some((l) => (a.perLevel[l]?.pub ?? 0) > (a.perLevel[l]?.nonComparableRows ?? 0)) : false;
    if (comparable) { resOk++; b.results++; }
    else if (a && levelsWithData.length) gaps.push(gap({ page_type: 'results', page: '/results', indicator: id, domain: d, reason: 'every published row is a non-comparable count measure (U_/N_/dif_ prefix): Results drops the series', klass: 'WRONG', owner: OWNERS.ui }));
    const dli = dl.get(id);
    if (dli) { dlOk++; b.downloads++; } else gaps.push(gap({ page_type: 'downloads', page: '/downloads', indicator: id, domain: d, reason: 'registry indicator is not in downloads_meta', klass: 'NOT_WIRED', owner: OWNERS.data }));
    if (dli?.published && a && fullScan) for (const l of levelsWithData) if (!((dli.published[l] ?? 0) > 0)) gaps.push(gap({ page_type: 'downloads', page: '/downloads', geography_level: l, indicator: id, domain: d, reason: `downloads_meta.published says 0 ${l} published rows but the shards hold ${a.perLevel[l].pub}`, klass: 'WRONG', owner: OWNERS.data }));
    if (dli && a) for (const l of levelsWithData) if (!((dli.levels?.[l] ?? 0) > 0)) gaps.push(gap({ page_type: 'downloads', page: '/downloads', geography_level: l, indicator: id, domain: d, reason: `downloads_meta lists 0 ${l} rows but the ${l} shards hold ${a.perLevel[l].pub} published values`, klass: 'WRONG', owner: OWNERS.data }));
    if (levelsWithData.length) {
      const sv = servesLevel.get(id);
      if (sv) { cmpOk++; b.compare++; for (const l of levelsWithData) if (!sv.has(l as CompareLevel)) gaps.push(gap({ page_type: 'compare', page: '/analyze/compare', geography_level: l, indicator: id, domain: d, reason: `selectable in Compare but not at ${l}`, klass: 'NOT_WIRED', owner: OWNERS.ui })); }
      else gaps.push(gap({ page_type: 'compare', page: '/analyze/compare', indicator: id, domain: d, reason: 'has shard rows but is not in the Compare catalog', klass: 'NOT_WIRED', owner: OWNERS.ui }));
    } else { noRows++; }
    if (analyzeIds.has(id)) { anOk++; b.analyze++; }
  }
  // the registry ids with NO published shard row anywhere: honest-flag candidates
  // sampled scans cannot prove an indicator has NO shard row anywhere: only judge that on a full scan
  const noShard = !fullScan ? [] : regIds.filter((id) => !LEVELS.some((l) => (scan.ind.get(id)?.perLevel[l]?.pub ?? 0) > 0));
  for (const id of noShard) {
    if (pooledOnly.has(id)) { gaps.push(gap({ page_type: 'compare', page: '/analyze/compare', indicator: id, domain: canon(reg.get(id)!.domain), reason: 'series exists only for pooled areas (region level, several counties combined): named on the Compare page and downloadable, not offered per place; no ratio or rank is made from it', klass: 'POLICY', owner: OWNERS.main, exists_in_data: 1, shown_on_page: 0 })); continue; }
    const dli = dl.get(id); const rc = dli?.rowCount ?? 0; const shardRows = LEVELS.reduce((n, l) => n + ((scan.ind.get(id)?.perLevel[l]?.pub ?? 0) + (scan.ind.get(id)?.perLevel[l]?.supp ?? 0)), 0);
    const d = canon(reg.get(id)!.domain);
    const inCompare = servesLevel.has(id);
    if (shardRows > 0) gaps.push(gap({ page_type: 'results', page: '/results', indicator: id, domain: d, reason: `all ${shardRows} shard rows are suppressed or null: nothing to show; the page must say the source does not publish a usable value`, klass: 'NOT_PUBLISHED_FLAG', owner: OWNERS.ui, exists_in_data: 0 }));
    else if (dli?.pipeline === 'shard' && (dli.levels && Object.keys(dli.levels).length)) gaps.push(gap({ page_type: 'results', page: '/results', indicator: id, domain: d, reason: `downloads_meta says ${rc} rows at ${Object.keys(dli.levels).join('/')} (pipeline shard) but no shard row exists: catalog and shards disagree`, klass: 'DATA_MISSING', owner: OWNERS.data, exists_in_data: 1 }));
    else gaps.push(gap({ page_type: 'results', page: '/results', indicator: id, domain: d, reason: `${rc} rows only in legacy/unsharded files (${((reg.get(id) as { files?: string[] }).files ?? []).slice(0, 2).join(', ') || 'no file listed'}): not served per geography by the shard path; Results shows it only if a legacy file entry carries it`, klass: 'NOT_WIRED', owner: OWNERS.data, exists_in_data: rc > 0 ? 1 : 0 }));
    if (inCompare) gaps.push(gap({ page_type: 'compare', page: '/analyze/compare', indicator: id, domain: d, reason: 'Compare picker offers this indicator (downloads_meta lists levels) but no shard has a published row: the user picks an empty indicator', klass: 'WRONG', owner: OWNERS.ui, exists_in_data: 0, shown_on_page: 1 }));
  }
  const unavailable = new Set(cat.unavailable.map((u) => u.id));
  facts.compareUnavailableNamed = cat.unavailable.length; facts.comparePooledAreaOnlyNamed = cat.pooledAreaOnly.length; facts.compareLegacyOnly = cat.legacyOnly;
  facts.byDomain = byDomain; facts.registryVisible = regIds.length; facts.unregistered = unregistered.length; facts.noShardRows = noShard.length;
  facts.noShardNotNamedByCompare = noShard.filter((id) => !unavailable.has(id)).length;
  facts.analyzeReachable = anOk;
  // matrix: domain x level -> indicators with published data, races, years
  const matrix: Record<string, Record<string, { indicators: number; races: string[]; yearMin: string; yearMax: string }>> = {};
  for (const id of regIds) {
    const a = scan.ind.get(id); if (!a) continue; const d = canon(reg.get(id)!.domain);
    for (const l of LEVELS) { if (!((a.perLevel[l]?.pub ?? 0) > 0)) continue;
      const c = ((matrix[d] ??= {})[l] ??= { indicators: 0, races: [], yearMin: '9999', yearMax: '0' }); c.indicators++;
      for (const r of a.races) if (!c.races.includes(r)) c.races.push(r);
      for (const y of a.years) { if (y < c.yearMin) c.yearMin = y; if (y > c.yearMax) c.yearMax = y; } }
  }
  for (const d of Object.values(matrix)) for (const c of Object.values(d)) c.races.sort();
  facts.matrix = matrix;
  // analyze: classify the not-reachable ones as ONE aggregated gap per domain (by-design curated tool surface; flagged for decision)
  for (const [d, b] of Object.entries(byDomain)) if (b.reg > b.analyze) gaps.push(gap({ page_type: 'analyze', page: '/analyze/*', domain: d, indicator: `${b.reg - b.analyze} of ${b.reg} registry indicators`, reason: 'Analyze is a curated tool grid (30 tools); these indicators have no tool and no per-indicator entry point on Analyze (reachable via Results/Compare/Downloads)', klass: 'NOT_WIRED', owner: OWNERS.main, exists_in_data: b.reg, shown_on_page: b.analyze }));
  metrics.push(
    { key: 'reach.results_indicators', value: resOk, of: regIds.length, higherIsBetter: true },
    { key: 'reach.compare_indicators', value: cmpOk, of: nShard, higherIsBetter: true },
    { key: 'reach.downloads_indicators', value: dlOk, of: regIds.length, higherIsBetter: true },
    { key: 'reach.analyze_indicators', value: anOk, of: regIds.length, higherIsBetter: true },
    { key: 'reach.registry_visible', value: regIds.length, higherIsBetter: true },
    { key: 'reach.registry_with_shard_rows', value: nShard, of: regIds.length, higherIsBetter: true },
  );
  for (const [d, b] of Object.entries(byDomain)) metrics.push({ key: `domain.${d}.results`, value: b.results, of: b.reg, higherIsBetter: true });
  return { gaps, metrics, facts };
}

export function evalAnalyzePages(root: string): Result {
  const gaps: Gap[] = []; const metrics: Metric[] = []; const facts: Record<string, unknown> = {};
  const src = fs.readFileSync(path.join(root, 'components', 'analyze-client.tsx'), 'utf8');
  const start = src.indexOf('const TOOLS: ToolDef[] = ['); const end = src.indexOf('\n  ];', start);
  const block = start >= 0 ? src.slice(start, end) : '';
  const toolDomains = [...block.matchAll(/\bdomain:\s*'([a-z_]+)'/g)].map((m) => m[1]);
  const perDomain: Record<string, number> = {}; for (const d of toolDomains) perDomain[d] = (perDomain[d] ?? 0) + 1;
  facts.toolDomainCounts = perDomain; facts.toolCount = toolDomains.length;
  const dirs = fs.readdirSync(path.join(root, 'app', 'analyze')).filter((d) => fs.existsSync(path.join(root, 'app', 'analyze', d, 'page.tsx')));
  const pages: Record<string, string> = {};
  for (const d of dirs) { const t = fs.readFileSync(path.join(root, 'app', 'analyze', d, 'page.tsx'), 'utf8'); const m = /defaultDomain="([a-z_]+)"/.exec(t); pages[d] = m?.[1] ?? '(own client)'; }
  facts.analyzePages = pages;
  let withTools = 0, loaderPages = 0;
  for (const [d, dom] of Object.entries(pages)) {
    if (dom === '(own client)') continue; loaderPages++;
    const n = dom === 'all' ? toolDomains.length : perDomain[dom] ?? 0;
    if (n > 0) withTools++; else gaps.push(gap({ page_type: 'analyze', page: `/analyze/${d}`, domain: dom, reason: `default domain filter "${dom}" matches 0 of the ${toolDomains.length} Analyze tools: the page opens on an empty tool grid (or silently shows another domain)`, klass: 'NOT_WIRED', owner: OWNERS.ui, exists_in_data: 1, shown_on_page: 0 }));
  }
  // geography picker of the Analyze banner (analyze_geo_options.json: state + counties + cities) vs the shard levels
  const geoOpt = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'analyze_geo_options.json'), 'utf8'));
  const idx = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'geo_shards', 'index.json'), 'utf8')).levels as Record<string, Record<string, unknown>>;
  const nCounties = Object.keys(geoOpt.counties ?? {}).length || (geoOpt.counties ?? []).length; const nQuickCities = Object.keys(geoOpt.cities ?? {}).length || (geoOpt.cities ?? []).length;
  // the banner also has the type-ahead PlaceSearch (components/analyze-place-search.tsx, rendered in analyze-client.tsx): it lists every place of the crosswalk (lib/analyze-places placesFromCrosswalk), so every place with a shard is selectable; the 10 in analyze_geo_options.json are only the quick-pick dropdown
  const crossRows = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'geo_crosswalk.json'), 'utf8'));
  const searchable = new Set(placesFromCrosswalk(crossRows).map((p) => p.id));
  const placeShardIds = Object.keys(idx.place ?? {});
  const nCities = placeShardIds.filter((id) => searchable.has(id)).length;
  const searchWired = /<PlaceSearch\b/.test(src);
  facts.analyzeGeoPicker = { counties: nCounties, quickPickCities: nQuickCities, searchablePlaces: nCities, placeSearchRendered: searchWired, counties_: nCounties, countyShards: Object.keys(idx.county ?? {}).length, placeShards: Object.keys(idx.place ?? {}).length, zctaShards: Object.keys(idx.zcta ?? {}).length, tractShards: Object.keys(idx.tract ?? {}).length };
  for (const [lvl, have, total] of ([['place', searchWired ? nCities : nQuickCities, Object.keys(idx.place ?? {}).length], ['zcta', 0, Object.keys(idx.zcta ?? {}).length], ['tract', 0, Object.keys(idx.tract ?? {}).length]] as Array<[string, number, number]>).filter(([, h, t]) => h < t))
    gaps.push(gap({ page_type: 'analyze', page: '/analyze/* banner geography picker', geography_level: lvl, geography_id: `${total - have} of ${total}`, reason: `Analyze banner picker offers ${have} of ${total} ${lvl} geographies${lvl === 'place' ? ' (type-ahead place search plus 10 quick picks)' : ' (ZIP only inside the UP-4 tool; no tract picker)'}; the data has a shard for each`, klass: 'NOT_WIRED', owner: OWNERS.ui, exists_in_data: total, shown_on_page: have }));
  metrics.push({ key: 'analyze.banner_places_selectable', value: searchWired ? nCities : nQuickCities, of: Object.keys(idx.place ?? {}).length, higherIsBetter: true }, { key: 'analyze.banner_counties_selectable', value: nCounties, of: Object.keys(idx.county ?? {}).length, higherIsBetter: true });
  metrics.push({ key: 'analyze.domain_pages_with_tools', value: withTools, of: loaderPages, higherIsBetter: true });
  return { gaps, metrics, facts };
}

export function evalSearchHomeRace(data: Data, scan: Scan): Result {
  const gaps: Gap[] = []; const metrics: Metric[] = []; const facts: Record<string, unknown> = {};
  const searchSrc = fs.readFileSync(path.join(data.root, 'components', 'search-sidebar.tsx'), 'utf8');
  const geoSlugs = [...(/const GEO_TYPES[^=]*=\s*\[([\s\S]*?)\n\];/.exec(searchSrc)?.[1] ?? '').matchAll(/slug:\s*'([a-z_]+)'/g)].map((m) => m[1]);
  facts.searchGeoTypes = geoSlugs;
  const need: Record<Level, string[]> = { state: ['state'], county: ['county'], place: ['city'], zcta: ['zcta'], tract: ['census_tract'] };
  let ok = 0;
  for (const l of LEVELS) { if (need[l].some((s) => geoSlugs.includes(s))) ok++; else gaps.push(gap({ page_type: 'search', page: '/search', geography_level: l, reason: `no Search geography type for ${l}`, klass: 'NOT_WIRED', owner: OWNERS.ui })); }
  metrics.push({ key: 'search.levels_with_geo_type', value: ok, of: LEVELS.length, higherIsBetter: true });
  // domain chips vs registry
  const chips = domainChips(); const reg = data.reg; const counts: Record<string, number> = {};
  for (const id of reg.ids()) { const m = reg.get(id); if (!m || m.supersededBy || m.hidden) continue; counts[m.domain ?? ''] = (counts[m.domain ?? ''] ?? 0) + 1; }
  const chipTotal = chips.reduce((s, c) => s + c.count, 0);
  const regTotal = indicatorCount(reg);
  facts.chipTotal = chipTotal; facts.registryTotal = regTotal; facts.homeStatsTotal = data.home.totalIndicators; facts.downloadsHeadline = data.downloads.indicatorHeadline;
  if (chipTotal !== regTotal) gaps.push(gap({ page_type: 'search', page: '/search + home chips', reason: `topic chip counts sum to ${chipTotal} but the registry has ${regTotal} visible indicators (home_stats.json / registry out of step)`, klass: 'WRONG', owner: OWNERS.data, exists_in_data: regTotal, shown_on_page: chipTotal }));
  if (data.home.totalIndicators !== regTotal) gaps.push(gap({ page_type: 'home', page: '/', reason: `home headline says ${data.home.totalIndicators} indicators; registry has ${regTotal} visible, downloads headline ${data.downloads.indicatorHeadline}`, klass: 'WRONG', owner: OWNERS.data, exists_in_data: regTotal, shown_on_page: data.home.totalIndicators }));
  const scanRows = Object.values(scan.rowsByLevel).reduce((s, n) => s + n, 0);
  const full = !Object.values(scan.geosScanned).some((n, i) => n < Object.keys(data.shardIndex.levels[LEVELS[i]] ?? {}).length);
  facts.shardRowsScanned = scanRows; facts.fullScan = full;
  if (full) for (const l of LEVELS) { const dlRows = data.downloads.shardLevels?.[l]; if (dlRows != null && dlRows !== scan.rowsByLevel[l]) gaps.push(gap({ page_type: 'downloads', page: '/downloads', geography_level: l, reason: `downloads_meta.shardLevels says ${dlRows} ${l} rows; shards hold ${scan.rowsByLevel[l]}`, klass: 'WRONG', owner: OWNERS.data, exists_in_data: scan.rowsByLevel[l], shown_on_page: dlRows })); }
  // geographies count on home
  const geoUnits = Object.values(data.shardIndex.levels).reduce((s, v) => s + Object.keys(v).length, 0);
  facts.shardGeos = geoUnits; facts.homeGeoUnits = data.home.totalGeoUnits;
  // race labels
  const canonKeys = new Set(RACE_ORDER); const bad = new Map<string, number>();
  for (const [k, n] of scan.raceLabels) { const [key] = k.split('|'); const nk = normalizeRaceGroup(key); if (!canonKeys.has(nk)) bad.set(k, n); }
  for (const [k, n] of bad) gaps.push(gap({ page_type: 'race_labels', page: '/results,/analyze/compare', race: k, reason: `race key "${k}" (${n} rows) is not a canonical Compare/Results group`, klass: 'WRONG', owner: OWNERS.ui, exists_in_data: n }));
  facts.raceKeysInShards = [...new Set([...scan.raceLabels.keys()].map((k) => normalizeRaceGroup(k.split('|')[0])))].sort();
  metrics.push({ key: 'race.noncanonical_keys', value: bad.size, higherIsBetter: false });
  return { gaps, metrics, facts };
}

export function evalDownloadsFiles(data: Data): Result {
  const gaps: Gap[] = []; let total = 0, ok = 0;
  const files = new Set<string>();
  for (const arr of Object.values<any>(data.downloads.domainFiles ?? {})) for (const f of arr as string[]) files.add(f);
  for (const f of files) {
    total++;
    if (fs.existsSync(path.join(data.root, 'public', f.replace(/^\//, '')))) ok++;
    else gaps.push(gap({ page_type: 'downloads', page: '/downloads', reason: `catalog names ${f} which does not exist in public/data`, klass: 'WRONG', owner: OWNERS.data, exists_in_data: 0, detail: f }));
  }
  return { gaps, metrics: [{ key: 'downloads.catalog_files_existing', value: ok, of: total, higherIsBetter: true }], facts: { catalogFiles: total } };
}

export interface YearRow { indicator: string; domain: string; level: string; race: string; first: number; last: number; present: number; expected: string; missing: string; suppressedOnly: string; reaches2010: boolean; reason: string; pages: string }
/** vintage text of the registry -> [first,last] when it states a year range */
function vintageRange(v: unknown): [number, number] | null { const m = /(\d{4})\D{1,3}(\d{4})/.exec(String(v ?? '')); return m ? [Number(m[1]), Number(m[2])] : null; }

/** Year-depth: for every registry indicator x level x race: first/last year with a published value, years inside [2010, indicator last] that are absent at this
 *  level although the same indicator+race has them at another level (a level back-fill gap) and years that exist ONLY as suppressed rows (flagged on-site by the
 *  suppression reason). Absent cells are NOT flagged on any page today (no 'not published by the source' marker), so every missing year here is an unflagged gap. */
export function evalYearDepth(data: Data, scan: Scan): Result & { rows: YearRow[] } {
  const reg = data.reg; const rows: YearRow[] = []; const gaps: Gap[] = []; const metrics: Metric[] = []; const facts: Record<string, unknown> = {};
  const analyzeIds = new Set<string>([...(data.analyzeOptions.indicators ?? []).map((i: any) => i.id), ...LOCAL_SERIES.map((x) => x.shardId)]);
  const lastYearHist: Record<string, number> = {}; const firstYearHist: Record<string, number> = {};
  const perLevel: Record<string, { indicators: number; reach2010: number; startsAfter2010AllLevels: number; backfillGap: number; staleVsOtherLevels: number; missingCells: number }> = {};
  let nInd = 0;
  for (const id of reg.ids()) {
    const m = reg.get(id); if (!m || m.supersededBy || m.hidden) continue;
    const a = scan.ind.get(id); if (!a) continue;
    // decode cells
    const byLR = new Map<number, Map<number, { pub: number; supp: number }>>(); // levelIdx*16+raceIdx -> year -> counts
    for (const [k, c] of a.cells) { const y = (k % 512) + 1900; const lr = Math.floor(k / 512); let mm = byLR.get(lr); if (!mm) { mm = new Map(); byLR.set(lr, mm); } mm.set(y, c); }
    // expected years per race: union over levels of PUBLISHED years >= floor
    const expectedByRace = new Map<number, Set<number>>(); let indFirst = 9999, indLast = 0;
    for (const [lr, ys] of byLR) { const r = lr % 16; for (const [y, c] of ys) if (c.pub > 0) { if (y < indFirst) indFirst = y; if (y > indLast) indLast = y; if (y >= YEAR_FLOOR) { let e = expectedByRace.get(r); if (!e) { e = new Set(); expectedByRace.set(r, e); } e.add(y); } } }
    if (indLast === 0) continue;
    nInd++; lastYearHist[indLast] = (lastYearHist[indLast] ?? 0) + 1; firstYearHist[Math.min(indFirst, 2011)] = (firstYearHist[Math.min(indFirst, 2011)] ?? 0) + 1;
    const vr = vintageRange((m as { vintage?: unknown }).vintage);
    const pages = ['results', 'compare', 'downloads', analyzeIds.has(id) ? 'analyze' : ''].filter(Boolean).join('|');
    const levelHas = new Map<number, boolean>();
    for (const [lr, ys] of byLR) {
      const li = Math.floor(lr / 16), r = lr % 16; const level = LEVELS[li]; if (!level) continue;
      const pubYears = [...ys].filter(([, c]) => c.pub > 0).map(([y]) => y).sort((x, y) => x - y);
      if (!pubYears.length) continue; levelHas.set(li, true);
      const exp = expectedByRace.get(r) ?? new Set<number>();
      const present = new Set(pubYears); const suppOnly = [...ys].filter(([y, c]) => c.pub === 0 && c.supp > 0 && y >= YEAR_FLOOR).map(([y]) => y);
      const missing = [...exp].filter((y) => !present.has(y) && !suppOnly.includes(y)).sort((x, y) => x - y);
      const first = pubYears[0], last = pubYears[pubYears.length - 1];
      const pl = (perLevel[level] ??= { indicators: 0, reach2010: 0, startsAfter2010AllLevels: 0, backfillGap: 0, staleVsOtherLevels: 0, missingCells: 0 });
      if (r === 9 || r === 0 || !byLR.has(li * 16 + 9)) { /* count each indicator-level once, on its 'all' (or first) race row */ }
      const reasons: string[] = [];
      if (first > YEAR_FLOOR) reasons.push(indFirst > YEAR_FLOOR ? `series starts ${indFirst} at every level (source range ${vr ? vr.join('-') : 'not stated in the registry vintage'}); confirm the source does not publish ${YEAR_FLOOR}-${indFirst - 1}` : `level starts ${first} but the same indicator reaches ${indFirst} at another level: back-fill gap`);
      if (last < indLast) reasons.push(`level ends ${last}, other levels reach ${indLast}`);
      if (missing.length) reasons.push(`${missing.length} year(s) inside the range are absent at this level and not flagged on any page`);
      if (vr && first > vr[0] && first > YEAR_FLOOR) reasons.push(`registry vintage says ${vr[0]}-${vr[1]}`);
      if (reasons.length) rows.push({ indicator: id, domain: canon(m.domain), level, race: raceOfIdx(r), first, last, present: pubYears.length, expected: exp.size ? `${Math.min(...exp)}-${Math.max(...exp)}` : '', missing: missing.join(' '), suppressedOnly: suppOnly.join(' '), reaches2010: first <= YEAR_FLOOR, reason: reasons.join('; '), pages });
    }
    // per indicator x level counters on the all-race (or best) row
    for (const li of levelHas.keys()) { const level = LEVELS[li]; const pl = (perLevel[level] ??= { indicators: 0, reach2010: 0, startsAfter2010AllLevels: 0, backfillGap: 0, staleVsOtherLevels: 0, missingCells: 0 });
      let first = 9999, last = 0; for (let r = 0; r < 16; r++) { const ys = byLR.get(li * 16 + r); if (!ys) continue; for (const [y, c] of ys) if (c.pub > 0) { if (y < first) first = y; if (y > last) last = y; } }
      pl.indicators++; if (first <= YEAR_FLOOR) pl.reach2010++; else if (indFirst > YEAR_FLOOR) pl.startsAfter2010AllLevels++; else pl.backfillGap++; if (last < indLast) pl.staleVsOtherLevels++; }
  }
  for (const r of rows) { const pl = perLevel[r.level]; if (r.missing) pl.missingCells += r.missing.split(' ').length; }
  facts.indicatorsWithData = nInd; facts.lastYearHistogram = lastYearHist; facts.firstYearHistogram = firstYearHist; facts.perLevel = perLevel; facts.rowsWithIssues = rows.length;
  facts.byReason = { startsAfter2010: rows.filter((r) => /starts \d{4} at every level/.test(r.reason)).length, levelBackfill: rows.filter((r) => /back-fill gap/.test(r.reason)).length, levelEndsEarly: rows.filter((r) => /level ends/.test(r.reason)).length, missingInside: rows.filter((r) => r.missing).length };
  for (const [level, v] of Object.entries(perLevel)) {
    metrics.push({ key: `year.${level}.indicators_reaching_2010`, value: v.reach2010, of: v.indicators, higherIsBetter: true }, { key: `year.${level}.missing_year_cells`, value: v.missingCells, higherIsBetter: false }, { key: `year.${level}.level_backfill_gaps`, value: v.backfillGap, higherIsBetter: false });
  }
  // page year pickers
  const ny = new Set<number>(data.canonicalExt.map((r: any) => Number(r.year)).filter((y: number) => y > 1900));
  facts.pageYears = { analyzeCanonicalDataYears: [...ny].sort(), trendsPage: '2015-2024 (canonical_trends_allrace.json, 30 rows per year)', seoGeo: 'latest ACS vintage only, by design' };
  gaps.push(gap({ page_type: 'analyze', page: '/analyze/trends', reason: 'Trends page data covers 2015-2024; shard series reach back to 2010 (ACS 2006-2010 onward)', klass: 'NOT_WIRED', owner: OWNERS.ui, exists_in_data: 1, shown_on_page: 0, year: '2010-2014' }));
  return { gaps, metrics, facts, rows };
}

/** INFORMATIONAL ONLY (main decision 2026-12-24): the `region` shard level (rural pools, geo_shards/region/*.json) is rural-classification data, not a geography a
 *  user can pick, so it is NOT in LEVELS, in no page type's denominator and in no gate metric. Per pool: indicators with values, years, race groups, domains. */
export function evalRegion(data: Data): Result {
  const root = path.join(data.root, 'public', 'data', 'geo_shards');
  const inIndex = new Set(Object.keys(data.shardIndex.levels.region ?? {}));
  let onDisk = new Set<string>(); try { onDisk = new Set(fs.readdirSync(path.join(root, 'region')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))); } catch { /* no region folder */ }
  const inCrosswalk = new Set(data.crosswalk.filter((r) => r.geography_type === 'region').map((r) => r.geography_id.replace(/^rural_pool:/, 'rural_pool_')));
  // EVERY region id from any of the three sources, so a shard that one of them lacks is visible, not missed
  const ids = [...new Set([...inIndex, ...onDisk, ...inCrosswalk])].sort(); const pools: Record<string, unknown> = {};
  const scheme = (id: string) => /^rural_pool_tract_ruca/.test(id) ? 'tract-based, RUCA' : /^rural_pool_tract_census/.test(id) ? 'tract-based, Census 2020 urban-rural' : /rucc/.test(id) ? 'county-based, USDA RUCC group' : /^rural_pool_(nebraska)$/.test(id) ? 'all 93 counties (reference)' : 'county-based, rural/urban or density class';
  for (const id of ids) {
    const where = { inIndex: inIndex.has(id), onDisk: onDisk.has(id), inCrosswalk: inCrosswalk.has(id) };
    let rows: DecodedRowLike[] = []; try { rows = readRows(root, 'region', id); } catch { pools[id] = { ...where, scheme: scheme(id), error: 'shard unreadable or missing' }; continue; }
    const pub = new Set<string>(), all = new Set<string>(), races = new Set<string>(), doms = new Set<string>(); let ymin = 9999, ymax = 0, supp = 0;
    for (const r of rows) { all.add(r.indicator_id); races.add(normalizeRaceGroup(r.race_group)); if (r.domain) doms.add(r.domain); const y = yearOf(r.year); if (y) { if (y < ymin) ymin = y; if (y > ymax) ymax = y; } if (r.value != null && !r.suppressed) pub.add(r.indicator_id); else supp++; }
    pools[id] = { ...where, scheme: scheme(id), rows: rows.length, indicatorsWithValues: pub.size, indicators: all.size, suppressedRows: supp, registered: [...all].filter((i) => data.reg.has(i)).length, years: ymax ? `${ymin}-${ymax}` : null, races: [...races].sort(), domains: [...doms].sort() };
  }
  const withValues = Object.values(pools).filter((p) => ((p as { indicatorsWithValues?: number }).indicatorsWithValues ?? 0) > 0).length;
  const inconsistent = ids.filter((id) => !(inIndex.has(id) && onDisk.has(id) && inCrosswalk.has(id)));
  return { gaps: [], metrics: [], facts: { note: 'informational: not in any denominator or gate until a page offers region as a selectable geography', counts: { regionIds: ids.length, inIndex: inIndex.size, onDisk: onDisk.size, inCrosswalk: inCrosswalk.size, withValues, idsMissingFromASource: inconsistent }, pools } };
}

/** Expected-coverage definition per topic (keyword match over registry id + label + definition). Topic sessions are measured against this. */
export const TOPICS: Record<string, { match: RegExp; domains: string[]; pages: string[] }> = {
  'vital-births': { match: /birth|natal|fertil|cesarean|preterm|prematur|lbw|maternal|fetal|suid|gestation/i, domains: ['health'], pages: ['results', 'compare', 'downloads', 'analyze/health', 'search-chip', 'grant-builder', 'cna'] },
  'vital-deaths': { match: /mortal|death|life[_ ]expect|ypll|suicide|homicide|overdose|cause[_ ]of/i, domains: ['health'], pages: ['results', 'compare', 'downloads', 'analyze/health', 'search-chip', 'grant-builder', 'cna'] },
  cancer: { match: /cancer|mammogra|colorectal|cervical|prostate|tumou?r|oncolog|melanoma|lung_cancer/i, domains: ['health'], pages: ['results', 'compare', 'downloads', 'analyze/health', 'search-chip', 'grant-builder', 'cna'] },
  'providers-ems': { match: /provider|physician|nurse|dentist|licens|hpsa|shortage|\bems\b|ambulance|\bnpi\b|clinic|hospital|pharmac|workforce_health/i, domains: ['health'], pages: ['results', 'compare', 'downloads', 'analyze/health', 'search-chip', 'grant-builder', 'cna'] },
  'disability-dd': { match: /disab|developmental|autism|\bidd\b|idea_|ambulatory|cognitive|independent_living|self_care|hearing|vision_difficulty/i, domains: ['health', 'demographics'], pages: ['results', 'compare', 'downloads', 'analyze/health', 'analyze/demographics', 'search-chip', 'grant-builder', 'cna'] },
  medicaid: { match: /medicaid|\bchip\b|managed_care|medicare/i, domains: ['health_insurance'], pages: ['results', 'compare', 'downloads', 'analyze/health-insurance', 'search-chip', 'grant-builder', 'cna'] },
  education: { match: /^$/, domains: ['education'], pages: ['results', 'compare', 'downloads', 'analyze/education', 'search-chip', 'grant-builder', 'cna'] },
  demographics: { match: /^$/, domains: ['demographics'], pages: ['results', 'compare', 'downloads', 'analyze/demographics', 'search-chip', 'seo_geo (population + six measures)', 'grant-builder', 'cna'] },
  'workforce-jobs': { match: /^$/, domains: ['workforce'], pages: ['results', 'compare', 'downloads', 'analyze/workforce-development', 'analyze/employment', 'search-chip', 'grant-builder', 'cna'] },
  'econ-dev': { match: /business|firm|nonemployer|\babs_|\bcbp\b|gdp|establishment|entrepreneur|payroll/i, domains: ['economics'], pages: ['results', 'compare', 'downloads', 'analyze/economics', 'search-chip', 'grant-builder', 'cna'] },
  environment: { match: /^$/, domains: ['environmental_health'], pages: ['results', 'compare', 'downloads', 'analyze/environmental-health', 'search-chip', 'grant-builder', 'cna'] },
};

export function evalTopics(data: Data, scan: Scan): Result {
  const reg = data.reg; const cat = buildCatalog(reg, data.downloads.indicators);
  const dlIds = new Set<string>(data.downloads.indicators.map((i: any) => i.id));
  const out: Record<string, unknown> = {}; const metrics: Metric[] = [];
  for (const [t, def] of Object.entries(TOPICS)) {
    const ids = reg.ids().filter((id) => { const m = reg.get(id); if (!m || m.supersededBy || m.hidden) return false;
      if (def.match.source === '^$') return def.domains.includes(canon(m.domain));
      return def.match.test(`${id} ${m.label ?? ''} ${(m as any).definition ?? ''}`) && (def.domains.length === 0 || def.domains.includes(canon(m.domain))); });
    const levels: Record<string, number> = {}; const races = new Set<string>(); let ymin = '9999', ymax = '0'; let compare = 0, results = 0, downloads = 0;
    for (const id of ids) { const a = scan.ind.get(id);
      if (a) { let any = false; for (const l of LEVELS) if ((a.perLevel[l]?.pub ?? 0) > 0) { levels[l] = (levels[l] ?? 0) + 1; any = true; }
        if (any) { results++; for (const r of a.races) races.add(r); for (const y of a.years) { if (y < ymin) ymin = y; if (y > ymax) ymax = y; } } }
      if (cat.servableIds.has(id)) compare++; if (dlIds.has(id)) downloads++; }
    out[t] = { indicators: ids.length, results, compare, downloads, levels, races: [...races].sort(), years: ids.length ? `${ymin}-${ymax}` : null, expectedPages: def.pages };
    metrics.push({ key: `topic.${t}.indicators_on_results`, value: results, of: ids.length, higherIsBetter: true });
  }
  return { gaps: [], metrics, facts: { topics: out } };
}

export type Timing = { stage: string; ms: number; rssMB: number };
export function runAll(data: Data, opts: ScanOpts & { maxSeoPages?: number } = {}, onProgress?: (l: string, i: number, n: number) => void, cache: ScanCacheOpts = {}): Result & { scan: Scan & { stats: ScanStats }; yearRows: YearRow[]; timings: Timing[] } {
  const timings: Timing[] = []; const mark = (stage: string, t0: number) => timings.push({ stage, ms: Date.now() - t0, rssMB: Math.round(process.memoryUsage().rss / 1048576) });
  let t = Date.now(); const scan = scanShards(data, opts, onProgress, cache); mark(`scan (hits ${scan.stats.hits}, parsed ${scan.stats.misses}, ${(scan.stats.bytesParsed / 1048576).toFixed(0)} MB, parse ${scan.stats.parseMs} ms, merge ${scan.stats.mergeMs} ms)`, t);
  const stage = <T,>(name: string, f: () => T): T => { const t0 = Date.now(); const r = f(); mark(name, t0); return r; };
  const parts = [stage('sitemap', () => evalSitemap(data)), stage('seo_geo', () => evalSeoGeo(data, { maxPages: opts.maxSeoPages })), stage('geographies', () => evalGeographies(data, scan)), stage('indicator reach', () => evalIndicatorReach(data, scan)), stage('analyze pages', () => evalAnalyzePages(data.root)), stage('search/home/race', () => evalSearchHomeRace(data, scan)), stage('downloads files', () => evalDownloadsFiles(data)), stage('topics', () => evalTopics(data, scan)), stage('region (info)', () => evalRegion(data)), stage('year depth', () => evalYearDepth(data, scan))];
  const facts: Record<string, unknown> = {};
  ['sitemap', 'seo_geo', 'geographies', 'reach', 'analyze_pages', 'search_home_race', 'downloads_files', 'topics', 'region_info', 'year_depth'].forEach((k, i) => { facts[k] = parts[i].facts; });
  return { gaps: parts.flatMap((p) => p.gaps), metrics: parts.flatMap((p) => p.metrics), facts, scan, timings, yearRows: (parts[parts.length - 1] as unknown as { rows: YearRow[] }).rows };
}
