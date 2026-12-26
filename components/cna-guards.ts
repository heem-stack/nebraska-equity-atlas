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
import { classifyStrength, STRENGTH_ADJECTIVE } from '@/lib/canonical/narrative-strength';
import type { IndicatorMeta, Registry } from '@/lib/indicator-registry';
import {
  focalSentence,
  type FocalReading,
  type IndicatorCoverage,
} from '@/lib/cna-coverage';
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
  /** null = the indicator has no numeric target (benchmark_type 'none'): nothing is printed as a target */
  hp2030Target: number | null;
  hp2030Year: number | null;
  hp2030Description: string;
  /** 'hp2030' = a direct Healthy People 2030 objective; anything else is another published benchmark and is never called an HP2030 target */
  benchmarkType: string;
  /** 'decrease' = lower is better, 'increase' = higher is better (from the benchmark entry); undefined when the entry does not say */
  benchmarkDirection?: 'increase' | 'decrease';
  /** registry/home_stats id whose race basis applies to the race comparison shown, when one is shown */
  raceId?: string;
  /** 'unverified' when the typed value could not be reproduced from its source (shown on the card and in every export), else 'census_api' */
  verification?: string;
  /** the data note of a supplement entry (also for a Black/White pair, whose card would otherwise show no caveat) */
  note?: string;
  /** a Black-vs-White pair exists in the source (even if a side is withheld by the guards) */
  pair?: CnaPair;
  /** an indicator whose data is not a Black/White pair (see StatewideSupplement), values already guarded */
  supplement?: PublishedSupplement;
  unit?: string;
  vintage?: string;
  /**
   * 'curated' = one of the 20 Healthy People 2030-aligned indicators (statewide typed/pair figures plus the geography's shard series);
   * 'atlas' = any other indicator the geography's shard carries (no benchmark, no statewide pair): the whole catalog is offered, not a whitelist.
   */
  origin?: 'curated' | 'atlas';
  /** for an 'atlas' indicator: the key of its coverage entry (lib/cna-coverage.ts IndicatorCoverage.key) */
  coverageKey?: string;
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
  /** 'census_api' = recomputed from the Census API by scripts/cna-typed; 'unverified' = typed from the named source and flagged */
  verification?: string;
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
  // the Black POPULATION share is a Census count share (B02001): it is gated by the entry's own flag, never by the White reference group's flags (RC-20)
  const pop = pub(s.blackPopulationShare, s.suppressed);
  const ratio = ratioPending
    ? undefined
    : groupRatio(
        { value: s.blackJailShare, suppressed: s.black_suppressed ?? s.suppressed, moe: s.black_moe, unit: 'percent_0_100' },
        { value: s.blackPopulationShare, suppressed: s.suppressed, moe: null, unit: 'percent_0_100' },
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
    verification: s.verification,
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
  // the indicators with a numeric target come from hp2030_benchmarks.json; those with none carry their benchmark record in the supplement
  const keys = [...Object.keys(hp2030), ...Object.keys(statewideSupplement).filter((k) => !(k in hp2030) && statewideSupplement[k]?.benchmark)];
  for (const key of keys) {
    if (key === '_meta') continue;
    const bm = hp2030[key] ?? (statewideSupplement[key]!.benchmark as HP2030Benchmarks[string]);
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
      hp2030Target: bm.target ?? null,
      hp2030Year: bm.year ?? null,
      hp2030Description: bm.description,
      benchmarkType: bm.benchmark_type ?? 'hp2030',
      benchmarkDirection: bm.direction,
      raceId,
      pair,
      supplement,
      verification: supplementRaw?.verification,
      note: supplementRaw?.note,
      unit: headline?.unit ?? supplementRaw?.unit,
      vintage: headline?.vintage ?? supplementRaw?.vintage,
    });
  }
  return indicators.sort((a, b) => a.domain.localeCompare(b.domain) || a.label.localeCompare(b.label));
}

// ─── text for the card, the export and the logic model ──────────────────────────

/** One plain-text sentence for a non-pair indicator, shared by the card, the .txt export and the logic model. */
export function supplementSummary(s: PublishedSupplement, fLabel: string, raceSeriesBelow = false): string {
  switch (s.displayMode) {
    case 'black_vs_national':
      return `${fLabel} (NE): ${formatRate(s.black, s.unit)} · National benchmark: ${formatRate(s.nationalBenchmark, s.unit)}`;
    case 'overall':
      // the statewide supplement is an all-residents figure; when the Atlas also publishes race groups for this indicator, say so instead of "no race breakdown"
      return raceSeriesBelow
        ? `Nebraska overall (statewide supplement; each race group is in the series below): ${formatRate(s.overall, s.unit)}`
        : `Nebraska overall (no race breakdown available): ${formatRate(s.overall, s.unit)}`;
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
export function pairSummary(p: CnaPair, unit: string | undefined, fLabel: string, cLabel: string, caveat?: string): string {
  return `${fLabel} rate: ${formatRate(p.black, unit)} | ${cLabel} rate: ${formatRate(p.white, unit)} | ratio: ${formatRatio(p.ratio)}${caveat ? ` | ${caveat}` : ''}`;
}

/** the caveat every card and export line carries for a value that could not be reproduced from its source */
export function unverifiedCaveat(ind: Pick<BPRSIndicator, 'verification'>): string | undefined {
  return ind.verification === 'unverified' ? 'not independently verified against its source' : undefined;
}

/**
 * Strength adjective for a valid rate ratio, from the SAME classifier the Grant Builder narrative uses (lib/canonical/narrative-strength.ts:
 * under 1.3 modest, 1.3 up to 2.0 moderate, 2.0 up to 3.0 substantial, 3.0 and above severe, symmetric around 1). The CNA used its own
 * tiers (a "severe" 2.5x ratio here, "substantial" in the Grant Builder) and its comment wrongly said they matched lib/equity-gap.ts,
 * whose tiers are for the 0-100 score, not for a ratio. One ratio now gets one word everywhere a funder reads it.
 */
export function disparityStrength(rateRatio: number): string {
  const tier = classifyStrength(rateRatio, true);
  return tier === 'insufficient_data' ? 'an unclassified' : `a ${STRENGTH_ADJECTIVE[tier]}`;
}

/** ratios within 5% of 1 are "about the same" (same band as lib/grant-builder-gaps.ts describeGap) */
const PARITY_BAND = 0.05;

/**
 * Who fares worse on a Black / White ratio, from the benchmark's own direction ('decrease' = lower is better).
 * 'unknown' when the direction is not stated: no disparity claim is made then.
 */
export function ratioVerdict(rateRatio: number, direction: 'increase' | 'decrease' | undefined): 'group_worse' | 'group_better' | 'about_equal' | 'unknown' {
  if (!Number.isFinite(rateRatio) || rateRatio <= 0) return 'unknown';
  if (Math.abs(rateRatio - 1) < PARITY_BAND) return 'about_equal';
  if (direction == null) return 'unknown';
  const higher = rateRatio > 1;
  return (direction === 'decrease' ? higher : !higher) ? 'group_worse' : 'group_better';
}

/** "HP2030 target" only for a direct HP2030 objective; every other benchmark is named for what it is. */
export function benchmarkName(ind: Pick<BPRSIndicator, 'benchmarkType'>): string {
  return ind.benchmarkType === 'hp2030' ? 'HP2030 target' : 'Benchmark (not an HP2030 objective)';
}

/** The target / benchmark clause of an export or card line: "HP2030 target (AHS-01): 7.6% by 2030" or "Benchmark (not an HP2030 objective) (HUD-CB30): 30.0%". */
export function benchmarkLine(ind: Pick<BPRSIndicator, 'benchmarkType' | 'hp2030ObjectiveId' | 'hp2030Year' | 'hp2030Target'>, target: string, withId = true): string {
  if (ind.hp2030Target == null) return 'No numeric target is published for this indicator';
  const id = withId ? ` (${ind.hp2030ObjectiveId})` : '';
  return ind.benchmarkType === 'hp2030' && ind.hp2030Year != null ? `${benchmarkName(ind)}${id}: ${target} by ${ind.hp2030Year}` : `${benchmarkName(ind)}${id}: ${target}`;
}

/**
 * Problem-statement sentence for the logic model. Only a valid published ratio whose direction is known gets a disparity claim, and only
 * when Black residents actually fare worse: a ratio where they fare better, or about the same, never reads "racial disparity affecting".
 * A withheld or non-comparable pair says so instead of asserting a ratio.
 */
export function problemStatement(ind: BPRSIndicator, geo: string, fLabel: string, cLabel: string): string {
  // Every figure on the CNA page is a Nebraska statewide value, so a statement about a smaller place is scoped
  // to the state and says it is not a local measurement (lib/cna-display.ts geoScopePhrase). The HP2030
  // description is kept whole: it is never cut to a character count.
  const statewide = !geo || geo === 'Nebraska';
  const subject = statewide ? `${ind.label} in Nebraska` : `${ind.label} for Nebraska statewide`;
  const scope = statewide ? '' : ` ${geoScopePhrase(geo)}.`;
  const tail = `${ind.benchmarkType === 'hp2030' ? 'HP2030 objective' : 'Benchmark (not an HP2030 objective)'} ${ind.hp2030ObjectiveId}: ${hp2030ObjectiveText(ind.hp2030Description)}`;
  if (ind.pair) {
    const r = ind.pair.ratio;
    if (typeof r === 'number') {
      const verdict = ratioVerdict(r, ind.benchmarkDirection);
      if (verdict === 'group_worse') {
        return (
          `${subject} shows ${disparityStrength(r)} racial disparity affecting ${fLabel} residents. ` +
          `The rate ratio between ${fLabel} and ${cLabel} residents is ${formatRatio(r)}.${scope} ${tail}`
        );
      }
      if (verdict === 'group_better' || verdict === 'about_equal') {
        return (
          `${subject}: the rate ratio between ${fLabel} and ${cLabel} residents is ${formatRatio(r)}, ` +
          `${verdict === 'about_equal' ? 'about the same' : `so ${fLabel} residents fare better than ${cLabel} residents on this measure`}; ` +
          `no racial disparity against ${fLabel} residents is shown by this indicator.${scope} ${tail}`
        );
      }
      return (
        `${subject}: the rate ratio between ${fLabel} and ${cLabel} residents is ${formatRatio(r)}.${scope} ` +
        `[The Atlas does not classify whether a higher or lower value is better for this indicator, so no disparity claim is made.] ${tail}`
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

/** id of an 'atlas' (non-curated) indicator in the BPRS list: stable, readable, unique per (indicator, measure) */
export function atlasIndicatorId(cov: Pick<IndicatorCoverage, 'id' | 'measure'>): string {
  return `atlas:${cov.id}${cov.measure ? `::${cov.measure}` : ''}`;
}

/**
 * The indicators of the assessed geography that are not one of the 20 curated ones, as BPRS list entries. Nothing is dropped for being
 * outside a hand-kept list: every offered indicator of the geography's shard can be scored, with its race groups and years.
 */
export function buildAtlasIndicators(blocks: readonly IndicatorCoverage[], domainsMeta: DomainMeta[]): BPRSIndicator[] {
  return blocks.map((cov) => {
    const slug = canonicalDomain(cov.domain);
    return {
      id: atlasIndicatorId(cov),
      label: cov.title,
      domain: domainsMeta.find((d) => canonicalDomain(d.domain) === slug)?.display_label ?? domainLabel(slug),
      domainSlug: slug,
      hp2030ObjectiveId: '',
      hp2030Target: null,
      hp2030Year: null,
      hp2030Description: '',
      benchmarkType: 'none',
      raceId: cov.id,
      unit: cov.unit,
      origin: 'atlas' as const,
      coverageKey: cov.key,
    };
  }).sort((a, b) => a.domain.localeCompare(b.domain) || a.label.localeCompare(b.label));
}

/**
 * Problem statement from the assessed geography's OWN data (a focal group against a reference in one year, from lib/cna-coverage.ts).
 * A disparity is claimed only when the focal group fares worse on the indicator's own direction; a better, equal or unclassified reading
 * says so instead. The strength word comes from the same classifier as the Grant Builder, only for a valid ratio.
 */
export function localProblemStatement(
  ind: Pick<BPRSIndicator, 'label' | 'benchmarkType' | 'hp2030ObjectiveId' | 'hp2030Description' | 'hp2030Target'>,
  geoName: string,
  cov: IndicatorCoverage,
  reading: FocalReading,
  registry: Parameters<typeof focalSentence>[2],
): string {
  const f = reading.focal;
  const subject = `${ind.label} in ${geoName}`;
  const body = focalSentence(cov, reading, registry);
  const tail = ind.hp2030Target == null && !ind.hp2030Description
    ? ''
    : ` ${ind.benchmarkType === 'hp2030' ? 'HP2030 objective' : 'Benchmark (not an HP2030 objective)'} ${ind.hp2030ObjectiveId}: ${hp2030ObjectiveText(ind.hp2030Description)}`;
  if (f.verdict === 'worse') {
    const strength = f.ratioToReference != null ? `${disparityStrength(f.ratioToReference)} racial disparity` : 'a racial gap';
    return `${subject} shows ${strength} affecting ${f.label} residents. ${body}${tail}`;
  }
  if (f.verdict === 'better' || f.verdict === 'about_equal') {
    return `${subject}: ${body} ${f.verdict === 'better' ? `${f.label} residents fare better than ${reading.reference.label} residents on this measure; ` : ''}no racial disparity against ${f.label} residents is shown by this indicator.${tail}`;
  }
  if (f.verdict === 'not_different') {
    return `${subject}: ${body} [The difference between ${f.label} and ${reading.reference.label} residents is within the published margins of error, so no disparity claim is made.]${tail}`;
  }
  if (f.verdict === null) {
    return `${subject}: ${body} [This indicator is not compared across race groups (a count, index or other measure the Atlas does not rate-compare), so no disparity claim is made.]${tail}`;
  }
  return `${subject}: ${body} [The Atlas does not classify whether a higher or lower value is better for this indicator, so no disparity claim is made.]${tail}`;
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
