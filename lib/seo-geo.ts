// Build-time data layer for the crawlable /nebraska/[slug] pages (counties, cities and ZIP areas).
//
// Every number on a geography page comes from the per-geography shards the Atlas already ships
// (public/data/geo_shards/<level>/<id>.json, format v1 documented in lib/geo-shard.ts), read at build
// time only. Those shards carry the corrected ACS 5-year release for the state, all 93 counties, the
// places and the ZIP areas, with the same six indicators for every level. Never import this module from
// a client component: it uses node:fs and node:child_process.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRegistry, type IndicatorRegistry, type Registry } from './indicator-registry';
import { domainChips } from './domain-chips';
import { TWO_OR_MORE_RACES_LABEL } from './race-label-constants';
import { getPlaceAliases, resolvePlaceSlug, withoutPlaceAliasTwins } from './place-alias';
import {
  CANONICAL_DOMAINS,
  canonicalDomain,
  domainLabel,
  indicatorCount,
  publishedValue,
  raceBasisCaption,
  registryDomain,
  safeRateRatio,
  type RaceBasisCaption,
} from './data-guards';

export const SITE_URL = 'https://neequityatlas.com';
export const SITE_NAME = 'Nebraska Equity Atlas';

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'public', 'data');
const SHARD_DIR = path.join(DATA_DIR, 'geo_shards');

function readJsonFile<T>(abs: string): T {
  return JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '')) as T;
}

function readJson<T>(file: string): T {
  return readJsonFile<T>(path.join(DATA_DIR, file));
}

// The indicator registry (public/data/indicator_registry.json): the single source of reader labels, units,
// decimals, comparability and race-basis captions, shared with /results. Read once at build time.
let registryCache: Registry | null = null;
export function getRegistry(): Registry {
  if (!registryCache) registryCache = createRegistry(readJson<IndicatorRegistry>('indicator_registry.json'));
  return registryCache;
}

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// ---------------------------------------------------------------------------------------------
// Race groups
// ---------------------------------------------------------------------------------------------
export type RaceKey = 'black' | 'white' | 'hispanic' | 'asian' | 'aian' | 'nhpi' | 'multiracial';
export type TableRace = RaceKey | 'all';

export const RACE_ORDER: RaceKey[] = ['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];
export const TABLE_ROWS: TableRace[] = ['all', ...RACE_ORDER];

export const RACE_LABELS: Record<TableRace, string> = {
  all: 'All residents',
  black: 'Black',
  white: 'White',
  hispanic: 'Hispanic/Latino',
  asian: 'Asian American',
  aian: 'American Indian/Alaska Native',
  nhpi: 'Native Hawaiian/Pacific Islander',
  multiracial: TWO_OR_MORE_RACES_LABEL,
};

// ---------------------------------------------------------------------------------------------
// Measures: the same six indicators exist in the shards for every geography level.
// ---------------------------------------------------------------------------------------------
export type MeasureKind = 'percent' | 'dollars' | 'count';

export interface Measure {
  id: string; // internal id, stable for the page code
  shardId: string; // indicator_id inside the shards (ACS 5-year)
  label: string; // reader label, from the shared label source
  kind: MeasureKind;
  decimals: number; // display decimals, from the shared label source
}

// Reader labels, units and decimals come from the registry (docs/data-standard.md), the same source /results
// uses, so these pages read exactly like /results. The fallbacks apply only if an id is not registered.
function buildMeasure(id: string, shardId: string, fallbackLabel: string, fallbackKind: MeasureKind, fallbackDecimals: number): Measure {
  const meta = getRegistry().get(shardId);
  const kind: MeasureKind = meta?.unit === 'usd' ? 'dollars' : meta?.unit === 'count' ? 'count' : meta?.unit === 'percent_0_100' ? 'percent' : fallbackKind;
  return { id, shardId, label: meta?.label ?? fallbackLabel, kind, decimals: meta?.decimals ?? fallbackDecimals };
}

export const POPULATION_MEASURE: Measure = buildMeasure('acs_total_population', 'acs5_b01001_population', 'Population', 'count', 0);

export const MEASURES: Measure[] = [
  buildMeasure('acs_poverty_rate', 'acs_poverty_rate_v2', 'Poverty rate', 'percent', 1),
  buildMeasure('acs_median_household_income', 'acs_median_household_income_v2', 'Median household income', 'dollars', 0),
  buildMeasure('acs_unemployment_rate', 'acs_unemployment_rate_v2', 'Unemployment rate', 'percent', 1),
  buildMeasure('acs_homeownership_rate', 'acs5_b25003_homeownership_rate', 'Homeownership rate', 'percent', 1),
  buildMeasure('acs_bachelors_or_higher', 'acs5_c15002_bachelors_or_higher_rate', "Adults 25+ with a bachelor's degree or higher", 'percent', 1),
  POPULATION_MEASURE,
];

const RATE_MEASURES = MEASURES.filter((m) => m.id !== POPULATION_MEASURE.id);
const SHARD_TO_MEASURE = new Map(MEASURES.map((m) => [m.shardId, m]));

export type RaceTable = Record<string, Partial<Record<TableRace, number | null>>>; // measure id -> race -> value

export interface DomainTally {
  slug: string; // canonical domain slug
  label: string; // reader label (domainLabel)
  indicators: number; // distinct indicators with a published value here
}

export interface ShardTable {
  name: string | null; // the shard's own geography name
  table: RaceTable;
  year: number; // latest ACS 5-year vintage present (e.g. 2024 = 2020-2024)
  indicatorCount: number; // distinct registered, non-hidden, non-superseded indicators with a published value
  dataPoints: number; // published values (suppressed, unreliable and hidden rows are not counted)
  domains: DomainTally[]; // canonical domains, most indicators first
  admitted: boolean; // passesQualityGate on each group's newest value (see decodeShard): whether the place or ZIP area gets a page
}

// ---------------------------------------------------------------------------------------------
// Shard reading
// ---------------------------------------------------------------------------------------------
const EMPTY_SHARD_TABLE: ShardTable = { name: null, table: {}, year: 0, indicatorCount: 0, dataPoints: 0, domains: [], admitted: false };

interface RawShard {
  v: number;
  gn?: string;
  ind: [string, string | null, string | null, string | null, number][];
  race: [string, string | null][];
  src?: unknown[];
  meas?: string[];
  why?: unknown[];
  rows: [number, number, number | string, number | null, number, number, ...unknown[]][];
}

const shardCache = new Map<string, ShardTable | null>();

type ShardLevel = 'state' | 'county' | 'place' | 'zcta';

// Page code reads through the build-time index (one small cached file shared by every build worker); only
// the index builder itself touches the shard files, so a worker never re-parses ~760 MB of shards.
export function readShardTable(level: ShardLevel, id: string): ShardTable | null {
  return getIndex().tables[`${level}/${id}`] ?? readShardTableFromDisk(level, id);
}

// Progress survives a killed attempt: Next restarts a build worker that takes over 60 seconds, and each
// shard's small summary is kept on disk (keyed by the code and registry that produced it and by the
// shard file's size and mtime), so the restart resumes instead of re-parsing every shard.
let progressDirCache: string | null = null;
function progressDir(): string {
  if (progressDirCache) return progressDirCache;
  const h = createHash('sha1');
  for (const p of [
    path.join(ROOT, 'lib', 'seo-geo.ts'),
    path.join(ROOT, 'lib', 'data-guards.ts'),
    path.join(ROOT, 'lib', 'indicator-registry.ts'),
    path.join(DATA_DIR, 'indicator_registry.json'),
    path.join(DATA_DIR, 'domains_meta.json'),
    path.join(DATA_DIR, ENV_HEALTH_FILE),
    path.join(ROOT, 'lib', 'domain-chips.ts'),
  ]) {
    h.update(fileStamp(p));
  }
  progressDirCache = path.join(ROOT, '.next', 'cache', 'seo-geo-shards', h.digest('hex').slice(0, 12));
  return progressDirCache;
}

function readShardTableFromDisk(level: ShardLevel, rawId: string): ShardTable | null {
  const id = level === 'place' ? resolvePlaceSlug(rawId) : rawId; // a twin id reads its sibling's shard
  const key = `${level}/${id}`;
  if (shardCache.has(key)) return shardCache.get(key)!;
  const file = path.join(SHARD_DIR, level, `${id}.json`);
  if (!fs.existsSync(file)) {
    shardCache.set(key, null);
    return null;
  }
  // a table is built from the core AND its parts (any level): the progress cache must notice a change in any of them
  const stamp = [fileStamp(file), fileStamp(path.join(SHARD_DIR, `${level}-parts.json`)), ...partFilesFor(SHARD_DIR, level, id).map(fileStamp)].join('|');
  const progressFile = path.join(progressDir(), `${level}__${id}.json`);
  try {
    const saved = JSON.parse(fs.readFileSync(progressFile, 'utf8')) as { stamp: string; out: ShardTable };
    if (saved.stamp === stamp) {
      shardCache.set(key, saved.out);
      return saved.out;
    }
  } catch {
    // no usable progress file: decode the shard below
  }
  const out = decodeShard(level, id, file);
  shardCache.set(key, out);
  try {
    fs.mkdirSync(path.dirname(progressFile), { recursive: true });
    const tmp = `${progressFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ stamp, out }));
    fs.renameSync(tmp, progressFile);
  } catch {
    // read-only checkout: progress just is not kept
  }
  return out;
}

// ─── Indicators that live outside the race-level shards ─────────────────────────────────────────────────────────────
// /results also reads source files with no per-place shard. Environmental Health is the one topic that exists only there,
// in one small file (about 400 KB: five indicators for the state, three counties and two cities), so it is read here and
// counted with the shard's own indicators; otherwise the page's topic list and /results' Topic menu disagree for those
// places. Larger legacy files stay out (too big to parse per build); the page says /results lists more.
const ENV_HEALTH_FILE = 'geo_indicators_environmental_health.json';
interface LegacyCounts { ids: Set<string>; points: number }
let envHealthCache: Map<string, LegacyCounts> | null = null;

/** "Omaha City, NE" and the shard's "Omaha" name the same place: lower-case, drop the state and a trailing "city". */
function placeKey(name: string): string {
  return name.toLowerCase().replace(/,\s*(ne|nebraska)$/, '').replace(/\s+(city|cdp)$/, '').trim();
}

function envHealthCounts(): Map<string, LegacyCounts> {
  if (envHealthCache) return envHealthCache;
  const out = new Map<string, LegacyCounts>();
  const file = path.join(DATA_DIR, ENV_HEALTH_FILE);
  if (fs.existsSync(file)) {
    const rows = readJsonFile<{ indicator_id?: string; value?: number | null; geo_type?: string | number; geo_code_long?: string | number; GEO_NAME?: string }[]>(file);
    for (const r of rows) {
      if (!r.indicator_id || r.value == null) continue;
      const type = String(r.geo_type ?? '').replace(/^0+/, '');
      const key = type === '4' ? `county/${String(r.geo_code_long ?? '').slice(-5)}` : type === '2' ? 'state/31' : type === '7' ? `place/${placeKey(r.GEO_NAME ?? '')}` : '';
      if (!key) continue;
      const cur = out.get(key) ?? { ids: new Set<string>(), points: 0 };
      cur.ids.add(r.indicator_id);
      cur.points++;
      out.set(key, cur);
    }
  }
  envHealthCache = out;
  return out;
}

function envHealthFor(level: ShardLevel, id: string, name: string | null): LegacyCounts | null {
  const key = level === 'place' ? `place/${placeKey(placeDisplayName(name, id))}` : `${level}/${id}`;
  return envHealthCounts().get(key) ?? null;
}

// ─── Overflow parts (any level) ─────────────────────────────────────────────────────────────────────────────────────
// geo_shards/<level>-parts.json: { v: 1, parts: [{ key, file?, ids?, domains }] } (contract: integration-runbook.md section 7). A part holds more rows of the SAME
// geography, so it is never a geography of its own: the default part file is <level>/<id>.<key>.json beside the core, and `ids` (when given) names the shards that have it.
interface PartRef { key: string; file?: string; ids?: string[] }

function readPartRefs(shardsRoot: string, level: string): PartRef[] {
  const manifestFile = path.join(shardsRoot, `${level}-parts.json`);
  if (!fs.existsSync(manifestFile)) return [];
  return readJsonFile<{ parts?: PartRef[] }>(manifestFile).parts ?? [];
}

/** the part's path under geo_shards, forward slashes: its `file` ({id} replaced) or <level>/<id>.<key>.json */
function partRelPath(level: string, id: string, p: PartRef): string {
  return (p.file ?? `${level}/{id}.${p.key}.json`).replace(/^\/+/, '').replace(/\{id\}/g, id);
}

/** absolute paths of the part files that belong to this shard, in manifest order (none when the level is not split or the shard is not in a part's `ids`) */
export function partFilesFor(shardsRoot: string, level: string, id: string): string[] {
  return readPartRefs(shardsRoot, level)
    .filter((p) => !p.ids || p.ids.includes(id))
    .map((p) => path.join(shardsRoot, ...partRelPath(level, id, p).split('/')));
}

/**
 * The geographies that have a core shard in geo_shards/<level>: every <id>.json EXCEPT the part files the level's manifest names. A part file sits beside its
 * core (county/31055.health.json), so listing the directory alone would count it as a second geography (a duplicate city, a county with a dotted id). Place
 * ids may legitimately contain a dot (city_st._paul), so a part is recognised by the manifest, never by a dot in the name.
 */
export function shardIdsOnDisk(shardsRoot: string, level: string): string[] {
  const dir = path.join(shardsRoot, level);
  const names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  const parts = readPartRefs(shardsRoot, level);
  if (!parts.length) return names;
  const partNames = new Set<string>();
  for (const id of names) {
    for (const p of parts) {
      if (p.ids && !p.ids.includes(id)) continue;
      const rel = partRelPath(level, id, p);
      if (path.posix.dirname(rel) === level) partNames.add(path.posix.basename(rel).replace(/\.json$/, ''));
    }
  }
  return names.filter((n) => !partNames.has(n));
}

/**
 * One geography's core shard plus its overflow parts. Each part is a v1 shard with its own indicator, race, source, measure and reason dictionaries, so its
 * rows are re-indexed onto the core's lists. No manifest (or an id outside a part's `ids`) = the core is everything. A part the manifest names for this id that
 * is missing on disk is an error (a silently shorter table would read as no data), never skipped.
 */
export function readShardWithParts(level: ShardLevel, id: string, file: string): RawShard {
  const core = readJsonFile<RawShard>(file);
  const root = path.dirname(path.dirname(file));
  for (const partFile of partFilesFor(root, level, id)) {
    const p = readJsonFile<RawShard>(partFile);
    if (p.v !== 1) throw new Error(`${level}/${id} part ${path.basename(partFile)}: unsupported shard version ${p.v}`);
    const iOff = core.ind.length;
    const rOff = core.race.length;
    const sOff = (core.src ??= []).length;
    const meas = (core.meas ??= ['']);
    const mOff = meas.length - 1; // meas[0] is the "no measure" slot in every shard; a part's meas[k>0] becomes core index k + mOff
    const why = (core.why ??= []);
    const wOff = why.length;
    for (const e of p.ind) core.ind.push([e[0], e[1], e[2], e[3], e[4] + sOff]);
    core.race.push(...p.race);
    (core.src as unknown[]).push(...(p.src ?? []));
    meas.push(...(p.meas ?? ['']).slice(1));
    why.push(...(p.why ?? []));
    for (const r of p.rows) {
      const [i, ri, y, v, s, mi, ...extra] = r;
      core.rows.push([i + iOff, ri + rOff, y, v, s > 1 ? s + wOff : s, mi > 0 ? mi + mOff : mi, ...extra]);
    }
  }
  return core;
}

export function decodeShard(level: ShardLevel, id: string, file: string): ShardTable {
  const key = `${level}/${id}`;
  const shard = readShardWithParts(level, id, file);
  if (shard.v !== 1) throw new Error(`${key}: unsupported shard version ${shard.v}`);
  const registry = getRegistry();
  const measureOfInd = shard.ind.map((i) => SHARD_TO_MEASURE.get(i[0]) ?? null);
  const raceOfIdx = shard.race.map(([g]) => (g === 'all' || (RACE_ORDER as string[]).includes(g) ? (g as TableRace) : null));
  // Indicators the registry hides (denominators) or has superseded never count toward "indicators with data".
  const countable = shard.ind.map((i) => {
    const meta = registry.get(i[0]);
    return !!meta && !meta.hidden && !meta.supersededBy;
  });
  // A shard lists the same indicator id once per source, so distinct ids (not entries) are counted.
  const publishedInds = new Set<string>();
  let dataPoints = 0;
  // `${measure}|${race}` -> every published value by year; the page shows ONE vintage (the newest year of any page measure), so a cell
  // is that year's value or nothing: a group suppressed in the page year must not show an older year's value (Adams County Black
  // median household income $115,946 was the 2021 figure under a 2020-2024 heading; 8-10% of county, place and ZIP cells were older)
  const cells = new Map<string, Map<number, number>>();
  let year = 0;
  for (const [i, ri, y, value, suppressed] of shard.rows) {
    // publishedValue is the one guard every page uses: suppressed rows (any reason) return null, so a
    // suppressed raw value can never reach the page.
    const pv = publishedValue({ value, suppressed: suppressed ? 1 : 0, unit: shard.ind[i][3] });
    if (pv == null) continue;
    if (countable[i]) {
      dataPoints++;
      publishedInds.add(shard.ind[i][0]);
    }
    const m = measureOfInd[i];
    const race = raceOfIdx[ri];
    if (!m || !race) continue;
    const yr = Number(y);
    if (!Number.isFinite(yr)) continue;
    const k = `${m.id}|${race}`;
    let byYear = cells.get(k);
    if (!byYear) { byYear = new Map(); cells.set(k, byYear); }
    byYear.set(yr, pv);
    if (yr > year) year = yr;
  }
  // indicators that /results reads from a source file with no shard (see envHealthCounts); never double-counted
  const extra = envHealthFor(level, id, shard.gn ?? null);
  if (extra) {
    extra.ids.forEach((indId) => {
      const meta = registry.get(indId);
      if (!meta || meta.hidden || meta.supersededBy || publishedInds.has(indId)) return;
      publishedInds.add(indId);
    });
    dataPoints += extra.points;
  }
  const domainSets = new Map<string, number>();
  Array.from(publishedInds).forEach((id) => {
    const d = registryDomain(registry, id);
    if (d && CANONICAL_DOMAINS.includes(d)) domainSets.set(d, (domainSets.get(d) ?? 0) + 1);
  });
  const domains: DomainTally[] = Array.from(domainSets)
    .map(([slug, indicators]) => ({ slug, label: domainLabel(slug), indicators }))
    .sort((a, b) => b.indicators - a.indicators || a.label.localeCompare(b.label));
  const table: RaceTable = {};
  const admission: RaceTable = {};
  for (const [k, byYear] of Array.from(cells)) {
    const [mid, race] = k.split('|');
    const value = byYear.get(year);
    if (value !== undefined) (table[mid] ??= {})[race as TableRace] = value;
    // admission: the long-standing rule that decides which places and ZIP areas get a page counts a group's newest published value, whatever its year.
    // The page itself prints only the page year's cells (above), so a place whose other groups are published only in older years keeps its URL and
    // shows what is current (its all-resident and White figures) with the comparison columns blank; its URL never depends on a stale number being shown.
    const newest = Math.max(...Array.from(byYear.keys()));
    (admission[mid] ??= {})[race as TableRace] = byYear.get(newest);
  }
  const out: ShardTable = { name: shard.gn ?? null, table, year, indicatorCount: publishedInds.size, dataPoints, domains, admitted: passesQualityGate(admission) };
  return out;
}

// ---------------------------------------------------------------------------------------------
// Number handling
// ---------------------------------------------------------------------------------------------
// A percent estimate of exactly 0 or 100 for a small race group is a small-sample artifact, not a
// finding (results-client's isExactBoundaryRate treats it the same way), so it is shown as "—".
export function usableValue(kind: MeasureKind, value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  if (kind === 'percent' && (value <= 0 || value >= 100)) return null;
  return value;
}

export function formatValue(kind: MeasureKind, value: number | null, decimals?: number): string {
  if (value == null) return '—';
  const grouped = (d: number) => value.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  if (kind === 'percent') return `${value.toFixed(decimals ?? 1)}%`;
  if (kind === 'dollars') return `$${grouped(decimals ?? 0)}`;
  return grouped(decimals ?? 0);
}

/** A value of one of the page measures, formatted by the registry exactly as /results formats it ('—' when hidden). */
export function formatMeasure(measure: Measure, value: number | null): string {
  if (value == null) return '—';
  const meta = getRegistry().get(measure.shardId);
  return meta ? getRegistry().format(measure.shardId, undefined, value) : formatValue(measure.kind, value, measure.decimals);
}

// Estimates for very small groups swing wildly, so a group's rate/income is hidden below
// MIN_DISPLAY_POPULATION residents, and a group is only compared in a written sentence at or above the
// finding floor for its level.
export const MIN_DISPLAY_POPULATION = 100;
const FINDING_POPULATION = { county: 1000, place: 1000, zip: 500 } as const;

export function getCell(table: RaceTable, measure: Measure, race: TableRace): number | null {
  const raw = table[measure.id]?.[race];
  if (measure.id === POPULATION_MEASURE.id) return usableValue('count', raw);
  if ((table[POPULATION_MEASURE.id]?.[race] ?? 0) < MIN_DISPLAY_POPULATION) return null;
  return usableValue(measure.kind, raw);
}

/** Race rows worth showing: "All residents" always, plus any group with at least one visible value. */
export function visibleRows(table: RaceTable): TableRace[] {
  return TABLE_ROWS.filter((race) => race === 'all' || MEASURES.some((m) => m.id !== POPULATION_MEASURE.id && getCell(table, m, race) != null));
}

export interface GapFinding {
  text: string;
}

function ratioText(ratio: number): string {
  return ratio >= 10 ? `${Math.round(ratio)} times` : `${ratio.toFixed(1)} times`;
}

export function getFindings(name: string, table: RaceTable, level: keyof typeof FINDING_POPULATION): GapFinding[] {
  const findings: GapFinding[] = [];
  const pop = table[POPULATION_MEASURE.id] ?? {};
  const floor = FINDING_POPULATION[level];
  const eligible = (r: RaceKey) => (pop[r] ?? 0) >= floor;
  const byId = (id: string) => MEASURES.find((m) => m.id === id)!;
  const registry = getRegistry();
  // A ratio sentence is only printed when the registry says the indicator is comparable across races and
  // both published values are valid: data-guards' safeRateRatio returns null otherwise (suppressed or zero
  // reference, hidden or non-comparable indicator, mixed units).
  const comparable = (m: Measure, group: number, ref: number, direction: 'lower_better' | 'higher_better') => {
    const unit = m.kind === 'dollars' ? 'usd' : 'percent_0_100';
    return safeRateRatio({ value: group, suppressed: 0, unit }, { value: ref, suppressed: 0, unit }, { meta: registry.get(m.shardId), direction, unit }) != null;
  };

  const povertyM = byId('acs_poverty_rate');
  const whitePov = getCell(table, povertyM, 'white');
  if (whitePov != null && eligible('white')) {
    let best: { race: RaceKey; ratio: number; value: number } | null = null;
    for (const race of RACE_ORDER) {
      if (race === 'white' || !eligible(race)) continue;
      const v = getCell(table, povertyM, race);
      if (v == null) continue;
      const ratio = v / whitePov;
      if (ratio >= 1.5 && comparable(povertyM, v, whitePov, 'lower_better') && (!best || ratio > best.ratio)) best = { race, ratio, value: v };
    }
    if (best) {
      findings.push({
        text: `In ${name}, the ${povertyM.label.toLowerCase()} is ${formatMeasure(povertyM, best.value)} for ${RACE_LABELS[best.race]} residents, ${ratioText(best.ratio)} the ${formatMeasure(povertyM, whitePov)} rate for White residents.`,
      });
    }
  }

  const incomeM = byId('acs_median_household_income');
  const whiteInc = getCell(table, incomeM, 'white');
  if (whiteInc != null && eligible('white')) {
    let worst: { race: RaceKey; ratio: number; value: number } | null = null;
    for (const race of RACE_ORDER) {
      if (race === 'white' || !eligible(race)) continue;
      const v = getCell(table, incomeM, race);
      if (v == null) continue;
      const ratio = v / whiteInc;
      if (ratio <= 0.8 && comparable(incomeM, v, whiteInc, 'higher_better') && (!worst || ratio < worst.ratio)) worst = { race, ratio, value: v };
    }
    if (worst) {
      findings.push({
        text: `${incomeM.label} in ${name} is ${formatMeasure(incomeM, worst.value)} for ${RACE_LABELS[worst.race]} households, about ${Math.round(worst.ratio * 100)}% of the ${formatMeasure(incomeM, whiteInc)} for White households.`,
      });
    }
  }
  return findings;
}

/**
 * The "race and ethnicity basis" captions for the indicators behind the written comparisons, from the
 * registry (data-guards raceBasisCaption). Printed next to every ratio sentence so a reader knows what
 * "White" and "Black" mean for these figures.
 */
export function getRaceBasisCaptions(): RaceBasisCaption[] {
  return raceBasisCaption(
    MEASURES.filter((m) => m.id !== POPULATION_MEASURE.id).map((m) => m.shardId),
    getRegistry(),
  ).map((c) => ({ ...c, caption: withoutUnshownGroups(c.caption) }));
}

/**
 * The registry's basis caption names every group the source can report, including "Other". These pages only ever
 * show the seven groups of RACE_LABELS (never an Other row), so naming "Other" would leave a reader asking where it went.
 * Only the exact registry wording ", Other and " is rewritten; any other caption passes through unchanged.
 */
export function withoutUnshownGroups(caption: string): string {
  return caption.replace(', Other and ', ' and ');
}

/** A group smaller than this is shown but flagged: estimates for few residents carry wide margins of error. */
export function smallGroupFloor(level: keyof typeof FINDING_POPULATION): number {
  return FINDING_POPULATION[level];
}

/** True for a race group that has a shown estimate but fewer residents than the written-finding floor for this level. */
export function isSmallGroup(table: RaceTable, race: TableRace, level: keyof typeof FINDING_POPULATION): boolean {
  const pop = table[POPULATION_MEASURE.id]?.[race];
  return pop != null && pop >= MIN_DISPLAY_POPULATION && pop < FINDING_POPULATION[level];
}

/** Site-wide counts for copy, from the registry (never hardcoded): indicators and topics. Topics are counted the way the
 *  /results Topic menu and the Home chips list them (Housing and Infrastructure together: lib/domain-chips.ts), so no page
 *  says 14 where a reader finds 13 to choose from. */
export function getSiteCounts(): { indicators: number; topics: number } {
  return { indicators: indicatorCount(getRegistry()), topics: domainChips().length };
}

const ANALYZE_ROUTE_OF_DOMAIN: Record<string, string> = {
  economics: 'economics',
  education: 'education',
  health: 'health',
  health_insurance: 'health-insurance',
  housing: 'housing',
  infrastructure: 'infrastructure',
  demographics: 'demographics',
  civic: 'civic',
  criminal_justice: 'justice',
  social_services: 'social-services',
  child_family_welfare: 'child-family-welfare',
  environmental_health: 'environmental-health',
  workforce_development: 'workforce-development',
};

/**
 * The topic list as /results shows it: its Topic menu merges Housing and Infrastructure into "Housing & Infrastructure"
 * (lib/domain-chips.ts, lib/canonical/domains.ts UI_FILTER_ALIASES), so the counts of the two are summed. Distinct ids belong to
 * exactly one domain, so the merged count is a plain sum and the list still adds up to the headline number.
 */
export function mergedTopics(domains: DomainTally[]): DomainTally[] {
  const merged = new Map<string, DomainTally>();
  for (const d of domains) {
    const slug = d.slug === 'housing' || d.slug === 'infrastructure' ? 'housing' : d.slug;
    const cur = merged.get(slug);
    if (cur) cur.indicators += d.indicators;
    else merged.set(slug, { slug, label: slug === 'housing' ? domainLabel('housing_infrastructure') : d.label, indicators: d.indicators });
  }
  return Array.from(merged.values()).sort((a, b) => b.indicators - a.indicators || a.label.localeCompare(b.label));
}

/** The /analyze page for a canonical domain, or null when that domain has no analyze page. */
export function analyzeHrefForDomain(slug: string): string | null {
  const route = ANALYZE_ROUTE_OF_DOMAIN[canonicalDomain(slug)];
  return route && fs.existsSync(path.join(ROOT, 'app', 'analyze', route, 'page.tsx')) ? `/analyze/${route}` : null;
}

// ---------------------------------------------------------------------------------------------
// Page quality gate (cities and ZIP areas). A page is only generated when the data can carry real,
// non-thin content:
//   * at least PAGE_MIN_GROUPS race groups, each with at least PAGE_MIN_GROUP_POPULATION residents,
//   * with valid (not null, not 0 or 100) values for those groups on at least PAGE_MIN_INDICATORS of
//     the five rate/income indicators.
// Counties always get a page: they are the canonical entity pages and carry the "All residents" row
// and the Disparity Index even where no race group is large enough.
// On the ACS 2020-2024 shards: 68 of 593 places and 127 of 587 ZIP areas pass. The rest get no page
// (not generated, not in the sitemap, so neither crawlable nor indexable); /results still answers any
// ZIP or place search.
// ---------------------------------------------------------------------------------------------
export const PAGE_MIN_GROUPS = 2;
export const PAGE_MIN_GROUP_POPULATION = 100;
export const PAGE_MIN_INDICATORS = 3;

export function passesQualityGate(table: RaceTable): boolean {
  const pop = table[POPULATION_MEASURE.id] ?? {};
  let indicators = 0;
  for (const m of RATE_MEASURES) {
    let groups = 0;
    for (const race of RACE_ORDER) {
      if ((pop[race] ?? 0) >= PAGE_MIN_GROUP_POPULATION && usableValue(m.kind, table[m.id]?.[race]) != null) groups++;
    }
    if (groups >= PAGE_MIN_GROUPS) indicators++;
  }
  return indicators >= PAGE_MIN_INDICATORS;
}

// ---------------------------------------------------------------------------------------------
// Types for the three kinds of page
// ---------------------------------------------------------------------------------------------
export interface CountyGeo {
  kind: 'county';
  slug: string;
  path: string;
  fips: string;
  name: string; // "Douglas County"
  fullName: string; // "Douglas County, Nebraska"
  disparityIndex: number | null;
  medianRateRatio: number | null;
}

export interface CityGeo {
  kind: 'city';
  slug: string;
  path: string;
  name: string; // "Omaha"
  fullName: string; // "Omaha, Nebraska"
  shardId: string; // "city_omaha", also the id /results understands
  resultsGeoId: string;
  parentCountySlug: string | null;
  parentCountyName: string | null;
}

export interface ZipGeo {
  kind: 'zip';
  slug: string;
  path: string;
  zip: string;
  name: string; // "ZIP Code 68104"
  fullName: string; // "ZIP Code 68104, Nebraska"
  countySlug: string | null;
  countyName: string | null;
}

export type Geo = CountyGeo | CityGeo | ZipGeo;

// ---------------------------------------------------------------------------------------------
// Counties
// ---------------------------------------------------------------------------------------------
interface CrosswalkRow {
  geography_id: string;
  geography_type: string;
  name: string;
  parent_county: string;
}

interface CountyIndexEntry {
  score: number | null;
  median_rr: number | null;
  name: string;
}

let crosswalkCache: CrosswalkRow[] | null = null;
function getCrosswalk(): CrosswalkRow[] {
  if (!crosswalkCache) crosswalkCache = readJson<CrosswalkRow[]>('geo_crosswalk.json');
  return crosswalkCache;
}

let countyCache: CountyGeo[] | null = null;

export function getCounties(): CountyGeo[] {
  if (countyCache) return countyCache;
  const index = readJson<Record<string, CountyIndexEntry>>('county_equity_index.json');
  countyCache = getCrosswalk()
    .filter((r) => r.geography_type === 'county' && /^31\d{3}$/.test(r.geography_id))
    .map((r) => {
      const name = r.name.split(',')[0].trim();
      const slug = slugify(name);
      return {
        kind: 'county' as const,
        slug,
        path: `/nebraska/${slug}`,
        fips: r.geography_id,
        name,
        fullName: `${name}, Nebraska`,
        disparityIndex: index[r.geography_id]?.score ?? null,
        medianRateRatio: index[r.geography_id]?.median_rr ?? null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return countyCache;
}

export function getCountyTable(fips: string): ShardTable {
  return readShardTable('county', fips) ?? EMPTY_SHARD_TABLE;
}

export function getStatewideTable(): ShardTable {
  return readShardTable('state', '31') ?? EMPTY_SHARD_TABLE;
}

export function getDataYear(): number {
  return getStatewideTable().year || 2024;
}

// ---------------------------------------------------------------------------------------------
// County geometry: neighbors and ZIP placement (public/data/nebraska-counties.geojson and
// nebraska-zips.geojson, both already shipped to the browser for the maps).
// ---------------------------------------------------------------------------------------------
type Ring = [number, number][];

interface CountyShape {
  fips: string;
  ring: Ring;
}

let shapesCache: CountyShape[] | null = null;

function getCountyShapes(): CountyShape[] {
  if (shapesCache) return shapesCache;
  const gj = readJson<{ features: { properties: { FIPS: string }; geometry: { type: string; coordinates: unknown } }[] }>('nebraska-counties.geojson');
  shapesCache = gj.features.map((f) => {
    const coords = f.geometry.coordinates as number[][][] | number[][][][];
    const ring = (f.geometry.type === 'Polygon' ? (coords as number[][][])[0] : (coords as number[][][][])[0][0]) as Ring;
    return { fips: f.properties.FIPS, ring };
  });
  return shapesCache;
}

function pointInRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToSegment(px: number, py: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = dx === 0 && dy === 0 ? 0 : Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

// The county shapes are simplified, so two bordering counties do not share exact vertices; they are
// neighbors when any vertex of one lies within ~2 km of the other's outline (checked on Douglas:
// Dodge, Sarpy, Saunders, Washington).
const NEIGHBOR_TOLERANCE_DEG = 0.02;

function ringsTouch(a: Ring, b: Ring): boolean {
  for (const [px, py] of a) {
    for (let i = 0; i < b.length - 1; i++) {
      if (distToSegment(px, py, b[i], b[i + 1]) < NEIGHBOR_TOLERANCE_DEG) return true;
    }
  }
  return false;
}

let neighborCache: Map<string, string[]> | null = null;

export function getNeighborCounties(fips: string): CountyGeo[] {
  if (!neighborCache) {
    const shapes = getCountyShapes();
    const map = new Map<string, string[]>();
    for (const s of shapes) map.set(s.fips, []);
    for (let i = 0; i < shapes.length; i++) {
      for (let j = i + 1; j < shapes.length; j++) {
        if (ringsTouch(shapes[i].ring, shapes[j].ring) || ringsTouch(shapes[j].ring, shapes[i].ring)) {
          map.get(shapes[i].fips)!.push(shapes[j].fips);
          map.get(shapes[j].fips)!.push(shapes[i].fips);
        }
      }
    }
    neighborCache = map;
  }
  const byFips = new Map(getCounties().map((c) => [c.fips, c]));
  return (neighborCache.get(fips) ?? [])
    .map((f) => byFips.get(f))
    .filter((c): c is CountyGeo => !!c)
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------
// Cities (places). Every place shard is read once; only places passing the quality gate get a page.
// ---------------------------------------------------------------------------------------------
function placeDisplayName(shardName: string | null, shardId: string): string {
  // The shard name is already the plain place name ("Omaha", "South Sioux City", "Nebraska City",
  // "Beacon View CDP"): "City" is part of a real name there, so no legal-type suffix is stripped.
  let n = (shardName ?? '').replace(/,\s*Nebraska$/i, '').trim();
  if (!n) n = shardId.replace(/^city_/, '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return n;
}

let cityCache: CityGeo[] | null = null;

export function getCities(): CityGeo[] {
  return getIndex().cities;
}

function computeCities(): CityGeo[] {
  if (cityCache) return cityCache;
  const counties = getCounties();
  const countyByFips = new Map(counties.map((c) => [c.fips, c]));
  const parentOf = new Map<string, string>(); // crosswalk place id -> county fips
  for (const r of getCrosswalk()) {
    if (r.geography_type === 'place' && r.parent_county) parentOf.set(r.geography_id.toLowerCase(), r.parent_county);
  }
  const taken = new Set<string>(counties.map((c) => c.slug));
  const cities: CityGeo[] = [];
  const ids = withoutPlaceAliasTwins(shardIdsOnDisk(SHARD_DIR, 'place')) // part files (place-parts.json) are not places
    // a twin place ("Archer CDP" beside "Archer", "Boys Town" beside "Boys") is the same place as its sibling: one page, never two
    // (lib/place-aliases.json); once the shards are rebuilt no twin shard exists, and until then a leftover one is not listed
    .sort();
  for (const shardId of ids) {
    const st = readShardTableFromDisk('place', shardId);
    if (!st || !st.admitted) continue;
    const name = placeDisplayName(st.name, shardId);
    let slug = slugify(name);
    if (!slug) continue;
    if (taken.has(slug)) slug = `${slug}-${slugify(shardId)}`;
    taken.add(slug);
    const parent = countyByFips.get(parentOf.get(shardId) ?? parentOf.get(`${shardId}_cdp`) ?? '');
    cities.push({
      kind: 'city',
      slug,
      path: `/nebraska/${slug}`,
      name,
      fullName: `${name}, Nebraska`,
      shardId,
      resultsGeoId: shardId,
      parentCountySlug: parent?.slug ?? null,
      parentCountyName: parent?.name ?? null,
    });
  }
  cityCache = cities.sort((a, b) => a.name.localeCompare(b.name));
  return cityCache;
}

export function getPlaceTable(shardId: string): ShardTable {
  return readShardTable('place', shardId) ?? EMPTY_SHARD_TABLE;
}

export function getCitiesInCounty(countySlug: string): CityGeo[] {
  return getCities().filter((c) => c.parentCountySlug === countySlug);
}

// ---------------------------------------------------------------------------------------------
// ZIP pages (ZCTAs). Master switch: set SEO_ZIP_PAGES=off at build time to drop every ZIP page (they
// disappear from the build, the sitemap and the /nebraska directory in one step); leave it unset to let
// the quality gate decide. Re-running the build after the ZIP race data improves switches more ZIPs on.
// ---------------------------------------------------------------------------------------------
export const ZIP_PAGES_ENABLED = process.env.SEO_ZIP_PAGES !== 'off';

let zipCache: ZipGeo[] | null = null;

export function getZips(): ZipGeo[] {
  return getIndex().zips;
}

function computeZips(): ZipGeo[] {
  if (zipCache) return zipCache;
  if (!ZIP_PAGES_ENABLED) {
    zipCache = [];
    return zipCache;
  }
  const shapes = getCountyShapes();
  const counties = new Map(getCounties().map((c) => [c.fips, c]));
  const gj = readJson<{ features: { properties: { ZCTA5: string; INTPTLAT: string; INTPTLON: string } }[] }>('nebraska-zips.geojson');
  const zips: ZipGeo[] = [];
  for (const f of gj.features) {
    const zip = f.properties.ZCTA5;
    const st = readShardTableFromDisk('zcta', zip);
    if (!st || !st.admitted) continue;
    const lon = Number(f.properties.INTPTLON);
    const lat = Number(f.properties.INTPTLAT);
    const shape = shapes.find((s) => pointInRing(lon, lat, s.ring));
    const county = shape ? counties.get(shape.fips) : undefined;
    zips.push({
      kind: 'zip',
      slug: `zip-${zip}`,
      path: `/nebraska/zip-${zip}`,
      zip,
      name: `ZIP Code ${zip}`,
      fullName: `ZIP Code ${zip}, Nebraska`,
      countySlug: county?.slug ?? null,
      countyName: county?.name ?? null,
    });
  }
  zipCache = zips.sort((a, b) => a.zip.localeCompare(b.zip));
  return zipCache;
}

export function getZipTable(zip: string): ShardTable {
  return readShardTable('zcta', zip) ?? EMPTY_SHARD_TABLE;
}

export function getZipsInCounty(countySlug: string): ZipGeo[] {
  return getZips().filter((z) => z.countySlug === countySlug);
}

// ---------------------------------------------------------------------------------------------
// Build-time index. Deciding which places and ZIP areas qualify means reading every place and ZIP shard
// (~760 MB). That has to happen once per build, not once per build worker, so the result (the qualifying
// geographies and the small table of each page's figures) is cached in .next/cache and shared. The cache is
// keyed by a fingerprint of every input (shard files, registry, crosswalk, geometry, the code that reads
// them and the ZIP switch), so any data or code change rebuilds it; a stale cache can never be served.
// ---------------------------------------------------------------------------------------------
interface GeoIndex {
  key: string;
  cities: CityGeo[];
  zips: ZipGeo[];
  tables: Record<string, ShardTable>; // `${level}/${id}` -> figures, for counties, the state and every page
}

const INDEX_VERSION = 1;
let indexCache: GeoIndex | null = null;

function dirStamp(dir: string): string {
  let count = 0;
  let newest = 0;
  let bytes = 0;
  for (const f of fs.readdirSync(dir)) {
    const st = fs.statSync(path.join(dir, f));
    count++;
    bytes += st.size;
    newest = Math.max(newest, st.mtimeMs);
  }
  return `${count}:${bytes}:${newest}`;
}

function fileStamp(abs: string): string {
  try {
    const st = fs.statSync(abs);
    return `${st.size}:${st.mtimeMs}`;
  } catch {
    return 'missing';
  }
}

function indexFingerprint(): string {
  const parts: string[] = [`v${INDEX_VERSION}`, process.env.SEO_ZIP_PAGES ?? ''];
  for (const lvl of ['state', 'county', 'place', 'zcta']) parts.push(dirStamp(path.join(SHARD_DIR, lvl)));
  for (const lvl of ['state', 'county', 'place', 'zcta']) parts.push(fileStamp(path.join(SHARD_DIR, `${lvl}-parts.json`))); // every table is core + parts
  for (const f of ['indicator_registry.json', 'geo_crosswalk.json', 'county_equity_index.json', 'nebraska-counties.geojson', 'nebraska-zips.geojson', 'domains_meta.json', ENV_HEALTH_FILE]) {
    parts.push(fileStamp(path.join(DATA_DIR, f)));
  }
  for (const f of ['seo-geo.ts', 'data-guards.ts', 'indicator-registry.ts', 'data-standard-constants.json', 'domain-chips.ts']) parts.push(fileStamp(path.join(ROOT, 'lib', f)));
  parts.push(JSON.stringify(getPlaceAliases())); // the twin-place map decides which place pages exist
  return parts.join('|');
}

function getIndex(): GeoIndex {
  if (indexCache) return indexCache;
  const key = indexFingerprint();
  const file = path.join(ROOT, '.next', 'cache', 'seo-geo-index.json');
  try {
    if (fs.existsSync(file)) {
      const cached = JSON.parse(fs.readFileSync(file, 'utf8')) as GeoIndex;
      if (cached.key === key) {
        indexCache = cached;
        return cached;
      }
    }
  } catch {
    // unreadable or half-written cache: rebuild below
  }
  const cities = computeCities();
  const zips = computeZips();
  const tables: Record<string, ShardTable> = {};
  const keep = (level: ShardLevel, id: string) => {
    const t = readShardTableFromDisk(level, id);
    if (t) tables[`${level}/${id}`] = t;
  };
  keep('state', '31');
  for (const c of getCounties()) keep('county', c.fips);
  for (const c of cities) keep('place', c.shardId);
  for (const z of zips) keep('zcta', z.zip);
  const index: GeoIndex = { key, cities, zips, tables };
  indexCache = index;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(index));
    fs.renameSync(tmp, file); // atomic: a concurrent worker sees the old file or the whole new one
  } catch {
    // a read-only checkout just rebuilds the index per process
  }
  return index;
}

// ---------------------------------------------------------------------------------------------
// All geographies
// ---------------------------------------------------------------------------------------------
export function getAllGeos(): Geo[] {
  return [...getCounties(), ...getCities(), ...getZips()];
}

export function getGeoBySlug(slug: string): Geo | null {
  return getAllGeos().find((g) => g.slug === slug) ?? null;
}

// ---------------------------------------------------------------------------------------------
// Breadcrumbs: Home > Nebraska > (parent county) > this place
// ---------------------------------------------------------------------------------------------
export function getBreadcrumbs(geo: Geo): { name: string; path: string }[] {
  const trail = [
    { name: 'Home', path: '' },
    { name: 'Nebraska', path: '/nebraska' },
  ];
  const parentSlug = geo.kind === 'city' ? geo.parentCountySlug : geo.kind === 'zip' ? geo.countySlug : null;
  const parentName = geo.kind === 'city' ? geo.parentCountyName : geo.kind === 'zip' ? geo.countyName : null;
  if (parentSlug && parentName) trail.push({ name: `${parentName}, Nebraska`, path: `/nebraska/${parentSlug}` });
  trail.push({ name: geo.fullName, path: geo.path });
  return trail;
}

// ---------------------------------------------------------------------------------------------
// Metadata text
// ---------------------------------------------------------------------------------------------
export function geoShardTable(geo: Geo): ShardTable {
  if (geo.kind === 'county') return getCountyTable(geo.fips);
  if (geo.kind === 'city') return getPlaceTable(geo.shardId);
  return getZipTable(geo.zip);
}

// The layout appends " | Nebraska Equity Atlas", so the title itself stays short and unique per page.
export function geoTitle(geo: Geo): string {
  return geo.kind === 'city' ? `${geo.name}, NE Race & Equity Data` : `${geo.name} Race & Equity Data`;
}

// Counts come from the geography's own shard: indicators with at least one published value, and the
// number of published data points (suppressed and unreliable cells are not counted).
export function geoDescription(geo: Geo): string {
  const y = getDataYear();
  const t = geoShardTable(geo);
  const n = (v: number) => v.toLocaleString('en-US');
  const counts = t.indicatorCount > 0 ? `${n(t.indicatorCount)} indicators and ${n(t.dataPoints)} data points` : 'poverty, income and housing data';
  const topics = t.domains.length > 0 ? ` in ${t.domains.length} topics` : '';
  const idx = geo.kind === 'county' && geo.disparityIndex != null ? ` Disparity Index ${geo.disparityIndex}/100.` : '';
  const full = `Race and equity data for ${geo.fullName}: ${counts}${topics}, with poverty, income and housing by race (ACS ${y - 4}-${y}).${idx}`;
  if (full.length <= 160) return full;
  return `Race and equity data for ${geo.fullName}: ${counts}${topics} (ACS ${y - 4}-${y}).${idx}`.slice(0, 160);
}

// ---------------------------------------------------------------------------------------------
// Structured data
// ---------------------------------------------------------------------------------------------
export function geoJsonLd(geo: Geo): Record<string, unknown>[] {
  const url = `${SITE_URL}${geo.path}`;
  const placeId = `${url}#place`;
  const state = { '@type': 'State', name: 'Nebraska', containedInPlace: { '@type': 'Country', name: 'United States' } };
  let containedInPlace: Record<string, unknown> = state;
  const parentSlug = geo.kind === 'city' ? geo.parentCountySlug : geo.kind === 'zip' ? geo.countySlug : null;
  const parentName = geo.kind === 'city' ? geo.parentCountyName : geo.kind === 'zip' ? geo.countyName : null;
  if (parentSlug && parentName) {
    containedInPlace = {
      '@type': 'AdministrativeArea',
      name: `${parentName}, Nebraska`,
      url: `${SITE_URL}/nebraska/${parentSlug}`,
      containedInPlace: state,
    };
  }
  const place: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': geo.kind === 'county' ? 'AdministrativeArea' : geo.kind === 'zip' ? 'Place' : 'City',
    '@id': placeId,
    name: geo.fullName,
    url,
    containedInPlace,
    ...(geo.kind === 'county' ? { identifier: geo.fips } : {}),
    ...(geo.kind === 'zip' ? { identifier: geo.zip, address: { '@type': 'PostalAddress', postalCode: geo.zip, addressRegion: 'NE', addressCountry: 'US' } } : {}),
  };
  const dataYear = getDataYear();
  const dataset: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    '@id': `${url}#dataset`,
    name: `Racial equity indicators for ${geo.fullName}`,
    description: `Poverty, median household income, unemployment, homeownership, educational attainment and population by race group for ${geo.fullName}, from American Community Survey 5-year estimates.`,
    url,
    variableMeasured: MEASURES.filter((m) => m.id !== POPULATION_MEASURE.id).map((m) => ({
      '@type': 'PropertyValue',
      name: m.label,
      unitText: getRegistry().unitLabel(m.shardId) || undefined,
    })),
    keywords: [`${geo.fullName} race data`, `${geo.name} racial disparities`, `${geo.name} equity data`, 'Nebraska equity data'],
    spatialCoverage: { '@id': placeId },
    temporalCoverage: `${dataYear - 4}/${dataYear}`,
    isAccessibleForFree: true,
    license: 'https://creativecommons.org/licenses/by/4.0/',
    creator: { '@id': `${SITE_URL}/#organization` },
    includedInDataCatalog: { '@id': `${SITE_URL}/#datacatalog` },
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_URL },
  };
  return [place, dataset];
}

// ---------------------------------------------------------------------------------------------
// Real last-modified dates for the sitemap: the date of the last git commit that touched the files
// behind a page. Falls back to the newest file modification time (directories are scanned one level
// deep) when git history is unavailable or the files are not committed yet.
// ---------------------------------------------------------------------------------------------
const lastModCache = new Map<string, Date>();

function newestMtime(abs: string): number {
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    return 0;
  }
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = st.mtimeMs;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const p = path.join(abs, entry.name);
    newest = Math.max(newest, entry.isDirectory() ? newestMtime(p) : fs.statSync(p).mtimeMs);
  }
  return newest;
}

export function lastModified(relPaths: string[]): Date {
  const key = relPaths.join('|');
  const hit = lastModCache.get(key);
  if (hit) return hit;
  let date: Date | null = null;
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%cI', '--', ...relPaths], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const d = new Date(out);
    if (out && !Number.isNaN(d.getTime())) date = d;
  } catch {
    // fall through to mtime
  }
  if (!date) {
    const newest = Math.max(0, ...relPaths.map((p) => newestMtime(path.join(ROOT, p))));
    date = new Date(newest || Date.now());
  }
  lastModCache.set(key, date);
  return date;
}

export const COUNTY_DATA_FILES = ['public/data/geo_shards/county', 'public/data/geo_shards/state', 'public/data/county_equity_index.json'];
export const CITY_DATA_FILES = ['public/data/geo_shards/place', 'public/data/geo_crosswalk.json'];
export const ZIP_DATA_FILES = ['public/data/geo_shards/zcta', 'public/data/nebraska-zips.geojson'];
