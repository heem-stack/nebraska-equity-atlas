/**
 * gb-cna-coverage harness (stat-coverage session, 2026-12-23).
 *
 * Independent proof that the Grant Builder needs statement and the CNA tool use 100% of the served data: every geography x indicator x
 * measure x race group x period cell of the geo shards is either CARRIED by the data object the tool consumes, or carries an explicit,
 * reasoned EXCLUSION. Anything else is SILENTLY DROPPED and is attributed to the layer that dropped it.
 *
 * The data objects (the REAL lib functions, never re-implemented here):
 *   Grant Builder   lib/grant-builder-race-year.ts   buildRaceYearMatrix + coverageRecords   (race x year evidence of the needs statement)
 *                   lib/grant-builder-gaps.ts        buildShardGaps + rankedUniqueGaps         (ranked Top Equity Gaps, accuracy checks)
 *   CNA             lib/cna-coverage.ts              buildCoverage + raceTable                  (every group, every year of the geography)
 *                   components/cna-guards.ts         buildIndicatorList                          (the curated indicators with typed values)
 * The reason attribution below only EXPLAINS a cell the real function did not carry; a cell nothing explains lands in layer
 * 'unexplained' (a bug in the tool or in this harness: both must be fixed). Read-only: reads public/data; the CLI writes the reports.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
import { decodeShard, shardKeyOf, type DecodedRow, type GeoShard } from '../../../lib/geo-shard';
import { createRegistry, type IndicatorMeta, type Registry } from '../../../lib/indicator-registry';
import {
  RACE_LABEL_TO_KEY,
  REFERENCE_RACE_KEY,
  RACE_BASIS_SHORT,
  buildShardGaps,
  citationFor,
  describeGap,
  formatGapLine,
  periodEndYear,
  rankedUniqueGaps,
  type GapScope,
} from '../../../lib/grant-builder-gaps';
import { buildRaceYearMatrix, coverageRecords, eligibleForRaceComparison, raceTable as gbRaceTable, type IndicatorRaceYear } from '../../../lib/grant-builder-race-year';
import { buildCoverage, CNA_BINDINGS, blocksForCurated, defaultYear, raceTable as cnaRaceTable, shardRefFor, yearKeyOf, raceKind, type CnaCoverage } from '../../../lib/cna-coverage';
import { publishedValue } from '../../../lib/data-guards';
import { resolveDomainAlias, resolveUiFilterSlug } from '../../../lib/canonical/domains';
import { buildIndicatorList, formatRate, formatRatio, pairSummary, problemStatement, supplementSummary } from '../../../components/cna-guards';

// ─── vocabulary ─────────────────────────────────────────────────────────────────

export type Level = 'state' | 'county' | 'place' | 'zcta' | 'tract';
export const LEVELS: Level[] = ['state', 'county', 'place', 'zcta', 'tract'];
export type Tool = 'gb' | 'cna';
export type Status = 'carried' | 'excluded' | 'dropped';
/** P = a published value (non-null, not suppressed, not unreliable); F = a flagged cell (suppressed / unreliable / empty) that must still be carried WITH its flag */
export type CellClass = 'P' | 'F';

/** the layers a cell can be dropped at (report and CSV use exactly these names) */
export type Layer = 'loader' | 'whitelist' | 'slice' | 'year_filter' | 'race_filter' | 'stale_file' | 'dedupe' | 'unexplained';

const SCOPE_OF: Record<Level, GapScope> = { state: 'statewide', county: 'county', place: 'city', zcta: 'zip', tract: 'tract' };

/** the 13 Grant Builder domain keys (components/grant-builder-client.tsx ALL_DOMAINS) */
export const GB_ALL_DOMAINS = [
  'education', 'health', 'economics', 'social_justice', 'civic_engagement', 'workforce_development', 'demographics',
  'social_services', 'housing_infrastructure', 'criminal_justice', 'environmental_health', 'health_insurance', 'child_family_welfare',
] as const;

/** the Grant Builder's own domain normaliser (components/grant-builder-client.tsx normalizeDataDomain) */
export const normalizeDataDomain = (raw: string): string => resolveUiFilterSlug(resolveDomainAlias(raw));

const GB_RACE_KEYS = Object.values(RACE_LABEL_TO_KEY).filter((k) => k !== REFERENCE_RACE_KEY);

// ─── data access (the loader layer) ─────────────────────────────────────────────

export interface DataAccess {
  root: string;
  registry: Registry;
  registryDoc: { indicators: Record<string, IndicatorMeta> };
  shardIds(level: Level): string[];
  /** the CORE shard file of a geography (parts excluded: see rows) */
  loadShard(level: Level, id: string): GeoShard | null;
  /** every decoded row of a geography = core + the parts its level manifest names, read by the real readGeoShardRows (scripts/data-pull/wiring/lib/state-parts.mjs); null when the core does not exist */
  rows(level: Level, id: string): DecodedRow[] | null;
  /** the rows each file of a geography holds (core first, then each part in manifest order): the unsplit total is their sum */
  fileRows(level: Level, id: string): { core: number; parts: Record<string, number>; total: number } | null;
  /** the total rows geo_shards/index.json records for a geography (the builder counts them BEFORE the split, so it is the unsplit value); null when not indexed */
  indexRows(level: Level, id: string): number | null;
  /** sha256 over the bytes of the core file and every part file (the cache key of one geography); null when the shard does not exist */
  shardHash(level: Level, id: string): string | null;
  crosswalk: { geography_id: string; geography_type: string; name: string; pooled?: boolean }[];
  json<T = unknown>(rel: string): T;
}

export type GeoRowReader = (shardsRoot: string, level: string, id: string, decode: (s: GeoShard) => DecodedRow[]) => DecodedRow[];
const readerCache = new Map<string, GeoRowReader>();
/**
 * The REAL readGeoShardRows of scripts/data-pull/wiring/lib/state-parts.mjs (core file + the parts a geo_shards/<level>-parts.json manifest names).
 * That file is native ESM (import.meta.url) so neither the CommonJS esbuild bundle nor jest can import it: it is transpiled to CommonJS in memory with
 * import.meta.url bound to its own file URL, and the exported function is used as written (nothing here re-implements the split reader).
 */
export function loadGeoShardRowsReader(root: string): GeoRowReader {
  const file = path.join(root, 'scripts', 'data-pull', 'wiring', 'lib', 'state-parts.mjs');
  const hit = readerCache.get(file);
  if (hit) return hit;
  const req = createRequire(path.join(root, 'package.json'));
  const ts = req('typescript') as typeof import('typescript');
  const src = fs.readFileSync(file, 'utf8').replace(/import\.meta\.url/g, JSON.stringify(pathToFileURL(file).href));
  const code = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  new Function('require', 'module', 'exports', '__filename', '__dirname', code)(req, mod, mod.exports, file, path.dirname(file));
  const fn = mod.exports.readGeoShardRows;
  if (typeof fn !== 'function') throw new Error('scripts/data-pull/wiring/lib/state-parts.mjs does not export readGeoShardRows: the harness cannot read split shards');
  readerCache.set(file, fn as GeoRowReader);
  return fn as GeoRowReader;
}

export function openData(root: string = process.cwd()): DataAccess {
  const data = (rel: string) => path.join(root, 'public', 'data', rel);
  const strip = (s: string) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);
  const json = <T,>(rel: string): T => JSON.parse(strip(fs.readFileSync(data(rel), 'utf8'))) as T;
  const registryDoc = json<{ indicators: Record<string, IndicatorMeta> }>('indicator_registry.json');
  const registry = createRegistry(registryDoc as never);
  const listing = new Map<Level, string[]>();
  const shardsRoot = data('geo_shards');
  const readRows = loadGeoShardRowsReader(root);
  type PartRef = { key: string; ids?: string[]; file?: string; rows?: number };
  const manifests = new Map<Level, PartRef[]>();
  const partsOf = (level: Level): PartRef[] => {
    let m = manifests.get(level);
    if (!m) {
      try { const doc = json<{ parts?: PartRef[] }>(`geo_shards/${level}-parts.json`); m = Array.isArray(doc?.parts) ? doc.parts : []; } catch { m = []; }
      manifests.set(level, m);
    }
    return m;
  };
  /** geo_shards-relative part files of one geography, in the order readGeoShardRows reads them (mirrors its file rule: state = each part's file; other levels = ids filter, `{id}` template or <level>/<id>.<key>.json) */
  const partRels = (level: Level, id: string): { key: string; rel: string; rows?: number }[] => {
    const out: { key: string; rel: string; rows?: number }[] = [];
    for (const p of partsOf(level)) {
      if (level !== 'state' && p.ids && !p.ids.includes(id)) continue;
      out.push({ key: p.key, rel: level === 'state' ? (p.file as string) : p.file ? p.file.replace('{id}', id) : `${level}/${id}.${p.key}.json`, rows: p.rows });
    }
    return out;
  };
  const coreFile = (level: Level, id: string) => data(`geo_shards/${level}/${encodeURIComponent(id)}.json`);
  const readJson = (abs: string) => JSON.parse(strip(fs.readFileSync(abs, 'utf8'))) as GeoShard;
  const indexDoc = (): { levels?: Record<string, Record<string, { rows?: number }>> } => { try { return json('geo_shards/index.json'); } catch { return {}; } };
  let indexCache: ReturnType<typeof indexDoc> | null = null;
  return {
    root,
    registry,
    registryDoc,
    shardIds(level) {
      let l = listing.get(level);
      if (!l) {
        const files = fs.readdirSync(data(`geo_shards/${level}`)).filter((f) => f.endsWith('.json'));
        const stems = files.map((f) => decodeURIComponent(f.slice(0, -5)));
        // a part file is not a geography: drop every file a manifest names as the part of some geography
        const partSet = new Set<string>();
        for (const st of stems) for (const r of partRels(level, st)) partSet.add(r.rel);
        l = files.filter((f) => !partSet.has(`${level}/${f}`)).map((f) => decodeURIComponent(f.slice(0, -5))).sort();
        listing.set(level, l);
      }
      return l;
    },
    loadShard(level, id) {
      const p = coreFile(level, id);
      if (!fs.existsSync(p)) return null;
      return readJson(p);
    },
    rows(level, id) {
      if (!fs.existsSync(coreFile(level, id))) return null;
      return readRows(shardsRoot, level, id, decodeShard);
    },
    fileRows(level, id) {
      try {
        const core = decodeShard(readJson(coreFile(level, id))).length;
        const parts: Record<string, number> = {};
        let total = core;
        for (const r of partRels(level, id)) { const n = decodeShard(readJson(data(`geo_shards/${r.rel}`))).length; parts[r.key] = n; total += n; }
        return { core, parts, total };
      } catch { return null; }
    },
    indexRows(level, id) {
      indexCache ??= indexDoc();
      const n = indexCache.levels?.[level]?.[id]?.rows;
      return typeof n === 'number' ? n : null;
    },
    shardHash(level, id) {
      try {
        const h = crypto.createHash('sha256').update(fs.readFileSync(coreFile(level, id)));
        for (const r of partRels(level, id)) h.update(`\u0000${r.rel}\u0000`).update(fs.readFileSync(data(`geo_shards/${r.rel}`)));
        return h.digest('hex');
      } catch { return null; }
    },
    crosswalk: json('geo_crosswalk.json'),
    json,
  };
}

// ─── the universe of one geography ──────────────────────────────────────────────

export interface UCell {
  id: string; measure: string; race: string; period: string;
  cls: CellClass;
  /** value in the registry's own scale, published cells only */
  value: number | null;
  /** the published margin of error (same unit as the value), when the row has one */
  moe: number | null;
  /** the rows of this cell disagree (two different values) */
  conflict: boolean;
  /** a conflict where more than one row is a published number */
  conflictPublished: boolean;
}
export const uKey = (id: string, measure: string, race: string, period: string) => `${id}\u0000${measure}\u0000${race}\u0000${period}`;

/** every cell of the geography: one per (indicator, measure, race group, period); duplicate rows are merged and a disagreement is flagged */
export function buildUniverse(rows: readonly DecodedRow[], registry: Registry): Map<string, UCell> {
  const out = new Map<string, UCell>();
  for (const r of rows) {
    const measure = r.measure ?? '';
    const meta = registry.get(r.indicator_id, measure || undefined);
    const unit = meta?.unit ?? r.unit ?? '';
    const period = yearKeyOf(r.year);
    const race = String(r.race_group ?? '').trim() || 'unknown';
    const pub = publishedValue({ value: r.value, suppressed: r.suppressed as never, suppression_reason: r.suppression_reason, moe: r.moe as never, unit }, unit);
    const k = uKey(r.indicator_id, measure, race, period);
    const prev = out.get(k);
    if (!prev) { out.set(k, { id: r.indicator_id, measure, race, period, cls: pub != null ? 'P' : 'F', value: pub, moe: typeof r.moe === 'number' ? r.moe : null, conflict: false, conflictPublished: false }); continue; }
    // a second row for the same cell
    if (prev.cls === 'P' && pub != null) {
      if (prev.value !== pub) { prev.conflict = true; prev.conflictPublished = true; }
    } else if (prev.cls === 'P' || pub != null) {
      prev.conflict = true;
      if (prev.cls !== 'P') { prev.cls = 'P'; prev.value = pub; prev.moe = typeof r.moe === 'number' ? r.moe : null; }
    }
  }
  return out;
}

// ─── counters and records ───────────────────────────────────────────────────────

export class Counter {
  readonly map = new Map<string, number>();
  add(key: string, n = 1): void { this.map.set(key, (this.map.get(key) ?? 0) + n); }
  get(key: string): number { return this.map.get(key) ?? 0; }
}

/** tally key: tool | class | status | why | domain | level | race | endYear */
export const cellKey = (tool: Tool, cls: CellClass, status: Status, why: string, domain: string, level: Level, race: string, year: number): string =>
  `${tool}|${cls}|${status}|${why}|${domain}|${level}|${race}|${year}`;

export interface DropSeries {
  tool: Tool; cls: CellClass; level: Level; geo: string; indicator_id: string; measure: string; domain: string; race: string;
  layer: Layer; detail: string; years: string[];
}
export interface AccuracyFailure { tool: Tool; check: string; level: Level; geo: string; indicator_id: string; race?: string; detail: string }

export interface RunOptions {
  root?: string;
  levels?: Level[];
  /** evenly spaced geographies per level (plus anchors); omitted = every geography */
  perLevel?: number;
  anchors?: { level: Level; id: string }[];
  tools?: Tool[];
  collectDrops?: boolean;
  /** run the ranked-gap builds per geography and check them (default true) */
  rankingChecks?: boolean;
  /** CNA race-table checks: 'all' years of every indicator, or only the default year (default 'default') */
  cnaTableYears?: 'all' | 'default';
  /** run the accuracy cross-checks (records, race tables) on EVERY geography; default: state, county, the anchors and 1 in ACCURACY_EVERY of the others (the coverage proof itself always covers every cell) */
  deepAccuracy?: boolean;
  /** per-geography result cache (hash-keyed): a geography whose shard, registry, code and reach are unchanged is not re-checked. `salt` carries everything that is not the shard itself */
  cache?: { dir: string; salt: string };
  onGeo?: (level: Level, id: string, i: number, total: number) => void;
}

export interface RunResult {
  counts: Counter;
  drops: DropSeries[];
  accuracy: AccuracyFailure[];
  accuracyChecked: Counter;
  geosEvaluated: { level: Level; id: string; universeCells: number; publishedCells: number; flaggedCells: number; conflicts: number; /** decoded rows the harness read (core + parts) */ rows: number; coreRows: number; partRows: Record<string, number>; /** rows geo_shards/index.json records (the unsplit total); null when not indexed */ indexRows: number | null }[];
  seenIds: Set<string>;
  /** shard format versions seen, and how many geographies of each level have at least one published cell in each Grant Builder domain */
  shardVersions: Record<string, number>;
  domainPresence: Record<string, Record<string, number>>;
  /** series completeness (every period of an indicator has a cell for every race group of the geography, a value or a flag with a reason) */
  completeness: { gbSeries: number; gbIncompleteSeries: number; gbCellsWithoutReason: number; cnaRaceRows: number; cnaRowsWithoutReason: number };
  /** per-stage wall time (ms) and call counts, geographies served from the cache, and peak resident memory */
  timings: Record<string, { ms: number; n: number }>;
  cacheHits: number;
  cacheMisses: number;
  peakRssMB: number;
  options: { tools: Tool[]; levels: Level[] };
}

export function pickGeos(data: DataAccess, levels: Level[], perLevel: number | undefined, anchors: { level: Level; id: string }[] = []): { level: Level; id: string }[] {
  const out: { level: Level; id: string }[] = [];
  for (const level of levels) {
    const ids = data.shardIds(level);
    let chosen = ids;
    if (perLevel && perLevel < ids.length) {
      const step = ids.length / perLevel;
      chosen = Array.from(new Set(Array.from({ length: perLevel }, (_, i) => ids[Math.floor(i * step)])));
    }
    const set = new Set(chosen);
    for (const a of anchors) if (a.level === level && ids.includes(a.id)) set.add(a.id);
    for (const id of [...set].sort()) out.push({ level, id });
  }
  return out;
}

// ─── reasons ────────────────────────────────────────────────────────────────────

/** why the Grant Builder's eligibility rule (the real eligibleForRaceComparison) rejects a registry entry */
function gbIneligibleDetail(registryMeta: IndicatorMeta | undefined): { kind: 'excluded' | 'whitelist'; detail: string } | null {
  // eligibleForRaceComparison is a type guard: keep a plain reference so the narrowing below does not turn meta into never
  const eligible: boolean = eligibleForRaceComparison(registryMeta);
  if (eligible) return null;
  const meta = registryMeta as IndicatorMeta | undefined;
  if (!meta) return { kind: 'whitelist', detail: 'unregistered_indicator' };
  if (meta.hidden) return { kind: 'excluded', detail: 'hidden_denominator' };
  if (meta.supersededBy) return { kind: 'excluded', detail: 'superseded' };
  if (meta.composition) return { kind: 'excluded', detail: 'composition_share' };
  if (meta.comparableAcrossRaces !== true) return { kind: 'excluded', detail: 'not_comparable_across_races' };
  if (meta.measureType && !['rate', 'share', 'median', 'mean', 'per_capita'].includes(meta.measureType)) return { kind: 'excluded', detail: `measure_type_${meta.measureType}` };
  return { kind: 'whitelist', detail: `unit_${meta.unit}_not_supported` };
}

/** the scale a registry 'proportion' is shown at */
const scaleOf = (meta: IndicatorMeta | undefined) => (meta?.unit === 'proportion' ? 100 : 1);
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** a superseded indicator is a reasoned exclusion only if the replacement the registry names carries the same cell (race, period): returns 'equal' | 'differs' | 'missing' */
function twinState(registry: Registry, universe: Map<string, UCell>, byIdRP: Map<string, UCell[]>, meta: IndicatorMeta | undefined, c: UCell): 'equal' | 'differs' | 'missing' {
  if (!meta?.supersededBy) return 'missing';
  if (byIdRP.size === 0) for (const u of universe.values()) { const k = `${u.id}\u0000${u.race}\u0000${u.period}`; byIdRP.set(k, [...(byIdRP.get(k) ?? []), u]); }
  const twins = byIdRP.get(`${meta.supersededBy}\u0000${c.race}\u0000${c.period}`) ?? [];
  if (twins.length === 0) return 'missing';
  if (c.cls === 'F') return 'equal';
  const pub = twins.filter((t) => t.cls === 'P');
  if (pub.length === 0) return 'differs';
  // the replacement may be stored at fewer decimals (0.472053 vs 0.47): equal within half a unit of its registry precision
  return pub.some((t) => {
    const tm = registry.get(t.id, t.measure || undefined);
    const tol = 0.5 * Math.pow(10, -Math.min(tm?.decimals ?? 6, meta.decimals ?? 6)) * Math.max(1, scaleOf(tm)) + 1e-9;
    return Math.abs((t.value as number) * scaleOf(tm) - (c.value as number) * scaleOf(meta)) <= tol;
  }) ? 'equal' : 'differs';
}

/** the CNA's per-cell status is classified lazily and is costly: the full universe is matched on the cheap source-level fact, every DEEP_EVERY-th cell (deterministic hash of its key) also on its classified status and value */
export const DEEP_EVERY = 40;
/** the geographies (besides state, counties and anchors) whose records and race tables get the full accuracy cross-checks unless deepAccuracy is set */
export const ACCURACY_EVERY = 4;
function deepSample(key: string, every: number = DEEP_EVERY): boolean {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % every === 0;
}

// ─── the main evaluation ────────────────────────────────────────────────────────

export function run(data: DataAccess, opts: RunOptions = {}): RunResult {
  const tools = opts.tools ?? ['gb', 'cna'];
  const levels = opts.levels ?? LEVELS;
  const collect = opts.collectDrops !== false;
  const rankingChecks = opts.rankingChecks !== false;
  const allCounts = new Counter();
  const allDrops: DropSeries[] = [];
  const allAccuracy: AccuracyFailure[] = [];
  const allChecked = new Counter();
  const allGeos: RunResult['geosEvaluated'] = [];
  const allSeen = new Set<string>();
  const allVersions: Record<string, number> = {};
  const allDomainPresence: Record<string, Record<string, number>> = {};
  const allCompleteness = { gbSeries: 0, gbIncompleteSeries: 0, gbCellsWithoutReason: 0, cnaRaceRows: 0, cnaRowsWithoutReason: 0 };
  const timings: Record<string, { ms: number; n: number }> = {};
  let peakRss = 0;
  let cacheHits = 0;
  let cacheMisses = 0;
  const stamp = (name: string, from: number): number => { const now = performance.now(); (timings[name] ??= { ms: 0, n: 0 }).ms += now - from; timings[name].n++; return now; };
  // one geography's contribution: what the cache stores and what the totals absorb
  type Part = { counts: [string, number][]; checked: [string, number][]; drops: DropSeries[]; accuracy: AccuracyFailure[]; geos: RunResult['geosEvaluated']; seen: string[]; versions: Record<string, number>; dp: Record<string, Record<string, number>>; comp: typeof allCompleteness };
  const absorb = (part: Part) => {
    for (const [k, v] of part.counts) allCounts.add(k, v);
    for (const [k, v] of part.checked) allChecked.add(k, v);
    for (const d of part.drops) allDrops.push(d);
    for (const a of part.accuracy) allAccuracy.push(a);
    for (const g of part.geos) allGeos.push(g);
    for (const i of part.seen) allSeen.add(i);
    for (const [k, v] of Object.entries(part.versions)) allVersions[k] = (allVersions[k] ?? 0) + v;
    for (const [lv, m] of Object.entries(part.dp)) for (const [d, n] of Object.entries(m)) { const t = (allDomainPresence[lv] ??= {}); t[d] = (t[d] ?? 0) + n; }
    for (const k of Object.keys(allCompleteness) as (keyof typeof allCompleteness)[]) allCompleteness[k] += part.comp[k];
  };
  const cacheFile = (key: string) => (opts.cache ? path.join(opts.cache.dir, `${key}.json`) : null);
  const registry = data.registry;

  const geos = pickGeos(data, levels, opts.perLevel, opts.anchors);
  let t = performance.now();
  const stateHash = data.shardHash('state', '31') ?? '';
  const stateRows = data.rows('state', '31') ?? [];
  const stateUniverse = buildUniverse(stateRows, registry);
  const stateAllByInd = new Map<string, number[]>();
  for (const c of stateUniverse.values()) if (c.race === 'all' && c.cls === 'P') {
    const k = `${c.id}\u0000${c.measure}`;
    stateAllByInd.set(k, [...(stateAllByInd.get(k) ?? []), (c.value as number) * scaleOf(registry.get(c.id, c.measure || undefined))]);
  }

  // which crosswalk geographies each tool can reach (the loader layer, evaluated per tool)
  const reach = reachability(data);
  t = stamp('state shard + reference index', t);

  for (let gi = 0; gi < geos.length; gi++) {
    const { level, id } = geos[gi];
    opts.onGeo?.(level, id, gi, geos.length);
    let t0 = performance.now();
    // cache: the key is everything this geography's result depends on (its shard bytes, the State Average shard, registry/code/options via salt, reach)
    let key: string | null = null;
    if (opts.cache) {
      const h = data.shardHash(level, id);
      if (!h) continue;
      key = crypto.createHash('sha256').update([opts.cache.salt, level, id, h, level === 'state' ? '' : stateHash, reach.gb(level, id), reach.cna(level, id), tools.join(','), rankingChecks, opts.cnaTableYears ?? 'default', collect].join('|')).digest('hex').slice(0, 32);
      const f = cacheFile(key)!;
      try { absorb(JSON.parse(fs.readFileSync(f, 'utf8')) as Part); cacheHits++; stamp('cache hit', t0); continue; } catch { /* miss */ }
      cacheMisses++;
    }
    // this geography's own accumulators (the totals above absorb them at the end of the loop body)
    const counts = new Counter();
    const drops: DropSeries[] = [];
    const accuracy: AccuracyFailure[] = [];
    const accuracyChecked = new Counter();
    const geosEvaluated: RunResult['geosEvaluated'] = [];
    const seenIds = new Set<string>();
    const shardVersions: Record<string, number> = {};
    const domainPresence: Record<string, Record<string, number>> = {};
    const completeness = { gbSeries: 0, gbIncompleteSeries: 0, gbCellsWithoutReason: 0, cnaRaceRows: 0, cnaRowsWithoutReason: 0 };
    const shard = data.loadShard(level, id);
    if (!shard) continue;
    const rows = data.rows(level, id) ?? [];
    shardVersions[`v${(shard as { v?: number }).v ?? 1}`] = (shardVersions[`v${(shard as { v?: number }).v ?? 1}`] ?? 0) + 1;
    t0 = stamp('read + decode shard', t0);
    const universe = buildUniverse(rows, registry);
    t0 = stamp('build universe', t0);
    for (const c of universe.values()) seenIds.add(c.id);
    {
      const doms = new Set<string>();
      for (const c of universe.values()) if (c.cls === 'P') doms.add(normalizeDataDomain(registry.get(c.id, c.measure || undefined)?.domain ?? 'unknown'));
      const dp = (domainPresence[level] ??= {});
      for (const d of doms) dp[d] = (dp[d] ?? 0) + 1;
      dp['(geographies)'] = (dp['(geographies)'] ?? 0) + 1;
    }
    let pCells = 0, fCells = 0, conflicts = 0;
    for (const c of universe.values()) { if (c.cls === 'P') pCells++; else fCells++; if (c.conflict) conflicts++; }
    {
      // the split must lose nothing: core + parts decode to exactly the rows the builder indexed BEFORE the split (and each part to the rows its manifest declares)
      const fr = data.fileRows(level, id);
      const indexRows = data.indexRows(level, id);
      geosEvaluated.push({ level, id, universeCells: universe.size, publishedCells: pCells, flaggedCells: fCells, conflicts, rows: rows.length, coreRows: fr?.core ?? rows.length, partRows: fr?.parts ?? {}, indexRows });
      accuracyChecked.add(`${tools[0]}:parts_row_count`);
      if (indexRows !== null && rows.length !== indexRows) accuracy.push({ tool: tools[0], check: 'parts_row_count', level, geo: id, indicator_id: '(loader)', detail: `read ${rows.length} rows (core ${fr?.core ?? '?'} + parts ${JSON.stringify(fr?.parts ?? {})}) but geo_shards/index.json counts ${indexRows} for the unsplit shard (loader layer, shared by both tools)` });
      else if (fr && fr.total !== rows.length) accuracy.push({ tool: tools[0], check: 'parts_row_count', level, geo: id, indicator_id: '(loader)', detail: `readGeoShardRows returned ${rows.length} rows but the core and part files hold ${fr.total}` });
    }
    const scope = SCOPE_OF[level];
    const series = new Map<string, DropSeries>();
    const byIdRP = new Map<string, UCell[]>();

    const note = (tool: Tool, c: UCell, status: Status, why: string, detail: string, meta: IndicatorMeta | undefined) => {
      const domain = normalizeDataDomain(meta?.domain ?? 'unknown');
      counts.add(cellKey(tool, c.cls, status, why, domain, level, c.race, periodEndYear(c.period)));
      if (status === 'dropped' && collect) {
        const k = `${tool}|${c.cls}|${c.id}|${c.measure}|${c.race}|${why}|${detail}`;
        let d = series.get(k);
        if (!d) { d = { tool, cls: c.cls, level, geo: id, indicator_id: c.id, measure: c.measure, domain, race: c.race, layer: why as Layer, detail, years: [] }; series.set(k, d); }
        d.years.push(c.period);
      }
    };
    const acc = (a: AccuracyFailure) => accuracy.push(a);

    // ─── Grant Builder ───
    if (tools.includes('gb')) {
      const reachable = reach.gb(level, id);
      const matrix: IndicatorRaceYear[] = buildRaceYearMatrix({
        rows, referenceRows: level === 'state' ? undefined : stateRows, domains: GB_ALL_DOMAINS as unknown as string[], domainOf: normalizeDataDomain, registry, scope,
      });
      const mcells = new Map<string, { status: string; value: number | null; reason: string | null }>();
      const matrixKeys = new Set<string>();
      for (const ind of matrix) {
        matrixKeys.add(`${ind.indicator_id}\u0000${ind.measure}`);
        for (const s of ind.races) ind.periods.forEach((p, i) => { const c = s.cells[i]; mcells.set(uKey(ind.indicator_id, ind.measure, s.race, p.period), { status: c.status, value: c.value, reason: c.reason ?? null }); });
      }
      // completeness: every race series spans every period of its indicator, and a cell without a number says why
      for (const ind of matrix) for (const ser of ind.races) {
        completeness.gbSeries++;
        if (ser.cells.length !== ind.periods.length) { completeness.gbIncompleteSeries++; acc({ tool: 'gb', check: 'series_spans_every_period', level, geo: id, indicator_id: ind.indicator_id, race: ser.race, detail: `${ser.cells.length} cells for ${ind.periods.length} periods` }); }
        for (const c of ser.cells) if (c.status !== 'published' && !(c.reason ?? '').trim()) { completeness.gbCellsWithoutReason++; acc({ tool: 'gb', check: 'flagged_cell_has_reason', level, geo: id, indicator_id: ind.indicator_id, race: ser.race, detail: `${c.period} ${c.status}` }); }
      }
      const isAnchor = !!opts.anchors?.some((a) => a.level === level && a.id === id);
      const accuracyHere = !!opts.deepAccuracy || level === 'state' || level === 'county' || isAnchor || deepSample(`geo|${level}:${id}`, ACCURACY_EVERY);
      const records = accuracyHere ? coverageRecords(matrix) : [];
      if (accuracyHere) accuracyChecked.add('gb:records_equal_matrix_cells');
      const seriesCells = matrix.reduce((n, ind) => n + (ind.races.length + (ind.reference ? 1 : 0)) * ind.periods.length, 0);
      if (accuracyHere && records.length !== seriesCells) acc({ tool: 'gb', check: 'records_equal_matrix_cells', level, geo: id, indicator_id: '*', detail: `${records.length} records vs ${seriesCells} matrix cells` });

      for (const c of universe.values()) {
        const meta = registry.get(c.id, c.measure || undefined);
        if (!reachable) { note('gb', c, 'dropped', 'loader', 'geography_not_reachable_by_the_tool', meta); continue; }
        const m = mcells.get(uKey(c.id, c.measure, c.race, c.period));
        if (m) {
          const scale = scaleOf(meta);
          if (c.cls === 'P') {
            if (m.status === 'published' && m.value != null && close(m.value, (c.value as number) * scale)) { note('gb', c, 'carried', 'matrix_cell', '', meta); continue; }
            if (m.status === 'published') { acc({ tool: 'gb', check: 'value_equals_shard_cell', level, geo: id, indicator_id: c.id, race: c.race, detail: `period ${c.period}: matrix ${m.value} vs shard ${(c.value as number) * scale}${c.conflictPublished ? ' (the shard holds two different published values for this cell)' : ''}` }); note('gb', c, 'carried', 'matrix_cell_value_differs', '', meta); continue; }
            // the tool's reliability standard (CV above 30%, thin groups ...) is stricter than the display guard: a published cell carried with a stated reason is carried, flagged
            const cv = c.moe != null && (c.value as number) > 0 ? c.moe / 1.645 / (c.value as number) : null;
            // (an 'unreliable' cell whose reason names the Atlas reliability standard was withheld by the full classifier, the one the ranked gaps use: effective sample size, interval width, CV)
            if (m.reason && (m.status !== 'unreliable' || (cv != null && cv > 0.3) || /Atlas reliability standard: /.test(m.reason))) { note('gb', c, 'carried', `flagged_by_reliability_standard:${m.status}`, '', meta); continue; }
            acc({ tool: 'gb', check: 'published_cell_carried_as_flagged', level, geo: id, indicator_id: c.id, race: c.race, detail: `period ${c.period}: shard publishes ${c.value} (moe ${c.moe}), matrix says ${m.status}${m.reason ? '' : ' with no reason'}` });
            note('gb', c, 'dropped', 'unexplained', `published value carried as ${m.status} without a justified reason`, meta);
          } else {
            if (m.status !== 'published') { note('gb', c, 'carried', 'flagged_cell', '', meta); continue; }
            acc({ tool: 'gb', check: 'flagged_cell_published', level, geo: id, indicator_id: c.id, race: c.race, detail: `period ${c.period}: shard cell is suppressed/unreliable but the matrix publishes ${m.value}` });
            note('gb', c, 'carried', 'flagged_cell_published_in_error', '', meta);
          }
          continue;
        }
        // not in the matrix: explain why
        const g = gbIneligibleDetail(meta);
        const domain = normalizeDataDomain(meta?.domain ?? 'unknown');
        // since release gate B6 the Grant Builder drops a superseded series only where its replacement carries every cell (lib/superseded-cells.ts); a superseded
        // series the replacement does not fully carry is in the matrix and its cells are carried above. A cell that is not in the matrix is therefore a reasoned
        // exclusion only if the replacement has this very cell (eligibleForRaceComparison no longer rejects a superseded id, so test the registry field itself).
        if (meta?.supersededBy && !meta.hidden) {
          const tw = twinState(registry, universe, byIdRP, meta, c);
          if (tw === 'missing') note('gb', c, 'dropped', 'whitelist', `superseded_by_${meta?.supersededBy}_which_lacks_this_cell`, meta);
          else {
            if (tw === 'differs') acc({ tool: 'gb', check: 'superseded_value_differs_from_replacement', level, geo: id, indicator_id: c.id, race: c.race, detail: `${c.period}: ${meta?.supersededBy} publishes a different value` });
            note('gb', c, 'excluded', 'superseded_replacement_carries_cell', 'superseded', meta);
          }
        } else if (g && g.kind === 'excluded') note('gb', c, 'excluded', `registry_not_comparable:${g.detail}`, g.detail, meta);
        else if (g) note('gb', c, 'dropped', 'whitelist', g.detail, meta);
        else if (!(GB_ALL_DOMAINS as readonly string[]).includes(domain)) note('gb', c, 'dropped', 'whitelist', `domain_${domain}_not_in_grant_builder`, meta);
        else if (!periodEndYear(c.period)) note('gb', c, 'dropped', 'year_filter', `undated_or_unparseable_period_${c.period}`, meta);
        else if (!matrixKeys.has(`${c.id}\u0000${c.measure}`)) note('gb', c, 'dropped', 'whitelist', 'measure_label_collision_removed_by_builder', meta);
        else note('gb', c, 'dropped', 'unexplained', 'indicator is in the matrix but this race/period cell is not', meta);
      }
      // consistency of the matrix: nothing published in the matrix that the shard does not hold
      for (const [k, m] of mcells) {
        accuracyChecked.add('gb:matrix_cell_exists_in_shard');
        if (m.status === 'published' && !universe.get(k)) acc({ tool: 'gb', check: 'matrix_cell_exists_in_shard', level, geo: id, indicator_id: k.split('\u0000')[0], detail: `matrix publishes a value for ${k.replace(/\u0000/g, '/')} that the shard does not hold` });
      }
      if (accuracyHere) gbRecordChecks(records, matrix, level, id, stateAllByInd, registry, accuracyChecked, acc);
      if (rankingChecks) gbRankingChecks(rows, level === 'state' ? undefined : stateRows, level, id, scope, registry, matrix, accuracyChecked, acc);
    }

    t0 = stamp('grant builder: matrix, records, checks', t0);
    // ─── CNA ───
    if (tools.includes('cna')) {
      const reachable = reach.cna(level, id);
      const cov = buildCoverage(rows, registry, { level });
      const excludedIds = new Map<string, string>();
      for (const e of cov.excluded) excludedIds.set(`${e.id}\u0000${e.measure}`, e.reason);
      for (const c of universe.values()) {
        const meta = registry.get(c.id, c.measure || undefined);
        if (!reachable) { note('cna', c, 'dropped', 'loader', 'geography_not_selectable_in_the_cna', meta); continue; }
        const entry = cov.entries[`${c.id}\u0000${c.measure}`];
        const cell = entry?.byRace[c.race]?.[c.period];
        if (cell && !deepSample(`${c.id}|${c.measure}|${c.race}|${c.period}|${id}`)) {
          // cheap path (the CNA classifies a cell's status lazily and the classification is costly): the tool HOLDS the cell, and for a published value the
          // source-level fact `hasValue` is true. The status/value of the cell is verified on a deterministic 1-in-DEEP_EVERY sample and by cnaChecks below.
          if (c.cls === 'P' && !cell.hasValue) {
            if (c.conflict) { note('cna', c, 'excluded', 'conflicting_duplicate_rows', 'two source rows disagree; the tool shows neither', meta); acc({ tool: 'cna', check: 'conflicting_duplicate_cells_in_shard', level, geo: id, indicator_id: c.id, race: c.race, detail: `period ${c.period}` }); }
            else { acc({ tool: 'cna', check: 'published_cell_carried_as_flagged', level, geo: id, indicator_id: c.id, race: c.race, detail: `period ${c.period}: shard publishes ${c.value}, the coverage cell has no source value` }); note('cna', c, 'dropped', 'unexplained', 'published value not held (hasValue false)', meta); }
          } else note('cna', c, 'carried', c.cls === 'P' ? 'coverage_cell' : 'flagged_cell', '', meta);
          continue;
        }
        if (cell) {
          if (c.cls === 'P') {
            if (cell.status === 'published' && cell.value != null && close(cell.value, c.value as number)) { note('cna', c, 'carried', 'coverage_cell_checked', '', meta); continue; }
            if (cell.status === 'published') { acc({ tool: 'cna', check: 'value_equals_shard_cell', level, geo: id, indicator_id: c.id, race: c.race, detail: `period ${c.period}: coverage ${cell.value} vs shard ${c.value}` }); note('cna', c, 'carried', 'coverage_cell_value_differs', '', meta); continue; }
            if (c.conflict && cell.status === 'not_published') { note('cna', c, 'excluded', 'conflicting_duplicate_rows', 'two source rows disagree; the tool shows neither', meta); acc({ tool: 'cna', check: 'conflicting_duplicate_cells_in_shard', level, geo: id, indicator_id: c.id, race: c.race, detail: `period ${c.period}` }); continue; }
            if (cell.reason) { note('cna', c, 'carried', `flagged_by_reliability_standard:${cell.status}`, '', meta); continue; }
            acc({ tool: 'cna', check: 'published_cell_carried_as_flagged', level, geo: id, indicator_id: c.id, race: c.race, detail: `period ${c.period}: shard publishes ${c.value}, coverage says ${cell.status} with no reason` });
            note('cna', c, 'dropped', 'unexplained', `published value carried as ${cell.status} without a reason`, meta);
          } else {
            if (cell.status !== 'published') { note('cna', c, 'carried', 'flagged_cell_checked', '', meta); continue; }
            acc({ tool: 'cna', check: 'flagged_cell_published', level, geo: id, indicator_id: c.id, race: c.race, detail: `period ${c.period}` });
            note('cna', c, 'carried', 'flagged_cell_published_in_error', '', meta);
          }
          continue;
        }
        const ex = excludedIds.get(`${c.id}\u0000${c.measure}`);
        if (ex && ex.startsWith('superseded')) {
          const tw = twinState(registry, universe, byIdRP, meta, c);
          if (tw === 'missing') note('cna', c, 'dropped', 'whitelist', `superseded_by_${meta?.supersededBy}_which_lacks_this_cell`, meta);
          else {
            if (tw === 'differs') acc({ tool: 'cna', check: 'superseded_value_differs_from_replacement', level, geo: id, indicator_id: c.id, race: c.race, detail: `${c.period}: ${meta?.supersededBy} publishes a different value` });
            note('cna', c, 'excluded', 'superseded_replacement_carries_cell', ex, meta);
          }
        } else if (ex) note('cna', c, 'excluded', 'registry_hidden_denominator', ex, meta);
        else if (entry) note('cna', c, 'dropped', 'unexplained', 'indicator is in the coverage but this race/period cell is not', meta);
        else note('cna', c, 'dropped', 'unexplained', 'indicator missing from the coverage', meta);
      }
      if (opts.deepAccuracy || level === 'state' || level === 'county' || !!opts.anchors?.some((a) => a.level === level && a.id === id) || deepSample(`geo|${level}:${id}`, ACCURACY_EVERY)) cnaChecks(cov, universe, registry, level, id, opts.cnaTableYears ?? 'default', accuracyChecked, acc, completeness);
    }
    for (const s of series.values()) drops.push(s);
    stamp('cna: coverage, classification, checks', t0);
    const part: Part = { counts: [...counts.map], checked: [...accuracyChecked.map], drops, accuracy, geos: geosEvaluated, seen: [...seenIds], versions: shardVersions, dp: domainPresence, comp: completeness };
    absorb(part);
    if (key) { try { fs.mkdirSync(opts.cache!.dir, { recursive: true }); const f = cacheFile(key)!; const tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(part)); fs.renameSync(tmp, f); } catch { /* cache is best effort */ } }
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
  }
  peakRss = Math.max(peakRss, process.memoryUsage().rss);
  return { counts: allCounts, drops: allDrops, accuracy: allAccuracy, accuracyChecked: allChecked, geosEvaluated: allGeos, seenIds: allSeen, shardVersions: allVersions, domainPresence: allDomainPresence, completeness: allCompleteness, timings, cacheHits, cacheMisses, peakRssMB: Math.round(peakRss / 1048576), options: { tools, levels } };
}

// ─── reachability (the loader layer) ────────────────────────────────────────────

/** which shards each tool can reach from its geography picker: GB through the typed ZIP / county / city / tract / statewide modes, CNA through the geography options */
export function reachability(data: DataAccess): { gb: (level: Level, id: string) => boolean; cna: (level: Level, id: string) => boolean } {
  const cwSet = new Set<string>();
  const cnaSet = new Set<string>();
  const cnaTypes = cnaPickerTypes(data.root);
  for (const g of data.crosswalk) {
    const ref = shardRefFor(g);
    if (ref) cwSet.add(`${ref.level}:${ref.id}`);
    if (ref && cnaTypes.has(g.geography_type)) cnaSet.add(`${ref.level}:${ref.id}`);
  }
  return {
    // GB accepts a raw 5-digit ZIP even when it is not in the crosswalk (component resolveLocation), so every ZIP shard is reachable
    gb: (level, id) => level === 'state' || level === 'zcta' || cwSet.has(`${level}:${id}`),
    cna: (level, id) => level === 'state' || cnaSet.has(`${level}:${id}`),
  };
}

/** the geography types app/cna/page.tsx offers in the picker (static read of its buildGeoOptions filter) */
export function cnaPickerTypes(root: string): Set<string> {
  const out = new Set<string>();
  try {
    const src = fs.readFileSync(path.join(root, 'app', 'cna', 'page.tsx'), 'utf8');
    const fn = src.match(/function buildGeoOptions[\s\S]*?\n}\n/)?.[0] ?? '';
    for (const t of fn.matchAll(/geography_type\s*===\s*'([a-z]+)'/g)) out.add(t[1]);
    // a lookup table form: `geography_type in LEVEL_ORDER` with `const LEVEL_ORDER = { county: 0, place: 1, ... }`
    const table = fn.match(/geography_type\s+in\s+([A-Z_]+)/)?.[1];
    if (table) {
      const body = src.match(new RegExp(`const\\s+${table}[^=]*=\\s*\\{([^}]*)\\}`))?.[1] ?? '';
      for (const k of body.matchAll(/([a-z]+)\s*:/g)) out.add(k[1]);
    }
    // ZIP areas and tracts are not shipped in the page props: the client's search box loads the crosswalk and filters it (components/cna-client.tsx)
    const client = fs.readFileSync(path.join(root, 'components', 'cna-client.tsx'), 'utf8');
    for (const m of client.matchAll(/\.filter\(\(g\) => ((?:g\.geography_type === '[a-z]+'(?: \|\| )?)+)\)/g)) for (const t of m[1].matchAll(/'([a-z]+)'/g)) out.add(t[1]);
  } catch { /* unreadable page: handled below */ }
  if (out.size === 0) throw new Error('cnaPickerTypes: could not read the geography levels from app/cna/page.tsx buildGeoOptions (page refactored? update the reader)');
  return out;
}

// ─── Grant Builder accuracy: the flat records ───────────────────────────────────

function gbRecordChecks(
  records: ReturnType<typeof coverageRecords>, matrix: IndicatorRaceYear[], level: Level, geo: string, stateAllByInd: Map<string, number[]>,
  registry: Registry, checked: Counter, acc: (a: AccuracyFailure) => void,
): void {
  const byInd = new Map(matrix.map((m) => [`${m.indicator_id}\u0000${m.measure}`, m]));
  const scopeWords = new Set<string>();
  // O(1) lookups (the first version rescanned every record and rebuilt a race table per record)
  const ownAll = new Map<string, (typeof records)[number]>();
  for (const x of records) if (x.race_key === 'all' && x.status === 'published') ownAll.set(`${x.indicator_id}\u0000${x.measure}\u0000${x.period}`, x);
  const tableLabel = new Map<string, string>();
  const labelOf = (ind: IndicatorRaceYear, period: string): string | undefined => {
    const k = `${ind.indicator_id}\u0000${ind.measure}\u0000${period}`;
    if (!tableLabel.has(k)) tableLabel.set(k, gbRaceTable(ind, period)?.referenceLabel ?? '');
    return tableLabel.get(k) || undefined;
  };
  for (const r of records) {
    const ind = byInd.get(`${r.indicator_id}\u0000${r.measure}`);
    const meta = registry.get(r.indicator_id, r.measure || undefined);
    const fail = (check: string, detail: string) => acc({ tool: 'gb', check, level, geo, indicator_id: r.indicator_id, race: r.race_key, detail });
    scopeWords.add(r.geography_scope);
    checked.add('gb:record_unit_vs_registry');
    const wantUnit = meta?.unit === 'proportion' ? 'percent_0_100' : meta?.unit;
    if (!meta || r.unit !== wantUnit) fail('record_unit_vs_registry', `${r.unit} vs ${meta?.unit}`);
    checked.add('gb:record_race_basis_vs_registry');
    const basis = registry.raceBasis(r.indicator_id).code as keyof typeof RACE_BASIS_SHORT;
    if (r.race_basis !== (RACE_BASIS_SHORT[basis] ?? '')) fail('record_race_basis_vs_registry', `${r.race_basis} vs ${RACE_BASIS_SHORT[basis]}`);
    if (r.status !== 'published') continue;
    if (r.rate_ratio != null) {
      checked.add('gb:record_ratio_recompute');
      if (r.reference_value == null) {
        // no Nebraska State Average series for this indicator: the ratio was taken against the geography's OWN all-residents value but the text says "Nebraska State Average"
        const own = ownAll.get(`${r.indicator_id}\u0000${r.measure}\u0000${r.period}`);
        if (!own || own.value == null || r.value == null || !close(r.rate_ratio, r.value / own.value)) fail('record_ratio_recompute', 'ratio present without a published reference');
        else if (level !== 'state') {
          // allowed only when the table says so in words ("all residents of this ZIP code") instead of "Nebraska State Average"
          const lab = ind ? labelOf(ind, r.period) : undefined;
          checked.add('gb:ratio_reference_label');
          if (!lab || /nebraska state average/i.test(lab)) fail('ratio_reference_is_local_all_not_state_average', `ratio ${r.rate_ratio.toFixed(3)} is against the geography's own all-residents value (no state series) but the table calls its reference "${lab}"`);
        }
      } else if (r.reference_value === 0 || r.value == null) fail('record_ratio_recompute', 'zero or missing reference');
      else if (!close(r.rate_ratio, r.value / r.reference_value)) fail('record_ratio_recompute', `${r.rate_ratio} vs ${r.value / r.reference_value}`);
      checked.add('gb:record_verdict_vs_direction');
      const dir = meta?.direction;
      const rr = r.rate_ratio;
      // direction first (neutral/unregistered = no judgment, even near parity), as in the CNA
      const want = dir !== 'lower_better' && dir !== 'higher_better' ? 'unclassified' : Math.abs(rr - 1) < 0.05 ? 'about_equal' : ((dir === 'lower_better' ? rr > 1 : rr < 1) ? 'worse' : 'better');
      if (r.reading !== want) fail('record_verdict_vs_direction', `${r.reading} vs ${want} (direction ${dir}, ratio ${rr})`);
    }
    // a reference the table itself calls "all residents of this county" (no state series) is checked by the label check above, not against the state shard
    const refIsState = !ind || level === 'state' || /nebraska state average/i.test(labelOf(ind, r.period) ?? 'Nebraska State Average');
    if (r.reference_value != null && r.race_key !== 'ne_state_avg' && ind && level !== 'state' && refIsState) {
      checked.add('gb:reference_traces_to_state_shard');
      const vals = stateAllByInd.get(`${r.indicator_id}\u0000${r.measure}`) ?? [];
      if (!vals.some((v) => close(v, r.reference_value as number))) fail('reference_traces_to_state_shard', `reference ${r.reference_value} is not a published state all-residents value`);
    }
  }
  checked.add('gb:scope_wording_single');
  if (scopeWords.size > 1) acc({ tool: 'gb', check: 'scope_wording_single', level, geo, indicator_id: '*', detail: [...scopeWords].join(' | ') });
  if (level !== 'state' && [...scopeWords].some((w) => /statewide/i.test(w))) acc({ tool: 'gb', check: 'statewide_place_mix', level, geo, indicator_id: '*', detail: [...scopeWords].join(' | ') });
}

// ─── Grant Builder accuracy: the ranked Top Equity Gaps ─────────────────────────

function gbRankingChecks(
  rows: DecodedRow[], referenceRows: DecodedRow[] | undefined, level: Level, geo: string, scope: GapScope, registry: Registry,
  matrix: IndicatorRaceYear[], checked: Counter, acc: (a: AccuracyFailure) => void,
): void {
  const matrixByInd = new Map<string, IndicatorRaceYear[]>();
  for (const m of matrix) matrixByInd.set(m.indicator_id, [...(matrixByInd.get(m.indicator_id) ?? []), m]);
  for (const raceKey of GB_RACE_KEYS) {
    for (const refKey of [REFERENCE_RACE_KEY, 'white']) {
      if (refKey === raceKey) continue;
      const built = buildShardGaps({ rows, referenceRows, domains: GB_ALL_DOMAINS as unknown as string[], domainOf: normalizeDataDomain, primaryRaceKey: raceKey, comparisonRaceKey: refKey, registry, scope });
      const ranked = rankedUniqueGaps(built);
      let prevTier = -1; let prevMag = Infinity;
      const refLabel = refKey === REFERENCE_RACE_KEY ? 'Nebraska State Average' : 'White';
      for (const g of ranked) {
        const meta = registry.get(g.registry_id ?? g.indicator_id);
        const fail = (check: string, detail: string) => acc({ tool: 'gb', check, level, geo, indicator_id: g.indicator_id, race: raceKey, detail });
        // a ranked gap is a cell of the race-year matrix: the two views of one geography agree
        checked.add('gb:ranked_gap_in_matrix');
        const inds = matrixByInd.get(g.indicator_id) ?? [];
        const hit = inds.some((ind) => ind.races.some((s) => s.race === raceKey && s.cells.some((c) => c.status === 'published' && c.value != null && close(c.value, g.black))));
        if (!hit) fail('ranked_gap_in_matrix', `target value ${g.black} is not a published cell of ${raceKey} in the race-year matrix`);
        checked.add('gb:gap_ratio_recompute');
        if (!close(g.black / g.white, g.rate_ratio)) fail('gap_ratio_recompute', `${g.rate_ratio} vs ${g.black / g.white}`);
        checked.add('gb:gap_unit_direction_vs_registry');
        const wantUnit = meta?.unit === 'proportion' ? 'percent_0_100' : meta?.unit;
        if (!meta || g.unit !== wantUnit) fail('gap_unit_direction_vs_registry', `unit ${g.unit} vs registry ${meta?.unit}`);
        if (g.direction !== (meta?.direction === 'neutral' ? undefined : meta?.direction)) fail('gap_unit_direction_vs_registry', `direction ${g.direction} vs registry ${meta?.direction}`);
        checked.add('gb:gap_race_basis_label');
        const cite = citationFor(g, registry);
        if (cite.raceBasisCode !== registry.raceBasis(g.registry_id ?? g.indicator_id).code) fail('gap_race_basis_label', `${cite.raceBasisCode}`);
        checked.add('gb:gap_rendered_line');
        const line = formatGapLine(g, 1, 'Target group', refLabel, registry, geo);
        if (!line.includes(`${g.rate_ratio.toFixed(2)}\u00d7`)) fail('gap_rendered_line', 'ratio text does not match rate_ratio');
        if (!line.includes(RACE_BASIS_SHORT[cite.raceBasisCode])) fail('gap_rendered_line', 'race basis text missing');
        checked.add('gb:gap_scope_matches_geography');
        if (g.scope !== scope) fail('statewide_place_mix', `gap scope ${g.scope} in a ${level} geography`);
        checked.add('gb:gap_rank_order');
        const v = describeGap(g, 'Target group', refLabel).verdict;
        const tier = v === 'worse' ? 0 : v === 'better' ? 2 : 1;
        const mag = g.rate_ratio >= 1 ? g.rate_ratio : 1 / g.rate_ratio;
        if (tier < prevTier || (tier === prevTier && mag > prevMag + 1e-12)) fail('gap_rank_order', `tier ${tier} mag ${mag} after tier ${prevTier} mag ${prevMag}`);
        prevTier = tier; prevMag = mag;
      }
    }
  }
}

// ─── CNA accuracy: the race tables ──────────────────────────────────────────────

function cnaChecks(
  cov: CnaCoverage, universe: Map<string, UCell>, registry: Registry, level: Level, geo: string, years: 'all' | 'default', checked: Counter, acc: (a: AccuracyFailure) => void,
  completeness: { cnaRaceRows: number; cnaRowsWithoutReason: number },
): void {
  // two blocks with the same title cannot be told apart by a reader (registry measure labels that collide)
  const byTitle = new Map<string, string[]>();
  for (const e of Object.values(cov.entries)) { const t = `${e.domain}|${(e as { title?: string }).title ?? e.label}`; byTitle.set(t, [...(byTitle.get(t) ?? []), e.key]); }
  for (const [title, keys] of byTitle) {
    checked.add('cna:block_titles_unique');
    if (keys.length > 1) acc({ tool: 'cna', check: 'block_titles_unique', level, geo, indicator_id: keys[0].split('\u0000')[0], detail: `${keys.length} blocks are titled "${title.split('|')[1]}" (measures ${keys.map((k) => k.split('\u0000')[1] || '(none)').join(', ')})` });
  }
  for (const e of Object.values(cov.entries)) {
    const meta = registry.get(e.id, e.measure || undefined);
    checked.add('cna:entry_vs_registry');
    if (meta && (e.unit !== meta.unit || (e.direction ?? 'neutral') !== (meta.direction ?? 'neutral'))) acc({ tool: 'cna', check: 'entry_vs_registry', level, geo, indicator_id: e.id, detail: `unit ${e.unit}/${meta.unit} direction ${e.direction}/${meta.direction}` });
    const yks = years === 'all' ? e.years.map((y) => y.key) : [defaultYear(e)].filter((x): x is string => !!x);
    for (const yk of yks) {
      const t = cnaRaceTable(e, yk, registry, 'white');
      const ref = universe.get(uKey(e.id, e.measure, 'white', yk));
      for (const r of t.rows) {
        // a race row either has a number or says why not (suppressed, unreliable, not published, not carried by the source for this geography)
        completeness.cnaRaceRows++;
        if (r.value == null && !(r.reason ?? '').trim()) { completeness.cnaRowsWithoutReason++; acc({ tool: 'cna', check: 'race_row_has_value_or_reason', level, geo, indicator_id: e.id, race: r.race, detail: yk }); }
        const u = universe.get(uKey(e.id, e.measure, r.race, yk));
        if (r.value != null) {
          checked.add('cna:table_value_traces_to_shard');
          if (!u || u.cls !== 'P' || !close(u.value as number, r.value)) acc({ tool: 'cna', check: 'table_value_traces_to_shard', level, geo, indicator_id: e.id, race: r.race, detail: `${yk}: table ${r.value} vs shard ${u?.value ?? 'none'}` });
        } else if (u && u.cls === 'P' && !u.conflict && !r.reason) {
          acc({ tool: 'cna', check: 'published_value_missing_from_table', level, geo, indicator_id: e.id, race: r.race, detail: `${yk}: shard publishes ${u.value} but the table row has status ${r.status}` });
        }
        if (r.ratioToReference != null) {
          checked.add('cna:table_ratio_recompute');
          if (!u || !ref || u.cls !== 'P' || ref.cls !== 'P' || !close(r.ratioToReference, (u.value as number) / (ref.value as number))) acc({ tool: 'cna', check: 'table_ratio_recompute', level, geo, indicator_id: e.id, race: r.race, detail: `${yk}: ${r.ratioToReference}` });
          checked.add('cna:table_verdict_vs_direction');
          const dir = meta?.direction;
          const rr = r.ratioToReference;
          const want = dir !== 'lower_better' && dir !== 'higher_better' ? 'unclassified' : Math.abs(rr - 1) < 0.05 ? 'about_equal' : ((dir === 'lower_better' ? rr > 1 : rr < 1) ? 'worse' : 'better');
          // 'not_different': the interval of the ratio spans parity (statistical significance), a deliberate downgrade of worse/better
          const allowed = r.verdict === want || (r.verdict === ('not_different' as string) && (want === 'worse' || want === 'better'));
          if (!allowed) acc({ tool: 'cna', check: 'table_verdict_vs_direction', level, geo, indicator_id: e.id, race: r.race, detail: `${r.verdict} vs ${want}` });
        }
      }
      const ranked = t.rows.filter((r) => r.rank != null && r.value != null);
      if (ranked.length > 1) {
        checked.add('cna:table_rank_monotone');
        const better = (a: number, b: number) => (e.direction === 'lower_better' ? a < b : a > b);
        for (const a of ranked) for (const b of ranked) {
          if (a === b) continue;
          if (better(a.value as number, b.value as number) && (a.rank as number) > (b.rank as number)) acc({ tool: 'cna', check: 'table_rank_monotone', level, geo, indicator_id: e.id, detail: `${yk}: ${a.race}=${a.value} ranked ${a.rank} behind ${b.race}=${b.value} ranked ${b.rank}` });
          if (a.value === b.value && a.rank !== b.rank) acc({ tool: 'cna', check: 'table_rank_ties', level, geo, indicator_id: e.id, detail: `${yk}: ${a.race} and ${b.race} tie at ${a.value}` });
        }
        if (ranked.some((r) => raceKind(r.race) !== 'race')) acc({ tool: 'cna', check: 'table_rank_only_race_groups', level, geo, indicator_id: e.id, detail: yk });
      }
    }
  }
}

// ─── CNA typed constants (the curated indicators) ───────────────────────────────

export interface CnaIndicatorTrace {
  id: string; label: string; kind: 'pair' | 'supplement' | 'none'; verification?: string; bound_ids: string[]; bound_missing_at_state: string[];
  shard_status: 'traced_to_shard' | 'traced_to_flagged_shard_cell' | 'typed_not_in_shard' | 'stale_vs_shard' | 'derived_not_a_cell'; detail: string;
}

/** the curated CNA indicators: each typed value is matched to the state shard (any cell of its bound ids), else flagged by its verification state */
export function curatedCnaTrace(data: DataAccess): { indicators: CnaIndicatorTrace[]; accuracy: AccuracyFailure[]; checked: Counter } {
  const accuracy: AccuracyFailure[] = [];
  const checked = new Counter();
  const hp2030 = data.json<never>('hp2030_benchmarks.json');
  const homeStats = data.json<never>('home_stats.json');
  const domainsMeta = data.json<never>('domains_meta.json');
  const supplement = data.json<never>('cna_hp2030_statewide_supplement.json');
  const list = buildIndicatorList(hp2030, homeStats, domainsMeta, supplement, data.registry, false);
  const stateRows = data.rows('state', '31') ?? [];
  const cov = buildCoverage(stateRows, data.registry);
  const indicators: CnaIndicatorTrace[] = [];
  for (const ind of list) {
    const bound = CNA_BINDINGS[ind.id] ?? [];
    const { blocks, missing } = blocksForCurated(cov, ind.id);
    const t: CnaIndicatorTrace = { id: ind.id, label: ind.label, kind: ind.pair ? 'pair' : ind.supplement ? 'supplement' : 'none', verification: ind.verification, bound_ids: bound, bound_missing_at_state: missing, shard_status: 'typed_not_in_shard', detail: '' };
    const typed: { race: string; value: number | null }[] = ind.pair
      ? [{ race: 'black', value: ind.pair.black }, { race: 'white', value: ind.pair.white }]
      : ind.supplement ? [{ race: 'black', value: ind.supplement.black }, { race: 'all', value: ind.supplement.overall }].filter((x) => x.value != null) : [];
    // typed numbers are written at their own precision (20.8 for the shard's 20.83): equal within half a unit of the last written digit
    const tolOf = (v: number) => 0.5 * Math.pow(10, -(String(v).split('.')[1]?.length ?? 0)) + 1e-9;
    let traced = 0; let tracedFlagged = 0; let present = 0;
    for (const ty of typed) {
      if (ty.value == null) continue;
      present++;
      const v = ty.value;
      // a rate stored per 10,000 in the shard is quoted per 100,000 by the CNA (x10): same quantity, other unit
      const scales = (id: string) => (/per10k/.test(id) ? [1, 10] : [1]);
      if (blocks.some((b) => Object.values(b.byRace[ty.race] ?? {}).some((c) => c.status === 'published' && c.value != null && scales(b.id).some((f) => Math.abs(c.value! * f - v) <= tolOf(v))))) { traced++; continue; }
      const ids = new Set(blocks.map((b) => b.id));
      if (stateRows.some((r) => ids.has(r.indicator_id) && r.race_group === ty.race && r.value != null && Math.abs(Number(r.value) - v) <= tolOf(v))) tracedFlagged++;
    }
    const anyCells = blocks.some((b) => typed.some((ty) => Object.keys(b.byRace[ty.race] ?? {}).length > 0));
    if (ind.supplement?.displayMode === 'geographic') { t.shard_status = 'derived_not_a_cell'; t.detail = 'a minimum over tracts, not a single shard cell'; }
    else if (present > 0 && traced === present) t.shard_status = 'traced_to_shard';
    else if (present > 0 && traced + tracedFlagged === present) {
      t.shard_status = 'traced_to_flagged_shard_cell';
      t.detail = 'the shard cell exists but the reliability standard flags it; the typed value must carry its caveat';
      if (!(ind.note ?? '').trim()) accuracy.push({ tool: 'cna', check: 'flagged_shard_value_shown_without_caveat', level: 'state', geo: '31', indicator_id: ind.id, detail: 'the typed value equals a flagged shard cell and carries no note' });
    }
    else if (anyCells) { t.shard_status = 'stale_vs_shard'; t.detail = 'the shard carries this series but no cell equals the typed value'; }
    else t.detail = `typed value from ${ind.verification ?? 'an unflagged source'}; no bound shard series carries ${typed.map((x) => x.race).join('/')}`;
    checked.add('cna:curated_value_traced');
    if (t.shard_status === 'stale_vs_shard') accuracy.push({ tool: 'cna', check: 'curated_value_stale_vs_shard', level: 'state', geo: '31', indicator_id: ind.id, detail: t.detail });
    if (t.shard_status === 'typed_not_in_shard' && (!ind.verification || ind.verification === 'unverified')) accuracy.push({ tool: 'cna', check: 'curated_typed_value_unverified', level: 'state', geo: '31', indicator_id: ind.id, detail: `verification=${ind.verification ?? 'none'}` });
    if (ind.pair && ind.pair.black != null && ind.pair.white != null && typeof ind.pair.ratio === 'number') {
      checked.add('cna:curated_ratio_recompute');
      if (!close(ind.pair.ratio, ind.pair.black / ind.pair.white)) accuracy.push({ tool: 'cna', check: 'curated_ratio_recompute', level: 'state', geo: '31', indicator_id: ind.id, detail: `${ind.pair.ratio}` });
      const line = pairSummary(ind.pair, ind.unit, 'Black', 'White');
      checked.add('cna:curated_rendered_line');
      if (!line.includes(formatRatio(ind.pair.ratio)) || !line.includes(formatRate(ind.pair.black, ind.unit))) accuracy.push({ tool: 'cna', check: 'curated_rendered_line', level: 'state', geo: '31', indicator_id: ind.id, detail: line });
    }
    if (ind.supplement) { checked.add('cna:curated_supplement_summary'); if (supplementSummary(ind.supplement, 'Black') === '') accuracy.push({ tool: 'cna', check: 'curated_supplement_summary', level: 'state', geo: '31', indicator_id: ind.id, detail: 'empty' }); }
    checked.add('cna:curated_statewide_scope');
    if (!/statewide/i.test(problemStatement(ind, 'Douglas County', 'Black', 'White'))) accuracy.push({ tool: 'cna', check: 'curated_statewide_scope', level: 'state', geo: '31', indicator_id: ind.id, detail: 'a county problem statement does not say the figure is statewide' });
    indicators.push(t);
  }
  return { indicators, accuracy, checked };
}

// ─── loader / stale-file layer ──────────────────────────────────────────────────

export function loaderChecks(data: DataAccess): { loaderGaps: { kind: string; level: string; id: string; detail: string }[]; staleFiles: { file: string; detail: string }[] } {
  const loaderGaps: { kind: string; level: string; id: string; detail: string }[] = [];
  const staleFiles: { file: string; detail: string }[] = [];
  const have: Record<string, Set<string>> = {};
  for (const l of LEVELS) have[l] = new Set(data.shardIds(l));
  const inCross: Record<string, Set<string>> = { county: new Set(), place: new Set(), zcta: new Set(), tract: new Set() };
  for (const g of data.crosswalk) {
    // Pooled rural/urban areas (geography_type 'region', id 'rural_pool:<key>') are Results-only by design: never ranked or scored, so neither the CNA nor
    // the Grant Builder offers them and shardRefFor returns null for them. They are skipped here explicitly (not by the generic null below), and each one
    // must still have its own region shard so the Results page can load it.
    if (g.pooled === true || g.geography_type === 'region') {
      const regionFile = path.join(data.root, 'public', 'data', 'geo_shards', 'region', `${g.geography_id.replace(/:/g, '_')}.json`);
      if (!fs.existsSync(regionFile)) loaderGaps.push({ kind: 'pooled_region_without_shard', level: 'region', id: g.geography_id, detail: g.name });
      continue;
    }
    const ref = shardRefFor(g);
    if (!ref) { loaderGaps.push({ kind: 'crosswalk_entry_without_shard_reference', level: g.geography_type, id: g.geography_id, detail: g.name }); continue; }
    if (ref.level !== 'state') inCross[ref.level].add(ref.id);
    if (!have[ref.level].has(ref.id)) loaderGaps.push({ kind: 'crosswalk_geo_without_shard', level: ref.level, id: ref.id, detail: g.name });
  }
  for (const level of ['county', 'place', 'zcta', 'tract'] as Level[]) {
    for (const id of have[level]) if (!inCross[level].has(id)) loaderGaps.push({ kind: 'shard_without_crosswalk_entry', level, id, detail: 'a shard exists but the geography is not in geo_crosswalk.json (the CNA picker and the place/tract resolvers cannot find it)' });
  }
  const idx = data.json<{ sources?: string[] }>('geo_shards/index.json');
  const sharded = new Set(idx.sources ?? []);
  const dir = path.join(data.root, 'public', 'data');
  for (const f of fs.readdirSync(dir)) {
    if (!/^geo_indicators_.*\.json$/.test(f)) continue;
    if (!sharded.has(f)) staleFiles.push({ file: f, detail: 'geo_indicators file is not listed in geo_shards/index.json sources (its rows may not be in any shard)' });
  }
  const shardIndexM = fs.statSync(path.join(dir, 'geo_shards', 'index.json')).mtimeMs;
  for (const f of sharded) {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) { staleFiles.push({ file: f, detail: 'listed in the shard index but the source file no longer exists' }); continue; }
    let mtime = 0;
    try { mtime = fs.statSync(p).mtimeMs; } catch { continue; }
    if (mtime > shardIndexM + 1000) staleFiles.push({ file: f, detail: 'source file is newer than the shard index: shards may be stale' });
  }
  return { loaderGaps, staleFiles };
}

export interface StaleSourceCheck { file: string; rows: number; sampled: number; no_geography: number; superseded_or_hidden_id: number; served: number; not_in_shard: number; sample: string[] }

/**
 * Source files that hold rows but are not listed in geo_shards/index.json: for an even sample of their rows, is the cell (indicator, geography,
 * race, year) present in the geography's shard? A live indicator whose cell is in no shard is data the site holds but no tool can carry (layer stale_file).
 */
export function staleSourceChecks(data: DataAccess, perFile = 80, cache?: { dir: string; salt: string }): StaleSourceCheck[] {
  const dir = path.join(data.root, 'public', 'data');
  const idx = data.json<{ sources?: string[]; runId?: string }>('geo_shards/index.json');
  const runId = idx.runId ?? '';
  const sharded = new Set(idx.sources ?? []);
  const out: StaleSourceCheck[] = [];
  const shardCache = new Map<string, Set<string> | null>();
  const cellsOf = (level: string, id: string): Set<string> | null => {
    const k = `${level}:${id}`;
    if (shardCache.has(k)) return shardCache.get(k)!;
    const sh = data.rows(level as Level, id);
    let set: Set<string> | null = null;
    if (sh) { set = new Set(); for (const r of sh) { set.add(`${r.indicator_id}|${r.race_group}|${r.year}`); set.add(`${r.indicator_id}|*|${r.year}`); } }
    if (shardCache.size > 400) shardCache.clear();
    shardCache.set(k, set);
    return set;
  };
  for (const f of fs.readdirSync(dir).sort()) {
    if (!/^geo_indicators_.*\.json$/.test(f) || sharded.has(f)) continue;
    const full = path.join(dir, f);
    // another session may move or rewrite a source file while the audit runs: a file that vanished is skipped, never a crash
    let fkey: string | null = null;
    try {
      const st = fs.statSync(full);
      if (st.size < 100) continue;
      // per-file cache: a source file is re-sampled only when its size/mtime, the shard build (index run id) or the code changed
      if (cache) {
        fkey = crypto.createHash('sha256').update([f, st.size, Math.round(st.mtimeMs), runId, cache.salt, perFile].join('|')).digest('hex').slice(0, 32);
        try { out.push(JSON.parse(fs.readFileSync(path.join(cache.dir, `stale-${fkey}.json`), 'utf8')) as StaleSourceCheck); continue; } catch { /* miss */ }
      }
    } catch { continue; }
    let rows: Record<string, unknown>[];
    try { const j = JSON.parse(fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '')); rows = Array.isArray(j) ? j : []; } catch { continue; }
    if (rows.length === 0) continue;
    const c: StaleSourceCheck = { file: f, rows: rows.length, sampled: 0, no_geography: 0, superseded_or_hidden_id: 0, served: 0, not_in_shard: 0, sample: [] };
    const step = Math.max(1, Math.floor(rows.length / perFile));
    for (let i = 0; i < rows.length; i += step) {
      const r = rows[i];
      c.sampled++;
      const id = String(r.indicator_id ?? r.indicator ?? '');
      const meta = data.registry.get(id);
      if (!meta || meta.hidden || meta.supersededBy) { c.superseded_or_hidden_id++; continue; }
      const key = shardKeyOf(r);
      if (!key) { c.no_geography++; continue; }
      const cells = cellsOf(key.level, key.id);
      const year = String(r.year ?? '');
      const race = String(r.race_group ?? r.raceth ?? '');
      if (cells && (cells.has(`${id}|${race}|${year}`) || cells.has(`${id}|*|${year}`))) c.served++;
      else { c.not_in_shard++; if (c.sample.length < 3) c.sample.push(`${key.level}:${key.id} ${id} ${race} ${year}`); }
    }
    out.push(c);
    if (cache && fkey) { try { fs.mkdirSync(cache.dir, { recursive: true }); fs.writeFileSync(path.join(cache.dir, `stale-${fkey}.json`), JSON.stringify(c)); } catch { /* best effort */ } }
    rows = [];
  }
  return out;
}

/** registry ids whose measures share one label (the Grant Builder leaves such an indicator out; the CNA prints identical block titles): the registry needs one label per measure */
export function registryMeasureLabelCollisions(data: DataAccess): { id: string; label: string; measures: string[] }[] {
  const out: { id: string; label: string; measures: string[] }[] = [];
  for (const [id, m] of Object.entries(data.registryDoc.indicators)) {
    if (m.hidden || m.supersededBy || !m.measures) continue;
    const byLabel = new Map<string, string[]>();
    for (const [measure, ov] of Object.entries(m.measures)) {
      const label = (ov as { label?: string }).label ?? m.label;
      byLabel.set(label, [...(byLabel.get(label) ?? []), measure]);
    }
    for (const [label, measures] of byLabel) if (measures.length > 1) out.push({ id, label, measures });
  }
  return out;
}

/** registry supersession cycles (A superseded by B and B by A, or longer): every member is excluded by every tool and none of them carries the cells */
export function supersededCycles(data: DataAccess): string[][] {
  const next = new Map<string, string>();
  for (const [id, m] of Object.entries(data.registryDoc.indicators)) if (m.supersededBy) next.set(id, m.supersededBy);
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const path: string[] = [];
    let cur: string | undefined = start;
    while (cur && !path.includes(cur) && !seen.has(cur)) { path.push(cur); cur = next.get(cur); }
    if (cur && path.includes(cur)) out.push(path.slice(path.indexOf(cur)));
    path.forEach((p) => seen.add(p));
  }
  return out;
}

/** a superseded indicator whose replacement id is not in the registry (or is itself hidden) */
export function supersededToNowhere(data: DataAccess): { id: string; supersededBy: string; why: string }[] {
  const out: { id: string; supersededBy: string; why: string }[] = [];
  const reg = data.registryDoc.indicators;
  for (const [id, m] of Object.entries(reg)) {
    if (!m.supersededBy) continue;
    const t = reg[m.supersededBy];
    if (!t) out.push({ id, supersededBy: m.supersededBy, why: 'replacement is not in the registry' });
    else if (t.hidden) out.push({ id, supersededBy: m.supersededBy, why: 'replacement is a hidden denominator' });
  }
  return out;
}

/** static wiring check: does each component import the data object the harness measures? (a library carrier nobody renders is not coverage) */
export function componentWiring(root: string): Record<string, boolean> {
  const read = (rel: string) => { try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return ''; } };
  const gb = read('components/grant-builder-client.tsx');
  const cna = read('components/cna-client.tsx');
  return {
    'grant-builder-client imports buildRaceYearMatrix': /buildRaceYearMatrix/.test(gb),
    'grant-builder-client imports coverageRecords': /coverageRecords/.test(gb),
    'cna-client imports buildCoverage': /buildCoverage/.test(cna),
    'cna-client imports raceTable (cna-coverage)': /cna-coverage/.test(cna),
    'cna-client picks a shard through shardRefFor': /shardRefFor/.test(cna),
  };
}

/**
 * The shard loader contract the tools depend on: one JSON file per geography, one decoder. A planned domain split (part files) or a v2 shard
 * (moe/reliability as parallel columns) is invisible to a tool whose loader reads only `<id>.json` with the v1 decoder.
 */
export function shardLoaderContract(root: string, versions: Record<string, number>): { stateBytes: number; nonStandardFiles: string[]; splitLevels: string[]; gbDecoder: string; cnaDecoder: string; versions: Record<string, number>; risks: string[] } {
  const read = (rel: string) => { try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return ''; } };
  const gb = read('components/grant-builder-client.tsx');
  const cna = read('components/cna-client.tsx');
  const dec = (src: string) => (/decodeShardAny/.test(src) ? 'decodeShardAny (v1 and v2)' : /decodeShard\b/.test(src) ? 'decodeShard (v1 only)' : 'none');
  const nonStandard: string[] = [];
  const risks: string[] = [];
  let stateBytes = 0;
  const splitLevels: string[] = [];
  for (const l of LEVELS) {
    const shardsDir = path.join(root, 'public', 'data', 'geo_shards');
    const dir = path.join(shardsDir, l);
    // the level's parts manifest (geo_shards/<level>-parts.json): every file it names must exist; a part-like file it does not name is an orphan nobody loads
    let manifest: { parts?: { key: string; ids?: string[]; file?: string }[] } | null = null;
    try { manifest = JSON.parse(fs.readFileSync(path.join(shardsDir, `${l}-parts.json`), 'utf8')); } catch { /* not split */ }
    const named = new Set<string>();
    if (manifest?.parts?.length) {
      splitLevels.push(l);
      const ids = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => decodeURIComponent(f.slice(0, -5)));
      for (const p of manifest.parts) for (const id of l === 'state' ? [''] : (p.ids ?? ids)) {
        const rel = l === 'state' ? (p.file as string) : p.file ? p.file.replace('{id}', id) : `${l}/${id}.${p.key}.json`;
        named.add(rel);
      }
      for (const rel of named) if (rel && !fs.existsSync(path.join(shardsDir, rel))) risks.push(`the ${l} parts manifest names ${rel} but the file does not exist: the loader rejects (a part missing is "could not be loaded", never a silent empty)`);
    }
    for (const f of fs.readdirSync(dir)) {
      if (l === 'state') { try { stateBytes += fs.statSync(path.join(dir, f)).size; } catch { /* rewritten while auditing */ } }
      const rel = `${l}/${f}`;
      if (named.has(rel)) continue; // a part the manifest names: loaded by the parts-aware loader
      if (!f.endsWith('.json') || /\.part\d*\.json$|__part|\.d\d+\.json$/.test(f) || (l === 'state' && f !== '31.json')) nonStandard.push(rel);
    }
  }
  if (nonStandard.length) risks.push(`part-like files that no parts manifest names (${nonStandard.slice(0, 5).join(', ')}): a loader that reads <id>.json alone never sees their cells`);
  if (splitLevels.length) {
    // a split level is only safe when both tools read core + parts through the shared parts-aware loader of lib/geo-shard.ts
    if (!/loadGeoRowsDetailed|loadGeoRows|loadStateRows/.test(gb)) risks.push(`levels ${splitLevels.join(', ')} are split into core + parts but the Grant Builder does not load through lib/geo-shard.ts loadGeoRowsDetailed`);
    if (!/loadGeoRows|loadStateRows/.test(cna)) risks.push(`levels ${splitLevels.join(', ')} are split into core + parts but the CNA does not load through lib/geo-shard.ts loadGeoRows`);
  }
  const gbDec = dec(gb);
  if ((versions.v2 ?? 0) > 0 && gbDec.includes('v1 only')) risks.push('v2 shards are served but the Grant Builder decodes v1 only: margins of error and reliability columns would be lost');
  if (!/shardUrl|hashedShardUrl|fetchShardRows/.test(gb) || !/shardUrl|hashedShardUrl|loadShardRows/.test(cna)) risks.push('a tool does not load shards through a shared loader');
  return { stateBytes, nonStandardFiles: nonStandard, splitLevels, gbDecoder: gbDec, cnaDecoder: dec(cna), versions, risks };
}

/** registry ids that are live (not hidden, not superseded) but have no cell in any evaluated shard */
export function liveIdsWithoutShardRows(data: DataAccess, seenIds: Set<string>): string[] {
  const out: string[] = [];
  for (const [id, m] of Object.entries(data.registryDoc.indicators)) {
    if (m.hidden || m.supersededBy) continue;
    if (!seenIds.has(id)) out.push(id);
  }
  return out;
}
