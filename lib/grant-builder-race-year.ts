/**
 * grant-builder-race-year.ts -- every race group and every year behind the Grant Builder needs statement (stat-gb-coverage).
 *
 * The Top Equity Gaps list (lib/grant-builder-gaps.ts buildShardGaps) is one ratio per indicator: ONE target group against ONE
 * reference group, in the latest year both are published. That is the right shape for ranking, but it dropped everything else the
 * geography shard holds: the other race groups, every earlier year, and the cells that carry no value (and the reason). This module
 * keeps all of it, as plain data plus the sentences built from that data:
 *
 *   buildRaceYearMatrix   shard rows -> per indicator, per race group, per period: a cell that is EITHER a published value OR an explicit
 *                         flagged status (suppressed / unreliable / not published) with the reason in reader words. Nothing is guessed,
 *                         interpolated or filled; a missing cell is a flagged cell.
 *   raceTable             one period, every race group: value or flag, ratio to the Nebraska State Average, who fares worse.
 *   trendOf / trend lines every period of one race group, vintage labelled, flagged cells named in place.
 *   coverageRecords       the flat long-form table (indicator x race x period) for the Excel export and the enumeration tests.
 *
 * Statistical rules kept here (docs/data-standard.md, the registry):
 *   - only indicators the registry marks comparable across races, not superseded/hidden/composition, rate-like and in a comparable unit
 *     (the same eligibility as buildShardGaps), so a count or an index is never ranked across groups;
 *   - a cell is published only through lib/data-guards publishedValue (suppression flag, 0 with a wide margin, CV > 0.40);
 *   - direction (higher or lower is better) comes from the registry, "neutral" makes no better/worse claim;
 *   - years are never mixed inside one comparison: a group's ratio uses the reference value of the SAME period (pairPeriods);
 *   - race groups are never summed or averaged; People of color is shown as its own overlapping composite, never added to the others;
 *   - rounding happens only when text is formatted, never on the stored numbers.
 */
import { canonicalUnit, isSuppressedRow, publishedValue, safeRateRatio } from './data-guards';
import type { IndicatorMeta, RaceBasis, Registry } from './indicator-registry';
import { humanizeIndicatorId, formatIndicatorValue, RACE_BASIS_CAPTION } from './indicator-registry';
import { disambiguateMeasureLabels } from './readable-label';
import {
  RACE_BASIS_SHORT,
  REFERENCE_RACE_LABEL,
  cleanSource,
  comparePeriodsNewestFirst,
  pairPeriods,
  periodEndYear,
  periodLabel,
  periodVintage,
  type GapScope,
  type ShardRowLike,
} from './grant-builder-gaps';
import type { IndicatorDirection } from './indicator-directions';
import { classifyGapCell, reliabilityClause } from './grant-builder-reliability';
import { PEOPLE_OF_COLOR_COMPOSITE_LABEL, TWO_OR_MORE_RACES_LABEL } from './race-label-constants';
import { raceLabelFor } from './race-labels';
import { dropCoveredSuperseded } from './superseded-cells';

// ─── race groups ────────────────────────────────────────────────────────────────

/** every race key the shards carry, in reading order ('all' first: it is the geography's own all-residents row) */
export const RACE_YEAR_RACES = ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'people_of_color'] as const;

export const RACE_YEAR_LABEL: Record<string, string> = {
  all: 'All residents (all races)',
  white: 'White',
  black: 'Black/African American',
  hispanic: 'Hispanic/Latino',
  asian: 'Asian',
  aian: 'American Indian/Alaska Native',
  nhpi: 'Native Hawaiian/Pacific Islander',
  multiracial: TWO_OR_MORE_RACES_LABEL,
  other: 'Other race',
  people_of_color: `${PEOPLE_OF_COLOR_COMPOSITE_LABEL} (overlaps the groups above)`,
  unknown: 'Race unknown',
  unreported: 'Race not reported',
};

/**
 * 'People of color' is an overlapping composite (Hispanic residents are inside it AND inside their race) whose definition is source-specific:
 * it is shown with its own value and its source-defined label, and NO ratio, gap or better/worse reading is ever computed for it, against the
 * Nebraska State Average or against another group (decision stat-ui-21).
 */
export const COMPOSITE_RACE_KEY = 'people_of_color';
export const COMPOSITE_NO_RATIO_NOTE = 'its own published value; no ratio is computed for it, because this composite overlaps the other groups and its definition is specific to the source';

export function raceYearLabel(key: string): string {
  return RACE_YEAR_LABEL[key] ?? key;
}

/** shard race keys in the order the tables print them: the ticked groups first, then the rest in reading order, unlisted keys last */
export function orderRaces(present: Iterable<string>, ticked: readonly string[] = []): string[] {
  const have = new Set(present);
  const base = [...RACE_YEAR_RACES, ...[...have].filter((k) => !(RACE_YEAR_RACES as readonly string[]).includes(k)).sort()];
  const first = ticked.filter((k) => k !== 'ne_state_avg' && have.has(k));
  return [...new Set([...first, ...base])].filter((k) => have.has(k));
}

// ─── data model ─────────────────────────────────────────────────────────────────

export type CellStatus = 'published' | 'suppressed' | 'unreliable' | 'not_published';

export interface RaceYearCell {
  /** the row's own period label ("2024", "2019-2023") */
  period: string;
  /** end year of the period */
  year: number;
  status: CellStatus;
  /** the published value in display scale (a registry 'proportion' is x100), null unless status is 'published' */
  value: number | null;
  /** the value as the source states it, kept for transparency even when the cell is flagged; null when the source gave none */
  sourceValue: number | null;
  moe: number | null;
  /** reader wording of why there is no value; null when published */
  reason: string | null;
  /**
   * true when the full reliability classifier (lib/reliability.ts, the one the ranked gaps use) rates the published value use_with_caution:
   * its margin of error is wide, so every text that prints it says so. Set on every published cell that carries a margin of error and is
   * rated that way; absent otherwise.
   */
  caution?: true;
  /** true when the shard holds a row for this group and period; false for a (group, period) the source has no row for at all */
  inSource: boolean;
}

export interface RaceSeries {
  race: string;
  label: string;
  /** one cell per period of the indicator, oldest first, so every group's series lines up with the indicator's periods */
  cells: RaceYearCell[];
}

export interface IndicatorRaceYear {
  indicator_id: string;
  measure: string;
  label: string;
  domain: string;
  /** display unit: a registry 'proportion' is shown as percent_0_100 */
  unit: string;
  direction: IndicatorDirection | undefined;
  source: string;
  scope: GapScope;
  raceBasisCode: RaceBasis;
  /** the periods any group published a row for at this geography, oldest first */
  periods: { period: string; year: number; vintage: string }[];
  /** every race group the geography has a row for, in reading order */
  races: RaceSeries[];
  /** the Nebraska State Average (state shard, all residents) on the same periods; for the statewide scope it is the state 'all' series */
  reference: RaceSeries | null;
  /** registry meta, for formatting */
  meta: IndicatorMeta;
  /** the shard's measure code (empty when the indicator has none) */
  measureCode: string;
  /** true when the registry says a ratio between groups is meaningful for this measure; false = values are shown, no ratio is ever computed */
  comparable: boolean;
  /** why no ratio is computed (null when comparable) */
  noRatioReason: string | null;
}

export interface BuildRaceYearArgs {
  /** decoded rows of the geography being built */
  rows: readonly ShardRowLike[];
  /** decoded rows of the Nebraska state shard (the Nebraska State Average); not needed for the statewide scope */
  referenceRows?: readonly ShardRowLike[];
  /** ALL_DOMAINS keys; omitted = every domain */
  domains?: readonly string[];
  domainOf: (raw: string) => string;
  registry: Pick<Registry, 'get'> & Partial<Pick<Registry, 'raceBasis'>>;
  scope: GapScope;
  /** keys ticked on the page, printed first */
  ticked?: readonly string[];
}

const COMPARABLE_UNITS = new Set(['percent_0_100', 'proportion', 'usd', 'rate_per_100k', 'rate']);
const RATE_MEASURE_TYPES = new Set(['rate', 'share', 'median', 'mean', 'per_capita']);

/** the same eligibility as buildShardGaps: comparable across races, not hidden/composition, rate-like, comparable unit (a superseded id whose series the replacement does not fully carry stays eligible) */
export function eligibleForRaceComparison(meta: IndicatorMeta | undefined): meta is IndicatorMeta {
  if (!meta) return false;
  if (meta.hidden || meta.composition || meta.comparableAcrossRaces !== true) return false;
  if (meta.measureType && !RATE_MEASURE_TYPES.has(meta.measureType)) return false;
  return COMPARABLE_UNITS.has(meta.unit);
}

/**
 * An indicator whose published values are carried (as values, with or without a ratio): everything the registry has not retired. A hidden
 * indicator is not shown anywhere on the site; a superseded one is carried under its replacement id (the registry's supersededBy) only where
 * the replacement carries every cell of it: indexAll drops those series first (lib/superseded-cells.ts), and a series the replacement does
 * not fully carry stays under its own id so its published values are not lost.
 */
export function carriedIndicator(meta: IndicatorMeta | undefined): meta is IndicatorMeta {
  return !!meta && !meta.hidden;
}

/** why a carried indicator gets values but no ratio (null when a ratio between groups is meaningful) */
export function noRatioReasonOf(meta: IndicatorMeta): string | null {
  const ok: boolean = eligibleForRaceComparison(meta);
  if (ok) return null;
  if (meta.composition) return 'a share of a whole (composition), so a ratio between groups is not meaningful';
  if (meta.comparableAcrossRaces !== true || (meta.measureType && !RATE_MEASURE_TYPES.has(meta.measureType))) {
    return 'a count, index or score that depends on group size or scale, so groups are not compared by ratio';
  }
  return 'a unit for which the Atlas does not compute ratios between groups';
}

// ─── reasons in reader words ────────────────────────────────────────────────────

const REASON_WORDS: Record<string, string> = {
  low_n: 'the sample is too small to publish',
  api_no_estimate: 'the source published no estimate',
  no_estimate: 'the source published no estimate',
  agency_not_reporting: 'the reporting agency did not report',
  not_published: 'the source did not publish it',
  high_moe: 'the margin of error is too large',
  data_quality_review: 'withheld pending a data-quality review',
  zero_population: 'no population in this group',
  bottom_coded: 'the value is bottom-coded (censored) in the source',
  top_coded: 'the value is top-coded (censored) in the source',
  api_bracket_floor: 'the source gives only a bracket floor',
  source_month_missing: 'the source month is missing',
  invalid_negative: 'the source value is invalid (negative)',
};

/** "denominator 71 < 100" -> a sentence; known codes -> words; anything else is kept verbatim (never dropped) */
export function suppressionWords(reason: string | null | undefined): string {
  const r = (reason ?? '').trim();
  if (!r) return 'the source flags it as suppressed';
  if (REASON_WORDS[r]) return REASON_WORDS[r];
  const den = r.match(/^denominator\s+(\d+)\s*<\s*(\d+)$/i);
  if (den) return `the denominator (${den[1]}) is below the minimum of ${den[2]}`;
  const smp = r.match(/^(.*sample)\s*n\s*<\s*(\d+)$/i);
  if (smp) return `the sample is below the minimum of ${smp[2]} respondents`;
  // a free-text reason from the source is kept in full, but never with a list separator or nested brackets inside it
  return `suppressed by the source: ${r.replace(/_/g, ' ').replace(/\s*;\s*/g, ', ').replace(/[()]/g, '')}`;
}

const UNRELIABLE_WORDS = 'the estimate is too imprecise to publish under the Atlas reliability standard';

/** the classifier's reason in reader words, without nested brackets or list separators (it is printed inside "(...)" and "; "-separated lines) */
function ruleWords(reason: string | undefined): string {
  const r = (reason ?? 'it fails the standard').trim().replace(/\s*\(([^)]*)\)/g, ', $1').replace(/\s*;\s*/g, ', ').replace(/[()]/g, '').replace(/\.$/, '');
  return r.charAt(0).toLowerCase() + r.slice(1);
}
const MISSING_WORDS = 'no value is published for this group in this period';

// ─── matrix ─────────────────────────────────────────────────────────────────────

interface RawCell { period: string; row: ShardRowLike; cell: RaceYearCell }

function toNum(v: unknown): number | null {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/** one shard row -> one cell: a published value, or a flagged status with the reason */
function cellOf(row: ShardRowLike, meta: IndicatorMeta, scope: GapScope): RaceYearCell {
  const period = periodLabel(row.year);
  const scale = meta.unit === 'proportion' ? 100 : 1;
  const raw = toNum(row.value);
  const moeRaw = toNum(row.moe);
  const base = { period, year: periodEndYear(period), sourceValue: raw == null ? null : raw * scale, moe: moeRaw == null ? null : moeRaw * scale, inSource: true };
  const guard = { value: row.value, suppressed: row.suppressed as never, suppression_reason: row.suppression_reason, moe: row.moe as never, unit: meta.unit };
  const pv = publishedValue(guard, meta.unit);
  if (pv != null) {
    // Every cell that carries a margin of error goes to the FULL reliability classifier (lib/reliability.ts), with the same inputs the ranked gaps
    // give it (lib/grant-builder-gaps.ts indexRows), so the table, the trend and the gaps never disagree: reliable is published, use_with_caution
    // is published with its flag, unreliable / suppressed / not applicable is withheld with the classifier's own reason. (The classifier judges a
    // percentage by its interval width, not by a coefficient of variation; it costs about 5 s per geography.) A cell with no margin of error is
    // published as the source gives it: there is nothing to classify it by.
    if (moeRaw != null && moeRaw > 0) {
      const verdict = classifyGapCell({ value: pv, moe: moeRaw, unit: meta.unit, source: meta.source, scope, race: row.race_group, year: period, suppressed: null, suppression_reason: null });
      if (verdict.status === 'use_with_caution') return { ...base, status: 'published', value: pv * scale, reason: null, caution: true };
      if (verdict.status === 'unreliable' || verdict.status === 'suppressed' || verdict.status === 'not_applicable') {
        return { ...base, status: 'unreliable', value: null, reason: `${UNRELIABLE_WORDS}: ${ruleWords(verdict.reason)}` };
      }
    }
    return { ...base, status: 'published', value: pv * scale, reason: null };
  }
  if (isSuppressedRow(guard) || row.suppression_reason) return { ...base, status: 'suppressed', value: null, reason: suppressionWords(row.suppression_reason) };
  if (raw == null) return { ...base, status: 'not_published', value: null, reason: MISSING_WORDS };
  return { ...base, status: 'unreliable', value: null, reason: UNRELIABLE_WORDS };
}

function missingCell(period: string): RaceYearCell {
  return { period, year: periodEndYear(period), status: 'not_published', value: null, sourceValue: null, moe: null, reason: MISSING_WORDS, inSource: false };
}

/** group a geography's rows by indicator+measure -> race -> period -> row (one row per period; the last row in file order wins only for an exact duplicate) */
function indexAll(rows: readonly ShardRowLike[], registry: Pick<Registry, 'get'>, scope: GapScope): Map<string, { id: string; measure: string; meta: IndicatorMeta; byRace: Map<string, Map<string, RawCell>> }> {
  const out = new Map<string, { id: string; measure: string; meta: IndicatorMeta; byRace: Map<string, Map<string, RawCell>> }>();
  for (const r of dropCoveredSuperseded(rows, registry)) {
    const measure = r.measure ?? '';
    const meta = registry.get(r.indicator_id, measure || undefined);
    if (!carriedIndicator(meta)) continue;
    const period = periodLabel(r.year);
    if (!periodEndYear(period)) continue;
    const key = `${r.indicator_id}\u0000${measure}`;
    let e = out.get(key);
    if (!e) { e = { id: r.indicator_id, measure, meta, byRace: new Map() }; out.set(key, e); }
    let byPeriod = e.byRace.get(r.race_group);
    if (!byPeriod) { byPeriod = new Map(); e.byRace.set(r.race_group, byPeriod); }
    const next = { period, row: r, cell: cellOf(r, meta, scope) };
    const prev = byPeriod.get(period);
    // an exact duplicate (same indicator, group and period twice): a published value is never replaced by a flagged one
    if (!prev || next.cell.status === 'published' || prev.cell.status !== 'published') byPeriod.set(period, next);
  }
  return out;
}

/**
 * The race x year matrix of one geography. Includes every indicator the registry has not retired (hidden / superseded ones are shown
 * under their replacement) in the selected domains, every race group the geography has a row for, and every period any group published
 * for that indicator. A group with no row in a period gets a 'not_published' cell, so nothing is absent without being said.
 *
 * Counts, indices and compositions are carried as values with `comparable: false` (a ratio between groups is never computed for them).
 * Indicators published under several measures that the registry labels alike (QWI earnings "by industry") are carried too, each named
 * "<label>: <measure code>" (buildShardGaps does not RANK them: a figure for an industry the reader cannot see must not be ranked unnamed).
 */
export function buildRaceYearMatrix(args: BuildRaceYearArgs): IndicatorRaceYear[] {
  const wanted = args.domains ? new Set(args.domains) : null;
  const local = indexAll(args.rows, args.registry, args.scope);
  const refIndex = args.scope === 'statewide' ? local : args.referenceRows ? indexAll(args.referenceRows, args.registry, 'statewide') : new Map();

  const measuresOf = new Map<string, string[]>();
  for (const [key, e] of local) measuresOf.set(e.id, [...(measuresOf.get(e.id) ?? []), key]);
  // one id under several measures that the registry labels alike (QWI earnings "by industry", air-pollution measures, the IPUMS attainment
  // categories): each is carried under "<label>: <measure>" when the measure has words, else "<label>, series n of N". None is dropped, none
  // is printed unnamed and no source code is ever printed (lib/readable-label.ts).
  const titled = new Map<string, string>();
  for (const keys of measuresOf.values()) {
    if (keys.length < 2) continue;
    const names = disambiguateMeasureLabels(keys.map((k) => { const e = local.get(k)!; return { key: k, label: e.meta.label ?? humanizeIndicatorId(e.id), measure: e.measure }; }));
    for (const [k, v] of names) titled.set(k, v);
  }

  const out: IndicatorRaceYear[] = [];
  for (const [key, e] of local) {
    const domain = args.domainOf(e.meta.domain);
    if (wanted && !wanted.has(domain)) continue;
    const periodSet = new Map<string, true>();
    for (const byPeriod of e.byRace.values()) for (const p of byPeriod.keys()) periodSet.set(p, true);
    const periods = [...periodSet.keys()].sort((a, b) => -comparePeriodsNewestFirst(a, b));
    const unit = e.meta.unit === 'proportion' ? 'percent_0_100' : (canonicalUnit(e.meta.unit) ?? e.meta.unit);

    const seriesOf = (race: string, byPeriod: Map<string, RawCell> | undefined): RaceSeries => ({
      race,
      // the composite is named by what THIS series' source says it is (lib/race-group-labels.json); every other group keeps its plain label
      label: race === COMPOSITE_RACE_KEY ? `${raceLabelFor(race, { indicatorId: e.id, registry: args.registry })} (overlaps the groups above)` : raceYearLabel(race),
      cells: periods.map((p) => byPeriod?.get(p)?.cell ?? missingCell(p)),
    });
    const races = orderRaces(e.byRace.keys(), args.ticked).map((race) => seriesOf(race, e.byRace.get(race)));

    // the Nebraska State Average on the same period labels (end-year pairing only where unambiguous, as in the ranked gaps)
    let reference: RaceSeries | null = null;
    const refAll = refIndex.get(key)?.byRace.get('all');
    if (refAll) {
      const toLocal = new Map<string, string>(pairPeriods(new Map(periods.map((p) => [p, 1])), refAll).map(([t, r]) => [t, r]));
      reference = {
        race: 'ne_state_avg',
        label: REFERENCE_RACE_LABEL,
        cells: periods.map((p) => {
          const rp = toLocal.get(p);
          const c = rp != null ? refAll.get(rp)?.cell : undefined;
          return c ? { ...c, period: p } : missingCell(p);
        }),
      };
    }
    out.push({
      indicator_id: e.id,
      measure: e.measure,
      label: titled.get(key) ?? e.meta.label ?? humanizeIndicatorId(e.id),
      domain,
      unit,
      direction: e.meta.direction as IndicatorDirection | undefined,
      source: e.meta.source ?? '',
      scope: args.scope,
      raceBasisCode: (args.registry.raceBasis ? (args.registry.raceBasis(e.id).code as RaceBasis) : 'unverified'),
      periods: periods.map((p) => ({ period: p, year: periodEndYear(p), vintage: periodVintage(e.meta, p) })),
      races,
      reference,
      meta: e.meta,
      measureCode: e.measure,
      comparable: eligibleForRaceComparison(e.meta),
      noRatioReason: noRatioReasonOf(e.meta),
    });
  }
  return out.sort((a, b) => a.domain.localeCompare(b.domain) || a.label.localeCompare(b.label) || a.measure.localeCompare(b.measure));
}

// ─── race table (one period, every group) ───────────────────────────────────────

export type RowVerdict = 'worse' | 'better' | 'about_equal' | 'unclassified' | 'not_compared';

export interface RaceTableRow {
  race: string;
  label: string;
  /** the overlapping composite ('People of color'): its value is shown, but it never carries a ratio or a verdict */
  composite: boolean;
  status: CellStatus;
  value: number | null;
  reason: string | null;
  /** the published value is use_with_caution (wide margin of error): printed with that note */
  caution: boolean;
  /** group value / Nebraska State Average value of the SAME period; null when either side has no published value or the ratio is outside the 1/maxRatio..maxRatio band */
  ratio: number | null;
  verdict: RowVerdict;
  /** when this group has no published value in the table period: the newest period in which it has one (never used for the ratio) */
  latest: { period: string; vintage: string; value: number } | null;
}

export interface RaceTable {
  indicator: IndicatorRaceYear;
  period: string;
  vintage: string;
  /** what the ratios are against: the Nebraska State Average, or (when the state shard has no series for this indicator) the geography's own all-residents value */
  referenceLabel: string;
  referenceValue: number | null;
  referenceReason: string | null;
  rows: RaceTableRow[];
}

const PARITY_BAND = 0.05;

const GEO_NOUN: Record<GapScope, string> = { tract: 'this Census tract', zip: 'this ZIP code', city: 'this city', county: 'this county', statewide: 'Nebraska' };

/** the newest period in which the reference and at least one race group are both published; else the newest in which any group is */
export function tablePeriod(ind: IndicatorRaceYear): string | null {
  const groups = ind.races.filter((r) => r.race !== 'all');
  const idxs = ind.periods.map((_, i) => i).sort((a, b) => comparePeriodsNewestFirst(ind.periods[a].period, ind.periods[b].period));
  const hasGroup = (i: number) => groups.some((g) => g.cells[i].status === 'published');
  const refOk = (i: number) => (ind.reference ?? ind.races.find((r) => r.race === 'all'))?.cells[i].status === 'published';
  const both = idxs.find((i) => hasGroup(i) && refOk(i));
  if (both != null) return ind.periods[both].period;
  const any = idxs.find((i) => hasGroup(i) || ind.races.some((r) => r.cells[i].status === 'published'));
  return any != null ? ind.periods[any].period : null;
}

export function raceTable(ind: IndicatorRaceYear, period: string | null = tablePeriod(ind), maxRatio = 20): RaceTable | null {
  if (period == null) return null;
  const i = ind.periods.findIndex((p) => p.period === period);
  if (i < 0) return null;
  const ref = ind.reference ?? ind.races.find((r) => r.race === 'all') ?? null;
  const refCell = ref?.cells[i] ?? null;
  const referenceLabel = ind.reference ? REFERENCE_RACE_LABEL : `all residents of ${GEO_NOUN[ind.scope]}`;
  const unit = ind.meta.unit;
  const rows: RaceTableRow[] = ind.races
    // the all-residents row is listed once: as the reference (statewide scope, or when the state shard has no series for this indicator)
    .filter((s) => !(s.race === 'all' && (ind.scope === 'statewide' || ind.reference == null)))
    .map((s) => {
      const c = s.cells[i];
      let ratio: number | null = null;
      let verdict: RowVerdict = 'not_compared';
      if (s.race !== COMPOSITE_RACE_KEY && ind.comparable && c.status === 'published' && refCell?.status === 'published') {
        const scale = unit === 'proportion' ? 100 : 1;
        const rr = safeRateRatio(
          { value: (c.value as number) / scale, unit, moe: c.moe == null ? null : c.moe / scale },
          { value: (refCell.value as number) / scale, unit, moe: refCell.moe == null ? null : refCell.moe / scale },
          { unit, meta: ind.meta },
        );
        if (rr != null && rr > 1 / maxRatio && rr < maxRatio) {
          ratio = rr;
          verdict = verdictOf(ind.direction, rr);
        }
      }
      const latestIdx = c.status === 'published' ? -1 : lastPublishedIndex(s, ind);
      const latest = latestIdx >= 0
        ? { period: ind.periods[latestIdx].period, vintage: ind.periods[latestIdx].vintage, value: s.cells[latestIdx].value as number }
        : null;
      return { race: s.race, label: s.label, composite: s.race === COMPOSITE_RACE_KEY, status: c.status, value: c.value, reason: c.reason, caution: c.caution === true, ratio, verdict, latest };
    });
  return {
    indicator: ind,
    period,
    vintage: ind.periods[i].vintage,
    referenceLabel,
    referenceValue: refCell?.status === 'published' ? refCell.value : null,
    referenceReason: refCell == null ? `the ${referenceLabel} value is not available for this indicator` : refCell.status === 'published' ? null : refCell.reason,
    rows,
  };
}

function lastPublishedIndex(s: RaceSeries, ind: IndicatorRaceYear): number {
  let best = -1;
  s.cells.forEach((c, i) => {
    if (c.status !== 'published') return;
    if (best < 0 || comparePeriodsNewestFirst(ind.periods[i].period, ind.periods[best].period) < 0) best = i;
  });
  return best;
}

function verdictOf(direction: IndicatorDirection | undefined, rr: number): RowVerdict {
  // direction first: a measure with no better/worse direction makes no claim at all, even at parity
  if (direction !== 'lower_better' && direction !== 'higher_better') return 'unclassified';
  if (Math.abs(rr - 1) < PARITY_BAND) return 'about_equal';
  const higher = rr > 1;
  const worse = direction === 'lower_better' ? higher : !higher;
  return worse ? 'worse' : 'better';
}

// ─── trend (every period of one group) ──────────────────────────────────────────

export interface TrendPoint { period: string; year: number; vintage: string; status: CellStatus; value: number | null; reason: string | null; /** use_with_caution: wide margin of error */ caution: boolean }

/** every period of one group, oldest first, flagged cells included */
export function trendOf(ind: IndicatorRaceYear, race: string): TrendPoint[] {
  const s = race === 'ne_state_avg' ? ind.reference : ind.races.find((r) => r.race === race);
  if (!s) return [];
  return s.cells.map((c, i) => ({ period: c.period, year: c.year, vintage: ind.periods[i].vintage, status: c.status, value: c.value, reason: c.reason, caution: c.caution === true }));
}

// ─── text ───────────────────────────────────────────────────────────────────────

/** one value as text; the only place numbers are rounded */
export function formatCellValue(meta: IndicatorMeta, unit: string, v: number): string {
  // cells are stored in display scale (a registry 'proportion' is x100); the registry formatter wants the stored unit
  return formatIndicatorValue(meta, meta.unit === 'proportion' && unit === 'percent_0_100' ? v / 100 : v);
}

const DIRECTION_WORDS: Record<string, string> = { lower_better: 'Lower is better.', higher_better: 'Higher is better.' };

function directionSentence(d: IndicatorDirection | undefined): string {
  return (d && DIRECTION_WORDS[d]) ?? 'Direction (better or worse) is not classified for this measure, so no group is judged to fare better or worse.';
}

function raceBasisSentence(ind: IndicatorRaceYear): string {
  return `Race basis: ${RACE_BASIS_SHORT[ind.raceBasisCode] ?? RACE_BASIS_CAPTION[ind.raceBasisCode]}.`;
}

const SCOPE_WORDS: Record<GapScope, string> = {
  tract: 'Census tract', zip: 'ZIP code', city: 'City', county: 'County', statewide: 'Nebraska (statewide)',
};

function verdictText(v: RowVerdict, label: string): string {
  switch (v) {
    case 'worse': return `${label} fares worse`;
    case 'better': return `${label} fares better`;
    case 'about_equal': return 'about the same';
    case 'unclassified': return 'no better/worse judgment (direction not classified)';
    default: return '';
  }
}

/** the note a use_with_caution value carries wherever it is printed (the same sentence the ranked gaps use) */
const CAUTION_NOTE = reliabilityClause('use_with_caution').replace(/\.$/, '').toLowerCase();
/** in a many-cell trend a flagged value carries this marker and the heading says once what it means (the full sentence per cell would bury the numbers) */
export const CAUTION_MARK = '*';
export const CAUTION_TREND_NOTE = `A value marked ${CAUTION_MARK} is an ${CAUTION_NOTE}.`;
/** the sentence that explains the marker (UI footnotes, export notes) */
export const CAUTION_SENTENCE = `${CAUTION_NOTE.charAt(0).toUpperCase()}${CAUTION_NOTE.slice(1)}.`;

/**
 * Word/plain-text lines of the race table of one indicator: a heading line, then one "- " bullet per race group (every group the
 * geography has a row for): the value and its ratio to the Nebraska State Average of the same period, or the flagged reason.
 */
export function raceTableLines(table: RaceTable, areaName?: string): string[] {
  const ind = table.indicator;
  const unit = ind.unit;
  const refLabel = table.referenceLabel;
  const refText = table.referenceValue != null
    ? `Ratios are against the ${refLabel} (${formatCellValue(ind.meta, unit, table.referenceValue)})`
    : `The ${refLabel} is not available (${table.referenceReason ?? 'no value'})`;
  const noRatio = ind.comparable ? '' : ` No ratio is computed: this measure is ${ind.noRatioReason}. The values are shown as published.`;
  const head =
    `${ind.label} — every race group with data, ${table.vintage}. ${ind.comparable ? directionSentence(ind.direction) : ''}${noRatio} ${refText}. ` +
    `Geography: ${SCOPE_WORDS[ind.scope]}${areaName ? ` (${areaName})` : ''}. Source: ${cleanSource(ind.source || 'Nebraska Equity Atlas')}. ${raceBasisSentence(ind)}`;
  const bullets = table.rows.map((r) => {
    if (r.status === 'published' && r.value != null) {
      const v = formatCellValue(ind.meta, unit, r.value);
      const c = r.caution ? `; ${CAUTION_NOTE}` : '';
      if (r.composite) return `- ${r.label}: ${v} (${COMPOSITE_NO_RATIO_NOTE}${c})`;
      if (r.ratio != null) return `- ${r.label}: ${v} (${r.ratio.toFixed(2)}× the ${refLabel}${r.verdict === 'not_compared' ? '' : `; ${verdictText(r.verdict, r.label)}`}${c})`;
      if (!ind.comparable) return `- ${r.label}: ${v}${r.caution ? ` (${CAUTION_NOTE})` : ''}`;
      return `- ${r.label}: ${v} (no ratio shown: ${table.referenceValue == null ? `the ${refLabel} is not published for this period` : 'the ratio is outside the reliable range or fails the margin-of-error check'}${c})`;
    }
    const latest = r.latest ? ` Latest published value: ${formatCellValue(ind.meta, unit, r.latest.value)} (${r.latest.vintage}); not comparable with the ${table.vintage} values above.` : '';
    return `- ${r.label}: not shown for ${table.vintage} (${r.reason ?? MISSING_WORDS}).${latest}`;
  });
  return [head, ...bullets];
}

/**
 * Every period of the chosen race groups of one indicator, vintage labelled, oldest first; a period with no value is named in place with
 * its reason rather than skipped. One bullet per group.
 */
export function trendLines(ind: IndicatorRaceYear, races: readonly string[] = ind.races.map((r) => r.race), areaName?: string): string[] {
  const unit = ind.unit;
  const head =
    `${ind.label} — trend over every published year, by race group. ${directionSentence(ind.direction)} ` +
    `Geography: ${SCOPE_WORDS[ind.scope]}${areaName ? ` (${areaName})` : ''}. Source: ${cleanSource(ind.source || 'Nebraska Equity Atlas')}. ${raceBasisSentence(ind)} ` +
    `Values from different vintages are listed, not combined.` +
    (races.some((r) => ind.races.some((s) => s.race === r && s.cells.some((c) => c.caution === true))) || (ind.reference?.cells.some((c) => c.caution === true) ?? false) ? ` ${CAUTION_TREND_NOTE}` : '');
  const keys = [...(ind.reference ? ['ne_state_avg'] : []), ...races.filter((r) => ind.races.some((s) => s.race === r))];
  const bullets = keys.map((race) => {
    const pts = trendOf(ind, race);
    const text = pts
      .map((p) => (p.status === 'published' && p.value != null ? `${p.vintage}: ${formatCellValue(ind.meta, unit, p.value)}${p.caution ? CAUTION_MARK : ''}` : `${p.vintage}: not shown (${p.reason ?? MISSING_WORDS})`))
      .join('; ');
    const label = race === 'ne_state_avg' ? REFERENCE_RACE_LABEL : (ind.races.find((x) => x.race === race)?.label ?? raceYearLabel(race));
    return `- ${label}: ${text}.`;
  });
  return [head, ...bullets];
}

/**
 * A one-paragraph, race-by-race reading of one indicator for the narrative: who fares worse, who fares better, who has no
 * published value (and that they are not zero). Every group of the table is named exactly once.
 */
export function raceSummarySentence(table: RaceTable): string {
  const ind = table.indicator;
  const refLabel = table.referenceLabel;
  const part = (r: RaceTableRow) => `${r.label} ${formatCellValue(ind.meta, ind.unit, r.value as number)} (${(r.ratio as number).toFixed(2)}×${r.caution ? `; ${CAUTION_NOTE}` : ''})`;
  const worse = table.rows.filter((r) => r.verdict === 'worse');
  const better = table.rows.filter((r) => r.verdict === 'better');
  const level = table.rows.filter((r) => r.verdict === 'about_equal');
  const unjudged = table.rows.filter((r) => r.verdict === 'unclassified');
  const shownOnly = table.rows.filter((r) => r.status === 'published' && r.ratio == null);
  const none = table.rows.filter((r) => r.status !== 'published');
  const bits: string[] = [];
  if (worse.length) bits.push(`fares worse than the ${refLabel}: ${worse.sort((a, b) => Math.abs(Math.log(b.ratio as number)) - Math.abs(Math.log(a.ratio as number))).map(part).join('; ')}`);
  if (better.length) bits.push(`fares better: ${better.map(part).join('; ')}`);
  if (level.length) bits.push(`about the same: ${level.map(part).join('; ')}`);
  if (unjudged.length) bits.push(`direction not classified (no judgment): ${unjudged.map(part).join('; ')}`);
  if (shownOnly.length) bits.push(`value shown without a ratio: ${shownOnly.map((r) => `${r.label} ${formatCellValue(ind.meta, ind.unit, r.value as number)}${r.caution ? ` (${CAUTION_NOTE})` : ''}`).join('; ')}`);
  if (none.length) bits.push(`no published value for ${table.vintage} (not zero): ${none.map((r) => r.label).join('; ')}`);
  return `${ind.label}, ${table.vintage}, by race group — ${bits.join('. ')}.${ind.comparable ? '' : ` No ratio is computed: this measure is ${ind.noRatioReason}.`}`;
}

// ─── flat records (Excel long form, enumeration tests) ──────────────────────────

export interface CoverageRecord {
  indicator_id: string;
  measure: string;
  indicator: string;
  domain: string;
  race_key: string;
  race: string;
  period: string;
  vintage: string;
  status: CellStatus;
  value: number | null;
  unit: string;
  reference_value: number | null;
  rate_ratio: number | null;
  reading: RowVerdict;
  reason: string | null;
  geography_scope: string;
  source: string;
  race_basis: string;
  /** false when the registry says no ratio between groups is meaningful for this measure */
  comparable: boolean;
  /** false for a (group, period) the source has no row for at all */
  in_source: boolean;
  /** true when the published value is use_with_caution (wide margin of error) */
  caution: boolean;
}

/**
 * One record per indicator x race group x period (plus the Nebraska State Average series): every cell of the matrix, none omitted.
 * includeAbsent false leaves out only the (group, period) pairs the source has no row for at all (the spreadsheet summarises those).
 */
export function coverageRecords(matrix: readonly IndicatorRaceYear[], maxRatio = 20, includeAbsent = true): CoverageRecord[] {
  const out: CoverageRecord[] = [];
  for (const ind of matrix) {
    const series = [...ind.races, ...(ind.reference ? [ind.reference] : [])];
    ind.periods.forEach((p, i) => {
      const table = raceTable(ind, p.period, maxRatio);
      for (const s of series) {
        const c = s.cells[i];
        if (!includeAbsent && !c.inSource) continue;
        const row = table?.rows.find((r) => r.race === s.race);
        out.push({
          indicator_id: ind.indicator_id,
          measure: ind.measure,
          indicator: ind.label,
          domain: ind.domain,
          race_key: s.race,
          race: s.label,
          period: p.period,
          vintage: p.vintage,
          status: c.status,
          value: c.value,
          unit: ind.unit,
          // the value the ratio is against: the Nebraska State Average, or the geography's own all-residents value when the state has no series
          reference_value: table?.referenceValue ?? null,
          rate_ratio: row?.ratio ?? null,
          reading: row?.verdict ?? 'not_compared',
          reason: c.reason,
          geography_scope: SCOPE_WORDS[ind.scope],
          source: cleanSource(ind.source || 'Nebraska Equity Atlas'),
          race_basis: RACE_BASIS_SHORT[ind.raceBasisCode] ?? '',
          comparable: ind.comparable,
          in_source: c.inSource,
          caution: c.caution === true,
        });
      }
    });
  }
  return out;
}

/** the (indicator, group) pairs for which the source has no row in some periods, with those periods: what coverageRecords(.., false) leaves out */
export function absentSummary(matrix: readonly IndicatorRaceYear[]): { indicator: string; domain: string; race: string; vintages: string[] }[] {
  const out: { indicator: string; domain: string; race: string; vintages: string[] }[] = [];
  for (const ind of matrix) {
    for (const s of [...ind.races, ...(ind.reference ? [ind.reference] : [])]) {
      const missing = s.cells.map((c, i) => (c.inSource ? null : ind.periods[i].vintage)).filter((v): v is string => v != null);
      if (missing.length > 0) out.push({ indicator: ind.label, domain: ind.domain, race: s.label, vintages: missing });
    }
  }
  return out;
}

export interface CoverageCounts { cells: number; published: number; suppressed: number; unreliable: number; not_published: number; indicators: number; races: number; periods: number }

export function coverageCounts(matrix: readonly IndicatorRaceYear[]): CoverageCounts {
  const counts: CoverageCounts = { cells: 0, published: 0, suppressed: 0, unreliable: 0, not_published: 0, indicators: matrix.length, races: 0, periods: 0 };
  const races = new Set<string>();
  const periods = new Set<string>();
  for (const ind of matrix) {
    for (const s of ind.races) {
      races.add(s.race);
      for (const c of s.cells) { counts.cells++; counts[c.status]++; periods.add(c.period); }
    }
  }
  counts.races = races.size;
  counts.periods = periods.size;
  return counts;
}
