'use client';

import { useState, useEffect } from 'react';
import React from 'react';
import { BarChart3, BookOpen, Check, CircleCheck, ClipboardList, Compass, Download, PenLine, Printer, ScrollText, Tag, Target, X, Zap, type LucideIcon } from 'lucide-react';
import { Icon } from '@/components/icon';
import type { IndicatorRow } from '@/lib/types';
import type { GeoCrosswalkEntry } from '@/lib/data';
import { buildNeedsStatementDoc } from '@/lib/grant-builder-docx';
import { classifyStrength, STRENGTH_ADJECTIVE } from '@/lib/canonical/narrative-strength';
import { fetchData } from '@/lib/fetch-data';
import { loadGeoRowsDetailed, type DecodedRow, type ShardFetcher } from '@/lib/geo-shard';
import { resolveDomainAlias, resolveUiFilterSlug } from '@/lib/canonical/domains';
import { raceSlug } from '@/lib/canonical/race';
import { PEOPLE_OF_COLOR_COMPOSITE_LABEL, TWO_OR_MORE_RACES_LABEL } from '@/lib/race-label-constants';
import { GlossaryTerm } from '@/components/glossary-term';
import { domainLabel, publishedValue, safeRateRatio } from '@/lib/data-guards';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import {
  RACE_KEY_TO_LABEL,
  RACE_LABEL_TO_KEY,
  buildShardGaps,
  citationFor,
  fillMissingDomains,
  homeownershipClauseFromGaps,
  homeownershipGapFigure,
  deriveRaceKeys,
  describeGap,
  formatGapLine,
  formatKeyFigureLine,
  legacyGapRatio,
  rankedUniqueGaps,
  resolvePlaceName,
  resolveTractInput,
  raceBasisFootnotes,
  strongestWorseOffGap,
  compositeSelected,
  unusedRaceSelections,
  type GapBase,
  type GapScope,
} from '@/lib/grant-builder-gaps';
import { RELIABILITY_LEGEND } from '@/lib/grant-builder-reliability';
import { LEGISLATIVE_CONTEXT, benchmarkTargetText, firstSentence, parseLmiPercent, qctStatement, type QctStatement } from '@/lib/grant-builder-text';
import {
  CAUTION_MARK,
  CAUTION_SENTENCE,
  buildRaceYearMatrix,
  coverageCounts,
  COMPOSITE_RACE_KEY,
  coverageRecords,
  formatCellValue,
  raceTable,
  trendOf,
  type IndicatorRaceYear,
} from '@/lib/grant-builder-race-year';
import ScrollableTable from '@/components/scrollable-table';
import { COMPOSITE_NO_RATIO_SENTENCE, compositeFigureParagraph, findIndicatorFor, keyFigureRaceYearParagraph, raceYearDocLines, type RaceYearEvidence } from '@/lib/grant-builder-race-year-doc';

// ============= Exported types (used by page.tsx server component) =============

export interface ZctaItem {
  code: string;
  name: string;
  // null means no reliable equity-gap score for this ZCTA (see buildZctaList
  // in app/grant-builder/page.tsx) — never coerce this to 0, which the
  // upstream data file already uses as its own "insufficient sample" sentinel.
  score: number | null;
}

export type ZctaRacePair = Record<string, number | null>;

export interface ZctaStats {
  score: number;
  mhi: ZctaRacePair;
  poverty: ZctaRacePair;
  homeownership: ZctaRacePair;
  bachelors: ZctaRacePair;
}

// indicator_id, label, domain, black/white (the generic target/reference slots: whichever two groups the user selected, not
// literally Black and White), rate_ratio, unit, vintage, scope, source, registry_id and direction come from GapBase
// (lib/grant-builder-gaps.ts), the one definition shared with the pure gap helpers and their tests.
export interface EquityGapItem extends GapBase {
  // Present on home_stats.json's headline_indicators only — per-race rate for
  // every canonical race group, keyed the same way RACE_GROUP_KEY_MAP values
  // are. Lets getDomainStats() compute the gap for whichever race the user
  // actually selected instead of always returning the item's own fixed
  // black-vs-white fields mislabeled with the selected race.
  rates_by_race?: Record<string, { label: string; rate: number; rr: number }>;
}

// Symmetric-around-1.0 magnitude (max(r,1/r)): abs(r-1) is NOT symmetric under r -> 1/r (0.4 = 1/2.5), so it would favor
// whichever direction a comparison happens to be computed in.
function gapMagnitude(rateRatio: number): number {
  return rateRatio >= 1 ? rateRatio : 1 / rateRatio;
}

const MAX_TOP_GAPS = 8;

// Every merged gap list goes through rankedUniqueGaps() (lib/grant-builder-gaps.ts) before it is shown or exported:
//  1. an indicator appears once (the local, then the most recent vintage, wins): the live-test UI-01 defect was Poverty Rate and
//     Homeownership Rate listed twice (ACS 2019-2023 from home_stats.json, ACS 2020-2024 from the canonical file);
//  2. gaps where the selected group fares worse come first, ranked by magnitude, then the rest.
// The page shows the first MAX_TOP_GAPS; the narrative reads the whole ranked list (see publishGaps in handleBuild).

export interface DomainSummaryItem {
  domain: string;
  indicator_count: number;
  avg_rate_ratio: number;
}

export interface HomeStats {
  total_indicators: number;
  domains: number;
  race_groups: number;
  geo_units: number;
  domain_summary: DomainSummaryItem[];
  headline_indicators: EquityGapItem[];
}

export interface AllRaceZctaRow {
  indicator_id: string;
  domain: string;
  geography_id: string;
  geography_name: string;
  race_group: string;
  value: number | null;
  year: number;
  source: string;
  /** 90% margin of error as published (same unit as value); lets lib/data-guards apply the CV > 0.40 rule */
  moe?: number | null;
  unit?: string;
  /** the registry id this row came from (indicator_id may be a legacy alias, see ZCTA_SHARD_ID_ALIASES) */
  registry_id?: string;
}

/**
 * 2026-12-18: every allRaceRows/zipAllRows `.find(predicate)` call site below used to rely on
 * geo_indicators_acs_allrace_zcta.json listing each indicator's most-recent year first per ZIP --
 * an unintentional artifact of how the file was originally appended, not a real guarantee. That
 * file was split into 10 per-year files (2015-2024) to fix a Cloudflare Pages 25 MiB build limit,
 * and fetchAllRace() concatenates them in ascending year order -- so plain `.find()` now
 * deterministically returns the OLDEST year (2015) instead of the newest, confirmed live by
 * grant-builder-audit (ZIP 68102's Service Area Demographics silently switched from 2023 to 2015
 * figures). Use this everywhere a "most recent value for this indicator+race" lookup is needed,
 * instead of `.find()`, so the behavior no longer depends on array order at all.
 */
function findLatestByYear<T extends { year: number }>(
  rows: T[],
  predicate: (r: T) => boolean,
): T | undefined {
  let best: T | undefined;
  for (const r of rows) {
    if (!predicate(r)) continue;
    if (!best || r.year > best.year) best = r;
  }
  return best;
}

interface Hp2030BenchmarkEntry {
  target: number;
  year: number | null;
  objective_id: string;
  description: string;
  direction: 'increase' | 'decrease';
  benchmark_type: string;
  applies_to: string;
  baseline_national?: number;
  baseline_year?: number;
  source_url?: string;
}

interface Hp2030Match {
  key: string;
  entry: Hp2030BenchmarkEntry;
  blackValue: number | null;
  targetMet: boolean | null;
}

// ============= Grant program configuration ====================================

// Domain values below must match ALL_DOMAINS exactly — they're the sole
// domain filter whenever selectedDomains is empty (getDomainStats()/
// getZctaGaps()'s indicator_id-prefix match). Found via completeness audit:
// hud pointed at 'economics' (ALL_DOMAINS has a dedicated 'housing_infrastructure'
// domain HUD CDBG/HOME should use) and dol pointed at the literal string
// 'workforce', which doesn't exist anywhere in ALL_DOMAINS (the real key is
// 'workforce_development') — both silently matched zero indicators in the
// single-domain fallback case.
const GRANT_PROGRAMS = [
  { key: 'hud', label: 'HUD CDBG / HOME (Housing)', agency: 'HUD', domain: 'housing_infrastructure', keyStat: 'housing cost burden', dbSource: 'CHAS LMI tables' },
  { key: 'cdc', label: 'CDC / HRSA (Health Equity)', agency: 'HHS', domain: 'health', keyStat: 'uninsured rate', dbSource: 'County Health Rankings' },
  // Was 'social_justice' -- confirmed in the full-data-access audit that
  // domain had (and still has) zero wired data anywhere in this file, while
  // 'criminal_justice' now carries real incarceration/parole/probation/
  // search-rate data from BJS, Vera Institute and Nebraska JJ (see
  // JUSTICE_SAFE_INDICATORS below) -- the DOJ/BJA program's own actual
  // subject matter. This default only matters when every Equity Domain
  // checkbox is unchecked (selectedDomains defaults to all 13 checked), but
  // it was still pointing at the one domain guaranteed to return nothing.
  { key: 'doj', label: 'DOJ / BJA (Justice)', agency: 'DOJ', domain: 'criminal_justice', keyStat: 'incarceration rate', dbSource: 'BJS / FBI CDE' },
  { key: 'doe', label: 'DOE Title I/II (Education)', agency: 'ED', domain: 'education', keyStat: 'graduation rate gap', dbSource: 'NDE / IPEDS' },
  { key: 'dol', label: 'DOL / WIOA (Workforce)', agency: 'DOL', domain: 'workforce_development', keyStat: 'unemployment gap', dbSource: 'BLS / ACS' },
] as const;

type ProgramKey = (typeof GRANT_PROGRAMS)[number]['key'];

const RACE_GROUPS = [
  'Nebraska State Average',
  'White',
  'Black/African American',
  'Hispanic/Latino',
  'Asian',
  'American Indian/Alaska Native',
  'Native Hawaiian/Pacific Islander',
  // Was 'Two or More Races' — corrected to match lib/canonical/race.ts's
  // RACE_LABELS.multiracial, the single source of truth this label had
  // drifted from (interpretability-audit-main-reconciliation.md flagged
  // the same race-key/label drift pattern elsewhere in the app).
  TWO_OR_MORE_RACES_LABEL,
  // Added after the full-data-access audit: 'people_of_color' and 'other'
  // are first-class CanonicalRace values (lib/canonical/race.ts) with real,
  // well-populated rows in the County/City-wired source files (confirmed:
  // a full 10-year "People of color" time series exists alongside White/
  // Black/etc. in geo_indicators_health_insurance_allrace.json, and
  // CANONICAL_RACE_KEYS below already accepted both keys -- only the
  // Target Population checkbox to select them was missing). Honest about
  // the gap this doesn't close: neither key appears in the ZCTA files
  // (geo_indicators_acs_allrace_zcta_*.json) or the Statewide/City/County
  // fallback sources (home_stats.json, canonical_extended_allrace.json),
  // so selecting either only produces real results in County/City mode --
  // the existing "no usable data for this population/geography" messaging
  // already discloses that honestly for ZIP/QCT/Statewide, same as it does
  // today for any other race pairing with a coverage gap.
  PEOPLE_OF_COLOR_COMPOSITE_LABEL,
  'Other',
] as const;

type RaceGroup = (typeof RACE_GROUPS)[number];

const PROGRAM_REF_TABLE = [
  { program: 'CDBG / HOME', agency: 'HUD', sections: 'LMI%, QCT, housing cost burden, displacement', db: 'HUD CHAS (Nebraska)' },
  { program: 'Health Equity', agency: 'HHS (CDC/HRSA)', sections: 'Uninsured, infant mortality, SDOH', db: 'County Health Rankings 2025 (NE)' },
  { program: 'DOJ / BJA Justice', agency: 'DOJ', sections: 'Incarceration, arrest disparities, recidivism', db: 'Bureau of Justice Statistics' },
  { program: 'Title I / II Education', agency: 'ED', sections: 'Graduation rates, ACT scores, enrollment gaps', db: 'Nebraska Dept. of Education' },
  { program: 'WIOA Workforce', agency: 'DOL', sections: 'Unemployment gaps, wage disparities, occupation segregation', db: 'Bureau of Labor Statistics' },
];

// ============= Domain-vocabulary bridge ========================================
//
// Found during the County-mode implementation below, then confirmed to also
// break two existing data paths: this app's data files use at least two
// different legacy domain spellings that don't match ALL_DOMAINS' canonical
// long-form keys at all, so a raw `domains.includes(row.domain)` check
// silently excludes real data regardless of what the user selects:
//   - geo_indicators_acs_allrace_zcta.json: acs_homeownership_rate's domain
//     is 'housing', never 'housing_infrastructure' — this indicator could
//     never appear in Top Equity Gaps for ANY domain selection.
//   - home_stats.json: acs_unemployment_rate's domain is 'workforce', never
//     'workforce_development' — same silent exclusion.
// lib/canonical/domains.ts already has two purpose-built, non-overlapping
// alias tables for exactly this (resolveDomainAlias for the main-catalog
// short forms 'workforce'/'demographic', resolveUiFilterSlug for the
// UI-filter vocabulary's short forms 'housing'/'civic'/'population'/
// 'environment') — composing both normalizes every domain spelling found
// across all of this component's data sources to ALL_DOMAINS' own keys
// (verified against all 6 ZCTA-file domains, all 5 home_stats.json domains,
// and all 8 canonical_extended_allrace.json domains — every one now matches).
function normalizeDataDomain(raw: string): string {
  return resolveUiFilterSlug(resolveDomainAlias(raw));
}

// ============= getDomainStats (null-guarded — GB-CRASH fix) ===================
//
// Race-aware as of the fix below: this previously ignored primaryRaceKey/
// comparisonRaceKey entirely and always returned each headline indicator's
// own fixed black/white/rate_ratio fields — so a user who selected, say,
// Hispanic/Latino as their target population still got the Black-vs-White
// rate ratio back, just re-labeled "Hispanic/Latino" in the UI (confirmed
// live: selecting Black/African American vs. Hispanic/Latino for the same
// ZIP produced the identical "Uninsured Rate — 1.64x" result, only the
// displayed race label changed). Every home_stats.json headline indicator
// already carries a rates_by_race breakdown for all 8 canonical race groups
// (verified: 5/5 indicators, 0 missing) — this now reads the rate for the
// two race keys actually selected instead of the item's default pairing.
function getDomainStats(
  homeStats: HomeStats,
  domains: string[],
  primaryRaceKey: string | null,
  comparisonRaceKey: string | null,
): EquityGapItem[] {
  // Null means derivePrimaryComparisonRaceKeys() found no valid comparison
  // race (the only selected race is the reference group itself) -- never
  // fabricate a self-comparison; an empty result lets the caller's
  // insufficient_data path fire honestly instead. primaryRaceKey null means
  // no Target Population checkbox is selected at all -- see that function's
  // comment; same honesty guard applies.
  if (!domains.length || primaryRaceKey == null || comparisonRaceKey == null) return [];

  const fromHeadline: EquityGapItem[] = [];
  for (const h of homeStats.headline_indicators ?? []) {
    // Filter by the indicator's own `domain` field, not an indicator_id
    // prefix match — found while investigating County mode's data sources
    // and checking this same pattern: home_stats.json's own indicator_ids don't
    // consistently use a "domain." prefix (e.g. domain='economics' but
    // indicator_id='acs_poverty_rate', not 'economics.poverty_rate'), so the
    // old `indicator_id.startsWith(d + '.')` check only ever matched
    // 'health.uninsured' — poverty, unemployment, homeownership, and income
    // could never surface in Top Equity Gaps for Statewide/City/County mode
    // regardless of which domains were selected. Also normalized through
    // normalizeDataDomain() — h.domain is 'workforce' here, not
    // 'workforce_development' — see that function's comment.
    if (!domains.includes(normalizeDataDomain(h.domain))) continue;
    if (h.unit === 'usd_and_count' || h.unit === 'usd_and_percent') continue;
    const target = h.rates_by_race?.[primaryRaceKey]?.rate;
    const comparison = h.rates_by_race?.[comparisonRaceKey]?.rate;
    if (target == null || comparison == null || comparison <= 0) continue;
    const rr = legacyGapRatio(target, comparison);
    if (rr == null) continue;
    fromHeadline.push({ ...h, black: target, white: comparison, rate_ratio: rr, scope: 'statewide' });
  }

  const seen = new Set<string>();
  const merged: EquityGapItem[] = [];
  for (const item of fromHeadline) {
    if (!seen.has(item.indicator_id)) {
      seen.add(item.indicator_id);
      merged.push(item);
    }
  }
  return merged.slice(0, 8);
}

// ============= getCanonicalDomainStats (triaged canonical-catalog indicators) ===
//
// canonical_extended_allrace.json carries 62 indicators total; getDomainStats()
// above only ever reads home_stats.json's 5 headline indicators (economics x3,
// workforce, health), which is the root cause of "only 3 of 13 domains work in
// Statewide/City mode" flagged by a prior audit round. This function closes most
// of that gap for the indicators a full per-indicator unit/shape triage (done
// this round) confirmed safe to run through the same target/comparison
// rate-ratio math as the existing 5 -- i.e. a clean 0-100 percentage or a
// per-100,000 rate, one row per canonical race group, no overlapping/ambiguous
// race categories.
//
// Of the 62 total indicators, 5 are DEM001-005 (handled separately -- see
// getCountyGaps()'s comment for why only DEM005 is wired anywhere), and of the
// remaining 57:
//   - 5 are exact duplicates of data already surfaced via home_stats.json
//     (health.sahie_uninsured_allrace, health.sahie_uninsured_allrace_r7,
//     acs_poverty_rate, acs_homeownership_rate, acs_median_household_income --
//     confirmed byte-for-byte identical per-race values) -- excluded here since
//     wiring them in again would be pure duplication, not new coverage.
//   - acs_unemployment_rate is NOT a duplicate -- confirmed its per-race values
//     here (white 28.88%, nhpi 32.06%) are wildly different from, and far less
//     plausible than, home_stats.json's own values for the identical
//     indicator_id (white 2.44%, same vintage label). A statewide white
//     unemployment rate of 28.88% is implausible on its face (true NE
//     unemployment is ~3%) -- this is a real, serious upstream data bug, not a
//     UI issue. Deliberately NOT wired in and NOT "fixed" by picking one source
//     over the other -- that would be guessing at data semantics. Flagged to
//     pipeline-audit as its own critical finding.
//   - 19 indicators (18 acs5_2024.* indicators plus economics.acs_ne_owner_
//     cost_burden_30plus_with_mortgage_2023, same underlying source) carry BOTH
//     a "White alone" row and a "White alone, not Hispanic" row for the same
//     indicator/geo/year -- both resolve to the same canonical race key
//     ('white') in lib/canonical/race.ts's LABEL_MAP, so a per-race lookup
//     would silently pick whichever row happens to load first/last, not a real
//     choice. Excluded here pending a one-line provenance decision (prefer the
//     mutually-exclusive "not Hispanic" row, matching the convention everywhere
//     else in this app) rather than guessed at silently.
//   - 11 are composition shares that sum to ~100% across races within a
//     geography/year (confirmed by summing each: economics.abs_employer_firms_
//     share_race, economics.eeo1_share_all_employees/executives, education.
//     ipeds_bachelors_share, health.medicaid_enrollee_race_share, population.
//     race_share_2023, and 5 social_justice.*_share_race indicators) -- these
//     answer "what share of all X are race R", not "what rate of outcome X does
//     race R experience", so running them through this file's rate-ratio math
//     would reproduce the exact DEM002/DEM004 framing mistake a prior round
//     already caught and reverted (see getCountyGaps()'s comment). Needs its
//     own share-of-total display mode, not a formatter tweak -- deferred.
//   - 4 NAEP indicators (grade4/8 x math/reading) are raw ~180-290 test scores,
//     not a 0-100 rate -- needs a reference-range display, not ratio math.
//     Deferred, same reason as the shares above.
//   - housing.pit_overall_homeless_representation_ratio is itself ALREADY a
//     pre-computed ratio (0.34-7.14) -- running it through this file's own
//     target/comparison math would compute a ratio-of-ratios, a different and
//     more confusing number than the metric's own value. Needs its own display
//     treatment, not a quick wire-in. Deferred.
//   - acs5_2024.median_age, acs5_2024.population and acs_total_population are
//     raw ages/counts, not rates -- a "rate ratio" between two race groups'
//     population counts or median ages isn't a meaningful disparity metric (it
//     mostly just reflects demographic composition). Deferred.
//   - economics.acs_ne_housing_pre1940_share_2023 and population.nebraska_
//     total_2023 carry only a single row each with no race breakdown at all
//     (the former's only row is oddly labeled race_group "Black alone" for what
//     reads like a statewide housing-stock-age stat -- flagged as a likely
//     source-data labeling bug) -- neither can support a two-race comparison.
//     Excluded, not wired.
//
// That leaves the 16 below: all clean 0-100 percentages or per-100,000 rates,
// one row per canonical race, confirmed not a duplicate of anything already
// shown. economics.unemployment_race_epi's own plausible 2.7-5% figures (a
// different source, EPI not ACS) independently corroborate that it's
// acs_unemployment_rate's numbers above that are wrong, not home_stats.json's.
//
// Round 2 (user-authorized, after resolving the row-ambiguity question above
// as "prefer the mutually-exclusive 'not Hispanic' row", the same convention
// lib/canonical/race.ts's LABEL_MAP already uses everywhere else): of the
// batch's 16 indicators (15 acs5_2024.* + economics.acs_ne_owner_cost_burden_
// 30plus_with_mortgage_2023 -- corrected count; a prior pass here miscounted
// it as 19), 13 are now wired below (9 percentages, 4 dollar amounts) using
// buildRaceValueMap()'s dedup rule. 3 stay excluded:
//   - acs5_2024.median_age and acs5_2024.population are raw ages/counts, the
//     same "not a meaningful rate ratio" reasoning as acs_total_population
//     above -- the row-ambiguity fix doesn't change their shape problem.
//   - acs5_2024.moved_in_past_year is a NEW finding: its own "All races" row
//     (86.8) is wildly inconsistent with every one of its own race-specific
//     rows (12.0-18.9) -- not a plausible population-weighted average of
//     them, unlike every other indicator in this batch (all double-checked:
//     their "All races" rows fall inside their own race-value range). Since
//     'ne_state_avg' is the Target Population checkbox's own default
//     selection, wiring this in as-is would produce an absurd ratio for the
//     single most common use case. Excluded, flagged as its own data-
//     integrity finding (smaller than acs_unemployment_rate's, but same
//     family: an "All races" aggregate row that doesn't match its own detail
//     rows), not fixed by discarding or recomputing the aggregate ourselves.
const CANONICAL_SAFE_INDICATORS: Record<
  string,
  { label: string; domain: string; vintage: string; unit: 'percent_0_100' | 'rate_per_100k' | 'usd' }
> = {
  // acs_bachelors_or_higher retired here: the registry superseded it by acs5_c15002_bachelors_or_higher_rate, which the state shard carries (newer vintage)
  'economics.hmda_home_purchase_denial_race_2024': { label: 'Home Purchase Loan Denial Rate', domain: 'economics', vintage: 'HMDA 2024', unit: 'percent_0_100' },
  'economics.hmda_home_purchase_denial_race_2025': { label: 'Home Purchase Loan Denial Rate', domain: 'economics', vintage: 'HMDA 2025', unit: 'percent_0_100' },
  'economics.unemployment_race_epi': { label: 'Unemployment Rate (EPI)', domain: 'economics', vintage: 'EPI 2026', unit: 'percent_0_100' },
  'education.absent_over_20_days_pct_race': { label: 'Chronic Absenteeism Rate (20+ Days)', domain: 'education', vintage: 'NDE 2024', unit: 'percent_0_100' },
  'education.children_poverty_race': { label: 'Child Poverty Rate', domain: 'education', vintage: '2024', unit: 'percent_0_100' },
  'education.graduation_4yr_cohort_race': { label: '4-Year Graduation Rate', domain: 'education', vintage: 'NDE 2025', unit: 'percent_0_100' },
  'education.nscas_ela_proficient_race': { label: 'NSCAS ELA Proficiency Rate', domain: 'education', vintage: 'NSCAS 2024', unit: 'percent_0_100' },
  'education.nscas_math_proficient_race': { label: 'NSCAS Math Proficiency Rate', domain: 'education', vintage: 'NSCAS 2024', unit: 'percent_0_100' },
  'education.nscas_science_proficient_race': { label: 'NSCAS Science Proficiency Rate', domain: 'education', vintage: 'NSCAS 2024', unit: 'percent_0_100' },
  'education.students_disciplined_pct_race': { label: 'Students Disciplined Rate', domain: 'education', vintage: 'NDE 2024', unit: 'percent_0_100' },
  'health.aecf_low_birthweight_race': { label: 'Low Birthweight Rate', domain: 'health', vintage: 'AECF 2015', unit: 'percent_0_100' },
  'health.low_birth_weight_allrace': { label: 'Low Birthweight Rate', domain: 'health', vintage: '2024', unit: 'percent_0_100' },
  'health.allcause_mortality_age_adjusted': {
    label: 'All-Cause Mortality Rate (Age-Adjusted, per 100,000)',
    domain: 'health',
    vintage: 'NDHHS 2024',
    unit: 'rate_per_100k',
  },
  'acs5_2024.poverty_rate': { label: 'Poverty Rate', domain: 'economics', vintage: 'ACS 2020–2024', unit: 'percent_0_100' },
  'acs5_2024.snap_households': { label: 'SNAP Household Rate', domain: 'economics', vintage: 'ACS 2020–2024', unit: 'percent_0_100' },
  'acs5_2024.homeownership': { label: 'Homeownership Rate', domain: 'housing', vintage: 'ACS 2020–2024', unit: 'percent_0_100' },
  'acs5_2024.bachelor_s_or_higher_25': { label: "Bachelor's Degree or Higher (25+)", domain: 'education', vintage: 'ACS 2020–2024', unit: 'percent_0_100' },
  'acs5_2024.uninsured': { label: 'Uninsured Rate', domain: 'health', vintage: 'ACS 2020–2024', unit: 'percent_0_100' },
  'acs5_2024.broadband_subscription': { label: 'Broadband Subscription Rate', domain: 'civic', vintage: 'ACS 2020–2024', unit: 'percent_0_100' },
  'economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023': {
    label: 'Owner Cost-Burdened Rate (30%+, With Mortgage)',
    domain: 'economics',
    vintage: 'ACS 2023',
    unit: 'percent_0_100',
  },
  'acs5_2024.median_household_income': { label: 'Median Household Income', domain: 'economics', vintage: 'ACS 2020–2024', unit: 'usd' },
  'acs5_2024.per_capita_income': { label: 'Per Capita Income', domain: 'economics', vintage: 'ACS 2020–2024', unit: 'usd' },
  'acs5_2024.median_earnings_workers_16': { label: 'Median Earnings (Workers 16+)', domain: 'economics', vintage: 'ACS 2020–2024', unit: 'usd' },
  'acs5_2024.median_home_value': { label: 'Median Home Value', domain: 'housing', vintage: 'ACS 2020–2024', unit: 'usd' },
};

// Resolves one indicator's rows to a single value per canonical race,
// preferring the mutually-exclusive "not Hispanic" row over a same-named
// "alone" row when an indicator carries both for the same race (confirmed
// batch-wide across acs5_2024.* and economics.acs_ne_owner_cost_burden_
// 30plus_with_mortgage_2023 -- see CANONICAL_SAFE_INDICATORS' comment).
// Picking the exclusive variant matches the convention lib/canonical/
// race.ts's LABEL_MAP already uses for every other "white"/"black"/etc.
// pairing in this app, rather than leaving the choice to array order.
function buildRaceValueMap(indicatorRows: IndicatorRow[]): Map<string, number> {
  const bySlug = new Map<string, { value: number; exclusive: boolean }>();
  for (const r of indicatorRows) {
    if (r.value == null) continue;
    const slug = raceSlug({ group: r.race_group });
    const exclusive = /not hispanic/i.test(r.race_group);
    const existing = bySlug.get(slug);
    if (!existing || (exclusive && !existing.exclusive)) {
      bySlug.set(slug, { value: r.value, exclusive });
    }
  }
  const out = new Map<string, number>();
  for (const [slug, v] of bySlug) out.set(slug, v.value);
  return out;
}

function getCanonicalDomainStats(
  rows: IndicatorRow[],
  domains: string[],
  primaryRaceKey: string | null,
  comparisonRaceKey: string | null,
): EquityGapItem[] {
  if (!rows.length || primaryRaceKey == null || comparisonRaceKey == null) return [];

  const results: EquityGapItem[] = [];
  for (const [id, meta] of Object.entries(CANONICAL_SAFE_INDICATORS)) {
    if (!domains.includes(normalizeDataDomain(meta.domain))) continue;
    const indicatorRows = rows.filter((r) => r.indicator_id === id && r.geography_id === 'NE');
    if (indicatorRows.length === 0) continue;

    // 'ne_state_avg' is the UI's alias for the "All races" row -- raceSlug()
    // itself only ever returns 'all' for that row (see Bug A's comment on
    // derivePrimaryComparisonRaceKeys() below), so it's matched explicitly
    // here rather than via raceSlug() directly, the same convention
    // home_stats.json's own rates_by_race keys already use.
    const raceValues = buildRaceValueMap(indicatorRows);
    const rateFor = (key: string): number | null => {
      const slug = key === 'ne_state_avg' ? 'all' : key;
      return raceValues.get(slug) ?? null;
    };

    const target = rateFor(primaryRaceKey);
    const comparison = rateFor(comparisonRaceKey);
    if (target == null || comparison == null || comparison <= 0) continue;
    const rr = legacyGapRatio(target, comparison);
    if (rr == null) continue;

    results.push({
      indicator_id: id,
      label: meta.label,
      domain: meta.domain,
      black: target,
      white: comparison,
      rate_ratio: rr,
      unit: meta.unit,
      vintage: meta.vintage,
      scope: 'statewide',
    });
  }
  return results;
}

// Target and reference group for every ratio ("target / reference"): lib/grant-builder-gaps.ts deriveRaceKeys().
// null primary = no Target Population box ticked; null comparison = nothing to compare (only the Nebraska State Average ticked),
// so getDomainStats()/getCountyGaps()/... return [] and the "no comparison group" message fires instead of a fake 1.00x gap.
// The Nebraska State Average is always the reference when ticked, whatever order the boxes were ticked in (it is ticked by default,
// so a user adding Black/African American afterwards used to get the State Average as the target of the ratio).
function derivePrimaryComparisonRaceKeys(selectedRaces: readonly string[]): {
  primaryRaceKey: string | null;
  comparisonRaceKey: string | null;
} {
  return deriveRaceKeys(selectedRaces);
}

// ============= Legislative context by program =================================


// ============= Program narrative templates ====================================

// Strength adjectives below are {strengthAdjective} placeholders, resolved in
// generateNarrative() from the actual computed rate ratio (classifyStrength())
// rather than hardcoded per program — see lib/canonical/narrative-strength.ts
// for why. When no reliable gap data exists at all, generateNarrative()
// returns an explicit insufficient-data notice instead of running these
// templates, so a {strengthAdjective} placeholder is never reached with
// nothing behind it.
const PROGRAM_NARRATIVE_TEMPLATES: Record<ProgramKey, string> = {
  hud: `{orgName} is a community-based organization with a mission to {orgMission}. We serve {targetPopulation} across {serviceArea}. Our current programs include {currentPrograms}. The Nebraska Equity Atlas shows a {strengthAdjective} equity gap for {primaryRace} residents of {serviceArea} (key figure below). The LMI percentage entered by the applicant is {lmiPct}. {orgName} is positioned to deploy CDBG/HOME funds to address these documented disparities through targeted housing stabilization and community development programs.`,
  cdc: `{orgName} is a community-based organization with a mission to {orgMission}. We serve {targetPopulation} across {serviceArea}. Our current programs include {currentPrograms}. Health equity data from the Nebraska Equity Atlas documents a {strengthAdjective} disparity facing {primaryRace} Nebraskans (key figure below). {orgName} is positioned to deploy CDC/HRSA Health Equity funding to address these documented gaps through community health interventions, care navigation, and social determinants of health programs for {targetPopulation} in {serviceArea}.`,
  doj: `{orgName} is a community-based organization with a mission to {orgMission}. We serve {targetPopulation} across {serviceArea}. Our current programs include {currentPrograms}. Nebraska Equity Atlas data documents a {strengthAdjective} disparity for {primaryRace} Nebraskans (key figure below). {orgName} is positioned to deploy DOJ/BJA grant funding to address these disparities through {currentPrograms}, directly serving {targetPopulation} in {serviceArea}.`,
  doe: `{orgName} is a community-based organization with a mission to {orgMission}. We serve {targetPopulation} across {serviceArea}. Our current programs include {currentPrograms}. Education equity data from the Nebraska Equity Atlas documents a {strengthAdjective} equity gap affecting {primaryRace} students (key figure below). Title I and Title II funding can support work to close these gaps. {orgName}'s programs — {currentPrograms} — directly address the documented educational disparities facing {targetPopulation} in {serviceArea}.`,
  dol: `{orgName} is a community-based organization with a mission to {orgMission}. We serve {targetPopulation} across {serviceArea}. Our current programs include {currentPrograms}. Nebraska workforce data from the Nebraska Equity Atlas documents a {strengthAdjective} workforce disparity for {primaryRace} workers (key figure below). WIOA funding can support work to address these disparities. {orgName}'s workforce programs — {currentPrograms} — are designed to serve {targetPopulation} and address the gap shown in {serviceArea}.`,
};

// ============= GB-15: Program-type narrative templates =======================

const PROGRAM_TYPE_TEMPLATES: Record<string, string> = {
  'HUD CDBG': `NARRATIVE PART A — COMMUNITY NEED & LMI DOCUMENTATION
{orgName} serves {serviceArea}, where {lmiPct} of residents qualify as low-to-moderate income per HUD CHAS data. Whether this meets the CDBG LMI National Objective must be confirmed against HUD's current LMI data. The Nebraska Equity Atlas documents a {strengthAdjective} disparity. {homeownershipClause} Mission: {orgMission}.

NARRATIVE PART B — COMMUNITY DEVELOPMENT NEED
Target population: {targetPopulation}. Community development needs in {serviceArea}: [list the housing, neighborhood revitalization and public service needs the applicant has documented; the Atlas holds no measure of them].

NARRATIVE PART C — PROJECT DESCRIPTION & SCOPE
{orgName} proposes to deploy CDBG funds through the following activities: {currentPrograms}. These activities directly benefit LMI persons and households in {serviceArea}, consistent with CDBG National Objectives and the HUD Consolidated Plan.

NARRATIVE PART D — IMPACT METRICS
Projected outputs: number of LMI households served, housing units improved or created, public facilities upgraded. Performance tracked using HUD required reporting metrics aligned with CDBG consolidated plan goals.`,

  'DOL WIOA': `NARRATIVE PART A — WORKFORCE NEED DOCUMENTATION
Nebraska Equity Atlas data documents a {strengthAdjective} equity gap for {primaryRace} workers (key figure below). WIOA funds are designed to address gaps of this kind for {targetPopulation} in {serviceArea}. LMI context: {lmiPct}.

NARRATIVE PART B — TRAINING & SERVICES PLAN
{orgName} (mission: {orgMission}) will deploy WIOA funds to provide career readiness training, occupational skills training, supportive services, and job placement assistance for {targetPopulation}. Current programs: {currentPrograms}.

NARRATIVE PART C — EMPLOYER PARTNERSHIPS
[Describe the employer partnerships of {orgName} and the sectors it will place graduates in; the Atlas holds no employer-demand data for {serviceArea}.]

NARRATIVE PART D — PERFORMANCE TARGETS
Outcomes aligned with WIOA common performance measures: entered employment rate, employment retention (2nd quarter), median earnings, credential attainment, and measurable skills gains for {targetPopulation}.`,

  'USDA RCDI': `NARRATIVE PART A — RURAL CAPACITY NEED
Capacity needs in {serviceArea}: [describe the capacity gaps the applicant has documented; the Atlas holds no capacity measure]. The Nebraska Equity Atlas documents a {strengthAdjective} equity gap for {primaryRace} residents and {targetPopulation} (key figure below). LMI context: {lmiPct}.

NARRATIVE PART B — ORGANIZATIONAL CAPACITY
{orgName} (mission: {orgMission}) is positioned to serve as a technical assistance intermediary for community-based organizations and local governments in {serviceArea}. Current programs: {currentPrograms}.

NARRATIVE PART C — PROJECT SCOPE & DELIVERABLES
RCDI funds will support organizational assessments, strategic planning, financial management capacity building, and program development for rural CDFIs and CBOs serving {targetPopulation} in {serviceArea}.

NARRATIVE PART D — SUSTAINABILITY
Capacity-building activities will strengthen grantees' long-term ability to access federal and private funding, building a sustainable rural development ecosystem in {serviceArea}.`,

  'ARP': `NARRATIVE PART A — COVID-19 IMPACT DOCUMENTATION
The American Rescue Plan targets communities disproportionately impacted by COVID-19. Nebraska Equity Atlas data documents a {strengthAdjective} equity gap for {primaryRace} residents and {targetPopulation} in {serviceArea} (key figure below); the Atlas holds no COVID-19-specific measure, so pandemic impact must be documented from other sources. LMI context: {lmiPct}.

NARRATIVE PART B — RECOVERY METRICS & EQUITY FOCUS
{orgName} (mission: {orgMission}) will deploy ARP funds to address documented recovery gaps through: {currentPrograms}. Focus: economic recovery for {primaryRace} and low-income households in {serviceArea}.

NARRATIVE PART C — USE OF FUNDS
ARP-eligible expenditure categories: public health, negative economic impacts, services to disproportionately impacted communities, premium pay, and infrastructure. All activities target {targetPopulation} in {serviceArea}.

NARRATIVE PART D — REPORTING & ACCOUNTABILITY
Performance tracked using Treasury ARP reporting requirements: households assisted, jobs created or retained, amounts obligated by expenditure category, and equity outcomes disaggregated by race and income.`,

  'Title I': `NARRATIVE PART A — STUDENT DEMOGRAPHICS & ACHIEVEMENT GAP
Nebraska Equity Atlas education data documents a {strengthAdjective} education equity gap for {primaryRace} students (key figure below). In {serviceArea}, {targetPopulation} may include Title I-eligible students; eligibility is confirmed from school data, not the Atlas. LMI context: {lmiPct}.

NARRATIVE PART B — EVIDENCE-BASED PROGRAM INTERVENTIONS
{orgName} (mission: {orgMission}) will implement Title I-funded evidence-based interventions: {currentPrograms}. These programs target the gap shown above; cite the evidence base for each strategy.

NARRATIVE PART C — SCHOOL IMPROVEMENT STRATEGY
Activities include extended learning time, early literacy intervention, family engagement, educator professional development, and wraparound student support services for {targetPopulation} in {serviceArea}.

NARRATIVE PART D — PERFORMANCE TARGETS
Goals aligned with ESSA accountability requirements: proficiency rates in reading and mathematics, chronic absenteeism reduction, graduation rate improvement, and growth scores for student subgroups including {primaryRace} students.`,
};

// The subject area each program type's narrative template makes claims about (housing cost burden for CDBG, graduation for Title I, ...).
// The strength words ("severe", "substantial") and the key figure cited come only from gaps in these domains, so a template never
// asserts a housing disparity on the strength of an education gap. null = no single subject (ARP, any ticked domain).
const PROGRAM_TYPE_SUBJECT_DOMAINS: Record<string, readonly string[] | null> = {
  'HUD CDBG': ['housing_infrastructure', 'economics'],
  'DOL WIOA': ['workforce_development', 'economics'],
  'USDA RCDI': ['economics', 'housing_infrastructure', 'workforce_development'],
  ARP: null,
  'Title I': ['education'],
};

// ============= All 13 canonical domains ======================================

const ALL_DOMAINS = [
  'education',
  'health',
  'economics',
  'social_justice',
  'civic_engagement',
  'workforce_development',
  'demographics',
  'social_services',
  'housing_infrastructure',
  'criminal_justice',
  'environmental_health',
  'health_insurance',
  'child_family_welfare',
] as const;

type DomainKey = (typeof ALL_DOMAINS)[number];

// Investigated repointing this to lib/canonical/domains.ts's getDomainLabel()
// (the same canonical-module-duplication fix applied to downloads-client.tsx)
// and deliberately did NOT: getDomainLabel() title-cases the raw slug with no
// per-domain override, so it would return "Housing Infrastructure" and "Child
// Family Welfare" for 2 of these 13 keys — losing the "&" and regressing two
// already-correct labels to fix a label-drift risk that doesn't exist here
// (ALL_DOMAINS' 13 slugs were verified against domains_meta.json's own
// taxonomy in the original audit and match exactly, unlike Budget's 'multi'
// vs 'multiracial' key mismatch). Fixing getDomainLabel()'s title-casing to
// special-case "&" domains is a shared-module change affecting every other
// page that calls it, out of scope for a Grant-Builder-only fix.
// Reader labels come from lib/data-guards.ts so the grant builder names a domain exactly like Results and Downloads.
// ALL_DOMAINS keeps the two display merges (housing_infrastructure, civic_engagement); domainLabel() resolves both.
const DOMAIN_LABELS = Object.fromEntries(ALL_DOMAINS.map((d) => [d, domainLabel(d)])) as Record<DomainKey, string>;

// Export Format checkbox labels: the visible text and the checkbox's accessible name are this one string
const EXPORT_FORMAT_LABELS = {
  docx: 'Word Document (.docx)',
  xlsx: 'Excel Data Table (.xlsx)',
  pdf: 'Print View (browser Print to PDF)',
  geojson: 'GeoJSON (mapping)',
} as const;

// All selectable geography types
const GEO_MODES = [
  { key: 'zip', label: 'ZIP / ZCTA' },
  { key: 'city', label: 'City or Place' },
  { key: 'county', label: 'County' },
  { key: 'tract', label: 'Census Tract' },
  { key: 'statewide', label: 'Statewide (Nebraska)' },
  { key: 'qct', label: 'QCT Area' },
] as const;

type GeoMode = (typeof GEO_MODES)[number]['key'];

// ============= Race group key mapping (display label → data key) ==============

const RACE_GROUP_KEY_MAP: Partial<Record<RaceGroup, string>> = RACE_LABEL_TO_KEY;


// ============= Module-level data caches =======================================

const _allRaceByZip = new Map<string, AllRaceZctaRow[]>();
let _equityGapCache: Record<string, number> | null = null;
let _hp2030Cache: Record<string, Hp2030BenchmarkEntry> | null = null;

// 2026-12-20: ZIP-level race data now comes from ONE per-ZIP shard of the Census pipeline
// (public/data/geo_shards/zcta/<zip>.json, all vintages 2015-2024 x all race groups; format and decoder in
// lib/geo-shard.ts) instead of the ten geo_indicators_acs_allrace_zcta_<year>.json files, which data-integrity
// emptied when their five indicators were superseded by race-complete replacements. This component's lookups
// are written against the legacy indicator ids, so the replacements are exposed under those ids (same
// concept, new race-complete values): see ZCTA_SHARD_ID_ALIASES.
const ZCTA_SHARD_ID_ALIASES: Record<string, string> = {
  acs_poverty_rate_v2: 'acs_poverty_rate',
  acs_median_household_income_v2: 'acs_median_household_income',
  acs_unemployment_rate_v2: 'acs_unemployment_rate',
  acs5_b25003_homeownership_rate: 'acs_homeownership_rate',
  acs5_c15002_bachelors_or_higher_rate: 'acs_bachelors_or_higher',
  acs5_b01001_population: 'acs_total_population',
  // ZIP-level uninsured rate by race: replaces geo_indicators_zcta_health_insurance_allrace.json (retired); same concept
  acs5_c27001_uninsured_pct: 'health_insurance.pct_uninsured_zcta',
};

// ============= Geo shards: one loader for every geography level ================
//
// public/data/geo_shards/<level>/<id>.json holds every published indicator of one geography (state, county, place, zcta, tract;
// format and decoder in lib/geo-shard.ts). Section A's ZIP lookups, Top Equity Gaps at every level, and the Nebraska State
// Average (the state shard's all-races row) all read the same decoded rows through this one cached fetch.

type ShardLevel = 'state' | 'county' | 'place' | 'zcta' | 'tract';

// Every geography's shard may be split into a core and per-domain parts (lib/geo-shard.ts loadGeoRowsDetailed; the manifest is geo_shards/<level>-parts.json,
// 404 = not split). A part that fails to load is UNAVAILABLE, never "no data": it is reported next to the rows so the page can say figures could not be loaded.
interface GeoLoad { rows: DecodedRow[]; unavailable: string[] }
type StateLoad = GeoLoad;
const _geoLoadCache = new Map<string, Promise<GeoLoad>>();

// ONE fetcher for the page: lib/geo-shard.ts caches each level's manifest per fetcher, so a new function per call would re-ask for it every time.
const timedShardFetcher = ((url: string) => fetchData(url, { signal: AbortSignal.timeout(20000) })) as unknown as ShardFetcher;

// Every part is loaded (no `domains` filter): this page's domain spellings are its own, and a part skipped by a spelling mismatch would read as no data.
// A 404 on the core means the Atlas has no shard for that geography (no rows, nothing unavailable); any other core failure is unavailable ('core').
function fetchGeoRowsDetailed(level: ShardLevel, id: string): Promise<GeoLoad> {
  const key = `${level}:${id}`;
  let pending = _geoLoadCache.get(key);
  if (!pending) {
    pending = loadGeoRowsDetailed(timedShardFetcher, level, id, { allowMissingCore: true })
      .catch((): GeoLoad => ({ rows: [], unavailable: ['core'] }));
    _geoLoadCache.set(key, pending);
    // an incomplete result (no rows, or a part missing) is not cached: the next Build retries it
    void pending.then((r) => { if (r.rows.length === 0 || r.unavailable.length > 0) _geoLoadCache.delete(key); });
  }
  return pending;
}

/** Nebraska's rows (the state shard is geography 31) */
function fetchStateRowsDetailed(): Promise<StateLoad> {
  return fetchGeoRowsDetailed('state', '31');
}

/** the issue line for a state load that is incomplete, or null */
function stateUnavailableText(load: StateLoad): string | null {
  if (load.unavailable.length === 0 && load.rows.length > 0) return null;
  if (load.rows.length === 0 || load.unavailable.includes('core')) return 'the Nebraska statewide figures file could not be loaded';
  return `part of the Nebraska statewide figures could not be loaded (${load.unavailable.join(', ')}), so those topics are unavailable, not empty`;
}

/** the issue line for a local geography whose shard loaded but whose parts did not (an empty load has its own wording), or null */
function geoPartsUnavailableText(load: GeoLoad, label: string): string | null {
  if (load.rows.length === 0 || load.unavailable.length === 0) return null;
  if (load.unavailable.includes('core')) return `the ${label} figures file could not be loaded`;
  return `part of the ${label} figures could not be loaded (${load.unavailable.join(', ')}), so those topics are unavailable, not empty`;
}

function fetchShardRows(level: ShardLevel, id: string): Promise<DecodedRow[]> {
  return fetchGeoRowsDetailed(level, id).then((r) => r.rows);
}

let _registryPromise: Promise<Registry | null> | null = null;
/** the indicator registry (labels, sources, vintages, race basis, direction, comparability); null when it cannot be loaded */
function loadRegistryOnce(): Promise<Registry | null> {
  if (!_registryPromise) {
    _registryPromise = loadIndicatorRegistry().catch(() => {
      _registryPromise = null;
      return null;
    });
  }
  return _registryPromise;
}

interface LocalGeo {
  level: ShardLevel;
  id: string;
  scope: GapScope;
}

/** Gaps for one geography straight from its shard (ranked later by rankedUniqueGaps). When the registry or the shard cannot be loaded the reason is pushed to `issues`. */
async function getShardGaps(
  geo: LocalGeo,
  domains: string[],
  primaryRaceKey: string | null,
  comparisonRaceKey: string | null,
  issues?: string[],
): Promise<EquityGapItem[]> {
  if (primaryRaceKey == null || comparisonRaceKey == null) return [];
  const registry = await loadRegistryOnce();
  if (!registry) {
    issues?.push('the indicator registry could not be loaded');
    return [];
  }
  // a state geography IS the state shard; any other level also needs it as the Nebraska State Average
  const stateLoad = await fetchStateRowsDetailed();
  const localLoad = geo.level === 'state' ? stateLoad : await fetchGeoRowsDetailed(geo.level, geo.id);
  const rows = localLoad.rows;
  const stateRows = geo.level === 'state' ? [] as DecodedRow[] : stateLoad.rows;
  const stateIssue = stateUnavailableText(stateLoad);
  if (geo.level === 'state') {
    if (stateIssue) issues?.push(stateIssue);
  } else if (rows.length === 0) {
    issues?.push(`no ${geo.scope} figures file could be loaded`);
    if (stateIssue) issues?.push(stateIssue);
  } else {
    // a part of this geography's own shard that failed: its topics are unavailable, never "no gap"
    const localIssue = geoPartsUnavailableText(localLoad, geo.scope);
    if (localIssue) issues?.push(localIssue);
    if (stateIssue) issues?.push(stateIssue.replace('statewide figures file', 'State Average file'));
  }
  return buildShardGaps({
    rows,
    referenceRows: stateRows,
    domains,
    domainOf: normalizeDataDomain,
    primaryRaceKey,
    comparisonRaceKey,
    registry,
    scope: geo.scope,
  });
}

/**
 * The race x year evidence of the geography being built (lib/grant-builder-race-year.ts): EVERY race group and EVERY period its shard
 * holds, as a value or a flagged reason, for every indicator the registry has not retired. The ranked gaps above compare two groups in
 * one year; this is everything else. The statewide matrix is read too, for the gaps that fell back to a statewide figure.
 */
async function getRaceYearEvidence(geo: LocalGeo | null, domains: string[], ticked: readonly string[]): Promise<RaceYearEvidence> {
  const registry = await loadRegistryOnce();
  if (!registry) return { local: [], statewide: [], loadFailure: 'the indicator registry could not be loaded' };
  const stateLoad = await fetchStateRowsDetailed();
  const stateRows = stateLoad.rows;
  const base = { domains, domainOf: normalizeDataDomain, registry, ticked };
  const statewide = buildRaceYearMatrix({ ...base, rows: stateRows, scope: 'statewide' });
  const stateFailure = stateUnavailableText(stateLoad) ?? undefined;
  if (!geo || geo.level === 'state') return { local: statewide, statewide, loadFailure: stateFailure };
  const localLoad = await fetchGeoRowsDetailed(geo.level, geo.id);
  const rows = localLoad.rows;
  const local = buildRaceYearMatrix({ ...base, rows, referenceRows: stateRows, scope: geo.scope });
  const label = geo.scope === 'zip' ? 'ZIP code' : geo.scope;
  const failure = rows.length === 0
    ? `the ${label} figures file could not be loaded`
    : [geoPartsUnavailableText(localLoad, label), stateFailure].filter((t): t is string => !!t).join('; ') || undefined;
  return { local, statewide, loadFailure: failure };
}

/** Statewide figures: the state shard first (registry labels, newest vintages), then the legacy statewide sources for what the shard lacks. */
async function getStatewideGaps(
  homeStats: HomeStats | undefined,
  data: IndicatorRow[],
  domains: string[],
  primaryRaceKey: string | null,
  comparisonRaceKey: string | null,
  issues?: string[],
): Promise<EquityGapItem[]> {
  const fromShard = await getShardGaps({ level: 'state', id: '31', scope: 'statewide' }, domains, primaryRaceKey, comparisonRaceKey, issues);
  const fromHomeStats = homeStats ? getDomainStats(homeStats, domains, primaryRaceKey, comparisonRaceKey) : [];
  const fromCanonical = getCanonicalDomainStats(data, domains, primaryRaceKey, comparisonRaceKey);
  const fromJustice = getJusticeGaps(await fetchJusticeData(), domains, primaryRaceKey, comparisonRaceKey);
  return [...fromShard, ...fromHomeStats, ...fromCanonical, ...fromJustice];
}

/** Local figures, plus statewide ones only for the domains where the geography has none (so a mix is never hidden: see geoScopeNotice). */
function withStatewideFallback(local: EquityGapItem[], statewide: EquityGapItem[]): EquityGapItem[] {
  return fillMissingDomains(local, statewide, normalizeDataDomain);
}

async function fetchAllRace(zip: string): Promise<AllRaceZctaRow[]> {
  const cached = _allRaceByZip.get(zip);
  if (cached) return cached;
  try {
    const decoded = await fetchShardRows('zcta', zip);
    const rows: AllRaceZctaRow[] = [];
    for (const r of decoded) {
      // the one number a page may show: null for a suppressed cell (any reason), a 0 share with a wide margin, or CV > 0.40
      if (publishedValue(r as never, (r as { unit?: string }).unit) == null) continue;
      const aliased = ZCTA_SHARD_ID_ALIASES[r.indicator_id];
      // keep the legacy-id indicators this component looks up by id, plus every published percent indicator
      // (they feed Top Equity Gaps); raw counts/medians under other ids are not rate-comparable
      if (!aliased && r.unit !== 'percent' && r.unit !== 'percent_0_100') continue;
      rows.push({
        indicator_id: aliased ?? r.indicator_id,
        domain: r.domain ?? '',
        geography_id: zip,
        geography_name: `ZCTA5 ${zip}`,
        race_group: r.race_group,
        value: r.value,
        year: Number(r.year),
        source: r.source_file ?? '',
        registry_id: r.indicator_id,
        moe: typeof (r as { moe?: unknown }).moe === 'number' ? (r as { moe: number }).moe : null,
        unit: (r as { unit?: string }).unit,
      });
    }
    // callers rely on ASCENDING year order ("last row wins" = most recent year): never depend on shard row order
    rows.sort((a, b) => a.year - b.year);
    _allRaceByZip.set(zip, rows);
    return rows;
  } catch {
    return [];
  }
}

/**
 * ZIP -> Black population concentration percentile (0-100) from zcta_black_population_concentration.json (stat-disparity). Descriptive geography only:
 * where Black residents live, never a disparity or need score. null / absent / 0 means no estimate (0 = no Black residents estimated).
 */
async function fetchEquityGapByZcta(): Promise<Record<string, number>> {
  if (_equityGapCache) return _equityGapCache;
  try {
    const res = await fetchData('/data/zcta_black_population_concentration.json', {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return {};
    const raw = (await res.json()) as { zctas?: Record<string, { percentile: number | null }> };
    const out: Record<string, number> = {};
    for (const [zip, v] of Object.entries(raw.zctas ?? {})) if (v && typeof v.percentile === 'number' && Number.isFinite(v.percentile)) out[zip] = v.percentile;
    _equityGapCache = out;
    return _equityGapCache;
  } catch {
    return {};
  }
}

async function fetchHp2030(): Promise<Record<string, Hp2030BenchmarkEntry>> {
  if (_hp2030Cache) return _hp2030Cache;
  try {
    const res = await fetchData('/data/hp2030_benchmarks.json', {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return {};
    const raw = (await res.json()) as Record<string, unknown>;
    const result: Record<string, Hp2030BenchmarkEntry> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (k !== '_meta') result[k] = v as Hp2030BenchmarkEntry;
    }
    _hp2030Cache = result;
    return _hp2030Cache;
  } catch {
    return {};
  }
}

// ============= ZCTA centroid lookup, for a real-geometry GeoJSON export ========
// Reuses the ZCTA boundary file's own CENTLON/CENTLAT fields (the same
// centroid-per-row convention downloads-client.tsx already uses for its county
// GeoJSON export) instead of writing `geometry: null` for every feature.

let _zctaCentroidCache: Record<string, [number, number]> | null = null;

async function fetchZctaCentroids(): Promise<Record<string, [number, number]>> {
  if (_zctaCentroidCache) return _zctaCentroidCache;
  try {
    const res = await fetchData('/data/nebraska-zips.geojson', {
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return {};
    const geo = (await res.json()) as {
      features: { properties: { ZCTA5?: string; CENTLON?: string; CENTLAT?: string } }[];
    };
    const centroids: Record<string, [number, number]> = {};
    for (const f of geo.features ?? []) {
      const zcta = f.properties?.ZCTA5;
      const lon = f.properties?.CENTLON != null ? parseFloat(f.properties.CENTLON) : NaN;
      const lat = f.properties?.CENTLAT != null ? parseFloat(f.properties.CENTLAT) : NaN;
      if (zcta && !isNaN(lon) && !isNaN(lat)) centroids[zcta] = [lon, lat];
    }
    _zctaCentroidCache = centroids;
    return centroids;
  } catch {
    return {};
  }
}

// ============= ZCTA health insurance allrace (GB-05) =========================

// The legacy geo_indicators_zcta_health_insurance_allrace.json is retired (data-integrity). Its ZIP-level uninsured
// rate by race now comes from the ZIP shard (acs5_c27001_uninsured_pct, aliased to the legacy id in
// ZCTA_SHARD_ID_ALIASES and returned by fetchAllRace), so there is nothing separate to fetch.
async function fetchZctaHealthIns(): Promise<AllRaceZctaRow[]> {
  return [];
}

// Two of hp2030_benchmarks.json's 20 entries are dollar-denominated (median
// household income, median home value), not percentages -- confirmed via
// hp2030_benchmarks.json's own target values (77418, 229300; every other
// entry's target is a plausible percent, 1-94.3). Both rendering sites below
// used to suffix every benchmark's target and current value with "%"
// unconditionally, so these two displayed as nonsense like "≥ 77418%" and
// "35958.0%" -- caught live while building a needs statement for ZIP 68102.
// benchmark_type ('hp2030' vs 'evidence_based') describes the source, not the
// unit, so it can't disambiguate this; keyed on the two dollar entries' own
// HP2030 keys instead, same approach inferZctaUnit() already uses nearby.
const HP2030_DOLLAR_KEYS = new Set([
  'economics.median_household_income_2023',
  'economics.acs_ne_median_home_value_black_vs_white_2023',
]);

function formatHp2030Value(key: string, value: number): string {
  if (HP2030_DOLLAR_KEYS.has(key)) return `$${Math.round(value).toLocaleString()}`;
  return `${value.toFixed(1)}%`;
}

// HP2030 indicator alias map: maps HP2030 benchmark keys to ZCTA indicator IDs
const HP2030_INDICATOR_ALIASES: Record<string, string> = {
  'economics.homeownership_2023': 'acs_homeownership_rate',
  'economics.median_household_income_2023': 'acs_median_household_income',
  'health.acs_ne_uninsured_black_vs_white_nh_2023': 'health_insurance.pct_uninsured_zcta',
};

// ============= QCT static lookup (GB-04) =====================================

interface QctCrosswalkEntry {
  geography_id: string;
  county_fips: string;
  is_qct: boolean;
  county_name: string;
}

let _qctCrosswalkCache: QctCrosswalkEntry[] | null = null;

async function fetchQctCrosswalk(): Promise<QctCrosswalkEntry[]> {
  if (_qctCrosswalkCache) return _qctCrosswalkCache;
  try {
    const res = await fetchData('/data/geo_qct_crosswalk.json', { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return [];
    _qctCrosswalkCache = (await res.json()) as QctCrosswalkEntry[];
    return _qctCrosswalkCache;
  } catch {
    return [];
  }
}

// Unit inference for ZCTA-level indicators only. Deliberately NOT lib/canonical/
// units.ts's shared inferUnit() — checked it against this file's actual 6
// indicator_ids (acs_poverty_rate, acs_median_household_income,
// acs_unemployment_rate, acs_homeownership_rate, acs_bachelors_or_higher,
// acs_total_population) and it would mis-classify 5 of 6 as 'count', because
// its percent-detection relies on a "measure" code prefix (p.../pct_.../
// race_p_...) that AllRaceZctaRow doesn't carry at all — only indicator_id.
// This was previously a hardcoded 'rate' literal for every indicator
// regardless of whether it's actually a percentage, a dollar amount, or a
// population count.
function inferZctaUnit(indicatorId: string): string {
  if (indicatorId.includes('income')) return 'usd';
  if (indicatorId.includes('population')) return 'count';
  return 'percent_0_100'; // poverty_rate, unemployment_rate, homeownership_rate, bachelors_or_higher
}

// Retained (exported, covered by __tests__/grant-builder-guards.test.ts) as the legacy single-file ZIP calculation; handleBuild() now
// builds ZIP gaps with getShardGaps() (registry-driven, every domain, State Average from the state shard).
export function getZctaGaps(
  rows: AllRaceZctaRow[],
  zip: string,
  domains: string[],
  primaryRaceKey: string | null = 'black',
  comparisonRaceKey: string | null = 'white',
): EquityGapItem[] {
  // Null means derivePrimaryComparisonRaceKeys() found no valid comparison
  // race (the only selected race is the reference group itself) -- never
  // fabricate a self-comparison; an empty result lets the caller's
  // insufficient_data path fire honestly instead. primaryRaceKey null means
  // no Target Population checkbox is selected at all -- see that function's
  // comment; same honesty guard applies.
  if (primaryRaceKey == null || comparisonRaceKey == null) return [];
  // Normalized via normalizeDataDomain(): this file's acs_homeownership_rate
  // has domain 'housing', never 'housing_infrastructure' (ALL_DOMAINS' key)
  // -- without this, homeownership could never appear in Top Equity Gaps
  // for any domain selection at all, confirmed during the completeness audit.
  const zipRows = rows.filter((r) => r.geography_id === zip && domains.includes(normalizeDataDomain(r.domain)));
  const byIndicator = new Map<
    string,
    { target?: number; comparison?: number; targetYear?: number; comparisonYear?: number; domain: string; unit?: string; targetMoe?: number | null; comparisonMoe?: number | null }
  >();
  for (const row of zipRows) {
    if (!byIndicator.has(row.indicator_id)) {
      // Store the normalized domain so EquityGapItem.domain (shown in the
      // XLSX export's Domain column and the GeoJSON export) reads
      // 'housing_infrastructure' rather than the data file's raw 'housing'.
      byIndicator.set(row.indicator_id, { domain: normalizeDataDomain(row.domain) });
    }
    const entry = byIndicator.get(row.indicator_id)!;
    // fetchAllRace() returns this ZIP's rows sorted by ascending year (it sorts
    // explicitly), so this unconditional overwrite already behaves as "most
    // recent available year wins" for the VALUE -- but nothing previously
    // recorded which year actually won, so the vintage label below was a
    // hardcoded 'ACS 2023' regardless. Confirmed live (ZIP 68508, White vs
    // Hispanic/Latino Poverty Rate): the displayed 44.7%/51.4% values are
    // 2024 data (ZIP shard, vintage 2024), not 2023 --
    // tracking the year each side's value came from fixes the citation to
    // match what was actually used.
    if (row.unit && !entry.unit) entry.unit = row.unit;
    if (row.race_group === primaryRaceKey && row.value != null) {
      entry.target = row.value;
      entry.targetMoe = row.moe ?? null;
      entry.targetYear = row.year;
    }
    if (row.race_group === comparisonRaceKey && row.value != null) {
      entry.comparison = row.value;
      entry.comparisonMoe = row.moe ?? null;
      entry.comparisonYear = row.year;
    }
  }
  const result: EquityGapItem[] = [];
  for (const [id, entry] of byIndicator) {
    if (entry.target == null || entry.comparison == null || entry.comparison === 0) continue;
    // Exclude raw counts (acs_total_population): a headcount ratio between
    // two race groups answers "how many more of X than Y live here", not
    // "what rate does X experience" -- it's not an equity gap and shouldn't
    // be ranked alongside real rates. Found live (Round C audit): at ZIP
    // 68102, White vs Black, "Total Population — 3.68x" was ranked the #1
    // Top Equity Gap, above real disparities like Homeownership (2.62x) and
    // Uninsured (0.55x). inferZctaUnit() already classifies this indicator
    // as unit 'count' (used today only for display formatting) -- reusing
    // that same classification to exclude it from the ranking here too,
    // rather than inventing a second, separate indicator list.
    if (inferZctaUnit(id) === 'count') continue;
    // safeRateRatio: null for a suppressed/unpublishable side, a zero reference or mixed units, never Infinity/NaN
    // the row's own unit goes straight to the guards (lib/data-guards.ts canonicalUnit treats 'percent' and 'percent_0_100' as one);
    // rows with no unit (legacy) fall back to this file's inference
    const ratioUnit = entry.unit ?? inferZctaUnit(id);
    const rr = safeRateRatio({ value: entry.target, unit: ratioUnit, moe: entry.targetMoe }, { value: entry.comparison, unit: ratioUnit, moe: entry.comparisonMoe }, { unit: ratioUnit });
    if (rr == null || rr <= 1 / 20 || rr >= 20) continue;
    // Was a hardcoded 'ACS 2023' regardless of which year's row actually won
    // above -- see that assignment's comment. These are ACS5 rolling 5-year
    // estimates (the same convention CANONICAL_SAFE_INDICATORS' own vintage
    // strings already use, e.g. 'ACS 2020-2024' for a row whose `year` is
    // 2024), so the window is derived from whichever side's year is more
    // recent, matching "most recent year wins" for the value itself.
    const vintageYear = Math.max(entry.targetYear ?? 0, entry.comparisonYear ?? 0);
    const vintage = vintageYear > 0 ? `ACS ${vintageYear - 4}–${vintageYear}` : 'ACS 2019–2023';
    result.push({
      indicator_id: id,
      // This cleanup chain only ever saw acs_*/bls_*-style ids before the
      // Fix 5 above started passing the health-insurance file's rows
      // through -- its one indicator_id, 'health_insurance.pct_uninsured_zcta',
      // is domain-prefixed with a literal '.' rather than source-prefixed with
      // '_', and 'pct' isn't expanded anywhere else in this chain, so it fell
      // through as the literal id title-cased: "Health Insurance.Pct Uninsured
      // Zcta". Mapped to the same plain-English label home_stats.json's own
      // health.uninsured headline indicator already uses for the same concept.
      label: (id === 'health_insurance.pct_uninsured_zcta' ? 'uninsured_rate' : id)
        .replace(/^(acs|bls|nde|cdc|hud|fbi|hrsa|dol)_/, '')
        .replace(/_ne_|_black_vs_white_nh_|_black_vs_white_|_black_vs_white|_black_/g, ' ')
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim(),
      domain: entry.domain,
      black: entry.target,
      white: entry.comparison,
      rate_ratio: rr,
      unit: inferZctaUnit(id),
      vintage,
      scope: 'zip',
    });
  }
  return result
    .sort((a, b) => gapMagnitude(b.rate_ratio) - gapMagnitude(a.rate_ratio))
    .slice(0, 8);
}

// ============= getCountyGaps (DEM005 only — see County branch comment) ========
//
// Deliberately narrow. Full history: getCountyGaps() was built once already
// against all of DEM001-005, then removed (commit c179d8a) after live
// verification showed DEM002 had values outside a 0-100 share range and
// DEM004 clustered near 0.5 regardless of race — neither looked like a real
// rate. pipeline-audit later resolved the data dictionary: DEM001
// (Population Share), DEM002 (Population Growth 2010-2020 — explains the
// out-of-range values, which are legitimate growth percentages, not a bug),
// and DEM003 (Median Age) are confirmed real; DEM004 (Foreign-Born Rate by
// Race) remains a confirmed, unresolved computation bug. This round's own
// instructions are explicit that DEM001-003 are a framing decision, not a
// quick wire-in: a "rate ratio" between two race groups means something
// different for a disparity rate (poverty, unemployment) than it does for a
// Population Share or a Median Age, and presenting the latter with the same
// narrative-strength language ("severe disparity") as the former would be
// misleading in a document meant for a real grant application. Only DEM005
// (Linguistic Isolation — a genuine rate, 0-1 scale, one row per county per
// race group) is wired in here; DEM001-003 are left out on purpose, DEM004
// stays excluded as broken.
//
// Unit note: canonical_extended_allrace.json stores DEM005 as a 0-1 fraction
// (e.g. 0.0173 = 1.73%), unlike home_stats.json's 0-100 scale. Multiplied by
// 100 below so the exported black/white raw values land on the same scale as
// every other EquityGapItem in the XLSX/GeoJSON exports — rate_ratio itself
// is scale-invariant, so this changes nothing already on screen, only the
// raw per-race numbers in those exports.
//
// 'ne_state_avg' note: this file has exactly one 'All races' row total, at
// geography_id='NE' (statewide) — no county carries its own 'All races'
// baseline. getZctaGaps() above has the identical limitation at the ZIP
// level (no 'ne_state_avg' row in that file either) and already returns []
// for that case rather than inventing a cross-geography baseline; this
// mirrors that exact precedent instead of making a new judgment call.
function getCountyGaps(
  rows: IndicatorRow[],
  fips: string,
  domains: string[],
  primaryRaceKey: string | null,
  comparisonRaceKey: string | null,
): EquityGapItem[] {
  if (primaryRaceKey == null || comparisonRaceKey == null) return [];
  if (!domains.includes(normalizeDataDomain('demographics'))) return [];

  const countyRows = rows.filter((r) => r.indicator_id === 'DEM005' && r.geography_id === fips);
  if (countyRows.length === 0) return [];

  let target: number | undefined;
  let comparison: number | undefined;
  for (const row of countyRows) {
    if (row.value == null) continue;
    const slug = raceSlug({ group: row.race_group });
    if (slug === primaryRaceKey) target = row.value;
    if (slug === comparisonRaceKey) comparison = row.value;
  }
  if (target == null || comparison == null || comparison === 0) return [];
  const rr = legacyGapRatio(target, comparison);
  if (rr == null) return [];

  return [
    {
      indicator_id: 'DEM005',
      label: 'Linguistic Isolation',
      domain: 'demographics',
      black: target * 100,
      white: comparison * 100,
      rate_ratio: rr,
      unit: 'percent_0_100',
      vintage: 'ACS 2019–2023',
      scope: 'county',
    },
  ];
}

// ============= County/City supplemental data (schema-normalized across 13 ====
// source files with inconsistent geo_type/race-label encodings) ===============
//
// "Wire all data for use" (explicit 2026-12-18 decision): canonical_extended_
// allrace.json has real county-level rows for only 5 demographics indicators
// (DEM001-005), and getCountyGaps() above only wires DEM005 of those — every
// other domain at County/City scope has always silently fallen back to
// statewide averages (the single biggest full-data-access gap this session's
// own live audit found). Meanwhile public/data/ has ~70 separate
// geo_indicators_*.json files, many with real, race-disaggregated county data
// — several covering all 93 NE counties, not just Douglas/Lancaster/Sarpy —
// plus Lincoln/Omaha city rows in a subset of the same files. Never wired in
// because each file uses its own geo_type encoding (numeric '1'-'7', zero-
// padded '01'-'07', or literal 'state'/'county'), its own race-label field
// (race_group / raceth / raceth_label), and many single-row-per-geo or
// composition-share indicators mixed in alongside real per-race rates.
//
// Methodology (data-architecture-and-engineering: automated data-quality
// screens over manual one-by-one curation, since the candidate pool is ~170
// indicators across these files — far past what hand-curation like
// CANONICAL_SAFE_INDICATORS did at state level): every geo_indicators_*.json
// file was profiled programmatically for (a) real county/city-level,
// non-empty, race-disaggregated rows at all, (b) a composition-share check
// (sum of non-aggregate race values per geo+year clustering near 100,
// excluded — same framing issue as the state-level composition shares), (c)
// a raw-count/already-a-ratio/relative-to-white-gap check by name pattern,
// (d) a plausible value range for a 0-100 percent, a 0-1 fraction (same
// convention DEM005 already uses — rate_ratio is scale-invariant, so this
// only affects the raw black/white display values below, scaled *100 at read
// time), or a dollar amount, excluding anything outside those shapes as
// "needs manual review" rather than guessing, and (e) a same-file and
// cross-file duplicate-signature check (multiple indicator_ids sharing an
// identical row-count/min/max/avgSum — confirmed real, not coincidence, e.g.
// education_allrace_v2.json's expulsion/suspension/arrest cluster all
// literally shared the same 6 values, and "Neighborhood Poverty" was
// byte-identical under two different indicator_ids in two different files).
// Of ~170 candidates, 46 survived across 11 files; the rest were excluded,
// (2 more dropped after live verification turned up implausible values —
// see the comment above COUNTY_CITY_SAFE_INDICATORS's closing bracket),
// not guessed into shape. DEM001 (composition-share framing, already
// deferred by getCountyGaps()'s own comment above) and DEM004 (confirmed
// broken computation, same comment) are excluded here too, for the identical
// already-settled reasons, even though this new source file also carries
// them. DEM003 (Median Age) — previously deferred alongside DEM001/002 as
// part of that same single "framing decision, not a quick wire-in" call, but
// with no composition-share or computation defect of its own — is resolved
// SAFE here, per this round's explicit mandate to finish what was left open.
// DEM005 is excluded from this new pool since getCountyGaps() already wires
// it from its original source file.
const COUNTY_CITY_SOURCE_FILES = [
  'geo_indicators_county_allrace.json',
  'geo_indicators_demographics_canonical.json',
  'geo_indicators_economics_commute_disability.json',
  'geo_indicators_economics__full_coverage.json',
  'geo_indicators_economics__income_allrace.json',
  'geo_indicators_economics__wages_$15_hr.json',
  'geo_indicators_environmental_health.json',
  'geo_indicators_health_chronic_allrace.json',
  'geo_indicators_social_services_allrace.json',
  'geo_indicators_workforce_allrace.json',
] as const;

interface CountyCitySourceRow {
  indicator_id?: string;
  domain?: string;
  geo_type?: string | number;
  geo_id?: string;
  geo_code_long?: string | number;
  GEO_NAME?: string;
  geography_name?: string;
  raceth?: string;
  raceth_label?: string;
  race_label?: string;
  race_group?: string;
  value?: number | string | null;
  year?: number | string;
}

const COUNTY_CITY_SAFE_INDICATORS: {
  id: string;
  file: (typeof COUNTY_CITY_SOURCE_FILES)[number];
  label: string;
  domain: string;
  unit: 'usd' | 'percent_0_100' | 'percent_0_100_fraction';
}[] = [
  { id: 'algebra1_enrollment', file: 'geo_indicators_county_allrace.json', label: 'Algebra I Enrollment', domain: 'education', unit: 'percent_0_100' },
  { id: 'algebra2_enrollment', file: 'geo_indicators_county_allrace.json', label: 'Algebra II Enrollment', domain: 'education', unit: 'percent_0_100' },
  { id: 'ap_enrollment', file: 'geo_indicators_county_allrace.json', label: 'AP Enrollment', domain: 'education', unit: 'percent_0_100' },
  { id: 'biology_enrollment', file: 'geo_indicators_county_allrace.json', label: 'Biology Enrollment', domain: 'education', unit: 'percent_0_100' },
  { id: 'calculus_enrollment', file: 'geo_indicators_county_allrace.json', label: 'Calculus Enrollment', domain: 'education', unit: 'percent_0_100' },
  { id: 'chemistry_enrollment', file: 'geo_indicators_county_allrace.json', label: 'Chemistry Enrollment', domain: 'education', unit: 'percent_0_100' },
  { id: 'computer_science_enrollment', file: 'geo_indicators_county_allrace.json', label: 'Computer Science Enrollment', domain: 'education', unit: 'percent_0_100' },
  { id: 'dual_enrollment', file: 'geo_indicators_county_allrace.json', label: 'Dual Enrollment', domain: 'education', unit: 'percent_0_100' },
  { id: 'expulsion_rate', file: 'geo_indicators_county_allrace.json', label: 'Expulsion Rate', domain: 'education', unit: 'percent_0_100' },
  { id: 'geometry_enrollment', file: 'geo_indicators_county_allrace.json', label: 'Geometry Enrollment', domain: 'education', unit: 'percent_0_100' },
  { id: 'grade_retention', file: 'geo_indicators_county_allrace.json', label: 'Grade Retention', domain: 'education', unit: 'percent_0_100' },
  { id: 'iss_suspension', file: 'geo_indicators_county_allrace.json', label: 'In-School Suspension', domain: 'education', unit: 'percent_0_100' },
  { id: 'law_referral', file: 'geo_indicators_county_allrace.json', label: 'Law Referral', domain: 'education', unit: 'percent_0_100' },
  { id: 'oos_suspension_1', file: 'geo_indicators_county_allrace.json', label: 'Out-of-School Suspension (Single)', domain: 'education', unit: 'percent_0_100' },
  { id: 'oos_suspension_multiple', file: 'geo_indicators_county_allrace.json', label: 'Out-of-School Suspension (Multiple)', domain: 'education', unit: 'percent_0_100' },
  { id: 'physics_enrollment', file: 'geo_indicators_county_allrace.json', label: 'Physics Enrollment', domain: 'education', unit: 'percent_0_100' },
  { id: 'restraint_seclusion', file: 'geo_indicators_county_allrace.json', label: 'Restraint Seclusion', domain: 'education', unit: 'percent_0_100_fraction' },
  { id: 'sat_act', file: 'geo_indicators_county_allrace.json', label: 'SAT/ACT', domain: 'education', unit: 'percent_0_100' },
  { id: 'school_arrest', file: 'geo_indicators_county_allrace.json', label: 'School Arrest', domain: 'education', unit: 'percent_0_100' },
  // specialed_oos_suspension retired: the registry superseded it by education.specialed_oss_suspension, and the legacy county file no longer carries the old id.
  // The keeper lives only in geo_indicators_education_r1_allrace.json (raceth codes, no geo shard), so it is not wired here yet: see the Release 1 gate note.
  { id: 'nea_economics_poverty', file: 'geo_indicators_economics__full_coverage.json', label: 'Poverty', domain: 'economics', unit: 'percent_0_100_fraction' },
  { id: 'nea_economics_neighborhood_poverty', file: 'geo_indicators_economics__full_coverage.json', label: 'Neighborhood Poverty', domain: 'economics', unit: 'percent_0_100_fraction' },
  { id: 'nea_economics_school_poverty', file: 'geo_indicators_economics__full_coverage.json', label: 'School Poverty', domain: 'economics', unit: 'percent_0_100_fraction' },
  { id: 'qwi_monthly_earnings_2024', file: 'geo_indicators_economics__income_allrace.json', label: 'Monthly Earnings by Race (QWI)', domain: 'economics', unit: 'usd' },
  { id: 'nea_air_pollution_20230309', file: 'geo_indicators_environmental_health.json', label: 'Air Pollution', domain: 'environmental_health', unit: 'percent_0_100' },
  { id: 'nea_tree_canopy_20250730', file: 'geo_indicators_environmental_health.json', label: 'Urban Tree Canopy', domain: 'environmental_health', unit: 'percent_0_100_fraction' },
  { id: 'uninsured_rate', file: 'geo_indicators_health_chronic_allrace.json', label: 'Uninsured Rate (Chronic Disease Survey)', domain: 'health', unit: 'percent_0_100_fraction' },
  // health.uninsured_rate (geo_indicators_health_insurance_allrace.json) retired: superseded by the registry's acs5_c27001_uninsured_* ids
  { id: 'SS002', file: 'geo_indicators_social_services_allrace.json', label: 'Child Poverty Rate', domain: 'social_services', unit: 'percent_0_100_fraction' },
  { id: 'SS003', file: 'geo_indicators_social_services_allrace.json', label: 'SNAP Participation Rate', domain: 'social_services', unit: 'percent_0_100_fraction' },
  { id: 'SS006', file: 'geo_indicators_social_services_allrace.json', label: 'Disability Rate', domain: 'social_services', unit: 'percent_0_100_fraction' },
  { id: 'WF004', file: 'geo_indicators_workforce_allrace.json', label: 'Median Earnings (Full-Time Workers)', domain: 'workforce', unit: 'usd' },
  // Dropped after live verification (a standalone script computing real
  // rate ratios against this data before any UI testing) turned up two
  // indicators the automated triage couldn't catch from value ranges alone:
  // nea_economics_quarterly_earnings_qwi showed a 10x White-vs-Black
  // quarterly-earnings gap at Douglas County (White $242,821 vs Black
  // $23,544) -- far beyond any plausible real disparity, a likely
  // aggregation/outlier problem in that source file. nea_wages_median_20221021
  // showed a $22 "median wage" at the Omaha city level (its Douglas County
  // row was a plausible $19-25/hr), an internal inconsistency between the
  // file's county- and city-level rows for the same indicator. Both
  // excluded rather than wired in with implausible numbers.
];

// geo_code_long formats vary by file ("3131001", "31001", "4000000031001000")
// but a valid 5-digit NE county FIPS (odd, 31001-31185) always appears as a
// contiguous substring in every variant observed — robust across all 13
// source files without needing a per-file parser.
const VALID_NE_COUNTY_FIPS = new Set(
  Array.from({ length: 93 }, (_, i) => '31' + String(i * 2 + 1).padStart(3, '0')),
);

function extractCountyFipsFromRow(row: CountyCitySourceRow): string | null {
  const s = String(row.geo_code_long ?? row.geo_id ?? '');
  // A sliding window over every 5-char substring, not a non-overlapping
  // regex match -- confirmed live bug during verification: '3131001'
  // (geo_indicators_county_allrace.json's own encoding for Adams County)
  // has its only valid FIPS "31001" embedded starting at index 2, but
  // `s.match(/31\d{3}/g)` greedily consumes chars 0-4 as "31310" first (not
  // a valid FIPS, rejected) and never backtracks to find "31001" underneath
  // it, returning null for every row in this file -- the single largest
  // source file (29 of 48 indicators). This scan finds it regardless of
  // which 5-char window the real code falls in.
  for (let i = 0; i <= s.length - 5; i++) {
    const candidate = s.slice(i, i + 5);
    if (VALID_NE_COUNTY_FIPS.has(candidate)) return candidate;
  }
  return null;
}

function extractCityKeyFromRow(row: CountyCitySourceRow): 'lincoln' | 'omaha' | null {
  const gt = String(row.geo_type ?? '');
  if (!['7', '07', 'city'].includes(gt)) return null;
  const name = (row.GEO_NAME ?? row.geography_name ?? '').toLowerCase();
  if (name.includes('lincoln')) return 'lincoln';
  if (name.includes('omaha')) return 'omaha';
  return null;
}

function isCountyLevelRow(row: CountyCitySourceRow): boolean {
  const gt = String(row.geo_type ?? '');
  return ['4', '04', 'county'].includes(gt);
}

// Local pre-normalization for this new data's race labels before handing them
// to the shared raceSlug() (lib/canonical/race.ts) — that file's LABEL_MAP
// doesn't yet recognize several variants these files use ("AIAN NH",
// "Black/African American", "White, non-Hispanic", slash-without-spaces
// forms) and is actively being extended by other sessions concurrently
// working on race-label normalization there (confirmed: a same-day commit
// touched it). Rather than edit that contested shared file from here, each
// variant below is mapped to an EXISTING LABEL_MAP key — the same kind of
// unambiguous "not Hispanic"/slash-spacing normalization that file's own
// entries already apply elsewhere, not a new judgment call. A cleaner
// long-term fix would add these directly to the shared LABEL_MAP; left to
// whoever owns that file next, flagged in this round's report.
const COUNTY_CITY_RACE_LABEL_FIXUPS: Record<string, string> = {
  'AIAN NH': 'aian',
  'NHPI NH': 'nhpi',
  'Multiracial NH': 'multiracial',
  'Asian NH': 'asian',
  'White NH': 'white',
  'Black/African American': 'black or african american',
  'Hispanic/Latino': 'hispanic or latino',
  'Native Hawaiian or Pacific Islander': 'native hawaiian / pacific islander',
  'Native Hawaiian/Pacific Islander': 'native hawaiian / pacific islander',
  'American Indian or Alaska Native': 'american indian / alaska native',
  'American Indian/Alaska Native': 'american indian / alaska native',
  'American Indian and Alaska Native': 'american indian / alaska native',
  'Native Hawaiian and Other Pacific Islander': 'native hawaiian / pacific islander',
  'White, non-Hispanic': 'white alone, non-hispanic',
  'White (Non-Hispanic)': 'white alone, non-hispanic',
};

const CANONICAL_RACE_KEYS = new Set([
  'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'all', 'other', 'people_of_color',
]);

function countyCityRaceSlug(row: CountyCitySourceRow): string | null {
  const raw = row.raceth_label || row.race_label || row.race_group || '';
  if (!raw) return null;
  const fixed = COUNTY_CITY_RACE_LABEL_FIXUPS[raw] ?? raw;
  const slug = raceSlug({ label: fixed });
  return CANONICAL_RACE_KEYS.has(slug) ? slug : null;
}

interface CountyCityNormalizedRow {
  id: string;
  label: string;
  domain: string;
  unit: string;
  geoLevel: 'county' | 'city';
  geoKey: string;
  raceKey: string;
  value: number;
  year: number;
}

// A row's `year` field is a single calendar year ("2022") for most rows, but
// some source files also carry 5-year ACS aggregate rows whose year is a
// range string ("2019-2023"). Captured from the RAW field, before the
// `parseInt` below collapses "2019-2023" to 2019 and destroys the distinction
// -- that distinction is exactly the signal the scale-mismatch fix below
// needs.
function isMultiYearRangeString(y: number | string | undefined): boolean {
  return typeof y === 'string' && /^\d{4}\s*-\s*\d{4}$/.test(y.trim());
}

let _countyCityCache: CountyCityNormalizedRow[] | null = null;

// Root cause (confirmed via systematic-debugging, not guessed): a single
// indicator_id can silently mix two row populations on DIFFERENT numeric
// scales -- e.g. geo_indicators_health_insurance_allrace.json's
// 'health.uninsured_rate' has yearly rows already on a 0-100 percent scale,
// plus a 2019-2023 5-year-ACS-aggregate row on a 0-1 FRACTION scale that is
// the only source for some race/county combinations (confirmed live:
// Lancaster County Asian uninsured_rate came only from a 2019-2023 row).
// geo_indicators_health_chronic_allrace.json's 'uninsured_rate' has the
// SAME mixing but in the OPPOSITE direction: its single-year rows are
// already percent-scale (reaching 51.5), while ITS range rows are the
// fraction-scale ones -- so a single declared per-indicator unit tag
// (today's `scaleFactor` in getCountyCityGaps, keyed only on
// COUNTY_CITY_SAFE_INDICATORS' static `unit` field) cannot be correct for
// both row populations of either file at once: it has to either under-scale
// the fraction rows (leaving ~100x-too-small values, the confirmed
// Lancaster/Arthur bug) or over-scale the already-percent rows (producing
// impossible >1000% values).
//
// This computes, per indicator_id and per year-shape (single-year vs
// year-range), the GROUP's own scale from its own data (median of raw
// values: >2 implies the group is already percent-scale, <=2 implies it is
// fraction-scale needing x100) -- not from the indicator's static unit tag,
// and not from an assumed "always opposite" direction, since that does not
// hold for every indicator (SS006 Disability Rate's range-shaped rows
// appear to already be fraction-scale same as its single-year rows, not
// opposite -- confirmed by this same per-group check rather than assumed).
// A group needs at least 3 raw values to be classified; with fewer, or when
// an indicator has only one year-shape at all (no real mixing), this falls
// back to the indicator's declared unit (unchanged behavior, no regression
// for the other 44 non-mixed indicators).
function buildScaleOverrides(
  raw: { id: string; isRange: boolean; value: number }[],
): Map<string, { single: 'percent' | 'fraction' | null; range: 'percent' | 'fraction' | null }> {
  const byIndicator = new Map<string, { single: number[]; range: number[] }>();
  for (const r of raw) {
    if (!byIndicator.has(r.id)) byIndicator.set(r.id, { single: [], range: [] });
    const g = byIndicator.get(r.id)!;
    (r.isRange ? g.range : g.single).push(r.value);
  }
  const classify = (values: number[]): 'percent' | 'fraction' | null => {
    if (values.length < 3) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    return median > 2 ? 'percent' : 'fraction';
  };
  const overrides = new Map<string, { single: 'percent' | 'fraction' | null; range: 'percent' | 'fraction' | null }>();
  for (const [id, g] of byIndicator) {
    overrides.set(id, { single: classify(g.single), range: classify(g.range) });
  }
  return overrides;
}

async function fetchCountyCityData(): Promise<CountyCityNormalizedRow[]> {
  if (_countyCityCache) return _countyCityCache;
  const byId = new Map(COUNTY_CITY_SAFE_INDICATORS.map((i) => [i.id, i]));
  const results = await Promise.all(
    COUNTY_CITY_SOURCE_FILES.map(async (file) => {
      try {
        const res = await fetchData('/data/' + file, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) return [] as CountyCitySourceRow[];
        return (await res.json()) as CountyCitySourceRow[];
      } catch {
        return [] as CountyCitySourceRow[];
      }
    }),
  );
  const parsed: {
    meta: (typeof COUNTY_CITY_SAFE_INDICATORS)[number];
    geoLevel: 'county' | 'city';
    geoKey: string;
    raceKey: string;
    value: number;
    year: number;
    isRange: boolean;
  }[] = [];
  for (const rows of results) {
    for (const row of rows) {
      const meta = row.indicator_id ? byId.get(row.indicator_id) : undefined;
      if (!meta) continue;
      const county = isCountyLevelRow(row) ? extractCountyFipsFromRow(row) : null;
      const city = extractCityKeyFromRow(row);
      if (!county && !city) continue;
      if (row.value === '' || row.value === null || row.value === undefined) continue;
      const num = typeof row.value === 'number' ? row.value : parseFloat(String(row.value));
      if (!Number.isFinite(num)) continue;
      const raceKey = countyCityRaceSlug(row);
      if (!raceKey) continue;
      const isRange = isMultiYearRangeString(row.year);
      const year = typeof row.year === 'number' ? row.year : parseInt(String(row.year), 10) || 0;
      parsed.push({
        meta, geoLevel: county ? 'county' : 'city', geoKey: county ?? (city as string),
        raceKey, value: num, year, isRange,
      });
    }
  }
  const overrides = buildScaleOverrides(
    parsed
      .filter((p) => p.meta.unit !== 'usd')
      .map((p) => ({ id: p.meta.id, isRange: p.isRange, value: p.value })),
  );
  const out: CountyCityNormalizedRow[] = parsed.map((p) => {
    let scale: 'percent' | 'fraction' | 'asis';
    if (p.meta.unit === 'usd') {
      scale = 'asis';
    } else {
      const ov = overrides.get(p.meta.id);
      const groupScale = p.isRange ? ov?.range : ov?.single;
      // Fall back to the declared per-indicator unit only when this row's
      // own year-shape group couldn't be confidently classified (too few
      // points, or the indicator has no mixing at all) -- preserves
      // existing behavior for the 44 non-mixed indicators.
      scale = groupScale ?? (p.meta.unit === 'percent_0_100_fraction' ? 'fraction' : 'percent');
    }
    const value = scale === 'fraction' ? p.value * 100 : p.value;
    return {
      id: p.meta.id, label: p.meta.label, domain: p.meta.domain, unit: p.meta.unit,
      geoLevel: p.geoLevel, geoKey: p.geoKey, raceKey: p.raceKey, value, year: p.year,
    };
  });
  _countyCityCache = out;
  return out;
}

function getCountyCityGaps(
  rows: CountyCityNormalizedRow[],
  geoLevel: 'county' | 'city',
  geoKey: string,
  domains: string[],
  primaryRaceKey: string | null,
  comparisonRaceKey: string | null,
): EquityGapItem[] {
  if (primaryRaceKey == null || comparisonRaceKey == null) return [];
  const matching = rows.filter(
    (r) => r.geoLevel === geoLevel && r.geoKey === geoKey && domains.includes(normalizeDataDomain(r.domain)),
  );
  const byIndicator = new Map<
    string,
    { label: string; domain: string; unit: string; byRace: Map<string, number>; byRaceYear: Map<string, number> }
  >();
  for (const r of matching) {
    if (!byIndicator.has(r.id)) {
      byIndicator.set(r.id, { label: r.label, domain: r.domain, unit: r.unit, byRace: new Map(), byRaceYear: new Map() });
    }
    const entry = byIndicator.get(r.id)!;
    // Prefer the most recent year per race -- same discipline as
    // findLatestByYear() (the Section A ZCTA-split regression fix): these
    // files carry multiple years per county/indicator too.
    const prevYear = entry.byRaceYear.get(r.raceKey) ?? -Infinity;
    if (r.year >= prevYear) {
      entry.byRace.set(r.raceKey, r.value);
      entry.byRaceYear.set(r.raceKey, r.year);
    }
  }
  const results: EquityGapItem[] = [];
  for (const [id, entry] of byIndicator) {
    const target = entry.byRace.get(primaryRaceKey);
    const comparison = entry.byRace.get(comparisonRaceKey);
    if (target == null || comparison == null || comparison === 0) continue;
    const rr = target / comparison;
    // Tighter than the rr<100 bound used elsewhere in this file -- this is
    // the only lookup that spans all 93 NE counties, several with very small
    // minority subpopulations, where a handful of individuals can swing a
    // rate hugely. Found live: Scotts Bluff County's SS006 (Disability Rate)
    // showed a 29.93x White-vs-Black ratio -- real-world disability-rate
    // disparities are never close to 30x -- but its Black disability rate
    // was consistently near-zero across all 10 available years (0.3%-3.2%),
    // a small-sample-size pattern, not a one-off data error. 20x still
    // comfortably clears confirmed-real severe disparities seen elsewhere in
    // this app (Thurston County's Linguistic Isolation, 11.28x), so this
    // reduces but does not eliminate the risk: any remaining 10-20x result
    // from a small county/small-subpopulation pairing should still be
    // treated with real caution before citing in a grant application --
    // this data has no population-size or margin-of-error field to filter
    // on more precisely.
    if (rr <= 1 / 20 || rr >= 20) continue;
    // No scaleFactor here: fetchCountyCityData() already normalized `value`
    // to a consistent scale per row (see buildScaleOverrides()'s comment) --
    // applying a second, declared-unit-based multiplier here would
    // re-introduce the exact mixed-scale bug that fix exists to prevent.
    //
    // Vintage was a blanket 'various years' regardless of which year this
    // specific indicator/race pair actually came from -- confirmed live
    // (Omaha city, White vs Black, School Poverty): the real underlying
    // rows for this indicator at the city level are all from 2010 (NDE's
    // 2010 school-poverty snapshot, the only year this source file has for
    // city-level geography), 15+ years stale, with nothing in the label
    // disclosing that to someone about to cite it in a current grant
    // application alongside otherwise-recent 2020-2024 ACS figures in the
    // same list. entry.byRaceYear already tracks the actual winning year
    // per race (used for "most recent year wins" selection above) -- this
    // surfaces it instead of hiding it behind a generic phrase.
    const targetYear = entry.byRaceYear.get(primaryRaceKey);
    const comparisonYear = entry.byRaceYear.get(comparisonRaceKey);
    const years = [targetYear, comparisonYear].filter(
      (y): y is number => y != null && Number.isFinite(y) && y > 0,
    );
    const yearLabel =
      years.length === 0
        ? 'various years'
        : years.every((y) => y === years[0])
          ? String(years[0])
          : `${Math.min(...years)}–${Math.max(...years)}`;
    results.push({
      indicator_id: id,
      label: entry.label,
      domain: entry.domain,
      black: target,
      white: comparison,
      rate_ratio: rr,
      unit: entry.unit === 'percent_0_100_fraction' ? 'percent_0_100' : entry.unit,
      vintage: `NEA ${geoLevel} data, ${yearLabel}`,
      scope: geoLevel,
    });
  }
  return results;
}

// ============= Justice data (resolves Social Justice/Criminal Justice domains =
// ============= returning zero data for every geography mode and DOJ/BJA) ======
//
// Full-data-access audit finding: 'criminal_justice' and 'social_justice' were
// valid Equity Domain checkboxes -- and 'social_justice' was the DOJ/BJA
// program's own default domain -- but neither had ANY wired data source:
// canonical_extended_allrace.json has no 'criminal_justice' domain value at
// all, CANONICAL_SAFE_INDICATORS has no entries for either domain, and
// COUNTY_CITY_SAFE_INDICATORS' 46 indicators are all county/city-level with
// none from either domain. Confirmed live: isolating just these two domains
// at Statewide level produced "No equity gaps found" for every program and
// race pairing tried.
//
// Real data exists in two dedicated files, both state-level only (no
// county/city rows for the indicators used here) and in two different row
// shapes -- old-style (raceth_label/GEO_NAME/geo_code_long/measure, value as
// a string) and new-style (race_group/geography_id/unit, value as a number).
// Both normalize the same way countyCityRaceSlug() does: raceSlug() directly
// handles every race label actually present here ("White (Non-Hispanic)",
// "American Indian or Alaska Native", "Am. Indian", "Two or More Races",
// "Other / Multiracial", etc. all already exist in lib/canonical/race.ts's
// LABEL_MAP) -- confirmed by inspecting the map directly, no local fixup
// table needed this time, unlike County/City mode's wiring.
//
// Selected ONLY genuine per-race RATES, after triaging ~100 total indicators
// across both files the same way COUNTY_CITY_SAFE_INDICATORS was triaged:
// - Excluded raw arrest/jail COUNTS (justice.arrests; nea_sj_nibrs_arrests_*):
//   a ratio of two races' raw counts is dominated by population size, not a
//   rate -- the same "acs_total_population ranked as a rate" mistake
//   getZctaGaps() already excludes by design, just for a new file.
// - Excluded composition-share indicators (criminal_justice.arrest_share_race,
//   criminal_justice.juvenile_probation_share_race): "% of all arrests/
//   probationers who are this race" is not a rate relative to that race's own
//   population, the same reasoning DEM001 (Population Share) was excluded
//   from getCountyGaps() for.
// - Excluded single-race precomputed ratios (criminal_justice.
//   arrest_representation_ratio_black, jail_disparity_ratio_black_white,
//   prison_disparity_ratio_black_white): only one race's row exists, so they
//   cannot be used as this tool's target/comparison pairing -- but DID use
//   them as an independent consistency check (see below).
// - Excluded nea_sj_traffic_stop_disparity_index: already a disparity index
//   normalized to each race's own population share (values cluster near
//   1.0), so taking a ratio BETWEEN two races' already-normalized indices
//   would be a ratio of ratios -- not confident this is statistically sound,
//   left out rather than risk compounding a distortion.
// - Excluded justice.arrest_given_stop: its GEO_NAME says "Nebraska" and
//   geo_code_long is the state FIPS, but its own `source` field says
//   "Lincoln Police Department" -- city-specific policing data mislabeled as
//   statewide. Flagged, not silently wired in as if representative of NE.
// - Deduplicated justice.jail against criminal_justice.prison_rate_per100k_
//   race: identical values (White 190.7, Black 1811 per 100k) under two
//   different ids in the same file -- kept only the newer-schema one.
//   Deduplicated nea_sj_jj_probation_revoked_per100 against criminal_justice.
//   juvenile_probation_revocation_rate_race the same way (identical values),
//   keeping the social_justice.json version for its wider race coverage
//   (adds American Indian and Other/Multiracial the criminal_justice.json
//   version doesn't have).
//
// Consistency check (in place of a live API -- none of these sources publish
// a queryable API the way Census does): computing White-vs-Black from
// criminal_justice.prison_rate_per100k_race's own two race rows gives
// 1810.99/190.73 = 9.495x, which matches criminal_justice.prison_disparity_
// ratio_black_white's own independently precomputed value (9.495096964793783)
// to 6 significant figures -- strong evidence both the data and this
// function's ratio computation are correct, cross-checked against the
// pipeline's own math rather than assumed.
interface JusticeSourceRow {
  indicator_id?: string;
  year?: number | string;
  raceth_label?: string;
  race_group?: string;
  value?: number | string | null;
}

const JUSTICE_SOURCE_FILES = [
  'geo_indicators_criminal_justice_allrace.json',
  'geo_indicators_social_justice.json',
  'geo_indicators_social_justice_r1_allrace.json',
] as const;

const JUSTICE_SAFE_INDICATORS: {
  id: string;
  file: (typeof JUSTICE_SOURCE_FILES)[number];
  label: string;
  unit: 'per_100k' | 'per_100' | 'percent_0_100';
  source: string;
}[] = [
  { id: 'criminal_justice.prison_rate_per100k_race', file: 'geo_indicators_criminal_justice_allrace.json', label: 'Prison Incarceration Rate', unit: 'per_100k', source: 'BJS' },
  { id: 'criminal_justice.jail_rate_per100k_race', file: 'geo_indicators_criminal_justice_allrace.json', label: 'Jail Incarceration Rate', unit: 'per_100k', source: 'Vera Institute' },
  { id: 'nea_sj_parole_revocation_rate', file: 'geo_indicators_social_justice.json', label: 'Adult Parole Revocation Rate (per 100 Clients)', unit: 'per_100', source: 'NE DCS' },
  { id: 'nea_sj_jj_recidivism_rate', file: 'geo_indicators_social_justice.json', label: 'Juvenile Recidivism Rate', unit: 'percent_0_100', source: 'NE JJ' },
  { id: 'nea_sj_jj_probation_revoked_per100', file: 'geo_indicators_social_justice.json', label: 'Juvenile Probation Revocation Rate (per 100 Placed)', unit: 'per_100', source: 'NE JJ' },
  // 'justice.search_rate' is superseded by 'search_rate' in the registry (the keeper's rows live in the r1 file, state level)
  { id: 'search_rate', file: 'geo_indicators_social_justice_r1_allrace.json', label: 'Traffic Stop Search Rate', unit: 'percent_0_100', source: 'Stanford Open Policing Project' },
];

interface JusticeNormalizedRow {
  id: string;
  label: string;
  unit: string;
  source: string;
  raceKey: string;
  value: number;
  year: number;
  isRange: boolean;
}

let _justiceCache: JusticeNormalizedRow[] | null = null;

async function fetchJusticeData(): Promise<JusticeNormalizedRow[]> {
  if (_justiceCache) return _justiceCache;
  const byId = new Map(JUSTICE_SAFE_INDICATORS.map((i) => [i.id, i]));
  const results = await Promise.all(
    JUSTICE_SOURCE_FILES.map(async (file) => {
      try {
        const res = await fetchData('/data/' + file, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) return [] as JusticeSourceRow[];
        return (await res.json()) as JusticeSourceRow[];
      } catch {
        return [] as JusticeSourceRow[];
      }
    }),
  );
  const out: JusticeNormalizedRow[] = [];
  for (const rows of results) {
    for (const row of rows) {
      const meta = row.indicator_id ? byId.get(row.indicator_id) : undefined;
      if (!meta) continue;
      if (row.value === '' || row.value === null || row.value === undefined) continue;
      const num = typeof row.value === 'number' ? row.value : parseFloat(String(row.value));
      if (!Number.isFinite(num)) continue;
      const rawLabel = row.raceth_label || row.race_group || '';
      if (!rawLabel) continue;
      const slug = raceSlug({ label: rawLabel });
      if (!CANONICAL_RACE_KEYS.has(slug)) continue;
      const isRange = typeof row.year === 'string' && /^\d{4}\s*-\s*\d{4}$/.test(row.year.trim());
      const year = typeof row.year === 'number' ? row.year : parseInt(String(row.year), 10) || 0;
      out.push({
        id: meta.id, label: meta.label, unit: meta.unit, source: meta.source,
        raceKey: slug, value: num, year, isRange,
      });
    }
  }
  _justiceCache = out;
  return out;
}

function getJusticeGaps(
  rows: JusticeNormalizedRow[],
  domains: string[],
  primaryRaceKey: string | null,
  comparisonRaceKey: string | null,
): EquityGapItem[] {
  // All JUSTICE_SAFE_INDICATORS are domain 'criminal_justice' -- a single
  // guard here instead of a per-indicator domain field, since every entry
  // shares it.
  if (!domains.includes('criminal_justice')) return [];
  if (primaryRaceKey == null || comparisonRaceKey == null) return [];
  const byIndicator = new Map<
    string,
    { label: string; unit: string; source: string; byRace: Map<string, number>; byRaceYear: Map<string, number> }
  >();
  for (const r of rows) {
    if (!byIndicator.has(r.id)) {
      byIndicator.set(r.id, { label: r.label, unit: r.unit, source: r.source, byRace: new Map(), byRaceYear: new Map() });
    }
    const entry = byIndicator.get(r.id)!;
    const prevYear = entry.byRaceYear.get(r.raceKey) ?? -Infinity;
    if (r.year >= prevYear) {
      entry.byRace.set(r.raceKey, r.value);
      entry.byRaceYear.set(r.raceKey, r.year);
    }
  }
  const results: EquityGapItem[] = [];
  for (const [id, entry] of byIndicator) {
    const target = entry.byRace.get(primaryRaceKey);
    const comparison = entry.byRace.get(comparisonRaceKey);
    if (target == null || comparison == null || comparison === 0) continue;
    const rr = target / comparison;
    // Same tightened bound as getCountyCityGaps(), for the same reason: a
    // handful of these indicators (jail/prison rate, parole revocation) can
    // show very large swings for small subpopulations, and this file has no
    // population-size field to filter on more precisely either.
    if (rr <= 1 / 20 || rr >= 20) continue;
    const targetYear = entry.byRaceYear.get(primaryRaceKey);
    const comparisonYear = entry.byRaceYear.get(comparisonRaceKey);
    const years = [targetYear, comparisonYear].filter(
      (y): y is number => y != null && Number.isFinite(y) && y > 0,
    );
    const yearLabel =
      years.length === 0
        ? 'various years'
        : years.every((y) => y === years[0])
          ? String(years[0])
          : `${Math.min(...years)}–${Math.max(...years)}`;
    results.push({
      indicator_id: id,
      label: entry.label,
      domain: 'criminal_justice',
      black: target,
      white: comparison,
      rate_ratio: rr,
      unit: entry.unit === 'per_100k' || entry.unit === 'per_100' ? entry.unit : 'percent_0_100',
      vintage: `${entry.source} ${yearLabel}`,
      scope: 'statewide',
    });
  }
  return results;
}

/** every indicator id the legacy hand-wired sources read (tested against the registry: none may be superseded or not comparable across races) */
export function legacyIndicatorIds(): string[] {
  return [
    ...Object.keys(CANONICAL_SAFE_INDICATORS),
    ...COUNTY_CITY_SAFE_INDICATORS.map((i) => i.id),
    ...JUSTICE_SAFE_INDICATORS.map((i) => i.id),
    'DEM005',
  ];
}

// ============= Shared presentation helpers ====================================

/** reader wording of a gap's geography scope (a statewide figure inside a ZIP view must say so) */
const SCOPE_LABEL: Record<GapScope, string> = {
  tract: 'Census tract',
  zip: 'ZIP code',
  city: 'City',
  county: 'County',
  statewide: 'Nebraska (statewide)',
};

/** "Omaha, NE (ZIP 68104)", "Douglas County, NE", "ZIP 68104", or "Nebraska" */
function locationLabel(city: string, zip: string): string {
  if (city && zip && city !== zip && city !== `ZIP ${zip}`) return `${city} (ZIP ${zip})`;
  if (zip) return `ZIP ${zip}`;
  return city || 'Nebraska';
}

/** target and reference group names of the last Build, for every sentence that explains a ratio */
function roleLabels(races: readonly string[]): { target: string; reference: string } {
  const { primaryRaceKey, comparisonRaceKey } = deriveRaceKeys(races);
  return {
    target: primaryRaceKey ? (RACE_KEY_TO_LABEL[primaryRaceKey] ?? primaryRaceKey) : 'Target group',
    reference: comparisonRaceKey ? (RACE_KEY_TO_LABEL[comparisonRaceKey] ?? comparisonRaceKey) : 'Reference group',
  };
}

export interface SectionAFigure {
  label: string;
  value: string;
  flag?: 'red' | 'gold';
  vintage: string;
  source: string;
  raceBasis: string;
}

/**
 * The figures of Section A (service-area demographics), one list for the page and the Word document so the two always agree
 * (the Word file used to read only zctaStats, which the server never fills, and so printed none of them). Every figure carries the
 * year it came from, its source and its race basis.
 */
export function getSectionAFigures(args: {
  stats: ZctaStats | undefined;
  rows: AllRaceZctaRow[];
  selectedRaces: readonly string[];
  registry: Registry | null;
}): SectionAFigure[] {
  const { stats, rows, selectedRaces, registry } = args;
  const targetKey = deriveRaceKeys(selectedRaces).primaryRaceKey ?? 'ne_state_avg';
  const targetLabel = targetKey === 'ne_state_avg' ? 'NE State Avg' : (RACE_KEY_TO_LABEL[targetKey] ?? targetKey);
  const out: SectionAFigure[] = [];
  const cite = (id: string, row: AllRaceZctaRow | undefined, label: string) => {
    const c = citationFor(
      {
        indicator_id: id, registry_id: row?.registry_id, label, domain: '', black: 0, white: 0, rate_ratio: 1, unit: '',
        vintage: row ? `ACS ${row.year - 4}–${row.year}` : undefined,
      },
      registry,
    );
    return { vintage: c.vintage, source: c.source, raceBasis: c.raceBasis };
  };
  const find = (id: string, raceKey: string) => findLatestByYear(rows, (r) => r.indicator_id === id && r.race_group === raceKey && r.value != null);
  const add = (id: string, label: string, raceKey: string, fromStats: number | null | undefined, fmt: (v: number) => string, flagOf?: (v: number) => 'red' | 'gold' | undefined) => {
    const row = find(id, raceKey);
    const v = fromStats ?? row?.value ?? null;
    if (v == null) return;
    out.push({ label, value: fmt(v), flag: flagOf?.(v), ...cite(id, fromStats != null ? undefined : row, label) });
  };
  const usd = (v: number) => `$${Math.round(v).toLocaleString()}`;
  const pct = (v: number) => `${v.toFixed(1)}%`;
  const povFlag = (v: number) => (v > 20 ? 'red' : v > 15 ? 'gold' : undefined);
  add('acs_median_household_income', `Median Household Income (${targetLabel})`, targetKey, stats?.mhi?.[targetKey], usd);
  if (stats?.mhi?.ne_state_avg != null && targetKey !== 'ne_state_avg') {
    add('acs_median_household_income', 'Median Household Income (NE State Avg)', 'ne_state_avg', stats.mhi.ne_state_avg, usd);
  }
  add('acs_poverty_rate', `Poverty Rate (${targetLabel})`, targetKey, stats?.poverty?.[targetKey], pct, povFlag);
  add('acs_homeownership_rate', `Homeownership Rate (${targetLabel})`, targetKey, stats?.homeownership?.[targetKey], pct);
  add('acs_bachelors_or_higher', `Bachelor's Degree+ (${targetLabel})`, targetKey, stats?.bachelors?.[targetKey], pct);
  for (const race of selectedRaces) {
    const key = RACE_LABEL_TO_KEY[race];
    if (!key || key === targetKey || key === 'ne_state_avg') continue;
    // every other ticked group gets the same four figures as the target group (it used to get the poverty rate only)
    add('acs_median_household_income', `Median Household Income (${race})`, key, null, usd);
    add('acs_poverty_rate', `Poverty Rate (${race})`, key, null, pct, povFlag);
    add('acs_homeownership_rate', `Homeownership Rate (${race})`, key, null, pct);
    add('acs_bachelors_or_higher', `Bachelor's Degree+ (${race})`, key, null, pct);
  }
  return out;
}

// ============= Component props ================================================

interface GrantBuilderClientProps {
  data?: IndicatorRow[];
  // Was declared but never passed from page.tsx nor destructured here —
  // now wired up to carry the geo crosswalk's county entries (name + FIPS),
  // needed to resolve County mode's free-text input to a geography_id.
  geoData?: GeoCrosswalkEntry[];
  zctas?: ZctaItem[];
  zctaStats?: Record<string, ZctaStats>;
  homeStats?: HomeStats;
}

// ============= Main component =================================================

export default function GrantBuilderClient({
  data = [],
  geoData = [],
  zctas = [],
  zctaStats = {},
  homeStats,
}: GrantBuilderClientProps) {
  // Form inputs
  const [location, setLocation] = useState('');
  const [program, setProgram] = useState<ProgramKey>('hud');
  const [selectedRaces, setSelectedRaces] = useState<RaceGroup[]>(['Nebraska State Average']);
  const [exportFormats, setExportFormats] = useState({ docx: true, xlsx: true, pdf: true, geojson: false });

  // GB-03: Federal program type (MASTER_CHANGE_LOG)
  const [programType, setProgramType] = useState('HUD CDBG');

  // All-domains selector (item 1 & 4 fix)
  const [selectedDomains, setSelectedDomains] = useState<string[]>([...ALL_DOMAINS]);

  // Geography mode selector (item 3 fix)
  const [geoMode, setGeoMode] = useState<GeoMode>('zip');

  // Build state
  const [built, setBuilt] = useState(false);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingGeojson, setExportingGeojson] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Resolved data
  const [resolvedZip, setResolvedZip] = useState('');
  const [resolvedCity, setResolvedCity] = useState('');
  const [qctInfo, setQctInfo] = useState<QctStatement | null>(null);
  const [lmiPct, setLmiPct] = useState<number | null>(null);
  const [lmiManual, setLmiManual] = useState(''); // GB-06: manual LMI% from HUD CHAS
  const [topGaps, setTopGaps] = useState<EquityGapItem[]>([]);
  // every unique gap, ranked (topGaps is its first MAX_TOP_GAPS): the narrative picks its key figure from all of them
  const [narrativeGaps, setNarrativeGaps] = useState<EquityGapItem[]>([]);
  // set when a local figures file or the registry could not be loaded: the page must say so rather than call it "no data"
  const [loadNotice, setLoadNotice] = useState<string | null>(null);
  // Snapshot of selectedRaces as of the last successful Build -- see
  // handleBuild()'s comment for why this exists separately from the live
  // selectedRaces state.
  const [builtRaces, setBuiltRaces] = useState<RaceGroup[]>([]);
  // every race group x every period of the built geography (value or flagged reason): the needs statement, Word and Excel read it
  const [raceYear, setRaceYear] = useState<RaceYearEvidence | null>(null);

  // Org profile fields (GB-14 fix)
  const [orgName, setOrgName] = useState('');
  const [orgMission, setOrgMission] = useState('');
  const [targetPopulation, setTargetPopulation] = useState('');
  const [orgServiceArea, setOrgServiceArea] = useState('');
  const [currentPrograms, setCurrentPrograms] = useState('');

  // GB-01 / GB-02 / GW-01 supplemental state
  const [allRaceRows, setAllRaceRows] = useState<AllRaceZctaRow[]>([]);
  const [zctaEquityScore, setZctaEquityScore] = useState<number | null>(null);
  const [hp2030Matches, setHp2030Matches] = useState<Hp2030Match[]>([]);
  // indicator registry: sources, vintages and race basis printed next to every figure (null until loaded; citations then say so)
  const [registry, setRegistry] = useState<Registry | null>(null);
  useEffect(() => {
    let live = true;
    void loadRegistryOnce().then((r) => {
      if (live) setRegistry(r);
    });
    return () => {
      live = false;
    };
  }, []);

  const NARRATIVE_VERIFY_NOTICE =
    'Auto-generated from Nebraska Equity Atlas data. Every statistical claim and the rate ratio cited above must be independently verified against source data before this language is submitted in any funding application.';

  /** the gap the narrative's "Key figure" is taken from (the strongest one where the target group fares worse, within the program's subject area) */
  function keyFigureGap(): EquityGapItem | null {
    const subject = programType ? (PROGRAM_TYPE_SUBJECT_DOMAINS[programType] ?? null) : null;
    return strongestWorseOffGap(narrativeGaps, subject ? (g) => subject.includes(normalizeDataDomain(g.domain)) : undefined);
  }

  function generateNarrative(): string {
    const effectiveServiceArea =
      orgServiceArea || resolvedCity || (resolvedZip ? `ZIP ${resolvedZip}` : '');
    // Roles come from builtRaces (the snapshot taken when topGaps was last computed), never the live selectedRaces. Confirmed live:
    // toggling Target Population checkboxes after Build, without clicking Build again, used to relabel the still-displayed
    // rate ratios as describing a population they were never computed from. The Nebraska State Average is always the
    // reference group (deriveRaceKeys), so the target is never "Nebraska State Average" when a specific group was ticked.
    const { primaryRaceKey: builtPrimaryKey, comparisonRaceKey: builtReferenceKey } = deriveRaceKeys(builtRaces);
    const primaryRaceLabel = builtPrimaryKey ? (RACE_KEY_TO_LABEL[builtPrimaryKey] ?? 'the target population') : 'the target population';
    const referenceRaceLabel = builtReferenceKey ? (RACE_KEY_TO_LABEL[builtReferenceKey] ?? 'the reference group') : 'the reference group';

    // Magnitude/confidence gate: the strength of the language comes from the largest ratio among the gaps where the target
    // group actually fares worse (a ratio where it fares better is not a disparity), never from a gap where it fares better.
    // When there is no such gap, return an explicit notice instead of running a template that would assert a disparity
    // the tool's own Section C does not show.
    const subjectDomains = programType ? (PROGRAM_TYPE_SUBJECT_DOMAINS[programType] ?? null) : null;
    const strongestGap = strongestWorseOffGap(
      narrativeGaps,
      subjectDomains ? (g) => subjectDomains.includes(normalizeDataDomain(g.domain)) : undefined,
    );
    const tier = classifyStrength(strongestGap?.rate_ratio ?? null, strongestGap != null);
    // the overlapping composite ('People of color'): its own value (and the White value the same series publishes), never a ratio or a gap
    const compositeParagraph = compositeSelected(builtRaces)
      ? compositeFigureParagraph(raceYear, { inSubject: subjectDomains ? (ind) => subjectDomains.includes(ind.domain) : undefined, areaName: effectiveServiceArea || undefined })
      : null;
    if (tier === 'insufficient_data' && compositeSelected(builtRaces) && (builtPrimaryKey == null || builtPrimaryKey === 'ne_state_avg')) {
      // the composite is the only target (the State Average, when ticked, is a reference, not a group): no group is compared, so the statement carries only its own figure (or says there is none)
      const lead =
        `${orgName || '[Organization Name]'} is a community-based organization with a mission to ${orgMission || '[Mission Statement]'}. ` +
        `We serve ${targetPopulation || 'the selected composite group of color'} across ${effectiveServiceArea || '[Service Area]'}. ` +
        `Our current programs include ${currentPrograms || '[Current Programs]'}.`;
      return compositeParagraph
        ? `${lead}\n\nNebraska Equity Atlas figure for the selected composite group (its own value; no disparity ratio is cited): ${compositeParagraph}\n\n${NARRATIVE_VERIFY_NOTICE}`
        : `[NO FIGURE FOR THE SELECTED COMPOSITE GROUP — DO NOT CITE A DISPARITY] The Nebraska Equity Atlas has no published value for the composite group of color in ` +
          `${effectiveServiceArea || '[Service Area]'} under the selected program, and no ratio is computed for a composite group. ${orgName || '[Organization Name]'} should document local need ` +
          `using additional sources before citing a figure in this needs statement. ${NARRATIVE_VERIFY_NOTICE}`;
    }
    if (tier === 'insufficient_data') {
      return (
        `[INSUFFICIENT DATA FOR THIS SELECTION — DO NOT CITE A SPECIFIC DISPARITY] ` +
        `The Nebraska Equity Atlas does not currently have a reliable computed equity gap, where ${primaryRaceLabel} fares worse than ${referenceRaceLabel}, for ` +
        `${effectiveServiceArea || '[Service Area]'} under the selected program and race group. ` +
        `${orgName || '[Organization Name]'} should document local need using additional sources ` +
        `(e.g., HUD CHAS, County Health Rankings, direct community data collection, or a broader ` +
        `geography such as the county or statewide view) before citing a specific disparity in this ` +
        `needs statement. ${NARRATIVE_VERIFY_NOTICE}`
      );
    }
    const strengthAdjective = STRENGTH_ADJECTIVE[tier];

    const ptTemplate = programType ? PROGRAM_TYPE_TEMPLATES[programType] : undefined;
    // More specific program-type templates (GB-15) win over the generic
    // per-program ones when the user has selected a program type — this was
    // previously unreachable because PROGRAM_NARRATIVE_TEMPLATES[program] is
    // always defined and always won the old `??` order.
    const template = ptTemplate ?? PROGRAM_NARRATIVE_TEMPLATES[program] ?? 'No narrative template available for this program.';
    const stats = resolvedZip ? zctaStats[resolvedZip] : undefined;
    const primaryRaceKey = builtPrimaryKey ?? 'ne_state_avg';
    const compKey = builtReferenceKey ?? 'ne_state_avg';
    const povertyRatio =
      stats?.poverty?.[primaryRaceKey] != null &&
      stats?.poverty?.[compKey] != null &&
      (stats.poverty[compKey] ?? 0) > 0
        ? ((stats.poverty[primaryRaceKey] ?? 0) / (stats.poverty[compKey] ?? 1)).toFixed(1)
        : null;
    // Real computed homeownership gap for {homeownershipClause} (replaces a hardcoded "30+ percentage points"): the target group
    // against White residents, in the most recent year both are published, as a sentence with its source, vintage and race basis.
    const homeownershipClause =
      homeownershipClauseFromGaps(narrativeGaps, primaryRaceLabel, referenceRaceLabel, registry) ??
      homeownershipGapFigure(allRaceRows, primaryRaceKey, registry).clause;
    const evidence = strongestGap
      ? `\n\nKey figure: ${formatKeyFigureLine(strongestGap, primaryRaceLabel, referenceRaceLabel, registry, effectiveServiceArea)}` +
        // every race group and the target group's years for the same indicator: the key figure compares two groups in one year, this does not
        `\n\nRace-by-race and year-by-year view of the key figure: ${keyFigureRaceYearParagraph(findIndicatorFor(raceYear, strongestGap), builtPrimaryKey, effectiveServiceArea)}`
      : '';
    const compositeEvidence = compositeParagraph ? `\n\nComposite group of color (its own value; no ratio): ${compositeParagraph}` : '';
    return (
      template
        .replace(/\{orgName\}/g, orgName || '[Organization Name]')
        .replace(/\{orgMission\}/g, orgMission || '[Mission Statement]')
        .replace(/\{targetPopulation\}/g, targetPopulation || (builtPrimaryKey ? primaryRaceLabel : '[Target Population]'))
        .replace(/\{serviceArea\}/g, effectiveServiceArea || '[Service Area]')
        .replace(/\{currentPrograms\}/g, currentPrograms || '[Current Programs]')
        .replace(
          /\{lmiPct\}/g,
          lmiPct != null ? `${lmiPct.toFixed(1)}% (HUD CHAS, as entered by the applicant)` : '[Enter the LMI percentage from HUD CHAS]',
        )
        .replace(/\{povertyRatio\}/g, povertyRatio ?? '(insufficient data)')
        .replace(/\{primaryRace\}/g, primaryRaceLabel)
        .replace(/\{strengthAdjective\}/g, strengthAdjective)
        .replace(/\{homeownershipClause\}/g, homeownershipClause) +
      evidence +
      compositeEvidence +
      `\n\n${NARRATIVE_VERIFY_NOTICE}`
    );
  }

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  // Resolve free-text input to a ZctaItem
  function resolveLocation(input: string): ZctaItem | undefined {
    const trimmed = input.trim();
    if (!trimmed) return undefined;

    // Exact ZIP match
    const byZip = zctas.find((z) => z.code === trimmed);
    if (byZip) return byZip;

    // Numeric prefix match
    if (/^\d/.test(trimmed)) {
      const byPrefix = zctas.find((z) => z.code.startsWith(trimmed));
      if (byPrefix) return byPrefix;
    }

    // City name (case-insensitive substring)
    const lc = trimmed.toLowerCase();
    const byCity = zctas.find((z) => z.name.toLowerCase().includes(lc));
    if (byCity) return byCity;

    // Accept raw 5-digit ZIP even if not in zctas list
    if (/^\d{5}$/.test(trimmed)) {
      return { code: trimmed, name: '', score: null };
    }

    return undefined;
  }

  // Resolve free-text county input to a FIPS code + canonical name, mirroring
  // resolveLocation() above. geoData's county entries come from geo_crosswalk.json
  // (names like "Douglas County, NE") — matches "Douglas", "Douglas County",
  // and "Douglas County, NE" alike by stripping the ", NE" suffix and trailing
  // "County" from both sides before comparing.
  function resolveCounty(input: string): { fips: string; name: string } | undefined {
    const trimmed = input.trim();
    if (!trimmed) return undefined;
    const counties = geoData.filter((g) => g.geography_type === 'county');

    const byFips = counties.find((c) => c.geography_id === trimmed);
    if (byFips) return { fips: byFips.geography_id, name: byFips.name };

    const simplify = (s: string) =>
      s
        .toLowerCase()
        .replace(/,?\s*ne$/i, '')
        .replace(/\s+county$/i, '')
        .trim();
    const lc = simplify(trimmed);
    const byName = counties.find((c) => simplify(c.name) === lc || simplify(c.name).startsWith(lc));
    if (byName) return { fips: byName.geography_id, name: byName.name };

    return undefined;
  }

  // Resolve a typed city/place name ("Omaha", "Omaha, NE", "City of Omaha"; a prefix only when exactly one place starts with it) to the
  // crosswalk's place entry, whose geography_id ("city_omaha") is also its shard id.
  function resolvePlace(input: string): { id: string; name: string } | undefined {
    const hit = resolvePlaceName(
      geoData.filter((g) => g.geography_type === 'place'),
      input,
    );
    return hit ? { id: hit.geography_id, name: hit.name } : undefined;
  }

  // Resolve a typed Census tract (11-digit GEOID, or a name fragment that matches exactly one tract) to its shard id.
  function resolveTract(input: string): { id: string; name: string } | undefined {
    const hit = resolveTractInput(
      geoData.filter((g) => g.geography_type === 'tract'),
      input,
    );
    return hit ? { id: hit.geography_id, name: hit.name } : undefined;
  }

  async function handleBuild() {
    const trimmed = location.trim();

    // Statewide mode needs no typed location at all -- its own branch below
    // ignores `location` entirely and reads Nebraska-wide homeStats data
    // directly. This check used to run unconditionally before that branch,
    // so Statewide mode could never Build on a fresh page load: the location
    // input is `readOnly` in that mode (shows the "Nebraska (auto-filled)"
    // placeholder only, never a real value) and `location` state is never
    // actually set to anything, so `trimmed` was always '' and this guard
    // fired every time, telling the user to "enter a ZIP code" for a field
    // they cannot type into. Confirmed live on neequityatlas.com/grant-builder:
    // switching to Statewide and clicking Build with no prior ZIP/city ever
    // typed in another mode always failed this check, 100% reproducible.
    if (!trimmed && geoMode !== 'statewide') {
      showToast('Enter a ZIP code or city name to build a needs statement.');
      return;
    }

    setLoading(true);
    setBuilt(false);
    setQctInfo(null);
    setLmiPct(null);
    setTopGaps([]);
    setNarrativeGaps([]);
    setLoadNotice(null);
    setAllRaceRows([]);
    setZctaEquityScore(null);
    setHp2030Matches([]);
    setRaceYear(null);
    // Snapshot selectedRaces now, once per Build, for compLabel and
    // generateNarrative() to read instead of the live (possibly
    // since-changed) selectedRaces state -- see those two call sites.
    setBuiltRaces(selectedRaces);

    // Every level builds its Top Equity Gaps the same way: the gaps of that geography's own shard (state, county, place, zcta, tract),
    // read against the Nebraska State Average from the state shard, plus the legacy hand-wired sources for the domains the shards do
    // not carry; statewide figures fill in only the domains the geography has no figure for (flagged by geoScopeNotice); the
    // merged list goes through rankedUniqueGaps() (one entry per indicator, worse-off groups first).
    const buildProgram = GRANT_PROGRAMS.find((p) => p.key === program);
    const domainsToQuery = selectedDomains.length > 0 ? selectedDomains : [buildProgram?.domain ?? 'economics'];
    const { primaryRaceKey, comparisonRaceKey } = derivePrimaryComparisonRaceKeys(selectedRaces);
    const loadIssues: string[] = [];
    const fetchStatewide = () => getStatewideGaps(homeStats, data, domainsToQuery, primaryRaceKey, comparisonRaceKey, loadIssues);
    // the page shows the first MAX_TOP_GAPS of the ranked list; the narrative reads all of it
    const publishGaps = (gaps: EquityGapItem[]) => {
      const all = rankedUniqueGaps(gaps);
      setNarrativeGaps(all);
      setTopGaps(all.slice(0, MAX_TOP_GAPS));
      setLoadNotice(
        loadIssues.length > 0
          ? `Some figures could not be loaded (${[...new Set(loadIssues)].join('; ')}), so statewide figures may stand in for local ones. Try Build again.`
          : null,
      );
    };
    // the race x year matrix of the built geography (null = statewide); loaded once per Build, read by the narrative and every export
    const tickedKeys = selectedRaces.map((r) => RACE_LABEL_TO_KEY[r]).filter((k): k is string => !!k);
    const publishEvidence = async (geo: LocalGeo | null) => setRaceYear(await getRaceYearEvidence(geo, domainsToQuery, tickedKeys));
    const finishBuild = (message: string) => {
      setQctInfo(null);
      setLmiPct(parseLmiPercent(lmiManual));
      if (lmiManual.trim() && parseLmiPercent(lmiManual) == null) showToast('The LMI % must be a number from 0 to 100; it was left out of the statement.');
      setBuilt(true);
      setLoading(false);
      showToast(message);
    };

    // Statewide geography: no location to resolve; the state shard and the legacy statewide sources
    if (geoMode === 'statewide') {
      setResolvedZip('');
      setResolvedCity('Nebraska (Statewide)');
      publishGaps(await fetchStatewide());
      await publishEvidence(null);
      finishBuild('Needs statement generated from Nebraska statewide equity data.');
      return;
    }

    // County geography: the typed name is resolved to a real, validated county (geoData's crosswalk entries) instead of
    // accepting any text. County-level figures come from the county shard (all registry indicators) plus the legacy county
    // files for the domains the shards do not carry (DEM005 linguistic isolation, environmental health, ...).
    if (geoMode === 'county') {
      const resolvedCounty = resolveCounty(trimmed);
      if (!resolvedCounty) {
        showToast('County not found. Try a Nebraska county name, e.g. "Douglas County".');
        setLoading(false);
        return;
      }
      setResolvedZip('');
      setResolvedCity(resolvedCounty.name);
      const [shardGaps, countyCityRows] = await Promise.all([
        getShardGaps({ level: 'county', id: resolvedCounty.fips, scope: 'county' }, domainsToQuery, primaryRaceKey, comparisonRaceKey, loadIssues),
        fetchCountyCityData(),
      ]);
      const local = [
        ...shardGaps,
        ...getCountyGaps(data, resolvedCounty.fips, domainsToQuery, primaryRaceKey, comparisonRaceKey),
        ...getCountyCityGaps(countyCityRows, 'county', resolvedCounty.fips, domainsToQuery, primaryRaceKey, comparisonRaceKey),
      ];
      publishGaps(withStatewideFallback(local, await fetchStatewide()));
      await publishEvidence({ level: 'county', id: resolvedCounty.fips, scope: 'county' });
      finishBuild(`Needs statement generated using Nebraska equity data for ${resolvedCounty.name}.`);
      return;
    }

    // City geography: every Nebraska place with a shard (the crosswalk's place entries) has its own figures; Lincoln and Omaha
    // also have the legacy city rows. A typed name that matches no place falls back to statewide figures with the typed name as the label.
    if (geoMode === 'city') {
      const place = resolvePlace(trimmed);
      setResolvedZip('');
      setResolvedCity(place?.name ?? trimmed);
      const cityKey: 'lincoln' | 'omaha' | null = /lincoln/i.test(trimmed) ? 'lincoln' : /omaha/i.test(trimmed) ? 'omaha' : null;
      const [shardGaps, countyCityRows] = await Promise.all([
        place
          ? getShardGaps({ level: 'place', id: place.id, scope: 'city' }, domainsToQuery, primaryRaceKey, comparisonRaceKey, loadIssues)
          : Promise.resolve([] as EquityGapItem[]),
        cityKey ? fetchCountyCityData() : Promise.resolve([] as CountyCityNormalizedRow[]),
      ]);
      const local = [
        ...shardGaps,
        ...(cityKey ? getCountyCityGaps(countyCityRows, 'city', cityKey, domainsToQuery, primaryRaceKey, comparisonRaceKey) : []),
      ];
      publishGaps(withStatewideFallback(local, await fetchStatewide()));
      await publishEvidence(place ? { level: 'place', id: place.id, scope: 'city' } : null);
      finishBuild(
        place
          ? `Needs statement generated using Nebraska equity data for ${place.name}.`
          : `No city-level data found for ${trimmed}; showing Nebraska statewide figures.`,
      );
      return;
    }

    // Census tract geography: an 11-digit GEOID (or a tract name from the crosswalk) resolves to the tract's own shard.
    if (geoMode === 'tract') {
      const tract = resolveTract(trimmed);
      if (!tract) {
        showToast('Census tract not found (or the name matches several). Enter an 11-digit Nebraska tract GEOID, e.g. 31055000200.');
        setLoading(false);
        return;
      }
      setResolvedZip('');
      setResolvedCity(tract.name);
      const local = await getShardGaps({ level: 'tract', id: tract.id, scope: 'tract' }, domainsToQuery, primaryRaceKey, comparisonRaceKey, loadIssues);
      publishGaps(withStatewideFallback(local, await fetchStatewide()));
      await publishEvidence({ level: 'tract', id: tract.id, scope: 'tract' });
      finishBuild(`Needs statement generated using Nebraska equity data for ${tract.name}.`);
      return;
    }

    const resolved = resolveLocation(trimmed);
    if (!resolved) {
      showToast('Location not found. Try a 5-digit Nebraska ZIP (e.g. 68102).');
      setLoading(false);
      return;
    }

    const zip = resolved.code;
    const cityName = resolved.name || trimmed;
    setResolvedZip(zip);
    setResolvedCity(cityName);

    // ZIP (and QCT area): the ZIP's own shard against the Nebraska State Average; statewide only for domains the ZIP has no figure for
    const zipLocal = await getShardGaps({ level: 'zcta', id: zip, scope: 'zip' }, domainsToQuery, primaryRaceKey, comparisonRaceKey, loadIssues);
    publishGaps(withStatewideFallback(zipLocal, await fetchStatewide()));
    await publishEvidence({ level: 'zcta', id: zip, scope: 'zip' });

    // GB-01, GB-02, GW-01: load supplemental ZIP data
    const [allRace, equityGapMap, hp2030Data, healthInsData] = await Promise.all([
      fetchAllRace(zip),
      fetchEquityGapByZcta(),
      fetchHp2030(),
      fetchZctaHealthIns(),
    ]);

    const zipRows = allRace; // already this ZIP's shard rows
    const zipHealthInsRows = healthInsData.filter((r) => r.geography_id === zip);
    const zipAllRows = [...zipRows, ...zipHealthInsRows];
    setAllRaceRows(zipAllRows);

    const eqScore = equityGapMap[zip] ?? null;
    setZctaEquityScore(eqScore != null && eqScore > 0 ? Math.round(eqScore) : null);

    // HP2030: use primary selected race for value lookup; show benchmarks for the selected race if available
    const hp2030PrimaryKey = primaryRaceKey ?? 'black';
    const hp2030Arr: Hp2030Match[] = [];
    for (const [key, entry] of Object.entries(hp2030Data)) {
      if (!domainsToQuery.some((d) => key.startsWith(d + '.'))) continue;
      // Show benchmarks that apply to the selected race group OR to 'all' populations
      if (entry.applies_to !== hp2030PrimaryKey && entry.applies_to !== 'all') continue;
      const keyNormalized = key.replace(/_ne_/g, '_');
      const aliasId = HP2030_INDICATOR_ALIASES[key];
      const matchRow = findLatestByYear(
        zipAllRows,
        (r) =>
          (keyNormalized.includes(r.indicator_id) ||
            key.includes(r.indicator_id) ||
            (aliasId != null && r.indicator_id === aliasId)) &&
          r.race_group === hp2030PrimaryKey,
      );
      const blackVal = matchRow?.value ?? null;
      if (blackVal === null) continue;
      const targetMet =
        entry.direction === 'decrease'
          ? blackVal <= entry.target
          : blackVal >= entry.target;
      hp2030Arr.push({ key, entry, blackValue: blackVal, targetMet });
    }
    setHp2030Matches(hp2030Arr);

    // GB-04: QCT determination from static crosswalk (HUD FY2024, no live API)
    let qctResult: QctStatement | null = null;
    let lmi: number | null = null;

    if (zip) {
      // QCT status belongs to a census tract, not to a ZIP or a county: the ZIP's county is not derived from a ZIP number range
      // (the old ranges were wrong), so no ZIP is called a QCT (lib/grant-builder-text.ts qctStatement)
      const crosswalk = await fetchQctCrosswalk();
      qctResult = qctStatement({ zip, countyFips: null, crosswalk });
    }

    // GB-06: LMI% from manual user input (HUD CHAS — no static file available)
    lmi = parseLmiPercent(lmiManual);

    setQctInfo(qctResult);
    setLmiPct(lmi);
    setBuilt(true);
    setLoading(false);
    showToast('Needs statement generated from Nebraska equity data.');
  }

  // Real SpreadsheetML (.xlsx) export — was previously mislabeled: the "Excel
  // Data Table (.xlsx)" button downloaded a CSV with a renamed extension. This
  // reuses the same hand-built SpreadsheetML XML approach downloads-client.tsx
  // already uses for its own .xlsx export, so the file genuinely opens as Excel.
  // Every row carries the reading of the ratio (who fares worse), its source, vintage and race basis.
  function handleExportXlsx() {
    const prog = GRANT_PROGRAMS.find((p) => p.key === program)?.label ?? 'Grant';
    const loc = locationLabel(resolvedCity, resolvedZip);
    const { target, reference } = roleLabels(builtRaces);
    const escXml = (s: string | number) =>
      String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const cell = (val: string | number | null) => {
      if (val == null) return '<Cell><Data ss:Type="String"></Data></Cell>';
      const type = typeof val === 'number' ? 'Number' : 'String';
      return `<Cell><Data ss:Type="${type}">${escXml(val)}</Data></Cell>`;
    };
    const titleRow = `<Row>${cell(`${prog} — Equity Gaps — ${loc}`)}</Row>`;
    const sourceRow = `<Row>${cell('Nebraska Equity Atlas (neequityatlas.com) — verify figures against source data before citing in a funding application')}</Row>`;
    const rolesRow = `<Row>${cell(`Ratios compare ${target} (target group) with ${reference} (reference group): ratio = ${target} value ÷ ${reference} value.`)}</Row>`;
    const scopeNoticeRow = geoScopeNotice ? `<Row>${cell(`Note: ${geoScopeNotice}`)}</Row>` : '';
    const headerRow = `<Row>${[
      'Indicator', `${target} value`, `${reference} value`, 'Rate Ratio', 'Reading', 'Direction', 'Geography', 'Vintage', 'Source', 'Race basis', 'Domain',
    ]
      .map((h) => cell(h))
      .join('')}</Row>`;
    // every ranked indicator (the page shows the first MAX_TOP_GAPS; the file carries all of them)
    const dataRows = narrativeGaps
      .map((g) => {
        const c = citationFor(g, registry);
        const r = describeGap(g, target, reference);
        return `<Row>${[
          cell(g.label),
          cell(Number.isFinite(g.black) ? Number(g.black.toFixed(2)) : null),
          cell(Number.isFinite(g.white) ? Number(g.white.toFixed(2)) : null),
          cell(Number.isFinite(g.rate_ratio) ? Number(g.rate_ratio.toFixed(3)) : null),
          cell(r.sentence),
          cell(r.directionLabel),
          cell(SCOPE_LABEL[g.scope ?? 'statewide']),
          cell(c.vintage),
          cell(c.source),
          cell(c.raceBasis),
          cell(g.domain ?? ''),
        ].join('')}</Row>`;
      })
      .join('');
    // Sheet 2: every race group x every year the geography has data for, as the published value or the reason there is none.
    // Statewide figures are added only where the list above holds a statewide fallback for a local geography.
    const matrices = raceYear
      ? [raceYear.local, ...(narrativeGaps.some((g) => g.scope === 'statewide') && raceYear.local !== raceYear.statewide ? [raceYear.statewide] : [])]
      : [];
    const records = matrices.flatMap((m) => coverageRecords(m, 20, false));
    const counts = matrices.map((m) => coverageCounts(m));
    const recHeader = ['Indicator', 'Domain', 'Race group', 'Period', 'Vintage', 'Status', 'Value', 'Unit', 'Nebraska State Average', 'Ratio to reference', 'Reading', 'Reason there is no value', 'Reliability note', 'Ratio computed?', 'Geography', 'Source', 'Race basis'];
    // the rows are written in chunks of 2,000 and the file is assembled from Blob parts: a state-level sheet has 100,000+ rows and must not
    // become one string in memory
    const recRowXml = (r: (typeof records)[number]) => `<Row>${[
      cell(r.indicator), cell(r.domain), cell(r.race), cell(r.period), cell(r.vintage), cell(r.status), cell(r.value), cell(r.unit),
      cell(r.reference_value), cell(r.rate_ratio), cell(r.reading), cell(r.reason ?? ''), cell(r.caution ? CAUTION_SENTENCE : ''), cell(r.comparable ? 'yes' : 'no (not comparable across groups)'),
      cell(r.geography_scope), cell(r.source), cell(r.race_basis),
    ].join('')}</Row>`;
    const recChunks: string[] = [];
    for (let i = 0; i < records.length; i += 2000) recChunks.push(records.slice(i, i + 2000).map(recRowXml).join(''));
    const sum = counts.reduce((a, c) => ({ cells: a.cells + c.cells, published: a.published + c.published, suppressed: a.suppressed + c.suppressed, unreliable: a.unreliable + c.unreliable, not_published: a.not_published + c.not_published }), { cells: 0, published: 0, suppressed: 0, unreliable: 0, not_published: 0 });
    const matrixNote = `<Row>${cell(`Every race group and every year the Atlas holds for ${loc}: ${sum.published.toLocaleString('en-US')} published values; ${(sum.suppressed + sum.unreliable + sum.not_published).toLocaleString('en-US')} cells with no value, each with its reason (suppressed ${sum.suppressed.toLocaleString('en-US')}, too imprecise ${sum.unreliable.toLocaleString('en-US')}, not published ${sum.not_published.toLocaleString('en-US')}, which includes group-years the source has no row for at all; those are not listed one by one). A blank value is never a zero. Values from different vintages are listed, not combined; race groups overlap and are never added.`)}</Row>`;
    const sheet2Head = raceYear
      ? `<Worksheet ss:Name="All races and years"><Table>${titleRow}${matrixNote}<Row>${recHeader.map((h) => cell(h)).join('')}</Row>`
      : '';
    const sheet2Tail = raceYear ? '</Table></Worksheet>' : '';
    const xmlHead = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Equity Gaps"><Table>${titleRow}${sourceRow}${rolesRow}${scopeNoticeRow}${headerRow}${dataRows}</Table></Worksheet>${sheet2Head}`;
    const blob = new Blob([xmlHead, ...recChunks, `${sheet2Tail}</Workbook>`], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `equity-gaps-${resolvedZip || 'nebraska'}-${program}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloading equity gaps Excel file…');
  }

  async function handleExportDocx() {
    setExporting(true);
    try {
      const prog = GRANT_PROGRAMS.find((p) => p.key === program)?.label ?? 'Grant';
      const loc = locationLabel(resolvedCity, resolvedZip);
      const stats = resolvedZip ? zctaStats[resolvedZip] : undefined;
      const { target, reference } = roleLabels(builtRaces);
      // Section A is built by the same function as the on-screen Section A, so the Word file and the page show the same figures
      const sectionA = getSectionAFigures({ stats, rows: allRaceRows, selectedRaces: builtRaces, registry });
      const gapCitations = topGaps.map((g) => citationFor(g, registry));
      const sources = [...new Set([...sectionA.map((f) => f.source), ...gapCitations.map((c) => c.source)])];
      const raceBasisNotes = raceBasisFootnotes(topGaps, registry);
      const lines = [
        `Service Area: ${loc} · ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`,
        '',
        ...(orgName || orgMission || targetPopulation || currentPrograms
          ? ['SECTION E — EQUITY NARRATIVE', generateNarrative(), '']
          : []),
        'SECTION A — SERVICE AREA DEMOGRAPHICS',
        lmiPct != null ? `LMI Percentage: ${lmiPct.toFixed(1)}% (Source: HUD CHAS, entered by the applicant. Race basis: not applicable.)` : '',
        ...sectionA.map((f) => `${f.label}: ${f.value} (Source: ${f.source}. Vintage: ${f.vintage}. Race basis: ${f.raceBasis}.)`),
        '',
        'SECTION B — QCT ELIGIBILITY',
        qctInfo?.text ?? 'QCT eligibility is a census-tract designation; build a ZIP code to see the QCT tracts of Nebraska (verify the site\'s own tract at huduser.gov).',
        '',
        'SECTION C — TOP EQUITY GAPS',
        `Each ratio is the ${target} value divided by the ${reference} value. Direction (higher or lower is better) is stated on every line.`,
        // The full (up to 8) topGaps array, one line per indicator, each with its source, vintage and race basis.
        ...topGaps.map((g, i) => formatGapLine(g, i + 1, target, reference, registry, loc)),
        unusedRaceSelections(builtRaces).length > 0
          ? `A ratio compares two groups, so ${unusedRaceSelections(builtRaces).join(', ')} ${unusedRaceSelections(builtRaces).length === 1 ? 'is' : 'are'} not in the ratios above; every race group with data, including the ticked ones, is in Section C2.`
          : '',
        compositeSelected(builtRaces) ? `Composite group: ${COMPOSITE_NO_RATIO_SENTENCE} ${compositeDocSentence(compositeRowAvailability(topGaps, raceYear))}` : '',
        narrativeGaps.length > topGaps.length
          ? `Section C lists the ${topGaps.length} highest-ranked of ${narrativeGaps.length} ranked indicators; every ranked indicator, every race group and every year is in the Excel download.`
          : '',
        geoScopeNotice ? `Note: ${geoScopeNotice}` : '',
        ...(raceBasisNotes.length > 0
          ? ['Race and ethnicity basis:', ...raceBasisNotes.map((n) => `- ${n.caption}`)]
          : []),
        '',
        // every race group the geography has data for, and every year, for the Section C indicators and the key figure
        ...raceYearDocLines({ evidence: raceYear, gaps: topGaps, keyGap: keyFigureGap(), areaName: loc }),
        '',
        'SECTION D — LEGISLATIVE CONTEXT',
        LEGISLATIVE_CONTEXT[program],
        '',
        '---',
        'Source: Nebraska Equity Atlas (neequityatlas.com)',
        ...(sources.length > 0 ? [`Data sources cited above: ${sources.join('; ')}.`] : []),
        '',
        // Unconditional, unlike Section E's copy of this same notice: Sections
        // A-D (demographics, QCT status, equity gaps, legislative context) cite
        // real figures regardless of whether the user filled in any org profile
        // field, so this document needs the disclaimer even when Section E
        // (and its own embedded notice) is skipped entirely.
        RELIABILITY_LEGEND,
        '',
        NARRATIVE_VERIFY_NOTICE,
      ];

      const blob = await buildNeedsStatementDoc({
        title: `${prog} Needs Statement — ${loc}`,
        organization: orgName,
        lines,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `needs-statement-${resolvedZip || 'nebraska'}-${program}.docx`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Downloading needs statement…');
    } catch {
      showToast('Export failed. Please try again.');
    } finally {
      setExporting(false);
    }
  }

  // Real-geometry GeoJSON export — was previously `geometry: null` on every
  // feature (an attribute table with a GeoJSON wrapper, not actual geospatial
  // data). Looks up the resolved ZIP's centroid from the ZCTA boundary file
  // already shipped in /public/data, the same centroid-per-row convention
  // downloads-client.tsx uses for its own county GeoJSON export.
  async function handleExportGeojson() {
    setExportingGeojson(true);
    try {
      const centroids = resolvedZip ? await fetchZctaCentroids() : {};
      const centroid = resolvedZip ? centroids[resolvedZip] : undefined;
      const geometry = centroid ? { type: 'Point' as const, coordinates: centroid } : null;
      const { target, reference } = roleLabels(builtRaces);
      const data = {
        type: 'FeatureCollection',
        metadata: {
          source: 'Nebraska Equity Atlas (neequityatlas.com)',
          // Parity with the XLSX export's sourceRow and the DOCX footer's
          // unconditional notice — this file also leaves the tool's domain.
          disclaimer: 'Verify figures against source data before citing in a funding application.',
          location: resolvedCity || resolvedZip || 'Nebraska',
          target_group: target,
          reference_group: reference,
          ratio_definition: `rate_ratio = ${target} value divided by ${reference} value`,
          generated: new Date().toISOString(),
          ...(geometry
            ? {}
            : {
                note: 'No ZIP-level geometry available for this selection (a statewide/city/county/tract view, or a ZIP code not found in the Nebraska ZCTA boundary file) — features below carry no geometry.',
              }),
        },
        features: narrativeGaps.map((g) => {
          const c = citationFor(g, registry);
          const r = describeGap(g, target, reference);
          const ind = findIndicatorFor(raceYear, g);
          return {
            type: 'Feature' as const,
            properties: {
              indicator: g.label,
              indicator_id: g.indicator_id,
              target_value: g.black,
              reference_value: g.white,
              rate_ratio: g.rate_ratio,
              direction: r.directionLabel,
              reading: r.sentence,
              geography_scope: g.scope ?? 'statewide',
              vintage: c.vintage,
              source: c.source,
              race_basis: c.raceBasis,
              domain: g.domain,
              // every race group and every period of this indicator: the published value or the reason there is none
              race_year: ind
                ? ind.races.map((s) => ({
                    race: s.label,
                    values: trendOf(ind, s.race).map((p) => ({ period: p.period, vintage: p.vintage, status: p.status, value: p.value, reason: p.reason, ...(p.caution ? { reliability_note: CAUTION_SENTENCE } : {}) })),
                  }))
                : null,
              race_year_note: ind ? null : 'Not available: this figure comes from a source file that holds one target/reference pair for one year.',
            },
            geometry,
          };
        }),
      };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/geo+json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `equity-data-${resolvedZip || 'nebraska'}.geojson`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Downloading GeoJSON…');
    } finally {
      setExportingGeojson(false);
    }
  }

  // ============= Render =========================================================

  const prog = GRANT_PROGRAMS.find((p) => p.key === program);
  const today = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  // builtRaces, not live selectedRaces -- see handleBuild()'s comment and
  // generateNarrative()'s matching note. Screenshot-confirmed live: without
  // this, toggling Target Population checkboxes after Build (no rebuild)
  // relabeled an unchanged "1.64x Uninsured Rate" result, computed from
  // Black vs. White, as "Source: ... Asian, American Indian/Alaska Native".
  const compLabel = builtRaces.length > 0 ? builtRaces.join(', ') : '[Target Population]';
  // Surfaces Bug A (derivePrimaryComparisonRaceKeys()'s comment has the full
  // root cause) to the user instead of leaving it silent: when every
  // displayed gap's scope is 'statewide' under a ZIP/County heading, Top
  // Equity Gaps is not showing data for the geography the user actually
  // asked about -- most often because 'Nebraska State Average' (checked by
  // default) was the first selected race, and it has no row at ZIP or county
  // level in the source files (getZctaGaps()/getCountyGaps() both already
  // document this same limitation).
  //
  // Previously this only fired when EVERY displayed gap was statewide
  // (topGaps.every(...)). Found live (Round C audit): county mode routinely
  // mixes one real local indicator (DEM005, Linguistic Isolation) with
  // several statewide-fallback indicators in the same numbered list -- the
  // moment even one item is genuinely local, .every() goes false and the
  // notice disappears entirely, even though most of the list is still
  // statewide data silently standing in for local data (confirmed on
  // Thurston County: a real 11.28x Linguistic Isolation figure shown
  // alongside two Nebraska-wide averages with zero disclosure). Now checks
  // for a partial mix too, with its own wording, so a mix is never silent.
  //
  // City mode used to always show the unconditional "no city-specific data
  // yet" notice, since no source ever had any. "Wire all data for use" gave
  // Lincoln/Omaha real city-level data (see getCountyCityGaps()); every
  // other typed city name still has none. City now shares the same
  // all/partial/none logic as zip/county/qct below instead of a hardcoded
  // always-statewide message, so Lincoln/Omaha builds get an honest
  // disclosure (or none, when every figure is genuinely local) instead of a
  // notice that's now sometimes simply wrong.
  let geoScopeNotice: string | null = null;
  if (topGaps.length > 0 && (geoMode === 'zip' || geoMode === 'qct' || geoMode === 'county' || geoMode === 'city' || geoMode === 'tract')) {
    const geoNoun =
      geoMode === 'county' ? 'this county' : geoMode === 'city' ? 'this city' : geoMode === 'tract' ? 'this Census tract' : 'this ZIP code';
    const specificAdj =
      geoMode === 'county' ? 'county-specific' : geoMode === 'city' ? 'city-specific' : geoMode === 'tract' ? 'tract-specific' : 'ZIP-specific';
    const allStatewide = topGaps.every((g) => g.scope === 'statewide');
    const anyStatewide = topGaps.some((g) => g.scope === 'statewide');
    geoScopeNotice = allStatewide
      ? `These figures are Nebraska statewide averages, not ${specificAdj} data: the population group(s) selected have no usable data at ${geoNoun}.`
      : anyStatewide
        ? `Some of the figures below are Nebraska statewide averages, not specific to ${geoNoun}: not every indicator has local data for the population group(s) selected.`
        : null;
    // a failed load is not "no usable data": say what failed
    if (loadNotice) geoScopeNotice = loadNotice;
  }

  return (
    <div
      className="gb-root"
      style={{
        fontFamily: "'Public Sans', system-ui, sans-serif",
        padding: '1.5rem var(--gb-pad-x, 1.5rem)',
        maxWidth: '1200px',
        margin: '0 auto',
      }}
    >
      {/* Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: '1rem',
            right: '1rem',
            zIndex: 50,
            background: '#ecf3ec',
            border: '1px solid #00A91C',
            borderLeft: '4px solid #00A91C',
            borderRadius: '4px',
            padding: '0.75rem 1rem',
            maxWidth: '320px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
          }}
        >
          <p style={{ margin: 0, fontSize: '0.875rem' }}>{toast}</p>
        </div>
      )}

      {/* 2026-12-18: Grant Builder had no responsive layout anywhere in this file -- confirmed
          live on a real phone (not just emulation): the fixed 320px left panel and the
          non-wrapping flex row forced the whole page into horizontal scroll, with the results
          panel squeezed into an unusable sliver. Same fix pattern budget-client.tsx already uses
          (a component-scoped <style> tag with !important, since these are inline styles) rather
          than touching the shared app/globals.css. */}
      <style>{`@media (max-width: 640px) {
        .gb-two-col { flex-direction: column !important; align-items: stretch !important; }
        /* stretch: in a column a flex-start item is as wide as its content, so the results column grew to its widest table (1,700 px at 375 px)
           and the page scrolled sideways; stretched, it is as wide as the page and each table scrolls inside its own overflow wrapper */
        .gb-left-panel { width: 100% !important; }
        .gb-ref-table th, .gb-ref-table td { padding: 6px 4px !important; }
      }
      /* R9 F3: on a phone every control is at least 44 px tall with a 44 px hit area (live gate: 46 of 64 controls were 18-39 px). Inline styles
         set the sizes, hence !important; nothing outside this phone breakpoint changes. A checkbox sits in a label that is 44 px tall and full width,
         so the whole row is the hit area. R12: the input itself is 44 x 44 too (the live re-test measures the input, and a 24 px input failed 32 times):
         the visible box is still 24 px, drawn by a transparent 10 px border with the fill clipped to the padding box; the negative margins keep the box
         and the label text where they were. The checkmark is a URL-encoded SVG, because this text may hold no quote character. */
      @media (max-width: 640px) {
        .gb-root select,
        .gb-root textarea,
        .gb-root input:not([type=checkbox]):not([type=radio]),
        .gb-root button,
        .gb-root summary { min-height: 44px !important; box-sizing: border-box !important; }
        .gb-root button { min-width: 44px !important; display: inline-flex !important; align-items: center !important; justify-content: center !important; }
        .gb-root summary { display: flex !important; align-items: center !important; }
        .gb-root label.gb-check { display: flex !important; align-items: center !important; min-height: 44px !important; width: 100% !important; box-sizing: border-box !important; }
        .gb-root input[type=checkbox] { -webkit-appearance: none !important; appearance: none !important; box-sizing: border-box !important; width: 44px !important; height: 44px !important; margin: 0 -10px !important; flex-shrink: 0 !important; border: 10px solid transparent !important; border-radius: 14px !important; background-color: #fff; background-clip: padding-box; background-repeat: no-repeat; background-position: center; background-size: 16px 16px; box-shadow: inset 0 0 0 2px #565c65; cursor: pointer; }
        .gb-root input[type=checkbox]:checked { background-color: #005ea2; box-shadow: inset 0 0 0 2px #005ea2; background-image: url(data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2016%2016%22%3E%3Cpath%20d%3D%22M3%208.5l3.2%203.2L13%204.8%22%20fill%3D%22none%22%20stroke%3D%22%23fff%22%20stroke-width%3D%222.2%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%2F%3E%3C%2Fsvg%3E); }
        .gb-root input[type=checkbox]:focus-visible { outline: 3px solid #2491ff; outline-offset: -3px; }
      }`}</style>

      {/* Two-column layout */}
      <div className="gb-two-col" style={{ display: 'flex', gap: '1.5rem', alignItems: 'flex-start' }}>
        {/* LEFT: Input panel (320px on desktop, full width on mobile) */}
        <div
          className="gb-left-panel"
          style={{
            width: '320px',
            flexShrink: 0,
            background: '#fff',
            border: '1px solid #b1b4b6',
            borderRadius: '4px',
            overflow: 'hidden',
          }}
        >
          {/* Panel header */}
          <div style={{ background: '#005EA2', color: '#fff', padding: '12px 16px' }}>
            <div
              style={{
                fontSize: '11px',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                opacity: 0.75,
                marginBottom: 4,
              }}
            >
              Grant Builder
            </div>
            <div style={{ fontSize: '15px', fontWeight: 700 }}>Build a Grant Packet</div>
            <div style={{ fontSize: '12px', opacity: 0.85, marginTop: 2 }}>
              Enter a location to get started
            </div>
          </div>

          {/* Input fields */}
          <div style={{ padding: '16px' }}>
            {/* Geography type selector — all 5 levels (item 3 fix) */}
            <div style={{ marginBottom: '12px' }}>
              <label
                htmlFor="gb-geo-mode"
                style={{
                  display: 'block',
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '4px',
                }}
              >
                Geography Level
              </label>
              <select
                id="gb-geo-mode"
                value={geoMode}
                onChange={(e) => setGeoMode(e.target.value as GeoMode)}
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '7px 10px',
                  fontSize: '14px',
                  border: '1px solid #b1b4b6',
                  borderRadius: '4px',
                  fontFamily: 'inherit',
                  boxSizing: 'border-box',
                  background: '#fff',
                }}
              >
                {GEO_MODES.map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            {/* ZIP / City input */}
            <div style={{ marginBottom: '12px' }}>
              <label
                htmlFor="gb-location"
                style={{
                  display: 'block',
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '4px',
                }}
              >
                {geoMode === 'statewide'
                  ? 'Service Area'
                  : geoMode === 'county'
                  ? 'County Name'
                  : geoMode === 'city'
                  ? 'City or Place Name'
                  : geoMode === 'tract'
                  ? 'Census Tract (11-digit GEOID)'
                  : geoMode === 'qct'
                  ? 'QCT Area (enter ZIP in QCT county)'
                  : 'ZIP Code or City'}
              </label>
              <input
                id="gb-location"
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !loading) void handleBuild();
                }}
                placeholder={
                  geoMode === 'statewide'
                    ? 'Nebraska (auto-filled)'
                    : geoMode === 'county'
                    ? 'e.g. Douglas County'
                    : geoMode === 'city'
                    ? 'e.g. Omaha'
                    : geoMode === 'tract'
                    ? 'e.g. 31055000200'
                    : geoMode === 'qct'
                    ? 'e.g. 68104 (North Omaha QCT)'
                    : '68102 (North Omaha)'
                }
                readOnly={geoMode === 'statewide'}
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '7px 10px',
                  fontSize: '14px',
                  border: '1px solid #b1b4b6',
                  borderRadius: '4px',
                  fontFamily: 'inherit',
                  boxSizing: 'border-box',
                  background: geoMode === 'statewide' ? '#f7f7f7' : undefined,
                }}
              />
            </div>

            {/* Grant program */}
            <div style={{ marginBottom: '12px' }}>
              <label
                htmlFor="gb-program"
                style={{
                  display: 'block',
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '4px',
                }}
              >
                Grant Program Type
              </label>
              <select
                id="gb-program"
                value={program}
                onChange={(e) => setProgram(e.target.value as ProgramKey)}
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '7px 10px',
                  fontSize: '14px',
                  border: '1px solid #b1b4b6',
                  borderRadius: '4px',
                  fontFamily: 'inherit',
                  boxSizing: 'border-box',
                  background: '#fff',
                }}
              >
                {GRANT_PROGRAMS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            {/* GB-03: Federal Program Type dropdown */}
            <div style={{ marginBottom: '12px' }}>
              <label
                htmlFor="gb-program-type"
                style={{
                  display: 'block',
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '4px',
                }}
              >
                Federal Program Type
              </label>
              <select
                id="gb-program-type"
                value={programType}
                onChange={(e) => setProgramType(e.target.value)}
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '7px 10px',
                  fontSize: '14px',
                  border: '1px solid #b1b4b6',
                  borderRadius: '4px',
                  fontFamily: 'inherit',
                  boxSizing: 'border-box',
                  background: '#fff',
                }}
              >
                {['HUD CDBG', 'DOL WIOA', 'USDA RCDI', 'ARP', 'Title I'].map((pt) => (
                  <option key={pt} value={pt}>
                    {pt}
                  </option>
                ))}
              </select>
            </div>

            {/* GB-06: Manual LMI% input (HUD CHAS — no static file available) */}
            <div style={{ marginBottom: '12px' }}>
              <label
                htmlFor="gb-lmi"
                style={{
                  display: 'block',
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '4px',
                }}
              >
                LMI % (from HUD CHAS — enter manually)
              </label>
              <input
                id="gb-lmi"
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={lmiManual}
                onChange={(e) => setLmiManual(e.target.value)}
                placeholder="e.g. 51.0"
                style={{
                  display: 'block',
                  width: '100%',
                  padding: '7px 10px',
                  fontSize: '14px',
                  border: '1px solid #b1b4b6',
                  borderRadius: '4px',
                  fontFamily: 'inherit',
                  boxSizing: 'border-box',
                }}
              />
              <div style={{ fontSize: '11px', color: '#71767A', marginTop: '3px' }}>
                Source: HUD CHAS table at huduser.gov. ≥51% = CDBG-eligible LMI area.
              </div>
            </div>

            {/* Domain selector — all 13 canonical domains (item 1 fix) */}
            <div style={{ marginBottom: '16px' }}>
              <div
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '6px',
                }}
              >
                Equity Domains
              </div>
              <div
                style={{
                  border: '1px solid #b1b4b6',
                  borderRadius: '4px',
                  padding: '6px 10px',
                  background: '#fff',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  maxHeight: '180px',
                  overflowY: 'auto',
                }}
              >
                {ALL_DOMAINS.map((domain) => (
                  <label
                    key={domain}
                    htmlFor={`gb-domain-${domain}`}
                    className="gb-check"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: '12px',
                      cursor: 'pointer',
                      color: '#3D4551',
                    }}
                  >
                    <input
                      id={`gb-domain-${domain}`}
                      type="checkbox"
                      value={domain}
                      aria-label={DOMAIN_LABELS[domain]}
                      checked={selectedDomains.includes(domain)}
                      onChange={(e) =>
                        setSelectedDomains((prev) =>
                          e.target.checked ? [...prev, domain] : prev.filter((d) => d !== domain),
                        )
                      }
                    />
                    {DOMAIN_LABELS[domain]}
                  </label>
                ))}
              </div>
              <div style={{ fontSize: '11px', color: '#71767A', marginTop: '3px' }}>
                Every ticked domain is read at the level you pick (state, county, city, ZIP or tract); where a level has no race-specific figure for a domain, statewide figures are used and flagged.
              </div>
            </div>

            {/* Target Population Groups (race multi-select) */}
            <div style={{ marginBottom: '16px' }}>
              <div
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '6px',
                }}
              >
                Target Population Groups
              </div>
              <div
                style={{
                  border: '1px solid #b1b4b6',
                  borderRadius: '4px',
                  padding: '8px 10px',
                  background: '#fff',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '5px',
                }}
              >
                {RACE_GROUPS.map((race) => (
                  <label
                    key={race}
                    htmlFor={`gb-race-${RACE_GROUP_KEY_MAP[race]}`}
                    className="gb-check"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: '13px',
                      cursor: 'pointer',
                      color: '#3D4551',
                    }}
                  >
                    <input
                      id={`gb-race-${RACE_GROUP_KEY_MAP[race]}`}
                      type="checkbox"
                      value={RACE_GROUP_KEY_MAP[race]}
                      aria-label={race}
                      checked={selectedRaces.includes(race)}
                      onChange={(e) =>
                        setSelectedRaces((prev) =>
                          e.target.checked
                            ? ([...prev, race] as RaceGroup[])
                            : prev.filter((r) => r !== race),
                        )
                      }
                    />
                    {race}
                  </label>
                ))}
              </div>
            </div>

            {/* Org profile fields (GB-14 fix) */}
            <div
              style={{
                borderTop: '1px solid #DFE1E2',
                paddingTop: '12px',
                marginBottom: '12px',
              }}
            >
              <div
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '8px',
                }}
              >
                Organization Profile
              </div>
              <div style={{ marginBottom: '8px' }}>
                <label
                  htmlFor="gb-orgname"
                  style={{ display: 'block', fontSize: '11px', color: '#71767A', marginBottom: 2 }}
                >
                  Organization Name
                </label>
                <input
                  id="gb-orgname"
                  type="text"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="e.g. Community Action of Nebraska"
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '6px 8px',
                    fontSize: '13px',
                    border: '1px solid #b1b4b6',
                    borderRadius: '4px',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div style={{ marginBottom: '8px' }}>
                <label
                  htmlFor="gb-mission"
                  style={{ display: 'block', fontSize: '11px', color: '#71767A', marginBottom: 2 }}
                >
                  Mission Statement
                </label>
                <textarea
                  id="gb-mission"
                  value={orgMission}
                  onChange={(e) => setOrgMission(e.target.value)}
                  placeholder="e.g. advance racial equity and economic opportunity…"
                  rows={2}
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '6px 8px',
                    fontSize: '13px',
                    border: '1px solid #b1b4b6',
                    borderRadius: '4px',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                    resize: 'vertical',
                  }}
                />
              </div>
              <div style={{ marginBottom: '8px' }}>
                <label
                  htmlFor="gb-targetpop"
                  style={{ display: 'block', fontSize: '11px', color: '#71767A', marginBottom: 2 }}
                >
                  Target Population
                </label>
                <input
                  id="gb-targetpop"
                  type="text"
                  value={targetPopulation}
                  onChange={(e) => setTargetPopulation(e.target.value)}
                  placeholder="e.g. Black families, low-income youth"
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '6px 8px',
                    fontSize: '13px',
                    border: '1px solid #b1b4b6',
                    borderRadius: '4px',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div style={{ marginBottom: '8px' }}>
                <label
                  htmlFor="gb-servicearea"
                  style={{ display: 'block', fontSize: '11px', color: '#71767A', marginBottom: 2 }}
                >
                  Geographic Service Area
                </label>
                <input
                  id="gb-servicearea"
                  type="text"
                  value={orgServiceArea}
                  onChange={(e) => setOrgServiceArea(e.target.value)}
                  placeholder="e.g. North Omaha, Douglas County"
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '6px 8px',
                    fontSize: '13px',
                    border: '1px solid #b1b4b6',
                    borderRadius: '4px',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
              <div style={{ marginBottom: '8px' }}>
                <label
                  htmlFor="gb-programs"
                  style={{ display: 'block', fontSize: '11px', color: '#71767A', marginBottom: 2 }}
                >
                  Current Programs
                </label>
                <textarea
                  id="gb-programs"
                  value={currentPrograms}
                  onChange={(e) => setCurrentPrograms(e.target.value)}
                  placeholder="e.g. workforce training, housing counseling, youth mentorship"
                  rows={2}
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: '6px 8px',
                    fontSize: '13px',
                    border: '1px solid #b1b4b6',
                    borderRadius: '4px',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                    resize: 'vertical',
                  }}
                />
              </div>
            </div>

            {/* Build button */}
            <button
              onClick={() => void handleBuild()}
              disabled={loading}
              style={{
                display: 'block',
                width: '100%',
                padding: '10px 16px',
                fontSize: '14px',
                fontWeight: 700,
                background: loading ? '#71767A' : '#005EA2',
                color: '#fff',
                border: 'none',
                borderRadius: '4px',
                cursor: loading ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
                letterSpacing: '0.02em',
              }}
            >
              {loading ? 'Building…' : 'Build Needs Statement'}
            </button>

            {/* Export formats */}
            <div
              style={{
                marginTop: '16px',
                borderTop: '1px solid #DFE1E2',
                paddingTop: '12px',
              }}
            >
              <div
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#71767A',
                  marginBottom: '8px',
                }}
              >
                Export Format
              </div>
              {(['docx', 'xlsx', 'pdf', 'geojson'] as const).map((fmt) => (
                <label
                  key={fmt}
                  htmlFor={`gb-export-${fmt}`}
                  className="gb-check"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 6,
                    fontSize: '13px',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    id={`gb-export-${fmt}`}
                    type="checkbox"
                    value={fmt}
                    aria-label={EXPORT_FORMAT_LABELS[fmt]}
                    checked={exportFormats[fmt]}
                    onChange={(e) =>
                      setExportFormats((prev) => ({ ...prev, [fmt]: e.target.checked }))
                    }
                  />
                  {EXPORT_FORMAT_LABELS[fmt]}
                </label>
              ))}
            </div>

            {/* 2026-12-18 (contract-law-informed features): two reference tools for first-time
                grantees, scoped as general education -- not compliance or legal advice. Most of
                what a procurement-contract-law reference covers (FAR, bid protests, CAS) governs
                federal PROCUREMENT contracts, a different legal framework from GRANTS, which are
                mostly governed by 2 CFR 200 (Uniform Guidance). Both components below carry an
                explicit "read your actual award terms" disclaimer for that reason. */}
            <GrantClauseGlossary />
            <GrantReadinessChecklist />
          </div>
        </div>

        {/* RIGHT: Preview panel */}
        <div style={{ flex: 1, minWidth: 0 }}>
          {!built && !loading ? (
            /* Empty state */
            <div
              style={{
                background: '#F0F0F0',
                border: '2px dashed #b1b4b6',
                borderRadius: '4px',
                padding: '48px 32px',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: '32px', marginBottom: '12px', color: '#71767A' }}><Icon icon={ClipboardList} size={32} strokeWidth={1.75} /></div>
              <div
                style={{
                  fontSize: '16px',
                  fontWeight: 700,
                  color: '#3D4551',
                  marginBottom: 8,
                }}
              >
                Your Needs Statement Will Appear Here
              </div>
              <div style={{ fontSize: '14px', color: '#71767A' }}>
                Enter a ZIP code or city name, select a grant program and target population groups,
                then click &ldquo;Build Needs Statement.&rdquo;
              </div>
            </div>
          ) : loading ? (
            /* Loading state */
            <div
              style={{
                background: '#fff',
                border: '1px solid #b1b4b6',
                borderRadius: '4px',
                padding: '48px 32px',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: '14px', color: '#71767A' }}>
                Generating needs statement from Nebraska equity data…
              </div>
            </div>
          ) : (
            /* Built state */
            <div
              style={{
                background: '#fff',
                border: '1px solid #b1b4b6',
                borderRadius: '4px',
                overflow: 'hidden',
              }}
            >
              {/* Preview header */}
              <div style={{ background: '#005EA2', color: '#fff', padding: '12px 16px' }}>
                <div
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                    opacity: 0.75,
                    marginBottom: 4,
                  }}
                >
                  Auto-Generated Needs Statement
                </div>
                <div style={{ fontSize: '15px', fontWeight: 700 }}>
                  {resolvedCity && resolvedZip && resolvedCity !== resolvedZip && resolvedCity !== `ZIP ${resolvedZip}`
                    ? `${resolvedCity} — ZIP ${resolvedZip}`
                    : resolvedZip
                      ? `ZIP ${resolvedZip}`
                      : resolvedCity || 'Nebraska'}
                </div>
                <div style={{ fontSize: '12px', opacity: 0.85, marginTop: 2 }}>
                  {prog?.label} Eligibility Assessment · {today} · Nebraska Equity Atlas
                </div>
              </div>

              {/* Sections */}
              <div style={{ padding: '16px' }}>
                {/* Section A */}
                <SectionBlock title="A — Service Area Demographics" icon={BarChart3}>
                  <SectionAContent
                    zip={resolvedZip}
                    stats={resolvedZip ? zctaStats[resolvedZip] : undefined}
                    lmiPct={lmiPct}
                    allRaceRows={allRaceRows}
                    selectedRaces={builtRaces}
                    registry={registry}
                  />
                </SectionBlock>

                {/* Section B */}
                <SectionBlock title="B — QCT Eligibility" icon={Tag}>
                  <SectionBContent zip={resolvedZip} qct={qctInfo} />
                </SectionBlock>

                {/* Section C */}
                <SectionBlock title="C — Top Equity Gaps" icon={Zap}>
                  <SectionCContent
                    gaps={topGaps}
                    progLabel={prog?.label ?? ''}
                    compLabel={compLabel}
                    scopeNotice={geoScopeNotice}
                    builtRaces={builtRaces}
                    registry={registry}
                    evidence={raceYear}
                  />
                </SectionBlock>

                {/* Section D */}
                <SectionBlock title="D — Legislative Context" icon={ScrollText}>
                  <p
                    style={{
                      fontSize: '13px',
                      color: '#3D4551',
                      margin: 0,
                      lineHeight: 1.6,
                    }}
                  >
                    {LEGISLATIVE_CONTEXT[program]}
                  </p>
                </SectionBlock>

                {/* Section E — Equity Narrative (GB-14 fix) */}
                <SectionBlock title="E — Equity Narrative" icon={PenLine}>
                  {orgName || orgMission || targetPopulation || currentPrograms ? (
                    <>
                      {/* 2026-12-18 (urban-planning-informed feature): a needs narrative is
                          persuasive framing of the problem and the organization's fit to solve
                          it -- in Hopkins's planning-mechanism terms, a "vision" document, not a
                          "strategy" (it doesn't lay out a phased, contingent plan). Labeled so
                          the user knows what kind of document this pairs best with. */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: '0.5rem',
                          padding: '8px 10px',
                          marginBottom: '10px',
                          backgroundColor: '#F0F6FB',
                          border: '1px solid #B6D4EC',
                          borderRadius: '4px',
                          fontSize: '11px',
                          color: '#162E51',
                          lineHeight: 1.5,
                        }}
                      >
                        <Icon icon={Compass} size={16} style={{ marginTop: 1 }} />
                        <span>
                          <strong>This reads as a vision document</strong> — persuasive framing of
                          the need and your fit to address it. Pairs best with a funder weighing
                          impact and story over phased milestones; add your own project-scope
                          section for a funder that wants a detailed implementation plan.
                        </span>
                      </div>
                      <p
                        style={{
                          fontSize: '13px',
                          color: '#3D4551',
                          margin: 0,
                          lineHeight: 1.7,
                          whiteSpace: 'pre-line',
                        }}
                      >
                        {generateNarrative()}
                      </p>
                    </>
                  ) : (
                    <p style={{ fontSize: '13px', color: '#71767A', margin: 0 }}>
                      Fill in the Organization Profile fields on the left to generate a customized
                      equity narrative for this grant program.
                    </p>
                  )}
                </SectionBlock>

                {/* Section F — HP2030 Benchmarks (GW-01) */}
                {hp2030Matches.length > 0 && (
                  <SectionBlock title="F — Benchmarks (Healthy People 2030 and comparison values)" icon={Target}>
                    <div>
                      {zctaEquityScore !== null && (
                        <div style={{ marginBottom: '8px', fontSize: '12px', color: '#71767A' }}>
                          ZIP {resolvedZip} Black population concentration:{' '}
                          <strong style={{ color: '#005EA2' }}>percentile {zctaEquityScore} of 100</strong>{' '}
                          among Nebraska ZIP codes (ranked by the share of residents who are Black). This shows where Black
                          residents live; it is not a measure of disparity, need or displacement risk.
                        </div>
                      )}
                      {hp2030Matches.slice(0, 4).map((m) => (
                        <div
                          key={m.key}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'flex-start',
                            padding: '7px 10px',
                            borderRadius: '4px',
                            marginBottom: '6px',
                            background:
                              m.targetMet === null
                                ? '#F0F0F0'
                                : m.targetMet
                                  ? '#ECFFF1'
                                  : '#FEF0EB',
                            borderLeft: `3px solid ${m.targetMet === null ? '#71767A' : m.targetMet ? '#00A91C' : '#D54309'}`,
                          }}
                        >
                          <div style={{ flex: 1, paddingRight: 12 }}>
                            <div
                              style={{ fontSize: '12px', fontWeight: 600, color: '#3D4551' }}
                            >
                              {m.entry.objective_id}:{' '}
                              {firstSentence(m.entry.description)}
                            </div>
                            <div style={{ fontSize: '11px', color: '#71767A', marginTop: 2 }}>
                              {benchmarkTargetText(m.entry, formatHp2030Value(m.key, m.entry.target))}
                            </div>
                          </div>
                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            {m.blackValue != null ? (
                              <>
                                <div
                                  style={{
                                    fontSize: '14px',
                                    fontWeight: 800,
                                    color: m.targetMet ? '#00A91C' : '#D54309',
                                  }}
                                >
                                  {formatHp2030Value(m.key, m.blackValue)}
                                </div>
                                <div style={{ fontSize: '11px', color: '#71767A' }}>current</div>
                              </>
                            ) : (
                              <div style={{ fontSize: '12px', color: '#71767A' }}>No data available</div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </SectionBlock>
                )}

                {/* Export buttons */}
                <div
                  style={{
                    display: 'flex',
                    gap: 10,
                    marginTop: 16,
                    paddingTop: 12,
                    borderTop: '1px solid #DFE1E2',
                  }}
                >
                  {exportFormats.docx && (
                    <button
                      onClick={() => void handleExportDocx()}
                      disabled={exporting}
                      style={{
                        padding: '8px 16px',
                        fontSize: '13px',
                        fontWeight: 700,
                        background: exporting ? '#71767A' : '#005EA2',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '4px',
                        cursor: exporting ? 'not-allowed' : 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      {exporting ? 'Exporting…' : <><Icon icon={Download} /> Download Word (.docx)</>}
                    </button>
                  )}
                  {exportFormats.xlsx && (
                    <button
                      onClick={handleExportXlsx}
                      disabled={topGaps.length === 0}
                      title={topGaps.length === 0 ? 'Generate needs statement first to export data' : 'Download equity gaps as Excel (.xlsx)'}
                      style={{
                        padding: '8px 16px',
                        fontSize: '13px',
                        fontWeight: 700,
                        background: topGaps.length === 0 ? '#71767A' : '#005EA2',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '4px',
                        cursor: topGaps.length === 0 ? 'not-allowed' : 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      <Icon icon={Download} /> Download Excel (.xlsx)
                    </button>
                  )}
                  {exportFormats.pdf && (
                    <button
                      onClick={() => window.print()}
                      style={{
                        padding: '8px 16px',
                        fontSize: '13px',
                        fontWeight: 700,
                        background: '#005EA2',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '4px',
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      <Icon icon={Printer} /> Print / Save as PDF
                    </button>
                  )}
                  {exportFormats.geojson && (
                    <button
                      onClick={() => void handleExportGeojson()}
                      disabled={exportingGeojson}
                      style={{
                        padding: '8px 16px',
                        fontSize: '13px',
                        fontWeight: 700,
                        background: exportingGeojson ? '#71767A' : '#1B6B2B',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '4px',
                        cursor: exportingGeojson ? 'not-allowed' : 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      {exportingGeojson ? 'Exporting…' : <><Icon icon={Download} /> Export GeoJSON</>}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom reference table */}
      <div style={{ marginTop: '2rem' }}>
        <h3
          style={{
            fontSize: '14px',
            fontWeight: 700,
            color: '#3D4551',
            marginBottom: '12px',
            textTransform: 'uppercase',
            letterSpacing: '0.08em',
          }}
        >
          Federal Grant Program Reference
        </h3>
        <ScrollableTable label="Federal grant program reference: program, agency, key data sections and data source">
          <table
            className="gb-ref-table"
            style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}
          >
            <thead>
              <tr style={{ background: '#F0F0F0' }}>
                {['Program', 'Agency', 'Key Data Sections', 'Data Source'].map((h) => (
                  <th
                    key={h}
                    style={{
                      padding: '8px 12px',
                      textAlign: 'left',
                      fontSize: '11px',
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: '0.06em',
                      color: '#71767A',
                      borderBottom: '2px solid #b1b4b6',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PROGRAM_REF_TABLE.map((row, i) => (
                <tr key={i} style={{ background: i % 2 === 0 ? '#fff' : '#F9F9F9' }}>
                  <td
                    style={{
                      padding: '8px 12px',
                      fontWeight: 600,
                      color: '#005EA2',
                      borderBottom: '1px solid #DFE1E2',
                    }}
                  >
                    {row.program}
                  </td>
                  <td
                    style={{
                      padding: '8px 12px',
                      color: '#3D4551',
                      borderBottom: '1px solid #DFE1E2',
                    }}
                  >
                    {row.agency}
                  </td>
                  <td
                    style={{
                      padding: '8px 12px',
                      color: '#3D4551',
                      borderBottom: '1px solid #DFE1E2',
                    }}
                  >
                    {row.sections}
                  </td>
                  <td
                    style={{
                      padding: '8px 12px',
                      color: '#71767A',
                      fontFamily: 'monospace',
                      fontSize: '11px',
                      borderBottom: '1px solid #DFE1E2',
                    }}
                  >
                    {row.db}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollableTable>
        <div style={{ marginTop: '10px', display: 'flex', flexWrap: 'wrap', gap: '6px 14px', fontSize: '11px', color: '#71767A' }}>
          <span>Acronyms used above:</span>
          {(['cdbg', 'lmi', 'qct', 'sdoh', 'wioa', 'voca'] as const).map((key) => (
            <GlossaryTerm key={key} glossaryKey={key}>
              {key.toUpperCase()}
            </GlossaryTerm>
          ))}
        </div>
      </div>
    </div>
  );
}

// ============= Sub-components =================================================

function SectionBlock({
  title,
  icon: SectionIcon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        marginBottom: '14px',
        border: '1px solid #DFE1E2',
        borderRadius: '4px',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          background: '#F0F0F0',
          padding: '7px 12px',
          borderBottom: '1px solid #DFE1E2',
        }}
      >
        <span style={{ fontSize: '12px', fontWeight: 700, color: '#3D4551' }}>
          <Icon icon={SectionIcon} /> {title}
        </span>
      </div>
      <div style={{ padding: '12px' }}>{children}</div>
    </div>
  );
}

// ============= Contract-law-informed reference tools ===========================
// Scoped as general education for a first-time grantee, not compliance/legal advice. Most
// procurement-contract-law material (FAR, bid protests, CAS) governs federal PROCUREMENT
// contracts -- a different legal framework from GRANTS, mostly governed by 2 CFR 200 (Uniform
// Guidance). Both components below state that distinction and carry a "read your actual award
// terms" disclaimer rather than asserting what a specific award document says.

const GRANT_CLAUSES: { term: string; plain: string }[] = [
  {
    term: 'Reporting covenant',
    plain:
      'A promise in the award agreement that you will submit progress or financial reports on a set schedule (often quarterly). Missing a reporting deadline is one of the most common reasons an award gets flagged — put the dates on your calendar the day you sign.',
  },
  {
    term: 'Period of performance',
    plain:
      'The window of time during which you can actually spend the money and the work has to happen. Costs outside this window are usually not reimbursable, even if the work was related to the grant.',
  },
  {
    term: 'Match / cost-share requirement',
    plain:
      'A requirement that your organization contribute some of its own money, staff time, or in-kind resources alongside the grant funds (e.g., "25% match"). Track match contributions as carefully as the grant spending itself — funders audit this.',
  },
  {
    term: 'Allowable costs',
    plain:
      'Expenses the funder will actually reimburse or let you count toward the budget. What counts varies by funder and by cost category — check the award\'s specific budget rules (and 2 CFR 200 Subpart E for federal funds) before assuming an expense qualifies.',
  },
  {
    term: 'Drawdown / reimbursement basis',
    plain:
      'How you actually get the money: some awards pay you in advance (a "drawdown" against an approved budget), others only reimburse you after you\'ve already spent and documented the cost. This changes your organization\'s cash-flow planning significantly.',
  },
  {
    term: 'Termination for convenience',
    plain:
      'A clause letting the funder end the award early even if you haven\'t done anything wrong — usually because their own funding or priorities changed. It typically entitles you to be paid for allowable costs already incurred, not for the full remaining award.',
  },
  {
    term: 'Indemnification',
    plain:
      'A clause where one party agrees to cover the other\'s losses from certain claims (e.g., you agree to cover the funder\'s legal costs if your program causes harm to a third party). These clauses can carry real financial exposure — have someone who understands your insurance coverage review this specifically.',
  },
  {
    term: 'Single Audit requirement',
    plain:
      'If your organization spends $1,000,000 or more in federal awards in a fiscal year beginning on or after October 1, 2024 ($750,000 for earlier fiscal years; combined across all federal funding), federal rules require an independent "Single Audit" of your whole organization\'s federal spending, not just this one grant.',
  },
];

function GrantClauseGlossary() {
  const [open, setOpen] = useState(false);
  return (
    <details
      open={open}
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
      style={{ marginBottom: '14px', border: '1px solid #DFE1E2', borderRadius: '4px', overflow: 'hidden' }}
    >
      <summary
        style={{
          background: '#F0F0F0',
          padding: '7px 12px',
          fontSize: '12px',
          fontWeight: 700,
          color: '#3D4551',
          cursor: 'pointer',
          userSelect: 'none',
        }}
      >
        <Icon icon={BookOpen} /> What does that clause mean?
      </summary>
      <div style={{ padding: '12px' }}>
        <p style={{ margin: '0 0 10px', fontSize: '11px', color: '#71767A', lineHeight: 1.5 }}>
          Plain-language explanations of terms you may see in a grant award agreement. This is
          general education, not legal or compliance advice — always read your actual award
          terms and your state&apos;s law, and ask your funder or an attorney about anything
          consequential.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {GRANT_CLAUSES.map(({ term, plain }) => (
            <div key={term}>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#005EA2', marginBottom: '2px' }}>
                {term}
              </div>
              <div style={{ fontSize: '12px', color: '#3D4551', lineHeight: 1.5 }}>{plain}</div>
            </div>
          ))}
        </div>
      </div>
    </details>
  );
}

const READINESS_ITEMS: { id: string; label: string; help: string }[] = [
  {
    id: 'owner',
    label: 'Someone is named as responsible for grant compliance',
    help: 'One person (even in a small org) should own tracking deadlines, reporting, and documentation — not "whoever has time."',
  },
  {
    id: 'documentation',
    label: 'You have a plan for documenting every expense against this grant',
    help: 'Receipts, timesheets for staff charged to the grant, and a simple ledger tied to the award\'s budget categories — set this up before the first dollar is spent, not after.',
  },
  {
    id: 'match',
    label: 'If match/cost-share is required, you know exactly how you\'ll track and prove it',
    help: 'In-kind match (volunteer hours, donated space) needs the same level of documentation as cash match — funders ask for it during audits.',
  },
  {
    id: 'reporting',
    label: 'You know who signs and submits required reports, and when they\'re due',
    help: 'Put every reporting deadline from the award agreement on a shared calendar the day you sign.',
  },
  {
    id: 'reviewer',
    label: 'Someone other than the grant writer will review the signed agreement before it\'s accepted',
    help: 'A second set of eyes — a board member, ED, or outside advisor — catches terms (match, indemnification, reporting burden) the proposal stage didn\'t surface.',
  },
];

function GrantReadinessChecklist() {
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const saved = window.localStorage.getItem('nea-grant-readiness-checklist');
      if (saved) setChecked(JSON.parse(saved));
    } catch {
      // Ignore malformed/unavailable storage — checklist just starts empty.
    }
  }, []);

  function toggle(id: string) {
    setChecked((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('nea-grant-readiness-checklist', JSON.stringify(next));
        } catch {
          // Storage may be unavailable (private browsing, quota) — checklist still works
          // in-session, it just won't persist across visits.
        }
      }
      return next;
    });
  }

  const doneCount = READINESS_ITEMS.filter((i) => checked[i.id]).length;

  return (
    <details
      open={open}
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
      style={{ marginBottom: '14px', border: '1px solid #DFE1E2', borderRadius: '4px', overflow: 'hidden' }}
    >
      <summary
        style={{
          background: '#F0F0F0',
          padding: '7px 12px',
          fontSize: '12px',
          fontWeight: 700,
          color: '#3D4551',
          cursor: 'pointer',
          userSelect: 'none',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <span><Icon icon={CircleCheck} /> Grant-readiness checklist</span>
        <span style={{ fontWeight: 400, color: '#71767A' }}>
          {doneCount}/{READINESS_ITEMS.length}
        </span>
      </summary>
      <div style={{ padding: '12px' }}>
        <p style={{ margin: '0 0 10px', fontSize: '11px', color: '#71767A', lineHeight: 1.5 }}>
          A short pre-award check, not a compliance program. Covers what a small organization
          realistically needs before accepting federal or state pass-through funds. Saved on
          this device only.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {READINESS_ITEMS.map((item) => (
            <label
              key={item.id}
              htmlFor={`gb-ready-${item.id}`}
              className="gb-check"
              style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', cursor: 'pointer' }}
            >
              <input
                id={`gb-ready-${item.id}`}
                type="checkbox"
                value={item.id}
                aria-label={item.label}
                aria-describedby={`gb-ready-${item.id}-help`}
                checked={!!checked[item.id]}
                onChange={() => toggle(item.id)}
                style={{ marginTop: '2px', flexShrink: 0 }}
              />
              <span>
                <span
                  style={{
                    display: 'block',
                    fontSize: '12px',
                    fontWeight: 700,
                    color: checked[item.id] ? '#71767A' : '#3D4551',
                    textDecoration: checked[item.id] ? 'line-through' : 'none',
                  }}
                >
                  {item.label}
                </span>
                <span id={`gb-ready-${item.id}-help`} style={{ fontSize: '11px', color: '#71767A', lineHeight: 1.4 }}>{item.help}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
    </details>
  );
}

function StatRow({
  label,
  value,
  flag,
  cite,
}: {
  label: React.ReactNode;
  value: string;
  flag?: 'red' | 'gold' | 'green';
  /** "ACS 2020–2024 · U.S. Census Bureau, ..." under the figure */
  cite?: string;
}) {
  const bgMap = { red: '#FEF0EB', gold: '#FFF8E5', green: '#ECFFF1' };
  const colorMap = { red: '#D54309', gold: '#7A5500', green: '#00A91C' };
  return (
    <div
      style={{
        padding: '5px 8px',
        borderRadius: '4px',
        marginBottom: '4px',
        background: flag ? bgMap[flag] : '#F9F9F9',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: '12px', color: '#71767A' }}>{label}</span>
        <span
          style={{
            fontSize: '13px',
            fontWeight: 700,
            color: flag ? colorMap[flag] : '#3D4551',
          }}
        >
          {value}
        </span>
      </div>
      {cite && <div style={{ fontSize: '10px', color: '#565C65', marginTop: 1 }}>{cite}</div>}
    </div>
  );
}

function SectionAContent({
  zip,
  stats,
  lmiPct,
  allRaceRows,
  selectedRaces,
  registry,
}: {
  zip: string;
  stats: ZctaStats | undefined;
  lmiPct: number | null;
  allRaceRows: AllRaceZctaRow[];
  selectedRaces: readonly string[];
  registry: Registry | null;
}) {
  if (!stats && lmiPct === null && allRaceRows.length === 0) {
    return (
      <p style={{ fontSize: '13px', color: '#71767A', margin: 0 }}>
        {zip
          ? `No ZCTA-level data available for ZIP ${zip}. Statewide averages apply.`
          : 'Enter a ZIP code for ZIP-specific demographics.'}
      </p>
    );
  }
  // one list for the page and the Word file (getSectionAFigures): each figure with its year, source and race basis
  const figures = getSectionAFigures({ stats, rows: allRaceRows, selectedRaces, registry });
  const raceBases = [...new Set(figures.map((f) => f.raceBasis))];
  return (
    <div>
      {lmiPct !== null && (
        <StatRow
          label={<GlossaryTerm glossaryKey="lmi">Low-to-Moderate Income (LMI) %</GlossaryTerm>}
          value={`${lmiPct.toFixed(1)}%`}
          flag={lmiPct >= 51 ? 'green' : lmiPct >= 40 ? 'gold' : undefined}
          cite="HUD CHAS, as entered by the applicant"
        />
      )}
      {lmiPct !== null && (
        <p style={{ fontSize: '11px', color: '#71767A', margin: '2px 0 6px' }}>
          Most CDBG national-objective activities require an area&rsquo;s LMI share to reach 51%
          or more (green); 40&ndash;50% can still qualify under certain program categories (gold).
        </p>
      )}
      {!stats && lmiPct !== null && (
        <p style={{ fontSize: '11px', color: '#71767A', margin: '4px 0 6px' }}>
          Note: ZIP-level demographic data unavailable for this ZCTA — statewide rates shown where available.
        </p>
      )}
      {figures.map((f) => (
        <StatRow key={f.label} label={f.label} value={f.value} flag={f.flag} cite={`${f.vintage} · ${f.source}`} />
      ))}
      {raceBases.length > 0 && (
        <p style={{ fontSize: '10px', color: '#565C65', margin: '4px 0 0', lineHeight: 1.4 }}>
          Race basis: {raceBases.join('; ')}.
        </p>
      )}
    </div>
  );
}

function SectionBContent({
  zip,
  qct,
}: {
  zip: string;
  qct: QctStatement | null;
}) {
  // No "ELIGIBLE" badge: a QCT is a census tract, and a ZIP code or a county does not show that a site is in one
  return (
    <div>
      <div style={{ fontSize: '13px', color: '#3D4551', margin: 0 }} data-testid="qct-statement">
        {qct?.text ??
          (zip
            ? `QCT status for ZIP ${zip} is not available here. Verify the site's census tract at huduser.gov.`
            : 'QCT eligibility is a census-tract designation. Select "ZIP Code" geography and enter a 5-digit Nebraska ZIP to see the QCT tracts of Nebraska.')}
      </div>
    </div>
  );
}

/**
 * Every race group and every year the geography has for one Section C indicator (lib/grant-builder-race-year.ts): a table of the newest
 * period with every group (value or the reason there is none, ratio to the Nebraska State Average) and a table of every period.
 */
function RaceYearDetails({ ind, loadFailure, compositeTicked = false }: { ind: IndicatorRaceYear | null; loadFailure?: string; compositeTicked?: boolean }) {
  const note: React.CSSProperties = { fontSize: '11px', color: '#565C65', margin: '4px 0', lineHeight: 1.5 };
  if (!ind && loadFailure) {
    return (
      <p data-testid="gb-race-year-failed" style={note}>
        Race-by-race and year-by-year detail could not be loaded ({loadFailure}). This is a loading problem, not an absence of data: try Build again.
      </p>
    );
  }
  if (!ind) {
    return (
      <p data-testid="gb-race-year-none" style={note}>
        Race-by-race and year-by-year detail is not available for this figure: it comes from a source file that holds one target and one reference group for one year.
      </p>
    );
  }
  const table = raceTable(ind);
  if (!table) return <p style={note}>No race group has a published value for this indicator at this geography.</p>;
  const cellStyle: React.CSSProperties = { padding: '3px 8px', borderBottom: '1px solid #DFE1E2', textAlign: 'left', fontSize: '11px', color: '#3D4551', verticalAlign: 'top' };
  const verdictWord = (v: string, label: string) => (v === 'worse' ? `${label} fares worse` : v === 'better' ? `${label} fares better` : v === 'about_equal' ? 'about the same' : v === 'unclassified' ? 'no better/worse judgment' : '');
  const groups = [...(ind.reference ? [{ race: 'ne_state_avg', label: 'Nebraska State Average' }] : []), ...ind.races.filter((r) => !(r.race === 'all' && ind.scope === 'statewide'))];
  // the composite group of color was ticked but this indicator's source publishes no composite series: its table has no composite row, and it says so
  const compositeMissing = compositeTicked && !ind.races.some((r) => r.race === COMPOSITE_RACE_KEY);
  return (
    <>
    {compositeMissing && (
      <p data-testid="gb-composite-not-published" style={{ ...note, margin: '4px 0 2px 3px' }}>
        Composite group of color: not published for this indicator (its source has no composite series), so the table below has no composite row.
      </p>
    )}
    <details data-testid="gb-race-year" style={{ margin: '2px 0 4px 3px', fontSize: '11px' }}>
      <summary style={{ cursor: 'pointer', color: '#005EA2', fontWeight: 600, padding: '4px 0' }}>
        All race groups and all years ({ind.races.length} groups, {ind.periods.length} {ind.periods.length === 1 ? 'period' : 'periods'})
      </summary>
      <p style={note}>
        {table.vintage}, every race group with data. {ind.comparable ? `Ratios are against the ${table.referenceLabel}${table.referenceValue != null ? ` (${formatCellValue(ind.meta, ind.unit, table.referenceValue)})` : ' (not published for this period)'}.` : `No ratio is computed: this measure is ${ind.noRatioReason}.`}
      </p>
      <ScrollableTable label={`${ind.label}: every race group, ${table.vintage}`}>
        <table style={{ borderCollapse: 'collapse', minWidth: 320 }}>
          <thead>
            <tr>{['Race group', 'Value', 'Ratio', 'Reading'].map((h) => <th key={h} scope="col" style={{ ...cellStyle, fontWeight: 700 }}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {table.rows.map((r) => (
              <tr key={r.race}>
                <th scope="row" style={{ ...cellStyle, fontWeight: 600 }}>{r.label}</th>
                <td style={cellStyle}>
                  {r.status === 'published' && r.value != null ? <>{formatCellValue(ind.meta, ind.unit, r.value)}{r.caution ? <sup data-testid="gb-caution-mark" title={CAUTION_SENTENCE}>{CAUTION_MARK}</sup> : null}</> : <span>Not shown: {r.reason}{r.latest ? ` Latest published: ${formatCellValue(ind.meta, ind.unit, r.latest.value)} (${r.latest.vintage}).` : ''}</span>}
                </td>
                <td style={cellStyle}>{r.ratio != null ? `${r.ratio.toFixed(2)}×` : ''}</td>
                <td style={cellStyle}>{verdictWord(r.verdict, r.label)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollableTable>
      {table.rows.some((r) => r.caution) && <p data-testid="gb-caution-note" style={note}>{CAUTION_MARK} {CAUTION_SENTENCE}</p>}
      <p style={note}>Every year, by race group (values from different vintages are listed, not combined; a dash means no published value, and its reason is in the cell tooltip and in the downloads):</p>
      <ScrollableTable label={`${ind.label}: every year, by race group`}>
        <table style={{ borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th scope="col" style={{ ...cellStyle, fontWeight: 700 }}>Race group</th>
              {ind.periods.map((p) => <th key={p.period} scope="col" style={{ ...cellStyle, fontWeight: 700, whiteSpace: 'nowrap' }}>{p.vintage}</th>)}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.race}>
                <th scope="row" style={{ ...cellStyle, fontWeight: 600, whiteSpace: 'nowrap' }}>{g.label}</th>
                {trendOf(ind, g.race).map((p) => (
                  <td key={p.period} style={{ ...cellStyle, whiteSpace: 'nowrap' }} title={p.status === 'published' ? (p.caution ? CAUTION_SENTENCE : undefined) : (p.reason ?? undefined)}>
                    {p.status === 'published' && p.value != null ? <>{formatCellValue(ind.meta, ind.unit, p.value)}{p.caution ? <sup data-testid="gb-caution-mark" title={CAUTION_SENTENCE}>{CAUTION_MARK}</sup> : null}</> : '—'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollableTable>
      {groups.some((g) => trendOf(ind, g.race).some((p) => p.caution)) && <p data-testid="gb-caution-note-trend" style={note}>{CAUTION_MARK} {CAUTION_SENTENCE}</p>}
    </details>
    </>
  );
}

/** the Word-file sentence that says where the composite's own value is: only what Section C2 really holds (same facts as the page note) */
export function compositeDocSentence(a: { known: boolean; withRow: readonly unknown[]; withoutRow: readonly unknown[] }): string {
  if (!a.known) return 'Its own published values, where the source publishes them, are in Section C2.';
  if (a.withRow.length === 0) return 'The source publishes no composite value for the indicators listed in Section C, so Section C2 has no composite row.';
  if (a.withoutRow.length === 0) return 'Its own published values are in Section C2.';
  return `Its own published values are in Section C2 for ${a.withRow.length} of the ${a.withRow.length + a.withoutRow.length} indicators listed; the source publishes none for the others.`;
}

/**
 * Which of the Section C indicators have a composite group of color (people of color) row in their "All race groups and all years" table. A table has
 * the row only when the indicator's source publishes a composite series at this geography (Health and Civic Engagement indicators publish none), so the
 * note about the composite may only promise the row where it exists. known is false while the evidence is loading or failed: nothing may be claimed then.
 */
export function compositeRowAvailability(
  gaps: readonly EquityGapItem[],
  evidence: RaceYearEvidence | null | undefined,
): { known: boolean; withRow: EquityGapItem[]; withoutRow: EquityGapItem[] } {
  if (!evidence || evidence.loadFailure) return { known: false, withRow: [], withoutRow: [] };
  const withRow: EquityGapItem[] = [];
  const withoutRow: EquityGapItem[] = [];
  for (const g of gaps) {
    const ind = findIndicatorFor(evidence, g);
    if (!ind) continue; // a legacy figure has no race-by-race table at all: it says so itself
    (ind.races.some((r) => r.race === COMPOSITE_RACE_KEY) ? withRow : withoutRow).push(g);
  }
  // every figure a legacy one (no race-by-race table): nothing is known about a composite row
  return { known: withRow.length + withoutRow.length > 0, withRow, withoutRow };
}

/**
 * The second sentence of the "not in the ratios below" paragraph: where the ticked groups that are not in a ratio appear. The groups other than the
 * composite are in every "All race groups and all years" table. The composite group of color has a row only where its source publishes a
 * composite series, so it is named here only as far as compositeRowAvailability shows (all: "too"; N of M: the count; none or not yet known:
 * nothing, the composite note below says where it is). A composite alone adds no sentence: that note carries it.
 */
export function unusedSelectionSentence(
  unused: readonly string[],
  availability: { known: boolean; withRow: readonly unknown[]; withoutRow: readonly unknown[] },
): string {
  const others = unused.filter((l) => !compositeSelected([l]));
  if (others.length === 0) return '';
  const table = '\u201cAll race groups and all years\u201d table under each indicator';
  const withComposite = unused.length > others.length;
  const subject = withComposite ? others.join(', ') : others.length === 1 ? 'It' : 'They';
  const verb = others.length === 1 ? 'appears' : 'appear';
  let out = `${subject} ${verb} with every other race group in the ${table}.`;
  if (withComposite && availability.known && availability.withRow.length > 0) {
    const total = availability.withRow.length + availability.withoutRow.length;
    out += availability.withoutRow.length === 0
      ? ' The composite group of color is in that table too.'
      : ` The composite group of color is in that table under ${availability.withRow.length} of ${total} indicators.`;
  }
  return out;
}

export function SectionCContent({
  gaps,
  progLabel,
  compLabel,
  scopeNotice,
  builtRaces,
  registry = null,
  evidence = null,
}: {
  gaps: EquityGapItem[];
  progLabel: string;
  compLabel: string;
  scopeNotice?: string | null;
  builtRaces: string[];
  registry?: Registry | null;
  evidence?: RaceYearEvidence | null;
}) {
  if (gaps.length === 0) {
    // Name the actual cause instead of a one-size-fits-all message -- the most
    // common case (found live, Round C) is the page's own default Target
    // Population state (only "Nebraska State Average" checked), which has no
    // distinct comparison group by definition, so "try a different program
    // type" can never fix it. deriveRaceKeys()'s null cases
    // map directly onto builtRaces.length here: 0 selected -> primaryRaceKey
    // null; exactly 1 selected and it's the reference group itself ->
    // comparisonRaceKey null. Any other builtRaces shape that still yields no
    // gaps is a genuine no-data-for-this-selection case, where the original
    // message remains accurate.
    const noTargetSelected = builtRaces.length === 0;
    const onlyStateAverageSelected =
      builtRaces.length === 1 && builtRaces[0] === 'Nebraska State Average';
    // the composite group of color ('People of color') has no ratio: with nothing else to compare, say so and show its own published value
    const compositeOnly = compositeSelected(builtRaces) && !noTargetSelected && deriveRaceKeys(builtRaces).comparisonRaceKey == null;
    if (compositeOnly) {
      const own = compositeFigureParagraph(evidence);
      return (
        <div>
          <p data-testid="gb-composite-note" style={{ fontSize: '13px', color: '#3D4551', margin: '0 0 8px', lineHeight: 1.5 }}>
            Composite group of color: {COMPOSITE_NO_RATIO_SENTENCE} To see a ratio, also check a specific population (e.g. White, Black/African American) above, then rebuild.
          </p>
          {own && <p data-testid="gb-composite-own-value" style={{ fontSize: '13px', color: '#3D4551', margin: 0, lineHeight: 1.5 }}>{own}</p>}
        </div>
      );
    }
    const emptyMessage = noTargetSelected
      ? 'No target population selected. Check at least one Target Population Group (e.g. White, Black/African American) above, then rebuild.'
      : onlyStateAverageSelected
        ? 'Nebraska State Average alone has no comparison group. Also check a specific population (e.g. White, Black/African American) above, then rebuild.'
        : `No equity gaps found for ${progLabel} with this population and geography. Try a different program type, geography, or population.`;
    return (
      <p style={{ fontSize: '13px', color: '#71767A', margin: 0 }}>{emptyMessage}</p>
    );
  }
  const { target, reference } = roleLabels(builtRaces);
  const basisNotes = raceBasisFootnotes(gaps, registry);
  const compositeAvailability = compositeRowAvailability(gaps, evidence);
  return (
    <div>
      <p style={{ fontSize: '11px', color: '#565C65', margin: '0 0 8px', lineHeight: 1.5 }}>
        Each <GlossaryTerm glossaryKey="rr">rate ratio</GlossaryTerm> is the <strong>{target}</strong> value divided by the{' '}
        <strong>{reference}</strong> value. Whether a higher or a lower value is the better outcome is stated on every line.
      </p>
      {unusedRaceSelections(builtRaces).length > 0 && (
        <p data-testid="gb-unused-selection" style={{ fontSize: '11px', color: '#7A5500', margin: '0 0 8px', lineHeight: 1.5 }}>
          A ratio compares two groups, so {unusedRaceSelections(builtRaces).join(', ')} {unusedRaceSelections(builtRaces).length === 1 ? 'is' : 'are'} not in the ratios below.
          {/* the composite is promised only as far as the tables show (compositeRowAvailability): none, all, or N of M */}
          {unusedSelectionSentence(unusedRaceSelections(builtRaces), compositeAvailability) && (
            <>
              {' '}
              {unusedSelectionSentence(unusedRaceSelections(builtRaces), compositeAvailability)}
            </>
          )}
        </p>
      )}
      {compositeSelected(builtRaces) && (
        <p data-testid="gb-composite-note" style={{ fontSize: '11px', color: '#7A5500', margin: '0 0 8px', lineHeight: 1.5 }}>
          Composite group of color: {COMPOSITE_NO_RATIO_SENTENCE} {compositeAvailability.known
            ? compositeAvailability.withRow.length === 0
              ? 'The source does not publish it for any indicator below, so no table has a composite row and there is no composite value to show.'
              : compositeAvailability.withoutRow.length === 0
                ? 'Its own published value, named as the source defines it, is in the \u201cAll race groups and all years\u201d table under each indicator.'
                : `Its own published value, named as the source defines it, is in the \u201cAll race groups and all years\u201d table under ${compositeAvailability.withRow.length} of ${compositeAvailability.withRow.length + compositeAvailability.withoutRow.length} indicators below; the source does not publish it for the others, and each of those says so.`
            : 'Its own published value, named as the source defines it, is in the \u201cAll race groups and all years\u201d table under each indicator, where the source publishes it.'}
        </p>
      )}
      {/* the first MAX_TOP_GAPS ranked gaps; the Excel and GeoJSON exports carry the whole ranked list */}
      {gaps.map((gap, i) => {
        const rr = gap.rate_ratio;
        const reading = describeGap(gap, target, reference);
        const cite = citationFor(gap, registry);
        const worse = reading.verdict === 'worse';
        return (
          <div key={`${gap.indicator_id}:${gap.scope ?? ''}`} style={{ marginBottom: '6px' }}>
          <div
            data-gap-direction={reading.direction}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              padding: '8px 10px',
              borderRadius: '4px',
              marginBottom: '6px',
              background: worse ? '#FEF0EB' : '#F0F0F0',
              borderLeft: `3px solid ${worse ? '#D54309' : '#005EA2'}`,
            }}
          >
            <div style={{ flex: 1, minWidth: 0, paddingRight: 12 }}>
              <div style={{ fontSize: '12px', fontWeight: 600, color: '#3D4551', overflowWrap: 'anywhere' }}>
                {i + 1}.{' '}
                {gap.indicator_id === 'DEM005' ? (
                  <GlossaryTerm glossaryKey="linguistic-isolation">{gap.label}</GlossaryTerm>
                ) : (
                  gap.label
                )}
              </div>
              <div style={{ fontSize: '11px', color: '#565C65', marginTop: 2 }}>
                {cite.vintage} · {SCOPE_LABEL[gap.scope ?? 'statewide']} · {cite.source}
              </div>
              <div style={{ fontSize: '11px', color: '#3D4551', marginTop: 3, lineHeight: 1.4 }}>{reading.sentence}</div>
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div style={{ fontSize: '15px', fontWeight: 800, color: worse ? '#D54309' : '#005EA2' }}>{rr.toFixed(2)}×</div>
              <div style={{ fontSize: '11px', color: '#565C65' }}>{reading.directionLabel}</div>
            </div>
          </div>
          {evidence && <RaceYearDetails ind={findIndicatorFor(evidence, gap)} loadFailure={evidence.loadFailure} compositeTicked={compositeSelected(builtRaces)} />}
          </div>
        );
      })}
      <p style={{ fontSize: '11px', color: '#565C65', margin: '8px 0 0' }}>
        Source: Nebraska Equity Atlas · {compLabel}
      </p>
      {basisNotes.length > 0 && (
        <div
          data-testid="gb-race-basis"
          style={{ margin: '6px 0 0', padding: '6px 10px', fontSize: '11px', color: '#565C65', backgroundColor: '#F9F9F9', border: '1px solid #DFE1E2', lineHeight: 1.5 }}
        >
          {basisNotes.map((n) => (
            <p key={n.code} style={{ margin: '0 0 4px' }}>
              <strong>Race and ethnicity basis:</strong> {n.caption}
            </p>
          ))}
        </div>
      )}
      {scopeNotice && (
        <p style={{ fontSize: '11px', color: '#7A5500', margin: '4px 0 0' }}>
          Note: {scopeNotice}
        </p>
      )}
    </div>
  );
}
