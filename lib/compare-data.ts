/**
 * compare-data.ts -- data layer of /analyze/compare. Pure functions plus one cached fetch (edge/browser safe: no Node APIs).
 *
 * The page used to read geo_indicators_county_allrace.json and geo_indicators_city.json (county + city, 5 domains, ~10
 * indicators). It now reads what every other page reads:
 *   - the geography list from public/data/geo_shards/index.json + geo_crosswalk.json (state, county, place, ZIP, tract),
 *   - the indicator list from public/data/indicator_registry.json, limited to ids that have rows in the shards
 *     (public/data/downloads_meta.json lists them with the levels they exist at),
 *   - the numbers from ONE shard per chosen geography (lib/geo-shard.ts; lib/shard-v2-loader.ts when NEXT_PUBLIC_SHARD_V2=1).
 *
 * Rules every function here keeps (docs/data-standard.md): a suppressed or unreliable cell never carries a number
 * (publishedValue), groups are never added together, a cell appears once, every number is shown in its own unit.
 */
import { decodeShard, loadGeoRows as loadShardRows, type DecodedRow, type GeoShard } from './geo-shard';
import { SHARD_V2_ENABLED, loadShardV2Rows } from './shard-v2-loader';
import { publishedValue, isSuppressedRow, canonicalUnit, canonicalDomain, type GuardRow } from './data-guards';
import { PEOPLE_OF_COLOR_COMPOSITE_LABEL, TWO_OR_MORE_RACES_LABEL } from './race-label-constants';
import { formatIndicatorDiff, type Registry } from './indicator-registry';
import { resolveGeoName } from './geo-name';
import { fetchData } from './fetch-data';
import { isPooledAreaId } from './disparity-exclusions';
import { isCodeToken, readableMeasure } from './readable-label';
import { classifyDifference, classifyReliability, usagePolicy, type ReliabilityInput } from './reliability';

// ─── geographies ────────────────────────────────────────────────────────────────

export type CompareLevel = 'state' | 'county' | 'place' | 'zcta' | 'tract';
export const COMPARE_LEVELS: ReadonlyArray<{ level: CompareLevel; label: string }> = [
  { level: 'state', label: 'Statewide' },
  { level: 'county', label: 'Counties' },
  { level: 'place', label: 'Cities and towns' },
  { level: 'zcta', label: 'ZIP codes (ZCTA)' },
  { level: 'tract', label: 'Census tracts' },
];

export interface CompareGeo { id: string; level: CompareLevel; name: string }
export interface ShardIndexLike { levels: Record<string, Record<string, unknown>> }
export interface CrosswalkEntryLike { geography_id: string; geography_type: string; name: string }

const toNebraska = (n: string) => n.replace(/,\s*NE$/i, ', Nebraska');

/** Every geography that has a shard, with a reader name. Ids are the shard ids ('31055', 'city_omaha', '68105', 11-digit tract). */
export function buildCompareGeos(index: ShardIndexLike, crosswalk: CrosswalkEntryLike[]): CompareGeo[] {
  const names = new Map<string, string>();
  for (const e of crosswalk) names.set(`${e.geography_type}|${e.geography_id}`, e.name);
  const out: CompareGeo[] = [];
  for (const { level } of COMPARE_LEVELS) {
    const ids = Object.keys(index.levels?.[level] ?? {});
    const part: CompareGeo[] = ids.map((id) => {
      let name: string;
      if (level === 'state') name = 'Nebraska (statewide)';
      else if (level === 'zcta') name = `ZIP ${id}`;
      else if (level === 'tract') name = resolveGeoName(id, 'tract');
      else {
        const cw = names.get(`${level}|${id}`);
        name = cw ? toNebraska(cw) : (level === 'county' ? resolveGeoName(id) : resolveGeoName(id.startsWith('city_') ? id : `City:${id}`));
      }
      return { id, level, name };
    });
    // a name shared by two geographies of one level is made unique with its id
    const seen = new Map<string, number>();
    for (const g of part) seen.set(g.name, (seen.get(g.name) ?? 0) + 1);
    for (const g of part) if ((seen.get(g.name) ?? 0) > 1) g.name = `${g.name} (${g.id})`;
    part.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    out.push(...part);
  }
  return out;
}

// ─── race groups ────────────────────────────────────────────────────────────────

/** Display order of the groups the data carries. These groups overlap (see RaceBasisNote): nothing here ever adds them. */
export const RACE_ORDER = ['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'people_of_color', 'unknown', 'all', 'ne_state_avg'];

const RACE_SHORT: Record<string, string> = {
  black: 'Black', white: 'White', hispanic: 'Hispanic', asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: TWO_OR_MORE_RACES_LABEL,
  other: 'Other', people_of_color: PEOPLE_OF_COLOR_COMPOSITE_LABEL, unknown: 'Unknown', all: 'All races', ne_state_avg: 'NE State Avg',
};
const RACE_FULL: Record<string, string> = {
  aian: 'American Indian / Alaska Native', nhpi: 'Native Hawaiian / Pacific Islander', hispanic: 'Hispanic or Latino',
  all: 'All races and ethnicities (the total for this geography)',
};
const RACE_COLOR: Record<string, string> = {
  black: '#1a4480', white: '#71767a', hispanic: '#d54309', asian: '#00a398', aian: '#8b5e0a', nhpi: '#5c5c8a', multiracial: '#54278f',
  other: '#9e9e9e', people_of_color: '#2e6da4', unknown: '#b0b0b0', all: '#1b1b1b', ne_state_avg: '#6B7280',
};

/** One spelling per group across every source (shard race_group, legacy raceth codes, IPUMS codes). */
export function normalizeRaceGroup(raw: string | null | undefined): string {
  const r = String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  switch (r) {
    case 'tot': case 'total': case '00': case 'all': case 'all_races': case 'everyone': return 'all';
    case 'b': case 'bla': case 'black': case '02': return 'black';
    case 'w': case 'wnh': case 'whi': case 'white': case '01': return 'white';
    case 'h': case 'his': case 'hispanic': case 'latino': case 'hispanic_latino': case '03': return 'hispanic';
    case 'a': case 'asn': case 'asian': case 'asian_american': case '04': return 'asian';
    case 'ai': case 'aian': case 'native_american': case '05': return 'aian';
    case 'nhpi': case 'pacific_islander': case '06': return 'nhpi';
    case 'mr': case 'multi': case 'multiracial': case 'mixed': case '07': return 'multiracial';
    default: return r;
  }
}
export const raceLabel = (race: string): string => RACE_SHORT[race] ?? race.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export const raceFullLabel = (race: string): string => RACE_FULL[race] ?? raceLabel(race);
export const raceColor = (race: string): string => RACE_COLOR[race] ?? '#71767a';
const raceRank = (race: string): number => { const i = RACE_ORDER.indexOf(race); return i < 0 ? RACE_ORDER.length : i; };

// ─── rows ───────────────────────────────────────────────────────────────────────

/** The fields the compare page reads. lib/types IndicatorRow satisfies it, so pre-loaded rows can be passed as they are. */
export interface CompareRow {
  indicator_id: string;
  domain?: string;
  geography_id: string;
  geography_level?: string;
  race_group: string;
  race_label?: string;
  /** published number, or null for a suppressed / unreliable cell (never the raw suppressed value) */
  value: number | null;
  year: number | string;
  label?: string;
  unit?: string;
  measure?: string;
  moe?: number | null;
  suppressed?: boolean;
  suppression_reason?: string | null;
}

/** Decoded shard rows for ONE geography -> compare rows: race group normalised, suppressed value dropped, one row per
 *  (indicator, measure, race, year) with a published value preferred over a suppressed twin. Rows with neither a value
 *  nor a suppression flag carry nothing and are dropped. */
export function decodedToCompareRows(decoded: DecodedRow[], geoId: string): CompareRow[] {
  const best = new Map<string, CompareRow>();
  for (const d of decoded) {
    const guard = d as unknown as GuardRow;
    const pv = publishedValue(guard, d.unit);
    const hasRaw = typeof d.value === 'number' && Number.isFinite(d.value);
    const flagged = isSuppressedRow(guard);
    if (pv == null && !hasRaw && !flagged) continue;
    const race = normalizeRaceGroup(d.race_group);
    const measure = d.measure ?? '';
    const key = `${d.indicator_id}|${measure}|${race}|${d.year}`;
    const prev = best.get(key);
    if (prev && (prev.value != null || pv == null)) continue; // keep the first published value; a suppressed twin never replaces anything
    const row: CompareRow = {
      indicator_id: d.indicator_id, domain: d.domain ? canonicalDomain(d.domain) : undefined, geography_id: geoId, geography_level: d.geography_level,
      race_group: race, race_label: d.raceth_label, value: pv, year: d.year, label: d.indicator, unit: d.unit,
      moe: typeof d.moe === 'number' ? d.moe : null,
    };
    if (measure) row.measure = measure;
    if (pv == null) { row.suppressed = true; row.suppression_reason = d.suppression_reason ?? (hasRaw && !flagged ? 'unreliable_estimate' : null); }
    best.set(key, row);
  }
  return Array.from(best.values());
}

export const shardToCompareRows = (shard: GeoShard): CompareRow[] => decodedToCompareRows(decodeShard(shard), shard.id);

type Fetcher = (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
const defaultFetcher: Fetcher = (u) => fetchData(u);
const MAX_CACHED_GEOS = 12;
const geoCache = new Map<string, Promise<CompareRow[]>>();
export const clearGeoRowCache = (): void => { geoCache.clear(); };

async function fetchGeoRows(geo: CompareGeo, fetcher: Fetcher): Promise<CompareRow[]> {
  if (SHARD_V2_ENABLED) {
    const v2 = await loadShardV2Rows(fetcher as never, [{ level: geo.level, id: geo.id }]);
    if (v2) return decodedToCompareRows(v2.rows, geo.id);
  }
  // Every level reads its core shard plus all overflow parts (geo_shards/<level>-parts.json; no manifest = the core holds everything). Compare can pick any
  // indicator, so no domain filter. A missing core rejects (HTTP status); a part that cannot be loaded rejects with GeoPartUnavailableError, so the picker
  // shows "could not load, try again", never an empty success.
  return decodedToCompareRows(await loadShardRows(fetcher as never, geo.level, geo.id), geo.id);
}

/** The rows of one geography: one shard fetch, cached (a few geographies are kept; a failure is not). */
export function loadGeoRows(geo: CompareGeo, fetcher: Fetcher = defaultFetcher): Promise<CompareRow[]> {
  const key = `${geo.level}/${geo.id}`;
  let p = geoCache.get(key);
  if (p) { geoCache.delete(key); geoCache.set(key, p); return p; } // refresh recency
  p = fetchGeoRows(geo, fetcher);
  geoCache.set(key, p);
  p.catch(() => { if (geoCache.get(key) === p) geoCache.delete(key); });
  while (geoCache.size > MAX_CACHED_GEOS) geoCache.delete(geoCache.keys().next().value as string);
  return p;
}

// ─── years and measures ─────────────────────────────────────────────────────────

/** Sort key of a year: a number, or the last 4-digit year of a period such as '2014-2016' or '2026Q2'. */
export function yearKey(y: number | string | null | undefined): number {
  if (typeof y === 'number') return y;
  const m = String(y ?? '').match(/\d{4}/g);
  return m ? Math.max(...m.map(Number)) : 0;
}
const byYearDesc = (a: number | string, b: number | string) => yearKey(b) - yearKey(a) || String(b).localeCompare(String(a));
const baseMeasure = (r: { measure?: string }) => r.measure ?? '';

/** One indicator id, or the ids of one picker entry (versions of the same question, one per survey vintage). */
type IdSet = string | readonly string[];
const toIds = (x: IdSet): Set<string> => new Set(typeof x === 'string' ? [x] : x);

function publishedYears(rows: ReadonlyArray<CompareRow>, ids: IdSet, measure: string): Map<string, number | string> {
  const want = toIds(ids);
  const out = new Map<string, number | string>();
  for (const r of rows) {
    if (!want.has(r.indicator_id) || baseMeasure(r) !== measure) continue;
    if (publishedValue(r as GuardRow, r.unit) == null) continue;
    if (!out.has(String(r.year))) out.set(String(r.year), r.year);
  }
  return out;
}

/** Years with at least one published cell for the indicator (or any of an entry's ids), newest first. */
export function compareYears(rows: ReadonlyArray<CompareRow>, ids: IdSet, measure: string): Array<number | string> {
  return Array.from(publishedYears(rows, ids, measure).values()).sort(byYearDesc);
}

/** The newest year BOTH geographies have a published value for; failing that the newest year either has; else null. */
export function defaultCompareYear(rowsA: ReadonlyArray<CompareRow>, rowsB: ReadonlyArray<CompareRow>, ids: IdSet, measure: string): number | string | null {
  const a = publishedYears(rowsA, ids, measure); const b = publishedYears(rowsB, ids, measure);
  const shared = Array.from(a.entries()).filter(([k]) => b.has(k)).map(([, v]) => v).sort(byYearDesc);
  if (shared.length) return shared[0];
  const any = [...a.values(), ...b.values()].sort(byYearDesc);
  return any.length ? any[0] : null;
}

/** Which of an entry's ids holds the published cells of `year` (the first listed when none does). */
export function idForYear(rowsA: ReadonlyArray<CompareRow>, rowsB: ReadonlyArray<CompareRow>, ids: readonly string[], measure: string, year: number | string | null): string {
  if (year != null) {
    for (const id of ids) {
      if (publishedYears(rowsA, id, measure).has(String(year)) || publishedYears(rowsB, id, measure).has(String(year))) return id;
    }
  }
  return ids[0];
}

/** Distinct measures of an indicator ('' = the base series first); empty when the indicator has no measure split. */
export function measuresFor(rows: ReadonlyArray<CompareRow>, ids: IdSet): string[] {
  const want = toIds(ids);
  const set = new Set<string>();
  for (const r of rows) if (want.has(r.indicator_id)) set.add(baseMeasure(r));
  if (set.size === 0 || (set.size === 1 && set.has(''))) return [];
  return Array.from(set).sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
}
/** The measure as a reader may see it in a caption: nothing for the base series and for a measure that is only a source code ("SS002"). */
export function measureCaption(m: string): string {
  return m === '' ? '' : (readableMeasure(m) ?? '');
}
/** The Measure picker's options: the base series is "Overall", a measure with words keeps them, one that is only a code is "Series n". Never a code. */
export function measureOptionLabels(measures: readonly string[]): Array<{ value: string; label: string }> {
  let unnamed = 0;
  const seen = new Set<string>();
  return measures.map((value) => {
    if (value === '') return { value, label: 'Overall' };
    const r = readableMeasure(value);
    if (r && !seen.has(r)) { seen.add(r); return { value, label: r.charAt(0).toUpperCase() + r.slice(1) }; }
    unnamed += 1;
    return { value, label: `Series ${unnamed}` };
  });
}

// ─── one geography's series ─────────────────────────────────────────────────────

export interface SeriesCell { race: string; label: string; value: number | null; moe: number | null; suppressed: boolean; reason?: string }

/** The cells of one geography for one indicator, measure and year: one per race group, in RACE_ORDER. Groups with only a
 *  suppressed or unreliable cell are listed apart (`suppressed`) with no number. */
export function seriesFor(
  rows: ReadonlyArray<CompareRow>,
  q: { geoId: string; indicatorId: string; measure: string; year: number | string | null },
): { cells: SeriesCell[]; suppressed: SeriesCell[] } {
  const published = new Map<string, SeriesCell>(); const withheld = new Map<string, SeriesCell>();
  if (q.year == null || !q.geoId || !q.indicatorId) return { cells: [], suppressed: [] };
  for (const r of rows) {
    if (r.geography_id !== q.geoId || r.indicator_id !== q.indicatorId || baseMeasure(r) !== q.measure || String(r.year) !== String(q.year)) continue;
    const race = normalizeRaceGroup(r.race_group);
    const v = publishedValue(r as GuardRow, r.unit);
    if (v != null) {
      if (!published.has(race)) published.set(race, { race, label: raceLabel(race), value: v, moe: typeof r.moe === 'number' ? r.moe : null, suppressed: false });
    } else if (!withheld.has(race)) {
      withheld.set(race, { race, label: raceLabel(race), value: null, moe: null, suppressed: true, reason: r.suppression_reason ?? undefined });
    }
  }
  const order = (a: SeriesCell, b: SeriesCell) => raceRank(a.race) - raceRank(b.race) || a.race.localeCompare(b.race);
  return {
    cells: Array.from(published.values()).sort(order),
    suppressed: Array.from(withheld.values()).filter((c) => !published.has(c.race)).sort(order),
  };
}

// ─── indicator catalog ──────────────────────────────────────────────────────────

/** One way of measuring an entry: ACS 5-year vs 1-year. `ids` are the registry ids that carry it (several when a survey changed its
 *  question code between vintages, e.g. BRFSS addepev2 / addepev3); the years of its data decide which id answers for a year. */
export interface CatalogVariant { key: string; label: string; ids: string[] }
/** ONE row of the indicator picker. */
export interface CatalogEntry { id: string; label: string; domain: string; levels: CompareLevel[]; variants: CatalogVariant[] }
export interface DownloadsIndicatorLike {
  id: string;
  /** rows per level in the shards (published or not) */
  levels?: Record<string, number>;
  /** PUBLISHED (non-suppressed, numeric) rows per level; when present it decides what the picker offers: an indicator whose rows are all
   *  suppressed or empty at a level must not be offered there (the user would pick an empty indicator) */
  published?: Record<string, number>;
}

const YEAR_TAIL = /\s*\((?:19|20)\d\d(?:\s*[-–]\s*(?:19|20)?\d\d)?\)\s*$/;
const ACS1 = /\s*\(ACS 1-year\)/i;
const SURVEY_LABEL: Record<string, string> = { '': 'ACS 5-year estimates', '1yr': 'ACS 1-year estimates' };

/** A registry title without the parts that are really other controls: a trailing year or year range, and "(ACS 1-year)". */
function splitTitle(title: string): { stem: string; survey: string; hadYear: boolean } {
  let s = title.trim();
  // a registry title shortened in the MIDDLE ("... question text ... rest", e.g. the Medicaid core-set measures) is cut back to its heading, before the first colon:
  // the middle cut also drops parentheses, which left the label unbalanced and unreadable
  if (/\s\.\.\.\s/.test(s)) { const c = s.indexOf(':'); if (c > 0) s = s.slice(0, c).trim(); }
  let survey = '';
  if (ACS1.test(s)) { survey = '1yr'; s = s.replace(ACS1, ''); }
  const hadYear = YEAR_TAIL.test(s);
  s = s.replace(YEAR_TAIL, '');
  const open = (s.match(/\(/g) ?? []).length; const close = (s.match(/\)/g) ?? []).length;
  if (open > close) s += ')'.repeat(open - close); // a registry title cut off inside a parenthesis
  return { stem: s.replace(/\s+/g, ' ').trim(), survey, hadYear };
}

function shortSource(src: string | undefined): string {
  if (!src) return '';
  const s = src.replace(/^U\.S\. Census Bureau,\s*/i, '').split(/\s\(|,\s*(?:table|vintages?)\b/i)[0].trim();
  const cut = s.length > 70 ? s.slice(0, 70).replace(/\s+\S*$/, '') : s;
  // a table or variable id in a source name ("ACS 5-year B05003") is a code, never shown
  return cut.split(/\s+/).filter((w) => !isCodeToken(w, false)).join(' ');
}

/** "2011–2021 data" / "2025 data" from a registry vintage ("2011-2021", "CRDC 2011-12, CRDC 2013-14"); '' when it has no year */
function dataYears(vintage: string | undefined): string {
  const ys = (vintage ?? '').match(/\b(?:19|20)\d\d\b/g)?.map(Number) ?? [];
  if (!ys.length) return '';
  const lo = Math.min(...ys), hi = Math.max(...ys);
  return lo === hi ? `${lo} data` : `${lo}\u2013${hi} data`;
}

/** how far down the geography ladder an entry has published rows, in words */
function reach(levels: readonly CompareLevel[]): string {
  if (!levels.length) return '';
  const finest = COMPARE_LEVELS.map((l) => l.level).filter((l) => levels.includes(l)).pop();
  const label: Partial<Record<CompareLevel, string>> = { county: 'down to counties', place: 'down to cities and towns', zcta: 'down to ZIP codes', tract: 'down to census tracts' };
  return finest === 'state' || !finest ? 'statewide only' : label[finest] ?? '';
}

/** Registry indicators (not superseded, not hidden) that have rows in the shards, ONE entry per indicator:
 *   - ids whose titles differ only by a year range are the versions of one question -> one entry, the years come from the data;
 *   - the ACS 5-year and 1-year twins -> one entry with two named variants;
 *   - different series the registry happens to title alike stay apart and are told apart in words ("pooled midterm").
 *  `legacyOnly` counts the visible registry ids that have no state / county / city / ZIP / tract row in any shard (after Release 2: US-only, metro-only, school-level,
 *  institution-level series, or two sources that disagree), and `unavailable` names them, so the page can say so instead of hiding them. */
export function buildCatalog(
  registry: Pick<Registry, 'ids' | 'get' | 'label'>,
  downloads: ReadonlyArray<DownloadsIndicatorLike>,
): { entries: CatalogEntry[]; legacyOnly: number; servableIds: Set<string>; unavailable: Array<{ id: string; label: string; domain: string }>; pooledAreaOnly: Array<{ id: string; label: string; domain: string }> } {
  const levelsOf = new Map<string, CompareLevel[]>();
  for (const d of downloads) {
    const counts = d.published ?? d.levels;
    const lv = COMPARE_LEVELS.map((l) => l.level).filter((l) => (counts?.[l] ?? 0) > 0);
    if (lv.length) levelsOf.set(d.id, lv);
  }
  type Item = { id: string; domain: string; stem: string; survey: string; hadYear: boolean; levels: CompareLevel[] };
  const families = new Map<string, Item[]>();
  let visible = 0;
  const unavailable: Array<{ id: string; label: string; domain: string }> = [];
  // series that exist only for pooled areas (region level): not places, so never offered and never counted as missing, but NAMED so the page can say they exist (page-coverage gate)
  const pooledAreaOnly: Array<{ id: string; label: string; domain: string }> = [];
  for (const id of registry.ids()) {
    const m = registry.get(id);
    if (!m || m.supersededBy || m.hidden) continue;
    if (m.pooled_area === true || isPooledAreaId(id)) { pooledAreaOnly.push({ id, label: registry.label(id), domain: canonicalDomain(m.domain) }); continue; } // pooled rural/urban areas are not places (region level is not a Compare level): never offered, never counted as missing, but named in `pooledAreaOnly`
    visible++;
    const levels = levelsOf.get(id);
    if (!levels) { unavailable.push({ id, label: registry.label(id), domain: canonicalDomain(m.domain) }); continue; }
    const t = splitTitle(registry.label(id));
    const domain = canonicalDomain(m.domain);
    const key = `${domain}|${t.stem.toLowerCase()}`;
    const item: Item = { id, domain, stem: t.stem, survey: t.survey, hadYear: t.hadYear, levels };
    const list = families.get(key); if (list) list.push(item); else families.set(key, [item]);
  }

  type Series = { survey: string; items: Item[] };
  const drafts: Array<{ domain: string; stem: string; series: Series[]; split: boolean }> = [];
  for (const items of families.values()) {
    const cells = new Map<string, Item[]>();
    for (const it of items) { const c = cells.get(it.survey); if (c) c.push(it); else cells.set(it.survey, [it]); }
    const series: Series[] = [];
    for (const [survey, list] of cells) {
      if (list.length === 1 || list.every((x) => x.hadYear)) series.push({ survey, items: list });
      else for (const it of list) series.push({ survey, items: [it] }); // alike titles, no year tag: different series
    }
    const split = series.length > cells.size;
    if (split) for (const s1 of series) drafts.push({ domain: items[0].domain, stem: items[0].stem, series: [s1], split });
    else drafts.push({ domain: items[0].domain, stem: items[0].stem, series, split });
  }

  const entries: CatalogEntry[] = drafts.map((d) => {
    const order = [...d.series].sort((a, b) => (a.survey === '' ? -1 : b.survey === '' ? 1 : a.survey.localeCompare(b.survey)));
    const multi = order.length > 1;
    const variants: CatalogVariant[] = order.map((sv) => ({
      key: sv.survey,
      label: multi || sv.survey ? (SURVEY_LABEL[sv.survey] ?? sv.survey) : '',
      ids: sv.items.map((x) => x.id).sort(),
    }));
    const levels = Array.from(new Set(order.flatMap((sv) => sv.items.flatMap((x) => x.levels)))).sort((a, b) => COMPARE_LEVELS.findIndex((l) => l.level === a) - COMPARE_LEVELS.findIndex((l) => l.level === b));
    // a lone 1-year series keeps its tag in the title: the tag is how the numbers were measured, not a year
    const label = !multi && order[0].survey === '1yr' ? `${d.stem} (ACS 1-year)` : d.stem;
    return { id: variants[0].ids[0], label, domain: d.domain, levels, variants };
  });

  // alike titles that remain: say how they differ, in words a reader knows, taken from the registry (source, data years, how far down the
  // geography ladder the rows go), never from the id (fix-p12-labels: "Child poverty rate (nea sj acs pct child poverty)"). Every member of a group gets a
  // descriptor, so none is left bare next to a described one. Tried in order; the first that gives every member a different, non-empty descriptor wins.
  const groups = new Map<string, CatalogEntry[]>();
  for (const e of entries) { const k = `${e.domain}|${e.label}`; const g = groups.get(k); if (g) g.push(e); else groups.set(k, [e]); }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const parts = g.map((e) => {
      const m = registry.get(e.id);
      return { source: shortSource(m?.source), years: dataYears(m?.vintage), reach: reach(e.levels) };
    });
    const join = (p: { source: string; years: string; reach: string }, keys: Array<'source' | 'years' | 'reach'>) => keys.map((k) => p[k]).filter(Boolean).join(', ');
    const tries: Array<Array<'source' | 'years' | 'reach'>> = [['source'], ['years'], ['source', 'years'], ['reach'], ['source', 'years', 'reach']];
    let chosen: string[] | null = null;
    for (const keys of tries) {
      const d = parts.map((p) => join(p, keys));
      if (d.every(Boolean) && new Set(d).size === g.length) { chosen = d; break; }
    }
    g.forEach((e, i) => { e.label = `${e.label} (${chosen ? chosen[i] : `variant ${i + 1}`})`; });
  }
  entries.sort((a, b) => a.label.localeCompare(b.label));
  const servableIds = new Set(entries.flatMap((e) => e.variants.flatMap((v) => v.ids)));
  const byDomainLabel = (a: { domain: string; label: string }, b: { domain: string; label: string }) => a.domain.localeCompare(b.domain) || a.label.localeCompare(b.label);
  return { entries, legacyOnly: visible - servableIds.size, servableIds, unavailable: unavailable.sort(byDomainLabel), pooledAreaOnly: pooledAreaOnly.sort(byDomainLabel) };
}

// ─── is A really better or worse than B? ────────────────────────────────────────

export type CompareVerdict =
  | { status: 'none' }
  /** the two cells print the same difference: neither is better or worse */
  | { status: 'tie' }
  /** counts, totals, ratios and indices have no better/worse between two places of different size */
  | { status: 'not_comparable' }
  | { status: 'no_direction' }
  /** the reliability standard: a figure on either side is unreliable / suppressed / has no residents / unreported at this geography, so the two cannot be compared */
  | { status: 'not_enough_reliable_data' }
  /** both margins of error are published and the difference is smaller than they allow: not a real difference at 90% confidence */
  | { status: 'within_moe'; threshold: number }
  | { status: 'worse_a' | 'better_a'; tested: boolean; threshold: number | null };

/**
 * The verdict for one row of the Value Comparison table (same indicator, same year, same group, two geographies).
 *
 * Census rule for comparing two published estimates (ACS Handbook, "Statistical Testing"): the difference is real at 90% confidence
 * only when |A - B| > sqrt(MOE_A^2 + MOE_B^2) (the MOEs are 1.645 x SE, so this is z = 1.645 on SE_diff = sqrt(SE_A^2 + SE_B^2)).
 * Without a published MOE on both sides the direction is still reported but marked untested. A difference that prints as zero is
 * a tie. Indicators that are counts / ratios / indices (comparable === false) get no verdict at all: a bigger county simply has
 * more of everything.
 */
export function compareVerdict(o: {
  a: number | null; b: number | null; moeA?: number | null; moeB?: number | null;
  direction: 'higher_better' | 'lower_better' | 'neutral'; comparable: boolean;
  /** half of the last printed digit: |diff| below it prints as zero */
  zeroBelow: number;
  /** reliability-standard inputs of the two figures (value and margin of error are taken from a / b / moeA / moeB when omitted); when both are given the standard applies */
  inputA?: Omit<ReliabilityInput, 'value'>;
  inputB?: Omit<ReliabilityInput, 'value'>;
}): CompareVerdict {
  if (o.a == null || o.b == null || !Number.isFinite(o.a) || !Number.isFinite(o.b)) return { status: 'none' };
  if (!o.comparable) return { status: 'not_comparable' };
  if (o.inputA && o.inputB) {
    const ia: ReliabilityInput = { moe: o.moeA ?? null, ...o.inputA, value: o.a };
    const ib: ReliabilityInput = { moe: o.moeB ?? null, ...o.inputB, value: o.b };
    const usable = (i: ReliabilityInput) => usagePolicy(classifyReliability(i), { level: i.geography_level, unit: i.unit, race: i.race ?? null }).derived;
    const d = classifyDifference(ia, ib);
    if (!usable(ia) || !usable(ib) || d.status === 'suppressed' || d.status === 'not_applicable') return { status: 'not_enough_reliable_data' };
  }
  const diff = o.a - o.b;
  if (Math.abs(diff) < o.zeroBelow) return { status: 'tie' };
  if (o.direction === 'neutral') return { status: 'no_direction' };
  const haveMoe = typeof o.moeA === 'number' && typeof o.moeB === 'number' && o.moeA > 0 && o.moeB > 0;
  const threshold = haveMoe ? Math.sqrt((o.moeA as number) ** 2 + (o.moeB as number) ** 2) : null;
  if (threshold != null && Math.abs(diff) <= threshold) return { status: 'within_moe', threshold };
  const aWorse = o.direction === 'higher_better' ? diff < 0 : diff > 0;
  return { status: aWorse ? 'worse_a' : 'better_a', tested: haveMoe, threshold };
}

// ─── number formatting ──────────────────────────────────────────────────────────

const fixed = (v: number, d: number) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

/** A value in its own unit: thousands separators, %, $. The registry decides when it knows the id; otherwise the row's unit does. */
export function formatCompareValue(registry: Pick<Registry, 'has' | 'format' | 'get'> | null, id: string, measure: string, v: number | null | undefined, unitHint?: string): string {
  if (v == null || Number.isNaN(v)) return 'N/A';
  if (registry?.has(id)) {
    const meta = registry.get(id, measure || undefined);
    // the registry types 'average household size (persons)' as a ratio, which would print "2.41x"; it is a plain count of people
    if (meta?.unit === 'ratio' && /\bpersons?\b|\bpeople\b/i.test(meta.label)) return fixed(v, meta.decimals);
    return registry.format(id, measure || undefined, v);
  }
  switch (canonicalUnit(unitHint)) {
    case 'percent_0_100': return `${fixed(v, 1)}%`;
    case 'proportion': return `${fixed(v * 100, 1)}%`;
    case 'usd': return `${v < 0 ? '-' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
    case 'rate_per_100k': return `${fixed(v, 1)} per 100k`;
    case 'count': return fixed(Math.round(v), 0);
    default: return fixed(v, Math.abs(v) >= 100 ? 0 : 2);
  }
}

/** A signed difference between two geographies' values of one indicator, with its unit. */
export function formatCompareDiff(registry: Pick<Registry, 'get'> | null, id: string, measure: string, d: number | null | undefined, unitHint?: string): string {
  if (d == null || Number.isNaN(d)) return 'N/A';
  const meta = registry?.get(id, measure || undefined);
  if (meta) return formatIndicatorDiff(meta, d);
  const sign = d >= 0 ? '+' : '-'; const a = Math.abs(d);
  switch (canonicalUnit(unitHint)) {
    case 'percent_0_100': return `${sign}${fixed(a, 1)} pts`;
    case 'usd': return `${sign}$${Math.round(a).toLocaleString('en-US')}`;
    default: return `${sign}${fixed(a, a >= 100 ? 0 : 2)}`;
  }
}

// ─── export ─────────────────────────────────────────────────────────────────────

const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV of the comparison: raw numbers (no symbols), names quoted when they contain a comma, the indicator and year under the table. */
export function compareCsv(o: { indicator: string; year: number | string | null; unit: string; geoA: string; geoB: string; rows: Array<{ race: string; a: number | null; b: number | null }> }): string {
  const lines = [`Race,${csvCell(o.geoA)},${csvCell(o.geoB)}`];
  for (const r of o.rows) lines.push(`${csvCell(r.race)},${r.a ?? ''},${r.b ?? ''}`);
  lines.push('', `Indicator,${csvCell(o.indicator)}`, `Year,${csvCell(String(o.year ?? ''))}`, `Unit,${csvCell(o.unit)}`, 'Source,Nebraska Equity Atlas (neequityatlas.com)');
  return lines.join('\n');
}
