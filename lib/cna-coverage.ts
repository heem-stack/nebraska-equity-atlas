/**
 * cna-coverage.ts -- the pure data layer that lets the Community Needs Assessment (components/cna-client.tsx) use EVERY race group and
 * EVERY year the Atlas publishes for the geography being assessed, instead of one hand-typed Black/White pair for the latest year.
 *
 * Why this exists (stat-cna-coverage). The CNA read its numbers from two statewide files (home_stats.json, cna_hp2030_statewide_supplement.json):
 * 20 hand-listed indicators, Black and White only, one vintage, and a notice that the geography picker "does not change any value". The
 * geography shards (public/data/geo_shards/<level>/<id>.json) hold ~1,000 indicators x up to 9 race groups x every published year at state,
 * county, place, ZIP and tract level. This module turns the decoded rows of one shard into a coverage object in which NO published cell is
 * dropped: every (indicator, measure, race group, year) is either a published value or carries an explicit reason why it is not shown.
 *
 * Rules applied here (docs/data-standard.md, lib/data-guards.ts):
 *  - a value is shown only through publishedValue() (suppressed, CV > 0.40 and wide-MOE zeros become flagged cells, never numbers);
 *  - a ratio is built only through safeRateRatio() with the registry meta (comparable across races), only between two published cells of the
 *    SAME year (years and survey vintages are never mixed), and never for the all-races or a combined group; years-of-life style measures get a
 *    difference, not a ratio;
 *  - direction (lower_better / higher_better) comes from the registry; a neutral or unregistered indicator gets no "fares worse" verdict;
 *  - rank 1 = best group on the indicator's own direction; equal values (at the indicator's display precision) share a rank (1, 1, 3);
 *  - groups overlap (Hispanic is any race; see the registry race basis): nothing here ever adds groups together;
 *  - reliability (fix-reports/reliability-standard.md, lib/reliability.ts): every cell is classified; an unreliable, suppressed or no-residents
 *    cell is withheld with its reason; a 'use with caution' value is quoted as "about X (95% interval a to b)"; a modeled value says so; a
 *    value of unknown reliability is shown with that note but never ranked, compared or quoted in generated text below state level (and below
 *    county level for a single race group); a group with fewer than 100 residents in the area (ACS) is thin: its rate is replaced by the
 *    Nebraska estimate with the sentence of the standard, or by NO_RELIABLE_MESSAGE; a ratio needs two derivable cells and passes classifyRatio;
 *  - rounding happens once, in the display text (registry.format), never in a stored number.
 * No React, no I/O: unit-testable (see __tests__/stat-cna-coverage*.test.ts).
 */
import { publishedValue, isSuppressedRow, safeRateRatio, canonicalUnit } from './data-guards';
import { RACE_BASIS_CAPTION, humanizeIndicatorId, type IndicatorMeta, type RaceBasis, type Registry } from './indicator-registry';
import { disambiguateMeasureLabels, qualifyWithMeasure } from './readable-label';
import { getRaceLabel } from './canonical/race';
import { PEOPLE_OF_COLOR_COMPOSITE_LABEL } from './race-label-constants';
import { splitCoveredSuperseded } from './superseded-cells';
import {
  MIN_DENOMINATOR,
  NO_RELIABLE_MESSAGE,
  classifyRatio,
  classifyReliability,
  inferSourceFamily,
  usagePolicy,
  type GeoLevel,
  type ReliabilityStatus,
  type SourceFamily,
} from './reliability';
import { RELIABILITY_LEGEND, thinDataSentence } from './reliability-display';

export { RELIABILITY_LEGEND, NO_RELIABLE_MESSAGE };

// ─── race groups ────────────────────────────────────────────────────────────────

/** the eight race / ethnicity groups of the Atlas, in table order (White, the usual reference, first) */
export const CNA_RACE_GROUPS = ['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other'] as const;
export type CnaRaceGroup = (typeof CNA_RACE_GROUPS)[number];
export const ALL_RACES_KEY = 'all';
/** a group some series publish that is made of the others (overlaps them): shown, never ranked, never a ratio side */
export const COMBINED_GROUP_KEYS: ReadonlySet<string> = new Set(['people_of_color']);
/** shard race values that are not a race group (the data-standard says they stay out of the nine groups): carried and flagged, never compared */
export const NOT_A_RACE_KEYS: ReadonlySet<string> = new Set(['unknown', 'unreported']);

export type RaceKind = 'race' | 'all' | 'combined' | 'not_a_race';

export function raceKind(key: string): RaceKind {
  if (key === ALL_RACES_KEY) return 'all';
  if (COMBINED_GROUP_KEYS.has(key)) return 'combined';
  if (NOT_A_RACE_KEYS.has(key)) return 'not_a_race';
  return 'race';
}

const RACE_LABEL_OVERRIDE: Record<string, string> = {
  all: 'All residents',
  people_of_color: `${PEOPLE_OF_COLOR_COMPOSITE_LABEL} (combined group)`,
  unknown: 'Race not reported',
  unreported: 'Race not reported',
};

export function raceLabel(key: string): string {
  if (RACE_LABEL_OVERRIDE[key]) return RACE_LABEL_OVERRIDE[key];
  const l = getRaceLabel(key);
  if (l && l !== key) return l;
  return key.split('_').map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ');
}

function raceSortIndex(key: string): number {
  const i = (CNA_RACE_GROUPS as readonly string[]).indexOf(key);
  if (i >= 0) return i;
  if (key === ALL_RACES_KEY) return 100;
  if (COMBINED_GROUP_KEYS.has(key)) return 101;
  if (NOT_A_RACE_KEYS.has(key)) return 103;
  return 102;
}

// ─── cells ──────────────────────────────────────────────────────────────────────

/** why a cell has no number */
export type CellStatus = 'published' | 'suppressed' | 'unreliable' | 'not_published' | 'not_applicable';

export interface CoverageCell {
  race: string;
  /** the year exactly as the source states it ("2024", "2019-2023", "undated") */
  yearKey: string;
  /** the published number in the indicator's own unit; null for every status but 'published' (a suppressed raw value is never carried) */
  value: number | null;
  status: CellStatus;
  /** 90% margin of error as published, in the value's unit */
  moe: number | null;
  /** plain-words reason for a cell with no number */
  reason?: string;
  /** coefficient of variation (SE / value, SE = MOE / 1.645) when it could be computed */
  cv?: number | null;
  /** lib/reliability.ts status of the estimate itself (a 'published' cell can be reliable, use_with_caution, modeled or unknown) */
  reliability: ReliabilityStatus;
  /** 95% interval: NOT computed at build (the exact intervals cost about 2 ms a cell, 90 s for a state shard); use ciOf(cov, cell) when one is shown or quoted */
  ci95: [number, number] | null;
  /** the cell may feed a ratio, a rank, a gap or generated text (usagePolicy.derived, not a thin group) */
  derivable: boolean;
  /** the cell may be ranked (rank, or rank among modeled values) */
  rankable: boolean;
  /** residents of this group in the area (ACS estimate) when the shard carries it */
  groupPopulation: number | null;
  /** fewer than 100 residents of the group: the rate is replaced by a fallback, never shown (standard R5) */
  thin: boolean;
  /** the source published a number for this cell and did not suppress it (cheap: no reliability classification). A cell with hasValue can still be withheld by the standard. */
  hasValue: boolean;
}

/** one source row, as lib/geo-shard.ts decodeShard / decodeShardAny returns it */
export interface CoverageRow {
  indicator_id: string;
  race_group: string;
  value: number | string | null;
  year?: number | string | null;
  unit?: string | null;
  indicator?: string | null;
  domain?: string | null;
  moe?: number | string | null;
  suppressed?: unknown;
  suppression_reason?: string | null;
  measure?: string;
}

const SUPPRESSION_TEXT: Record<string, string> = {
  low_n: 'sample too small to publish',
  high_moe: 'margin of error too large to publish',
  not_published: 'the source does not publish this value',
  no_estimate: 'the source has no estimate',
  api_no_estimate: 'the source has no estimate',
  api_bracket_floor: 'the estimate is below the source\u2019s reporting floor',
  agency_not_reporting: 'the reporting agency did not report',
  source_month_missing: 'the source is missing the reporting month',
  zero_population: 'no population in this group here',
  withheld_by_source: 'withheld by the source',
  data_quality_review: 'withheld pending a data-quality review',
  bottom_coded: 'at the source\u2019s bottom-code limit, not an exact value',
  top_coded: 'at the source\u2019s top-code limit, not an exact value',
  invalid_negative: 'the source value is not valid',
};

/** plain-words text for a suppression reason; an unknown reason is shown as the source wrote it (never dropped) */
export function suppressionText(reason: string | null | undefined): string {
  const r = (reason ?? '').trim();
  if (!r) return 'suppressed by the source or the Atlas (no reason recorded)';
  return SUPPRESSION_TEXT[r] ?? r;
}

function toNumber(v: unknown): number | null {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

export function yearKeyOf(year: unknown): string {
  if (year === null || year === undefined || year === '') return 'undated';
  const s = String(year).trim();
  return s === '' || s === 'NaN' || s === 'null' || s === 'undefined' ? 'undated' : s;
}

/** sort key of a year label: its latest four-digit year ("2019-2023" -> 2023); 0 for an undated cell */
export function yearSortKey(yearKey: string): number {
  const m = yearKey.match(/(?:19|20)\d{2}/g);
  return m ? Math.max(...m.map(Number)) : 0;
}

const isRangeYear = (k: string) => /^(?:19|20)\d{2}\s*[-\u2013\u2014/]\s*(?:19|20)?\d{2}$/.test(k.trim());

const COMPUTED_FIELDS = ['value', 'status', 'reason', 'cv', 'ci95', 'reliability', 'derivable', 'rankable', 'thin'] as const;

/**
 * A cell whose reliability classification runs on first read of any classified field. lib/reliability.ts classifies a percentage by an exact
 * confidence interval (about 8 ms for a large ACS universe, 95 s for one state shard), so building the whole coverage object eagerly froze the
 * page. Cells the source already withheld or left empty need no classification and are built at once; every other cell is classified when a table,
 * a sentence, an export line or a test first reads it, then cached as plain data.
 */
function makeCell(row: CoverageRow, unit: string | null | undefined, race: string, yearKey: string, ctx: CellContext): CoverageCell {
  const needsClassification = !isSuppressedRow({ value: row.value, suppressed: row.suppressed as never }) && toNumber(row.value) != null;
  if (!needsClassification) return computeCell(row, unit, race, yearKey, ctx);
  return new LazyCell(race, yearKey, toNumber(row.moe), ctx.groupPopulation, row, unit, ctx) as unknown as CoverageCell;
}

const PENDING = new WeakMap<object, { row: CoverageRow; unit: string | null | undefined; ctx: CellContext }>();

/** a cell classified on first read of a computed field (prototype getters, so building 47,000 of them costs almost nothing) */
class LazyCell {
  constructor(
    public race: string,
    public yearKey: string,
    public moe: number | null,
    public groupPopulation: number | null,
    row: CoverageRow,
    unit: string | null | undefined,
    ctx: CellContext,
  ) {
    PENDING.set(this, { row, unit, ctx });
  }
  hasValue = true;
  private settle(): CoverageCell {
    const p = PENDING.get(this)!;
    const done = computeCell(p.row, p.unit, this.race, this.yearKey, p.ctx);
    for (const k of COMPUTED_FIELDS) Object.defineProperty(this, k, { value: done[k], writable: true, enumerable: true, configurable: true });
    PENDING.delete(this);
    return done;
  }
  get value() { return this.settle().value; }
  get status() { return this.settle().status; }
  get reason() { return this.settle().reason; }
  get cv() { return this.settle().cv; }
  get ci95() { return this.settle().ci95; }
  get reliability() { return this.settle().reliability; }
  get derivable() { return this.settle().derivable; }
  get rankable() { return this.settle().rankable; }
  get thin() { return this.settle().thin; }
}

interface CellContext {
  level: GeoLevel;
  family: SourceFamily;
  groupPopulation: number | null;
}

function computeCell(row: CoverageRow, unit: string | null | undefined, race: string, yearKey: string, ctx: CellContext): CoverageCell {
  const moe = toNumber(row.moe);
  const base = { race, yearKey, moe, ci95: null as [number, number] | null, groupPopulation: ctx.groupPopulation, thin: false, hasValue: false };
  const none = { derivable: false, rankable: false };
  const guardRow = { value: row.value, suppressed: row.suppressed as never, suppression_reason: row.suppression_reason, moe: row.moe as never, unit };
  if (isSuppressedRow(guardRow)) {
    if (row.suppression_reason === 'zero_population') {
      return { ...base, ...none, value: null, status: 'not_applicable', reliability: 'not_applicable', reason: 'no residents of this group in this area, so no rate exists' };
    }
    return { ...base, ...none, value: null, status: 'suppressed', reliability: 'suppressed', reason: suppressionText(row.suppression_reason) };
  }
  const v = toNumber(row.value);
  if (v == null) return { ...base, ...none, value: null, status: 'not_published', reliability: 'suppressed', reason: 'the source has no value for this group and year' };
  // thin group (standard R5): a rate or share for fewer than 100 residents of the group is never shown; counts are exempt
  const thinGroup = ctx.groupPopulation != null && ctx.groupPopulation > 0 && ctx.groupPopulation < MIN_DENOMINATOR && canonicalUnit(unit) !== 'count' && raceKind(race) === 'race';
  if (thinGroup) {
    return {
      ...base,
      ...none,
      hasValue: true,
      thin: true,
      value: null,
      status: 'unreliable',
      reliability: 'unreliable',
      reason: `fewer than ${MIN_DENOMINATOR} residents of this group in this area (ACS estimate ${ctx.groupPopulation}), too few for a reliable rate`,
    };
  }
  const r = classifyReliability({
    value: v,
    moe,
    unit,
    source_family: ctx.family,
    geography_level: ctx.level,
    race,
    year: yearKey,
    group_population: ctx.groupPopulation,
    suppressed: null,
    suppression_reason: row.suppression_reason ?? null,
    noCi: true,
  });
  const common = { ...base, hasValue: true, cv: r.cv, reliability: r.status };
  if (r.status === 'not_applicable') {
    return { ...common, ...none, value: null, status: 'not_applicable', reason: 'no residents of this group in this area, so no rate exists' };
  }
  if (r.status === 'suppressed' || r.status === 'unreliable') {
    return { ...common, ...none, value: null, status: 'unreliable', reason: r.reason };
  }
  // the older display guard stays as a second gate (a zero share with a wide margin, CV above 0.40)
  const pub = publishedValue(guardRow, unit);
  if (pub == null) return { ...common, ...none, value: null, status: 'unreliable', reliability: 'unreliable', reason: r.reason };
  const pol = usagePolicy(r, { level: ctx.level, unit, race });
  return { ...common, value: pub, status: 'published', derivable: pol.derived, rankable: pol.rank || pol.rankAmongModeled };
}

// ─── indicator coverage ─────────────────────────────────────────────────────────

export type Direction = 'higher_better' | 'lower_better' | 'neutral';

export interface YearInfo { key: string; sort: number; label: string }

export interface IndicatorCoverage {
  /** `${id}\u0000${measure}` */
  key: string;
  id: string;
  measure: string;
  label: string;
  /** label + the measure when the registry label does not already name it, so two measures of one id never share a title */
  title: string;
  domain: string;
  unit: string;
  registered: boolean;
  direction: Direction;
  /** geography level of the rows (lib/reliability.ts GeoLevel) and the source family inferred from the registry source */
  level: GeoLevel;
  family: SourceFamily;
  /** a ratio (or difference) between race groups is meaningful for this indicator (registry comparableAcrossRaces and a rate-like unit) */
  comparable: boolean;
  /** 'ratio' for rates, shares, medians and dollars; 'difference' for years of life; 'none' when groups cannot be compared */
  comparison: 'ratio' | 'difference' | 'none';
  raceBasis: RaceBasis;
  raceBasisCaption: string;
  source?: string;
  survey: 'acs5' | 'acs1' | 'other';
  /** ascending */
  years: YearInfo[];
  /** present groups, table order */
  races: string[];
  byRace: Record<string, Record<string, CoverageCell>>;
  /** residents of a race group in the area (ACS B01001) for a year, or null when the shard does not carry it: lets a group the source has no row for be told apart from a group with no residents */
  populationOf: (race: string, yearKey: string) => number | null;
  /** classification of every cell (reads, and so classifies, all of them: use for audits, not for first paint) */
  counts: { published: number; suppressed: number; unreliable: number; notPublished: number; notApplicable: number; caution: number };
  /** cells the source published and did not suppress, and the rest (no classification needed) */
  sourceCounts: { withValue: number; withheldBySource: number };
}

export interface ExcludedEntry { id: string; measure: string; reason: string; rows: number }

export interface CnaCoverage {
  entries: Record<string, IndicatorCoverage>;
  /** domain, then label */
  order: string[];
  /** indicators carried by the shard but deliberately not offered, each with its reason (never silent) */
  excluded: ExcludedEntry[];
  rowCount: number;
}

const RATE_UNITS = new Set(['percent_0_100', 'proportion', 'usd', 'rate_per_100k', 'rate']);
const RATE_MEASURE_TYPES = new Set(['rate', 'share', 'median', 'mean', 'per_capita']);

function comparisonKind(meta: IndicatorMeta | undefined): 'ratio' | 'difference' | 'none' {
  if (!meta || meta.hidden || meta.composition || meta.comparableAcrossRaces !== true) return 'none';
  if (meta.measureType && !RATE_MEASURE_TYPES.has(meta.measureType)) return 'none';
  if (RATE_UNITS.has(meta.unit)) return 'ratio';
  if (meta.unit === 'years') return 'difference';
  return 'none';
}

function surveyOf(meta: IndicatorMeta | undefined): 'acs5' | 'acs1' | 'other' {
  const src = `${meta?.source ?? ''} ${meta?.label ?? ''}`;
  if (!/American Community Survey|\bACS\b/i.test(src)) return 'other';
  return /1-?year/i.test(src) ? 'acs1' : 'acs5';
}

/** residents of each race group in the area (ACS B01001 population by race): the latest published estimate at or before a year (5-year first, then 1-year) */
function groupPopulations(rows: readonly CoverageRow[]): (race: string, yearKey: string) => number | null {
  const byRace = new Map<string, { sort: number; pop: number; five: boolean }[]>();
  for (const r of rows) {
    const five = r.indicator_id === 'acs5_b01001_population';
    if (!five && r.indicator_id !== 'acs1_b01001_population') continue;
    if (isSuppressedRow({ value: r.value, suppressed: r.suppressed as never })) continue;
    const pop = toNumber(r.value);
    const race = String(r.race_group ?? '');
    if (pop == null || !race || race === ALL_RACES_KEY) continue;
    const list = byRace.get(race) ?? [];
    list.push({ sort: yearSortKey(yearKeyOf(r.year)), pop, five });
    byRace.set(race, list);
  }
  return (race, yearKey) => {
    const list = byRace.get(race);
    if (!list) return null;
    const y = yearSortKey(yearKey);
    const atOrBefore = list.filter((e) => e.sort <= y && e.sort > 0);
    if (atOrBefore.length === 0) return null;
    const latest = Math.max(...atOrBefore.map((e) => e.sort));
    const same = atOrBefore.filter((e) => e.sort === latest);
    return (same.find((e) => e.five) ?? same[0]).pop;
  };
}

/**
 * Coverage of every indicator in a set of decoded shard rows. `registry` null = the registry could not be loaded: indicators are still listed
 * with every cell, but nothing is compared (no ratio, no verdict, no rank) because the registry is what says a comparison is valid.
 */
export function buildCoverage(
  rows: readonly CoverageRow[],
  registry: Pick<Registry, 'get' | 'raceBasis'> | null,
  opts: { level?: GeoLevel } = {},
): CnaCoverage {
  const level: GeoLevel = opts.level ?? 'state';
  const populations = groupPopulations(rows);
  const groups = new Map<string, { id: string; measure: string; rows: CoverageRow[] }>();
  // a superseded series is left out only where its replacement carries every cell of it (listed below, never silent); one the replacement
  // does not fully carry stays under its own id, so no published value is lost to a thinner replacement (lib/superseded-cells.ts)
  const { kept, covered } = splitCoveredSuperseded(rows, registry);
  for (const r of kept) {
    const measure = r.measure ?? '';
    const key = `${r.indicator_id}\u0000${measure}`;
    let g = groups.get(key);
    if (!g) { g = { id: r.indicator_id, measure, rows: [] }; groups.set(key, g); }
    g.rows.push(r);
  }
  const entries: Record<string, IndicatorCoverage> = {};
  const excluded: ExcludedEntry[] = covered.map((c) => ({ id: c.id, measure: c.measure, reason: `superseded by ${c.keeper}, which carries the same cells`, rows: c.rows }));
  for (const [key, g] of groups) {
    const meta = registry?.get(g.id, g.measure || undefined);
    if (meta?.hidden) { excluded.push({ id: g.id, measure: g.measure, reason: 'a denominator or universe count the Atlas never displays', rows: g.rows.length }); continue; }
    const unit = meta?.unit ?? g.rows.find((r) => r.unit)?.unit ?? '';
    const byRace: Record<string, Record<string, CoverageCell>> = {};
    const counts = { published: 0, suppressed: 0, unreliable: 0, notPublished: 0, notApplicable: 0, caution: 0 }; // replaced by a lazy getter below
    const yearSet = new Set<string>();
    const rawSeen = new Map<string, string>();
    for (const r of g.rows) {
      const race = String(r.race_group ?? '').trim() || 'unknown';
      const yk = yearKeyOf(r.year);
      yearSet.add(yk);
      const cell = makeCell(r, unit, race, yk, { level, family: inferSourceFamily(meta?.source ?? null), groupPopulation: raceKind(race) === 'race' ? populations(race, yk) : null });
      const slot = (byRace[race] ??= {});
      const prior = slot[yk];
      if (!prior) rawSeen.set(`${race}\u0000${yk}`, `${String(r.value)}\u0000${String(r.suppressed)}`);
      if (prior) {
        // two source rows for one cell: if they disagree, neither is shown (never pick one silently)
        const same = rawSeen.get(`${race}\u0000${yk}`) === `${String(r.value)}\u0000${String(r.suppressed)}`;
        if (!same) {
          slot[yk] = { race, yearKey: yk, moe: null, ci95: null, groupPopulation: null, thin: false, hasValue: false, cv: null, value: null, status: 'not_published', derivable: false, rankable: false, reliability: 'suppressed', reason: 'the source holds two different values for this cell, so none is shown' };
        }
        continue;
      }
      slot[yk] = cell;
    }
    let withValue = 0;
    let withheldBySource = 0;
    for (const slot of Object.values(byRace)) for (const c of Object.values(slot)) { if (c.hasValue) withValue++; else withheldBySource++; }
    const years: YearInfo[] = [...yearSet]
      .map((k) => ({ key: k, sort: yearSortKey(k), label: k === 'undated' ? 'year not stated' : k }))
      .sort((a, b) => a.sort - b.sort || a.key.localeCompare(b.key));
    const raceBasis = (registry && meta ? registry.raceBasis(g.id).code : 'unverified') as RaceBasis;
    const kind = registry ? comparisonKind(meta) : 'none';
    const baseLabel = registry?.get(g.id)?.label;
    // a registry measure label that is only a placeholder ("Undefined: December") names nothing: fall back to the indicator's own label, which the
    // title then qualifies with the measure code, so 21 FCC measures do not all read "Undefined: December"
    const placeholderMeasureLabel = !!meta && !!baseLabel && meta.label !== baseLabel && /^undefined\b/i.test(meta.label ?? '');
    const label = (placeholderMeasureLabel ? baseLabel : meta?.label) ?? g.rows.find((r) => r.indicator)?.indicator ?? humanizeIndicatorId(g.id);
    const title = g.measure && (!meta || baseLabel === label)
      ? qualifyWithMeasure(label, g.measure)
      : label;
    entries[key] = {
      key,
      id: g.id,
      measure: g.measure,
      label,
      title,
      domain: meta?.domain ?? g.rows.find((r) => r.domain)?.domain ?? 'other',
      unit,
      level,
      family: inferSourceFamily(meta?.source ?? null),
      registered: !!meta,
      direction: (meta?.direction ?? 'neutral') as Direction,
      comparable: kind !== 'none',
      comparison: kind,
      raceBasis,
      raceBasisCaption: RACE_BASIS_CAPTION[raceBasis],
      source: meta?.source,
      survey: surveyOf(meta),
      years,
      races: Object.keys(byRace).sort((a, b) => raceSortIndex(a) - raceSortIndex(b) || a.localeCompare(b)),
      byRace,
      counts,
      populationOf: populations,
      sourceCounts: { withValue, withheldBySource },
    };
    // the full classification counts are computed on first read
    Object.defineProperty(entries[key], 'counts', {
      enumerable: true,
      configurable: true,
      get() {
        const c = { published: 0, suppressed: 0, unreliable: 0, notPublished: 0, notApplicable: 0, caution: 0 };
        for (const slot of Object.values(byRace)) {
          for (const cell of Object.values(slot)) {
            if (cell.status === 'published') { c.published++; if (cell.reliability === 'use_with_caution') c.caution++; }
            else if (cell.status === 'suppressed') c.suppressed++;
            else if (cell.status === 'unreliable') c.unreliable++;
            else if (cell.status === 'not_applicable') c.notApplicable++;
            else c.notPublished++;
          }
        }
        Object.defineProperty(entries[key], 'counts', { value: c, enumerable: true, configurable: true, writable: true });
        return c;
      },
    });
  }
  const order = Object.keys(entries).sort((a, b) => {
    const x = entries[a], y = entries[b];
    return x.domain.localeCompare(y.domain) || x.label.localeCompare(y.label) || x.key.localeCompare(y.key);
  });
  // measures whose reader titles read alike once their source codes are left out (the IPUMS attainment categories, age brackets) are numbered, so
  // no two blocks of a geography share a title and no code is printed to tell them apart
  const byTitle = new Map<string, string[]>();
  for (const e of Object.values(entries)) { const t = `${e.domain}|${e.title}`; (byTitle.get(t) ?? byTitle.set(t, []).get(t)!).push(e.key); }
  for (const keys of byTitle.values()) {
    if (keys.length < 2) continue;
    for (const [k, v] of disambiguateMeasureLabels(keys.map((k) => ({ key: k, label: entries[k].title, measure: entries[k].measure })))) entries[k].title = v;
  }
  return { entries, order, excluded, rowCount: rows.length };
}

// ─── vintage and display text ───────────────────────────────────────────────────

/** "ACS 2020\u20132024" for an ACS 5-year year, "ACS 2024" for a 1-year, "CDC 2022" / "Data year 2022" otherwise; a pooled range keeps its own label */
export function vintageLabel(cov: Pick<IndicatorCoverage, 'survey' | 'source'>, yearKey: string): string {
  if (yearKey === 'undated') return 'year not stated by the source';
  const year = yearSortKey(yearKey);
  if (isRangeYear(yearKey)) return `${cov.survey === 'other' ? 'Data years' : 'ACS'} ${yearKey}`;
  if (cov.survey === 'acs5') return `ACS ${year - 4}\u2013${year}`;
  if (cov.survey === 'acs1') return `ACS ${year} (1-year)`;
  const src = cov.source ?? '';
  const abbr = /SAHIE|Small Area Health Insurance/i.test(src) ? 'SAHIE'
    : /Bureau of Labor Statistics/i.test(src) ? 'BLS'
    : /Behavioral Risk/i.test(src) ? 'BRFSS'
    : /Nebraska Department of Education|\bNDE\b/i.test(src) ? 'NDE'
    : /HMDA|Home Mortgage/i.test(src) ? 'HMDA'
    : /CDC|Centers for Disease/i.test(src) ? 'CDC'
    : null;
  return abbr ? `${abbr} ${yearKey}` : `Data year ${yearKey}`;
}

/** statistical reading note: consecutive ACS 5-year periods share four of five years, so a change between them is not two independent measurements */
export function overlapNote(cov: Pick<IndicatorCoverage, 'survey'>): string | null {
  return cov.survey === 'acs5'
    ? 'ACS 5-year periods overlap (consecutive periods share four of five years of survey data), so year-to-year changes are not independent measurements and should not be read as a trend test.'
    : null;
}

type Formatter = Pick<Registry, 'format'> | null;

const CI_CACHE = new WeakMap<CoverageCell, [number, number] | null>();

/** the 95% interval of a published cell (lib/reliability.ts: Wilson / Clopper-Pearson / Poisson / normal on the published margin of error), computed once on demand */
export function ciOf(cov: Pick<IndicatorCoverage, 'unit' | 'family' | 'level'>, cell: CoverageCell | undefined): [number, number] | null {
  if (!cell || cell.status !== 'published' || cell.value == null) return null;
  if (CI_CACHE.has(cell)) return CI_CACHE.get(cell) ?? null;
  const r = classifyReliability({
    value: cell.value,
    moe: cell.moe,
    unit: cov.unit,
    source_family: cov.family,
    geography_level: cov.level,
    race: cell.race,
    year: cell.yearKey,
    group_population: cell.groupPopulation,
  });
  CI_CACHE.set(cell, r.ci95);
  return r.ci95;
}

/**
 * How a published cell is written in generated text (standard R3, R10): a reliable value plain, a use-with-caution value as "about X (95% interval a to b)",
 * a modeled one as "a modeled estimate of X", a value of unknown reliability with that note. null for a cell that must not be quoted (withheld,
 * unreliable, no residents, thin group). Interval bounds go through the same registry formatting as the value.
 */
export function cellText(cov: IndicatorCoverage, cell: CoverageCell | undefined, registry: Formatter): string | null {
  if (!cell || cell.status !== 'published' || cell.value == null) return null;
  const f = formatCellValue(cov, cell.value, registry);
  const interval = (): string => {
    const ci = ciOf(cov, cell);
    if (!ci) return '';
    return ` (95% interval ${formatCellValue(cov, Math.max(0, ci[0]), registry)} to ${formatCellValue(cov, ci[1], registry)})`;
  };
  switch (cell.reliability) {
    case 'reliable': return f;
    case 'use_with_caution': return `about ${f}${interval()}`;
    case 'modeled': return `a modeled estimate of ${f}${interval()}`;
    case 'unknown': return `${f} (reliability not reported)`;
    default: return null;
  }
}

/** the value as text in the indicator's own unit: registry rounding applied here, once */
export function formatCellValue(cov: IndicatorCoverage, value: number | null, registry: Formatter): string {
  if (value == null || !Number.isFinite(value)) return 'n/a';
  if (registry && cov.registered) return registry.format(cov.id, cov.measure || undefined, value);
  // no registry (it could not be loaded): keep the unit visible instead of printing a bare number
  const plain = Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(6)));
  const u = canonicalUnit(cov.unit);
  if (u === 'percent_0_100') return `${plain}%`;
  if (u === 'proportion') return `${Number((value * 100).toPrecision(6))}%`;
  if (u === 'usd') return `$${plain}`;
  return plain;
}

function decimalsOf(cov: IndicatorCoverage, registry: (Pick<Registry, 'get'> & Partial<Registry>) | null): number {
  return registry?.get(cov.id, cov.measure || undefined)?.decimals ?? 1;
}

// ─── the per-group table of one year ────────────────────────────────────────────

export type Verdict = 'worse' | 'better' | 'about_equal' | 'not_different' | 'unclassified';
/** a ratio within 5% of parity is reported as "about the same" (same band as lib/grant-builder-gaps.ts and components/cna-guards.ts) */
export const PARITY_BAND = 0.05;

export interface RaceRow {
  race: string;
  label: string;
  kind: RaceKind;
  /** the group appears in the source for this indicator (any year) */
  inSource: boolean;
  status: CellStatus | 'absent';
  value: number | null;
  display: string;
  moe: number | null;
  /** why there is no number (suppressed, unreliable, not published, or the source does not carry this group for this indicator here) */
  reason?: string;
  /** the group's latest PUBLISHED value in an earlier year, shown as context only (never as a value of the table year) */
  earlier?: { yearKey: string; value: number; display: string; vintage: string };
  /** focal-over-reference rate ratio (only for a race group against the reference, same year) */
  ratioToReference: number | null;
  /** group minus reference, for indicators compared by difference */
  differenceToReference: number | null;
  verdict: Verdict | null;
  /** the difference from the reference exceeds the published margins of error at the 90% level; null when a margin is not published */
  significant: boolean | null;
  /** 1 = best on the indicator's direction among published race groups; equal values share a rank; null = not ranked */
  rank: number | null;
  /** how many other ranked groups this group is NOT statistically different from at the 90% level (margins of error overlap enough); null = not ranked or a margin is missing */
  rankTies: number | null;
  /** lib/reliability.ts status of the estimate (null when the row has no estimate) */
  reliability: ReliabilityStatus | null;
  /** 95% interval of the estimate, in the value's unit */
  ci95: [number, number] | null;
  /** the value may feed a ratio, a rank or generated text */
  derivable: boolean;
  /** fewer than 100 residents of the group in the area (standard R5) */
  thin: boolean;
  /** how the value is written in generated text (null = must not be quoted): "about X (95% interval a to b)", "a modeled estimate of X", ... */
  text: string | null;
  /** reliability of the ratio against the reference (lib/reliability.ts classifyRatio), and its 95% interval */
  ratioStatus: ReliabilityStatus | null;
  ratioCi95: [number, number] | null;
  /** why no ratio is shown although both groups have a value */
  ratioNote?: string;
  /** a Nebraska estimate offered when this group's local value cannot be used (standard section 6); never presented as the local value */
  fallback?: { label: string; display: string; text: string; vintage: string; sentence: string };
}

export interface RaceTable {
  indicatorKey: string;
  yearKey: string;
  vintage: string;
  reference: string;
  rows: RaceRow[];
  /** number of race groups that carry a published value this year (ranked set size) */
  rankedCount: number;
  /** race groups the source carries for this indicator that have no published value in this year */
  withoutValue: string[];
}

/** the latest year in which at least two comparable groups (race groups or all residents) have a published value, else the latest with any */
export function defaultYear(cov: IndicatorCoverage): string | null {
  // hasValue (the source published a number) needs no reliability classification, so choosing the year never classifies the whole series
  const published = (yk: string) => cov.races.filter((r) => cov.byRace[r]?.[yk]?.hasValue && raceKind(r) !== 'not_a_race' && raceKind(r) !== 'combined').length;
  const desc = [...cov.years].sort((a, b) => b.sort - a.sort);
  const two = desc.find((y) => published(y.key) >= 2);
  if (two) return two.key;
  const any = desc.find((y) => cov.races.some((r) => cov.byRace[r]?.[y.key]?.hasValue));
  return any?.key ?? desc[0]?.key ?? null;
}

/**
 * Is the difference between two published estimates larger than their margins of error allow at the 90% level (the level the 90% MOEs are
 * published at)? z = |a - b| / sqrt(SEa^2 + SEb^2) with SE = MOE / 1.645; significant when z >= 1.645. null when either margin is not published
 * (a non-survey source): no claim is made either way.
 */
export function differenceIsSignificant(a: { value: number; moe: number | null }, b: { value: number; moe: number | null }): boolean | null {
  if (a.moe == null || b.moe == null) return null;
  const se = Math.hypot(a.moe / 1.645, b.moe / 1.645);
  if (se === 0) return a.value !== b.value;
  return Math.abs(a.value - b.value) / se >= 1.645;
}

export function verdictFor(ratio: number | null, diff: number | null, comparison: IndicatorCoverage['comparison'], direction: Direction, significant: boolean | null = null): Verdict | null {
  if (comparison === 'none') return null;
  if (direction === 'neutral') return 'unclassified';
  if (comparison === 'ratio') {
    if (ratio == null) return null;
    if (Math.abs(ratio - 1) < PARITY_BAND) return 'about_equal';
    if (significant === false) return 'not_different';
    const higher = ratio > 1;
    return (direction === 'lower_better' ? higher : !higher) ? 'worse' : 'better';
  }
  if (diff == null) return null;
  if (diff === 0) return 'about_equal';
  if (significant === false) return 'not_different';
  const higher = diff > 0;
  return (direction === 'lower_better' ? higher : !higher) ? 'worse' : 'better';
}

/**
 * Per-group table for one year. Every group the source carries for the indicator AND each of the eight Atlas race groups gets a row: a group
 * with no number says why (suppressed / not reliable / not published / not carried by the source for this geography).
 */
export function raceTable(
  cov: IndicatorCoverage,
  yearKey: string,
  registry: (Pick<Registry, 'get' | 'format'> & Partial<Registry>) | null,
  reference: string = 'white',
  opts: { fallback?: IndicatorCoverage | null; areaName?: string } = {},
): RaceTable {
  const meta = registry?.get(cov.id, cov.measure || undefined);
  const dec = decimalsOf(cov, registry);
  const roundTo = (v: number) => Number(v.toFixed(Math.max(0, dec + (cov.unit === 'proportion' ? 2 : 0))));
  const keys = [...new Set<string>([...CNA_RACE_GROUPS, ...cov.races])].sort((a, b) => raceSortIndex(a) - raceSortIndex(b) || a.localeCompare(b));
  const refCell = cov.byRace[reference]?.[yearKey];
  const rows: RaceRow[] = [];
  for (const race of keys) {
    const kind = raceKind(race);
    const inSource = cov.races.includes(race);
    const cell = cov.byRace[race]?.[yearKey];
    const slot = cov.byRace[race] ?? {};
    let earlier: RaceRow['earlier'];
    if (!cell || cell.status !== 'published') {
      const prior = Object.values(slot)
        .filter((c) => c.status === 'published' && yearSortKey(c.yearKey) < yearSortKey(yearKey))
        .sort((a, b) => yearSortKey(b.yearKey) - yearSortKey(a.yearKey))[0];
      if (prior && prior.value != null) earlier = { yearKey: prior.yearKey, value: prior.value, display: formatCellValue(cov, prior.value, registry), vintage: vintageLabel(cov, prior.yearKey) };
    }
    let status: RaceRow['status'];
    let reason: string | undefined;
    // a group the source has no row for, in an area where the ACS puts its residents under 100, is a thin-data group (standard R5), not a gap in the source
    const pop = !cell && kind === 'race' && cov.unit !== 'count' ? (cov.populationOf?.(race, yearKey) ?? null) : null;
    const noRowThin = pop != null && pop < MIN_DENOMINATOR;
    if (cell) { status = cell.status; reason = cell.reason; }
    else {
      status = 'absent';
      reason = noRowThin
        ? pop === 0
          ? 'no residents of this group in this area (ACS estimate 0), so no rate exists'
          : `fewer than ${MIN_DENOMINATOR} residents of this group in this area (ACS estimate ${pop}), too few for a reliable rate`
        : inSource
          ? `no value for this group in ${vintageLabel(cov, yearKey)}`
          : 'this source does not carry this group for this geography';
    }
    let ratio: number | null = null;
    let diff: number | null = null;
    let significant: boolean | null = null;
    let ratioStatus: ReliabilityStatus | null = null;
    let ratioCi95: [number, number] | null = null;
    let ratioNote: string | undefined;
    if (kind === 'race' && race !== reference && cell?.status === 'published' && refCell?.status === 'published' && cov.comparison !== 'none') {
      if (!cell.derivable || !refCell.derivable) {
        // both cells must be derivable (standard R2/R7): a value of unknown reliability, or a thin group, never enters a comparison
        ratioNote = 'Not enough reliable data to compare';
      } else if (cov.comparison === 'ratio') {
        ratio = safeRateRatio(
          { value: cell.value, moe: cell.moe, unit: canonicalUnit(cov.unit) },
          { value: refCell.value, moe: refCell.moe, unit: canonicalUnit(cov.unit) },
          { meta: meta ?? undefined, unit: canonicalUnit(cov.unit) },
        );
        if (ratio != null && cell.value != null && refCell.value != null) {
          const input = (c: CoverageCell, r: string) => ({ value: c.value, moe: c.moe, unit: cov.unit, source_family: cov.family, geography_level: cov.level, race: r, year: yearKey });
          const rr = classifyRatio(input(cell, race), input(refCell, reference));
          ratioStatus = rr.status;
          ratioCi95 = rr.ci95;
          if (rr.status === 'unreliable' || rr.status === 'suppressed' || rr.status === 'not_applicable') {
            ratio = null;
            ratioNote = 'Not enough reliable data to compare';
          }
        }
      } else if (cell.value != null && refCell.value != null) {
        diff = cell.value - refCell.value;
      }
      if (cell.value != null && refCell.value != null && ratioNote === undefined) significant = differenceIsSignificant({ value: cell.value, moe: cell.moe }, { value: refCell.value, moe: refCell.moe });
    }
    const text = cell?.status === 'published' && cell.derivable ? cellText(cov, cell, registry) : null;
    // a Nebraska estimate stands in only for a local value that cannot be used, and says so in the standard's own sentence
    let fallback: RaceRow['fallback'];
    const usable = cell?.status === 'published' && cell.derivable;
    if (!usable && kind === 'race' && opts.fallback && ((cell && cell.status !== 'not_published') || noRowThin)) {
      const sc = opts.fallback.byRace[race]?.[yearKey];
      if (sc && sc.status === 'published' && sc.derivable && (sc.reliability === 'reliable' || sc.reliability === 'use_with_caution')) {
        fallback = {
          label: 'Nebraska',
          display: formatCellValue(opts.fallback, sc.value, registry),
          text: cellText(opts.fallback, sc, registry) ?? formatCellValue(opts.fallback, sc.value, registry),
          vintage: vintageLabel(opts.fallback, yearKey),
          sentence: thinDataSentence(raceLabel(race), opts.areaName ?? 'this area', 'Nebraska'),
        };
      }
    }
    rows.push({
      race,
      label: raceLabel(race),
      kind,
      inSource,
      status,
      value: cell?.status === 'published' ? cell.value : null,
      display: cell?.status === 'published' ? formatCellValue(cov, cell.value, registry) : 'n/a',
      moe: cell?.moe ?? null,
      reason: cell?.status === 'published' && !cell.derivable
        ? 'the source does not report a margin of error or counts for this value, so its precision cannot be assessed; it is not ranked, compared or quoted in generated text'
        : reason,
      earlier,
      ratioToReference: ratio,
      differenceToReference: diff,
      verdict: kind === 'race' && race !== reference ? verdictFor(ratio, diff, cov.comparison, cov.direction, significant) : null,
      significant,
      rank: null,
      rankTies: null,
      reliability: cell ? cell.reliability : null,
      ci95: cell?.status === 'published' && (cell.reliability === 'use_with_caution' || cell.reliability === 'modeled') ? ciOf(cov, cell) : null,
      derivable: !!cell && cell.status === 'published' && cell.derivable,
      thin: !!cell?.thin || noRowThin,
      text,
      ratioStatus,
      ratioCi95,
      ratioNote,
      fallback,
    });
  }
  // ranking: published race groups only (not all residents, not a combined group, not "race not reported"), on the indicator's own direction
  const rankable = rows.filter((r) => r.kind === 'race' && r.value != null && !!cov.byRace[r.race]?.[yearKey]?.rankable);
  if (cov.comparable && cov.direction !== 'neutral' && cov.registered) {
    const sorted = [...rankable].sort((a, b) => (cov.direction === 'lower_better' ? a.value! - b.value! : b.value! - a.value!));
    let rank = 0;
    let prevKey: number | null = null;
    sorted.forEach((r, i) => {
      const k = roundTo(r.value!);
      if (prevKey === null || k !== prevKey) { rank = i + 1; prevKey = k; }
      r.rank = rank;
    });
    // a rank orders point estimates: say how many other ranked groups a group cannot be told apart from (difference within the margins of error)
    for (const r of sorted) {
      const a = cov.byRace[r.race]?.[yearKey];
      let ties = 0;
      let known = true;
      for (const o of sorted) {
        if (o === r) continue;
        const b = cov.byRace[o.race]?.[yearKey];
        if (!a || !b || a.value == null || b.value == null) { known = false; break; }
        const sig = differenceIsSignificant({ value: a.value, moe: a.moe }, { value: b.value, moe: b.moe });
        if (sig === null) { known = false; break; }
        if (sig === false) ties++;
      }
      r.rankTies = known ? ties : null;
    }
  }
  return {
    indicatorKey: cov.key,
    yearKey,
    vintage: vintageLabel(cov, yearKey),
    reference,
    rows,
    rankedCount: rankable.length,
    withoutValue: rows.filter((r) => r.inSource && !r.derivable).map((r) => r.race),
  };
}

// ─── the year trend ─────────────────────────────────────────────────────────────

export interface TrendRow {
  yearKey: string;
  vintage: string;
  sort: number;
  cells: Record<string, CoverageCell | undefined>;
  /** set for a year from 2010 to the latest that this series does not publish at all: the reason, in words */
  gap?: string;
}

/** the first year of the time series the directive asks for ("2010 to latest, wherever the source publishes it") */
export const TREND_FROM_YEAR = 2010;

export interface YearCoverage {
  first: number | null;
  last: number | null;
  /** every year key is a single calendar year (annual or ACS 5-year ends); pooled ranges and undated rows cannot be checked year by year */
  annual: boolean;
  present: number[];
  /** each year from `from` to `last` with no row at all in this series, with why */
  missing: { year: number; reason: string }[];
  /** one sentence for a reader: what range is published and which years are not */
  note: string;
}

function rangesText(years: number[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < years.length) {
    let j = i;
    while (j + 1 < years.length && years[j + 1] === years[j] + 1) j++;
    out.push(j > i ? `${years[i]}\u2013${years[j]}` : String(years[i]));
    i = j + 1;
  }
  return out.join(', ');
}

/** which years of 2010 to latest the series carries, and an honest reason for each year it does not */
export function yearCoverage(cov: Pick<IndicatorCoverage, 'years' | 'survey' | 'source'>, from: number = TREND_FROM_YEAR): YearCoverage {
  const keys = cov.years.map((y) => y.key);
  const annual = keys.length > 0 && keys.every((k) => /^(?:19|20)\d{2}$/.test(k));
  if (!annual) {
    return {
      first: null,
      last: null,
      annual: false,
      present: [],
      missing: [],
      note: keys.length === 0
        ? 'The Atlas holds no year for this series.'
        : `Published as ${keys.length === 1 ? 'one' : keys.length} pooled period${keys.length === 1 ? '' : 's'} or undated row${keys.length === 1 ? '' : 's'} (${keys.map((k) => (k === 'undated' ? 'year not stated' : k)).join(', ')}): there is no year-by-year series to check against ${from}.`,
    };
  }
  const present = keys.map(Number).sort((a, b) => a - b);
  const first = present[0];
  const last = present[present.length - 1];
  const have = new Set(present);
  const missing: YearCoverage['missing'] = [];
  for (let y = from; y <= last; y++) {
    if (have.has(y)) continue;
    const v = vintageLabel(cov as IndicatorCoverage, String(y));
    missing.push({
      year: y,
      reason: y < first
        ? `the Atlas series for this indicator starts in ${first}; no ${v} value is published here`
        : `no ${v} value is published for this series in the Atlas (the source release is missing or not staged)`,
    });
  }
  const gaps = rangesText(missing.map((m) => m.year));
  const note = `Published ${first === last ? String(first) : `${first}\u2013${last}`} (${present.length} year${present.length === 1 ? '' : 's'}).${gaps ? ` Not published here: ${gaps}${missing.some((m) => m.year < first) ? ` (the series starts in ${first})` : ''}.` : first <= from ? ` Every year from ${from} to ${last} is present.` : ''}`;
  return { first, last, annual: true, present, missing, note };
}

/** every year the source states, newest first, with the cell of each group (or undefined when the source has no row for that group and year); gap years (2010 to latest with no row at all) are added when asked */
export function trendRows(cov: IndicatorCoverage, opts: { includeGaps?: boolean } = {}): TrendRow[] {
  const rows: TrendRow[] = [...cov.years]
    .sort((a, b) => b.sort - a.sort || b.key.localeCompare(a.key))
    .map((y) => ({ yearKey: y.key, vintage: vintageLabel(cov, y.key), sort: y.sort, cells: Object.fromEntries(cov.races.map((r) => [r, cov.byRace[r]?.[y.key]])) }));
  if (opts.includeGaps) {
    for (const m of yearCoverage(cov).missing) rows.push({ yearKey: String(m.year), vintage: vintageLabel(cov, String(m.year)), sort: m.year, cells: {}, gap: m.reason });
    rows.sort((a, b) => b.sort - a.sort || b.yearKey.localeCompare(a.yearKey));
  }
  return rows;
}

export type CellExplanation = {
  kind: 'value' | 'withheld' | 'group_not_in_year' | 'group_not_carried' | 'year_not_published';
  note: string;
};

/**
 * One honest answer for any (race group, year) of a block: a value (the reliability classification runs when it is read), a withheld cell with the
 * reason the source or the standard gives, or a plain statement that this group, this year or this series is not published. Never silence.
 */
export function explainCell(cov: IndicatorCoverage, race: string, year: string | number): CellExplanation {
  const yk = String(year);
  const cell = cov.byRace[race]?.[yk];
  if (cell) {
    if (cell.hasValue) return { kind: 'value', note: 'a value the source published (shown, or withheld with its reason by the reliability standard)' };
    return { kind: 'withheld', note: cell.reason ?? 'withheld' };
  }
  if (cov.years.some((y) => y.key === yk)) {
    return cov.races.includes(race)
      ? { kind: 'group_not_in_year', note: `no value for ${raceLabel(race)} in ${vintageLabel(cov, yk)}` }
      : { kind: 'group_not_carried', note: `this source does not carry ${raceLabel(race)} for this geography` };
  }
  const gap = yearCoverage(cov).missing.find((m) => String(m.year) === yk);
  return { kind: 'year_not_published', note: gap?.reason ?? `no ${vintageLabel(cov, yk)} value is published for this series in the Atlas` };
}

/** a group's own series, oldest first, with each cell's display text (a withheld cell reads "not shown: reason") */
export function raceSeries(cov: IndicatorCoverage, race: string, registry: Formatter): { yearKey: string; vintage: string; text: string; status: CellStatus | 'absent' }[] {
  return [...cov.years].sort((a, b) => a.sort - b.sort).map((y) => {
    const c = cov.byRace[race]?.[y.key];
    return {
      yearKey: y.key,
      vintage: vintageLabel(cov, y.key),
      status: c?.status ?? 'absent',
      text: !c ? 'no row' : c.status === 'published' ? (cellText(cov, c, registry) ?? `not shown (${c.reason ?? c.status})`) : `not shown (${c.reason ?? c.status})`,
    };
  });
}

// ─── geography to shard ─────────────────────────────────────────────────────────

export interface GeoLike { geography_id: string; geography_type: string; name: string }
export type ShardLevel = 'state' | 'county' | 'place' | 'zcta' | 'tract';

/**
 * the (level, shard id) of a crosswalk entry; null for a geography the Atlas has no shard for.
 * `region` entries (pooled rural/urban AREAS, geography_id 'rural_pool:<key>', shard geo_shards/region/rural_pool_<key>.json) are deliberately null:
 * a pooled area is never ranked or scored and is offered on Results only, so it is not a community for a needs assessment or a grant statement
 * (the CNA geography list and the Grant Builder list are built from county / place / ZIP / tract entries only).
 */
export function shardRefFor(geo: GeoLike | null | undefined): { level: ShardLevel; id: string } | null {
  if (!geo) return null;
  const id = String(geo.geography_id ?? '');
  switch (geo.geography_type) {
    case 'state': return { level: 'state', id: '31' };
    case 'county': return id ? { level: 'county', id: id.slice(-5) } : null;
    case 'place': case 'city': return id ? { level: 'place', id } : null;
    case 'zcta': case 'zip': return id ? { level: 'zcta', id: id.slice(-5) } : null;
    case 'tract': return id ? { level: 'tract', id: id.length > 11 ? id.slice(-11) : id } : null;
    default: return null;
  }
}

/** reader wording of the level of the assessed geography */
export const SHARD_LEVEL_LABEL: Record<ShardLevel, string> = {
  state: 'Nebraska (statewide)',
  county: 'County',
  place: 'City / place',
  zcta: 'ZIP code area',
  tract: 'Census tract',
};

// ─── the curated CNA indicators: which shard series carry them ──────────────────

/**
 * Every shard / registry id that carries a curated CNA indicator, primary series first. Each id is its own block (a 5-year and a 1-year
 * ACS product, or two sources, are never merged into one series). A test fails when an id here is not in the registry or not in the state shard.
 */
export const CNA_BINDINGS: Record<string, string[]> = {
  'economics.acs_ne_poverty_rate_black_vs_white_2023': ['acs_poverty_rate_v2', 'acs_poverty_rate_v2_1yr'],
  'health.acs_ne_uninsured_black_vs_white_nh_2023': ['acs5_c27001_uninsured_pct', 'demographics.sahie_uninsured_by_race', 'health.sahie_uninsured_allrace_r7'],
  'education.nde_ne_graduation_rate_state_2024_2025': ['education.graduation_4yr_cohort_race'],
  'economics.homeownership_2023': ['acs5_b25003_homeownership_rate', 'acs1_b25003_homeownership_rate'],
  'economics.median_household_income_2023': ['acs_median_household_income_v2', 'acs_median_household_income_v2_1yr'],
  'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023': ['acs5_c15002_bachelors_or_higher_rate', 'acs1_c15002_bachelors_or_higher_rate'],
  'education.acs_ne_less_than_hs_black_vs_white_nh_2023': ['acs5_c15002_less_than_hs_rate', 'acs1_c15002_less_than_hs_rate'],
  'economics.acs_ne_rent_cost_burden_30plus_2023': ['acs5_b25140_renter_cost_burdened_rate', 'nea_housing_burden_renters_20230113'],
  'economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023': ['acs5_b25140_owner_cost_burdened_rate', 'economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023'],
  'economics.hmda_ne_2023_denial_rate_black_vs_white': ['hmda_denial_rate', 'economics.hmda_home_purchase_denial_race_2025', 'economics.hmda_home_purchase_denial_race_2024', 'cfpb_hmda_mortgage_denial_rate_ne_2024'],
  'economics.evictionlab_ne_filing_rate': ['nea_eviction_risk_high_20250606', 'nea_eviction_risk_elevated_20250606'],
  'social_justice.vera_ne_jail_population_black_vs_white': ['nea_cj_jail_rate_per100k', 'criminal_justice.jail_rate_per100k_race'],
  'civic.voter_registration': ['nea_civ_cps_voter_registered_pct', 'nea_civ_cps_voter_registered_pooled_presidential_pct', 'nea_civ_cps_voter_registered_pooled_midterm_pct'],
  'civic.voter_turnout': ['nea_civ_cps_voter_turnout_pct', 'nea_civ_cps_voter_turnout_pooled_presidential_pct', 'nea_civ_cps_voter_turnout_pooled_midterm_pct'],
  'economics.acs_ne_median_home_value_black_vs_white_2023': ['acs5_b25077_median_home_value', 'acs1_b25077_median_home_value'],
  'health.hud_pit_ne_black_homelessness_rate': ['nea_sj_pit_homelessness_rate_per10k', 'nea_housing_homeless_pit'],
  'health.usda_lila_black_share': ['health.usda_lila_black_share'],
  'infrastructure.acs_ne_broadband_subscription_2023': ['acs5_b28009_persons_computer_broadband_pct', 'acs5_2024.broadband_subscription', 'acs5_b28002_broadband_any_pct'],
  'workforce.acs_ne_unemp_by_education_2023': ['acs_unemployment_rate_v2', 'acs_unemployment_rate_v2_1yr'],
  'health.life_expectancy_tract_min': ['nea_life_expectancy_20221216'],
};

/** coverage blocks for a curated indicator, primary series first; ids the shard of this geography does not carry are listed in `missing` */
export function blocksForCurated(cna: CnaCoverage, curatedKey: string): { blocks: IndicatorCoverage[]; missing: string[] } {
  const ids = CNA_BINDINGS[curatedKey] ?? [];
  const blocks: IndicatorCoverage[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const found = Object.values(cna.entries).filter((e) => e.id === id);
    if (found.length === 0) missing.push(id);
    else blocks.push(...found.sort((a, b) => a.measure.localeCompare(b.measure)));
  }
  return { blocks, missing };
}

/** every offered indicator of the geography that is not already a block of a curated CNA indicator, domain then label */
export function catalogBlocks(cna: CnaCoverage): IndicatorCoverage[] {
  const bound = new Set(Object.values(CNA_BINDINGS).flat());
  return cna.order.map((k) => cna.entries[k]).filter((e) => !bound.has(e.id));
}

// ─── the focal / reference sentence and the export lines ────────────────────────

export interface FocalReading {
  yearKey: string;
  vintage: string;
  focal: RaceRow;
  reference: RaceRow;
  /** a derivable focal and reference value of the same year (a ratio / difference may still be null when the indicator is not comparable) */
  complete: boolean;
}

/** the focal group against the reference in one year (the latest year both are derivable when none is given), or null when either group has no row at all */
export function focalReading(
  cov: IndicatorCoverage,
  focal: string,
  reference: string,
  registry: (Pick<Registry, 'get' | 'format'> & Partial<Registry>) | null,
  yearKey?: string | null,
  opts: { fallback?: IndicatorCoverage | null; areaName?: string } = {},
): FocalReading | null {
  const ok = (race: string, yk: string) => { const c = cov.byRace[race]?.[yk]; return c?.status === 'published' && c.derivable; };
  // the latest year both groups are usable (never two different years)
  const both = [...cov.years].sort((a, b) => b.sort - a.sort).find((y) => ok(focal, y.key) && ok(reference, y.key));
  const yk = yearKey ?? both?.key ?? defaultYear(cov);
  if (!yk) return null;
  const t = raceTable(cov, yk, registry, reference, opts);
  const f = t.rows.find((r) => r.race === focal);
  const r = t.rows.find((x) => x.race === reference);
  if (!f || !r) return null;
  return { yearKey: yk, vintage: t.vintage, focal: f, reference: r, complete: f.derivable && r.derivable };
}

/** a row as words in a sentence: its text when it may be quoted, else why it is not shown (with the thin-group sentence and Nebraska estimate when there is one) */
function rowPhrase(row: RaceRow): string {
  if (row.derivable && row.text) return row.text;
  const why = row.reason ?? (row.reliability === 'not_applicable' ? 'no residents of this group' : 'no value');
  const fb = row.fallback ? ` ${row.fallback.sentence} Nebraska: ${row.fallback.text}.` : '';
  return `not shown (${why})${fb}`;
}

/** one plain sentence about a focal group against the reference: "Black: about 24.1% (95% interval ...); White: 8.3% (ratio 2.90x; lower is better, so Black fares worse), ACS 2020-2024." */
export function focalSentence(cov: IndicatorCoverage, reading: FocalReading, registry: Formatter): string {
  const { focal, reference } = reading;
  const head = `${focal.label} ${rowPhrase(focal)}; ${reference.label} ${rowPhrase(reference)}`;
  if (!reading.complete) {
    const none = !focal.derivable && !focal.fallback && !reference.derivable && !reference.fallback ? ` ${NO_RELIABLE_MESSAGE}` : '';
    return `${head} (${reading.vintage}).${none}`;
  }
  const dirText = cov.direction === 'lower_better' ? 'lower is better' : cov.direction === 'higher_better' ? 'higher is better' : 'direction not classified';
  if (focal.ratioToReference != null) {
    const verdict = focal.verdict === 'worse' ? `so ${focal.label} fares worse` : focal.verdict === 'better' ? `so ${focal.label} fares better` : focal.verdict === 'about_equal' ? 'about the same' : focal.verdict === 'not_different' ? 'but the difference is within the margins of error (not statistically significant at the 90% level), so no group is said to fare better' : 'no judgment is made about which group fares better';
    const ci = focal.ratioCi95 ? `; 95% interval ${focal.ratioCi95[0].toFixed(2)} to ${focal.ratioCi95[1].toFixed(2)}` : '';
    const caution = focal.ratioStatus === 'use_with_caution' ? 'about ' : '';
    return `${head} (ratio ${caution}${focal.ratioToReference.toFixed(2)}\u00d7${ci}; ${dirText}, ${verdict}), ${reading.vintage}.`;
  }
  if (focal.differenceToReference != null) {
    const d = focal.differenceToReference;
    const verdict = focal.verdict === 'worse' ? `so ${focal.label} fares worse` : focal.verdict === 'better' ? `so ${focal.label} fares better` : focal.verdict === 'not_different' ? 'but the difference is within the margins of error (not statistically significant at the 90% level)' : 'about the same';
    const num = formatCellValue(cov, Math.abs(d), registry);
    return `${head} (${d >= 0 ? '+' : '\u2212'}${num} difference; ${dirText}, ${verdict}), ${reading.vintage}.`;
  }
  const why = focal.ratioNote ? `${focal.ratioNote.toLowerCase()}` : 'this indicator cannot be compared across race groups';
  return `${head} (no ratio: ${why}), ${reading.vintage}.`;
}

/** plain-text lines (indented for the .txt / .docx export) with every group of the table year and the full year trend of each block */
export function coverageExportLines(
  blocks: readonly IndicatorCoverage[],
  geoName: string,
  reference: string,
  registry: (Pick<Registry, 'get' | 'format'> & Partial<Registry>) | null,
  indent = '   ',
  fallbackOf?: (cov: IndicatorCoverage) => IndicatorCoverage | null | undefined,
): string[] {
  const out: string[] = [];
  for (const cov of blocks) {
    const yk = defaultYear(cov);
    if (!yk) { out.push(`${indent}${geoName} \u2014 ${cov.title}: the Atlas holds no value for any group.`); continue; }
    const t = raceTable(cov, yk, registry, reference, { fallback: fallbackOf?.(cov) ?? null, areaName: geoName });
    out.push(`${indent}${geoName} \u2014 ${cov.title} (${t.vintage}), every group:`);
    for (const r of t.rows) {
      if (r.kind === 'not_a_race' && r.status === 'absent') continue;
      if (r.status === 'absent' && !r.inSource && !r.thin) { out.push(`${indent}  ${r.label}: not carried by this source for ${geoName}`); continue; }
      const bits: string[] = [];
      if (r.derivable && r.text) {
        bits.push(r.text);
        if (r.ratioToReference != null) bits.push(`${r.ratioToReference.toFixed(2)}\u00d7 ${raceLabel(reference)}${r.ratioCi95 ? ` (95% interval ${r.ratioCi95[0].toFixed(2)} to ${r.ratioCi95[1].toFixed(2)})` : ''}`);
        else if (r.ratioNote) bits.push(r.ratioNote);
        if (r.differenceToReference != null) bits.push(`${r.differenceToReference >= 0 ? '+' : '\u2212'}${formatCellValue(cov, Math.abs(r.differenceToReference), registry)} vs ${raceLabel(reference)}`);
        if (r.verdict === 'worse') bits.push('fares worse than the reference');
        if (r.verdict === 'not_different') bits.push('difference within the margins of error (not statistically significant at the 90% level)');
        if (r.rank != null) bits.push(`rank ${r.rank} of ${t.rankedCount} (1 = best${r.rankTies ? `; not statistically different from ${r.rankTies} other group${r.rankTies === 1 ? '' : 's'}` : ''})`);
      } else if (r.value != null) {
        // published but not usable (reliability not reported below state level): shown with that note, never compared or quoted
        bits.push(`${r.display} (reliability not reported; not ranked, compared or used in generated text)`);
      } else {
        bits.push(`not shown (${r.reason ?? 'no value'})`);
        if (r.fallback) bits.push(`${r.fallback.sentence} Nebraska: ${r.fallback.text} (${r.fallback.vintage})`);
        else if (r.thin || r.reliability === 'unreliable' || r.reliability === 'suppressed' || r.reliability === 'not_applicable') bits.push(NO_RELIABLE_MESSAGE);
        if (r.earlier) bits.push(`latest earlier value ${r.earlier.display} (${r.earlier.vintage}; not comparable with ${t.vintage})`);
      }
      out.push(`${indent}  ${r.label}: ${bits.join('; ')}`);
    }
    for (const race of cov.races) {
      const k = raceKind(race);
      if (k === 'not_a_race') continue;
      const series = raceSeries(cov, race, registry);
      out.push(`${indent}  Trend, ${raceLabel(race)}: ${series.map((x) => `${x.yearKey} ${x.text}`).join('; ')}`);
    }
    out.push(`${indent}  Years: ${yearCoverage(cov).note}`);
    const note = overlapNote(cov);
    if (note) out.push(`${indent}  Note: ${note}`);
    out.push(`${indent}  Race basis: ${cov.raceBasisCaption}`);
  }
  return out;
}

/** every (race, year) cell of a block, for tests and audits: published, or withheld with its reason */
export function enumerateCells(cov: IndicatorCoverage): CoverageCell[] {
  return cov.races.flatMap((r) => cov.years.map((y) => cov.byRace[r]?.[y.key]).filter((c): c is CoverageCell => !!c));
}
