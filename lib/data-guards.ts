/**
 * data-guards.ts -- the shared display guards every page that shows indicator values must use.
 * Pure functions, no I/O. Owner: results-ux-review. Rules: docs/data-standard.md sections 3, 5, 6.
 *
 * README (hand this to other owners):
 *
 *  1. publishedValue(row, unit?)  / isSuppressedRow(row)
 *       The ONLY number a page may show or chart for a row. A row flagged suppressed (any reason: high_moe,
 *       low_n, top_coded, bottom_coded, zero_population, invalid_negative, api_no_estimate, ...) keeps its raw
 *       value in the data but returns null here. So does a 0% share whose margin of error exceeds
 *       ZERO_PCT_MAX_MOE_PTS (lib/data-standard-constants.json) and an estimate whose coefficient of variation
 *       exceeds 0.40. Never test `value == null` alone: suppressed shard rows carry their raw value.
 *
 *  2. safeRateRatio(group, ref, opts)
 *       null when either side is suppressed/null, the reference is 0, the units differ, the registry says the
 *       indicator is not comparable across races (opts.meta) or the two race bases differ (opts.basesDiffer).
 *       Never Infinity/NaN unless opts.allowInfinity.
 *
 *  3. raceBasisCaption(ids, registry) / <RaceBasisNote ids={...} />   (components/race-basis-note.tsx)
 *       The distinct "race and ethnicity basis" captions for the indicators on a page.
 *
 *  Domains and counts: canonicalDomain(slug), registryDomain(registry, id), domainLabel(slug),
 *  CANONICAL_DOMAINS (the 14 slugs of public/data/domains_meta.json), indicatorCount(registry) and
 *  indicatorsWithData(rows, registry).
 */
import shared from './data-standard-constants.json';
import { isSourceUnreliableFlag } from './reliability';
import domainsMeta from '../public/data/domains_meta.json';
import { computeRateRatio, type IndicatorDirection } from './equity-gap';
import {
  RACE_BASIS_CAPTION,
  isDisparityComputable,
  type IndicatorMeta,
  type RaceBasis,
  type Registry,
} from './indicator-registry';

// ─── units ──────────────────────────────────────────────────────────────────────

/**
 * ONE place that turns the unit spellings in the data into the registry vocabulary (lib/indicator-registry.ts
 * RegistryUnit), so two values of the same quantity are never called "mixed units" because a producer wrote
 * 'percent' and the registry says 'percent_0_100'. Shard and source rows carry the producer's string; the registry
 * carries the canonical one. Genuinely different units (percent vs count, usd vs rate) stay different, and a unit
 * this table does not know is returned lower-cased and trimmed, so it still only equals itself.
 *
 *   percent, %, pct, per_100, percent_0_100                   -> percent_0_100  (0-100 scale)
 *   (percent_change stays its own unit: a ratio of two growth rates is never comparable)
 *   proportion, share_0_1                                     -> proportion     (0-1 scale; a margin of error in
 *                                                                the same unit is x100 when compared with points)
 *   per_100k, per100k, per 100,000, rate_per_100k, ...        -> rate_per_100k
 *   usd, dollars, $                                           -> usd
 *   count, persons, people, deaths, number                    -> count
 * 'rate' (per N people) is kept as 'rate': pass the registry unit via opts.unit when you know it.
 */
export function canonicalUnit(u: string | null | undefined): string | undefined {
  const v = (u ?? '').trim().toLowerCase();
  if (!v) return undefined;
  switch (v) {
    case 'percent': case '%': case 'pct': case 'per_100': case 'percent_0_100': case 'percentage':
      return 'percent_0_100';
    case 'proportion': case 'share_0_1': case 'share': case 'proportion_0_1':
      return 'proportion';
    case 'rate_per_100k': case 'per_100k': case 'per100k': case 'per_100000': case 'per 100,000': case 'per 100k': case 'rate_per_100000': case 'rate_per100k':
      return 'rate_per_100k';
    case 'usd': case 'dollars': case 'dollar': case '$':
      return 'usd';
    case 'count': case 'persons': case 'people': case 'deaths': case 'number':
      return 'count';
    default:
      return v;
  }
}

// ─── suppression ────────────────────────────────────────────────────────────────

export interface GuardRow {
  value?: number | string | null;
  /** true / 1 / 'true' = suppressed */
  suppressed?: boolean | number | string | null;
  suppression_reason?: string | null;
  /** the row's quality flag: 'chr_unreliable_flag' or the older 'unreliable' (the source, County Health Rankings, marks the value Unreliable) withholds it like a suppressed cell */
  quality_flag?: string | null;
  /** 90% margin of error as published, in the value's own unit */
  moe?: number | string | null;
  unit?: string | null;
}

const SUPPRESSION_MARKERS = new Set(['n/a', '*', 's', 'd', '-', '--', 'x', '(x)', 'na']);

/** True when the row is flagged suppressed for any reason, or its value is a suppression marker. */
export function isSuppressedRow(row: GuardRow | null | undefined): boolean {
  if (!row) return true;
  const s = row.suppressed;
  if (s === true || s === 1 || s === '1' || (typeof s === 'string' && s.toLowerCase() === 'true')) return true;
  if (typeof row.value === 'string' && SUPPRESSION_MARKERS.has(row.value.trim().toLowerCase())) return true;
  return false;
}

function toNumber(v: unknown): number | null {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/** A percent estimate of exactly 0 with a margin of error above ZERO_PCT_MAX_MOE_PTS points is not an estimate. */
function zeroWithWideMoe(value: number, moe: number | null, unit: string | null | undefined): boolean {
  if (moe == null || value !== 0) return false;
  const cu = canonicalUnit(unit);
  if (cu === 'percent_0_100') return moe > shared.ZERO_PCT_MAX_MOE_PTS;
  if (cu === 'proportion') return moe * 100 > shared.ZERO_PCT_MAX_MOE_PTS;
  return false;
}

/** Coefficient of variation above 0.40 (docs/data-standard.md section 6): SE = moe / 1.645. */
function unreliableByCv(value: number, moe: number | null): boolean {
  return moe != null && value > 0 && moe > 0 && moe / 1.645 / value > 0.4;
}

/**
 * The number a page may show for a row, or null. Null for a suppressed row (whatever its raw value), a missing
 * or non-numeric value, a 0 share with a wide margin, and an estimate with CV > 0.40.
 * `unit` overrides row.unit (registry unit vocabulary: percent_0_100, proportion, ...).
 */
export function publishedValue(row: GuardRow | null | undefined, unit?: string | null): number | null {
  if (!row || isSuppressedRow(row)) return null;
  if (isSourceUnreliableFlag(row.quality_flag)) return null;
  const v = toNumber(row.value);
  if (v == null) return null;
  const moe = toNumber(row.moe);
  if (zeroWithWideMoe(v, moe, unit ?? row.unit)) return null;
  if (unreliableByCv(v, moe)) return null;
  return v;
}

// ─── rate ratio ─────────────────────────────────────────────────────────────────

export interface SafeRatioOptions {
  direction?: IndicatorDirection;
  /** registry metadata of the indicator: not comparable across races (counts, indices, hidden) -> null */
  meta?: Pick<IndicatorMeta, 'hidden' | 'comparableAcrossRaces'>;
  /** true when the two groups' race/ethnicity bases differ (see raceBasisCaption), so they cannot be compared */
  basesDiffer?: boolean;
  unit?: string | null;
  /** a higher-is-better group value of exactly 0 yields Infinity in computeRateRatio; default: null instead */
  allowInfinity?: boolean;
}

/**
 * Black/White-style rate ratio that cannot be wrong in the ways that reached the site: null when either side
 * is suppressed or unpublishable, the reference is 0, units differ or are not comparable, or the registry says
 * the indicator cannot be compared across races. Reuses lib/equity-gap.ts computeRateRatio.
 */
export function safeRateRatio(
  group: GuardRow | null | undefined,
  ref: GuardRow | null | undefined,
  opts: SafeRatioOptions = {},
): number | null {
  if (opts.basesDiffer) return null;
  if (opts.meta && !isDisparityComputable(opts.meta as IndicatorMeta)) return null;
  const g = publishedValue(group, opts.unit ?? group?.unit);
  const r = publishedValue(ref, opts.unit ?? ref?.unit);
  if (g == null || r == null || r === 0) return null;
  // both sides in the registry vocabulary, so only genuinely different units count as mixed
  const asRow = (row: GuardRow, value: number) =>
    ({ ...row, value, unit: canonicalUnit(opts.unit ?? row.unit) }) as unknown as Parameters<typeof computeRateRatio>[0];
  const ratio = computeRateRatio(asRow(group as GuardRow, g), asRow(ref as GuardRow, r), opts.direction ?? 'neutral');
  if (ratio == null || Number.isNaN(ratio)) return null;
  if (!Number.isFinite(ratio) && !opts.allowInfinity) return null;
  return ratio;
}

// ─── race and ethnicity basis ───────────────────────────────────────────────────

export interface RaceBasisCaption {
  code: RaceBasis;
  caption: string;
  /** how many of the given ids carry this basis */
  count: number;
}

/**
 * Distinct captions (most frequent first) for the indicators shown. `not_applicable` ids add nothing to say.
 * Ids the registry does not know are 'unverified' and say so.
 */
export function raceBasisCaption(ids: string[], registry: Pick<Registry, 'raceBasis'>): RaceBasisCaption[] {
  const counts = new Map<RaceBasis, number>();
  for (const id of new Set(ids)) {
    const { code } = registry.raceBasis(id);
    if (code === 'not_applicable') continue;
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([code, count]) => ({ code, caption: RACE_BASIS_CAPTION[code], count }));
}

// ─── domains ────────────────────────────────────────────────────────────────────

/** The canonical domain slugs: public/data/domains_meta.json, in its order. */
export const CANONICAL_DOMAINS: string[] = (domainsMeta as { domain: string }[]).map(d => d.domain);

/**
 * Older or display spellings -> canonical slug. 'workforce' and 'workforce_development' are the same domain
 * (the registry switches to workforce_development; many data tags still say workforce). 'housing_infrastructure'
 * and 'civic_engagement' are display merges, not domains: they resolve to 'housing' and 'civic'.
 */
const DOMAIN_ALIASES: Record<string, string> = {
  workforce: 'workforce_development',
  justice: 'criminal_justice',
  demographic: 'demographics',
  population: 'demographics',
  civic_engagement: 'civic',
  housing_infrastructure: 'housing',
};

export function canonicalDomain(slug: string | null | undefined): string {
  const s = (slug ?? '').trim().toLowerCase();
  return DOMAIN_ALIASES[s] ?? s;
}

/** The canonical domain the registry gives an indicator, or null for an id it does not know. */
export function registryDomain(registry: Pick<Registry, 'get'>, indicatorId: string, measure?: string): string | null {
  const d = registry.get(indicatorId, measure)?.domain;
  return d ? canonicalDomain(d) : null;
}

const DOMAIN_LABEL_TABLE: Record<string, string> = {
  economics: 'Economics',
  education: 'Education',
  health: 'Health',
  health_insurance: 'Health Insurance',
  housing: 'Housing',
  infrastructure: 'Infrastructure',
  demographics: 'Demographics',
  civic: 'Civic Engagement',
  criminal_justice: 'Criminal Justice',
  social_justice: 'Social Justice',
  social_services: 'Social Services',
  child_family_welfare: 'Child & Family Welfare',
  environmental_health: 'Environmental Health',
  workforce_development: 'Workforce Development',
  // display merges
  housing_infrastructure: 'Housing & Infrastructure',
};

/** Reader label for a domain slug (aliases resolved; unknown slugs are title-cased, never shown raw). */
export function domainLabel(slug: string | null | undefined): string {
  const raw = (slug ?? '').trim().toLowerCase();
  if (DOMAIN_LABEL_TABLE[raw]) return DOMAIN_LABEL_TABLE[raw];
  const c = canonicalDomain(raw);
  if (DOMAIN_LABEL_TABLE[c]) return DOMAIN_LABEL_TABLE[c];
  return c ? c.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : 'Other';
}

// ─── counts ─────────────────────────────────────────────────────────────────────

/**
 * Site-wide indicator count for copy: distinct registry ids that are not superseded by another id and not
 * hidden (denominators, never shown). Build-time number for "N indicators" copy.
 */
export function indicatorCount(registry: Pick<Registry, 'ids' | 'get'>): number {
  let n = 0;
  for (const id of registry.ids()) {
    const m = registry.get(id);
    if (!m || m.supersededBy || m.hidden) continue;
    n++;
  }
  return n;
}

/**
 * "Indicators with data at this geography": distinct indicator ids with at least one published (not
 * suppressed, not unreliable) value among `rows`. Superseded ids are skipped when a registry is given.
 */
export function indicatorsWithData(
  rows: Array<GuardRow & { indicator_id: string }>,
  registry?: Pick<Registry, 'get'>,
): number {
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.indicator_id)) continue;
    if (registry?.get(r.indicator_id)?.supersededBy) continue;
    if (publishedValue(r) != null) seen.add(r.indicator_id);
  }
  return seen.size;
}
