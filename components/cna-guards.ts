/**
 * cna-guards.ts -- the pure data path behind the Community Needs Assessment builder (components/cna-client.tsx).
 *
 * Everything the CNA page shows or exports about an indicator value goes through lib/data-guards.ts here:
 *  - a value is only ever read with publishedValue(row, unit): a suppressed row (high_moe, low_n, ...) keeps its
 *    raw value in home_stats.json / the statewide supplement / the shards, but never reaches the page;
 *  - a race ratio is only ever built with safeRateRatio(group, ref, {meta}); the precomputed `rate_ratio` and
 *    `overRepresentationRatio` fields are NOT trusted or shown, because a stored ratio does not know that its
 *    inputs were suppressed afterwards. A null ratio is shown as "n/a", never 0.00x, Infinity or NaN.
 * No React and no I/O so it can be unit tested (see __tests__/cna-guards.test.tsx).
 */
import {
  canonicalDomain,
  domainLabel,
  publishedValue,
  safeRateRatio,
  type GuardRow,
} from '@/lib/data-guards';
import { geoScopePhrase, hp2030ObjectiveText } from '@/lib/cna-display';
import type { IndicatorMeta, Registry } from '@/lib/indicator-registry';
import type {
  DomainMeta,
  HP2030Benchmarks,
  HeadlineIndicator,
  HomeStats,
  StatewideSupplement,
  StatewideSupplements,
} from '@/components/cna-client';

export type RatioMeta = Pick<IndicatorMeta, 'hidden' | 'comparableAcrossRaces'>;

/** A group's value as the source carries it: raw number plus the optional suppression / margin-of-error flags. */
export interface GroupCell {
  value?: number | string | null;
  suppressed?: boolean | number | string | null;
  suppression_reason?: string | null;
  moe?: number | string | null;
  unit?: string | null;
}

/** Optional per-group flags a producer may add to a Black/White row (home_stats.json, supplement, shards). */
export interface RaceSuppressionFlags {
  suppressed?: boolean | number | string | null;
  black_suppressed?: boolean | number | string | null;
  white_suppressed?: boolean | number | string | null;
  black_moe?: number | string | null;
  white_moe?: number | string | null;
  black_unit?: string | null;
  white_unit?: string | null;
}

export const NOT_AVAILABLE = 'n/a';

// ─── ratios and pairs ───────────────────────────────────────────────────────────

/**
 * Group-over-reference ratio (Black / White), or null. null for a suppressed or unreliable side, a zero
 * reference, units that differ, a registry meta that says the indicator cannot be compared across races.
 */
export function groupRatio(group: GroupCell | null | undefined, ref: GroupCell | null | undefined, meta?: RatioMeta): number | null {
  return safeRateRatio(group as GuardRow | null | undefined, ref as GuardRow | null | undefined, { meta });
}

/** "2.91×", or "n/a" when the ratio is not valid. */
export function formatRatio(r: number | null | undefined): string {
  return r == null || !Number.isFinite(r) ? NOT_AVAILABLE : `${r.toFixed(2)}×`;
}

export interface CnaPair {
  /** published Black value, null when suppressed / unreliable / missing */
  black: number | null;
  /** published White (reference) value */
  white: number | null;
  /**
   * Black / White rate ratio. undefined = not decided yet (the registry that says whether the indicator is
   * comparable across races is still loading), null = not valid ("n/a"), number = valid.
   */
  ratio: number | null | undefined;
  /** true when either side was withheld by the guards */
  withheld: boolean;
}

export interface PairSource extends RaceSuppressionFlags {
  black?: number | string | null;
  white?: number | string | null;
  unit?: string | null;
}

/** Published values and the safe ratio for one Black/White pair. The stored `rate_ratio` is ignored. */
export function resolvePair(src: PairSource, opts: { meta?: RatioMeta; ratioPending?: boolean } = {}): CnaPair {
  const blackCell: GroupCell = {
    value: src.black, suppressed: src.black_suppressed ?? src.suppressed, moe: src.black_moe, unit: src.black_unit ?? src.unit,
  };
  const whiteCell: GroupCell = {
    value: src.white, suppressed: src.white_suppressed ?? src.suppressed, moe: src.white_moe, unit: src.white_unit ?? src.unit,
  };
  const black = publishedValue(blackCell as GuardRow);
  const white = publishedValue(whiteCell as GuardRow);
  const ratio = opts.ratioPending ? undefined : groupRatio(blackCell, whiteCell, opts.meta);
  return { black, white, ratio, withheld: black == null || white == null };
}

// ─── display formatting (values here are already published) ─────────────────────

export function formatRate(v: number | null | undefined, unit?: string): string {
  if (v == null || !Number.isFinite(v)) return NOT_AVAILABLE;
  if (unit === 'percent_0_100' || (!unit && v <= 100)) return `${v.toFixed(1)}%`;
  if (unit === 'per_100k') return `${v.toFixed(0)} per 100k`;
  if (unit === 'years') return `${v.toFixed(1)} years`;
  if (v > 1000) return `$${(v / 1000).toFixed(0)}K`;
  return v.toFixed(1);
}

// ─── indicator list ─────────────────────────────────────────────────────────────

export interface BPRSIndicator {
  id: string;
  label: string;
  /** reader label (domains_meta display_label) */
  domain: string;
  /** canonical domain slug (lib/data-guards.ts canonicalDomain) */
  domainSlug: string;
  hp2030ObjectiveId: string;
  hp2030Target: number;
  hp2030Year: number;
  hp2030Description: string;
  /** registry/home_stats id whose race basis applies to the race comparison shown, when one is shown */
  raceId?: string;
  /** a Black-vs-White pair exists in the source (even if a side is withheld by the guards) */
  pair?: CnaPair;
  /** an indicator whose data is not a Black/White pair (see StatewideSupplement), values already guarded */
  supplement?: PublishedSupplement;
  unit?: string;
  vintage?: string;
}

/** A supplement entry after the guards: every number is published or null. */
export interface PublishedSupplement {
  displayMode: StatewideSupplement['displayMode'];
  black: number | null;
  nationalBenchmark: number | null;
  overall: number | null;
  blackJailShare: number | null;
  blackPopulationShare: number | null;
  /** share ratio recomputed with safeRateRatio, not the stored overRepresentationRatio */
  overRepresentationRatio: number | null | undefined;
  value: number | null;
  unit?: string;
  vintage?: string;
  note?: string;
}

// home_stats.json's indicator_ids use a different naming scheme than hp2030_benchmarks.json's keys for the
// same underlying metrics. Extend this whenever a new HP2030 key's metric already has a home_stats.json id.
export const HP2030_TO_HOMESTATS_ID: Record<string, string> = {
  'economics.acs_ne_poverty_rate_black_vs_white_2023': 'acs_poverty_rate',
  'health.acs_ne_uninsured_black_vs_white_nh_2023': 'health.uninsured',
  'economics.homeownership_2023': 'acs_homeownership_rate',
  'economics.median_household_income_2023': 'acs_median_household_income',
};

function labelFromKey(k: string): string {
  const parts = k.split('.');
  return parts[parts.length - 1]
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/\bNe\b/, 'NE')
    .replace(/\bAcs\b/, 'ACS')
    .replace(/\bHud\b/, 'HUD')
    .replace(/\bPit\b/, 'PIT')
    .replace(/\bUsda\b/, 'USDA')
    .replace(/\bLila\b/, 'LILA')
    .replace(/\bNde\b/, 'NDE')
    .replace(/\bHmda\b/, 'HMDA')
    .replace(/\b2023\b|\b2024\b|\b2025\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function guardSupplement(s: StatewideSupplement & RaceSuppressionFlags, meta: RatioMeta | undefined, ratioPending: boolean): PublishedSupplement {
  const unit = s.unit;
  const pub = (v: number | undefined, flag?: unknown, moe?: unknown) =>
    publishedValue({ value: v ?? null, suppressed: (flag ?? s.suppressed) as GuardRow['suppressed'], moe: moe as GuardRow['moe'], unit } as GuardRow);
  const jail = pub(s.blackJailShare, s.black_suppressed, s.black_moe);
  const pop = pub(s.blackPopulationShare, s.white_suppressed, s.white_moe);
  const ratio = ratioPending
    ? undefined
    : groupRatio(
        { value: s.blackJailShare, suppressed: s.black_suppressed ?? s.suppressed, moe: s.black_moe, unit: 'percent_0_100' },
        { value: s.blackPopulationShare, suppressed: s.white_suppressed ?? s.suppressed, moe: s.white_moe, unit: 'percent_0_100' },
        meta,
      );
  return {
    displayMode: s.displayMode,
    black: pub(s.black, s.black_suppressed, s.black_moe),
    nationalBenchmark: pub(s.nationalBenchmark),
    overall: pub(s.overall),
    blackJailShare: jail,
    blackPopulationShare: pop,
    overRepresentationRatio: ratio,
    value: pub(s.value),
    unit,
    vintage: s.vintage,
    note: s.note,
  };
}

/**
 * The 20 HP2030-aligned CNA indicators with current Nebraska figures. Every number is published through the
 * guards; `registry` supplies the "comparable across races" meta for the ratio. While the registry is still
 * loading (`registry` null and `registryFailed` false) ratios are left undefined, not guessed.
 */
export function buildIndicatorList(
  hp2030: HP2030Benchmarks,
  homeStats: HomeStats,
  domainsMeta: DomainMeta[],
  statewideSupplement: StatewideSupplements,
  registry: Pick<Registry, 'get'> | null = null,
  registryFailed = false,
): BPRSIndicator[] {
  const ratioPending = registry == null && !registryFailed;
  const metaOf = (id: string): RatioMeta | undefined => registry?.get(id);

  const rateMap = new Map<string, HeadlineIndicator & RaceSuppressionFlags>();
  for (const h of homeStats.headline_indicators ?? []) rateMap.set(h.indicator_id, h);
  for (const g of homeStats.topEquityGaps ?? []) {
    if (!rateMap.has(g.indicator_id)) rateMap.set(g.indicator_id, { ...g, vintage: g.vintage ?? '' });
  }

  const slugLabel = (slug: string) => domainsMeta.find((d) => d.domain === slug)?.display_label ?? domainLabel(slug);

  const indicators: BPRSIndicator[] = [];
  for (const [key, bm] of Object.entries(hp2030)) {
    if (key === '_meta') continue;
    const headline = rateMap.get(key) ?? rateMap.get(HP2030_TO_HOMESTATS_ID[key] ?? '');
    const supplementRaw = !headline ? (statewideSupplement[key] as (StatewideSupplement & RaceSuppressionFlags) | undefined) : undefined;
    const isPair = supplementRaw?.displayMode === 'black_white';
    const slug = canonicalDomain(key.split('.')[0]);

    let pair: CnaPair | undefined;
    let raceId: string | undefined;
    if (headline) {
      raceId = headline.indicator_id;
      pair = resolvePair(headline, { meta: metaOf(raceId), ratioPending });
    } else if (supplementRaw && isPair) {
      raceId = key;
      pair = resolvePair(supplementRaw, { meta: metaOf(key), ratioPending });
    }
    let supplement: PublishedSupplement | undefined;
    if (supplementRaw && !isPair) {
      supplement = guardSupplement(supplementRaw, metaOf(key), ratioPending);
      if (supplementRaw.displayMode === 'black_vs_national' || supplementRaw.displayMode === 'ratio_only') raceId = key;
    }
    indicators.push({
      id: key,
      label: headline?.label ?? labelFromKey(key),
      domain: slugLabel(slug),
      domainSlug: slug,
      hp2030ObjectiveId: bm.objective_id,
      hp2030Target: bm.target,
      hp2030Year: bm.year,
      hp2030Description: bm.description,
      raceId,
      pair,
      supplement,
      unit: headline?.unit ?? supplementRaw?.unit,
      vintage: headline?.vintage ?? supplementRaw?.vintage,
    });
  }
  return indicators.sort((a, b) => a.domain.localeCompare(b.domain) || a.label.localeCompare(b.label));
}

// ─── text for the card, the export and the logic model ──────────────────────────

/** One plain-text sentence for a non-pair indicator, shared by the card, the .txt export and the logic model. */
export function supplementSummary(s: PublishedSupplement, fLabel: string): string {
  switch (s.displayMode) {
    case 'black_vs_national':
      return `${fLabel} (NE): ${formatRate(s.black, s.unit)} · National benchmark: ${formatRate(s.nationalBenchmark, s.unit)}`;
    case 'overall':
      return `Nebraska overall (no race breakdown available): ${formatRate(s.overall, s.unit)}`;
    case 'ratio_only': {
      const share = (v: number | null) => (v == null ? NOT_AVAILABLE : `${v}%`);
      const ratio = s.overRepresentationRatio == null ? NOT_AVAILABLE : `${s.overRepresentationRatio.toFixed(1)}×`;
      return `${fLabel} share of jail population: ${share(s.blackJailShare)} vs ${share(s.blackPopulationShare)} of state population — ${ratio} over-representation`;
    }
    case 'geographic':
      return `Nebraska minimum-tract value (geographic variation, not a race comparison): ${formatRate(s.value, s.unit)}`;
    default:
      return '';
  }
}

/** The rate line for a Black/White pair: published values only, "n/a" for a withheld side. */
export function pairSummary(p: CnaPair, unit: string | undefined, fLabel: string, cLabel: string): string {
  return `${fLabel} rate: ${formatRate(p.black, unit)} | ${cLabel} rate: ${formatRate(p.white, unit)} | ratio: ${formatRatio(p.ratio)}`;
}

/** Strength adjective for a valid rate ratio (same tiers as lib/equity-gap.ts interpretEquityGapScore, symmetric). */
export function disparityStrength(rateRatio: number): string {
  const r = rateRatio > 0 ? Math.max(rateRatio, 1 / rateRatio) : Infinity;
  if (r < 1.2) return 'a modest';
  if (r < 1.5) return 'a moderate';
  if (r < 2.0) return 'a substantial';
  if (r < 3.0) return 'a severe';
  return 'an extreme';
}

/**
 * Problem-statement sentence for the logic model. Only a valid published ratio gets a disparity claim; a
 * withheld or non-comparable pair says so instead of asserting a ratio.
 */
export function problemStatement(ind: BPRSIndicator, geo: string, fLabel: string, cLabel: string): string {
  // Every figure on the CNA page is a Nebraska statewide value, so a statement about a smaller place is scoped
  // to the state and says it is not a local measurement (lib/cna-display.ts geoScopePhrase). The HP2030
  // description is kept whole: it is never cut to a character count.
  const statewide = !geo || geo === 'Nebraska';
  const subject = statewide ? `${ind.label} in Nebraska` : `${ind.label} for Nebraska statewide`;
  const scope = statewide ? '' : ` ${geoScopePhrase(geo)}.`;
  const tail = `HP2030 objective ${ind.hp2030ObjectiveId}: ${hp2030ObjectiveText(ind.hp2030Description)}`;
  if (ind.pair) {
    const r = ind.pair.ratio;
    if (typeof r === 'number') {
      return (
        `${subject} shows ${disparityStrength(r)} racial disparity affecting ${fLabel} residents. ` +
        `The rate ratio between ${fLabel} and ${cLabel} residents is ${formatRatio(r)}.${scope} ${tail}`
      );
    }
    return (
      `${subject} is a locally identified priority for ${fLabel} residents.${scope} ` +
      `[A ${fLabel}/${cLabel} rate ratio is not available for this indicator (suppressed, unreliable or not comparable) — cite local data or another source for any disparity claim before submission.] ${tail}`
    );
  }
  if (ind.supplement) {
    return `${subject} is a locally identified priority for ${fLabel} residents. ${supplementSummary(ind.supplement, fLabel)}.${scope} ${tail}`;
  }
  return (
    `${subject} is a locally identified priority for ${fLabel} residents.${scope} ` +
    `[Black/White comparison data is not yet available for this indicator in the Atlas — cite local data or another source for this claim before submission.] ${tail}`
  );
}

// ─── domains ────────────────────────────────────────────────────────────────────

/**
 * The domain a `?domain=` / `?domains=` URL parameter asks for, resolved through canonicalDomain so legacy
 * slugs (`justice`, `workforce`, `civic_engagement`, `housing_infrastructure`) still work. Returns the first
 * requested domain that the page has indicators for, else null.
 */
export function domainFilterFromSearch(search: string, available: string[]): string | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const raw = [...params.getAll('domain'), ...params.getAll('domains')].flatMap((v) => v.split(','));
  for (const r of raw) {
    const slug = canonicalDomain(r.replace(/-/g, '_'));
    if (available.includes(slug)) return slug;
  }
  return null;
}

/** Per-canonical-domain indicator counts from home_stats.json `domains` (registry-based, written at build time). */
export function domainIndicatorCounts(homeStats: Pick<HomeStats, 'domains'>): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of homeStats.domains ?? []) {
    const slug = canonicalDomain(d.domain);
    out.set(slug, (out.get(slug) ?? 0) + (d.indicator_count ?? 0));
  }
  return out;
}
