'use client';

import {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
  Fragment,
  type CSSProperties,
} from 'react';
import { AlertTriangle, ArrowLeftRight, ArrowUpDown, ChevronDown, ChevronUp, FileText, Printer } from 'lucide-react';
import { Icon } from '@/components/icon';
// Static import, not next/dynamic(..., { ssr: false }): the dynamic() wrapper itself (not
// anything inside results-choropleth-map.tsx -- confirmed by testing the maplibre-gl import
// alone, which didn't fix it) is what produced an unresolvable webpack async-chunk reference
// ("ReferenceError: async__chunk_7272 is not defined") on Cloudflare's next-on-pages single-worker
// edge bundle, breaking SSR for this whole route. Root-caused via `wrangler pages deployment tail`
// against the live Worker. results-choropleth-map.tsx already guards all of its actual
// DOM/maplibre work behind useEffect and `typeof window === 'undefined'` checks, so it's already
// safe to import and render directly during SSR -- it just renders its container markup without
// a map until the client-side effect initializes one after hydration, which is what ssr:false was
// trying to achieve anyway, without needing a separate async chunk to do it.
import ResultsChoroplethMap from '@/components/results-choropleth-map';
import type { IndicatorRow } from '@/lib/types';
import { RACE_COLORS } from '@/lib/types';
import { GlossaryTerm } from '@/components/glossary-term';
import {
  computeEquityGapScoreFromRows,
  computeIndexOfDisparity,
  computeRateRatio,
  findWorstGroup,
  isComparisonGroup,
  type HP2030Row,
} from '@/lib/equity-gap';
// the one implementation of the disparity statistics (lib/disparity-stats.ts): ratio, MOE -> SE, ln(RR) CI/p, PAR%, BH-FDR
import { directionalRatio, lnRRStats, parPercent, referenceIsPlainGroupMean } from '@/lib/disparity-stats';
import { rankGaps } from '@/lib/disparity-rank';
import { gapRankingExclusion } from '@/lib/disparity-exclusions';
import PooledAreaPicker from '@/components/pooled-area-picker';
import CoverageNotes from '@/components/coverage-notes';
import { pooledAreaKey, POOLED_AREA_CAVEAT, POOLED_AREA_CAVEAT_TITLE, POOLED_AREA_NOT_RANKED } from '@/lib/pooled-areas';
import { pairReliability, NOT_ENOUGH_RELIABLE } from '@/lib/disparity-reliability';
import { inferSourceFamily, type ReliabilityInput } from '@/lib/reliability';
import { cellReliabilityMarked } from '@/lib/cell-precision';
import RaceGroupNote from '@/components/race-group-note';
import { raceGroupMatch, raceLabelFor } from '@/lib/race-labels';
import { PEOPLE_OF_COLOR_COMPOSITE_LABEL, TWO_OR_MORE_RACES_LABEL } from '@/lib/race-label-constants';
import { cellAvailability, loadCellAvailability, type AvailabilityData } from '@/lib/cell-availability';
import { getIndicatorDirection } from '@/lib/indicator-directions';
import {
  mapRacethlabel,
  normalizeGeoType as libNormalizeGeoType,
  normalizeGeoCode as libNormalizeGeoCode,
} from '@/lib/data';
import { metricKey } from '@/lib/canonical/indicator-id';
import { resolveUiFilterSlug } from '@/lib/canonical/domains';
import { fetchData } from '@/lib/fetch-data';
import { shardUrl, loadGeoRowsDetailed, type DecodedRow, type ShardFetcher } from '@/lib/geo-shard';
import { placeAliasGroup } from '@/lib/place-alias';
import { SHARD_V2_ENABLED, loadShardV2Rows } from '@/lib/shard-v2-loader';
import { getRaceLabel, isKnownRace } from '@/lib/canonical/race';
import { resolveGeo, classifyGeoLevel, normalizeGeoId as canonicalNormalizeGeoId } from '@/lib/canonical/geography';
import ReiScoreCard from '@/components/rei-score-card';
import DisparityMetricsTable from '@/components/disparity-metrics-table';
import { resolveGeoName } from '@/lib/geo-name';
import { WRAP_LABEL_STYLE } from '@/lib/indicator-display';
import { ADDITIONAL_DATA_FILES } from '@/lib/data-registry';
import { FOLDED_COPY_IDS } from '@/lib/fold-copies.generated';
import { loadIndicatorRegistry, type Registry, type IndicatorMeta } from '@/lib/indicator-registry';
import { inferUnit, unitOf, normalizeRawUnit, fmt, formatRateDiffWithUnit, formatValueWithUnit, isAbsoluteCountMeasure, hasScaleMismatch, isUnstableBase, looksLikeCompositionShare, isCompositionShareIndicator, isBracketFloorIncome, isUnreliableByCv, isZeroWithWideMoe, shardCandidates, applyIndicatorRegistry, countyFipsOfMislabeledRow, resolveGeoLevel, isRecognizableGeo, dropSupersededCells, filesHoldingDomains, normalizeRequestedDomain, normalizeGeoParam, suppressionCategory, SUPPRESSION_GLYPH, SUPPRESSION_LEGEND, cleanSourceLabel, stripTrailingUnitWord, isJailIndicator, unpublishedSummary, smallPopulationNote, groupTooSmall, type SuppressionCategory } from '@/lib/results-format';
import { RACE_BASIS_CAPTION, type RaceBasis } from '@/lib/indicator-registry';
import { CANONICAL_DOMAINS, canonicalDomain, canonicalUnit, domainLabel, indicatorsWithData } from '@/lib/data-guards';
import { knownMeasureLabel } from '@/lib/measure-labels';
import { containsCodeToken, readableMeasure } from '@/lib/readable-label';
import { chooseFocalGroup, focalAfterChips, gapCardGroups, resolveFocalGroup, shownGroups } from '@/lib/results-groups';

// ─── Constants ──────────────────────────────────────────────────────────────

const LEGACY_DOMAIN_LABELS: Record<string, string> = {
  health: 'Health',
  economics: 'Economics',
  economic: 'Economic',
  education: 'Education',
  housing: 'Housing',
  social_justice: 'Social Justice',
  criminal_justice: 'Criminal Justice',
  demographics: 'Demographics',
  workforce: 'Workforce',
  civic: 'Civic Engagement',
  infrastructure: 'Infrastructure',
  zcta: 'ZIP Code',
  other: 'Other',
  all: 'All Domains',
  // R-03: canonical post-refactor domain slugs
  civic_engagement: 'Civic Engagement',
  workforce_development: 'Workforce',
  housing_infrastructure: 'Housing & Infrastructure',
  environmental_health: 'Environmental Health',
  health_insurance: 'Health Insurance',
  child_family_welfare: 'Child & Family Welfare',
  social_services: 'Social Services',
  // Matches downloads-client.tsx's DOMAIN_ORDER label for the same slug (its one row: USDA
  // food-access/LILA share) — added alongside wiring the file into ALL_DATA_FILES.
  geographic: 'Food Access',
};

/** Every slug that stands for one of the 14 canonical domains (or the Housing & Infrastructure merge) takes its label from the
 *  shared domainLabel(), so /results reads exactly like Search, Home and the geography pages ("Workforce Development", not
 *  "Workforce"). Only the non-domain buckets (All Domains, ZIP Code, Other, Food Access, 'economic') keep their own text above. */
export const DOMAIN_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(LEGACY_DOMAIN_LABELS).map(([slug, label]) => [
    slug,
    CANONICAL_DOMAINS.includes(canonicalDomain(slug)) || slug === 'housing_infrastructure' ? domainLabel(slug) : label,
  ]),
);

/** 2026-12-18 (urban-planning-informed feature): indicators from different domains are often
 *  genuinely interdependent in the Hopkins "Four I's" sense -- a housing decision depends on
 *  infrastructure capacity and vice versa, employment outcomes and educational attainment are
 *  mutually reinforcing -- so viewing one domain in isolation can miss the real picture. This is
 *  a hand-curated relationship table (deliberately NOT inferred from the data/statistics, since
 *  these are planning-domain relationships, not correlations) driving the "Related to X" panel
 *  below the domain score cards. Only surfaced when the related domain actually has data for the
 *  current geography (filtered against `availableDomains` at render time).
 */
const DOMAIN_RELATIONS: Record<string, { domain: string; why: string }[]> = {
  housing: [
    { domain: 'infrastructure', why: 'Housing development and infrastructure capacity are interdependent — new housing depends on transit, utilities and road capacity, and vice versa.' },
    { domain: 'economics', why: 'Housing cost burden is driven by the same employment and income conditions Economics tracks.' },
  ],
  housing_infrastructure: [
    { domain: 'economics', why: 'Housing and infrastructure costs are driven by the same employment and income conditions Economics tracks.' },
  ],
  infrastructure: [
    { domain: 'housing', why: 'Infrastructure capacity and housing development are interdependent — one constrains where the other can go.' },
  ],
  economics: [
    { domain: 'education', why: 'Employment outcomes and educational attainment are mutually reinforcing over time.' },
    { domain: 'health', why: 'Employment status is one of the strongest predictors of health insurance coverage.' },
  ],
  education: [
    { domain: 'economics', why: 'Educational attainment and employment outcomes are mutually reinforcing over time.' },
    { domain: 'child_family_welfare', why: 'School outcomes like attendance and discipline are closely tied to household stability.' },
  ],
  health: [
    { domain: 'economics', why: 'Health insurance coverage tracks closely with employment status.' },
    { domain: 'health_insurance', why: 'Related measures of coverage and access.' },
  ],
  health_insurance: [
    { domain: 'economics', why: 'Coverage tracks closely with employment status.' },
  ],
  criminal_justice: [
    { domain: 'economics', why: 'Justice-system involvement and economic opportunity — employment, disconnected youth — are closely linked.' },
    { domain: 'education', why: 'School discipline and chronic absenteeism are early indicators in the same population this domain tracks.' },
  ],
  social_justice: [
    { domain: 'economics', why: 'Many Social Justice indicators (poverty, hardship) share root causes with Economics indicators.' },
  ],
  environmental_health: [
    { domain: 'housing', why: 'Environmental hazards like flood risk, heat and toxic exposure are tied to where housing is located and its age and condition.' },
  ],
  social_services: [
    { domain: 'child_family_welfare', why: 'Social-services usage and child and family welfare outcomes are closely linked.' },
  ],
  child_family_welfare: [
    { domain: 'social_services', why: 'Child and family welfare outcomes and social-services usage are closely linked.' },
    { domain: 'education', why: 'Household stability is closely tied to school outcomes like attendance and discipline.' },
  ],
};

// CJ-02's old local DOMAIN_SLUG_ALIASES table (and the local resolveDomainAliasLocal() built
// from it, used here 2026-12-16 through commit 434f3d9) is now replaced by
// lib/canonical/domains.ts's resolveUiFilterSlug() — pipeline-audit added it specifically for
// this ALL_DATA_FILES-vs-search-sidebar.tsx-filter use case, verified directly against this
// file's own values (civic_engagement, housing_infrastructure, demographics/population,
// environmental_health, the economics/health synonym lists; criminal_justice/social_justice
// excluded the same way, for the same reason — domains_meta.json lists them as two distinct
// domains, not an alias pair). It is a *different* function from resolveDomainAlias() in the
// same file, which solves a different problem (domains_meta.json/downloads_meta.json catalog-
// key normalization) and would have broken the 'workforce' case if used here instead — see
// commit 434f3d9's message for that regression and why the two needed to stay separate.

/** BUG-R6: Normalize raw domain slugs from data files to canonical slugs */
function normalizeDomainSlug(raw: string | undefined | null): string {
  const d = (raw || '').toLowerCase().trim();
  if (!d) return 'other';
  if (d === 'qwi' || d === 'employment' || d === 'labor') return 'economics';
  if (d === 'chr' || d === 'county_health' || d === 'chr_health' || d === 'acs_health') return 'health';
  return d;
}

/** R10: FIPS → Nebraska county name lookup */
const NE_COUNTY_FIPS: Record<string, string> = {
  '31001': 'Adams', '31003': 'Antelope', '31005': 'Arthur', '31007': 'Banner',
  '31009': 'Blaine', '31011': 'Boone', '31013': 'Box Butte', '31015': 'Boyd',
  '31017': 'Brown', '31019': 'Buffalo', '31021': 'Burt', '31023': 'Butler',
  '31025': 'Cass', '31027': 'Cedar', '31029': 'Chase', '31031': 'Cherry',
  '31033': 'Cheyenne', '31035': 'Clay', '31037': 'Colfax', '31039': 'Cuming',
  '31041': 'Custer', '31043': 'Dakota', '31045': 'Dawes', '31047': 'Dawson',
  '31049': 'Deuel', '31051': 'Dixon', '31053': 'Dodge', '31055': 'Douglas',
  '31057': 'Dundy', '31059': 'Fillmore', '31061': 'Franklin', '31063': 'Frontier',
  '31065': 'Furnas', '31067': 'Gage', '31069': 'Garden', '31071': 'Garfield',
  '31073': 'Gosper', '31075': 'Grant', '31077': 'Greeley', '31079': 'Hall',
  '31081': 'Hamilton', '31083': 'Harlan', '31085': 'Hayes', '31087': 'Hitchcock',
  '31089': 'Holt', '31091': 'Hooker', '31093': 'Howard', '31095': 'Jefferson',
  '31097': 'Johnson', '31099': 'Kearney', '31101': 'Keith', '31103': 'Keya Paha',
  '31105': 'Kimball', '31107': 'Knox', '31109': 'Lancaster', '31111': 'Lincoln',
  '31113': 'Logan', '31115': 'Loup', '31117': 'McPherson', '31119': 'Madison',
  '31121': 'Merrick', '31123': 'Morrill', '31125': 'Nance', '31127': 'Nemaha',
  '31129': 'Nuckolls', '31131': 'Otoe', '31133': 'Pawnee', '31135': 'Perkins',
  '31137': 'Phelps', '31139': 'Pierce', '31141': 'Platte', '31143': 'Polk',
  '31145': 'Red Willow', '31147': 'Richardson', '31149': 'Rock', '31151': 'Saline',
  '31153': 'Sarpy', '31155': 'Saunders', '31157': 'Scotts Bluff', '31159': 'Seward',
  '31161': 'Sheridan', '31163': 'Sherman', '31165': 'Sioux', '31167': 'Stanton',
  '31169': 'Thayer', '31171': 'Thomas', '31173': 'Thurston', '31175': 'Valley',
  '31177': 'Washington', '31179': 'Wayne', '31181': 'Webster', '31183': 'Wheeler',
  '31185': 'York',
};

/** Map lowercase data race_labels + URL slugs → canonical race_group keys */
const RACE_ALIASES: Record<string, string> = {
  // Black variants (BUG-RACE-NORM-1)
  'black, non-hispanic': 'black',
  'black alone': 'black',
  'black or african american': 'black',
  'african american': 'black',
  'black/african american': 'black',
  'black alone, not hispanic': 'black',
  // White variants (BUG-RACE-NORM-1)
  'white, non-hispanic': 'white',
  'white alone': 'white',
  'white alone, not hispanic': 'white',
  'white, not hispanic': 'white',
  'non-hispanic white': 'white',
  'white alone, non-hispanic': 'white',
  // Hispanic variants (BUG-RACE-NORM-1)
  'hispanic or latino': 'hispanic',
  'hispanic, all races': 'hispanic',
  'hispanic': 'hispanic',
  'latinx': 'hispanic',
  'latino': 'hispanic',
  'latina': 'hispanic',
  'latin american': 'hispanic',
  // AIAN variants (BUG-RACE-NORM-1)
  'american indian and alaska native': 'aian',
  'aian alone': 'aian',
  'american indian': 'aian',
  'american indian/alaska native': 'aian',
  'american indian / alaska native': 'aian',
  'native american': 'aian',
  'alaska native': 'aian',
  // Alone/not-Hispanic suffixed variants from canonical data
  'american indian/alaska native alone': 'aian',
  'american indian / alaska native alone': 'aian',
  'aian alone, not hispanic': 'aian',
  // Hispanic with qualifier
  'hispanic (any race)': 'hispanic',
  'hispanic or latino (any race)': 'hispanic',
  'hispanic/latino': 'hispanic',
  // Asian variants (BUG-RACE-NORM-1)
  'asian alone': 'asian',
  'asian or pacific islander': 'asian',
  'asian american': 'asian',
  'asian alone, not hispanic': 'asian',
  'asian and pacific islander': 'asian',
  'asian nh': 'asian',
  'asian non-hispanic': 'asian',
  // NHPI variants (BUG-RACE-NORM-1)
  'native hawaiian and other pacific islander': 'nhpi',
  'nhpi alone': 'nhpi',
  'pacific islander': 'nhpi',
  'native hawaiian': 'nhpi',
  'native hawaiian or pacific islander': 'nhpi',
  'native hawaiian/pacific islander': 'nhpi',
  // Spaced-slash variant — most common NHPI form in canonical data (1,192 rows)
  'native hawaiian / pacific islander': 'nhpi',
  'native hawaiian / pacific islander alone': 'nhpi',
  'nhpi alone, not hispanic': 'nhpi',
  'nhpi nh': 'nhpi',
  'nhpi non-hispanic': 'nhpi',
  // Multiracial variants (BUG-RACE-NORM-1)
  'two or more races': 'multiracial',
  'multiracial': 'multiracial',
  'multi': 'multiracial',
  'mixed/other': 'multiracial',
  'two or more': 'multiracial',
  'multiple races': 'multiracial',
  'two or more races, not hispanic': 'multiracial',
  'other/two+ races': 'multiracial',
  'multiracial nh': 'multiracial',
  'multiracial, non-hispanic': 'multiracial',
  'multiracial non-hispanic': 'multiracial',
  // AIAN non-hispanic variants
  'aian nh': 'aian',
  'aian non-hispanic': 'aian',
  'american indian non-hispanic': 'aian',
  'american indian or alaskan native, non-hispanic': 'aian',
  'american indian or alaska native, non-hispanic': 'aian',
  // Asian non-hispanic variants
  'asian, non-hispanic': 'asian',
  // All races / total variants
  'total / all races': 'all',
  'total/all races': 'all',
  // URL slug aliases
  'native': 'aian',
  'native_american': 'aian',
  'pacific_islander': 'nhpi',
  // R6: NE State Average URL slug → 'all' race group
  'ne_state_avg': 'all',
  // R6-FIX: aggregate/total rows in data files → 'all' (NE State Average reference group)
  'total': 'all',
  'tot': 'all',
  'grand total': 'all',
  'all races': 'all',
  'all groups': 'all',
  'overall total': 'all',
  'overall': 'all',
  'all students': 'all',
  // Uppercase abbreviated raceth codes from some data sources
  'as': 'asian',
  'bl': 'black',
  'wh': 'white',
  'hi': 'hispanic',
  'am': 'aian',
  // Underscore variants
  'two_or_more': 'multiracial',
  'black_nh': 'black',
  // People of Color aggregate
  'people of color': 'people_of_color',
  // FINDING-COV-3/COV-4: canonical display-label variants from canonical_extended_allrace.json
  'nebraska average': 'all',
  'ne average': 'all',
  'ne state average': 'all',
  'state average': 'all',
  'nebraska': 'all',
  'white/non-hispanic': 'white',
  'white non-hispanic': 'white',
  'white (non-hispanic)': 'white',
  'white alone, not hispanic or latino': 'white',
  'nhpi': 'nhpi',
  'aian': 'aian',
  // People of color abbreviated form (education data file)
  'poc': 'people_of_color',
  // "alone, not hispanic or latino" suffix variants (health data file)
  'black or african american alone, not hispanic or latino': 'black',
  'american indian and alaska native alone, not hispanic or latino': 'aian',
  'asian alone, not hispanic or latino': 'asian',
  'native hawaiian and other pacific islander alone, not hispanic or latino': 'nhpi',
  'two or more races, not hispanic or latino': 'multiracial',
  // Other combined/coded forms
  'other/multiracial': 'multiracial',
  'white_nh': 'white',
  // canonical_extended_allrace.json race_group variants
  // 'unknown/not reported' is deliberately NOT aliased to 'other' (2026-12-20, data-integrity): an unreported-race
  // row must stay unmapped, not be silently folded into the Other column. No wired file carries one today.
  'some other race alone': 'other',
  'asian + pacific islander': 'asian',
  'asian + nhpi': 'asian',
};

/** Map URL geoType slugs → data geography_level string values */
const GEO_TYPE_MAP: Record<string, string> = {
  county: '4',
  state: '2',
  us: '1',
  national: '1',
  zcta: 'ZCTA',
  zip: 'ZCTA',
  qct: 'QCT',
  city: 'City',
  place: 'Place',
  msa: 'MSA',
  census_tract: 'tract',
};

// ─── Types ───────────────────────────────────────────────────────────────────

type RawRow = {
  indicator?: string;
  indicator_id?: string;
  year: number | string;
  race_code?: string;
  race_label?: string;
  raceth?: string;          // ZCTA/county files use raceth
  raceth_label?: string;    // ZCTA/county files use raceth_label
  race_group?: string;      // city/pre-processed files use pre-normalized race_group
  geo_type?: string;        // standard schema
  geography_level?: string; // city/pre-processed files
  GEO_NAME?: string;
  geo_code_long?: string;   // standard schema
  geography_id?: string;    // city/pre-processed files
  geography_name?: string;  // city/pre-processed files — human-readable place name
  domain?: string;          // city/pre-processed files — row-level domain
  geo_id?: string;          // geo_city_data.json uses geo_id instead of geography_id
  suppressed?: number | boolean; // geo_city_data.json uses numeric 0/1 suppression flag
  measure?: string;
  value: number | string | null;
  /** 90% margin of error in the value's own unit, when the source ships one (used for the CV > 40% display rule) */
  moe?: number | string | null;
  /** counts behind a rate (cancer, NCHS, FBI ...) when the shard carries them: cases, population at risk, and the confidence level of `moe` */
  numerator?: number | string | null;
  denominator?: number | string | null;
  num?: number | string | null;
  den?: number | string | null;
  moe_level?: number | string | null;
  /** how the margin of error was obtained: 'published' (by the source), 'replicate_weights', or 'handbook_derived' (approximate: derived with a handbook formula, not published) */
  moe_basis?: string | null;
  quality_flag?: string | null;  // the row's own quality flag ('chr_unreliable_flag': County Health Rankings marks the value Unreliable)
  /** Census tract boundary vintage of a tract row ('2000', '2010', '2020') */
  tract_boundaries?: string;
  /** pipeline suppression reason code (low_n, high_moe, api_bracket_floor, zero_population, ...) */
  suppression_reason?: string | null;
  unit?: string;            // CR-L2: raw data unit field
  value_unit?: string;      // CR-L2: alternate raw unit field name
  indicator_name?: string;  // LOC-7: canonical_extended_allrace.json uses this field name
  // 2026-12-17: demographics_allrace_v2/education_allrace_v2/health_chronic_allrace/
  // zcta_health_insurance_allrace.json name their human-readable-label field this instead of
  // `indicator` -- see mapRaw()'s indicator_label fallback chain for the full story.
  indicator_label?: string;
  // 2026-12-18: geo_indicators_infrastructure_allrace.json (INF003/INF006) names its
  // human-readable-label field this instead of any of the above -- a 4th spelling of the same
  // field, found by the full-data-access audit. Checked: no row in that file also has
  // indicator/indicator_label/indicator_name, so adding it to mapRaw()'s fallback chain can't
  // shadow or conflict with them, same as the indicator_label fix before it.
  label?: string;
  // 2026-12-19 (duplicate-data audit, scale-jump triage): real sub-population dimensions on
  // several nea_*_ipums-derived files (geo_indicators_other.json, wages/employment/business-
  // revenue files) that this app otherwise never reads -- declared here only so the canonical-
  // slice excludeRow predicates below can type-check against them.
  pov_escat01?: string;
  ed_acs03?: string;
  firm_type01?: string;
};

/** IndicatorRow extended with fields we capture from RawRow */
type ExtIndicatorRow = IndicatorRow & {
  indicator_label?: string; // raw.indicator — human-readable label (UI-BUG-4)
  measure?: string;         // raw.measure — sub-type key for correct pivot pairing (BUG-R19)
  // 2026-12-18 (data-source selector): which ALL_DATA_FILES url this row came from, and, only on
  // the row actually kept for a genuine cross-file collision, every alternate source's full row
  // (keyed by that source's url) so the UI can offer -- and actually apply -- a different source.
  _source?: string;
  _altSources?: string[];
  _altRowsBySource?: Record<string, ExtIndicatorRow>;
  // 2026-12-18 (missing NE State Avg baseline fix): marks a race_group:'all' row this file
  // computed itself (unweighted mean of real per-race values), not one read from any source
  // file -- see the ALL_DATA_FILES-adjacent synthesis pass below for why and its scope.
  _syntheticStateAvg?: boolean;
  /** counts behind this row's rate, for the reliability standard (numerator = cases, denominator = population at risk, moeLevel of `moe`) */
  _rel?: { numerator?: number | null; denominator?: number | null; moeLevel?: number | null; qualityFlag?: string | null };
  /** how this row's margin of error was obtained (shard moe_basis); only present when the row has a margin */
  _moeBasis?: string;
  /** Set from the indicator registry: values must not be divided across race groups (headcounts, indices, z-scores). */
  _notComparable?: boolean;
  /** Set from the indicator registry: THE reader label for (indicator, measure). */
  _label?: string;
  /** Registry metadata for this row's (indicator, measure); formatValueWithUnit formats from it. */
  _meta?: IndicatorMeta;
  /** The data file this row was originally built from (a shard row keeps its original file, not the shard url). Display only. */
  _srcFile?: string;
  /** Census tract boundary vintage this row's figures use ('2000', '2010', '2020'); only tract data carries it. */
  _tractBoundaries?: string;
};

/** One row in the pivoted comparison table */
export interface PivotRow {
  key: string;
  indicator_id: string;
  displayLabel: string;
  domain: string;
  year: number;
  measure: string;
  blackValue: number | null;
  whiteValue: number | null;
  blackSuppressed: boolean;
  whiteSuppressed: boolean;
  /** Direction-adjusted focal ÷ reference ratio; null if either value unavailable */
  rateRatio: number | null;
  /** UI-BUG-1: color-coded gap tier */
  gapTier: 'critical' | 'moderate' | 'low' | 'inverse' | null;
  /** All available race groups keyed by normalised slug */
  groupValues: Record<string, number | null>;
  /** Suppression status per race group */
  groupSuppressed: Record<string, boolean>;
  /** Published 90% margin of error per race group, in the value's own unit; absent when the source publishes none */
  groupMoe?: Record<string, number | null>;
  /** how each race group's margin of error was obtained (shard moe_basis), only for cells that have one */
  groupMoeBasis?: Record<string, string>;
  /** counts behind each race group's rate when the source ships them (reliability standard) */
  groupRel?: Record<string, { numerator?: number | null; denominator?: number | null; moeLevel?: number | null; qualityFlag?: string | null }>;
  /** true when the 'all' value is only the plain average of the group rows (not a population total): no ratio is shown against it */
  referenceNotATotal?: boolean;
  /** reader-facing reason when this series is withheld from ratios and rankings until its data is fixed (lib/disparity-exclusions.ts) */
  gapExcluded?: string;
  /** geography level of this row's figures (the reliability standard depends on it) */
  geographyLevel?: string;
  /** true when the reliability standard withheld the ratio: a value or its reference is too imprecise / unreported here / has no residents */
  ratioNotReliable?: boolean;
  /** Why each suppressed group is suppressed, as a reader-facing category (cell tooltip and table legend). */
  groupSuppressReason: Record<string, SuppressionCategory | undefined>;
  /** True for a composition (each group's share of one total): no overall average, no gap. */
  isComposition: boolean;
  /** 2026-12-18 (missing NE State Avg baseline fix): true for a race group (always 'all' in
   *  practice) this file computed itself rather than read from a source file — see
   *  _syntheticStateAvg on ExtIndicatorRow for why. */
  groupSynthetic: Record<string, boolean>;
  /**
   * Index of Disparity (AHRQ IoD): mean |R_i − R_white| / R_white × 100
   * across all groups with valid data. 0 = perfect equity; higher = more disparity.
   */
  indexOfDisparity: number | null;
  /** Group with the worst direction-adjusted ratio relative to White */
  worstGroup: string | null;
  /** Direction-adjusted ratio for the worst group; null when unavailable */
  worstGroupRR: number | null;
  /** R11: Between-Group Variance across all available race groups */
  bgv: number | null;
  /** R11: 95% CI for ln(Rate Ratio) [lower, upper]; null when sample sizes unavailable */
  lnRRci95: [number, number] | null;
  /** 2026-12-18 (data-source selector): present only when this indicator's data genuinely comes
   *  from 2+ disagreeing source files for the current geo/year/race/measure/domain. The file this
   *  row's values are currently drawn from is `activeSource`; the user can switch among
   *  `altSources` via results-client.tsx's sourcePreferences state. */
  altSources?: string[];
  activeSource?: string;
  /** Normalized unit of this indicator's values (see lib/results-format.ts unitOf). */
  unit?: string;
  /** From the indicator registry: never divide these values across race groups. */
  notComparable?: boolean;
  /** Registry metadata; pass to formatValueWithUnit so values read the same on every page. */
  meta?: IndicatorMeta;
  /** Original data file of the row (display only; used to tell same-label rows apart). */
  sourceFile?: string;
  /** Tract boundary vintage of this year's figures, when the source says (tract geographies only). */
  tractBoundaries?: string;
}

type SortKey = 'displayLabel' | 'domain' | 'blackValue' | 'whiteValue' | 'rateRatio' | 'rateDiff';
type SortDir = 'asc' | 'desc';
type ViewMode = 'table' | 'forest';

// ─── Data files ───────────────────────────────────────────────────────────────

type FileEntry = {
  url: string;
  domain: string;
  geoType?: string;
  /** Rows live in per-geography shards (public/data/geo_shards, lib/geo-shard.ts), not in `url`; never fetched as a file. */
  shard?: boolean;
  domainFn?: (r: RawRow) => string;
  excludeIndicatorIds?: Set<string>;
  /** Row-level sibling of excludeIndicatorIds for the case an id's duplication is PARTIAL, not
   *  total -- e.g. geo_indicators_workforce.json's nea_employment_20220725 carries 990
   *  genuinely-unique county-level rows alongside rows that duplicate
   *  geo_indicators_economics__employment.json's content at every other geo level.
   *  excludeIndicatorIds can't do a partial exclusion; this can. Return true to drop a row, false
   *  to keep it; only checked for rows whose id isn't already fully excluded above.
   *  check-duplicate-data.mjs's extract-wiring.mjs detects this by name (hasExcludeRow) to expect
   *  a matching entry in scripts/audits/row-level-excludes.mjs -- keep that mirror in sync with
   *  any predicate here. */
  excludeRow?: (r: RawRow) => boolean;
};

const ALL_DATA_FILES: FileEntry[] = [
  { url: '/data/geo_indicators_health.json', domain: 'health' },
  { url: '/data/geo_indicators_housing.json', domain: 'housing' },
  { url: '/data/geo_indicators_education.json', domain: 'education' },
  // 2026-12-18 (full-access audit): nea_neighborhood_poverty_20230105 is a genuine content
  // duplicate of the row already served under domain 'social_justice' by
  // geo_indicators_social_justice.json (same indicator_id, identical values confirmed for every
  // geo/year/race) -- but the two files disagree on `measure` ("phipov_acsglyt" here vs
  // "pct_in_high_poverty_neighborhood" there), so the fetch-level dedup key (which includes
  // measure) never collides them, and it was rendering twice under "Other" and "Social Justice"
  // at once, double-counting it in both domains' Index of Disparity and the page's overall
  // Critical Gaps count. Dropping this file's copy, not the social_justice one: that file's own
  // domainFn already treats this indicator as deliberately-categorized social_justice content,
  // while this file is a catch-all with no such per-row reasoning.
  // 2026-12-18 (home-audit, full-access audit): 8 more ids in this file are stale duplicates of
  // indicators whose real data already lives in dedicated, correctly-domained files --
  // nea_air_pollution_20230309/nea_lead_exposure_20251209/nea_toxic_flood_risk/
  // nea_urban_heating_20250925/nea_tree_canopy_20250730 are already served by
  // geo_indicators_environmental_health.json (whose rowCount matches the catalog's
  // environmental_health:5 exactly); nea_eliminate_rent_burden_20221027/nea_homeownership_20230207
  // by geo_indicators_housing_expanded.json; nea_life_expectancy_20221216 by
  // geo_indicators_health.json. This file has no per-row domain field of its own -- every row
  // gets this entry's blanket domain:'other' tag -- so without excluding them, these 8 indicators'
  // real data was being served a second time, mislabeled 'other', same bug class as
  // nea_neighborhood_poverty_20230105 above.
  // 2026-12-19 (duplicate-data audit, scale-jump triage): excludeRow below picks ONE canonical
  // slice for 4 ids whose rows carry a real `pov_escat01`/`firm_type01` dimension this app never
  // reads -- without it, every cell silently rendered whichever of 2-3 legitimate-but-different
  // sub-population values happened to load first, not a real total. Confirmed `pov_escat01`/
  // `firm_type01` code '0' means "all" (not one poverty/firm-type band) by two independent
  // checks per id, not just a guess: (1) its rate sits between the '1' and '2' rates as a
  // plausible population-weighted blend every time (e.g. nea_unemployment_20230110 2022 Black:
  // 7.55% overall vs 16.3% below-poverty / 4.34% above-poverty -- 7.55% also matches real BLS
  // Black unemployment for 2022), and (2) where a count measure exists alongside the rate, '0'
  // == '1' + '2' exactly (nea_car_access_20230113 2022 Black: 2,554,206 == 1,830,986 + 723,220;
  // nea_business_ownership_20230111 2012 US Black: 13.7189 == 0.5793 + 13.1395 to 4 decimals).
  // nea_disconnected_youth_20230120's counts don't sum quite as exactly (within ~13% of the
  // identity, not exact) but its rate still sits plausibly between the other two, so '0' is still
  // the best available single value -- noted as the one id here with residual uncertainty, not
  // claimed as fully proven. NOT applied to nea_wages_median_20221021/nea_wages_15hr_20221122/
  // nea_employment_20220725/nea_workforce_20220729/nea_occupation_segregation_20220718: their
  // own age/labor-force-measure dimensions have no "all" code at all (agecat01 only has 3/4/5,
  // emp_meas01 only 1-4, no 0), so there is no single defensible slice to pick for those --
  // left flagged, not guessed.
  { url: '/data/geo_indicators_other.json', domain: 'other',
    excludeIndicatorIds: new Set(['nea_neighborhood_poverty_20230105', 'nea_air_pollution_20230309', 'nea_eliminate_rent_burden_20221027', 'nea_homeownership_20230207', 'nea_lead_exposure_20251209', 'nea_life_expectancy_20221216', 'nea_toxic_flood_risk', 'nea_urban_heating_20250925', 'nea_tree_canopy_20250730']),
    excludeRow: (r: RawRow) => {
      const id = r.indicator_id ?? '';
      if (id === 'nea_business_ownership_20230111') return r.firm_type01 !== '0';
      if (id === 'nea_unemployment_20230110') return r.pov_escat01 !== '0' || r.ed_acs03 !== '0';
      if (id === 'nea_disconnected_youth_20230120' || id === 'nea_car_access_20230113') return r.pov_escat01 !== '0';
      return false;
    } },
  { url: '/data/geo_indicators_economics__employment.json', domain: 'economics' },
  // 2026-12-18 (duplicate-data audit): nea_wages_median_20221021 here is byte-for-byte
  // duplicated (all 2,628 rows, confirmed via a full cross-file identity-key sweep of every
  // public/data/*.json file) inside geo_indicators_workforce.json below -- excluded from
  // workforce.json instead, not here, same "dedicated file wins over catch-all" precedent as
  // every other exclusion in this array.
  //
  // CORRECTED 2026-12-18 (duplicate-data audit, statistical re-investigation): this file's
  // many same-(geo/year/race/measure) rows are NOT a dropped-dimension pipeline bug -- it
  // carries `pov_escat01` (3 values: poverty-status band) and `agecat01` (3 values: age
  // bracket) fields that fully and exactly explain every one of them (confirmed: adding both to
  // the identity key makes every one of this file's 2,628 rows land on its own unique key, 0
  // collisions). Same false alarm on geo_indicators_economics__wages_15_hr_min.json
  // (pov_escat01+agecat01) and geo_indicators_economics__employment.json (+`emp_meas01`, a 4th
  // dimension) below -- all 3 are now FULLY explained, not data-quality bugs. The real,
  // unresolved issue is that NOTHING in this app's render path (or the `excludeIndicatorIds`
  // dedup it rides on) reads these 3 fields: a user viewing "Median Wages" for one race/geo/year
  // today sees one arbitrary pov_escat01×agecat01 combination (whichever row the fetch/dedup
  // logic keeps), not a real total -- and none of the 9 combinations is an "all ages, all
  // poverty statuses" aggregate (agecat01 only has codes 3/4/5, never a 0/all code), so there is
  // no single row to prefer over the others without inventing a population-weighted average this
  // file supplies no population-count field to compute. Flagged for whoever owns this page's
  // Economics rendering -- a real fix needs either the pipeline to add a proper aggregate row,
  // or the UI to facet by age/poverty-status; this audit's scope is duplicate files, not
  // re-aggregating a single file's own under-surfaced dimensions.
  { url: '/data/geo_indicators_economics__wages_median.json', domain: 'economics' },
  // geo_indicators_economics__business_revenue.json (measure "recperfirm") intentionally
  // excluded: every (geo, race, year) cell has ~40-50 rows with wildly different values.
  //
  // CORRECTED 2026-12-18 (duplicate-data audit, statistical re-investigation): the original
  // theory here -- "NAICS2017 ... the pipeline left it out" -- is WRONG. This file HAS an
  // `industry` field, fully populated with 19 real values ('00','11','21','22','23','31','42',
  // '44','48','51','52','53','54','56','61','62','71','72','81') that are exactly the standard
  // NAICS-2017 2-digit sectors -- NAICS was never dropped from the data. Confirmed: adding
  // `industry` + `firm_type01` (0/1/2) + `racethd` (a finer race code than `raceth_label`) to the
  // identity key makes every one of this file's 16,686 rows land on its own unique key, 0
  // collisions -- the file is fully, correctly disaggregated. The real reason it still doesn't
  // belong in this array unchanged: there is no single-industry/firm-type "total" row to pick as
  // a headline "Business Revenue" number (every cell is split by industry AND firm type AND a
  // detailed race code with no aggregate code for any of the three), and there's no firm-count
  // field to weight a cross-industry average by -- "whichever duplicate loads first" was never a
  // real number (one combination, Douglas/AIAN/2012, was showing as the single worst "Critical
  // Gap" on this page from pure load-order noise), but neither is an unweighted average across
  // 19 industries of wildly different firm counts. A real fix needs the pipeline to either ship
  // a population/firm-count-weighted aggregate, or this page to render it faceted by industry;
  // the file still exports via Downloads for anyone who wants the raw rows, just not ranked here.
  // 2026-12-18: 'testing' (3,102 rows between this file and geo_indicators_workforce.json,
  // measures ten_year_growth_rate_lc/employment_growth_lc) is leftover debug data, not a real
  // indicator -- confirmed by name alone and that it carries no real indicator_label/measure
  // meaning. Excluded outright per user decision (no legitimate second "source" to choose between
  // two copies of the same garbage).
  { url: '/data/geo_indicators_economics__job_growth.json', domain: 'economics', excludeIndicatorIds: new Set(['testing']) },
  // 2026-12-18 (duplicate-data audit): nea_occupation_segregation_20220718 (all 1,984 rows)
  // duplicated into geo_indicators_workforce.json -- excluded on workforce.json's entry below
  // instead of here. UNLIKE wages_median.json's entry above: this file's many same-(geo/year/
  // race/measure) rows (up to 23 per cell, e.g. "Nemp_civ_16pls_ipums" for White/US/2022 has 23
  // wildly different employment-count values) are a GENUINE dropped dimension, not a
  // misdiagnosed one -- re-verified directly: this file carries none of the extra fields
  // (pov_escat01/agecat01/industry/firm_type01/racethd/emp_meas01) that explained every other
  // file in this audit's "dropped dimension" list, just the 10 base fields. "Occupational
  // segregation" inherently needs an occupation/SOC-code breakdown to mean anything, and no such
  // field exists anywhere in this file -- confirmed true data loss at the source, needs
  // re-extraction with the occupation dimension restored. Flagged for pipeline-audit.
  { url: '/data/geo_indicators_economics__occupational_segregation.json', domain: 'economics' },
  // 2026-12-18: nea_wages_15hr_20221122 (all 2,628 rows) duplicated into
  // geo_indicators_workforce.json too -- same reasoning as wages_median.json's entry above
  // (pov_escat01+agecat01 fully explain it; not a dropped dimension), excluded there.
  { url: '/data/geo_indicators_economics__wages_15_hr_min.json', domain: 'economics' },
  { url: '/data/geo_indicators_zcta.json', domain: 'zcta' },
  // BUG-H7: route ZCTA indicators to their real domains so Economics/Housing/Education tabs appear at ZIP level
  {
    url: '/data/geo_indicators_zcta_indicators.json',
    domain: 'zcta',
    domainFn: r =>
      (r.indicator_id ?? '').includes('edu_') ? 'education'
      : (r.indicator_id ?? '').includes('homeownership') || (r.indicator_id ?? '').includes('renter') ? 'housing'
      : 'economics',
  },
  { url: '/data/geo_indicators_zcta_economics.json', domain: 'economics' },
  { url: '/data/geo_indicators_zcta_housing.json', domain: 'housing' },
  { url: '/data/health_zcta.json', domain: 'health' },
  { url: '/data/geo_indicators_zcta_income_allrace.json', domain: 'economics' },
  // 71 of this file's 92 indicator_ids are criminal-justice-topical (NIBRS arrests by offense
  // type, incarceration, jail population, parole revocation, juvenile-probation outcomes,
  // traffic-stop disparity) -- the file has no row-level domain field, and was previously tagged
  // 'social_justice' wholesale, making those 71 unreachable from the Criminal Justice filter.
  // Mirrors downloads-client.tsx's getRowDomain() special case for the same file.
  {
    url: '/data/geo_indicators_social_justice.json',
    domain: 'social_justice',
    domainFn: (r: RawRow) => {
      const id = r.indicator_id ?? '';
      if (
        id.startsWith('nea_sj_nibrs_') || id.startsWith('nea_sj_jj_') ||
        id === 'nea_sj_bjs_incarceration_rate_per100k' || id === 'nea_sj_traffic_stop_disparity_index' ||
        id === 'nea_sj_parole_revocation_rate' || id === 'nea_sj_parole_revocation_rate_pooled' ||
        id === 'nea_sj_jail_population_2024'
      ) return 'criminal_justice';
      return 'social_justice';
    },
  },
  { url: '/data/geo_indicators_health_expanded.json', domain: 'health' },
  { url: '/data/geo_indicators_education_kidscount.json', domain: 'child_family_welfare' },
  // 2026-12-18 (duplicate-data audit): geo_indicators_criminal_justice.json REMOVED here --
  // confirmed byte-for-byte identical to geo_indicators_criminal_justice_allrace.json below
  // (same 82 rows, same 12 indicator_ids, every value matches), which is also the file
  // app/analyze/justice/page.tsx already imports directly as canonical. Without this, every
  // criminal-justice row on this page rendered twice. The file stays on disk (downloads_meta.json
  // still catalogs it) -- only this wiring entry is removed.
  // RES-5: school_poverty belongs in education, not economics
  // 2026-12-18: nea_economics_neighborhood_poverty here (and in geo_indicators_economics__
  // poverty_allrace.json below) is the SAME raw data as nea_neighborhood_poverty_20230105
  // (identical measure "phipov_acsglyt" and values, confirmed row-for-row) that's already kept
  // canonical under Social Justice (geo_indicators_social_justice.json) -- a different
  // indicator_id for the same metric, so it wasn't caught by that earlier exclusion and still
  // rendered a 3rd "Neighborhood Poverty" copy, now under Economics. Excluding it here too so the
  // indicator lives under exactly one domain, same reasoning as the Other-domain exclusion above.
  // 2026-12-18 (duplicate-data audit): nea_economics_poverty and nea_economics_school_poverty
  // added -- both are duplicated in geo_indicators_economics__poverty_allrace.json below for the
  // 7 race categories the two files SHARE (confirmed byte-for-byte matching values for every
  // shared race/geo/year/measure cell, except as noted below). NOT a blanket excludeIndicatorIds
  // this time, though: a first pass at excluding the whole id here deleted this file's "Native
  // American" and "People of color" rows site-wide for both indicators, since poverty_allrace.json
  // has NEITHER of those two race categories anywhere (confirmed: its full race list is All/White/
  // Black/Latino/Asian American/Pacific Islander/Mixed-other/Other -- no Native American, no
  // People of color, at any geography) -- a real regression, caught by re-verifying row-level
  // coverage (not just row *counts*, which coincidentally matched: 4,608 rows in each file,
  // masking that ~1,224 of full_coverage's cells have no poverty_allrace counterpart at all and
  // vice versa) before trusting the fix. excludeRow below keeps exactly those 2 unique race
  // categories wired from this file while still dropping its copy of every race poverty_allrace.json
  // already serves. Same gap existed on nea_economics_neighborhood_poverty's older exclusion above
  // (re-verified now): social_justice.json's canonical copy has every race this file does INCLUDING
  // "American Indian or Alaska Native" (confirmed byte-for-byte equal to this file's "Native
  // American" rows) EXCEPT "People of color", which excludeRow restores from here too.
  // NOTE on the races that DO overlap: poverty_allrace.json's own copy of nea_economics_poverty
  // disagrees with this file's copy on 622 cells, confined entirely to the Asian American/Pacific
  // Islander/Mixed-Other small-sample race categories (e.g. 1990 Asian American
  // pPOV_150_18TO24_ipums: 0.3145 here vs 0.4597 there, by 10-100%) -- flagged for pipeline-audit,
  // not resolved by excludeRow (dropping this file's copy just stops the double-render for those
  // races; it does not pick a "right" value for the 622 disagreeing cells, which remain
  // poverty_allrace.json's own internal problem to root-cause against the real IPUMS/ACS source).
  // 2026-12-19 (duplicate-data audit, found while answering a source-review session's
  // grouping-key question): nea_economics_working_poor here is a byte-for-byte duplicate (all
  // 1,629 rows, every value matches) of geo_indicators_workforce.json's nea_working_poor_20221207
  // -- same "Working Poor" label, completely unrelated-looking ids (no shared dotted prefix or
  // suffix), which is exactly why this audit's original metricKey()-based scan never caught it:
  // the key only unifies ids that share a naming pattern, not two arbitrary strings for the same
  // real metric. Kept on workforce.json (the more topically-relevant file for a labor indicator)
  // and excluded here.
  // 2026-12-19 (duplicate-data audit): nea_economics_business_ownership here is a byte-for-byte
  // duplicate of geo_indicators_other.json's nea_business_ownership_20230111 (confirmed: every
  // one of 313 distinct (year, race, geo) cells has the exact same 3-value set in both files, 0
  // disagreements, 0 coverage gaps either direction). The "3 conflicting values per cell"
  // data-quality-audit flagged is NOT a conflict -- geo_indicators_other.json's copy carries a
  // `firm_type01` field (0/1/2) this file's copy lacks, and it fully explains the 3 values: e.g.
  // 2012/US/Black has firm_type01 0=13.7189 (all firms), 1=0.5793 (employer firms), 2=13.1395
  // (nonemployer firms) -- confirmed 0 == 1 + 2 to 4 decimal places for every cell checked, so
  // "0" is a real total, not a 3rd independent estimate. Kept on geo_indicators_other.json
  // (the file with the real dimension); excluded here.
  // 2026-12-19 (duplicate-data audit, scale-jump triage): 6 more full-coverage.json ids found the
  // same way (same label family, a geo_indicators_other.json copy with real pov_escat01/ed_acs03/
  // edtrainreq dimensions vs this file's flattened copy under a nea_economics_* id) -- each
  // confirmed a 100% value match against its geo_indicators_other.json counterpart (0
  // disagreements, 0 coverage gaps, full multiset comparison): nea_economics_unemployment ==
  // nea_unemployment_20230110 (362 cells), nea_economics_workforce == nea_workforce_20220729
  // (112 cells), nea_economics_disconnected_youth == nea_disconnected_youth_20230120 (308
  // cells), nea_economics_job_and_gdp_growth == nea_job_and_gdp_growth_20230104 (48 cells, no
  // extra dimension on either side -- a plain duplicate), nea_economics_job_and_wage_growth ==
  // nea_job_and_wage_growth_20230316 (36 cells, plain duplicate), nea_economics_future_ready_jobs
  // == nea_future_ready_jobs_20230814 (54 cells, `edtrainreq` dimension on both sides). All 6
  // kept on geo_indicators_other.json; excluded here. This empties nea_economics_poverty's and
  // nea_economics_school_poverty's exceptions above as this file's only remaining live content.
  { url: '/data/geo_indicators_economics__full_coverage.json', domain: 'economics',
    excludeIndicatorIds: new Set(['nea_economics_income_growth', 'nea_economics_income_inequality', 'nea_economics_racial_equity_in_income', 'nea_economics_working_poor', 'nea_economics_business_ownership', 'nea_economics_unemployment', 'nea_economics_workforce', 'nea_economics_disconnected_youth', 'nea_economics_job_and_gdp_growth', 'nea_economics_job_and_wage_growth', 'nea_economics_future_ready_jobs']),
    excludeRow: (r: RawRow) => {
      const id = r.indicator_id ?? '';
      if (id === 'nea_economics_neighborhood_poverty') return r.raceth_label !== 'People of color';
      // 2026-12-19 (duplicate-data audit, Census-verified): nea_economics_poverty keeps Asian
      // American from THIS file too, not just Native American/People of color -- poverty_
      // allrace.json's own Asian American rows for this id are confirmed wrong against the real
      // ACS 5-Year source, not just "disagreeing": queried api.census.gov directly (table
      // B17001D, Asian alone, Nebraska) for 3 separate years and got 10.29% (2022), 11.89%
      // (2010) -- both matching THIS file's 10.19%/11.74% to within normal estimate rounding,
      // while poverty_allrace.json shows 21.21%/36.54% for the same cells, roughly 2-3x too
      // high. (2000 has no ACS equivalent to check against -- API didn't exist pre-2005 -- but
      // this file's 8.35% vs poverty_allrace's 28.78% is the same ~3.4x pattern.) White/Black
      // agree exactly between the two files at every year checked; this error is specific to
      // Asian American. poverty_allrace.json's own copy of Asian American is excluded below on
      // its own entry instead. nea_economics_school_poverty is NOT included in this Asian
      // American exception -- no comparable Census table exists for its school-poverty-tier
      // measures, so no verification was possible; left as before (poverty_allrace.json wins
      // every race, including Asian American, for that one id) rather than guessing.
      if (id === 'nea_economics_poverty') {
        return r.raceth_label !== 'Native American' && r.raceth_label !== 'People of color' && r.raceth_label !== 'Asian American';
      }
      if (id === 'nea_economics_school_poverty') {
        return r.raceth_label !== 'Native American' && r.raceth_label !== 'People of color';
      }
      return false;
    },
    domainFn: (r: RawRow) => (r.indicator_id ?? '').includes('school_poverty') ? 'education' : 'economics' },
  { url: '/data/geo_indicators_housing_expanded.json', domain: 'housing' },
  { url: '/data/geo_indicators_education_expanded.json', domain: 'education' },
  { url: '/data/geo_indicators_economics__unbanked_households.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__snap_takeup.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__quarterly_earnings_qwi.json', domain: 'economics' },
  // All 5 indicator_ids here (juvenile court petitions/probation/recidivism/counsel/adult-court
  // transfer) are criminal-justice-topical, not split like geo_indicators_social_justice.json --
  // a plain file-level tag is correct, just was pointed at the wrong domain.
  { url: '/data/geo_indicators_social_justice_jj2025.json', domain: 'criminal_justice' },
  { url: '/data/geo_indicators_economics_commute_disability.json', domain: 'economics' },
  // 'testing' excluded -- see geo_indicators_economics__job_growth.json's entry above for why.
  // 2026-12-19 (downloads-audit's catalog-rowCount audit, root-caused and exact-key-verified;
  // independently re-found by the dedup-audit session's own systematic sweep, c9b97cf -- same
  // bug, two different sessions, converging evidence). That session's independent fix excluded
  // nea_employment_20220725 entirely, which is simpler but loses its 990 genuinely-unique
  // county-level rows (the dedicated file has none at that geo level); kept this version, which
  // preserves them via excludeRow.
  // this file carries 4 other real ids that are ALREADY separately, correctly wired via their
  // own dedicated economics files (its nea_working_poor_20221207, the id this file's economics
  // wiring exists for, has no other source and is untouched by any of this):
  //   - nea_wages_15hr_20221122, nea_wages_median_20221021, nea_occupation_segregation_20220718:
  //     exact-duplicate full row sets of geo_indicators_economics__wages_15_hr_min.json,
  //     ..._wages_median.json, and ..._occupational_segregation.json respectively (confirmed:
  //     2,628/2,628/1,984 identical rows each) -- live-reproduced triplication for wages_15hr
  //     specifically (a THIRD near-duplicate file, geo_indicators_economics__wages_$15_hr.json,
  //     already separately wired under economics, predates this fix and isn't addressed here).
  //     Dropped entirely from this file via excludeIndicatorIds; the dedicated files remain sole
  //     source.
  //   - nea_employment_20220725: NOT a clean duplicate -- 3,064 of its 4,064 rows here are
  //     exact-key duplicates (geo_type + geo_code_long + year + raceth + measure + value, all
  //     checked) of geo_indicators_economics__employment.json's content at every non-county geo
  //     level, but the remaining 990 county-level (geo_type '04') rows are genuinely unique --
  //     the dedicated file has no county-level rows for this id at all. excludeIndicatorIds
  //     can't do a partial exclusion, hence excludeRow: keep only this id's county-level rows
  //     from this file, drop every other level as a confirmed duplicate.
  {
    url: '/data/geo_indicators_workforce.json',
    domain: 'economics',
    excludeIndicatorIds: new Set(['testing', 'nea_wages_15hr_20221122', 'nea_wages_median_20221021', 'nea_occupation_segregation_20220718']),
    excludeRow: (r: RawRow) => r.indicator_id === 'nea_employment_20220725' && String(r.geo_type) !== '04',
  },
  // Demographics large; fetched only when explicitly requested via domain filter
  { url: '/data/geo_indicators_demographics_part1.json', domain: 'demographics' },
  { url: '/data/geo_indicators_demographics_part2.json', domain: 'demographics' },
  { url: '/data/geo_indicators_demographics_part3.json', domain: 'demographics' },
  // ALL_DATA_FILES additions — previously unwired files verified to exist in public/data/
  { url: '/data/geo_indicators_county_allrace.json', geoType: 'county', domain: 'economics', domainFn: (r: RawRow) => r.domain || 'economics' },
  { url: '/data/geo_indicators_city.json', geoType: 'city', domain: 'other', domainFn: (r: RawRow) => normalizeDomainSlug(r.domain) },
  { url: '/data/geo_indicators_zcta_comprehensive.json', geoType: 'ZCTA', domain: 'economics', domainFn: (r: RawRow) => r.domain || 'economics' },
  { url: '/data/geo_indicators_health_cdc_expanded.json', geoType: 'county', domain: 'health' },
  { url: '/data/geo_indicators_civic.json', geoType: 'county', domain: 'civic' },
  // Pipeline staging files wired 2026-12-10
  // 2026-12-18 (duplicate-data audit): geo_indicators_staging_health.json REMOVED here --
  // confirmed all 376 rows are byte-for-byte duplicates of geo_indicators_health.json above
  // (same indicator_id/year/geo/race/value for every row). Without this, every health row from
  // this file's 5 races rendered twice.
  { url: '/data/geo_indicators_staging_economic.json', domain: 'economics' },
  { url: '/data/geo_indicators_staging_housing.json', domain: 'housing' },
  // 2026-12-18 (housing-domain completeness audit): 4 new indicators pulled live from the Census
  // ACS 5-Year 2019-2023 API to fill confirmed gaps against the B25xxx housing-tables checklist --
  // none of these concepts existed anywhere else in the catalog (grepped every public/data/*.json
  // for "overcrowd"/"occupants_per_room"/"vacan"/"units_in_structure"/"mobile_home" first; only
  // median home value had any prior trace, as a scalar Analyze-page summary stat in
  // canonical_extended.json, not a per-county/per-race table -- not a duplicate, different shape
  // and purpose). B25014 (occupants per room) and B25077 (median home value) DO publish Census
  // race-iteration tables (B25014A-I/B25077A-I); B25002 (vacancy) and B25024 (units in structure)
  // do NOT (confirmed via /acs/acs5/groups.json -- no A-I variants exist for either), so those two
  // are state+county, all-races-only by design, not an oversight. Race labels use the same 8-group
  // Census iteration scheme (White/Black/AIAN/Asian/NHPI/Other/Multiracial/Hispanic) already wired
  // for acs_homeownership_zcta/acs_renter_rate_zcta above. State-level median home value by race
  // already exists under acs5_2024.median_home_value in canonical_extended_allrace.json (a
  // different, inconsistent vintage -- flagged separately) -- deliberately not re-imported here;
  // this file's B25077 rows are county-level only, a genuinely new geography.
  { url: '/data/geo_indicators_housing_census_gaps.json', domain: 'housing' },
  {
    url: '/data/geo_indicators_staging_edu_crim.json',
    domain: 'education',
    // 2026-12-18 (duplicate-data audit): this file's 8 criminal_justice.* ids (64 of its 76
    // rows) are byte-for-byte duplicates of geo_indicators_criminal_justice_allrace.json's
    // same ids (confirmed every value matches) -- and were rendering under the WRONG domain
    // here besides (this entry's domainFn routed them to 'social_justice', while
    // criminal_justice_allrace.json's plain 'criminal_justice' tag is the one other code in
    // this app treats as canonical for these ids). Excluded so only its 2 real unique ids
    // (education.preschool_enrollment_race, education.school_discipline_rate_race) remain.
    excludeIndicatorIds: new Set(['criminal_justice.jail_rate_per100k_race', 'criminal_justice.jail_disparity_ratio_black_white', 'criminal_justice.arrest_share_race', 'criminal_justice.arrest_representation_ratio_black', 'criminal_justice.juvenile_probation_share_race', 'criminal_justice.juvenile_probation_revocation_rate_race', 'criminal_justice.prison_rate_per100k_race', 'criminal_justice.prison_disparity_ratio_black_white']),
    domainFn: (r: RawRow) =>
      r.indicator_id?.startsWith('criminal_justice.') ? 'social_justice' : 'education',
  },
  { url: '/data/geo_indicators_staging_demographics.json', domain: 'demographics' },
  // 2026-12-17: file-level tag was 'economics' despite domainFn already routing each row to its
  // own real domain (confirmed: 2,204 economics / 3,871 demographics / 540 housing / 553
  // education rows). Same bug class as geo_indicators_county_allrace.json's already-known
  // Housing/Demographics map gap -- the static 'economics' tag meant filesToFetch's
  // domain-filtered branch (`resolvedDomainFilter.includes(resolveUiFilterSlug(f.domain))`)
  // only ever included this file when 'economics'/'all'/'zcta' was selected, so a tract-level
  // Demographics, Housing, or Education search silently got none of this file's rows even
  // though real tract data exists -- confirmed live: geo=31001965400 (a real census tract with
  // 13 rows across 4 domains) returned "No data found" for domains=demographics and real data
  // for domains=economics. 'all' makes it always-fetched like every other already-correct
  // multi-domain file (canonical_extended_allrace.json, geo_city_data.json, etc.), with
  // domainFn still doing the real per-row routing.
  { url: '/data/geo_indicators_tract.json', domain: 'all', domainFn: (r: RawRow) => r.domain || 'economics' },
  // City supplemental (county proxy data for major cities) — 2026-12-10
  { url: '/data/geo_indicators_city_supplemental.json', geoType: 'city', domain: 'all', domainFn: (r: RawRow) => normalizeDomainSlug(r.domain) },
  // geo_city_data.json — 1,953 rows, 115 cities, uses geo_id field — 2026-12-12
  { url: '/data/geo_city_data.json', geoType: 'city', domain: 'all', domainFn: (r: RawRow) => normalizeDomainSlug(r.domain) },
  // Canonical all-race data exports from race_data_* staging tables — 2026-12-12
  // 2026-12-19 (source-review, generalizing dedup-audit's Social Services contamination fix,
  // commit c39fa33): every one of WF001-WF008 has a small number of rows -- confined to Asian
  // American/Pacific Islander, the same small-sample-race signature -- carrying a foreign,
  // unrelated-indicator's raw measure code instead of this file's own self-named one (e.g.
  // "WF001"), with values that are byte-for-byte identical to a completely different indicator
  // elsewhere. Confirmed, not guessed, for each: WF001 (Unemployment Rate, 0-100 scale) carries
  // 3 nUNEMP_ipums rows (raw unemployment COUNTS like 264, matching nea_economics_unemployment)
  // instead of a rate; WF002 (Employment-Population Ratio) carries 3 nEMP_ipums rows (raw
  // employment counts like 4146, matching nea_employment_20220725); WF003 (Labor Force
  // Participation Rate) carries 4 nAge_ipums (raw age-bracket counts) + 4 pAge_ipums (values
  // like 0.0003) rows, matching nea_economics_workforce/nea_workforce_20220729, neither a real
  // LFPR; WF004 and WF008 (Median Earnings / Wage Gap, both normally $30K-45K) carry 3
  // MEDWAGE_CURRdlrs_ipums rows each with values of $22-26 -- three orders of magnitude off,
  // matching nea_wages_median_20221021; WF005 (Poverty Rate, normally expressed 0-100, e.g.
  // Asian 9.52/5.71/0) carries 4 pPOV_100_ipums rows as raw 0-1 fractions (0.1743 etc.,
  // matching nea_economics_poverty) -- the exact mixed-percent-vs-fraction-scale bug class
  // already fixed elsewhere in this audit, here producing a ~100x understatement (17.4% would
  // render as "0.17"); WF006 (Occupation Segregation Index) and WF007 (Blue-Collar Occupation
  // Concentration) each carry the SAME 7 Nemp_civ_16pls_ipums rows (raw civilian-employment
  // counts like 25767) -- pipeline-audit's Follow-up 7 already traced this exact value to WF006
  // as the "donor" that contaminated geo_indicators_economics_r1_allrace.json's
  // occupational_representation and fixed it there, but treated WF006 itself as the clean
  // source; it is not -- WF006 and WF007 carry the identical wrong value for the identical
  // cells, confirming all three (WF006, WF007, and r1_allrace's copy) are independent victims of
  // the same upstream bug, not a clean-source/copy relationship. Excluded via excludeRow, same
  // mechanism and precedent as c39fa33 -- dropping the 38 contaminated rows entirely rather than
  // guessing a replacement, since (per that same precedent) there is no way to recover the real
  // small-sample value for these exact cells from this file alone.
  { url: '/data/geo_indicators_workforce_allrace.json', domain: 'workforce',
    excludeRow: (r: RawRow) => {
      const id = r.indicator_id ?? '';
      const m = r.measure ?? '';
      if (id === 'WF001') return m === 'nUNEMP_ipums';
      if (id === 'WF002') return m === 'nEMP_ipums';
      if (id === 'WF003') return m === 'nAge_ipums' || m === 'pAge_ipums';
      if (id === 'WF004' || id === 'WF008') return m === 'MEDWAGE_CURRdlrs_ipums';
      if (id === 'WF005') return m === 'pPOV_100_ipums';
      if (id === 'WF006' || id === 'WF007') return m === 'Nemp_civ_16pls_ipums';
      return false;
    } },
  // 2026-12-18: DEM001/003/004/005 excluded here, in favor of geo_indicators_demographics_
  // allrace_v2.json's copies -- see that file's own ALL_DATA_FILES comment below for the full
  // story. This file's own rows are real and correctly labeled (not the bare-code bug), but
  // confirmed byte-for-byte duplicates (within normal rounding) of allrace_v2.json's same
  // indicator/county/race/year, which has equal-or-broader coverage (e.g. DEM003 "Median Age by
  // Race": this file ships only a single 2023 snapshot per county, 474 rows, while allrace_v2
  // has the full 2011-2024 range, 9,035 rows) -- without this exclusion, fixing the bare-code
  // bug below surfaces a literal duplicate row side by side instead of one, since the two
  // files' differing `measure` values (this file sets measure to the bare indicator_id;
  // allrace_v2.json has none) keep them out of both the fetch-level dedup bucket and the
  // post-pivot displayLabel dedup.
  //
  // DEM002 ("Population Growth 2010-2020") is the one exception, deliberately NOT excluded
  // here, after re-checking the actual values at a real county (Adams, 31001) rather than just
  // row counts: this file and canonical_extended_allrace.json agree closely (White -7.09%,
  // Black +12.79%, Hispanic -87.30%, ... -- a real year-over-year PERCENT CHANGE), but
  // allrace_v2.json's DEM002 values for the exact same county/race/year are a totally different
  // scale (White 0.9291, Black 1.1279, Hispanic 0.127, ...) -- not a disagreement, but a UNIT
  // MISMATCH: 1 + (percent_change / 100) == allrace_v2's value for every race checked (e.g.
  // 1 + (-7.09/100) = 0.9291), i.e. allrace_v2 stores a population RATIO (new ÷ old), this file
  // and canonical_extended_allrace.json store the equivalent PERCENT CHANGE. Letting
  // allrace_v2.json win DEM002 (the blanket exclusion's original effect, since its 2010-2020
  // row count exactly matches this file's 596) would show a bare "0.93"-style number for
  // "Population Growth," with no sign or % to suggest why it looks nothing like a real percent
  // change -- worse than the pre-fix state, where the source selector at least defaulted to the
  // sensible percent value. Keeping this file's DEM002 (correctly scaled, correctly labeled,
  // same coverage as allrace_v2's) and excluding allrace_v2.json's DEM002 instead (see its own
  // entry below) fixes the bare-code bug without introducing a unit-mismatch regression.
  { url: '/data/geo_indicators_demographics_canonical.json', domain: 'demographics', excludeIndicatorIds: new Set(['DEM001', 'DEM003', 'DEM004', 'DEM005']) },
  // 2026-12-19 (duplicate-data audit, routed from source-review's live-testing of the new
  // measure-variant grouping): this file has 20 rows of genuine CROSS-INDICATOR CONTAMINATION,
  // not a dedup/label issue -- confirmed by exact value match against each row's real source,
  // not guessed. All confined to Asian American/Pacific Islander (small-sample races) at a
  // handful of geos, each row keeping its ORIGINAL measure code from the source it leaked from
  // (the tell that exposed it -- every other row in this file uses the bare id, e.g. "SS001", as
  // its own measure):
  //  - SS001 "Poverty Rate by Race" / SS003 "SNAP Participation Rate by Race" / SS006
  //    "Disability Rate by Race": the SAME 4 rows (measure "pPOV_100_ipums"; 1980 Nebraska
  //    0.1743, 1980 Douglas 0.129, 2000 Lancaster 0.0828, 2022 Sarpy 0.0356) leaked into all 3
  //    ids verbatim -- confirmed exact matches to geo_indicators_economics__full_coverage.json's
  //    nea_economics_poverty (Asian American, same measure). A SNAP-participation or disability
  //    indicator showing a poverty-rate number under its own label is not a relabeling question,
  //    it's wrong data.
  //  - SS002 "Child Poverty Rate by Race": 8 rows (measure "phipov_acsglyt") confirmed exact
  //    matches to geo_indicators_other.json's nea_neighborhood_poverty_20230105 (Neighborhood
  //    Poverty, a genuinely different concept -- % of children in a high-poverty neighborhood,
  //    not the child poverty rate itself).
  //  - SS005 "Housing Instability (Renter Share) by Race": 5 rows (measure "race_p_hrnt")
  //    confirmed exact matches to geo_indicators_housing.json's nea_housing_precarity_20250606
  //    ("Housing precarity" -- a different, already-flagged-to-pipeline-audit indicator).
  // Not excluded: SS006 also has 99 rows with NO measure field at all (a different schema --
  // geography_level/geography_id/denominator instead of geo_type/GEO_NAME/geo_code_long) --
  // these are real ACS 2019-2023 disability-rate-by-county data (plausible 0-4% values, real
  // denominators, no overlap with SS006's own "SS006"-measure rows), just a schema variant, not
  // contamination -- left wired.
  { url: '/data/geo_indicators_social_services_allrace.json', domain: 'social_services',
    excludeRow: (r: RawRow) => {
      const contaminated: Record<string, string> = { SS001: 'pPOV_100_ipums', SS002: 'phipov_acsglyt', SS003: 'pPOV_100_ipums', SS005: 'race_p_hrnt', SS006: 'pPOV_100_ipums' };
      return r.measure === contaminated[r.indicator_id ?? ''];
    } },
  // 2026-12-18 (duplicate-data audit): justice.arrest_given_stop/arrests/jail/search_rate (18
  // of this file's 23 rows) are byte-for-byte duplicates of geo_indicators_criminal_justice_
  // allrace.json's same 4 ids (same state-level-only coverage, same values for every year/race)
  // -- and were rendering under the wrong domain here besides ('social_justice' instead of
  // 'criminal_justice', the domain app/analyze/justice/page.tsx's own canonical import uses for
  // these same 4 ids). Excluded so only justice.juvenile_placement_rate (this file's one real
  // unique indicator) remains wired from here.
  { url: '/data/geo_indicators_justice_canonical.json', domain: 'social_justice',
    excludeIndicatorIds: new Set(['justice.arrest_given_stop', 'justice.arrests', 'justice.jail', 'justice.search_rate']) },
  // DB-1 session exports — health mortality, occupational representation, CRDC education — 2026-12-12
  { url: '/data/geo_indicators_health_mortality_allrace.json', domain: 'health' },
  { url: '/data/geo_indicators_economics__occupational_representation.json', domain: 'economics' },
  // 2026-12-19 (duplicate-data audit): geo_indicators_education_crdc_allrace.json REMOVED here
  // -- found while answering a source-review session's question about indicator_id grouping
  // safety. This audit's original metricKey()-based scan never caught it: its ids are dotted
  // ("education.algebra1_enrollment" etc. -- metricKey strips the prefix fine) but its `measure`
  // field is a verbatim copy of the label ("Algebra1 Enrollment") while geo_indicators_education_
  // allrace_v2.json's matching rows carry no measure field at all, and its raceth_label spelling
  // ("Hispanic") differs from v2's ("Latino") -- both differences this audit's scanner now
  // resolves (RACE_ALIASES) or works around, but neither stopped manual verification: all 25 of
  // this file's indicator_ids (175 rows, always exactly 7 rows = 7 CRDC race categories, always
  // geo_type 'state') have an exact value match in education_allrace_v2.json's own state-level
  // subset of the same bare ids, for every race, in 24 of 25 cases (the 25th, school_arrest,
  // matches 6 of 7 -- crdc's own 7th value, race NHPI, is a raw "[object Object]", a crdc-side
  // serialization bug, not a real 7th data point to preserve). 100% redundant; this file's rows
  // rendered a 2nd time alongside v2.json's identical state-level rows for every one of these 25
  // education indicators. Flagged separately (not fixed by this removal): education_allrace_v2.
  // json's OWN raceth-code labels for several of these same ids are WRONG against the real CRDC
  // codebook -- confirmed v2.json labels raceth 04 "Other" and raceth 07 "People of color" for
  // school_arrest, where CRDC's actual codes are 04=Asian and 07=Multiracial (crdc_allrace.json,
  // before removal here, had the correct labels for the same numbers: 0.0312 for 04, 0.095 for
  // 07) -- v2.json's generic 9-category Nebraska race-code table was applied to data that
  // actually uses CRDC's distinct 7-category scheme. This mislabeling stays live in v2.json after
  // this removal (removing crdc_allrace.json's correctly-labeled copy doesn't fix v2.json's own
  // wrong labels) -- flagged for whoever owns education-domain rendering; relevant to anyone
  // building a race-pivoted view off these specific ids (iss_suspension, oos_suspension_1/
  // multiple, expulsion_rate/no_ed, grade_retention, restraint_seclusion, school_arrest,
  // specialed_oos_suspension/removal_events, law_referral, and the 11 enrollment ids), where it
  // would show the wrong race name attached to a correct number for raceth 04/07 specifically.
  // CAN-02: canonical all-race extended export — 24K rows; domainFn routes each row to its own domain
  // 2026-12-18 (DEM001-005 bare-code bug, interpretability audit round 3): this file's
  // DEM001-005 rows (county+state, 2,713 rows total) carry no indicator/indicator_label/
  // indicator_name/label field and no geo_type/measure field at all -- confirmed byte-for-byte
  // identical values to geo_indicators_demographics_allrace_v2.json's own DEM001/003/004/005
  // rows (e.g. county 31001 DEM001 White=0.8341, both files, within normal rounding), which DOES
  // carry indicator_label ("Population Share by Race" etc.) and geo_type. Both files lack a
  // `measure` field, so they land in the same fetch-level dedup bucket -- but this file is
  // earlier in ALL_DATA_FILES, so it wins as the bucket's default row, and two bugs follow: (1)
  // cleanLabel() has nothing to fall back on but the bare id ("DEM001"..."DEM005") since this
  // row has no label, and (2) this row's missing geo_type leaves its geography_level empty,
  // so the merged row fails the Results table's geoType match whenever a URL specifies an
  // explicit geoType (e.g. ?geoType=county) and the whole indicator silently disappears instead
  // of showing the bare code. geo_indicators_demographics_allrace_v2.json separately covers
  // DEM001/003/004/005 at the same counties/races/years with its own real labels too (and with
  // equal-or-broader year coverage -- see that file's own ALL_DATA_FILES comment), so this
  // file's copies of those 4 are pure duplicates, not an alternate value worth a source-selector
  // choice -- excluded outright, same pattern as geo_indicators_economics__job_growth.json's
  // 'testing' exclusion above. DEM002 is excluded here too for the same bare-code reason, but
  // its "keeper" is geo_indicators_demographics_canonical.json instead -- allrace_v2.json's
  // DEM002 turned out to use a different unit (a population ratio, not a percent change) for
  // the same real-world fact; see that file's own comment for the full story.
  // 2026-12-20 (data-integrity): the 13 legacy acs5_2024.* ids below carry IDENTICAL state values to the newer
  // race-complete ids (acs5_b01001_population, acs_poverty_rate_v2, acs_snap_receipt_rate, ... verified cell by cell),
  // so loading both listed every measure twice (e.g. 'Households receiving SNAP' AND 'Snap Households' in Biggest gaps).
  // The legacy rows stay in the file (analyze-client, grant-builder and indicator-labels hard-code these ids) and are
  // only skipped here. acs5_2024.moved_in_past_year and broadband_subscription have no equivalent and stay.
  // acs5_2024.uninsured and acs5_2024.female_householder_no_spouse_households are excluded too (2026-12-20): their
  // replacements acs5_c27001_uninsured_pct and acs5_b11001_female_householder_family_pct are now in the geo shards.
  { url: '/data/canonical_extended_allrace.json', domain: 'all', domainFn: (r: RawRow) => r.domain || 'all', excludeIndicatorIds: new Set(['DEM001', 'DEM002', 'DEM003', 'DEM004', 'DEM005', 'acs5_2024.population', 'acs5_2024.median_age', 'acs5_2024.median_household_income', 'acs5_2024.per_capita_income', 'acs5_2024.median_earnings_workers_16', 'acs5_2024.poverty_rate', 'acs5_2024.snap_households', 'acs5_2024.homeownership', 'acs5_2024.median_home_value', 'acs5_2024.bachelor_s_or_higher_25', 'acs5_2024.public_transit_commute', 'acs5_2024.uninsured', 'acs5_2024.female_householder_no_spouse_households']) },
  // canonical_extended.json's lone 'geographic'-domain row (USDA food-access/LILA share, state-level
  // only) never made it into canonical_extended_allrace.json's superset and was never wired here —
  // downloads-client.tsx already recognizes the 'geographic' domain for this exact row, so /search
  // or /results?domains=geographic silently returned nothing. canonical_extended.json's row is
  // wide-format (separate black/white columns, no geo id), incompatible with mapRaw()'s per-race-row
  // schema, so it's re-expressed here as two standard long-format rows (geography_level/geography_id,
  // same schema geo_indicators_education_r1_allrace.json already uses) instead of wiring the raw file.
  { url: '/data/geo_indicators_geographic.json', domain: 'geographic' },
  // R1: gap-fill exports from sobn.duckdb — 80 indicators (economics=16, education=26, health=24, social_justice=11, civic=3) missing from prior JSON files
  // RES-6: homeownership indicators belong in housing, not economics
  { url: '/data/geo_indicators_economics_r1_allrace.json', domain: 'economics',
    domainFn: (r: RawRow) => (r.indicator_id ?? '').toLowerCase().includes('homeowner') ? 'housing' : 'economics' },
  // 2026-12-18 (duplicate-data audit): this file's 23 bare-id indicators (everything except
  // its own education.oss_suspension/education.expulsion/education.specialed_oss_suspension)
  // are byte-for-byte duplicates of geo_indicators_education_allrace_v2.json's same ids --
  // confirmed every overlapping row's value matches, and v2 has equal-or-slightly-broader
  // coverage (e.g. iss_suspension: 332 rows in v2 vs 326 here), so v2 stays canonical and this
  // file's copies are excluded, same dedicated-file-wins precedent as every other exclusion in
  // this array. This file's own 3 education.*-prefixed ids are real, unique content and stay.
  { url: '/data/geo_indicators_education_r1_allrace.json', domain: 'education',
    excludeIndicatorIds: new Set(['iss_suspension', 'oos_suspension_1', 'oos_suspension_multiple', 'expulsion_rate', 'expulsion_no_ed', 'law_referral', 'school_arrest', 'restraint_seclusion', 'grade_retention', 'specialed_oos_suspension', 'specialed_removal_events', 'ap_enrollment', 'algebra1_enrollment', 'algebra2_enrollment', 'biology_enrollment', 'chemistry_enrollment', 'physics_enrollment', 'calculus_enrollment', 'computer_science_enrollment', 'geometry_enrollment', 'gifted_talented', 'dual_enrollment', 'sat_act']) },
  { url: '/data/geo_indicators_health_r1_allrace.json', domain: 'health' },
  // All 11 indicator_ids here (arrests/jail/search/stop-rate variants, juvenile placement) are
  // criminal-justice-topical -- same reasoning as the jj2025.json fix above.
  { url: '/data/geo_indicators_social_justice_r1_allrace.json', domain: 'criminal_justice' },
  { url: '/data/geo_indicators_civic_r1_allrace.json', domain: 'civic_engagement' },
  // R1: ACS all-race ZCTA exports (geo_indicators_acs_allrace_zcta_2015..2024.json) -- REMOVED 2026-12-19
  // (data-integrity): all ten files are now empty arrays because every indicator id in them was
  // superseded by the race-complete acs5_/_v2 ids (evidence: scripts/data-quality/reports/supersession.json).
  // Listing them only cost ten fetches. (They had been split per year on 2026-12-18 to stay under
  // Cloudflare Pages' 25 MiB per-file limit.)
  // R1: education all-race county export -- REMOVED 2026-12-17 (pipeline-etl-audit's full-access
  // sweep): confirmed every one of this file's 1,350 rows has value: "" -- 0/1350 populated, no
  // exceptions across any race/geo/year. 806 of those rows carry real, already-catalogued
  // indicator_ids (nea_educational_attainment_20230217, nea_school_discipline_20250206,
  // nea_school_poverty_20230103) that DO have real data elsewhere, so this file wasn't just inert
  // -- it was leaking blank/null county-level rows into those 3 indicators specifically wherever
  // a user selected County geography, a real "missing data where it should exist" bug. Needs
  // re-extraction (or the county-level rows dropping) at the pipeline level before it can be
  // wired back in; removed rather than left contributing zero-value rows that actively pollute 3
  // real indicators.
  // R-06: pipeline_staging/ data files wired — 2026-12-12
  // 2026-12-18 (duplicate-data audit): pipeline_staging/canonical_city_rows.json REMOVED --
  // its only 3 indicator_ids (nea.labor_force_participation_rate, nea.employment_population_
  // ratio, nea.joblessness_rate; 15 rows each) are a narrower-coverage (15 rows vs 41) copy of
  // employment_lfpr_rows.json/employment_ep_ratio_rows.json/employment_joblessness_rows.json
  // below, mislabeled besides: this file's `unit: "percent"` rows actually store a 0-1 fraction
  // (e.g. 0.8478), while the dedicated files correctly store 0-100 (84.78) -- confirmed the
  // ratio between every overlapping pair is exactly 100, i.e. same real fact, not a genuine
  // disagreement, just this file's stale/buggier copy.
  { url: '/data/pipeline_staging/employment_ep_ratio_rows.json', domain: 'economics' },
  { url: '/data/pipeline_staging/employment_joblessness_rows.json', domain: 'economics' },
  { url: '/data/pipeline_staging/employment_lfpr_rows.json', domain: 'economics' },
  { url: '/data/pipeline_staging/fork3_neighborhood_city_rows.json', geoType: 'city', domain: 'housing' },
  { url: '/data/pipeline_staging/fork4_business_city_rows.json', geoType: 'city', domain: 'economics' },
  { url: '/data/pipeline_staging/fork4_qwi_county_rows.json', domain: 'economics' },
  { url: '/data/pipeline_staging/fork5_poverty_city_rows.json', geoType: 'city', domain: 'economics' },
  { url: '/data/pipeline_staging/nea_business_jobs_rows.json', domain: 'economics' },
  { url: '/data/pipeline_staging/nea_poverty_new_rows.json', domain: 'economics' },
  // 2026-12-18 (duplicate-data audit): pipeline_staging/nea_wages_missing_rows.json REMOVED --
  // all 3,516 rows (its entire content, one id: acs_mhi_allrace_zcta) are byte-for-byte
  // duplicates of geo_indicators_zcta_income_allrace.json below (confirmed every value matches
  // exactly, zero exceptions). Without this, every ZCTA median-household-income-by-race row
  // rendered twice.
  { url: '/data/pipeline_staging/qwi_analysis.json', domain: 'economics' },
  // 2026-12-18 (duplicate-data audit): forkA-E REMOVED here -- each is a byte-for-byte full-file
  // duplicate of the top-level geo_indicators_staging_*.json file wired just above this block
  // (forkA_health == staging_health.json's 376 rows exactly, once race-label spelling is
  // normalized -- "white"/"asian"/"aian"/"hispanic" here vs "White"/"Asian American"/"Native
  // American"/"Latino" there, same 5 real-world race groups; forkB_economic == staging_
  // economic.json's 282 rows; forkC_housing == staging_housing.json's 95; forkD_edu_crim ==
  // staging_edu_crim.json's 76; forkE_demographics == staging_demographics.json's 128 --
  // confirmed identical row counts AND identical indicator_id sets for all 5 pairs). The
  // comment crediting these to getStagingRows() is stale too: lib/data.ts's getStagingRows()
  // that also imports forkA-E is dead code, called from nowhere else in app/lib/components --
  // this array's own direct fetch of these 5 URLs was the only thing actually rendering them,
  // twice over. staging_health.json was itself removed above for the same reason (full
  // duplicate of geo_indicators_health.json), so these rows were rendering 3x before this fix.
  // R1: New allrace exports from race_data_* tables — 2026-12-12
  { url: '/data/geo_indicators_education_allrace_v2.json', domain: 'education' },
  // 2026-12-18: DEM002 ("Population Growth 2010-2020") excluded from this file specifically --
  // see geo_indicators_demographics_canonical.json's own ALL_DATA_FILES comment above for the
  // full story: this file's DEM002 values are a population RATIO (new ÷ old population, e.g.
  // White 0.9291) where every other wired source for the same indicator/county/race/year uses a
  // PERCENT CHANGE (White -7.09%) -- the two are mathematically equivalent (1 + pct/100 ==
  // ratio) but NOT directly comparable as raw numbers, and letting this file's value stand alone
  // (unlabeled as a ratio anywhere in the UI) would show a confusing bare "0.93" for something
  // named "Population Growth." DEM001/003/004/005 are unaffected (spot-checked Adams County,
  // 31001: all three files agree to within normal rounding) and stay wired from this file as
  // before.
  { url: '/data/geo_indicators_demographics_allrace_v2.json', domain: 'demographics', excludeIndicatorIds: new Set(['DEM002']) },
  { url: '/data/geo_indicators_health_chronic_allrace.json', domain: 'health' },
  { url: '/data/geo_indicators_infrastructure_allrace.json', domain: 'housing_infrastructure' },
  // 2026-12-20: geo_indicators_health_insurance_allrace.json, geo_indicators_zcta_health_insurance_allrace.json and
  // geo_indicators_justice_allrace_v2.json were removed from public/data (the two health-insurance files' ids were
  // superseded by acs5_c27001_uninsured_pct); their ALL_DATA_FILES entries were dropped with them.
  { url: '/data/geo_indicators_health_behavioral_allrace.json', domain: 'health' },
  { url: '/data/geo_indicators_civic_allrace.json', domain: 'civic_engagement' },
  // Bug 1: health_allrace_county — 2026-12-12
  { url: '/data/geo_indicators_health_allrace_county.json', domain: 'health' },
  // Bug 2: unwired allrace files — 2026-12-12
  { url: '/data/geo_indicators_acs_allrace_county.json', domain: 'economics' },
  // 2026-12-18: same nea_economics_neighborhood_poverty duplicate as the full_coverage.json
  // entry above -- see that comment for the full story.
  // 2026-12-19 (duplicate-data audit, Census-verified): this file's own nea_economics_poverty
  // rows for Asian American are excluded here -- see geo_indicators_economics__full_coverage.
  // json's entry above for the full story (confirmed wrong by ~2-3x against api.census.gov's
  // real ACS 5-Year B17001D table for Nebraska, 3 separate years); that file's Asian American
  // copy is kept instead. Every other race from this file is unaffected and stays canonical.
  { url: '/data/geo_indicators_economics__poverty_allrace.json', domain: 'economics',
    excludeIndicatorIds: new Set(['nea_economics_neighborhood_poverty']),
    excludeRow: (r: RawRow) => r.indicator_id === 'nea_economics_poverty' && r.raceth_label === 'Asian American' },
  { url: '/data/geo_indicators_economics__income_allrace.json', domain: 'economics' },
  { url: '/data/geo_indicators_criminal_justice_allrace.json', domain: 'criminal_justice' },
  { url: '/data/geo_indicators_environmental_health.json', domain: 'environmental_health' },
  // Files registered by the data-gap-wiring session (lib/data-registry.ts); empty until it adds some.
  ...ADDITIONAL_DATA_FILES,
];

// Release 2 (fold): some legacy files still carry COPIES of rows that now live in the per-place shards (the Analyze pages, Grant Builder and the maps read those
// files directly). /results takes those indicators from the shards only, so a copy never shows twice or turns into a "pick a source" choice.
// lib/fold-copies.generated.ts is written by scripts/data-quality/fold-legacy.mjs; scripts/audits/extract-wiring.mjs applies the same list for every audit.
for (const entry of ALL_DATA_FILES) {
  const copies = FOLDED_COPY_IDS[entry.url];
  if (copies && !entry.shard) entry.excludeIndicatorIds = new Set([...(entry.excludeIndicatorIds ?? []), ...copies]);
}

// ─── Utilities ────────────────────────────────────────────────────────────────

/** Numeric raceth codes from iter.duckdb → canonical slug — R9: zero-padded variants added */
const RACETH_CODE_MAP: Record<string, string> = {
  '0': 'all', '00': 'all',
  '1': 'white',  '01': 'white',
  '2': 'black',  '02': 'black',
  '3': 'hispanic', '03': 'hispanic',
  // '4' (single-digit) = "Other" in NE state data; '04' (zero-padded) = Asian in Census ACS
  '4': 'other',  '04': 'asian',
  '5': 'aian',   '05': 'aian',
  '6': 'nhpi',   '06': 'nhpi',
  // '7' (single-digit) = "People of Color" aggregate in NE state data; '07' (zero-padded) = Multiracial in Census ACS
  '7': 'people_of_color', '07': 'multiracial',
  '8': 'asian',  '08': 'asian',
  '9': 'nhpi',   '09': 'nhpi',
};

/** R2/R3: canonical order for all 8 race groups; NE State Avg (all) first */
const CANONICAL_RACE_ORDER = ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'people_of_color', 'other'] as const;

function normalizeRace(raw: string): string {
  const lower = raw.toLowerCase().trim();
  return RACE_ALIASES[lower] ?? lower;
}

/** BUG-GEOTYPE-1 + BUG-MAP-2: Map numeric geo_type codes OR string slug names →
 *  canonical forms, case-insensitive. Handles both IPUMS numeric codes ('4'→'county')
 *  and URL slug case mismatches ('zcta'/'ZCTA'→'ZCTA'). */
function normalizeGeoType(raw: string): string {
  const map: Record<string, string> = {
    // Numeric codes from IPUMS/data files
    '1': 'national',
    '2': 'state',
    // 2026-12-17: '3' is CBSA (Metropolitan/Micropolitan Statistical Area) -- confirmed via
    // GEO_NAME "Omaha-Council Bluffs, NE-IA Metropolitan Statistical Area" on geo_type='3' rows,
    // same evidence lib/canonical/geography.ts's SCOPE_TO_LEVEL already used for '3'->'cbsa'.
    // Added while wiring search-sidebar.tsx's new 'Metro Area (CBSA)' Search option -- without
    // this entry, normalizeGeoType('3') fell through to the raw string '3', which never matched
    // normalizeGeoType('cbsa') ('cbsa', unchanged), so the Results page's geoType filter (line
    // ~2463) silently showed zero rows for every CBSA search.
    '3': 'cbsa',
    '4': 'county',
    '7': 'ZCTA',
    // String slug canonicalization (BUG-MAP-2)
    zcta: 'ZCTA',
    zip: 'ZCTA',
    county: 'county',
    counties: 'county',
    city: 'city',
    tract: 'tract',
    census_tract: 'tract',
    qct: 'tract',
    // 'place' entries in geo_crosswalk.json (city_lincoln etc.) hold the same data as 'city' rows
    place: 'city',
    msa: 'msa',
    cbsa: 'cbsa',
    national: 'national',
    // 2026-12-17: search-sidebar.tsx's new 'National (US)' option sends geoType=us, but every
    // real us-level row's geography_level is the numeric code '1' above, which this map already
    // sends to 'national' -- without this entry, normalizeGeoType('us') fell through to the raw
    // string 'us', a permanent mismatch against 'national'. Same bug as the cbsa one above.
    us: 'national',
    state: 'state',
  };
  return map[raw.toLowerCase()] ?? raw;
}

/** COVERAGE-BUG-4: Strip IPUMS 16-char geo_code_long to 5-char FIPS/ZCTA for matching. */
function normalizeGeoCode(code: string): string {
  if (!code) return code;
  // IPUMS extended codes are 16 chars; last 5 are the actual FIPS/ZCTA
  return code.length > 10 ? code.slice(-5) : code;
}

/**
 * 2026-12-16: raw count / universe / sample-size-denominator measures that must never be
 * treated as a comparable, ratio-able indicator value, even if inferUnit() below manages to
 * guess a plausible-looking unit for them (it did, for one of these — see below). Confirmed by
 * direct inspection of public/data/*.json: a sample-size/base-count companion measure sits
 * alongside a real percentage/rate measure under the SAME indicator_id, and nothing upstream
 * marks which is which. The symptom: a Nebraska county's "NE State Avg" for the count measure
 * can be in the hundreds of thousands (a population/sample-size figure) while a single race
 * group's count is in the single digits — producing rate ratios like 315x labeled "Critical"
 * for a quantity that was never a rate to begin with.
 *
 * Root-cause note: patching inferUnit()'s word-matching (it classified 'U_MEDWAGE_ipums' as
 * 'usd' purely because the substring "WAGE" appears in it) would only fix that one case and
 * leave the next naming convention through. The actual fix is to exclude these rows from the
 * displayable/comparable set entirely, before they ever reach inferUnit(), pivotRows(), or any
 * ratio math — a sample-size denominator isn't a quantity of interest to compare across race
 * groups the way a real wage or rate is.
 *
 * Confirmed naming conventions in this pipeline's data (not exhaustive — this is a measure-NAME
 * heuristic, same category of approach as inferUnit() itself, not a semantic guarantee):
 *   - 'U_' prefix (IPUMS "universe"/sample-size denominator) — e.g. U_MEDWAGE_ipums alongside
 *     the real MEDWAGE_CURRdlrs_ipums wage measure (nea_wages_median_20221021).
 *   - 'N_'/'n_' prefix where a parallel 'P_'/'p_' percentage measure exists for the same
 *     indicator — e.g. n_student_cat alongside p_student_cat_of_total_cat
 *     (nea_chronic_absenteeism_20250806); N_builtyr_cat1-4 alongside P_builtyr_cat1-4
 *     (nea_lead_exposure_20251209).
 *   - 'dif_' (absolute count) prefix where a parallel 'pdif_' (percent) measure exists —
 *     e.g. dif_pop_comb alongside pdif_pop_comb (nea_population_growth_20230523).
 * The durable fix belongs in the pipeline (an explicit measure_type/is_denominator tag at
 * export time, so this UI-side pattern match isn't needed at all) — flagged to pipeline-audit
 * as a follow-up; this is the UI-side stopgap.
 */
/**
 * 2026-12-16: a second, no-underscore IPUMS naming convention for the exact same
 * count-vs-percent pair problem as isNonComparableCountMeasure() above (n/N prefix for the raw
 * weighted count, p/P prefix for the real percentage), verified by PAIRING logic rather than a
 * bare /^[npNP]/ regex — a bare prefix match would also catch the real percent measures by
 * their own name (e.g. 'pUNEMP_ipums' itself starts with 'p'), which is exactly backwards.
 *
 * Verified against every measure name in public/data/*.json (671 distinct names) by checking,
 * for each name starting with n/N, whether a plausible percent sibling exists under the same
 * stem: either (a) replace the leading n/N with p/P (covers nUNEMP_ipums/pUNEMP_ipums,
 * nHHOWN_ipums/pHHOWN_ipums, etc.), or (b) keep the name whole and prepend p/P (covers the one
 * irregular case, NMALL_ipums/pNMALL_ipums). This produced exactly these 19 names, confirmed
 * by sampling real values for every one — each runs in the thousands-to-tens-of-millions
 * (IPUMS-weighted population counts), while its percent sibling runs 0-1 (or occasionally
 * 0-100) — and zero false positives against the rest of the corpus.
 *
 * This is a verified, static snapshot of the pairing result, not a live runtime pairing check —
 * doing it live would need the fetch pipeline to merge all files' rows before filtering any one
 * of them (a larger architectural change than this fix warrants; flagged to pipeline-audit
 * alongside the other naming-convention findings as the place to solve this permanently, via an
 * explicit measure_type tag at export time). If a new IPUMS file introduces another such pair,
 * re-run the same pairing check (strip leading n/N, look for a p/P-prefixed sibling under the
 * matching stem, keeping the two transformation rules above) against the current corpus and add
 * the result here.
 *
 * 2026-12-17: one more pair found outside IPUMS entirely, via the same generic "does a percent
 * sibling exist under the same stem" check (this time: replace '_n_' with '_p_'), run against
 * every measure name in the current corpus (663 distinct) — 'race_n_hrnt' (Housing precarity,
 * nea_housing_precarity_20250606) alongside 'race_p_hrnt', the only match. Confirmed by sampled
 * values: race_n_hrnt runs in the millions (raw renter-household counts, e.g. US total
 * ~10-24M), race_p_hrnt in a 0-100 percent range. Without this entry, DisparityMetricsPanel
 * (which computes Rate Ratio/Rate Diff fresh from raw group values, not from pivotRows()'s own
 * rateRatio field — see isAbsoluteCountMeasure() below) showed Housing precarity rows with a
 * Rate Diff in the tens of thousands, looking like a rate but actually a raw count difference.
 */
const IPUMS_COUNT_MEASURES_WITH_PERCENT_SIBLING = new Set([
  'NMALL_ipums',
  'Nemp_civ_16pls_ipums',
  'nAge_ipums',
  'nBURD_ipums',
  'nCRDC_schdisc',
  'nDSCNYUTS_ipums',
  'nEMP_ipums',
  'nEduAttain_25to64_ipums',
  'nHHOWN_ipums',
  'nUNEMP_ipums',
  'nVEHICHH_ZERO_ipums',
  'nWAGE15DLRSPLS_ipums',
  'nWRKPOV_100_ipums',
  'nWRKPOV_150_ipums',
  'nWRKPOV_200_ipums',
  'race_n_hrnt',
  // 2026-12-17: found while verifying search-sidebar.tsx's new 'National (US)' Search option
  // against real data -- geo_indicators_other.json's 'us'-level rows were unreachable through
  // any Search path before that fix, so this was live on the site (state-level rows share the
  // same measure names) but never surfaced through a user-facing search result until now. Same
  // "raw IPUMS/LEHD employment count has a real percent sibling under a related name" pattern as
  // the rest of this set, confirmed by sampled values:
  //  - 'automation_employment_lc' (Automation Risk) pairs with 'automation_risk_lc' -- the
  //    count runs 158 to 78,476,040 nationally, the percent sibling 0.44-0.66.
  //  - 'frj_employment_lc' (Future-ready jobs) pairs with 'pct_future_ready_lc' -- the count
  //    runs 50 to 55,551,776 nationally, the percent sibling 0.09-0.47.
  //  - 'pop_ogatlas' (People of Color / Race/Ethnicity) pairs with 'ppop_ogatlas' -- the count
  //    runs 70 to 205,119,650 nationally, the percent sibling 0.0005-0.95.
  // Without these, the new US/CBSA Search options showed e.g. "Future-ready jobs" Rate Ratios
  // like 0.00x/17.95x built from raw national employment counts instead of the real percentage.
  'automation_employment_lc',
  'frj_employment_lc',
  'pop_ogatlas',
]);

function isNonComparableCountMeasure(measure: string | undefined): boolean {
  if (!measure) return false;
  return /^U_|^[Nn]_|^dif_/.test(measure) || IPUMS_COUNT_MEASURES_WITH_PERCENT_SIBLING.has(measure);
}


/**
 * 2026-12-17: the Nebraska choropleth map (ResultsChoroplethMap, rendered below) has exactly one
 * data source, geo_indicators_county_allrace.json, which covers only these 35 indicator_ids out
 * of the ~490 on this page -- confirmed by listing every distinct indicator_id in that file.
 * Picking a map-covered indicator as the default (before falling back to "first loaded row",
 * below) means the map shows real data on first load instead of gray "No data" for every county,
 * which is what happened for the vast majority of page loads before this fix: the old fallback
 * almost never landed on one of these 35 among the ~490 possible first rows. A verified, static
 * snapshot of this file's coverage, not a live lookup (same "re-verify if the source file's
 * coverage changes" caveat as IPUMS_COUNT_MEASURES_WITH_PERCENT_SIBLING above) -- the map
 * component fetches this same file independently, so duplicating that fetch here just to read
 * the id list live isn't worth the extra round trip for a list that only changes with a pipeline
 * update.
 */
const MAP_COVERED_INDICATOR_IDS = new Set([
  'acs5_2022.bachelors_or_higher',
  'acs5_2022.homeownership_rate',
  'acs5_2022.median_household_income',
  'acs5_2022.poverty_rate',
  'acs5_2022.total_population',
  'acs5_2022.unemployment_rate',
  'algebra1_enrollment',
  'algebra2_enrollment',
  'ap_enrollment',
  'biology_enrollment',
  'calculus_enrollment',
  'chemistry_enrollment',
  'computer_science_enrollment',
  'dual_enrollment',
  'expulsion_no_ed',
  'expulsion_rate',
  'geometry_enrollment',
  'gifted_talented',
  'grade_retention',
  'homeownership_rate',
  'iss_suspension',
  'law_referral',
  'median_household_income',
  'occupational_representation',
  'oos_suspension_1',
  'oos_suspension_multiple',
  'per_capita_income',
  'physics_enrollment',
  'poverty_rate',
  'restraint_seclusion',
  'sat_act',
  'school_arrest',
  'specialed_oos_suspension',
  'specialed_removal_events',
  'unemployment_rate',
]);

/**
 * 2026-12-17: a 'pdif_' measure is a percent-DIFFERENCE-over-time (growth rate), the naming
 * convention documented above at the dif_/pdif_ comment — not a point-in-time prevalence percent
 * (that's the unrelated 'p_'/'pct_' prefix). A Rate Ratio (Gordis Epidemiology) is Incidence
 * (exposed) / Incidence (nonexposed): both sides are non-negative incidences of the same bounded
 * quantity, which is what makes the division stable and interpretable. A growth rate has none of
 * those properties — it can be negative (population decline), and it can sit arbitrarily close
 * to zero for either group for reasons that have nothing to do with the real size of the racial
 * gap (a reference group's population simply holding flat over a decade). Dividing by a
 * near-zero growth rate produces an arbitrarily large, statistically meaningless ratio: this is
 * confirmed, not assumed — pdif_pop_comb (Population Growth, nea_population_growth_20230523,
 * public/data/geo_indicators_other.json) carries real values from -0.5722 to +1.8627 (-57.22%
 * to +186.27% decade-over-decade growth) that cross and cluster near zero for several
 * geography/race pairs, which is exactly how it produced a "38x — Critical" label for what was
 * actually a single-digit-percentage-point gap. AHRQ/CDC disparity-reporting guidance has no
 * "rate ratio of two growth rates" concept at all; growth-rate gaps are reported as a plain
 * percentage-point difference. So this is gated exactly like isAbsoluteCountMeasure() above:
 * null out rateRatio/gapTier/indexOfDisparity/worstGroup (every metric that divides by a
 * reference value) for these rows, while the existing Rate Difference column
 * (row.blackValue - row.whiteValue, already computed independently of rateRatio) keeps showing
 * the real, interpretable percentage-point gap. BGV is deliberately NOT gated here (unlike for
 * isAbsCount): BGV is a plain population-weighted variance of the raw percentage values, not a
 * division by a reference value, so it stays stable and meaningful even when one group's growth
 * rate is near zero.
 */
function isGrowthRateMeasure(measure: string | undefined): boolean {
  return /^pdif_/.test(measure ?? '');
}

/**
 * 2026-12-16: real population-share-by-race data, for Levin's Population Attributable Risk
 * formula (lib/equity-gap.ts's computePAR()). Checked what's actually available before writing
 * this, per the stats-validation finding that PAR% was using (RR-1)/RR (Excess Fraction) with
 * no population-share input at all:
 *   - State level: canonical_extended_allrace.json ships a pre-computed percentage directly,
 *     indicator_id 'population.race_share_2023' (e.g. Black alone = 4.76% of Nebraska). Used
 *     as-is (divided by 100 for a proportion).
 *   - County/ZCTA level: geo_indicators_acs_allrace_county.json /
 *     geo_indicators_acs_allrace_zcta.json ship raw population COUNTS by race,
 *     indicator_id 'acs_total_population', for exactly 7 groups: white, black, hispanic,
 *     asian, aian, nhpi, multiracial — no separate state-average total to divide by, so the
 *     share is computed here as each group's count over the sum of all 7.
 *   Caveat, disclosed rather than hidden: Hispanic/Latino is a Census ETHNICITY that overlaps
 *   with the race categories (a person can be both "White" and "Hispanic"), so summing all 7
 *   as if they were mutually exclusive double-counts Hispanic individuals who also marked a
 *   race category, modestly overstating the denominator. This matches how the rest of this
 *   app already treats "hispanic" as one more parallel race-group bucket (CANONICAL_RACE_ORDER,
 *   RACE_DISPLAY_LABELS, etc. all do this), so it's not a new inconsistency, but it is still an
 *   approximation worth knowing about — not a claim of Census-exact demographic math.
 *   No such file exists below county/ZCTA level in this app's data (tract-level population
 *   exists but not consistently by the same 7 race groups), so returns null there and PAR%
 *   should be omitted rather than shown wrong.
 */
export function computePopulationShareByRace(rows: ExtIndicatorRow[]): Record<string, number> | null {
  const sharePct = rows.filter(r => r.indicator_id === 'population.race_share_2023' && r.value != null);
  if (sharePct.length > 0) {
    const out: Record<string, number> = {};
    for (const r of sharePct) {
      if (r.race_group) out[r.race_group] = (r.value as number) / 100;
    }
    return out;
  }

  // 2026-12-23 (race-count audit RC-02): a race's share is its count over the published TOTAL population of the same place and year
  // (race group 'all'), never over the sum of the race rows: the groups overlap (Hispanic residents are counted in a race group too), so the
  // sum overstates the denominator (state +5.5%, county median +2.3%, up to +25.8%) and understates every share and PAR%. Rows of several years
  // are never added together: one year, the newest that has a total.
  for (const id of ['acs5_b01001_population', 'acs_total_population']) {
    const counts = rows.filter(r => r.indicator_id === id && r.value != null && Number(r.value) >= 0 && r.race_group);
    const totals = counts.filter(r => r.race_group === 'all' && Number(r.value) > 0);
    if (totals.length === 0) continue;
    const year = Math.max(...totals.map(r => Number(r.year) || 0));
    const total = Number(totals.find(r => (Number(r.year) || 0) === year)!.value);
    const out: Record<string, number> = {};
    for (const r of counts) {
      if (r.race_group === 'all' || (Number(r.year) || 0) !== year) continue;
      out[r.race_group] = Math.min(1, Number(r.value) / total);
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  return null; // no total-population figure for this geography: callers must omit PAR%, not guess (no sum of overlapping groups).
}

/** UI-BUG-4: Strip nea_ prefix and _YYYYMMDD suffix; prefer raw indicator label */
export function cleanLabel(id: string, rawLabel?: string): string {
  if (rawLabel && rawLabel.trim()) {
    let label = rawLabel.trim();
    // Strip internal namespace prefixes: "Acs5 2022.", "Acs ", "Health Insurance.", "Health Chr ", etc.
    label = label
      .replace(/^Acs5?\s+\d*\.?\s*/i, '')
      .replace(/^Acs\s+/i, '')
      .replace(/^Health\s+Insurance\.?\s*/i, '')
      .replace(/^Health\s+Chr\s+/i, '')
      .replace(/^Health\s+Ins\.?\s*/i, '');
    if (!label) label = rawLabel.trim();
    return label.replace(/^\w/, c => c.toUpperCase());
  }
  let s = id;
  // 2026-12-19 (Results-page verification round, found while checking label readability):
  // several wired files use a lowercase dot-namespace prefix on their indicator_id instead of
  // (or in addition to lacking) any label field -- "nea.working_poor_rate", "education.
  // preschool_enrollment_race", "qwi.avg_employment", etc. -- and none of those rows has
  // indicator/indicator_label/indicator_name/label set, so they fall all the way through to
  // this ID-slugification fallback, where the dot was never stripped: "Nea.Working Poor Rate",
  // "Education.Preschool Enrollment Race" (confirmed live on neequityatlas.com/results).
  // Surveyed every wired file for this pattern: the namespaces actually present are nea, qwi,
  // brfss, health, education, economics, population, housing, civic, justice, demographics --
  // a fixed enumeration would need updating every time a new one shows up, so this strips any
  // lowercase-word-then-dot prefix generically instead. Safe because (a) it only runs here, in
  // the no-real-label fallback, never touching an actual rawLabel, and (b) every real concept
  // name in this codebase's ids is snake_case with underscores, never dot-separated -- a dot
  // right after a lowercase word, at the very start of an id, is this namespace-prefix pattern
  // and nothing else (confirmed: no id matches this shape except genuine `ns.concept_name`
  // cases). `acs5_2022.poverty_rate`-style ids are unaffected -- the underscore inside "acs5_
  // 2022" breaks the match before the dot, exactly as intended, since those already carry a
  // real label elsewhere.
  // 2026-12-19 (Results UX review): the namespace may itself contain underscores
  // ("criminal_justice.arrest_share_race" displayed as "Criminal Justice.Arrest Share Race"), so
  // allow them: strip any lowercase snake_case word run followed by a dot at the start of the id.
  s = s.replace(/^[a-z][a-z0-9_]*\./, '');
  s = s.replace(/^nea_/, '');
  s = s.replace(/_\d{8}$/, '');
  return s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/**
 * 2026-12-18 (data-source selector): turns an ALL_DATA_FILES url ("/data/geo_indicators_
 * workforce.json") into a short, human-readable label ("Workforce") for the source-choice
 * control. Not a hand-curated table (103 wired files) -- strips the common prefix/suffix and
 * title-cases what's left, which reads fine for every file this feature actually surfaces
 * (confirmed against the 74 real cross-file collision pairs the audit found).
 */
export function sourceLabel(url: string): string {
  return cleanSourceLabel(url);
}

/** Level implied by an id's shape, for rows that carry no geo_type/geography_level at all. */
function inferLevelFromId(id: string | undefined): string {
  const v = String(id ?? '');
  if (/^(NE|31)$/i.test(v)) return 'state';
  if (/^31\d{3}$/.test(v)) return 'county';
  if (/^(68|69)\d{3}$/.test(v)) return 'zcta';
  return '';
}

/**
 * "Source: ..." text that tells same-label rows apart: the registry's source and vintage ("<source>, <vintage>").
 * An indicator the registry has no source for shows its vintage alone, never a file name or "Other": a data
 * file is not a source a reader can look up. Empty when the registry has neither.
 */
function sourceQualifier(row: PivotRow): string {
  const name = row.meta?.source && !/^other$/i.test(row.meta.source.trim()) ? row.meta.source.trim() : '';
  const vintage = row.meta?.vintage?.trim() ?? '';
  return name && vintage ? `${name}, ${vintage}` : name || vintage;
}

function mapRaw(raw: RawRow, domain: string): ExtIndicatorRow {
  const yrRaw = typeof raw.year === 'string' ? parseInt(raw.year, 10) : raw.year;
  const yr = Number.isNaN(yrRaw) ? null : yrRaw;
  const rawVal = raw.value;
  const val = typeof rawVal === 'string' ? parseFloat(rawVal) : rawVal;
  const indId = raw.indicator_id ?? raw.indicator ?? '';
  // CR-M2: detect string suppression markers + numeric 0/1 suppressed flag
  // BUG-3/6: exact-zero suppression for unemployment and homeownership rate indicators —
  // ACS 5-year ZCTA/ZIP estimates of 0.0 are small-cell artifacts (CV too high to report).
  const isExactZeroRate =
    val === 0 &&
    (indId.includes('unemployment') || indId.includes('homeownership') || indId.includes('homeown'));
  // 2026-12-16: extends the same BUG-3/6 pattern to the TOP boundary and to more rate-style
  // indicators, after confirming the exact boundary-value artifact is systemic, not isolated —
  // scanned every ZCTA-level file's suppressed:false rows for the same value repeating across
  // different ZIP codes for the same indicator (a value repeating exactly, by chance, across
  // unrelated geographies is the signature of a small-cell margin-of-error artifact, not real
  // agreement). Found poverty_rate=100 unsuppressed across 38 different ZIPs and
  // homeownership_rate=100 across 19 — the app's own existing data-quality caption already
  // tells users "estimates may... display extreme values (e.g., 0% or 100%)," this just
  // actually enforces that instead of only warning about it.
  // 2026-12-19: 'uninsured' added -- confirmed health.uninsured_rate (geo_indicators_health_
  // insurance_allrace.json, county-level) has the identical repeating-exact-boundary signature
  // as the indicators above: e.g. county 31041 jumps 1.28% (2020) -> 100% (2021) with no
  // suppressed flag set, the same small-cell artifact this check already catches for
  // unemployment/homeownership/poverty/bachelor's -- it just never had 'uninsured' in the list.
  const isExactBoundaryRate =
    (val === 0 || val === 100) &&
    (indId.includes('unemployment') || indId.includes('homeownership') || indId.includes('homeown') ||
     indId.includes('poverty') || indId.includes('bachelors') || indId.includes('bachelor') ||
     indId.includes('uninsured'));
  // 2026-12-16: median-household-income-style indicators specifically produced the identical
  // value $2,499 across 6+ different ZIP codes (acs_mhi_allrace_zcta/median_household_income),
  // which is not a plausible coincidence for a continuous dollar figure — this is a known ACS
  // artifact for median-income tables when the true median falls in the open-ended bottom
  // income bracket. No MOE/sample-size field exists on these rows to detect this more
  // precisely, so this is a disclosed floor heuristic, not a precise statistical test: $5,000
  // is comfortably above the confirmed $2,499 artifact and well below any plausible real
  // median household income, even for a small low-income subgroup.
  const isImplausibleLowIncome = isBracketFloorIncome(indId, val);
  const rowUnit = normalizeRawUnit(raw.unit ?? raw.value_unit) ?? inferUnit(raw.measure ?? '', indId);
  const isZeroWideMoe = isZeroWithWideMoe(val, raw.moe, rowUnit);
  const isSuppressed = rawVal === null ||
    (raw.suppressed === 1 || raw.suppressed === true) ||
    (typeof rawVal === 'string' && ['n/a', '*', 's', 'd'].includes(rawVal.toLowerCase())) ||
    isExactZeroRate || isExactBoundaryRate || isImplausibleLowIncome || isUnreliableByCv(val, raw.moe) || isZeroWideMoe;
  // a whole-county row filed under another geo_type (see countyFipsOfMislabeledRow) is county data
  const mislabeledCountyFips = countyFipsOfMislabeledRow(
    classifyGeoLevel(raw.geo_type ?? raw.geography_level ?? ''), raw.GEO_NAME ?? raw.geography_name,
    raw.geo_code_long ?? raw.geography_id, resolveGeoName);
  return {
    indicator_id: indId,
    // BUG (found 2026-12-17, DEM003 "Median Age by Race" not reaching Results UI): this fallback
    // chain never checked `raw.indicator_label` itself -- geo_indicators_demographics_allrace_v2.json
    // (and 3 other wired files: education_allrace_v2, health_chronic_allrace,
    // zcta_health_insurance_allrace) name their human-readable-label field `indicator_label`, not
    // `indicator`/`indicator_name`, so every row from those files got indicator_label: undefined
    // here. cleanLabel() then fell back to slugifying the raw indicator_id, which for an opaque
    // code like "DEM003" produces the literal string "DEM003" (no underscores to split, nothing
    // to title-case) instead of "Median Age by Race" -- a real label, just displayed as the
    // internal code and invisible to any "Median Age" search. Confirmed live: 13 of the 14 real
    // backfilled years (2011-2022, 2024) rendered under displayLabel "DEM003" for Douglas County;
    // only 2023 showed "Median Age by Race" correctly, because a second file
    // (geo_indicators_demographics_canonical.json) that DOES use the `indicator` field name also
    // contributes a 2023 row with a different `measure`, so it survives as its own pivot row.
    // Checked every wired file with an `indicator_label` key: none also has an `indicator` key,
    // so adding it to the chain can't shadow or conflict with the existing fallback.
    // 2026-12-18: added `raw.label` as a 4th fallback for geo_indicators_infrastructure_allrace.json
    // (INF003/INF006), which named its label field `label` instead of any of the first three --
    // same bug class, same fix pattern. Without this, cleanLabel() fell back to slugifying the
    // bare indicator_id, showing the raw codes "INF003"/"INF006" on the Results table instead of
    // "With Internet subscription"/"Foreign-born population share".
    indicator_label: raw.indicator || raw.indicator_label || raw.indicator_name || raw.label || undefined, // LOC-7: fall back to indicator_name field
    measure: raw.measure || undefined,
    domain,
    // 2026-12-16: repointed from lib/data.ts's libNormalizeGeoCode to the canonical
    // lib/canonical/geography.ts's resolveGeo() — confirmed byte-for-byte identical output for
    // every level except 'place': libNormalizeGeoCode treats geo_type '7'/'07' as zcta (a stale
    // entry in lib/data.ts's own GEO_TYPE_MAP) and blanket-slices to 5 chars, truncating a real
    // 7-digit Census Place FIPS (e.g. Lincoln City's "3128000" -> wrong "28000"); resolveGeo()
    // correctly classifies '7'/'07' as place and decodes the last 7 chars, confirmed against
    // geo_indicators_economics__business_revenue.json's GEO_NAME:"Lincoln City, NE" row, live
    // in 11 ALL_DATA_FILES entries per pipeline-audit's 2026-12-16 data-warehouse audit.
    geography_id: mislabeledCountyFips ?? resolveGeo(raw).id,
    // Defensive guard added 2026-12-16: a purely-numeric race_label/raceth_label (e.g. the
    // stray raceth_label:"07" row in geo_indicators_social_justice.json — raceth:"99",
    // raceth_label:"07", not even a self-consistent code) must not be trusted as a real label;
    // route it through the numeric-code table instead of keeping it as a literal "07" string
    // that matches nothing. This is the same class of bug that used to make
    // geo_indicators_justice_canonical.json's race breakdown disappear entirely before its
    // raceth_label values were fixed to real strings ("White", "Black", ...) upstream — this
    // guard is defense-in-depth for any other file that still ships the old pattern.
    race_group: (() => {
      const isRealLabel = (s?: string) => !!s && !/^\d{1,2}$/.test(s.trim());
      const rawLabel = raw.race_label || raw.raceth_label;
      if (isRealLabel(rawLabel)) return mapRacethlabel(rawLabel!);
      if (raw.race_group) return normalizeRace(raw.race_group);
      if (raw.race_code) return normalizeRace(raw.race_code);
      // rawLabel, if present, was purely numeric (not a real label) — prefer the actual
      // raceth code field over treating the numeric-looking label as if it were the code
      // (a garbage row can have raceth and raceth_label disagree; raceth is the designated
      // code field and should win).
      const numericSource = String(raw.raceth ?? rawLabel ?? '').trim();
      return RACETH_CODE_MAP[numericSource] ?? normalizeRace(raw.raceth || rawLabel || '');
    })(),
    value:
      val == null || (typeof val === 'number' && Number.isNaN(val)) ? null : val,
    year: yr ?? 0,
    unit: rowUnit, // CR-L2 + STAT-BUG-1
    _tractBoundaries: raw.tract_boundaries ? String(raw.tract_boundaries) : undefined,
    // the published 90% margin of error, in the value's own unit (null when absent): the disparity tests use it, never an assumed SE
    _rel: (() => {
      const num = (x: unknown) => { const v = typeof x === 'string' ? parseFloat(x) : x; return typeof v === 'number' && Number.isFinite(v) ? v : null; };
      const numerator = num(raw.numerator ?? raw.num); const denominator = num(raw.denominator ?? raw.den); const moeLevel = num(raw.moe_level);
      // the source's own "Unreliable" mark (County Health Rankings; value kept in the row) travels with the counts so the cell is badged, never a bare number
      const qualityFlag = typeof raw.quality_flag === 'string' && raw.quality_flag ? raw.quality_flag : null;
      return numerator == null && denominator == null && moeLevel == null && qualityFlag == null ? undefined : { numerator, denominator, moeLevel, qualityFlag };
    })(),
    moe: (() => { const m = typeof raw.moe === 'string' ? parseFloat(raw.moe) : raw.moe; return typeof m === 'number' && Number.isFinite(m) && m > 0 ? m : null; })(),
    _moeBasis: typeof raw.moe_basis === 'string' && raw.moe_basis && raw.moe != null ? raw.moe_basis : undefined,
    rse: null,
    rse_flag: false,
    suppressed: isSuppressed, // CR-M2
    // the pipeline's own reason when it gave one; otherwise the display rule that suppressed the cell
    suppression_reason: !isSuppressed ? null
      : (typeof raw.suppression_reason === 'string' && raw.suppression_reason) ? raw.suppression_reason
      : (isUnreliableByCv(val, raw.moe) || isZeroWideMoe) ? 'high_moe'
      : isImplausibleLowIncome ? 'api_bracket_floor'
      : (isExactZeroRate || isExactBoundaryRate) ? 'low_n'
      : 'suppressed', // CR-M2
    quality_tier: 'T3',
    z_score: null,
    p_value: null,
    fdr_significant: false,
    // 2026-12-16: classifyGeoLevel() correctly resolves geo_type '7'/'07' to 'place' (confirmed
    // via GEO_NAME "Lincoln City, NE"); libNormalizeGeoType's own GEO_TYPE_MAP still maps '7'/'07'
    // to 'zcta' (same stale entry the geography_id fix above works around) — kept as the fallback
    // for every other geo_type value, where the two functions already agree.
    // 2026-12-19: rows with neither geo_type nor geography_level (geo_indicators_acs_allrace_zcta_*.json,
    // 203,000 rows, and geo_indicators_acs_allrace_county.json) got an empty level, and the geoType
    // filter on the page then dropped the whole file: ZIP 68104 showed 66 indicators with geoType=zcta
    // but 117 without it. Infer the level from the id shape instead.
    geography_level: mislabeledCountyFips ? 'county' :
      classifyGeoLevel(raw.geo_type ?? raw.geography_level ?? '') ??
      (libNormalizeGeoType(raw.geo_type ?? raw.geography_level ?? '') || inferLevelFromId(resolveGeo(raw).id)),
    vintage_year: yr,
    cohens_d: null, // enriched after pivot — STAT-BUG-2
    index_of_disparity: null,
    hp2030_benchmark: null,
  };
}

/** R-02: Normalize rate-ratio measure name variants so rows group together */
const RATE_RATIO_MEASURE_VARIANTS = new Set(['rate_ratio', 'rateRatio', 'RR', 'RateRatio', 'rr']);

function normalizeMeasureForKey(measure: string | undefined): string {
  if (!measure) return '';
  if (RATE_RATIO_MEASURE_VARIANTS.has(measure)) return 'rate_ratio';
  return measure;
}

/** 2026-12-19 (measure-variant labeling): ~194 of 787 indicator_ids carry 2+ distinct `measure`
 *  values under one generic display label (e.g. School Poverty's pct_highpov_primschls vs
 *  pct_highpov_allschls -- 4 poverty tiers x 4 school levels, 16 real sub-metrics; or the IPUMS
 *  trackC family's pPOV_150_25TO64_ipums -- poverty threshold x age bracket). Hand-curating all
 *  194 isn't feasible, so this expands two identified, confidently-decodable code families
 *  (verified against the live data and the pipeline's own Census/IPUMS variable naming
 *  convention, not guessed), then falls back to plain underscore-to-space + title-case for
 *  anything else -- always MORE distinguishing than the bare code, even when not perfectly
 *  worded, and never silently merges or averages the values themselves (that stays a
 *  data-pipeline decision, not a display one).
 *
 *  2026-12-19 (user-reported, corrected): the first version of both families silently failed to
 *  expand ANY underscore-adjacent token (e.g. "highpov_primschls" stayed "Highpov Primschls", not
 *  "High-Poverty Primary Schools") -- `_` is itself a `\w` character in JS regex, so `\b` never
 *  matches right next to one. Every boundary check below uses `(?:^|_)...(?:_|$)` instead, tested
 *  against all 60 live IPUMS measure codes and the School Poverty family before shipping. */
const yieldToMain = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

const humanizeMeasureCache = new Map<string, string>();
/** humanizeMeasure is a pure function of the measure code and runs once per row group, so memoize it. */
export function humanizeMeasure(measure: string | undefined): string {
  const key = measure ?? '';
  let out = humanizeMeasureCache.get(key);
  if (out === undefined) {
    out = humanizeMeasureUncached(measure);
    // a source code (SS002, emp_meas01_4) is never shown: fall back to the words of the measure, or "Series" when it has none (lib/readable-label.ts); cached with the result
    if (containsCodeToken(out)) out = readableMeasure(measure) ?? 'Series';
    humanizeMeasureCache.set(key, out);
  }
  return out;
}

const STRATA_FIELD_LABELS: Record<string, string> = {
  agecat: 'Age group', age: 'Age group', gradelvl: 'Grade', grade: 'Grade', question: 'Question',
  data_format: 'Format', sex: 'Sex', emp_meas: 'Measure', meas: 'Measure',
};

function humanizeMeasureUncached(measure: string | undefined): string {
  if (!measure) return 'Overall';
  // field abbreviations with no pattern to humanize (Environmental Health): lib/measure-labels.ts
  const known = knownMeasureLabel(measure);
  if (known) return known;

  // Strata folded into the measure name by the data pipeline: `<base>__<field><nn>_<value>`
  // (e.g. pWAGE.._ipums__agecat01_3 = one age bracket of that wage measure). Humanize the base and
  // name the stratum, so two brackets never read as the same number twice.
  const strataAt = measure.indexOf('__');
  if (strataAt > 0) {
    const m = measure.slice(strataAt + 2).match(/^([A-Za-z_]+?)(\d*)_([A-Za-z0-9]+)$/);
    if (m) {
      const field = m[1].toLowerCase();
      const fieldLabel = STRATA_FIELD_LABELS[field]
        ?? field.split('_').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
      return `${humanizeMeasure(measure.slice(0, strataAt))} \u2014 ${fieldLabel} ${m[3]}`;
    }
  }

  // Family 1: IPUMS trackC codes (confirmed via the live data, e.g. pPOV_100_ipums = 0.1234 for
  // "All" races -- a genuine 0-1 proportion, not a guess). Standard Census/IPUMS naming: a p/n
  // prefix (percent/number), a core concept token, an optional 100/150/200 poverty-line
  // threshold (federal poverty level, a standard convention), an optional age bracket, and an
  // _ipums source suffix.
  if (/_ipums$/i.test(measure)) {
    let s = measure.replace(/_ipums$/i, '');
    // NMALL's leading N is part of the concept name, not a generic "number of" prefix -- check
    // the un-stripped string first or the strip below would eat it.
    if (/^p?NMALL$/i.test(s)) return 'Total Population';
    const isCount = /^n/.test(s);
    const hasAvgPrefix = /^avg/i.test(s);
    s = s.replace(/^avg/i, '').replace(/^[pn]_?/i, '');
    const isCurrDollars = /CURRdlrs/i.test(measure);
    s = s.replace(/_CURRdlrs$/i, '');
    const CONCEPTS: [RegExp, string][] = [
      [/OF_FT_WRKS_BLWPOV/i, 'Full-Time Workers Below Poverty'],
      [/WRKPOV/i, 'Working Poor'],
      [/^POV/i, 'Poverty'],
      [/EMP_CIV_16PLS/i, 'Employment (Civilian, 16+)'],
      [/^EMP$/i, 'Employment'],
      [/UNEMP/i, 'Unemployment'],
      [/HHOWN/i, 'Homeownership'],
      [/^BURD/i, 'Housing Cost Burden'],
      [/DSCNYUTS/i, 'Disconnected Youth'],
      [/VEHICHH_ZERO/i, 'Households With No Vehicle'],
      [/WAGE15DLRSPLS/i, 'Wages 15 Dollars Plus Per Hour'],
      [/EduAttain/i, 'Educational Attainment'],
      [/MEDWAGE/i, 'Median Wage'],
      [/HHINC/i, 'Household Income'],
      [/MED_?AGE/i, 'Median Age'],
      [/^AGE$/i, 'Age'],
      [/TRANTIME/i, 'Commute Time'],
    ];
    const ernincgroMatch = s.match(/ernincgro(\d+)th/i);
    if (ernincgroMatch) return `Earnings Growth (${ernincgroMatch[1]}th percentile)`;
    let matched = false;
    for (const [re, label] of CONCEPTS) {
      if (re.test(s)) { s = s.replace(re, label); matched = true; break; }
    }
    if (!matched) return (isCount ? '# ' : '') + s.replace(/_/g, ' ').trim();
    // Percentile marker (HHINC_20 = 20th-percentile household income, HHINC_95 = 95th) -- scoped
    // to Household Income specifically, since a bare 2-digit number elsewhere is ambiguous.
    const pctileMatch = /Household Income/.test(s) ? s.match(/(?:^|_)(\d{1,2})(?:_|$)/) : null;
    let pctile = '';
    if (pctileMatch) {
      pctile = ` (${pctileMatch[1]}th percentile)`;
      s = s.slice(0, pctileMatch.index) + (pctileMatch[0].startsWith('_') && pctileMatch[0].endsWith('_') ? '_' : '') + s.slice((pctileMatch.index ?? 0) + pctileMatch[0].length);
    }
    // Poverty-line threshold: 100/150/200 right after the concept token, a standard FPL
    // (Federal Poverty Level) multiple convention, not a guess -- confirmed these three exact
    // values are the only ones present across all 60 IPUMS measures in this dataset.
    const thresholdMatch = s.match(/(?:^|_)(100|150|200)(?:_|$)/);
    let threshold = '';
    if (thresholdMatch) {
      threshold = ` (${thresholdMatch[1]}% FPL)`;
      s = s.slice(0, thresholdMatch.index) + (thresholdMatch[0].startsWith('_') && thresholdMatch[0].endsWith('_') ? '_' : '') + s.slice((thresholdMatch.index ?? 0) + thresholdMatch[0].length);
    }
    // Age bracket: LT5 (under 5), NtoM (a range), NPLS (N or older) -- unambiguous structural
    // patterns, not a lookup guess.
    let ageBracket = '';
    const ltMatch = s.match(/(?:^|_)LT(\d+)(?:_|$)/i);
    const rangeMatch = s.match(/(?:^|_)(\d+)[Tt][Oo](\d+)(?:_|$)/);
    const plsMatch = s.match(/(?:^|_)(\d+)PLS(?:_|$)/i);
    if (ltMatch) { ageBracket = `, Under ${ltMatch[1]}`; s = s.replace(ltMatch[0], ''); }
    else if (rangeMatch) { ageBracket = `, Ages ${rangeMatch[1]}-${rangeMatch[2]}`; s = s.replace(rangeMatch[0], ''); }
    else if (plsMatch) { ageBracket = `, ${plsMatch[1]}+`; s = s.replace(plsMatch[0], ''); }
    const prefix = hasAvgPrefix ? 'Average ' : '';
    const dollarsTag = isCurrDollars ? ' (Current Dollars)' : '';
    return `${prefix}${s.replace(/_/g, ' ').trim()}${pctile}${threshold}${ageBracket}${dollarsTag}`;
  }

  // Family 2: School Poverty-style pct_<tier>_<schoollevel> codes.
  const POVERTY_TIERS: Record<string, string> = {
    lowpov: 'Low-Poverty', midlowpov: 'Mid-Low-Poverty', midhighpov: 'Mid-High-Poverty', highpov: 'High-Poverty',
  };
  const SCHOOL_LEVELS: Record<string, string> = {
    allschls: 'All Schools', primschls: 'Primary Schools', midschls: 'Middle Schools', highschls: 'High Schools',
  };
  let s = measure.replace(/^pct_/, '');
  for (const [k, v] of Object.entries(POVERTY_TIERS)) {
    s = s.replace(new RegExp(`(?:^|_)${k}(?:_|$)`, 'gi'), m => (m.startsWith('_') ? '_' : '') + v + (m.endsWith('_') ? '_' : ''));
  }
  for (const [k, v] of Object.entries(SCHOOL_LEVELS)) {
    s = s.replace(new RegExp(`(?:^|_)${k}(?:_|$)`, 'gi'), m => (m.startsWith('_') ? '_' : '') + v + (m.endsWith('_') ? '_' : ''));
  }
  if (/[A-Z-]/.test(s)) return s.replace(/_/g, ' ').trim();

  // Family 3 (fallback): generic underscore-to-space + title-case for anything not in a known
  // family -- already human-readable codes (e.g. "Algebra1 Enrollment") pass through unaffected.
  return stripTrailingUnitWord(s
    .split(/[_\s]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' '));
}

/** STAT-BUG-2: Compute Cohen's h (proportions) or d (rates) for matched Black/White
 *  pairs and store on Black rows so computeEquityGapScore Component 2 is active. */
function enrichCohensD(rows: ExtIndicatorRow[]): ExtIndicatorRow[] {
  const byKey = new Map<string, ExtIndicatorRow[]>();
  for (const row of rows) {
    // RES-4: include unit in key to prevent cross-unit comparisons (e.g. annual salary vs hourly wage)
    // Group by metricKey(), not the raw indicator_id — collapses the confirmed same-year id
    // collision on this branch (e.g. 'acs5_2022.median_household_income' vs bare
    // 'median_household_income' in geo_indicators_county_allrace.json, identical values for
    // every race group) into one group, while genuinely different vintages stay separate.
    const key = `${metricKey(row.indicator_id)}|||${normalizeMeasureForKey(row.measure)}|||${row.year}|||${row.unit ?? ''}`;
    let bucket = byKey.get(key);
    if (!bucket) { bucket = []; byKey.set(key, bucket); }
    bucket.push(row);
  }

  return rows.map(row => {
    if (row.value == null) return row;
    // Group by metricKey(), not the raw indicator_id — collapses the confirmed same-year id
    // collision on this branch (e.g. 'acs5_2022.median_household_income' vs bare
    // 'median_household_income' in geo_indicators_county_allrace.json, identical values for
    // every race group) into one group, while genuinely different vintages stay separate.
    const key = `${metricKey(row.indicator_id)}|||${normalizeMeasureForKey(row.measure)}|||${row.year}|||${row.unit ?? ''}`;
    const group = byKey.get(key) ?? [];
    const ref = group.find(r => (r.race_group === 'ne_state_avg' || r.race_group === 'all') && r.race_group !== row.race_group)
      ?? group.find(r => r.race_group === 'white' && r.race_group !== row.race_group);
    if (!ref || ref.value == null) return row;

    const fVal = Number(row.value);
    const rVal = Number(ref.value);
    if (isNaN(fVal) || isNaN(rVal)) return row;

    let cohens_d: number;
    if (row.unit === 'percent_0_100' || row.unit === 'proportion') {
      const scale = row.unit === 'proportion' ? 1 : 100;
      const fp = Math.max(0, Math.min(1, fVal / scale));
      const rp = Math.max(0, Math.min(1, rVal / scale));
      cohens_d = 2 * (Math.asin(Math.sqrt(fp)) - Math.asin(Math.sqrt(rp)));
    } else {
      const pooledSD = Math.sqrt((fVal * fVal + rVal * rVal) / 2) || 1;
      cohens_d = (fVal - rVal) / pooledSD;
    }
    // rows here were created by mapRaw/applyIndicatorRegistry in this same load, so tag in place (no per-row copy)
    row.cohens_d = cohens_d;
    return row;
  });
}

/** UI-BUG-1: Pivot flat rows into comparison rows for two race groups.
 *  Groups by indicator_id + measure + year to fix BUG-R19 (per-measure pairing).
 *  raceA defaults to 'black'; raceB defaults to 'all' (NE State Average — required reference per user spec).
 *  All race groups in `rows` are captured for multi-group IoD computation. */
const COMPOSITION_RACES = new Set(['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']);

export function pivotRows(rows: ExtIndicatorRow[], raceA = 'black', raceB = 'all'): PivotRow[] {
  // Build an index map — react-best-practices: js-index-map rule
  const groups = new Map<string, ExtIndicatorRow[]>();
  for (const row of rows) {
    // RES-4: include unit in key to prevent cross-unit rate ratio computation (annual $ vs hourly $)
    // Group by metricKey(), not the raw indicator_id — collapses the confirmed same-year id
    // collision on this branch (e.g. 'acs5_2022.median_household_income' vs bare
    // 'median_household_income' in geo_indicators_county_allrace.json, identical values for
    // every race group) into one group, while genuinely different vintages stay separate.
    const key = `${metricKey(row.indicator_id)}|||${normalizeMeasureForKey(row.measure)}|||${row.year}|||${row.unit ?? ''}`;
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = [];
      groups.set(key, bucket);
    }
    bucket.push(row);
  }

  const result: PivotRow[] = [];
  for (const [, group] of groups) {
    const focalRow = group.find(r => r.race_group === raceA);
    const refRow   = group.find(r => r.race_group === raceB);
    if (!focalRow && !refRow) continue;

    const ref = (focalRow ?? refRow)!;
    const direction = getIndicatorDirection(ref.indicator_id);

    // --- CR-C1 fix: use computeRateRatio() to prevent unit-mixing corruption ---
    const focalAsIndicator = focalRow ? { ...focalRow, value: focalRow.suppressed ? null : focalRow.value } : null;
    const refAsIndicator   = refRow   ? { ...refRow,   value: refRow.suppressed   ? null : refRow.value   } : null;

    let rateRatio: number | null =
      focalAsIndicator && refAsIndicator
        ? computeRateRatio(focalAsIndicator as Parameters<typeof computeRateRatio>[0], refAsIndicator as Parameters<typeof computeRateRatio>[1], direction)
        : null;

    // R-02: fallback to pre-computed rate ratio stored directly in the data
    if (rateRatio == null) {
      const rrRow = group.find(r => RATE_RATIO_MEASURE_VARIANTS.has(r.measure ?? ''));
      if (rrRow?.value != null && !rrRow.suppressed) {
        const rrVal = Number(rrRow.value);
        if (!isNaN(rrVal)) rateRatio = rrVal;
      }
    }

    // BUG-QWI/BUG-R3b/BUG-R3: absolute-headcount measures (QWI employment counts, population
    // counts, wage-indicator worker-count rows) are meaningless as cross-geography rate ratios —
    // see isAbsoluteCountMeasure() above, now shared with DisparityMetricsPanel/TopGapsPanel/
    // ForestPlot/criticalCount's own fresh RR computations so none of them can disagree on which
    // indicators are comparable. Also gates IoD/worstGroup/BGV below (2026-12-17) — those were
    // still computed unconditionally from the same raw groupValues regardless of rateRatio, so
    // e.g. "Employment Count by Race (QWI)" showed a real-looking IoD (93.5) in the live
    // Disparity Metrics panel, which also showed a wrong, uncaught Rate Ratio/Rate Diff of its
    // own there (that panel never read this function's rateRatio field — see its own fix above).
    // A set of per-race values that adds up to a whole is a composition (each race's slice of one total),
    // not a rate, so it has no meaningful ratio against the state average (see looksLikeCompositionShare).
    const compositionValues: number[] = [];
    for (const r of group) {
      if (r.value != null && !r.suppressed && COMPOSITION_RACES.has(r.race_group ?? '')) compositionValues.push(Number(r.value));
    }
    const isComposition = ref._meta?.composition === true || ref._meta?.measureType === 'composition' || isCompositionShareIndicator(ref.indicator_id) || looksLikeCompositionShare(compositionValues, unitOf(ref));
    const isAbsCount = isAbsoluteCountMeasure(ref.measure, ref.indicator_id) || ref._notComparable === true || isComposition;
    // 2026-12-17: see isGrowthRateMeasure() above — a percent-change/growth-rate measure
    // (pdif_pop_comb) cannot be meaningfully expressed as a Rate Ratio; gated the same way
    // isAbsCount is, below.
    const isGrowthRate = isGrowthRateMeasure(ref.measure);
    if (isAbsCount || isGrowthRate) rateRatio = null;

    // Legacy convenience aliases kept for existing UI consumers
    const bVal = focalRow?.suppressed ? null : (focalRow?.value ?? null);
    const wVal = refRow?.suppressed   ? null : (refRow?.value   ?? null);

    let gapTier: PivotRow['gapTier'] = null;
    // BUG-RN5: suppress tier when focal race has no actual value — pre-computed
    // rate_ratio rows can make rateRatio non-null even when the selected race has
    // no data at this geography, producing spurious "Low"/"Near parity" labels.
    if (rateRatio != null && bVal !== null) {
      const classRatio =
        direction === 'higher_better' && bVal != null && bVal !== 0
          ? (wVal ?? 0) / bVal
          : rateRatio;
      if (classRatio > 2.0) gapTier = 'critical';
      else if (classRatio >= 1.5) gapTier = 'moderate';
      else if (classRatio >= 0.9) gapTier = 'low';
      else gapTier = 'inverse';
    }

    // --- Multi-group: collect all race groups present in this bucket ---
    const groupValues: Record<string, number | null> = {};
    const groupSuppressed: Record<string, boolean> = {};
    const groupSuppressReason: Record<string, SuppressionCategory | undefined> = {};
    const groupSynthetic: Record<string, boolean> = {};
    const groupMoe: Record<string, number | null> = {};
    const groupMoeBasis: Record<string, string> = {};
    const groupRel: Record<string, { numerator?: number | null; denominator?: number | null; moeLevel?: number | null; qualityFlag?: string | null }> = {};
    for (const r of group) {
      const slug = r.race_group;
      if (!slug) continue;
      groupMoe[slug] = r.suppressed ? null : (typeof r.moe === 'number' ? r.moe : null);
      if (!r.suppressed && r._moeBasis) groupMoeBasis[slug] = r._moeBasis;
      if (r._rel && !r.suppressed) groupRel[slug] = r._rel;
      groupValues[slug]    = r.suppressed ? null : (r.value ?? null);
      groupSuppressed[slug] = r.suppressed ?? false;
      if (r.suppressed) groupSuppressReason[slug] = suppressionCategory(r.suppression_reason, r.indicator_id);
      groupSynthetic[slug] = r._syntheticStateAvg ?? false;
    }

    // Index of Disparity — prefer Nebraska state average ('all') as reference per
    // AHRQ IoD guidance; fall back to White when 'all' is absent. Growth-rate measures are
    // excluded too: IoD divides each group's deviation by the reference value (lib/equity-gap.ts
    // computeIndexOfDisparity()), the exact same near-zero-denominator instability as Rate Ratio.
    // a legacy "state average" that is just the mean of the group rows is not a total: drop every ratio built on it
    const referenceNotATotal = referenceIsPlainGroupMean(groupValues, 'all', inferSourceFamily(ref._meta?.source));
    if (referenceNotATotal && raceB === 'all') { rateRatio = null; gapTier = null; }
    // series with verified source defects (no lineage / wrong values / tribal police missing) produce no ratio, tier or ranking
    const gapExcluded = gapRankingExclusion(ref.indicator_id, { geographyId: ref.geography_id, level: ref._meta?.pooled_area ? 'region' : ref.geography_level, year: ref.year, race: raceA }) ?? undefined;
    if (gapExcluded) { rateRatio = null; gapTier = null; }
    // an indicator with no better/worse direction (descriptive: counts of births, age mix, ...) has no gap tier and no "worst" group; its ratio stays descriptive
    if (direction === 'neutral') gapTier = null;
    // reliability standard: a ratio needs BOTH values usable for derived statistics (not unreliable / suppressed / without residents; unreported
    // precision only at state level or county-all) and its own CV must pass; otherwise no ratio and no tier ("Not enough reliable data to compare")
    let ratioNotReliable = false;
    if (rateRatio != null && focalRow && refRow && groupValues[raceA] != null && groupValues[raceB] != null) {
      const cellRow = { groupValues, groupMoe, groupRel, unit: ref.unit, meta: ref._meta, geographyLevel: ref.geography_level, year: ref.year, indicator_id: ref.indicator_id };
      if (!pairReliability(reliabilityCell(cellRow, raceA), reliabilityCell(cellRow, raceB)).ok) { ratioNotReliable = true; rateRatio = null; gapTier = null; }
    }
    const ioRef = 'all' in groupValues ? 'all' : raceB;
    // Safety net: values spanning >1000x are mixed scales, not a disparity (see hasScaleMismatch).
    const scaleMismatch = hasScaleMismatch(Object.values(groupValues));
    const iod = (isAbsCount || isGrowthRate || scaleMismatch || (referenceNotATotal && ioRef === 'all') || gapExcluded) ? null : computeIndexOfDisparity(groupValues, ioRef);

    // Worst group relative to reference, direction-adjusted — findWorstGroup() also divides by
    // the reference value, so growth-rate measures are excluded for the same reason as IoD above.
    const worst = (isAbsCount || isGrowthRate || scaleMismatch || (referenceNotATotal && raceB === 'all') || gapExcluded || direction === 'neutral') ? null : findWorstGroup(groupValues, raceB, direction);

    // R11: Between-Group Variance across all non-null group values. Deliberately NOT gated on
    // isGrowthRate — BGV is a plain population-weighted variance of the raw values, not a
    // division by a reference value, so it stays stable and meaningful for growth-rate percentages.
    const gVals = Object.values(groupValues).filter((v): v is number => v != null);
    let bgv: number | null = null;
    if (!isAbsCount && gVals.length >= 2) {
      const mean = gVals.reduce((s, v) => s + v, 0) / gVals.length;
      bgv = gVals.reduce((s, v) => s + (v - mean) ** 2, 0) / gVals.length;
    }
    // R11: 95% CI for ln(RR) — requires per-group sample sizes not in current data
    const lnRRci95: [number, number] | null = null;

    result.push({
      key: `${ref.indicator_id}|||${normalizeMeasureForKey(ref.measure)}|||${ref.year}|||${ref.unit ?? ''}`,
      indicator_id: ref.indicator_id,
      // the registry label is THE reader label (docs/data-standard.md section 11); cleanLabel only labels ids it lacks
      displayLabel: ref._label ?? cleanLabel(ref.indicator_id, ref.indicator_label),
      domain: ref.domain,
      year: ref.year,
      measure: ref.measure ?? '',
      blackValue: bVal,
      whiteValue: wVal,
      blackSuppressed: focalRow?.suppressed ?? false,
      whiteSuppressed: refRow?.suppressed   ?? false,
      rateRatio,
      gapTier,
      groupValues,
      groupSuppressed,
      groupMoe,
      groupMoeBasis,
      groupRel,
      referenceNotATotal,
      gapExcluded,
      geographyLevel: ref.geography_level,
      ratioNotReliable,
      groupSuppressReason,
      isComposition,
      groupSynthetic,
      indexOfDisparity: iod,
      unit: ref.unit,
      notComparable: ref._notComparable === true || isComposition,
      meta: ref._meta,
      worstGroup: worst?.group ?? null,
      worstGroupRR: worst?.ratio ?? null,
      bgv,
      lnRRci95,
      altSources: ref._altSources,
      activeSource: ref._source,
      sourceFile: ref._srcFile,
      tractBoundaries: ref._tractBoundaries,
    });
  }
  // Post-pivot dedup: collapse rows sharing the same displayLabel+year+measure+unit.
  // Root cause: overlapping data files may assign different indicator_ids to the same
  // real-world indicator, bypassing the pre-pivot key dedup (which keys on indicator_id).
  // This pass collapses visual duplicates that share the same human-readable label,
  // year, and measure — keeping the first occurrence per unique combination.
  const dedupSeen = new Set<string>();
  const dedupedResult: PivotRow[] = [];
  for (const row of result) {
    // row.key = "indicator_id|||measure|||year|||unit" — extract unit from the last segment
    const keyUnit = row.key.split('|||')[3] ?? '';
    const dedupKey = `${row.displayLabel}|||${row.year ?? ''}|||${normalizeMeasureForKey(row.measure)}|||${keyUnit}`;
    if (!dedupSeen.has(dedupKey)) {
      dedupSeen.add(dedupKey);
      dedupedResult.push(row);
    }
  }
  return dedupedResult;
}

/** What the CSV holds, matching what the page shows: `races` are the group columns on show (default: every group),
 *  `raceA` / `raceB` the focal and reference groups the Rate Ratio and Gap Tier columns compare. */
export interface CsvOptions { races?: readonly string[]; raceA?: string; raceB?: string }

/** UI-BUG-6: pivot rows as CSV text. The columns and the ratio column's name follow the reader's selection: the file
 *  used to hard-code a "Black/State Rate Ratio" header over whichever group the Compare menu had chosen. */
export function buildCsv(rows: PivotRow[], opts: CsvOptions = {}): string {
  const { raceA = 'black', raceB = 'all' } = opts;
  const raceKeys = (opts.races ?? (CANONICAL_RACE_ORDER as readonly string[])) as readonly string[];
  const headers = [
    'Indicator',
    'Domain',
    ...raceKeys.map(r => getRaceLabel(r)),
    `${getRaceLabel(raceA)}/${getRaceLabel(raceB)} Rate Ratio`,
    'Equity Gap Tier',
    'Year',
  ];
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = [
    headers.join(','),
    ...rows.map(r => [
      esc(r.displayLabel),
      esc(DOMAIN_LABELS[r.domain] ?? r.domain),
      ...raceKeys.map(race =>
        r.groupSuppressed[race]
          ? '"—"'
          : r.groupValues[race] != null
          ? (r.groupSynthetic[race] ? `~${r.groupValues[race]}` : r.groupValues[race])
          : '',
      ),
      r.rateRatio != null ? r.rateRatio.toFixed(3) : '',
      r.gapTier ?? '',
      r.year > 0 ? r.year : '',
    ].join(',')),
  ];
  return lines.join('\n');
}

/** UI-BUG-6: Export pivot rows to CSV and trigger browser download */
export function exportToCSV(rows: PivotRow[], geo: string, opts: CsvOptions = {}): void {
  const blob = new Blob([buildCsv(rows, opts)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `equity-data-${geo || 'nebraska'}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ─── Sub-components ───────────────────────────────────────────────────────────

const TIER_LABELS: Record<NonNullable<PivotRow['gapTier']>, string> = {
  critical: 'Large gap',
  moderate: 'Moderate gap',
  low: 'Small gap',
  inverse: 'Better than avg',
};

/** Color-coded badge: red >2.0×, yellow 1.5–2.0×, green <1.5× */
function EquityBadge({
  ratio,
  suppressed,
  gapTier,
}: {
  ratio: number | null;
  suppressed?: boolean;
  gapTier?: PivotRow['gapTier'];
}) {
  if (suppressed) {
    return (
      <span
        style={{
          display: 'inline-block',
          padding: '0.125rem 0.5rem',
          borderRadius: '2px',
          backgroundColor: '#DFE1E2',
          color: '#565C65',
          fontSize: '0.75rem',
          fontWeight: 600,
        }}
      >
        —
      </span>
    );
  }
  if (ratio == null)
    return <span style={{ color: '#71767a', fontSize: '0.75rem' }}>N/A</span>;

  // BUG-C7: use direction-aware gapTier when provided; fall back to ratio thresholds
  const tier: PivotRow['gapTier'] = gapTier ?? (
    ratio > 2.0 ? 'critical' :
    ratio >= 1.5 ? 'moderate' :
    ratio >= 0.9 ? 'low' : 'inverse'
  );

  const { bg, fg } =
    tier === 'critical'
      ? { bg: '#D54309', fg: '#FFFFFF' }
      : tier === 'moderate'
      ? { bg: '#FDB81E', fg: '#1b1b1b' }
      : tier === 'low'
      ? { bg: '#00A91C', fg: '#FFFFFF' }
      : { bg: '#1a4480', fg: '#FFFFFF' };

  // Plain-language labels (was Critical / Moderate / Low / Inverse). Thresholds are unchanged:
  // >2.0x, 1.5-2.0x, 0.9-1.5x, <0.9x of the comparison group.
  const tierLabel = tier ? TIER_LABELS[tier] : 'Unknown';

  return (
    <span
      style={{
        display: 'inline-block',
        padding: '0.125rem 0.5rem',
        borderRadius: '2px',
        backgroundColor: bg,
        color: fg,
        fontSize: '0.75rem',
        fontWeight: 600,
        whiteSpace: 'nowrap',
      }}
    >
      {isFinite(ratio) ? ratio.toFixed(2) : '∞'}× {tierLabel}
    </span>
  );
}

interface DataNote { key: string; title: string; body: string }

/** One collapsed notes panel replacing the stack of banners: shows the first note's headline and a count. */
function DataNotes({ notes }: { notes: DataNote[] }) {
  if (notes.length === 0) return null;
  const [first, ...rest] = notes;
  return (
    <details
      style={{ marginBottom: '1rem', border: '1px solid #A9AEB1', borderRadius: '4px', backgroundColor: '#F9F9F9' }}
    >
      <summary
        style={{ cursor: 'pointer', padding: '0.75rem 1rem', minHeight: '44px', fontSize: '0.875rem', color: '#1B1B1B', display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}
      >
        <AlertTriangle size={16} color="#C05600" strokeWidth={2} aria-hidden="true" />
        <strong>{first.title}</strong>
        {rest.length > 0 && <span style={{ color: '#565C65' }}>+ {rest.length} more note{rest.length !== 1 ? 's' : ''} about this data</span>}
      </summary>
      <ul role="list" style={{ margin: 0, padding: '0 1rem 0.875rem 2.25rem', fontSize: '0.875rem', color: '#3D4551', lineHeight: 1.5 }}>
        {notes.map(n => (
          <li key={n.key} style={{ marginBottom: '0.5rem' }}>
            <strong>{n.title}.</strong> {n.body}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** UI-BUG-5: USWDS shimmer skeleton for the results layout */
function ResultsSkeleton() {
  return (
    <>
      <section
        data-body-align="results"
        style={{ padding: '1.5rem 1.5rem 1.5rem var(--rc-pad-l, 1.5rem)', maxWidth: 'calc(1100px - var(--rc-trim, 0px))', margin: '0 auto 0 var(--rc-ml, auto)' }}
        aria-label="Loading equity data"
        aria-busy="true"
      >
        <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem' }}>
          {[180, 160, 190].map((w, i) => (
            <div
              key={i}
              style={{
                border: '1px solid #DFE1E2',
                borderRadius: '4px',
                padding: '1rem 1.5rem',
                width: w,
              }}
            >
              <div className="nea-skel" style={{ height: 12, width: '60%', marginBottom: 8 }} />
              <div className="nea-skel" style={{ height: 32, width: '40%', marginBottom: 6 }} />
              <div className="nea-skel" style={{ height: 10, width: '70%' }} />
            </div>
          ))}
        </div>
        <div style={{ border: '1px solid #DFE1E2', borderRadius: '4px', overflow: 'hidden' }}>
          <div
            style={{
              backgroundColor: '#DFE1E2',
              padding: '0.625rem 1rem',
              display: 'grid',
              gridTemplateColumns: '3fr 1.5fr 1fr 1fr 1.2fr 1.5fr',
              gap: '1rem',
            }}
          >
            {[0.7, 0.5, 0.6, 0.6, 0.65, 0.7].map((w, i) => (
              <div key={i} className="nea-skel" style={{ height: 12, width: `${w * 100}%` }} />
            ))}
          </div>
          {[1, 2, 3, 4, 5].map(i => (
            <div
              key={i}
              style={{
                padding: '0.75rem 1rem',
                display: 'grid',
                gridTemplateColumns: '3fr 1.5fr 1fr 1fr 1.2fr 1.5fr',
                gap: '1rem',
                backgroundColor: i % 2 === 0 ? '#F9F9F9' : '#FFFFFF',
                borderBottom: '1px solid #DFE1E2',
              }}
            >
              {[0.8, 0.6, 0.55, 0.55, 0.6, 0.65].map((w, j) => (
                <div
                  key={j}
                  className="nea-skel"
                  style={{ height: 12, width: `${w * 100}%` }}
                />
              ))}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

/** UI-BUG-2: Interactive race group toggle tabs (USWDS button-group pattern) */
function RaceGroupSelector({
  available,
  active,
  suppressedRaces,
  onChange,
}: {
  available: string[];
  active: string[];
  suppressedRaces?: Set<string>;
  onChange: (races: string[]) => void;
}) {
  const toggle = (race: string) => {
    if (active.includes(race)) {
      if (active.length > 1) onChange(active.filter(r => r !== race));
    } else {
      onChange([...active, race]);
    }
  };

  const suppressedList = suppressedRaces
    ? [...suppressedRaces].filter(r => isKnownRace(r) && !available.includes(r))
    : [];

  return (
    <div
      role="group"
      aria-label="Race group filter"
      style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap', alignItems: 'center' }}
    >
      <span
        style={{
          fontSize: '0.8125rem',
          color: '#565C65',
          fontWeight: 600,
          paddingRight: '0.25rem',
        }}
      >
        Race groups:
      </span>
      {available.map(race => {
        const isActive = active.includes(race);
        const color = RACE_COLORS[race] ?? '#565C65';
        return (
          <button
            key={race}
            type="button"
            onClick={() => toggle(race)}
            aria-pressed={isActive}
            style={{
              padding: '0.25rem 0.75rem',
              minHeight: '44px',
              border: `2px solid ${color}`,
              borderRadius: '2px',
              backgroundColor: isActive ? color : '#FFFFFF',
              color: isActive ? '#FFFFFF' : color,
              cursor: 'pointer',
              fontSize: '0.8125rem',
              fontWeight: 600,
              lineHeight: 1.4,
            }}
          >
            {/* R12: canonical display label */}
            {getRaceLabel(race)}
          </button>
        );
      })}
      {/* FINDING-COV-1: disabled chip for race groups present in data but fully suppressed */}
      {suppressedList.map(race => (
        <button
          key={`suppressed-${race}`}
          type="button"
          disabled
          title="Data suppressed: insufficient sample size for reliable estimate"
          aria-label={`${getRaceLabel(race)} — data suppressed`}
          style={{
            padding: '0.25rem 0.75rem',
            minHeight: '44px',
            border: '2px solid #A9AEB1',
            borderRadius: '2px',
            backgroundColor: '#F0F0F0',
            color: '#71767A',
            cursor: 'not-allowed',
            fontSize: '0.8125rem',
            fontWeight: 600,
            lineHeight: 1.4,
            opacity: 0.7,
            textDecoration: 'line-through',
          }}
        >
          {getRaceLabel(race)}
        </button>
      ))}
    </div>
  );
}

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  return (
    <span
      aria-hidden="true"
      style={{
        marginLeft: '0.25rem',
        color: active ? '#162E51' : '#A9AEB1',
        fontSize: '0.75rem',
      }}
    >
      <Icon icon={active ? (dir === 'asc' ? ChevronUp : ChevronDown) : ArrowUpDown} size="0.85em" />
    </span>
  );
}

/** The table page the address asks for: `?page=N` with N a whole number >= 1; anything else (0, negative, 2.5, abc, empty) is page 1.
 *  The upper bound is the table's own clamp (pageClamped), since the page count is only known once rows exist. */
function readPageParam(): number {
  if (typeof window === 'undefined') return 1;
  try {
    const raw = new URLSearchParams(window.location.search).get('page')?.trim() ?? '';
    // a number too large to be a safe integer still means "the last page": cap it, the table clamps to the real count
    const n = /^\d+$/.test(raw) ? Math.min(parseInt(raw, 10), 1_000_000_000) : 1;
    return n >= 1 ? n : 1;
  } catch { return 1; }
}

/** Mirror the table page into the address bar without adding a history entry. Only the `page` pair is touched: every other
 *  param keeps its exact spelling (no re-encoding) and the hash survives; an address that already says the right thing is
 *  left alone (a needless replaceState would be a navigation as far as Next's router is concerned). */
function writePageParam(page: number): void {
  if (typeof window === 'undefined') return;
  try {
    const { pathname, search, hash } = window.location;
    let placed = false;
    const parts = (search.startsWith('?') ? search.slice(1) : search).split('&').filter(Boolean).flatMap(part => {
      if (!/^page(=|$)/.test(part)) return [part];
      if (page > 1 && !placed) { placed = true; return [`page=${page}`]; }
      return [];
    });
    if (page > 1 && !placed) parts.push(`page=${page}`);
    const next = pathname + (parts.length ? `?${parts.join('&')}` : '') + hash;
    if (next !== pathname + search + hash) window.history.replaceState(window.history.state, '', next);
  } catch { /* no address bar (tests, SSR) */ }
}

/** UI-BUG-1: Pivot table — race-disaggregated comparison, sortable columns */
function ResultsTable({
  rows,
  sortKey,
  sortDir,
  onSort,
  searchText,
  activeRaces,
  raceA,
  raceB,
  onRowClick,
  selectedIndicatorId,
  populationShareByRace,
  onSourceChange,
  baselineLabel,
}: {
  baselineLabel?: string;
  rows: PivotRow[];
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (key: SortKey) => void;
  searchText: string;
  activeRaces: string[];
  raceA: string;
  raceB: string;
  onRowClick?: (indicatorId: string) => void;
  selectedIndicatorId?: string | null;
  /** Real population-share-by-race for this geography, for Levin's PAR% formula; null when
   *  no such data exists at this geography level — PAR% is then omitted, not guessed. */
  populationShareByRace: Record<string, number> | null;
  /** 2026-12-18 (data-source selector): only rows with `altSources` (genuine cross-file
   *  collisions, resolved onto PivotRow by pivotRows()) render a control for this. */
  onSourceChange: (metricKeyValue: string, source: string) => void;
}) {
  const thBase: CSSProperties = {
    padding: '0.625rem 0.75rem',
    textAlign: 'left',
    fontWeight: 600,
    fontSize: '0.8125rem',
    color: '#162E51',
    borderBottom: '2px solid #A9AEB1',
    backgroundColor: '#DFE1E2',
    cursor: 'pointer',
    userSelect: 'none',
    whiteSpace: 'nowrap',
  };
  const td: CSSProperties = { padding: '0.5rem 0.75rem', fontSize: '0.875rem' };
  const tdNum: CSSProperties = {
    ...td,
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
    // "742.4 per 100k" must not wrap onto two lines
    whiteSpace: 'nowrap',
  };

  // Why an empty cell is empty: the two availability files are fetched once, after the rows are on screen, and only name a reason they can prove.
  const [availability, setAvailability] = useState<AvailabilityData | null>(null);
  const hasRows = rows.length > 0;
  useEffect(() => {
    if (!hasRows) return;
    let live = true;
    loadCellAvailability((u) => fetchData(u).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })).then((a) => { if (live) setAvailability(a); });
    return () => { live = false; };
  }, [hasRows]);

  // Advanced statistics (Rate Diff, PAR%, IoD, BGV, ln(RR)) stay behind a toggle so the default table is short.
  const [showStats, setShowStats] = useState(false);
  const colSpanAll = 4 + activeRaces.length + (showStats ? 5 : 0);

  // R1: pagination state (20 per page)
  const PAGE_SIZE = 20;
  // RES-3: the page starts from the address (?page=N) and the address follows the page; see readPageParam.
  const [initialPage] = useState(readPageParam);
  const [currentPage, setCurrentPage] = useState(initialPage);
  // true while a ?page= above 1 is waiting for the rows it points into to arrive
  const urlPagePending = useRef(initialPage > 1);

  const visible = useMemo(() => {
    if (!searchText.trim()) return rows;
    const q = searchText.toLowerCase();
    return rows.filter(
      r =>
        r.displayLabel.toLowerCase().includes(q) ||
        (DOMAIN_LABELS[r.domain] ?? r.domain).toLowerCase().includes(q),
    );
  }, [rows, searchText]);

  // Reset to page 1 when filter changes. Not on mount (nothing changed yet; StrictMode runs the effect twice), and
  // not for the first rows arriving into an empty table when the address asked for a page: that is the load, not a filter.
  const prevVisibleLen = visible.length;
  const lastVisibleLen = useRef(prevVisibleLen);
  useEffect(() => {
    if (lastVisibleLen.current === prevVisibleLen) return;
    const wasEmpty = lastVisibleLen.current === 0;
    lastVisibleLen.current = prevVisibleLen;
    if (urlPagePending.current && wasEmpty) { urlPagePending.current = false; return; }
    urlPagePending.current = false;
    setCurrentPage(1);
  }, [prevVisibleLen]);

  // 2026-12-19 (user-requested redesign, same pattern as DisparityMetricsPanel's own
  // indicator-grouping below): this table used to show one row per (indicator, measure, YEAR) --
  // the same real indicator (e.g. "Poverty") repeated once per vintage it has data for. Collapsing
  // year into the group key here too, so each (indicator, measure) pair is one row showing its
  // most recent year's figures, with every year's rateRatio preserved in `history` for an
  // expandable trend (reusing MetricTrend, the exact same component/visual language the Disparity
  // Metrics panel already uses for this).
  //
  // Measure gets a SECOND grouping pass, same reasoning and pattern as DisparityMetricsPanel's own
  // variants: an indicator_id can carry genuinely distinct measures (School Poverty's low/mid/
  // high-poverty x primary/middle/high-school breakdown, 16 real sub-metrics) that must never be
  // averaged together or silently merged into one number -- but they also must never sit as
  // unexplained duplicate top-level rows just because they share a display label. The worst
  // (most extreme |ln RR|) measure leads the collapsed row; the rest are one expand away.
  type MeasureVariant = { key: string; measureLabel: string; latest: PivotRow; history: PivotRow[] };
  type MainGroup = { key: string; variants: MeasureVariant[]; latest: PivotRow; history: PivotRow[] };
  const groupedRows: MainGroup[] = useMemo(() => {
    const measureGroups = new Map<string, PivotRow[]>();
    for (const r of visible) {
      // 2026-12-19 (SS006 bare-code bug, root-caused via live instrumentation): some files
      // (confirmed: geo_indicators_social_services_allrace.json's 99 SS006 rows, a real ACS
      // 2019-2023 schema variant left deliberately wired -- see that file's own ALL_DATA_FILES
      // comment, "not contamination") have rows for an indicator that otherwise always sets
      // `measure` to its own indicator_id, but that specific schema variant omits `measure`
      // entirely. Without this fallback, those rows key on an EMPTY measure instead of "SS006",
      // landing in their own one-row group with no real label (humanizeMeasure(undefined) =>
      // "Overall") that can out-rank the real 10-year group in the lead-variant sort below and
      // get shown as the bare id with a stale year instead of the correct label and "yrs" badge.
      // Falling back to the row's own indicator_id when `measure` is missing matches this
      // codebase's own established convention (confirmed: every non-schema-variant row in this
      // same file sets measure === its own indicator_id) and correctly folds these rows into the
      // SAME measure-group as the rest of the indicator's real history, instead of treating "no
      // measure recorded" as if it were its own distinct measure.
      const k = `${metricKey(r.indicator_id)}|||${normalizeMeasureForKey(r.measure || r.indicator_id)}|||${r.domain}`;
      const arr = measureGroups.get(k);
      if (arr) arr.push(r); else measureGroups.set(k, [r]);
    }
    const byIndicator = new Map<string, MeasureVariant[]>();
    for (const [key, candidates] of measureGroups) {
      const history = candidates.slice().sort((a, b) => a.year - b.year);
      // latest year WITH data: skip trailing years where every cell is null/suppressed (fall back to the last year if none has data)
      let latest = history[history.length - 1];
      for (let h = history.length - 1; h >= 0; h--) { if (hasAnyValue(history[h])) { latest = history[h]; break; } }
      const indicatorKey = `${metricKey(latest.indicator_id)}|||${latest.domain}`;
      const variant: MeasureVariant = { key, measureLabel: humanizeMeasure(latest.measure), latest, history };
      const arr = byIndicator.get(indicatorKey);
      if (arr) arr.push(variant); else byIndicator.set(indicatorKey, [variant]);
    }
    const out: MainGroup[] = [];
    for (const [key, variants] of byIndicator) {
      variants.sort((a, b) => {
        const ar = a.latest.rateRatio, br = b.latest.rateRatio;
        if (ar == null && br == null) return 0;
        if (ar == null) return 1;
        if (br == null) return -1;
        return Math.abs(Math.log(br)) - Math.abs(Math.log(ar));
      });
      const lead = variants[0];
      out.push({ key, variants, latest: lead.latest, history: lead.history });
    }
    return out;
  }, [visible]);

  // Rows from different sources can share one reader label (five "Unemployment rate" rows: ACS, BLS, QWI, ...).
  // Only those rows get a "Source: ..." qualifier under the label, so each can be told apart; unique labels stay clean.
  const duplicateLabelKeys = useMemo(() => {
    const byLabel = new Map<string, string[]>();
    for (const g of groupedRows) {
      const k = g.latest.displayLabel.trim().toLowerCase();
      const arr = byLabel.get(k);
      if (arr) arr.push(g.key); else byLabel.set(k, [g.key]);
    }
    const dup = new Set<string>();
    for (const keys of byLabel.values()) if (keys.length > 1) for (const k of keys) dup.add(k);
    return dup;
  }, [groupedRows]);

  const sorted = useMemo(() => {
    return [...groupedRows].sort((ga, gb) => {
      const a = ga.latest, b = gb.latest;
      let va: string | number | null, vb: string | number | null;
      switch (sortKey) {
        case 'displayLabel':
          va = a.displayLabel; vb = b.displayLabel; break;
        case 'domain':
          va = DOMAIN_LABELS[a.domain] ?? a.domain;
          vb = DOMAIN_LABELS[b.domain] ?? b.domain;
          break;
        case 'blackValue':
          va = a.blackValue; vb = b.blackValue; break;
        case 'whiteValue':
          va = a.whiteValue; vb = b.whiteValue; break;
        case 'rateDiff':
          va = a.blackValue != null && a.whiteValue != null ? a.blackValue - a.whiteValue : null;
          vb = b.blackValue != null && b.whiteValue != null ? b.blackValue - b.whiteValue : null;
          break;
        case 'rateRatio':
        default:
          va = a.rateRatio; vb = b.rateRatio; break;
      }
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      const cmp = va < vb ? -1 : va > vb ? 1 : 0;
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [groupedRows, sortKey, sortDir]);

  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  // 2026-12-19: separate expand state for "show this indicator's N measure-variants" -- see
  // MainGroup's comment above. Independent of expandedKey, which still controls the lead
  // variant's own year trend once it's visible.
  const [expandedVariantsKey, setExpandedVariantsKey] = useState<string | null>(null);

  // A plain render function, NOT a component declared in here: a component created inside ResultsTable gets a new
  // identity on every render, so React would re-create the header (and drop keyboard focus) each time a sort is applied.
  // The sort control is a real <button> (focusable, Enter/Space work natively); aria-sort stays on the <th scope="col">.
  const sortHeader = (k: SortKey, label: string, align: 'left' | 'right' = 'left') => (
    <th
      scope="col"
      style={{ ...thBase, padding: 0, textAlign: align }}
      aria-sort={
        sortKey === k ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
      }
    >
      <button
        type="button"
        className="rc-sort"
        onClick={() => onSort(k)}
        style={{
          display: 'block',
          width: '100%',
          minHeight: '44px',
          padding: thBase.padding,
          border: 0,
          background: 'transparent',
          font: 'inherit',
          color: 'inherit',
          textAlign: align,
          cursor: 'pointer',
        }}
      >
        {label}
        <SortIcon active={sortKey === k} dir={sortDir} />
      </button>
    </th>
  );

  // R1: paginate sorted results
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const pageClamped = Math.min(currentPage, totalPages);
  const paged = sorted.slice((pageClamped - 1) * PAGE_SIZE, pageClamped * PAGE_SIZE);
  // Keep the address on the page that is showing (page 1 carries no param). Held back while a ?page= from the
  // address is still waiting for rows, so the empty table cannot rewrite it to page 1.
  useEffect(() => {
    if (urlPagePending.current && sorted.length === 0) return;
    writePageParam(pageClamped);
  }, [pageClamped, sorted.length]);

  // Footnotes describe only what is on the current page: which suppression kinds appear, which race bases
  // apply (registry caption per basis), and whether any jail-based rate is shown.
  const suppressionKinds = useMemo(() => {
    const seen = new Set<SuppressionCategory>();
    for (const g of paged) {
      // only the race columns actually shown: a hidden group's suppression is not on the page
      for (const race of activeRaces) {
        if (g.latest.groupSuppressed[race] && !(race === 'all' && g.latest.isComposition)) seen.add(g.latest.groupSuppressReason[race] ?? 'small_sample');
      }
    }
    return (Object.keys(SUPPRESSION_LEGEND) as SuppressionCategory[]).filter(k => seen.has(k));
  }, [paged, activeRaces]);
  const raceBasisNotes = useMemo(() => {
    const counts = new Map<RaceBasis, number>();
    for (const g of paged) {
      const b = g.latest.meta?.race_basis;
      if (b && b !== 'not_applicable') counts.set(b, (counts.get(b) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [paged]);
  const showsJail = useMemo(() => paged.some(g => isJailIndicator(g.latest.indicator_id, g.latest.displayLabel)), [paged]);
  // Tract figures from before the 2020 census use older tract boundaries (the area can differ from today's tract).
  const tractBoundaryNote = useMemo(() => {
    const yearsByVintage = new Map<string, Set<number>>();
    for (const g of paged) for (const v of g.variants) for (const h of v.history) {
      if (h.tractBoundaries && h.tractBoundaries !== '2020') {
        const s = yearsByVintage.get(h.tractBoundaries) ?? new Set<number>();
        s.add(h.year); yearsByVintage.set(h.tractBoundaries, s);
      }
    }
    const span = (ys: Set<number>) => { const a = [...ys].sort((x, y) => x - y); return a.length === 1 || a[0] === a[a.length - 1] ? `${a[0]}` : `${a[0]}\u2013${a[a.length - 1]}`; };
    const parts = [...yearsByVintage.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([vintage, ys]) => `${span(ys)} use ${vintage} tract boundaries`);
    return parts.length ? `Figures for ${parts.join(' and ')}. A tract\u2019s area can differ between boundary years, so compare across them with care.` : '';
  }, [paged]);
  // ZIP areas the Census Bureau retired are only in the 2015-2020 ACS tables, so their figures stop there.
  const retiredZcta = useMemo(() => {
    for (const g of paged) for (const v of g.variants) for (const h of v.history) {
      const m = h.sourceFile ? /zcta_retired_(\d{4})_(\d{4})/.exec(h.sourceFile) : null;
      if (m) return m[2];
    }
    return '';
  }, [paged]);

  if (sorted.length === 0) {
    return (
      <div
        style={{
          padding: '2rem',
          textAlign: 'center',
          color: '#565C65',
          border: '1px solid #DFE1E2',
          borderRadius: '4px',
        }}
      >
        No measures match the current filter.
      </div>
    );
  }

  return (
    <div style={{ overflowX: 'auto', border: '1px solid #DFE1E2', borderRadius: '4px' }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '0.5rem 0.75rem', backgroundColor: '#F9F9F9', borderBottom: '1px solid #DFE1E2' }}>
        <button
          type="button"
          onClick={() => setShowStats(v => !v)}
          aria-pressed={showStats}
          style={{ minHeight: '44px', padding: '0.375rem 0.875rem', border: '1px solid #005EA2', borderRadius: '2px', backgroundColor: showStats ? '#005EA2' : '#FFFFFF', color: showStats ? '#FFFFFF' : '#005EA2', cursor: 'pointer', fontSize: '0.875rem', fontWeight: 600 }}
        >
          {showStats ? 'Hide statistics' : 'Show statistics'}
        </button>
      </div>
      <style>{`
        @media (max-width: 640px) {
          .rc-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
          .rc-table thead:focus-within { position: static; width: auto; height: auto; overflow: visible; clip: auto; }
          .rc-table, .rc-table tbody { display: block !important; width: 100%; }
          .rc-table tr.rc-row { display: block !important; margin: 0 0 0.75rem; padding: 0.5rem 0.75rem; border: 1px solid #DFE1E2 !important; border-radius: 4px; }
          .rc-table tr.rc-detail { display: block !important; }
          .rc-table tr.rc-row td, .rc-table tr.rc-detail > td { display: flex !important; justify-content: space-between; gap: 1rem; padding: 0.25rem 0 !important; text-align: right !important; }
          .rc-table tr.rc-row td::before { content: attr(data-label); font-weight: 600; color: #565C65; text-align: left; flex-shrink: 0; }
          /* a combined group (Asian and Pacific Islander combined) has a long label: it takes its own line, the figure sits under it, and the in-cell caption (the label again) is dropped */
          .rc-table tr.rc-row td[data-race-group] { flex-wrap: wrap; }
          .rc-table tr.rc-row td[data-race-group] { white-space: normal !important; min-width: 0; }
          .rc-table tr.rc-row td[data-race-group]::before { flex-basis: 100%; white-space: normal; text-align: left; }
          .rc-table tr.rc-row td[data-race-group] > span:first-of-type { margin-left: auto; }
          .rc-table tr.rc-row td[data-race-group] [data-testid="race-group-cell-note"] { display: none !important; }
          .rc-table tr.rc-row td.rc-indicator { display: block !important; text-align: left !important; font-size: 1rem; }
          .rc-table tr.rc-row td.rc-indicator::before { content: none; }
        }
        .rc-table th button.rc-sort:focus-visible { outline: 3px solid #005EA2; outline-offset: -3px; }
      `}</style>
      <table
        className="rc-table"
        style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}
        aria-label="Equity indicators — race-disaggregated comparison"
      >
        <thead>
          <tr>
            {sortHeader('displayLabel', 'Indicator')}
            {sortHeader('domain', 'Domain')}
            {activeRaces.map(race => (
              <th scope="col" key={race} style={{ ...thBase, textAlign: 'right' }}>
                <span style={{ color: RACE_COLORS[race] ?? '#1b1b1b' }}>
                  {race === 'all' && baselineLabel ? baselineLabel : getRaceLabel(race)}
                </span>
              </th>
            ))}
            {sortHeader('rateRatio', 'Rate Ratio', 'right')}
            {showStats && sortHeader('rateDiff', 'Rate Diff', 'right')}
            {showStats && <th scope="col" style={{ ...thBase, textAlign: 'right' }}><GlossaryTerm glossaryKey="par">PAR%</GlossaryTerm></th>}
            {showStats && <th scope="col" style={{ ...thBase, textAlign: 'right' }}><GlossaryTerm glossaryKey="index-of-disparity">Overall IoD</GlossaryTerm></th>}
            {showStats && <th scope="col" style={{ ...thBase, textAlign: 'right' }}><GlossaryTerm glossaryKey="bgv">BGV</GlossaryTerm></th>}
            {showStats && <th scope="col" style={{ ...thBase, textAlign: 'right' }}><GlossaryTerm glossaryKey="ln-rr">ln(RR)</GlossaryTerm></th>}
            <th scope="col" style={thBase}>How big is the gap?</th>
          </tr>
        </thead>
        <tbody>
          {paged.map((group, i) => {
            const { history } = group;
            const row = group.latest;
            const isExpanded = expandedKey === group.key;
            return (
            <Fragment key={group.key}>
            <tr
              className="rc-row"
              onClick={() => onRowClick?.(row.indicator_id)}
              style={{
                backgroundColor: selectedIndicatorId === row.indicator_id
                  ? '#E1F3F8'
                  : i % 2 === 0 ? '#FFFFFF' : '#F9F9F9',
                borderBottom: isExpanded ? 'none' : '1px solid #DFE1E2',
                cursor: onRowClick ? 'pointer' : undefined,
              }}
            >
              <td style={td} data-label="Indicator" className="rc-indicator">
                <span style={{ fontWeight: 500, ...WRAP_LABEL_STYLE }}>{row.displayLabel}</span>
                {duplicateLabelKeys.has(group.key) && (() => {
                  const q = sourceQualifier(row);
                  // vintage alone is not a source: say "Data years" so a bare "2015-2024" never reads as the source's name
                  const hasName = !!row.meta?.source && !/^other$/i.test(row.meta.source.trim());
                  return q ? <span style={{ display: 'block', fontSize: '0.75rem', color: '#565C65' }}>{hasName ? 'Source' : 'Data years'}: {q}</span> : null;
                })()}
                {row.year > 0 && (
                  <span
                    style={{ display: 'block', fontSize: '0.75rem', color: '#71767A' }}
                  >
                    {row.year}
                  </span>
                )}
                {(() => {
                  // a pooled area says it once, in the caveat above the table: repeating it in every narrow indicator cell made each row several hundred pixels tall
                  const note = row.geographyLevel === 'region' ? null : comparabilityNote(row);
                  return note ? <span style={{ display: 'block', fontSize: '0.75rem', color: '#565C65' }}>{note}</span> : null;
                })()}
                {history.length > 1 && (
                  <button
                    type="button"
                    onClick={e => { e.stopPropagation(); setExpandedKey(isExpanded ? null : group.key); }}
                    aria-expanded={isExpanded}
                    style={{
                      marginTop: '0.25rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem',
                      padding: '0.25rem 0.625rem',
                      minHeight: '32px',
                      border: '1px solid #005EA2',
                      borderRadius: '99px',
                      backgroundColor: isExpanded ? '#005EA2' : '#E1F3F8',
                      color: isExpanded ? '#FFFFFF' : '#005EA2',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><polyline points="1,12 6,6 9,9 15,2" /></svg>
                    {history.length} yrs
                  </button>
                )}
                {/* 2026-12-19: this indicator is really N distinct, never-averaged sub-measures
                    (see MainGroup's comment above) -- the row's own columns show only the worst
                    (lead) variant; expanding reveals every other measure with its own real
                    numbers, not a hidden duplicate. */}
                {group.variants.length > 1 && (
                  <div style={{ marginTop: '0.25rem', fontSize: '0.75rem', color: '#565C65' }}>
                    Showing: {group.variants[0].measureLabel} (the widest gap of {group.variants.length})
                  </div>
                )}
                {group.variants.length > 1 && (
                  <button
                    type="button"
                    onClick={e => { e.stopPropagation(); setExpandedVariantsKey(expandedVariantsKey === group.key ? null : group.key); }}
                    aria-expanded={expandedVariantsKey === group.key}
                    style={{
                      marginTop: '0.25rem',
                      marginLeft: '0.25rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem',
                      padding: '0.25rem 0.625rem',
                      minHeight: '32px',
                      border: '1px solid #8B4789',
                      borderRadius: '99px',
                      backgroundColor: expandedVariantsKey === group.key ? '#8B4789' : '#F5E6F3',
                      color: expandedVariantsKey === group.key ? '#FFFFFF' : '#8B4789',
                      fontSize: '0.75rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    See all {group.variants.length} measures
                  </button>
                )}
                {/* 2026-12-18 (data-source selector): only renders when this indicator's data
                    genuinely comes from 2+ disagreeing source files (see altSources on PivotRow).
                    Switching it updates sourcePreferences, which the allGeoRows useMemo resolves
                    into the actual displayed values on the next render -- not cosmetic. */}
                {row.altSources && row.altSources.length >= 2 && (
                  <span
                    onClick={e => e.stopPropagation()}
                    style={{ display: 'block', marginTop: '0.25rem' }}
                    title="Two data sources report different values for this indicator; choose which one to display."
                  >
                    <span style={{ fontSize: '0.75rem', color: '#B50909', marginRight: '0.25rem' }}>
                      <Icon icon={ArrowLeftRight} /> Source:
                    </span>
                    <select
                      value={row.activeSource ?? row.altSources[0]}
                      onChange={e => onSourceChange(metricKey(row.indicator_id), e.target.value)}
                      style={{
                        fontSize: '0.75rem',
                        border: '1px solid #A9AEB1',
                        borderRadius: '2px',
                        padding: '0.0625rem 0.25rem',
                        backgroundColor: '#FFF',
                        color: '#1b1b1b',
                      }}
                    >
                      {row.altSources.map(src => (
                        <option key={src} value={src}>
                          {sourceLabel(src)}
                        </option>
                      ))}
                    </select>
                  </span>
                )}
              </td>
              <td style={td} data-label="Topic">
                <span
                  style={{
                    padding: '0.125rem 0.4rem',
                    borderRadius: '2px',
                    backgroundColor: '#E1F3F8',
                    color: '#005EA2',
                    fontSize: '0.75rem',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {DOMAIN_LABELS[row.domain] ?? row.domain}
                </span>
              </td>
              {activeRaces.map(race => (
                <td key={race} data-label={race === 'all' && baselineLabel ? baselineLabel : raceCellLabel(row, race)} data-race-group={raceCellMatch(row, race)?.certain ? (race === 'asian' ? 'api-combined' : 'composite') : undefined} style={{ ...tdNum, color: RACE_COLORS[race] ?? '#1b1b1b', fontWeight: race === raceA ? 600 : 400 }}>
                  {race === 'all' && row.isComposition
                    ? (
                      <span title="No overall average: this indicator is each group's share of a total, so a single average would be meaningless." aria-label="No overall average for a share-of-total indicator">n/a</span>
                    )
                    : row.groupSuppressed[race]
                    ? (
                      <span
                        title={SUPPRESSION_LEGEND[row.groupSuppressReason[race] ?? 'small_sample']}
                        aria-label={SUPPRESSION_LEGEND[row.groupSuppressReason[race] ?? 'small_sample']}
                      >{SUPPRESSION_GLYPH}</span>
                    )
                    : row.groupValues[race] != null
                    ? (
                      <span
                        title={
                          row.groupSynthetic[race]
                            ? 'Computed: unweighted mean of this row’s available race values — this source file has no statewide total row of its own.'
                            : undefined
                        }
                      >
                        {row.groupSynthetic[race] ? '~' : ''}
                        {(() => {
                          // the reliability standard decides what the cell prints: the number (with a caution badge), or the withheld / estimated-zero wording (never a bare number)
                          const rc = cellReliabilityMarked(reliabilityCell(row, race), formatValueWithUnit(row.groupValues[race] as number, unitOf(row), row.meta));
                          return (<>
                            <span title={rc.title || undefined}>{rc.text}</span>
                            {rc.badge && <span className="rel-badge" data-no-precision={rc.noPrecision ? 'true' : undefined} title={rc.title} style={{ marginLeft: 4, fontSize: '0.75rem', fontWeight: 600, color: '#7a4a00' }}>{rc.badge}</span>}
                          </>);
                        })()}
                      </span>
                    )
                    : (() => {
                      // an empty cell says why when the pipeline's availability files know: suppressed by the source (small numbers), withheld, not published
                      const av = cellAvailability(availability, row.indicator_id, row.geographyLevel ?? '', race);
                      if (av.kind === 'unknown' || !av.text) return '—';
                      return (
                        <span className="cell-availability" data-availability={av.kind} title={av.text} aria-label={av.text}>
                          —{av.short && <span style={{ display: 'block', fontSize: '0.75rem', fontWeight: 400, color: '#565C65', whiteSpace: 'normal' }}>{av.short}</span>}
                        </span>
                      );
                    })()}
                  {raceCellMatch(row, race)?.certain && row.groupValues[race] != null && !row.groupSuppressed[race] && (
                    <span data-testid="race-group-cell-note" style={{ display: 'block', fontSize: '0.6875rem', fontWeight: 400, color: '#565C65', whiteSpace: 'normal', lineHeight: 1.3 }}>{raceCellMatch(row, race)?.rule.label}</span>
                  )}
                </td>
              ))}
              <td style={tdNum} data-label="Rate ratio">
                {row.rateRatio != null ? row.rateRatio.toFixed(2) : '—'}
              </td>
              {showStats && (<>
              {/* Rate Difference = focal race (raceA) − reference race (raceB), tagged with its
                  unit (dollars, percentage points, per-100k, etc.) so it's never misread as
                  directly comparable to another indicator's Rate Diff — see
                  formatRateDiffWithUnit() above. */}
              <td style={tdNum} data-label="Rate diff">
                {row.blackValue != null && row.whiteValue != null && !row.blackSuppressed && !row.whiteSuppressed
                  ? formatRateDiffWithUnit(row.blackValue - row.whiteValue, unitOf(row))
                  : '—'}
              </td>
              {/* 2026-12-16: genuine Levin's Population Attributable Risk, not Excess Fraction
                  — needs raceA's real population share for this geography; omitted (not
                  guessed) when that data doesn't exist at this geography level. */}
              <td style={tdNum} data-label="PAR%">
                {(() => {
                  // PAR% is the group vs the all-population total only (Levin needs everyone else as the comparison):
                  // not defined against another race group, for medians/dollars/counts, or for neutral indicators
                  if (raceB !== 'all' || row.rateRatio == null || row.rateRatio <= 1) return '—';
                  const par = parPercent({
                    rate: row.groupValues[raceA] ?? null, refRate: row.groupValues['all'] ?? null,
                    share: populationShareByRace?.[raceA] ?? null,
                    direction: getIndicatorDirection(row.indicator_id), unit: canonicalUnit(unitOf(row)),
                  });
                  return par != null ? `${par.toFixed(1)}%` : '—';
                })()}
              </td>
              <td data-label="Overall IoD" style={{ ...tdNum, color: row.indexOfDisparity != null && row.indexOfDisparity > 50 ? '#b50909' : row.indexOfDisparity != null && row.indexOfDisparity > 25 ? '#c05600' : '#1b1b1b' }}>
                {row.indexOfDisparity != null ? `${row.indexOfDisparity.toFixed(1)}%` : '—'}
              </td>
              {/* R11: BGV column */}
              <td style={tdNum} data-label="BGV">
                {row.bgv != null ? row.bgv.toFixed(2) : '—'}
              </td>
              {/* R11: ln(RR) column; full 95% CI requires sample sizes not in current data */}
              <td style={tdNum} data-label="ln(RR)" title="95% CI unavailable — sample sizes not in current data">
                {row.rateRatio != null && row.rateRatio > 0 ? Math.log(row.rateRatio).toFixed(3) : '—'}
              </td>
              </>)}
              <td style={td} data-label="How big is the gap?">
                <EquityBadge
                  ratio={row.rateRatio}
                  suppressed={row.blackSuppressed && row.whiteSuppressed}
                  gapTier={row.gapTier}
                />
              </td>
            </tr>
            {isExpanded && (
              <tr className="rc-detail" style={{ borderBottom: '1px solid #DFE1E2' }}>
                <td colSpan={colSpanAll} style={{ padding: '0 1rem 0.75rem', backgroundColor: '#F9F9F9' }}>
                  <MetricTrend
                    history={history
                      .filter(h => h.rateRatio != null)
                      .map(h => ({ row: { year: h.year }, rr: h.rateRatio as number }))}
                  />
                </td>
              </tr>
            )}
            {expandedVariantsKey === group.key && (
              <tr className="rc-detail" style={{ borderBottom: '1px solid #DFE1E2' }}>
                <td colSpan={colSpanAll} style={{ padding: '0.5rem 1rem 0.75rem', backgroundColor: '#FBF7FA' }}>
                  <div style={{ fontSize: '0.75rem', color: '#565C65', marginBottom: '0.375rem' }}>
                    {row.displayLabel} is {group.variants.length} distinct measures — shown separately because each is a genuinely different number (e.g. a different poverty tier or school level), never averaged into one.
                  </div>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                    <tbody>
                      {group.variants.map(v => (
                        <tr key={v.key} style={{ borderBottom: '1px solid #EAEAEA' }}>
                          <td style={{ padding: '0.25rem 0.5rem 0.25rem 0', fontWeight: 500, whiteSpace: 'nowrap' }}>
                            {v.measureLabel}
                            {v.history.length > 1 && (
                              <span style={{ color: '#71767A', fontWeight: 400 }}> ({v.history.length} yrs, latest {v.latest.year})</span>
                            )}
                          </td>
                          {activeRaces.map(race => (
                            <td key={race} style={{ padding: '0.25rem 0.5rem', textAlign: 'right', color: RACE_COLORS[race] ?? '#1b1b1b' }}>
                              {race === 'all' && v.latest.isComposition
                                ? 'n/a'
                                : v.latest.groupSuppressed[race]
                                ? (
                                  <span
                                    title={SUPPRESSION_LEGEND[v.latest.groupSuppressReason[race] ?? 'small_sample']}
                                    aria-label={SUPPRESSION_LEGEND[v.latest.groupSuppressReason[race] ?? 'small_sample']}
                                  >{SUPPRESSION_GLYPH}</span>
                                )
                                : v.latest.groupValues[race] != null
                                ? formatValueWithUnit(v.latest.groupValues[race] as number, unitOf(v.latest), v.latest.meta)
                                : '—'}
                            </td>
                          ))}
                          <td style={{ padding: '0.25rem 0.5rem', textAlign: 'right' }}>
                            {v.latest.rateRatio != null ? (
                              <EquityBadge ratio={v.latest.rateRatio} gapTier={v.latest.gapTier} />
                            ) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </td>
              </tr>
            )}
            </Fragment>
            );
          })}
        </tbody>
      </table>
      <div
        style={{
          padding: '0.375rem 1rem',
          fontSize: '0.75rem',
          color: '#565C65',
          backgroundColor: '#F0F0F0',
          borderTop: '1px solid #DFE1E2',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem',
          flexWrap: 'wrap',
        }}
      >
        {/* 2026-12-19: sorted.length now counts distinct (indicator, measure) groups, after
            collapsing year -- rows.length is the raw pre-grouping row count (one per year), kept
            as a "data points" footnote the same way DisparityMetricsPanel's own header does, so
            a user who filters down to one grouped indicator still sees that it covers N years. */}
        <span>
          {sorted.length} measure{sorted.length !== 1 ? 's' : ''}
          {dataPointsNote(visible.length, sorted.length, visible.map(r => r.year))}
        </span>
        {/* LOC-4: footnote for suppressed values */}
        {suppressionKinds.length > 0 && (
          <span style={{ fontSize: '0.75rem', color: '#565C65' }}>
            {SUPPRESSION_GLYPH}{' '}
            {suppressionKinds.map(k => SUPPRESSION_LEGEND[k]).join(' \u00B7 ')}
            {' '}&mdash; &ldquo;&ndash;&rdquo; means no figure was reported.
          </span>
        )}
        {/* 2026-12-17: footnote for the isGrowthRateMeasure() exclusion above — shown only when
            a row on the CURRENT page is actually affected (paged, not the full filtered/sorted
            set), so it doesn't appear on every page just because Population Growth exists
            somewhere in the 454 indicators. */}
        {paged.some(g => isGrowthRateMeasure(g.latest.measure)) && (
          <span style={{ fontSize: '0.75rem', color: '#71767a' }}>
            Growth-rate indicators (e.g. Population Growth) show N/A for Rate Ratio — a ratio of two growth rates is unstable near zero; see Rate Diff for the real gap.
          </span>
        )}
        {/* R1: pagination controls */}
        {totalPages > 1 && (
          <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
            <button
              type="button"
              disabled={pageClamped <= 1}
              onClick={() => setCurrentPage(Math.max(1, pageClamped - 1))}
              style={{ padding: '0.125rem 0.5rem', cursor: pageClamped <= 1 ? 'default' : 'pointer', opacity: pageClamped <= 1 ? 0.4 : 1 }}
            >‹ Prev</button>
            <span>Page {pageClamped} of {totalPages}</span>
            <button
              type="button"
              disabled={pageClamped >= totalPages}
              onClick={() => setCurrentPage(Math.min(totalPages, pageClamped + 1))}
              style={{ padding: '0.125rem 0.5rem', cursor: pageClamped >= totalPages ? 'default' : 'pointer', opacity: pageClamped >= totalPages ? 0.4 : 1 }}
            >Next ›</button>
          </span>
        )}
      </div>
      {(raceBasisNotes.length > 0 || showsJail || tractBoundaryNote || retiredZcta) && (
        <div style={{ padding: '0.5rem 1rem', fontSize: '0.75rem', color: '#565C65', backgroundColor: '#F9F9F9', borderTop: '1px solid #DFE1E2', lineHeight: 1.5 }}>
          {tractBoundaryNote && (
            <p style={{ margin: '0 0 0.25rem' }}><strong>Census tract boundaries:</strong> {tractBoundaryNote}</p>
          )}
          {retiredZcta && (
            <p style={{ margin: '0 0 0.25rem' }}><strong>Retired ZIP area:</strong> the Census Bureau no longer defines this ZIP Code Tabulation Area (ZCTA), so its figures end in {retiredZcta} and will not be updated.</p>
          )}
          {raceBasisNotes.map(([basis, n]) => (
            <p key={basis} style={{ margin: '0 0 0.25rem' }}>
              <strong>Race and ethnicity basis{raceBasisNotes.length > 1 ? ` (${n} indicator${n === 1 ? '' : 's'} on this page)` : ''}:</strong> {RACE_BASIS_CAPTION[basis]}
            </p>
          ))}
          {showsJail && (
            <p style={{ margin: 0 }}>
              <strong>Jail figures:</strong> county values come from the BJS Census of Jails 2019 (all jails) and the Annual Survey of Jails 2021&ndash;2023 (a sample of jails; counties without a sampled jail show &mdash;&dagger;). Counts are people held on one reference day; rates use county residents, who may be held in another county. Jail populations are small in most Nebraska counties, so a group&rsquo;s rate can swing widely on a handful of people: treat differences between groups as indicative, not exact.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** shard moe_basis value for a margin the pipeline derived itself (published / replicate_weights margins are exact to the source's method) */
const APPROXIMATE_MOE_BASIS = 'handbook_derived';

/** The combined group a cell's race key stands for in this row's series (Asian and Pacific Islander combined served as 'asian'), or null. Registry metadata only: the row's own `meta` and its year. */
function raceCellMatch(row: PivotRow, race: string) {
  if (race !== 'asian' && race !== 'people_of_color') return null;
  return raceGroupMatch(row.indicator_id, race, { registry: { get: () => row.meta ?? undefined }, year: row.year });
}

/** The name of a race group for one row: the plain label, or the combined group the series publishes. */
function raceCellLabel(row: PivotRow, race: string): string {
  return raceLabelFor(race, { indicatorId: row.indicator_id, registry: { get: () => row.meta ?? undefined }, year: row.year });
}

/** UI-BUG-7: Forest plot — rate ratios on log₂ scale with diamond markers, all 7 races vs NE State Avg */
function ForestPlot({ rows, races }: { rows: PivotRow[]; races?: readonly string[] }) {
  const REF_RACE = 'all';
  // the groups the reader has selected (the same ones the table shows as columns); with no list, every group
  const compareRaces = (CANONICAL_RACE_ORDER as readonly string[]).filter(r => r !== REF_RACE && isComparisonGroup(r) && (!races || races.includes(r)));
  const RACE_SHORT: Record<string, string> = {
    black: 'Black', white: 'White', hispanic: 'Hispanic',
    asian: 'Asian', aian: 'AI/AN', nhpi: 'NH/PI', multiracial: TWO_OR_MORE_RACES_LABEL,
    people_of_color: PEOPLE_OF_COLOR_COMPOSITE_LABEL, other: 'Other',
  };

  type PlotItem = { key: string; race: string; label: string; qualifier: string; ratio: number; gapMag: number; gapTier: PivotRow['gapTier'] };
  // One entry per indicator and group (R2). `rows` holds one row per indicator, measure AND year, so plotting them all
  // would list the same indicator once per vintage: keep only the latest year that has data for each (indicator,
  // measure) -- the same rule the Biggest gaps cards use -- and, of an indicator's measures, only its widest gap.
  const metricOf = (r: PivotRow) => `${metricKey(r.indicator_id)}|||${normalizeMeasureForKey(r.measure || r.indicator_id)}`;
  const latestYear = new Map<string, number>();
  for (const row of rows) {
    if (!hasAnyValue(row)) continue;
    const k = metricOf(row);
    if (row.year > (latestYear.get(k) ?? -Infinity)) latestYear.set(k, row.year);
  }
  const widest = new Map<string, PlotItem>();
  for (const row of rows) {
    if (row.year !== latestYear.get(metricOf(row))) continue;
    // 2026-12-17: same fresh-from-groupValues RR computation, same absolute-count blind spot
    // as DisparityMetricsPanel/TopGapsPanel — see isAbsoluteCountMeasure() above. Also excludes
    // growth-rate measures (pdif_pop_comb) — see isGrowthRateMeasure() above.
    if (isAbsoluteCountMeasure(row.measure, row.indicator_id) || row.notComparable || isGrowthRateMeasure(row.measure)) continue;
    const refVal = row.groupValues[REF_RACE];
    if (refVal == null || refVal <= 0 || row.groupSuppressed[REF_RACE]) continue;
    const dir = getIndicatorDirection(row.indicator_id);
    for (const race of compareRaces) {
      if (row.groupSuppressed[race]) continue;
      const raceVal = row.groupValues[race];
      if (raceVal == null || raceVal <= 0) continue;
      const ratio = raceVal / refVal;
      const classRatio = dir === 'higher_better' ? refVal / raceVal : ratio;
      let gapTier: PivotRow['gapTier'] = null;
      if (classRatio > 2.0) gapTier = 'critical';
      else if (classRatio >= 1.5) gapTier = 'moderate';
      else if (classRatio >= 0.9) gapTier = 'low';
      else gapTier = 'inverse';
      const shortRace = RACE_SHORT[race] ?? race;
      const item: PlotItem = { key: `${row.key}|||${race}`, race, label: `${shortRace} — ${row.displayLabel}`, qualifier: sourceQualifier(row), ratio, gapMag: classRatio, gapTier };
      const slot = `${metricKey(row.indicator_id)}|||${row.domain}|||${race}`;
      const prev = widest.get(slot);
      if (!prev || item.gapMag > prev.gapMag) widest.set(slot, item);
    }
  }
  const allItems: PlotItem[] = [...widest.values()];
  allItems.sort((a, b) => b.gapMag - a.gapMag);
  const plotItems = qualifyDuplicateLabels(allItems.slice(0, 30));

  // Detect races that have suppressed data in rows but produced no plot items
  const plotRaces = new Set(allItems.map(i => i.race));
  const suppressedInPlot = compareRaces.filter(race =>
    !plotRaces.has(race) && rows.some(r => r.groupSuppressed[race])
  );

  if (plotItems.length === 0) {
    return (
      <div
        style={{
          padding: '2rem',
          textAlign: 'center',
          color: '#565C65',
          border: '1px solid #DFE1E2',
          borderRadius: '4px',
        }}
      >
        {races
          ? `Not enough data for the forest plot for ${compareRaces.map(r => RACE_SHORT[r] ?? r).join(', ') || 'the selected groups'} (it needs values for the group paired with the NE State Avg).`
          : 'Not enough data for forest plot (requires race values paired with NE State Average).'}
      </div>
    );
  }

  // Labels wrap onto as many lines as they need (R1): a cut-off label cannot be read, and a title attribute is no help.
  const labelW = 320;
  const wrapAt = 42;
  const lineH = 13;
  const minRowH = 34;
  const plotW = 360;
  const valueW = 70;
  const marginTop = 36;
  const marginBottom = 44;
  const svgW = labelW + plotW + valueW;
  const layout = (() => {
    let y = marginTop;
    return plotItems.map(item => {
      const lines = wrapLabel(item.label, wrapAt);
      const h = Math.max(minRowH, lines.length * lineH + 12);
      const entry = { lines, y, h };
      y += h;
      return entry;
    });
  })();
  const rowsBottom = layout.length ? layout[layout.length - 1].y + layout[layout.length - 1].h : marginTop;
  const svgH = rowsBottom + marginBottom;

  const logMin = Math.log2(0.25);
  const logMax = Math.log2(4.0);
  const xScale = (ratio: number) => {
    const clamped = Math.max(0.25, Math.min(4.0, ratio));
    return labelW + ((Math.log2(clamped) - logMin) / (logMax - logMin)) * plotW;
  };
  const parityX = xScale(1.0);
  const ticks = [0.25, 0.5, 1.0, 2.0, 4.0];

  const tierColor = (tier: PivotRow['gapTier']) => {
    switch (tier) {
      case 'critical': return '#D54309';
      case 'moderate': return '#C05600';
      case 'low': return '#00A91C';
      case 'inverse': return '#1a4480';
      default: return '#565C65';
    }
  };

  return (
    <div
      style={{ overflowX: 'auto', border: '1px solid #DFE1E2', borderRadius: '4px', padding: '1rem' }}
    >
      <p style={{ fontSize: '0.8125rem', color: '#565C65', marginBottom: '0.5rem', marginTop: 0 }}>
        Rate ratio (Race ÷ NE State Avg) on log₂ scale — dashed line = parity (1.0×). Right of line = worse for lower-is-better indicators; left = worse for higher-is-better.
      </p>
      <svg
        width={svgW}
        height={svgH}
        style={{ fontFamily: "'Public Sans', sans-serif", display: 'block' }}
        aria-label={races ? `Forest plot of equity rate ratios for ${compareRaces.map(r => RACE_SHORT[r] ?? r).join(', ')}` : 'Forest plot of equity rate ratios across all race groups'}
        role="img"
      >
        {/* Grid tick lines */}
        {ticks.map(t => (
          <line
            key={t}
            x1={xScale(t)}
            y1={marginTop - 12}
            x2={xScale(t)}
            y2={rowsBottom}
            stroke={t === 1.0 ? '#005EA2' : '#DFE1E2'}
            strokeWidth={t === 1.0 ? 1.5 : 1}
            strokeDasharray={t === 1.0 ? '4 2' : undefined}
          />
        ))}
        {/* Tick labels */}
        {ticks.map(t => (
          <text
            key={t}
            x={xScale(t)}
            y={rowsBottom + 20}
            textAnchor="middle"
            fill="#565C65"
            fontSize={11}
          >
            {t}×
          </text>
        ))}
        {/* Axis title */}
        <text
          x={labelW + plotW / 2}
          y={svgH - 6}
          textAnchor="middle"
          fill="#565C65"
          fontSize={11}
        >
          Rate Ratio (Race ÷ NE State Avg)
        </text>
        {/* Column headers */}
        <text x={labelW - 6} y={marginTop - 14} textAnchor="end" fill="#162E51" fontSize={11} fontWeight="600">
          Indicator
        </text>
        <text x={svgW - 4} y={marginTop - 14} textAnchor="end" fill="#162E51" fontSize={11} fontWeight="600">
          Ratio
        </text>

        {/* Data rows */}
        {plotItems.map((item, i) => {
          const { lines, y: top, h } = layout[i];
          const y = top + h / 2;
          const rx = xScale(item.ratio);
          const color = tierColor(item.gapTier);
          const firstLineY = y - ((lines.length - 1) * lineH) / 2 + 4;
          return (
            <g key={item.key}>
              <rect x={0} y={top} width={svgW} height={h} fill={i % 2 === 0 ? '#FFFFFF' : '#F9F9F9'} />
              <text x={labelW - 8} y={firstLineY} textAnchor="end" fill="#162E51" fontSize={11}>
                {lines.map((line, li) => (
                  <tspan key={li} x={labelW - 8} dy={li === 0 ? 0 : lineH}>{line}</tspan>
                ))}
              </text>
              <line
                x1={Math.min(rx, parityX)} y1={y} x2={Math.max(rx, parityX)} y2={y}
                stroke={color} strokeWidth={2} opacity={0.4}
              />
              <path d={`M ${rx} ${y - 7} L ${rx + 7} ${y} L ${rx} ${y + 7} L ${rx - 7} ${y} Z`} fill={color} />
              <text x={svgW - 4} y={y + 4} textAnchor="end" fill={color} fontSize={11} fontWeight="600">
                {item.ratio.toFixed(2)}×
              </text>
            </g>
          );
        })}
      </svg>
      {allItems.length > 30 ? (
        <p style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.5rem', marginBottom: 0 }}>
          Showing top 30 worst gaps. Use domain filter to narrow results.
        </p>
      ) : null}
      {suppressedInPlot.length > 0 && (
        <p style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem', marginBottom: 0, fontStyle: 'italic' }}>
          Note: {suppressedInPlot.map(r => RACE_SHORT[r] ?? r).join(', ')} data suppressed for this geography (insufficient sample size).
        </p>
      )}
    </div>
  );
}


/** Word-wraps a label into lines of at most `maxChars` characters; an over-long single word is split, never cut off.
 *  Indicator labels are never shortened with an ellipsis anywhere on /results: they wrap. */
export function wrapLabel(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (let word of text.trim().split(/\s+/).filter(Boolean)) {
    while (word.length > maxChars) {
      if (cur) { lines.push(cur); cur = ''; }
      lines.push(word.slice(0, maxChars));
      word = word.slice(maxChars);
    }
    if (!cur) cur = word;
    else if (cur.length + 1 + word.length <= maxChars) cur += ` ${word}`;
    else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

/** Two different indicators can share one reader label (several "Unemployment rate" sources). Like the table, tell the
 *  displayed ones apart by their source and vintage; a label that is unique, or has no source to add, is left as it is. */
export function qualifyDuplicateLabels<T extends { label: string; qualifier: string }>(items: T[]): T[] {
  const count = new Map<string, number>();
  for (const it of items) { const k = it.label.toLowerCase(); count.set(k, (count.get(k) ?? 0) + 1); }
  return items.map(it => ((count.get(it.label.toLowerCase()) ?? 0) > 1 && it.qualifier ? { ...it, label: `${it.label} (${it.qualifier})` } : it));
}

/** Footnote for rows that were grouped: "(N data points)", plus "across years" only when those rows really span more than one
 *  year. An indicator reported as several measures in one year (eviction filings, rate, renting households, threats: all 2018)
 *  has several data points but no years to count across. Empty when nothing was grouped. */
export function dataPointsNote(points: number, groups: number, years: Array<number | string | null | undefined>): string {
  if (points <= groups) return '';
  const spans = new Set(years.filter(y => y != null && y !== '').map(String)).size > 1;
  return ` (${points} data point${points !== 1 ? 's' : ''}${spans ? ' across years' : ''})`;
}

/** Why a row shows no rate ratio between race groups, in plain words (RES-6): counts and totals are sums over
 *  differently sized groups, so a ratio of them would only reflect population size. Null when the ratio is meaningful.
 *  A share-of-total composition is explained by its own "n/a" cell, so it gets no second note. */
export function comparabilityNote(row: { measure?: string; indicator_id?: string; notComparable?: boolean; isComposition?: boolean; referenceNotATotal?: boolean; gapExcluded?: string; ratioNotReliable?: boolean }): string | null {
  if (row.gapExcluded) return row.gapExcluded;
  if (row.ratioNotReliable) return NOT_ENOUGH_RELIABLE;
  if (row.isComposition) return null;
  if (row.referenceNotATotal) return 'The state average for this indicator is only the plain average of the group values, not a true statewide total, so no rate ratio is shown.';
  if (row.notComparable || isAbsoluteCountMeasure(row.measure, row.indicator_id)) {
    return 'Counts and totals are not comparable across races, so no rate ratio is shown.';
  }
  return null;
}

/** True when at least one group has a real (non-null, non-suppressed) value for this row's year. A year where every
 *  cell is null (e.g. BLS LAUS 2025, which BLS had not published) must never be picked as an indicator's "latest". */
function hasAnyValue(r: PivotRow): boolean {
  for (const g in r.groupValues) {
    const v = r.groupValues[g];
    if (v != null && !r.groupSuppressed[g]) return true;
  }
  return false;
}

/** UI-BUG-3: Right-panel top 5 worst gaps across ALL 7 non-reference races */
function TopGapsPanel({ pivotRows: pRows, races, baselineLong, baselineShort }: { pivotRows: PivotRow[]; races?: string[]; baselineLong: string; baselineShort: string }) {
  // The cards follow the Compare menu (default: Black/African American, matching the headline above them),
  // plus any groups added under "Compare more groups"; with no list they cover every group.
  const raceKey = races ? races.join(',') : '';
  type TopItem = { race: string; row: PivotRow; ratio: number; raceVal: number; refVal: number; gapMag: number; gapTier: PivotRow['gapTier'] };
  const top5 = useMemo<TopItem[]>(() => {
    const REF = 'all';
    const compareRaces = (CANONICAL_RACE_ORDER as readonly string[]).filter(r => r !== REF && isComparisonGroup(r) && (!races || races.includes(r)));
    const tierPriority: Record<string, number> = { critical: 4, moderate: 3, low: 2 };
    const items: TopItem[] = [];
    // Each indicator appears once per year; the cards describe where things stand now, so only the most
    // recent year of each (indicator, measure) is eligible.
    const latestYear = new Map<string, number>();
    const metricOf = (r: PivotRow) => `${metricKey(r.indicator_id)}|||${normalizeMeasureForKey(r.measure || r.indicator_id)}`;
    for (const row of pRows) {
      if (!hasAnyValue(row)) continue; // an all-null trailing year (e.g. BLS 2025) must not hide the real latest year
      const k = metricOf(row);
      if (row.year > (latestYear.get(k) ?? -Infinity)) latestYear.set(k, row.year);
    }
    for (const row of pRows) {
      if (row.year !== latestYear.get(metricOf(row))) continue;
      // 2026-12-17: same fresh-from-groupValues RR computation as DisparityMetricsPanel,
      // same absolute-count blind spot — an uncaught headcount measure could otherwise rank as
      // a false "worst gap" here. See isAbsoluteCountMeasure() above. Also excludes growth-rate
      // measures (pdif_pop_comb) — see isGrowthRateMeasure() above.
      if (isAbsoluteCountMeasure(row.measure, row.indicator_id) || row.notComparable || isGrowthRateMeasure(row.measure)) continue;
      const refVal = row.groupValues[REF];
      if (refVal == null || refVal <= 0 || row.groupSuppressed[REF]) continue;
      if (isUnstableBase(refVal, unitOf(row))) continue;
      const dir = getIndicatorDirection(row.indicator_id);
      // no card for an indicator with no better/worse direction, a series withheld for source defects, or a 'state average' that is not a total
      if (dir === 'neutral' || row.gapExcluded || row.referenceNotATotal) continue;
      for (const race of compareRaces) {
        if (row.groupSuppressed[race]) continue;
        const raceVal = row.groupValues[race];
        if (raceVal == null || raceVal <= 0) continue;
        if (gapRankingExclusion(row.indicator_id, { level: row.geographyLevel, year: row.year, race })) continue;
        // reliability standard: both values usable for derived statistics and the ratio's own precision passes
        { const pr = pairReliability(reliabilityCell(row, race), reliabilityCell(row, REF)); if (!pr.ok || pr.modeled) continue; }
        const ratio = raceVal / refVal;
        const classRatio = dir === 'higher_better' ? refVal / raceVal : ratio;
        let gapTier: PivotRow['gapTier'] = null;
        if (classRatio > 2.0) gapTier = 'critical';
        else if (classRatio >= 1.5) gapTier = 'moderate';
        else if (classRatio >= 0.9) gapTier = 'low';
        else gapTier = 'inverse';
        if (gapTier === 'inverse' || gapTier === null) continue;
        items.push({ race, row, ratio, raceVal, refVal, gapMag: classRatio, gapTier });
      }
    }
    const seenFigures = new Set<string>();
    const seenIndicators = new Set<string>();
    return items
      .sort((a, b) => {
        const tp = (tierPriority[b.gapTier ?? ''] ?? 0) - (tierPriority[a.gapTier ?? ''] ?? 0);
        return tp !== 0 ? tp : b.gapMag - a.gapMag;
      })
      // the same figures under two ids (e.g. "Poverty Rate" and "Poverty Rate: county estimate") count once
      .filter(it => {
        const fig = `${it.race}|${it.raceVal.toFixed(4)}|${it.refVal.toFixed(4)}`;
        if (seenFigures.has(fig)) return false;
        seenFigures.add(fig);
        return true;
      })
      // one card per indicator and group: an indicator with several measures (Working Poor at four poverty
      // lines) would otherwise fill the row, so only its widest gap is shown; the table lists the rest
      .filter(it => {
        const k = `${it.row.displayLabel}|${it.race}`;
        if (seenIndicators.has(k)) return false;
        seenIndicators.add(k);
        return true;
      })
      .slice(0, 5);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pRows, raceKey]);

  if (top5.length === 0) {
    // Say so when the selected group(s) have nothing to rank (e.g. every value suppressed here) instead of dropping the
    // section: the reader chose a group and should see why no card follows it, never another group's cards.
    if (!races || races.length === 0 || pRows.length === 0) return null;
    return (
      <section aria-labelledby="biggest-gaps-heading" style={{ marginBottom: '1.5rem' }}>
        <h2 id="biggest-gaps-heading" style={{ margin: '0 0 0.5rem', fontSize: '1.0625rem', color: '#162E51' }}>
          Biggest gaps compared with {baselineLong}
        </h2>
        <p style={{ margin: 0, fontSize: '0.875rem', color: '#565C65' }}>
          No gap data is available for {races.map(r => getRaceLabel(r)).join(', ')} here. Try another group in the Compare menu.
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="biggest-gaps-heading" style={{ marginBottom: '1.5rem' }}>
      <h2 id="biggest-gaps-heading" style={{ margin: '0 0 0.5rem', fontSize: '1.0625rem', color: '#162E51' }}>
        Biggest gaps compared with {baselineLong}
      </h2>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
      {top5.map((item, i) => (
        <li
          key={`${item.row.key}|||${item.race}`}
          style={{
            padding: '0.75rem 1rem',
            border: '1px solid #DFE1E2',
            borderRadius: '4px',
            backgroundColor: '#FFFFFF',
          }}
        >
          <div
            style={{ fontWeight: 600, fontSize: '0.8125rem', color: '#162E51', marginBottom: '0.25rem' }}
          >
            {item.row.displayLabel}
          </div>
          <div
            style={{ display: 'flex', gap: '0.5rem', fontSize: '0.75rem', flexWrap: 'wrap', marginBottom: '0.25rem' }}
          >
            <span style={{ color: '#1a4480', fontWeight: 600 }}>
              {getRaceLabel(item.race)}:{' '}
              {formatValueWithUnit(item.raceVal, unitOf(item.row), item.row.meta)}
            </span>
            <span style={{ color: '#565C65' }}>
              {baselineShort}: {formatValueWithUnit(item.refVal, unitOf(item.row), item.row.meta)}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {/* gapMag is the direction-adjusted ratio the tier was classified from (ref/race on higher-is-better
                indicators). The raw race/ref figure (item.ratio) read "0.35x Large gap" for bachelor's degree at ZIP 68104
                while the table's Rate Ratio showed 2.85x for the same gap. */}
            <EquityBadge ratio={item.gapMag} gapTier={item.gapTier} />
            <span style={{ fontSize: '0.75rem', color: '#565C65' }}>
              {DOMAIN_LABELS[item.row.domain] ?? item.row.domain}
              {/* 2026-12-17: same year-disambiguation fix as DisparityMetricsPanel above — this
                  panel is exactly where the user spotted two different-looking "Median Household
                  Income" rows with no way to tell they're different years/sources. */}
              {item.row.year > 0 ? ` · ${item.row.year}` : ''}
            </span>
          </div>
        </li>
      ))}
      </ol>
    </section>
  );
}

/** The reliability-standard input of one race group's cell of a pivot row (value, published margin of error, unit, source, geography). */
function reliabilityCell(row: Pick<PivotRow, 'groupValues' | 'groupMoe' | 'groupRel' | 'unit' | 'meta' | 'geographyLevel' | 'year' | 'indicator_id'>, race: string): ReliabilityInput {
  return {
    value: row.groupValues[race] ?? null, moe: row.groupMoe?.[race] ?? null, unit: canonicalUnit(unitOf({ unit: row.unit, indicator_id: row.indicator_id })) ?? null,
    source_family: inferSourceFamily(row.meta?.source), geography_level: row.geographyLevel ?? null, race, year: row.year,
    // what the registry says the source publishes: lets a value with no precision read "Source publishes no precision" instead of an unexplained unknown
    precision_basis: row.meta?.precision_basis ?? null,
    // counts behind the rate (cases / population at risk) and the confidence level of the margin of error: the classifier uses them for rates
    n_numerator: row.groupRel?.[race]?.numerator ?? null, n_denominator: row.groupRel?.[race]?.denominator ?? null, moe_level: row.groupRel?.[race]?.moeLevel ?? null,
    quality_flag: row.groupRel?.[race]?.qualityFlag ?? null,
  };
}

/** Gap ordering shared by the biggest-gaps panel: statistically significant first, then the worse (larger direction-adjusted) ratio. */
function compareGapOrder(a: { bhSig: boolean | null; rr: number }, b: { bhSig: boolean | null; rr: number }): number {
  const sa = a.bhSig === true; const sb = b.bhSig === true;
  if (sa !== sb) return sa ? -1 : 1;
  return b.rr - a.rr;
}

/** 2026-12-18: inline trendline for a single (indicator, race) group's history across years,
 *  shown when DisparityMetricsPanel's new "N yrs" badge is expanded. Plots Rate Ratio (the same
 *  headline number already shown in every collapsed row) across years -- not the raw indicator
 *  value, since RR is what's directly comparable to the rest of the table's own columns.
 *  `recharts` is already a project dependency (used identically in budget-client.tsx/
 *  analyze-client.tsx/forecasting-client.tsx's own trend panels) -- dynamically imported here,
 *  same lazy-load discipline this file already applies to MapLibre, so pages that never expand a
 *  trendline pay zero extra JS cost. */
function MetricTrend({ history }: { history: Array<{ row: { year: number }; rr: number }> }) {
  type RechartsModule = typeof import('recharts');
  const [Recharts, setRecharts] = useState<RechartsModule | null>(null);
  useEffect(() => {
    let cancelled = false;
    import('recharts').then(mod => { if (!cancelled) setRecharts(mod); });
    return () => { cancelled = true; };
  }, []);

  const data = history.map(c => ({ year: c.row.year, rateRatio: Number(c.rr.toFixed(3)) }));

  return (
    // 2026-12-18 (20-selection mobile test pass): this <td> has colSpan={8}, so on the table's
    // own overflowX:auto wrapper (see DisparityMetricsPanel's table container) its rendered
    // width is the full ~700-900px table width, not the visible mobile viewport -- confirmed via
    // getBoundingClientRect() showing the chart drawn at 577px wide, 243px past a 375px viewport
    // edge, not just a screenshot artifact (see the established "verify overflow via
    // scrollWidth/getBoundingClientRect, not screenshots" rule from this session's other mobile
    // findings). `position: sticky; left` pins this content to the visible edge of that
    // scrolling ancestor regardless of horizontal scroll offset, and the 100vw-based width caps
    // it to what's actually on screen instead of the table's full scrollable width.
    <div style={{ paddingTop: '0.75rem', position: 'sticky', left: '1rem', width: 'calc(100vw - 4rem)', maxWidth: '640px' }}>
      <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 260px', minWidth: '220px' }}>
          {!Recharts || data.length < 2 ? (
            <div style={{ fontSize: '0.75rem', color: '#565C65', padding: '1.5rem 0' }}>
              {data.length < 2 ? 'Not enough years for a trendline.' : 'Loading trend…'}
            </div>
          ) : (
            <Recharts.ResponsiveContainer width="100%" height={140}>
              <Recharts.LineChart data={data} margin={{ left: 4, right: 16, top: 8, bottom: 4 }}>
                <Recharts.CartesianGrid strokeDasharray="3 3" stroke="#DFE1E2" />
                <Recharts.XAxis dataKey="year" tick={{ fontSize: 12 }} />
                <Recharts.YAxis tick={{ fontSize: 12 }} width={36} />
                <Recharts.Tooltip formatter={(v: number) => [`${v.toFixed(2)}×`, 'Rate Ratio']} labelFormatter={(y) => `Year ${y}`} />
                <Recharts.Line type="monotone" dataKey="rateRatio" stroke="#162E51" strokeWidth={2} dot={{ r: 3 }} />
              </Recharts.LineChart>
            </Recharts.ResponsiveContainer>
          )}
        </div>
        {/* Accessible, always-present fallback: a plain mini-table of the same data the chart
            shows, for screen readers and the single-extra-point case where a line chart isn't
            meaningful. */}
        <table style={{ fontSize: '0.75rem', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th scope="col" style={{ textAlign: 'left', padding: '0.125rem 0.75rem 0.125rem 0', color: '#565C65', fontWeight: 600 }}>Year</th>
              <th scope="col" style={{ textAlign: 'right', padding: '0.125rem 0', color: '#565C65', fontWeight: 600 }}>Rate Ratio</th>
            </tr>
          </thead>
          <tbody>
            {history.map(c => (
              <tr key={c.row.year}>
                <td style={{ padding: '0.125rem 0.75rem 0.125rem 0', fontVariantNumeric: 'tabular-nums' }}>{c.row.year}</td>
                <td style={{ padding: '0.125rem 0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{c.rr.toFixed(2)}×</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** 2026-12-18 (urban-planning-informed feature): a one-page, print-ready "Equity Brief" —
 *  distinct from the Grant Builder narrative (a funding-application document). This is a
 *  quick-reference/advocacy brief: intent, a short list of plain-language principles, and the
 *  evidence behind each, modeled on Cowan's design-guidance structure (intent + principles +
 *  evidence, not a wall of raw numbers). Reuses DisparityMetricsPanel's already-computed,
 *  already-ranked collapsedMetrics rather than recomputing anything -- the minimal structural
 *  type below avoids importing DisparityMetricsPanel's locally-scoped MetricGroup/Candidate
 *  types, same pattern as MetricTrend's props above. */
type EquityBriefGroup = {
  key: string;
  race: string;
  latest: { row: { displayLabel: string; domain: string; year: number }; rr: number; bhSig: boolean | null };
};

function EquityBrief({ collapsedMetrics }: { collapsedMetrics: EquityBriefGroup[] }) {
  // collapsedMetrics is already sorted significant-first, then by |ln(rr)| magnitude (see its
  // own comment in DisparityMetricsPanel) -- picking the first 4 significant ones preserves that
  // ranking. If fewer than 2 are significant, backfill from the top of the full (already-sorted)
  // list so the brief isn't nearly empty for a geography with little statistical significance,
  // clearly labeling those entries as not yet significant rather than implying they are.
  const significant = collapsedMetrics.filter(g => g.latest.bhSig === true);
  const testedCount = collapsedMetrics.filter(g => g.latest.bhSig !== null).length;
  const picks: EquityBriefGroup[] =
    significant.length >= 2 ? significant.slice(0, 4) : collapsedMetrics.slice(0, 4);

  const [geoName, setGeoName] = useState('this geography');
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const titlePart = document.title.split('—')[0]?.trim();
    if (titlePart) setGeoName(titlePart);
  }, []);

  const generatedDate = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  return (
    <>
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .nea-equity-brief, .nea-equity-brief * { visibility: visible; }
          .nea-equity-brief { position: absolute; top: 0; left: 0; width: 100%; padding: 1rem; }
          .nea-equity-brief-no-print { display: none !important; }
        }
      `}</style>
      <div className="nea-equity-brief" style={{ padding: '1.25rem 1.5rem', backgroundColor: '#FFFFFF', border: '1px solid #DFE1E2', borderTop: 'none' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <div style={{ fontSize: '1.125rem', fontWeight: 700, color: '#162E51' }}>Equity Brief — {geoName}</div>
            <div style={{ fontSize: '0.75rem', color: '#71767A' }}>Generated {generatedDate} from Nebraska Equity Atlas data</div>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="nea-equity-brief-no-print"
            style={{ padding: '0.375rem 0.875rem', borderRadius: '4px', border: '1px solid #005EA2', backgroundColor: '#005EA2', color: '#FFFFFF', fontSize: '0.8125rem', fontWeight: 600, cursor: 'pointer' }}
          >
            <Icon icon={Printer} /> Print / Save as PDF
          </button>
        </div>

        {picks.length === 0 ? (
          <p style={{ fontSize: '0.875rem', color: '#565C65' }}>No disparity data available to summarize for {geoName}.</p>
        ) : (
          <>
            <p style={{ fontSize: '0.875rem', color: '#1B1B1B', lineHeight: 1.6, marginBottom: '1rem' }}>
              Of the {collapsedMetrics.length} race-by-indicator comparisons measured for {geoName}, {testedCount} could be tested
              (a margin of error is published) and {significant.length} showed a statistically significant disparity (BH-FDR, q=0.05). The
              {significant.length >= 2 ? ' most pronounced significant gaps are' : ' largest measured gaps are'} summarized below.
            </p>
            <ol style={{ margin: 0, paddingLeft: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {picks.map(g => {
                const { row, rr, bhSig } = g.latest;
                const worse = rr >= 1; // rr is direction-adjusted: above 1 = worse off than the state average
                return (
                  <li key={g.key} style={{ fontSize: '0.875rem', color: '#1B1B1B', lineHeight: 1.6 }}>
                    <strong>{row.displayLabel}</strong>
                    <span style={{ color: '#71767A' }}> ({DOMAIN_LABELS[row.domain] ?? row.domain}, {row.year})</span>
                    {': '}
                    {worse
                      ? <>{getRaceLabel(g.race)} residents fare <strong>{rr.toFixed(2)}×</strong> worse than the NE State Average</>
                      : <>{getRaceLabel(g.race)} residents fare <strong>{(1 / rr).toFixed(2)}×</strong> better than the NE State Average</>}
                    {' — '}
                    <span style={{ fontWeight: 600, color: bhSig ? '#D54309' : '#71767A' }}>
                      {bhSig === null ? 'not tested (no margin of error published)' : bhSig ? 'statistically significant' : 'not statistically significant'}
                    </span>.
                  </li>
                );
              })}
            </ol>
          </>
        )}

        <p style={{ fontSize: '0.75rem', color: '#71767A', marginTop: '1rem', borderTop: '1px solid #DFE1E2', paddingTop: '0.5rem' }}>
          Source: Nebraska Equity Atlas, neequityatlas.com. Verify all figures against the full
          Disparity Metrics table below before using this brief in a public document.
        </p>
      </div>
    </>
  );
}

/** R6: DisparityMetricsPanel — Full all-race disparity metrics table.
 *  Shows RR, RD, PAR% for all 7 non-reference races vs NE State Average ('all').
 *  Also applies BH-FDR correction at q=0.05 and highlights significant disparities.
 *  Standard errors come from the published 90% margins of error (SE = MOE / 1.645); a comparison with no margin of error is
 *  "not tested" and shows no CI and no star. Ranking is by the direction-adjusted ratio (lib/disparity-rank.ts). */
export function DisparityMetricsPanel({
  pivotRows: pRows,
  populationShareByRace,
}: {
  pivotRows: PivotRow[];
  /** Real population-share-by-race for this geography, for Levin's PAR% formula; null when
   *  no such data exists at this geography level — PAR% is then omitted, not guessed. */
  populationShareByRace: Record<string, number> | null;
}) {
  // rr is DIRECTION-ADJUSTED (> 1 = worse off than the state average); p / bhSig / ci are null when no margin of error is published (not tested)
  type Candidate = { row: PivotRow; race: string; rr: number; rateDiff: number; p: number | null; bhSig: boolean | null; ci: [number, number] | null };
  const [showAll, setShowAll] = useState(false);
  // 2026-12-18 (urban-planning-informed feature, "Equity Brief"): a quick-reference, printable
  // one-pager distinct from the Grant Builder narrative -- advocacy/briefing use rather than a
  // funding application. Reuses this panel's already-computed, already-ranked significance data
  // (collapsedMetrics/sigCount below) instead of recomputing anything.
  const [showEquityBrief, setShowEquityBrief] = useState(false);
  // 2026-12-18 (user-requested redesign): this panel used to show one row per
  // (indicator, race, YEAR) -- the same real indicator (e.g. "Poverty Rate") repeated once per
  // ACS/decennial vintage it has data for, scattered across the list by raw RR magnitude with no
  // visual grouping. Collapsing year into the group key below so each (indicator, race) pair is
  // one row showing its most recent year's figures (the only statistically defensible single
  // "current" value across non-comparable vintages -- never an average), with every year's data
  // preserved in `history` for the expandable trendline. BH-FDR significance below is still
  // computed across the full un-collapsed year-level set, since the correction benefits from
  // every real data point, not just the latest one per group.
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  // 2026-12-19: separate expand state for "show this indicator's N measure-variants" (e.g.
  // School Poverty's 16 poverty-tier x school-level breakdowns) -- independent of expandedKey,
  // which still controls the per-variant YEAR trend once a variant is visible.
  const [expandedVariantsKey, setExpandedVariantsKey] = useState<string | null>(null);

  const { allMetrics, sigSet } = useMemo(() => {
    const REF = 'all';
    const compareRaces = (CANONICAL_RACE_ORDER as readonly string[]).filter(r => r !== REF && isComparisonGroup(r));

    type Raw = { row: PivotRow; race: string; rr: number; rateDiff: number; raceVal: number; refVal: number; direction: ReturnType<typeof getIndicatorDirection>; seRate: number | null; seRef: number | null };
    const raws: Raw[] = [];
    for (const row of pRows) {
      // 2026-12-17: this panel computes RR/RD fresh from raw groupValues, never through
      // pivotRows()'s own rateRatio field — so it never saw that field's own absolute-count
      // suppression (BUG-QWI/BUG-R3b/BUG-R3) and was showing e.g. "Employment Count by Race
      // (QWI)" with a Rate Diff in the hundreds of thousands, looking like a rate. Same check,
      // shared helper, applied here too — see isAbsoluteCountMeasure() above. Also excludes
      // growth-rate measures (pdif_pop_comb) — see isGrowthRateMeasure() above.
      if (isAbsoluteCountMeasure(row.measure, row.indicator_id) || row.notComparable || isGrowthRateMeasure(row.measure) || row.referenceNotATotal || row.gapExcluded) continue;
      // an indicator with no better/worse direction has no disparity to rank
      const direction = getIndicatorDirection(row.indicator_id);
      if (direction === 'neutral') continue;
      const refVal = row.groupValues[REF];
      if (refVal == null || refVal <= 0 || row.groupSuppressed[REF]) continue;
      for (const race of compareRaces) {
        const raceVal = row.groupValues[race];
        if (raceVal == null || raceVal <= 0 || row.groupSuppressed[race]) continue;
        // direction-aware ratio (> 1 = worse off); the old raw race/ref ranked a group twice as WELL off like one twice as badly off
        const rr = directionalRatio(raceVal, refVal, direction);
        if (rr == null || !Number.isFinite(rr) || rr <= 0) continue;
        // reliability standard: both inputs usable for derived statistics and the ratio's own CV passes, else not listed
        if (gapRankingExclusion(row.indicator_id, { level: row.geographyLevel, year: row.year, race })) continue; // race-specific exclusions (small n)
        const pr = pairReliability(reliabilityCell(row, race), reliabilityCell(row, REF));
        if (!pr.ok || pr.modeled) continue; // modeled estimates are ranked only among modeled values
        raws.push({ row, race, rr, rateDiff: raceVal - refVal, raceVal, refVal, direction, seRate: pr.seGroup, seRef: pr.seRef });
      }
    }
    // Test only where margins of error are published (SE = MOE / 1.645, delta method on ln RR); Benjamini-Hochberg across the
    // tested comparisons of this list. No margin of error -> not tested (null), never an assumed standard error.
    const ranked = rankGaps(raws.map((c, i) => ({
      key: String(i), race: c.race, rate: c.raceVal, refRate: c.refVal, direction: c.direction,
      seRate: c.seRate, seRef: c.seRef, // standard errors from the reliability classifier
    })));
    const testOf = new Map(ranked.map(r => [Number(r.key), r]));
    const withP: Candidate[] = raws.map((c, i) => {
      const t = testOf.get(i)!;
      const st = lnRRStats({ rate: c.raceVal, refRate: c.refVal, direction: c.direction, seRate: c.seRate, seRef: c.seRef });
      // "significant" here means a significant DISADVANTAGE: a group that is significantly better off is not a gap to list first
      const bhSig = t.significant === null ? null : t.significant === true && c.rr > 1;
      return { row: c.row, race: c.race, rr: c.rr, rateDiff: c.rateDiff, p: t.p, bhSig, ci: st ? st.ci95 : null };
    });
    const sigKeys = new Set<string>();
    for (const c of withP) if (c.bhSig === true) sigKeys.add(`${c.row.key}|||${c.race}`);
    // Sort: significant first, then the worst (largest direction-adjusted) ratio
    const marked = withP.slice().sort(compareGapOrder);
    // BUG-5: deduplicate (row.key, race) pairs that arise when multiple data files
    // contain the same indicator (e.g. Working Poor/Asian appears twice)
    const seenPairs = new Set<string>();
    const deduped = marked.filter(c => {
      const k = `${c.row.key}|||${c.race}`;
      if (seenPairs.has(k)) return false;
      seenPairs.add(k);
      return true;
    });
    return { allMetrics: deduped, sigSet: sigKeys };
  }, [pRows]);

  // Collapse the year dimension: group by the same normalization used for fetch-level dedup
  // (metricKey + measure) plus race -- NOT by displayLabel text, to avoid the alias/mislabeling
  // bug class already found and fixed twice this session (DEM001-005, workforce/economics).
  // `domain` is part of the key for the same reason the LOC-6 fetch-level dedup key includes it
  // (see the BUG comment above, found 2026-12-17): geo_city_data.json carries both
  // indicator_id "poverty_rate"/social_justice and "acs5_2022.poverty_rate"/economics as two
  // genuinely distinct ACS poverty estimates with no `measure` field to tell them apart --
  // metricKey() strips the "acs5_2022." prefix, so without `domain` in the key this grouping
  // step would silently re-merge the two indicators that fetch already keeps apart.
  //
  // 2026-12-19 (user-reported, root-caused): year-collapsing alone still left a "long list" for
  // ~194 of 787 indicator_ids (e.g. School Poverty: 16 real sub-measures -- 4 poverty tiers x 4
  // school levels, pct_highpov_primschls vs pct_highpov_allschls etc. -- under ONE generic
  // display label). Each measure IS a genuinely different number (never average them -- that's
  // the same mistake flagged elsewhere this session for pov_escat01/agecat01-style sub-dimension
  // collapses), but nothing told the user why "School Poverty" repeated 16 times. Fix: group
  // further by measure INTO one indicator-level entry with a `variants` list (one per measure),
  // instead of merging the numbers or leaving them as unexplained duplicate top-level rows.
  type VariantGroup = { key: string; measureLabel: string; latest: Candidate; history: Candidate[] };
  type MetricGroup = { key: string; race: string; variants: VariantGroup[]; latest: Candidate; history: Candidate[] };
  const collapsedMetrics: MetricGroup[] = useMemo(() => {
    const measureGroups = new Map<string, Candidate[]>();
    for (const c of allMetrics) {
      // 2026-12-19 (SS006 bare-code bug): same fallback as the main pivot table's own
      // measure-variant grouping above -- see that block's comment for the full root cause.
      // A row with no `measure` recorded falls back to its own indicator_id, so it folds into
      // the indicator's real measure-group instead of forming its own unlabeled, single-row
      // group that can out-rank the real history in the lead-variant sort below.
      const k = `${metricKey(c.row.indicator_id)}|||${c.row.measure || c.row.indicator_id}|||${c.row.domain}|||${c.race}`;
      const arr = measureGroups.get(k);
      if (arr) arr.push(c); else measureGroups.set(k, [c]);
    }
    const byIndicator = new Map<string, VariantGroup[]>();
    for (const [key, candidates] of measureGroups) {
      const history = candidates.slice().sort((a, b) => a.row.year - b.row.year);
      const latest = history[history.length - 1];
      const indicatorKey = `${metricKey(latest.row.indicator_id)}|||${latest.row.domain}|||${latest.race}`;
      const variant: VariantGroup = { key, measureLabel: humanizeMeasure(latest.row.measure), latest, history };
      const arr = byIndicator.get(indicatorKey);
      if (arr) arr.push(variant); else byIndicator.set(indicatorKey, [variant]);
    }
    const out: MetricGroup[] = [];
    for (const [key, variants] of byIndicator) {
      // Worst (most extreme |ln RR|, significant first) variant leads -- it's what the collapsed
      // row's own RR/RD/PAR/IoD/CI/Sig cells show when there's more than one variant, same
      // "most important number first" principle as the group-level sort below.
      variants.sort((a, b) => compareGapOrder(a.latest, b.latest));
      const lead = variants[0];
      out.push({ key, race: lead.latest.race, variants, latest: lead.latest, history: lead.history });
    }
    // Same ordering principle as before: significant first, then worst RR magnitude -- now
    // evaluated on each group's latest (displayed) value, so the sort order always matches what's
    // actually shown.
    out.sort((a, b) => compareGapOrder(a.latest, b.latest));
    return out;
  }, [allMetrics]);

  if (allMetrics.length === 0) return null;

  const RACE_LABELS: Record<string, string> = {
    white: 'White', black: 'Black', hispanic: 'Hispanic',
    asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: TWO_OR_MORE_RACES_LABEL,
    people_of_color: PEOPLE_OF_COLOR_COMPOSITE_LABEL, other: 'Other',
  };

  const sigCount = sigSet.size;
  const displayMetrics = showAll ? collapsedMetrics : collapsedMetrics.slice(0, 20);

  return (
    <div
      style={{ border: '1px solid #DFE1E2', borderRadius: '4px', overflow: 'hidden', marginBottom: '1.5rem' }}
      aria-label="Disparity metrics table"
    >
      <div
        style={{
          padding: '0.75rem 1rem',
          backgroundColor: '#162E51',
          color: '#FFFFFF',
          fontWeight: 700,
          fontSize: '0.875rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.5rem',
        }}
      >
        <span>Disparity Metrics — All Race Groups vs NE State Average</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.75rem', fontWeight: 400, opacity: 0.9 }}>
            {sigCount > 0 ? `${sigCount} BH-FDR significant (q=0.05) · ` : ''}
            {collapsedMetrics.length} race × indicator pair{collapsedMetrics.length !== 1 ? 's' : ''}
            {dataPointsNote(allMetrics.length, collapsedMetrics.length, allMetrics.map(m => m.row.year))}
          </span>
          <button
            type="button"
            onClick={() => setShowEquityBrief(v => !v)}
            style={{
              padding: '0.25rem 0.625rem',
              borderRadius: '99px',
              border: '1px solid rgba(255,255,255,0.5)',
              backgroundColor: showEquityBrief ? '#FFFFFF' : 'transparent',
              color: showEquityBrief ? '#162E51' : '#FFFFFF',
              fontSize: '0.75rem',
              fontWeight: 600,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            <Icon icon={FileText} /> Equity Brief
          </button>
        </span>
      </div>
      {showEquityBrief && (
        <EquityBrief collapsedMetrics={collapsedMetrics} />
      )}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8125rem' }}>
          <thead>
            <tr style={{ backgroundColor: '#DFE1E2' }}>
              <th scope="col" style={{ padding: '0.5rem 1rem', textAlign: 'left', fontWeight: 600, whiteSpace: 'nowrap' }}>Indicator</th>
              <th scope="col" style={{ padding: '0.5rem 1rem', textAlign: 'left', fontWeight: 600, whiteSpace: 'nowrap' }}>Race Group</th>
              {/* 2026-12-17: this table never had GlossaryTerm tooltips, unlike the main pivot
                  table below — user-reported gap (terse one-line footnote only, no per-column
                  help). Reuses the same glossary keys/wiring the main table already uses. */}
              <th scope="col" style={{ padding: '0.5rem 0.75rem', textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}><GlossaryTerm glossaryKey="rr">Rate Ratio</GlossaryTerm></th>
              <th scope="col" style={{ padding: '0.5rem 0.75rem', textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}><GlossaryTerm glossaryKey="rate-diff">Rate Diff</GlossaryTerm></th>
              <th scope="col" style={{ padding: '0.5rem 0.75rem', textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}><GlossaryTerm glossaryKey="par">PAR%</GlossaryTerm></th>
              <th scope="col" style={{ padding: '0.5rem 0.75rem', textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}><GlossaryTerm glossaryKey="index-of-disparity">IoD</GlossaryTerm></th>
              <th scope="col" style={{ padding: '0.5rem 0.75rem', textAlign: 'center', fontWeight: 600, whiteSpace: 'nowrap' }}><GlossaryTerm glossaryKey="ln-rr">95% CI</GlossaryTerm></th>
              <th scope="col" style={{ padding: '0.5rem 0.75rem', textAlign: 'center', fontWeight: 600, whiteSpace: 'nowrap' }}><GlossaryTerm glossaryKey="bh-fdr">Sig.</GlossaryTerm></th>
            </tr>
          </thead>
          <tbody>
            {displayMetrics.map((group, i) => {
              const { race, latest, history } = group;
              const { row, rr, rateDiff, bhSig, ci } = latest;
              // PAR% (Levin) from the group rate, the all-population rate and the group's population share: parPercent()
              // converts to the "everyone else" comparison and returns null for medians, dollars, counts and neutral indicators
              const direction = getIndicatorDirection(row.indicator_id);
              const parVal = rr > 1 ? parPercent({
                rate: row.groupValues[race] ?? null, refRate: row.groupValues['all'] ?? null,
                share: populationShareByRace?.[race] ?? null, direction, unit: canonicalUnit(unitOf(row)),
              }) : null;
              const par = parVal != null ? `${parVal.toFixed(1)}%` : '—';
              // 2026-12-17: tag Rate Diff with its unit — see formatRateDiffWithUnit() above —
              // so a dollar gap and a percentage-point gap are never misread as the same scale.
              const rdUnit = unitOf(row);
              const rdStr = formatRateDiffWithUnit(rateDiff, rdUnit);
              // Use the row's own indexOfDisparity (the shared AHRQ-method computeIndexOfDisparity()
              // call in pivotRows()) rather than a locally recomputed value, so this panel and the
              // main table never disagree on what "IoD" means for the same row.
              const iod = row.indexOfDisparity;
              const iodStr = iod != null ? iod.toFixed(1) : 'N/A';
              // 95% CI of the ratio from the published margins of error (lnRRStats); no margin of error -> not available
              const ciStr = ci ? `${ci[0].toFixed(2)}–${ci[1].toFixed(2)}` : 'n/a';
              const gapTier: PivotRow['gapTier'] =
                rr > 2.0 ? 'critical' : rr >= 1.5 ? 'moderate' : rr >= 0.9 ? 'low' : 'inverse';
              const isExpanded = expandedKey === group.key;
              return (
                <Fragment key={group.key}>
                <tr
                  style={{
                    backgroundColor: bhSig
                      ? (i % 2 === 0 ? '#FFF0F0' : '#FFE8E8')
                      : (i % 2 === 0 ? '#FFFFFF' : '#F9F9F9'),
                    borderBottom: isExpanded ? 'none' : '1px solid #DFE1E2',
                  }}
                >
                  <td style={{ padding: '0.5rem 1rem' }}>
                    <span style={{ fontWeight: 500, ...WRAP_LABEL_STYLE }}>{row.displayLabel}</span>
                    {/* 2026-12-17: year added — this panel showed near-identical-looking rows
                        for two genuinely distinct indicators (different ACS vintage/source) with
                        no way to tell them apart here, unlike the main pivot table below, which
                        already shows year under the indicator name. User-reported confusion
                        between "Median Household Income" (2022) and "Median Household Income by
                        Race" (2023) on the same ZIP page — both real, not a duplicate-id bug.
                        2026-12-18: this cell is now the "latest" year of a collapsed group --
                        history.length > 1 means real data exists for more years than just this
                        one, shown via a clickable trend badge rather than a separate row per
                        year (the redesign this whole block implements). */}
                    <span style={{ display: 'block', fontSize: '0.75rem', color: '#565C65' }}>
                      {DOMAIN_LABELS[row.domain] ?? row.domain}
                      {row.year > 0 ? ` · ${row.year}` : ''}
                    </span>
                    {history.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setExpandedKey(isExpanded ? null : group.key)}
                        aria-expanded={isExpanded}
                        style={{
                          marginTop: '0.25rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.25rem',
                          padding: '0.25rem 0.625rem',
                      minHeight: '32px',
                          border: '1px solid #005EA2',
                          borderRadius: '99px',
                          backgroundColor: isExpanded ? '#005EA2' : '#E1F3F8',
                          color: isExpanded ? '#FFFFFF' : '#005EA2',
                          fontSize: '0.75rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><polyline points="1,12 6,6 9,9 15,2" /></svg>
                        {history.length} yrs
                      </button>
                    )}
                    {/* 2026-12-19: this indicator is really N distinct, never-averaged sub-measures
                        (see MetricGroup's comment above) -- the row's own RR/RD/PAR/IoD/CI/Sig
                        cells show only the worst (lead) variant; expanding reveals every other
                        measure with its own real numbers, not a hidden duplicate. */}
                    {group.variants.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setExpandedVariantsKey(expandedVariantsKey === group.key ? null : group.key)}
                        aria-expanded={expandedVariantsKey === group.key}
                        style={{
                          marginTop: '0.25rem',
                          marginLeft: '0.25rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.25rem',
                          padding: '0.25rem 0.625rem',
                      minHeight: '32px',
                          border: '1px solid #8B4789',
                          borderRadius: '99px',
                          backgroundColor: expandedVariantsKey === group.key ? '#8B4789' : '#F5E6F3',
                          color: expandedVariantsKey === group.key ? '#FFFFFF' : '#8B4789',
                          fontSize: '0.75rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        {group.variants.length} measures
                      </button>
                    )}
                  </td>
                  <td style={{ padding: '0.5rem 1rem', whiteSpace: 'nowrap' }}>
                    {race === 'aian' || race === 'nhpi' ? (
                      <GlossaryTerm glossaryKey={race}>{RACE_LABELS[race]}</GlossaryTerm>
                    ) : (
                      RACE_LABELS[race] ?? race
                    )}
                  </td>
                  <td style={{ padding: '0.5rem 0.75rem', textAlign: 'right' }}>
                    <EquityBadge ratio={rr} gapTier={gapTier} />
                  </td>
                  <td
                    style={{
                      padding: '0.5rem 0.75rem',
                      textAlign: 'right',
                      fontVariantNumeric: 'tabular-nums',
                      whiteSpace: 'nowrap',
                      color: rr > 1 ? '#D54309' : '#00A91C', // worse off than the state average (direction-adjusted), not the raw sign of the difference
                    }}
                  >
                    {rdStr}
                  </td>
                  <td style={{ padding: '0.5rem 0.75rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {par}
                  </td>
                  <td style={{ padding: '0.5rem 0.75rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#565C65' }}>
                    {iodStr}
                  </td>
                  <td style={{ padding: '0.5rem 0.75rem', textAlign: 'center', color: '#565C65', fontSize: '0.75rem' }}>
                    {ciStr}
                  </td>
                  <td style={{ padding: '0.5rem 0.75rem', textAlign: 'center' }}>
                    {bhSig ? (
                      <span style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.2rem',
                        padding: '0.125rem 0.375rem',
                        borderRadius: '2px',
                        backgroundColor: '#B50909',
                        color: '#FFFFFF',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                      }}><svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="2,6 5,9 10,3"/></svg> Sig</span>
                    ) : (
                      <span style={{ color: '#71767a', fontSize: '0.75rem' }} title={bhSig === null ? 'Not tested: no margin of error is published for these figures' : undefined}>{bhSig === null ? 'not tested' : '—'}</span>
                    )}
                  </td>
                </tr>
                {isExpanded && (
                  <tr style={{ borderBottom: '1px solid #DFE1E2' }}>
                    <td colSpan={8} style={{ padding: '0 1rem 0.75rem', backgroundColor: '#F9F9F9' }}>
                      <MetricTrend history={history} />
                    </td>
                  </tr>
                )}
                {expandedVariantsKey === group.key && (
                  <tr style={{ borderBottom: '1px solid #DFE1E2' }}>
                    <td colSpan={8} style={{ padding: '0.5rem 1rem 0.75rem', backgroundColor: '#FBF7FA' }}>
                      <div style={{ fontSize: '0.75rem', color: '#565C65', marginBottom: '0.375rem' }}>
                        {row.displayLabel} is {group.variants.length} distinct measures for {RACE_LABELS[race] ?? race} — shown separately because each is a genuinely different number (e.g. a different poverty tier or school level), never averaged into one.
                      </div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                        <tbody>
                          {group.variants.map(v => {
                            const vDirection = getIndicatorDirection(v.latest.row.indicator_id);
                            const vParVal = v.latest.rr > 1 ? parPercent({
                              rate: v.latest.row.groupValues[race] ?? null, refRate: v.latest.row.groupValues['all'] ?? null,
                              share: populationShareByRace?.[race] ?? null, direction: vDirection, unit: canonicalUnit(unitOf(v.latest.row)),
                            }) : null;
                            const vRdUnit = unitOf(v.latest.row);
                            return (
                              <tr key={v.key} style={{ borderBottom: '1px solid #EAEAEA' }}>
                                <td style={{ padding: '0.25rem 0.5rem 0.25rem 0', fontWeight: 500 }}>
                                  {v.measureLabel}
                                  {v.history.length > 1 && (
                                    <span style={{ color: '#71767A', fontWeight: 400 }}> ({v.history.length} yrs, latest {v.latest.row.year})</span>
                                  )}
                                </td>
                                <td style={{ padding: '0.25rem 0.5rem', textAlign: 'right' }}>
                                  <EquityBadge ratio={v.latest.rr} gapTier={v.latest.rr > 2.0 ? 'critical' : v.latest.rr >= 1.5 ? 'moderate' : v.latest.rr >= 0.9 ? 'low' : 'inverse'} />
                                </td>
                                <td style={{ padding: '0.25rem 0.5rem', textAlign: 'right', color: v.latest.rateDiff < 0 ? '#00A91C' : '#D54309' }}>
                                  {formatRateDiffWithUnit(v.latest.rateDiff, vRdUnit)}
                                </td>
                                <td style={{ padding: '0.25rem 0.5rem', textAlign: 'right' }}>
                                  {vParVal != null ? `${vParVal.toFixed(1)}%` : '—'}
                                </td>
                                <td style={{ padding: '0.25rem 0.5rem', textAlign: 'center' }}>
                                  {v.latest.bhSig ? <span style={{ color: '#B50909', fontWeight: 700 }}>Sig</span> : <span style={{ color: '#71767a' }}>—</span>}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {collapsedMetrics.length > 20 && (
        <div style={{ padding: '0.5rem 1rem', borderTop: '1px solid #DFE1E2', textAlign: 'center' }}>
          <button
            type="button"
            onClick={() => setShowAll(v => !v)}
            style={{
              padding: '0.25rem 0.75rem',
              minHeight: '44px',
              border: '1px solid #005EA2',
              borderRadius: '2px',
              backgroundColor: '#FFFFFF',
              color: '#005EA2',
              cursor: 'pointer',
              fontSize: '0.8125rem',
            }}
          >
            {showAll ? 'Show fewer' : `Show all ${collapsedMetrics.length} pairs`}
          </button>
        </div>
      )}
      <div
        style={{
          padding: '0.375rem 1rem',
          fontSize: '0.75rem',
          color: '#565C65',
          backgroundColor: '#F0F0F0',
          borderTop: '1px solid #DFE1E2',
        }}
      >
        RR = how much worse off the group is than the NE State Average (direction-adjusted: above 1 means worse; indicators with no better or worse direction are not ranked here) · RD = absolute difference · PAR% = Levin&rsquo;s population attributable risk, shown only for rate indicators with a known population share · IoD = Index of Disparity (mean |group − average| ÷ average × 100) · Sig. = Benjamini-Hochberg false-discovery rate 5% across the tested comparisons, using the published 90% margins of error (a comparison with no published margin of error is &ldquo;not tested&rdquo;; each interval treats the group and the state average as independent, so it is somewhat wide for a group that is a large share of the state).
      </div>
    </div>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────

interface Props {
  geo: string;
  /** Multiple geography IDs for city-level searches (e.g. all Omaha ZCTAs) */
  geos?: string[];
  races: string[];
  domains: string[];
  geoType: string;
  fundingProgram?: string;
}

export default function ResultsClient({
  geo: geoParam,
  geos,
  races,
  domains: domainsParam,
  geoType: geoTypeParam,
  fundingProgram,
}: Props) {
  // ?geo=31 (Nebraska's state FIPS) is the statewide search, same as geo=NE.
  const geo = normalizeGeoParam(geoParam, geoTypeParam);
  // `&level=tract` is accepted as an alias of `&geoType=tract` (the page passes only geoType, so it is read from the
  // address here), and an 11-digit tract id needs no type at all. See resolveGeoLevel for the URL contract.
  const [levelParam, setLevelParam] = useState('');
  useEffect(() => {
    try { setLevelParam(new URLSearchParams(window.location.search).get('level') ?? ''); } catch { /* no address bar (tests, SSR) */ }
  }, []);
  const geoType = resolveGeoLevel(geo, geoTypeParam, levelParam);
  // A value that names no place (zzz, 99999, an empty or very long string) loads nothing and shows the place-not-found state; the server-rendered
  // title and heading use the same test (lib/geo-name.ts isKnownGeo), so the two can never disagree.
  const geoKnown = isRecognizableGeo(geo, geoType);
  // a pooled rural / urban area (shard level 'region'): shown here only, with its caveat; never ranked, scored or compared with places (lib/pooled-areas.ts)
  const pooledKey = pooledAreaKey(geo, geoType);
  // Bookmarked links still say domains=justice; the domain is criminal_justice everywhere else now.
  const domainFilter = domainsParam.map(normalizeRequestedDomain);
  const domainKey = domainFilter.join(',');

  // 2026-12-18: renamed from allGeoRows -- this now holds the pre-source-choice pool (genuine
  // cross-file collisions kept as separate alternate rows, tagged via _source/_altSources; see
  // the dedup rewrite below). The `allGeoRows` name is now a useMemo derived from this pool plus
  // sourcePreferences, so every existing downstream consumer keeps working unchanged.
  const [allGeoRowsPool, setAllGeoRowsPool] = useState<ExtIndicatorRow[]>([]);
  /** overflow parts of the Nebraska shard that were needed and could not be loaded: their topics are unavailable, which the page must not present as no data */
  const [statePartsUnavailable, setStatePartsUnavailable] = useState<string[]>([]); // parts of the loaded shard that failed to load (any level)
  const [partsLevel, setPartsLevel] = useState<string>('state');
  // 2026-12-18 (data-source selector): user's chosen source file per colliding metricKey, e.g.
  // { nea_employment_20220725: '/data/geo_indicators_workforce.json' }. Empty/missing means "use
  // the default (first-encountered) source", preserving pre-selector behavior exactly.
  const [sourcePreferences, setSourcePreferences] = useState<Record<string, string>>({});
  const [hp2030Data, setHp2030Data] = useState<Record<string, HP2030Row>>({}); // STAT-BUG-3
  const [loading, setLoading] = useState(!!geo && geoKnown);
  // Folded like availableDomains and pivotFiltered below: ?domains=housing or ?domains=infrastructure
  // must start on the merged 'housing_infrastructure' tab. Starting on the raw slug matched no row,
  // so the headline counted indicators while the table under it was empty.
  const [activeDomain, setActiveDomain] = useState<string>(
    domainFilter.length === 1 ? resolveUiFilterSlug(domainFilter[0]) : 'all',
  );

  // Simple default view: the table shows NE average, White and ONE comparison group. Computation
  // (IoD, domain scores, disparity panel) still uses every race in activeRaces, so those numbers
  // do not change when the display narrows.
  const [visibleRaces, setVisibleRaces] = useState<string[]>(() => {
    const fromUrl = races.map(r => RACE_ALIASES[r] ?? r).filter(Boolean);
    return fromUrl.length > 0 ? fromUrl : ['all', 'white', 'black'];
  });
  const [compareRace, setCompareRace] = useState<string>(() => {
    const fromUrl = races.map(r => RACE_ALIASES[r] ?? r).filter(r => r && r !== 'all' && r !== 'white' && isComparisonGroup(r));
    return fromUrl[0] ?? 'black';
  });
  // The race groups the pivot and the comparison pair are computed from. Derived, not stored (RES-2): it used to be a
  // useState seeded once from the URL's races with no setter call anywhere, so a `races=black,white` link left the
  // NE State Avg ('all') rows out of the pivot for good, and the race chips and the Compare menu (which write
  // visibleRaces / compareRace) never reached the data. Now: no races param -> every canonical group (R2/R3);
  // with one -> the URL's groups plus the NE State Avg reference ('all'), the focal group the Compare menu shows, and any
  // group the reader turns on.
  const racesKey = races.join(',');
  const activeRaces = useMemo<string[]>(() => {
    const fromUrl = races.map(r => RACE_ALIASES[r] ?? r).filter(Boolean);
    if (fromUrl.length === 0) return [...CANONICAL_RACE_ORDER];
    return Array.from(new Set(['all', ...fromUrl, ...visibleRaces, compareRace]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [racesKey, visibleRaces, compareRace]);
  const [disparityOpen, setDisparityOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('rateRatio');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [searchText, setSearchText] = useState('');
  /** R5: tracks which indicator row the user clicked — drives the county choropleth */
  const [mapIndicatorId, setMapIndicatorId] = useState<string | null>(null);

  useEffect(() => {
    if (!geo || !geoKnown) {
      setAllGeoRowsPool([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    // Resolve BOTH sides through resolveUiFilterSlug before comparing. search-sidebar.tsx's
    // CATEGORIES list sends two legacy alias keys as the raw filter value — 'housing' (for its
    // "Housing & Infrastructure" checkbox) and 'civic' (for "Civic Engagement") — which
    // UI_FILTER_ALIAS_REVERSE maps UP to 'housing_infrastructure' / 'civic_engagement'. Every
    // ALL_DATA_FILES entry tagged 'housing', 'infrastructure', 'housing_infrastructure', 'civic'
    // or 'civic_engagement' resolves to one of those two canonical forms too, so comparing the
    // raw (unresolved) domainFilter value against the resolved file tag never matched — those
    // two checkboxes always returned zero files, hence "No data found" for any county that in
    // fact has Housing or Civic Engagement data. Resolving domainFilter here as well fixes this
    // without touching the 11 domains whose checkbox slug already equals its canonical form.
    const resolvedDomainFilter = domainFilter.map(resolveUiFilterSlug);
    const fileEntries = ALL_DATA_FILES.filter(f => !f.shard);
    // Authoritative indicator metadata (unit, comparable-across-races, domain); inference stays the fallback.
    const registryPromise: Promise<Registry | null> = loadIndicatorRegistry().catch(() => null);
    // A row's domain is its registry domain; the tag of the file or shard that carried it is only the fallback
    // for an id the registry does not know.
    const rowDomain = (reg: Registry | null, r: { indicator_id?: string; measure?: string; domain?: string }): string =>
      normalizeDomainSlug(reg?.get(r.indicator_id ?? '', r.measure)?.domain ?? r.domain);
    // Files named for the requested domain, plus (once the registry is loaded) every file that holds an
    // indicator the registry puts in that domain, so a file tagged under an older domain name is still fetched.
    const selectFiles = (reg: Registry | null): FileEntry[] => {
      if (domainFilter.length === 0) return fileEntries.filter(f => f.domain !== 'demographics');
      const viaRegistry = reg ? filesHoldingDomains(reg, resolvedDomainFilter, resolveUiFilterSlug) : null;
      return fileEntries.filter(f =>
        resolvedDomainFilter.includes(resolveUiFilterSlug(f.domain)) || f.domain === 'zcta' || f.domain === 'all' ||
        !!viaRegistry?.has(f.url.replace(/^\/data\//, '')));
    };

    // react-best-practices: Promise.all — no sequential waterfall
    // Support city searches: geos = set of ZCTA/county IDs for one city
    const geoSet = geos && geos.length > 0 ? new Set(geos) : null;

    // BUG-2: resolve county name URLs (e.g. "Douglas County") to FIPS via NE_COUNTY_FIPS
    const geoLowerForResolve = geo.toLowerCase();
    let countyFipsFromName: string | null = null;
    for (const [fips, name] of Object.entries(NE_COUNTY_FIPS)) {
      const nameLow = name.toLowerCase();
      if (
        nameLow === geoLowerForResolve ||
        nameLow + ' county' === geoLowerForResolve ||
        nameLow + ' county, nebraska' === geoLowerForResolve ||
        nameLow + ' county, ne' === geoLowerForResolve
      ) {
        countyFipsFromName = fips;
        break;
      }
    }
    // STAT-BUG-3: load HP2030 benchmarks alongside indicator data
    const hp2030Promise: Promise<Record<string, HP2030Row>> = fetchData('/data/hp2030_benchmarks.json')
      .then(r => r.json())
      .then((raw: Record<string, unknown>) => {
        const { _meta: _, ...rest } = raw as Record<string, HP2030Row | unknown>;
        return rest as Record<string, HP2030Row>;
      })
      .catch(() => ({} as Record<string, HP2030Row>));

    // The geography test below is a pure function of four row fields, and a file repeats the same
    // geography on thousands of rows (one per indicator x year x race). Evaluating it per distinct
    // geography instead of per row is what keeps the page responsive: measured in real Chrome, the
    // per-row version blocked the main thread for 70 seconds in 72 long tasks on Douglas County.
    const geoMemo = (compute: (r: RawRow) => boolean) => {
      const cache = new Map<string, boolean>();
      return (r: RawRow): boolean => {
        const key = `${r.geo_code_long}|${r.geography_id ?? r.geo_id}|${r.geography_name}|${r.geo_type ?? r.geography_level}`;
        let hit = cache.get(key);
        if (hit === undefined) { hit = compute(r); cache.set(key, hit); }
        return hit;
      };
    };

    // Skip data files that cannot contain the selected place. public/data/results_file_geo_index.json
    // (scripts/build-results-file-index.mjs) lists, per file, the 5-character id suffixes it holds, whether it
    // has any statewide row, and its lower-cased name tokens. Missing index, an unlisted file, or a search kind
    // the index does not cover (tracts, county-name URLs, multi-geography city searches) means "fetch it", so a
    // stale index can only load more, never drop rows.
    type FileGeoEntry = { ids: string[]; state: boolean; names: string[] };
    const geoLowerForIndex = geo.toLowerCase();
    // a twin place ("City:Archer CDP" beside "City:Archer", lib/place-aliases.json) is the same place: a legacy file that spells it the other
    // way still holds this search's rows, so the file index and the row filter below accept every spelling in the group
    const geoAliasIds = placeAliasGroup(geo);
    const geoAliasLowers = geoAliasIds.map(g => g.replace(/^city:/i, '').toLowerCase());
    const indexKind: 'fips' | 'state' | 'name' | null = geoSet
      ? null
      : /^\d{5}$/.test(geo) ? 'fips'
      : geo.toUpperCase() === 'NE' ? 'state'
      : /[A-Za-z]/.test(geo) ? 'name'
      : null;
    const fileIndexPromise: Promise<{ files: Record<string, FileGeoEntry | string[]> } | null> =
      indexKind
        ? fetchData('/data/results_file_geo_index.json').then(r => r.json()).catch(() => null)
        : Promise.resolve(null);
    // Entries flagged `shard` hold their rows in per-geography shards: one small file per place instead of every
    // per-year source file. Fetch the one shard this search needs (a missing shard means no extra rows), decode it
    // and run its rows through the same mapRaw path; every row already belongs to the geography, so no geo test.
    const loadShardV1 = (): Promise<ExtIndicatorRow[]> =>
      !geoSet && ALL_DATA_FILES.some(f => f.shard)
        ? (async () => {
            const candidates = shardCandidates(geo, geoType, countyFipsFromName, f => f in NE_COUNTY_FIPS);
            if (candidates.length === 0) return [];
            const shardIndex: { levels?: Record<string, Record<string, unknown>>; partsLevels?: string[] } | null =
              await fetchData('/data/geo_shards/index.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
            const target = shardIndex?.levels
              ? candidates.find(c => shardIndex.levels?.[c.level] && c.id in (shardIndex.levels[c.level] as object))
              : candidates[0];
            if (!target) return [];
            const url = shardUrl(target.level, target.id);
            const reg = await registryPromise;
            // Any level: the core shard plus only the overflow parts of the domains asked for, when the level has a parts manifest
            // (lib/geo-shard.ts loadGeoRowsDetailed; no manifest = one file, as before). A part that fails to load is reported, never treated as an empty result.
            // A geography with no shard at all (404) or an unreadable core means no extra rows, as it always has.
            let decoded: DecodedRow[];
            try {
              const sr = await loadGeoRowsDetailed(fetchData as unknown as ShardFetcher, target.level, target.id, { allowMissingCore: true, skipManifest: Array.isArray(shardIndex?.partsLevels) && !shardIndex.partsLevels.includes(target.level), ...(domainFilter.length ? { domains: resolvedDomainFilter } : {}) });
              decoded = sr.rows;
              setStatePartsUnavailable(sr.unavailable);
              setPartsLevel(target.level);
            } catch { return []; }
            return decoded
              .filter(r => !isNonComparableCountMeasure(r.measure))
              .filter(r => domainFilter.length === 0 || resolvedDomainFilter.includes(resolveUiFilterSlug(rowDomain(reg, r))))
              .map(r => {
                const mapped = mapRaw(r as unknown as RawRow, rowDomain(reg, r));
                mapped._source = url;
                mapped._srcFile = (r as { source_file?: string }).source_file;
                return mapped;
              });
          })().catch(() => [] as ExtIndicatorRow[])
        : Promise.resolve([] as ExtIndicatorRow[]);
    // Flag OFF (default): exactly as before, the v1 shard fetch starts here. Flag ON: it is started only if the v2 path cannot serve.
    const shardPromise = SHARD_V2_ENABLED ? undefined : loadShardV1();
    // R3 / ADR-006 (NEXT_PUBLIC_SHARD_V2=1, default OFF): ONE content-hashed v2 shard holds this geography's rows from the sharded
    // sources AND from the legacy files above, so those files are not fetched whole. null = the v2 tree cannot serve this search
    // (not listed, fetch failed, unknown version) and everything below runs as it always did. Multi-geography city searches
    // (geoSet) always take the old path. Legacy rows keep their own source url as `_source` and the domain their entry gave mapRaw.
    const v2Promise: Promise<ExtIndicatorRow[] | null> =
      SHARD_V2_ENABLED && !geoSet
        ? loadShardV2Rows(fetchData, shardCandidates(geo, geoType, countyFipsFromName, f => f in NE_COUNTY_FIPS))
            .then(async res => {
              if (!res) return null;
              const reg = await registryPromise;
              const legacyUrls = new Set(fileEntries.map(f => f.url));
              const wantedLegacy = new Set(selectFiles(reg).map(f => f.url));
              const v1Url = shardUrl(res.level, res.id);
              const v2Out: ExtIndicatorRow[] = [];
              for (const r of res.rows) {
                const sf = r.source_file ?? '';
                const isLegacy = legacyUrls.has(sf);
                if (isLegacy && !wantedLegacy.has(sf)) continue;
                if (isNonComparableCountMeasure(r.measure)) continue;
                if (!isLegacy && domainFilter.length > 0 && !resolvedDomainFilter.includes(resolveUiFilterSlug(rowDomain(reg, r)))) continue;
                const mapped = mapRaw(r as unknown as RawRow, isLegacy ? (r.domain ?? '') : rowDomain(reg, r));
                mapped._source = isLegacy ? sf : v1Url;
                mapped._srcFile = sf || undefined;
                v2Out.push(mapped);
              }
              return v2Out;
            })
            .catch(() => null)
        : Promise.resolve(null);
    Promise.all([fileIndexPromise, v2Promise, registryPromise]).then(([fileIndex, v2Rows, regForFiles]) => {
      const filesForGeo = v2Rows ? [] : selectFiles(regForFiles).filter(f => {
        const entry = fileIndex?.files?.[f.url];
        if (!entry || !indexKind) return true;
        if (Array.isArray(entry)) return indexKind !== 'fips' || entry.includes(geo); // legacy ids-only format
        if (indexKind === 'fips') return entry.ids.includes(geo);
        if (indexKind === 'state') return entry.state;
        // a name that is also a county ("Lincoln", "Douglas County") additionally matches that county's FIPS
        return entry.names.some(t => t.endsWith(geoLowerForIndex) || geoAliasLowers.some(a => t.endsWith(a))) || (!!countyFipsFromName && entry.ids.includes(countyFipsFromName));
      });
      return Promise.all([
      hp2030Promise,
      registryPromise,
      ...filesForGeo.map(entry =>
        fetchData(entry.url)
          .then(r => r.json() as Promise<RawRow[]>)
          .then(data =>
            data
              .filter(geoMemo(r => {
                // String(...) coercion added 2026-12-18 (full-access audit Bug 2): JSON isn't
                // type-checked against RawRow's declared `string` field types at runtime --
                // geo_indicators_civic_allrace.json's 5 rows ship geo_code_long as a JSON NUMBER
                // (31), not "31" (same violation lib/canonical/geography.ts's resolveGeo() already
                // had to guard against for a different file, via this identical String(...) fix).
                // Without it, gcl/gid were a number here, and canonicalNormalizeGeoId(gcl, gclLevel)
                // below calls .slice() on it -- "e.slice is not a function" -- which threw out of
                // this .filter() callback and aborted the WHOLE array for this file, silently
                // dropping all 5 civic_allrace rows (not just the bad one) from every search that
                // included this file, any geography, not only the Statewide one that happened to
                // surface it live. Confirmed via live runtime instrumentation, not a guess.
                const gcl = String(r.geo_code_long ?? '');
                // geo_city_data.json uses geo_id (not geography_id); fall back so CITY-FIX regex matches
                const gid = String(r.geography_id ?? r.geo_id ?? '');
                const gname = (r.geography_name ?? '').toLowerCase();
                const geoLower = geo.toLowerCase();
                // 2026-12-16: level-aware decode of gcl for this comparison only — the plain
                // normalizeGeoCode(gcl) below blanket-slices to the last 5 chars, which is wrong
                // for place-level composite codes (7-digit Census Place FIPS, e.g. "3128000" for
                // Lincoln City truncated to "28000"); see the geography_id fix above for the
                // confirmed scope (11 ALL_DATA_FILES entries). gcl.endsWith(geo) two lines below
                // already matches a correctly-formed place search; this additionally covers a
                // differently-padded search term by decoding gcl to its real canonical id first.
                const gclLevel = classifyGeoLevel(r.geo_type ?? r.geography_level ?? '');
                const normalizedGcl = gclLevel ? canonicalNormalizeGeoId(gcl, gclLevel) : normalizeGeoCode(gcl);
                if (geoSet) {
                  return geoSet.has(gcl) || geoSet.has(gid) ||
                    [...geoSet].some(g => gcl.endsWith(g) || gid.endsWith(g));
                }
                return gcl === geo || gcl.endsWith(geo) ||
                  gid === geo || gid.endsWith(geo) || geoAliasIds.includes(gid) ||
                  normalizedGcl === normalizeGeoCode(geo) ||
                  // 2026-12-17: this fallback used to compare normalizeGeoCode(gid) ===
                  // normalizeGeoCode(geo) -- the plain, level-UNAWARE blanket ".slice(-5)".
                  // For an 11-digit census tract id that slice keeps only the trailing 6-digit
                  // tract number, dropping the 5-digit county FIPS prefix entirely -- so two
                  // different counties' tracts sharing the same tract number (e.g. Adams
                  // County's "31001965400" and Platte County's "31141965400", both tract
                  // "965400") compared equal. Confirmed live: searching geo=31001965400
                  // (Adams Co.) returned Platte County's total population (5,361) and economics
                  // figures ($73,223 median income) instead of Adams County's own
                  // (4,509 / $97,868, geo_indicators_tract.json) -- a different geography's data
                  // silently substituted, not a suppression or a false "no data" bug. Now
                  // level-aware like the normalizedGcl comparison above: canonicalNormalizeGeoId
                  // leaves an 11-digit tract id unchanged (county + tract together), so this
                  // only matches the exact same tract -- falls back to the old blanket slice
                  // only when the level is unrecognized, so every other geography type (county,
                  // ZCTA, state, etc.) keeps its prior matching behavior unchanged.
                  (gid && (gclLevel
                    ? canonicalNormalizeGeoId(gid, gclLevel) === canonicalNormalizeGeoId(geo, gclLevel)
                    : normalizeGeoCode(gid) === normalizeGeoCode(geo))) ||
                  (gname.length > 0 && (gname === geoLower || gname.startsWith(geoLower + ','))) ||
                  // CITY-FIX: 'city_lincoln' in URL maps to 'City:Lincoln' in geo_city_data.json geo_id
                  (gid && gid.replace(/[\s:]+/g, '_').toLowerCase() === geo.toLowerCase()) ||
                  // BUG-2: county name URL → FIPS match (e.g. "Douglas County" → "31055")
                  !!(countyFipsFromName && (normalizedGcl === countyFipsFromName || gcl.endsWith(countyFipsFromName))) ||
                  // 2026-12-17 (pipeline-audit's DEM003 "doesn't render statewide" report):
                  // search-sidebar.tsx hardcodes geo="NE" for every Statewide search, but a direct
                  // sweep of every wired file found 34 of them (~3,539 state-level rows total --
                  // demographics, economics, health, education, criminal/social justice, civic,
                  // workforce) identify Nebraska's one state row only by its bare FIPS code ("31"),
                  // with no "NE"/"Nebraska" string anywhere on the row (no geography_id,
                  // geography_name, or geo_code_long spelling it out) -- so none of this filter's
                  // other geo==="NE"/gname==="nebraska"-style comparisons above ever matched them.
                  // Confirmed live: DEM003's state row (geo_type:"state", geo_id:"31",
                  // geo_code_long:"31") never surfaced for Statewide, and this pattern repeats
                  // across the other 33 files -- not just DEM003. NE's state FIPS is 31, a fixed,
                  // unambiguous fact (not a guess), so this only adds the one match
                  // search-sidebar.tsx's hardcoded "NE" is meant to reach; it can't misfire onto
                  // another state's data, and every other geography type's matching is untouched.
                  (geo.toUpperCase() === 'NE' && gclLevel === 'state' && (normalizedGcl === '31' || gid === '31'));
              }))
              // Drop raw count/universe/sample-size-denominator rows before they ever reach
              // mapRaw()/inferUnit()/pivotRows() — see isNonComparableCountMeasure() above.
              .filter(r => !isNonComparableCountMeasure(r.measure))
              // 2026-12-18: per-entry duplicate-indicator exclusion — see excludeIndicatorIds on
              // geo_indicators_other.json's ALL_DATA_FILES entry above for why.
              .filter(r => !entry.excludeIndicatorIds?.has(r.indicator_id ?? ''))
              // 2026-12-19: per-row exclusion — see excludeRow's comment on FileEntry above.
              // geo_indicators_economics__full_coverage.json's entry uses it because its Native
              // American/People of Color rows have no counterpart in the canonical file (so
              // excludeIndicatorIds alone would have discarded real data); geo_indicators_
              // workforce.json's entry uses it for nea_employment_20220725's unique county rows.
              .filter(r => !entry.excludeRow?.(r))
              // 2026-12-18 (data-source selector): tag every row with the file it came from, so
              // the dedup step below can tell a genuine cross-file collision (two different
              // files disagreeing on a value) apart from a same-file duplicate-key row -- only
              // the former gets a source choice; the latter keeps its pre-existing behavior
              // unchanged (first-seen wins, silently).
              .map(r => {
                // mapRaw returns a fresh object, so tagging it in place avoids a per-row spread copy
                const mapped = mapRaw(r, entry.domainFn ? entry.domainFn(r) : entry.domain);
                mapped._source = entry.url;
                mapped._srcFile = entry.url;
                return mapped;
              }),
          )
          .catch(() => [] as ExtIndicatorRow[]),
      ),
      v2Rows ?? shardPromise ?? loadShardV1(),
      ]);
    }).then(async ([hp2030, registry, ...rowArrays]) => {
      setHp2030Data(hp2030 as Record<string, HP2030Row>);
      const flatRows = (rowArrays as ExtIndicatorRow[][]).flat();
      const reg = registry as Registry | null;
      // STAT-BUG-2: enrich Black rows with computed Cohen's d (after the registry sets units, which are part of its grouping key)
      // (a superseded id's cell is dropped where its keeper already has the same cell)
      const enriched = enrichCohensD(reg ? dropSupersededCells(applyIndicatorRegistry(flatRows, reg)) : flatRows);
      // Hand the main thread back between the big synchronous phases so input and paint are never
      // blocked for one long task (a statewide load holds ~100k+ rows).
      await yieldToMain();
      // LOC-6: deduplicate by (metric, geography_id, year, race_group, measure) to prevent
      // duplicate rows from the same indicator appearing in multiple data files — uses
      // metricKey() rather than the raw indicator_id so the same metric under two id spellings
      // (same year) is recognized as one data point, not two.
      //
      // BUG (found 2026-12-17, City+Social Justice domain always "No data found"): this key
      // was missing `domain`, so two genuinely DIFFERENT indicators that merely share a generic
      // metricKey() suffix got silently merged into one. Confirmed live: geo_city_data.json
      // carries both `indicator_id: "poverty_rate", domain: "social_justice"` (All=12.49% for
      // Omaha) and `indicator_id: "acs5_2022.poverty_rate", domain: "economics"` (All=11.01% for
      // Omaha) -- two distinct real ACS poverty estimates, not two spellings of the same one
      // (their values differ by ~1.5pts, consistently across every race group). metricKey()
      // strips the "acs5_2022." prefix, so both collapse to the same "poverty_rate" metric, and
      // since neither row has a `measure` field, the key's other segments were identical too --
      // the dedup Set kept whichever came first, which was always the economics-tagged row,
      // silently discarding every social_justice-tagged duplicate in this file. The result:
      // selecting the Social Justice domain for any city found zero rows (this was its only
      // social_justice contribution for most cities) and always rendered "No data found for
      // City:X", even though live JSON for the location was present and loaded successfully.
      // Adding `domain` to the key (same RES-4-style pattern already used for `unit`, elsewhere
      // in this file, to stop a different kind of same-metric false collision) keeps the
      // intended cross-file dedup for a single indicator consistently tagged the same domain in
      // every file, while no longer merging two indicators that only an incidental ID suffix
      // made look alike.
      // 2026-12-18 (data-source selector, per the full-access audit's 74-group cross-file
      // collision list): bucket by the same key as before, but instead of a Set that silently
      // keeps only the first row per key, collect every row in a Map so a genuine cross-file
      // collision (2+ DISTINCT source files contributing to the same key) can be told apart from
      // a same-file duplicate-key row. Same-file duplicates keep the exact prior behavior --
      // first-seen silently wins, no tagging, no selector -- that's the separate, still-open
      // within-file-duplicate problem (112,272 rows, reported separately), not this fix's scope.
      const buckets = new Map<string, ExtIndicatorRow[]>();
      for (const row of enriched) {
        const k = `${metricKey(row.indicator_id)}|${row.geography_id}|${row.year}|${row.race_group}|${row.measure ?? ''}|${row.domain}`;
        let bucket = buckets.get(k);
        if (!bucket) { bucket = []; buckets.set(k, bucket); }
        bucket.push(row);
      }
      const pooled: ExtIndicatorRow[] = [];
      for (const bucket of buckets.values()) {
        if (bucket.length === 1) { pooled.push(bucket[0]); continue; }
        const bySource = new Map<string, ExtIndicatorRow>();
        for (const r of bucket) {
          const src = r._source ?? '';
          if (!bySource.has(src)) bySource.set(src, r); // first row seen per source wins (same-source dup behavior, unchanged)
        }
        if (bySource.size === 1) {
          // 2026-12-18 (pipeline-audit's grade-level restore, commit 1f081fa): geo_indicators_
          // demographics_part2/3.json's nea_demographics_enrollment_2025 rows that collide here
          // are no longer a data-quality duplicate -- grade_code (PK/K/01-12) is now a real field
          // that was previously dropped at export time (see Round 8's root-cause writeup), so a
          // same-building/year/race/measure bucket of 2+ rows here means "N real grades' worth of
          // enrollment at this one building," not "the same fact repeated." Each value is a raw,
          // summable headcount (confirmed against the restored data: CEDAR CATHOLIC HIGH SCHOOL's
          // White Female grades 07-12 are 10,10,6,13,6,12, summing to the building's real total),
          // so summing them reconstructs the building-level total the old district-level number
          // was approximating -- first-seen-wins would otherwise silently show just one arbitrary
          // grade's count instead. Every OTHER same-file duplicate (the separate, still-open
          // within-file-duplicate problem for every other indicator) keeps the exact prior
          // behavior: first-seen silently wins, unchanged.
          if (bucket[0].indicator_id === 'nea_demographics_enrollment_2025') {
            const vals = bucket.map(r => r.value).filter((v): v is number => v != null);
            const summed = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) : null;
            pooled.push({ ...bucket[0], value: summed });
          } else {
            pooled.push(bucket[0]);
          }
          continue;
        }
        // Genuine cross-file collision: keep the default (first-encountered) row as the displayed
        // value, but also retain every alternate source's full row (not just its name) so the
        // selector below can actually swap in a different source's value, not just relabel the
        // default one -- default output is byte-identical to the old Set-based dedup's result
        // when the user hasn't picked a source yet.
        const altRowsBySource: Record<string, ExtIndicatorRow> = {};
        for (const [src, r] of bySource) altRowsBySource[src] = r;
        pooled.push({ ...bucket[0], _altSources: [...bySource.keys()], _altRowsBySource: altRowsBySource });
      }
      // 2026-12-18 (missing NE State Avg baseline, Social Services & Criminal Justice domains):
      // every file wired for these two domains (geo_indicators_social_services_allrace.json;
      // geo_indicators_criminal_justice.json, geo_indicators_social_justice_jj2025.json,
      // geo_indicators_social_justice_r1_allrace.json for Criminal Justice) never carries a
      // race_group that maps to 'all' -- confirmed by reading every distinct raceth_label/
      // race_label these files actually use (White NH/Black/Hispanic/Asian NH/AIAN NH/NHPI NH/
      // Multiracial NH/Asian American/Pacific Islander for Social Services; same shape for
      // Criminal Justice) -- no "Total"/"All races"/state-average row exists anywhere in them.
      // pivotRows()'s raceB='all' default is the reference every Rate Ratio/PAR%/IoD/Equity Gap
      // computation needs, so every single indicator from these files showed NE State Avg "--"
      // and every disparity metric "N/A", even though the real per-race values and disparities
      // are large and real (e.g. Housing Instability: White 0.29 vs Black 0.70).
      //
      // Considered population-weighting this (Rate_overall = sum(Rate_race * PopShare_race) is
      // the textbook-correct identity when a measure's denominator is each race's own total
      // population, true for most "X Rate by Race" indicators) and tried reusing
      // computePopulationShareByRace() for it -- checked empirically, not just by caution: its
      // only two data sources, 'population.race_share_2023' and 'acs_total_population', exist
      // ONLY at the Nebraska-statewide geography_id ("NE") in every wired file (confirmed by
      // reading canonical_extended_allrace.json and geo_indicators_acs_allrace_county.json
      // directly), so for any COUNTY or CITY search -- the exact cases this fix exists for, e.g.
      // Lancaster County's Criminal Justice indicators -- the existing geo-matching filter
      // upstream already excludes those statewide-only rows before they ever reach this point,
      // meaning population-weighting would silently produce NO baseline at all for county/city
      // searches and leave this fix not actually working for its own motivating case. An
      // unweighted mean has no such geography dependency (it only needs the per-race VALUES
      // already in this same bucket), so it's not a cautious fallback -- it's the only one of
      // the two that is actually usable where this bug was reported. Scoped narrowly to these
      // two domains (not a blanket behavior change for every domain), excludes absolute-count/
      // growth-rate measures (summing/averaging those into a "state average percentage" wouldn't
      // be meaningful the same way), requires at least 2 real race values to call it an
      // "average," and is tagged `_syntheticStateAvg: true` so this is never mistaken for a
      // value that came from the source file.
      const SYNTHETIC_STATE_AVG_DOMAINS = new Set(['social_services', 'criminal_justice']);
      const PRIMARY_RACE_GROUPS = new Set(['white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial']);
      const synthBucketKey = (row: ExtIndicatorRow) =>
        `${metricKey(row.indicator_id)}|${row.geography_id}|${row.year}|${row.measure ?? ''}|${row.domain}`;
      const hasRealAll = new Set<string>();
      for (const row of pooled) {
        if (row.race_group === 'all') hasRealAll.add(synthBucketKey(row));
      }
      const toAverage = new Map<string, ExtIndicatorRow[]>();
      for (const row of pooled) {
        if (!SYNTHETIC_STATE_AVG_DOMAINS.has(row.domain)) continue;
        if (!PRIMARY_RACE_GROUPS.has(row.race_group ?? '')) continue;
        if (row.value == null || row.suppressed) continue;
        if (isAbsoluteCountMeasure(row.measure, row.indicator_id) || row._notComparable || isGrowthRateMeasure(row.measure)) continue;
        // the registry says this indicator has no all-race total, so a mean of its group rates would be invented
        if (reg?.get(row.indicator_id, row.measure)?.baseline === 'none') continue;
        const k = synthBucketKey(row);
        if (hasRealAll.has(k)) continue;
        let bucket = toAverage.get(k);
        if (!bucket) { bucket = []; toAverage.set(k, bucket); }
        bucket.push(row);
      }
      for (const bucket of toAverage.values()) {
        if (bucket.length < 2) continue; // need at least 2 real race values to call it an "average"
        // mapRaw() guarantees `value` is null or a finite number (string values are parseFloat'd
        // and NaN results nulled out there) by the time rows reach this pool, and the `value ==
        // null` filter above already excluded nulls -- bucket[*].value is safely numeric here.
        const mean = bucket.reduce((s, r) => s + (r.value as number), 0) / bucket.length;
        pooled.push({ ...bucket[0], race_group: 'all', value: mean, suppressed: false, _syntheticStateAvg: true });
      }
      await yieldToMain();
      setAllGeoRowsPool(pooled);
      setLoading(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo, geoKnown, geos?.join(','), domainKey]);

  // 2026-12-18 (data-source selector): resolve each cross-file collision in the pool to the
  // user's preferred source (falling back to the default/first-seen row when no preference is
  // set, so this is a no-op until the user actually picks something). Cheap -- no network
  // refetch -- so switching a source in the UI re-renders instantly. `allGeoRows` keeps its old
  // name/shape so every downstream consumer (rows, gapScore, populationShareByRace, etc.) below
  // is unaffected.
  const allGeoRows = useMemo(() => {
    if (Object.keys(sourcePreferences).length === 0) return allGeoRowsPool;
    return allGeoRowsPool.map(row => {
      if (!row._altSources || row._altSources.length < 2 || !row._altRowsBySource) return row;
      const mk = metricKey(row.indicator_id);
      const preferred = sourcePreferences[mk];
      if (!preferred) return row; // no preference recorded for this metric -- keep the default row
      const altRow = row._altRowsBySource[preferred];
      if (!altRow) return row; // preference doesn't match any source actually available for this row
      // Swap in the chosen source's full row (its real value/suppressed/measure/etc.), while
      // keeping the alt-source bookkeeping so the selector control stays visible and correct.
      return { ...altRow, _altSources: row._altSources, _altRowsBySource: row._altRowsBySource };
    });
  }, [allGeoRowsPool, sourcePreferences]);

  // BUG-R2: translate URL geoType slugs to data geography_level values
  const normalizedGeoType = geoType ? (GEO_TYPE_MAP[geoType] ?? geoType) : '';

  const rows = useMemo(
    () => {
      // Same asymmetric-alias bug as the fetch-level filter above — resolve domainFilter's
      // own values through resolveUiFilterSlug too, so 'housing'/'civic' match rows whose
      // resolved domain is 'housing_infrastructure'/'civic_engagement'.
      const resolvedDomainFilter = domainFilter.map(resolveUiFilterSlug);
      return allGeoRows.filter(r => {
        const domainOk =
          domainFilter.length === 0 || resolvedDomainFilter.includes(resolveUiFilterSlug(r.domain));
        // BUG-GEOTYPE-1 + BUG-MAP-2: normalize both sides so numeric codes and
        // slug case mismatches ('zcta' vs 'ZCTA') both match correctly
        const geoTypeOk =
          !normalizedGeoType ||
          normalizeGeoType(r.geography_level ?? '') === normalizeGeoType(geoType);
        return domainOk && geoTypeOk;
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allGeoRows, domainKey, normalizedGeoType],
  );

  // Derive comparison race pair from active race selector (needed for gap score and pivotRows).
  // Reference (raceB): prefer NE State Average ('all') per user requirement; fall back to 'white'.
  // Focal (raceA): first non-reference, non-NE-State-Average race; default to 'black'.
  //
  // BUG (found 2026-12-17, pipeline-audit's "Working Poor stuck at 2000" report): with no
  // `races` URL param -- the default, un-filtered state every /results visit from Search lands
  // in -- activeRaces is [...CANONICAL_RACE_ORDER], whose second entry (right after 'all') is
  // 'white'. The old `.find(r => r !== raceB && r !== 'all')` therefore resolved raceA to
  // 'white' on every default page load, contradicting this comment's own documented intent
  // ("default to 'black'") and silently making the whole table's Rate Ratio column, its default
  // sort, its bolded focal-race column, the equity-gap-score calc, and the small-population
  // warning all reflect White-vs-NE-Average instead of Black-vs-NE-Average. Confirmed live on
  // Douglas County: the main table showed Unemployment/1990 at a mild "1.21x Low" (White's own
  // ratio) while the separate, raceA-independent Disparity Metrics panel correctly showed
  // Black's real 5.03x Critical for the same row -- and the page displayed a "small white
  // population" suppression banner for Omaha/Douglas County, Nebraska's largest and most
  // diverse county, which only makes sense if raceA had been misresolved to 'white'. This also
  // explains the reported symptom: indicators like "Working Poor" have much smaller White-vs-
  // average gaps than Black-vs-average gaps, so they never reached the top of the default
  // (unfiltered) Rate-Ratio-sorted table -- not because 2022's data was missing (it reaches
  // pivotRows and displays correctly once searched/filtered), but because the column being
  // sorted on was the wrong race's ratio. Excluding 'white' from the candidate search below
  // restores the documented 'black' default whenever Black is present in activeRaces (true for
  // every default, no-races-param visit), while leaving an explicit race selection (e.g. the
  // user deselects Black) free to fall through to the next active non-white race, or 'black'.
  const raceB = activeRaces.includes('all') ? 'all'
    : activeRaces.includes('white') ? 'white'
    : (activeRaces.find(r => r !== activeRaces[0]) ?? 'white');
  // The groups this place has a value for (R3: 'all' = NE State Avg first, then alphabetical).
  const availableRaces = useMemo(() => {
    const seen = new Set<string>();
    for (const r of rows) {
      // R3: include 'all' (NE State Avg); exclude only internal 'overall'/'total' aggregates
      // P2-03: also skip race groups where all values are null (suppressed at ZCTA level)
      // R12: only include slugs with known display labels (deduplicate; exclude raw numeric codes)
      if (r.race_group && r.race_group !== 'overall' && r.race_group !== 'total' && r.value != null
          && isKnownRace(r.race_group)) {
        seen.add(r.race_group);
      }
    }
    const arr = [...seen].sort();
    const allIdx = arr.indexOf('all');
    if (allIdx > 0) { arr.splice(allIdx, 1); arr.unshift('all'); }
    return arr;
  }, [rows]);

  // The Compare menu's group, always one this place has data for (the pick can be a group a different place had: the
  // menu then showed its first option while every panel still used the stale pick).
  const raceA = resolveFocalGroup(compareRace, availableRaces);
  // What every panel draws: the ticked chips with data here, plus the Compare group (lib/results-groups.ts).
  const shownRaces = shownGroups(visibleRaces, raceA, availableRaces);

  const gapScore = useMemo(() => computeEquityGapScoreFromRows(allGeoRows, 'neutral', hp2030Data, raceA, raceB), [allGeoRows, hp2030Data, raceA, raceB]);

  // Real population-share-by-race for this geography, for Levin's PAR% formula — null when
  // no such data exists for this geography level, in which case PAR% is omitted rather than
  // shown with the wrong (Excess Fraction) formula. See computePopulationShareByRace() above.
  const populationShareByRace = useMemo(() => computePopulationShareByRace(allGeoRows), [allGeoRows]);

  // R4: REI-NE Score derived from local gapScore (static JSON — no external API)

  // FINDING-COV-1: detect race groups that have data rows but all values are suppressed/null.
  // Excludes 'all' (NE State Avg) and aggregate slugs that should never appear as a suppressed chip.
  const suppressedRaces = useMemo(() => {
    const hasData = new Set<string>();
    const hasValue = new Set<string>();
    for (const r of rows) {
      if (
        r.race_group &&
        r.race_group !== 'overall' &&
        r.race_group !== 'total' &&
        r.race_group !== 'all' &&
        isKnownRace(r.race_group)
      ) {
        hasData.add(r.race_group);
        if (r.value != null) hasValue.add(r.race_group);
      }
    }
    return new Set([...hasData].filter(rg => !hasValue.has(rg)));
  }, [rows]);



  /** Issue 3: flag geographies with very small raceA populations */
  const smallPopWarning = useMemo(() => {
    if (allGeoRows.length === 0) return false;
    const raceARows = allGeoRows.filter(r => r.race_group === raceA);
    if (raceARows.length === 0) return false;

    // BUG-RN7: At ZIP/ZCTA level, ACS sample sizes are inherently small for minority
    // subgroups. Trigger a reliability warning when:
    //   - geo looks like a 5-digit ZIP (all ZCTA geo params are bare 5-digit strings), AND
    //   - the selected race is a small-subgroup category (not Black, White, Hispanic, or Total)
    const isZcta = /^\d{5}$/.test(geo ?? '');
    const SMALL_MINORITY_RACES = new Set(['aian', 'nhpi', 'multiracial', 'multi', 'asian', 'other', 'people_of_color']);
    if (isZcta && SMALL_MINORITY_RACES.has(raceA)) return true;

    // the group's OWN population count against the place's total, same series and year (lib/results-format groupTooSmall): under 100 residents or under 2%
    const tooSmall = groupTooSmall(allGeoRows as never, raceA);
    if (tooSmall === true) return true;
    // Fallback: flag when >50% of non-trivially-sized samples are suppressed
    const suppressedCount = raceARows.filter(r => r.suppressed).length;
    return raceARows.length > 3 && suppressedCount / raceARows.length > 0.5;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allGeoRows, raceA, geo]);

  /** Fires when the selected primary race group (raceA) has very thin data coverage
   *  (fewer than 3 non-null, non-suppressed values loaded for this geography) */
  const showDataQualityWarning = useMemo(() => {
    if (allGeoRows.length === 0) return false;
    const raceARowsAll = allGeoRows.filter(r => r.race_group === raceA);
    const nonNullRaceA = raceARowsAll.filter(r => r.value != null && !r.suppressed).length;
    return nonNullRaceA < 3;
  }, [allGeoRows, raceA]);

  /** True when the selected geography is Thurston County, NE (FIPS 31173) */
  const isThurstonCounty = useMemo(
    () => !!(geo?.includes('31173') || (geos ?? []).some(g => g.includes('31173'))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [geo, geos?.join(',')],
  );

  // Pass ALL race groups to pivotRows so the IoD can use every group present.
  // BUG-RG1: when activeRaces is non-empty, filter to selected races so the
  // race group filter buttons actually change what comparison data is shown.
  const rowsForPivot = useMemo(
    () =>
      rows.filter(
        r =>
          r.race_group &&
          r.race_group !== 'overall' &&
          r.race_group !== 'total' &&
          (activeRaces.length === 0 || activeRaces.includes(r.race_group)),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, activeRaces],
  );

  // Pivot rows into comparison by selected race pair
  const pivotedAll = useMemo(
    () => pivotRows(rowsForPivot, raceA, raceB),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rowsForPivot, raceA, raceB],
  );

  /**
   * 2026-12-17: the row the choropleth map (and its "Showing map for" label) falls back to
   * before the user clicks any table row. Was computed separately (and identically) in three
   * places below -- the label text, indicatorId, and indicatorName -- with no guard against the
   * three drifting out of sync; computed once here instead, same "stop maintaining two things
   * that must agree" reasoning used elsewhere in this file. Prefers a MAP_COVERED_INDICATOR_IDS
   * match (see above) so the map shows real county data on first load instead of gray "No data"
   * for the ~455 indicators that file doesn't cover; pivotedAll is already domain-filtered, so
   * this can't pick an indicator outside the currently-selected domain tab -- when no covered
   * indicator exists in the current filter, it falls through unchanged to the prior behavior.
   */
  const defaultMapRow = useMemo(
    () =>
      pivotedAll.find(r => MAP_COVERED_INDICATOR_IDS.has(r.indicator_id)) ??
      pivotedAll.find(r => r.domain && r.domain.toLowerCase() !== 'other') ??
      pivotedAll[0],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pivotedAll],
  );

  const availableDomains = useMemo(() => {
    const seen = new Set<string>();
    // 2026-12-17: was deduping on raw r.domain, which let e.g. 'housing' and
    // 'housing_infrastructure'/'infrastructure' rows produce two separate tabs for what the
    // fetch-filter side (resolveUiFilterSlug(), used at line ~2660 above) already treats as one
    // UI-filter concept — confirmed live (Housing and Housing & Infrastructure both appearing as
    // tabs). Folding through the same function here makes the tab list agree with what domainFilter
    // actually fetches.
    for (const r of pivotedAll) seen.add(resolveUiFilterSlug(r.domain));
    // BUG-3: exclude 'all' so the hardcoded "All Domains" button is not duplicated
    return [...seen].filter(d => d !== 'all').sort();
  }, [pivotedAll]);

  // ── R4: REI-NE Domain Scores (IoD per domain) — must be before early returns ──
  const reiDomainScores = useMemo(() => {
    const byDomain = new Map<string, { iodValues: number[]; criticalCount: number; worstGroups: string[] }>();
    for (const row of pivotedAll) {
      // Same fold as availableDomains above, so "Disparity by Domain" doesn't split one UI-filter
      // domain into two cards either.
      const d = resolveUiFilterSlug(row.domain) || 'other';
      if (!byDomain.has(d)) byDomain.set(d, { iodValues: [], criticalCount: 0, worstGroups: [] });
      const bucket = byDomain.get(d)!;
      if (row.indexOfDisparity != null && !isNaN(row.indexOfDisparity)) {
        bucket.iodValues.push(row.indexOfDisparity);
      }
      if (row.gapTier === 'critical') bucket.criticalCount++;
      if (row.worstGroup && row.worstGroup !== 'all') bucket.worstGroups.push(row.worstGroup);
    }
    return [...byDomain.entries()].map(([domain, { iodValues, criticalCount, worstGroups }]) => {
      const avgIoD = iodValues.length > 0 ? iodValues.reduce((s, v) => s + v, 0) / iodValues.length : null;
      const topWorse = worstGroups.reduce((acc, g) => { acc[g] = (acc[g] ?? 0) + 1; return acc; }, {} as Record<string, number>);
      const worstGroup = Object.entries(topWorse).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      return { domain, avgIoD, criticalCount, worstGroup, nIndicators: iodValues.length };
    }).filter(d => d.nIndicators > 0).sort((a, b) => (b.avgIoD ?? 0) - (a.avgIoD ?? 0));
  }, [pivotedAll]);

  // Domain tab filter applied to pivoted rows. activeDomain is always one of availableDomains'
  // (already-folded) values -- compare against the same folded form, or clicking the merged
  // "Housing & Infrastructure" tab would only match rows whose raw domain happened to equal that
  // exact string, missing the 'housing'/'infrastructure'-tagged rows folded into it.
  const pivotFiltered = useMemo(
    () =>
      activeDomain === 'all'
        ? pivotedAll
        : pivotedAll.filter(r => resolveUiFilterSlug(r.domain) === activeDomain),
    [pivotedAll, activeDomain],
  );

  // Distinct indicators (one per indicator + measure), not data points: pivotedAll has one row per year.
  // "Indicators with data here": distinct indicator ids with at least one published (not suppressed) cell at this
  // geography. The site-wide definition (lib/data-guards.ts); the older distinctIndicatorCount below only decides
  // whether the list is long enough to need a search hint.
  const indicatorsWithDataCount = useMemo(() => indicatorsWithData(rows), [rows]);
  // Rows exist but none can be shown (Archer CDP: 4 values, every one suppressed): the copy says so instead of "0 indicators with data".
  const unpublished = useMemo(() => unpublishedSummary(rows), [rows]);
  const distinctIndicatorCount = useMemo(() => {
    const seen = new Set<string>();
    for (const r of pivotedAll) seen.add(`${metricKey(r.indicator_id)}|||${normalizeMeasureForKey(r.measure || r.indicator_id)}|||${r.domain}`);
    return seen.size;
  }, [pivotedAll]);

  const handleSort = useCallback(
    (key: SortKey) => {
      if (key === sortKey) {
        setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortKey(key);
        setSortDir('desc');
      }
    },
    [sortKey],
  );

  if (loading) return <ResultsSkeleton />;

  if (rows.length === 0) {
    // 2026-12-18 (Omaha + Health domain root-cause): rows.length===0 has two very different
    // real causes that this page used to show the identical "No data found for <geo>" message
    // for -- (1) the geography genuinely has no data anywhere (allGeoRows itself is empty), and
    // (2) the geography has real data in OTHER domains, just none in the one domain the URL
    // filtered to (confirmed live: domains=health for City:Omaha -- Omaha has 44 real indicators
    // across 7 other domains, but zero Health-domain rows in any of the 14 wired health files,
    // a genuine data-coverage gap, not a geo-matching bug). Case (2) read as if the WHOLE city
    // had no data, which is misleading and sends users to "try a different county or city" when
    // the actual, more useful fix is just picking a different domain for this same location.
    // Checked specifically against the requested domain (not just "some row exists somewhere"),
    // so a geoType mismatch -- a different, real cause of rows.length===0 -- doesn't get
    // mislabeled as a domain gap: e.g. a county geo_id searched with geoType=city would also
    // leave rows empty, but allGeoRows could still contain that county's OWN domain-matching
    // rows under a different geography_level, which should still get the generic message, not
    // "no <domain> data," since the domain itself isn't actually the empty one here.
    const resolvedRequestedDomains = domainFilter.map(resolveUiFilterSlug);
    const hasDataInRequestedDomainElsewhere =
      domainFilter.length > 0 &&
      allGeoRows.some(r => resolvedRequestedDomains.includes(resolveUiFilterSlug(r.domain)));
    const hasDataInOtherDomains = domainFilter.length > 0 && allGeoRows.length > 0 && !hasDataInRequestedDomainElsewhere;
    const geoRecognized = geoKnown;
    // the value is user text: a very long one is cut so it cannot stretch the box (React escapes it, it is never markup)
    const shownGeo = geo.length > 40 ? `${geo.slice(0, 40)}...` : geo;
    const requestedDomainLabel = domainFilter.map(d => DOMAIN_LABELS[resolveUiFilterSlug(d)] ?? d).join(', ');
    return (
      <section data-body-align="results" style={{ padding: '2rem 1.5rem 2rem var(--rc-pad-l, 1.5rem)', maxWidth: 'calc(900px - var(--rc-trim, 0px))', margin: '0 auto 0 var(--rc-ml, auto)' }}>
        <div
          style={{
            border: '1px solid #DFE1E2',
            borderRadius: '4px',
            padding: '2rem',
            textAlign: 'center',
            backgroundColor: '#F0F0F0',
          }}
        >
          <p style={{ fontSize: '1.125rem', marginBottom: '0.5rem', fontWeight: 600 }}>
            {!geoRecognized
              ? 'We could not find that place.'
              : hasDataInOtherDomains
              ? `No ${requestedDomainLabel} data found${geo ? ` for ${geo}` : ''}.`
              : `No data found${geo ? ` for ${geo}` : ''}.`}
          </p>
          <p style={{ color: '#565C65', marginBottom: '1rem' }}>
            {!geoRecognized
              ? `${geo ? `"${shownGeo}" is not a place we can look up. ` : 'No place was chosen. '}Use a county or city name, a 5-digit ZIP code, a 5-digit county FIPS code (31001 to 31185), a 7-digit Nebraska place code (for example 3137000 for Omaha) or an 11-digit census tract number (for example 31055000200), or return to search.`
              : hasDataInOtherDomains
              ? `This location has data in other domains, but none in ${requestedDomainLabel} yet. Try "All Domains" or a different domain for this same location.`
              : 'No data found for this location. Return to search and try a different county or city.'}
          </p>
          <a
            href="/search"
            className="rc-notfound-link"
            style={{
              color: '#005EA2',
              textDecoration: 'underline',
              display: 'inline-block',
            }}
          >
            Return to search
          </a>
        </div>
        <div style={{ marginTop: '1rem' }}><PooledAreaPicker current={pooledKey} /></div>
      </section>
    );
  }

  // ── Summary card computed values ──
  // A gapScore of exactly 0 is unreliable when data quality is poor (small-N ZIP).
  // Treat it as null so the display shows "—" / "Insufficient data" rather than "0 / Near parity".
  const reliableGapScore = (gapScore === 0 && (smallPopWarning || showDataQualityWarning)) ? null : gapScore;
  const gapAbs = reliableGapScore != null ? Math.abs(reliableGapScore) : null;
  const gapColor =
    reliableGapScore == null ? '#71767a' : gapAbs! > 25 ? (reliableGapScore > 0 ? '#00A91C' : '#D54309') : '#FDB81E';
  const raceALabel = getRaceLabel(raceA);
  const raceBLabel = getRaceLabel(raceB);
  // R-01/R-03: Count critical gaps across ALL race groups vs reference (not just focal race).
  // This catches AIAN/Hispanic critical gaps even when the focal race (Black) is near parity.
  const criticalCount = pivotedAll.filter(r => {
    // 2026-12-17: same fresh-from-groupValues ratio computation below, same absolute-count
    // blind spot — an uncaught headcount measure (e.g. QWI employment counts) would otherwise
    // inflate this headline "Critical Gaps" stat with false positives. r.gapTier is already
    // null for these (pivotRows() nulls it via isAbsoluteCountMeasure()), so only the
    // below-this-line fresh computation needs the guard — see isAbsoluteCountMeasure() above.
    // Also excludes growth-rate measures (pdif_pop_comb) for the same reason — see
    // isGrowthRateMeasure() above; without this, the "fallback when reference group has no
    // data" branch below would still recompute a fresh, unguarded ratio for them even though
    // r.gapTier is already null.
    if (isAbsoluteCountMeasure(r.measure, r.indicator_id) || r.notComparable || isGrowthRateMeasure(r.measure)) return false;
    if (r.gapTier === 'critical') return true;
    // Check every race group vs the reference group for a >2× gap
    const refVal = r.groupValues[raceB];
    if (refVal != null && refVal > 0 && !r.groupSuppressed[raceB]) {
      const dir = getIndicatorDirection(r.indicator_id);
      for (const race of CANONICAL_RACE_ORDER) {
        if (race === raceB || r.groupSuppressed[race]) continue;
        const raceVal = r.groupValues[race];
        if (raceVal == null || raceVal <= 0) continue;
        const classRatio = dir === 'higher_better' ? refVal / raceVal : raceVal / refVal;
        if (classRatio > 2.0) return true;
      }
    }
    // Fallback when reference group has no data
    if (r.gapTier === null) {
      const fv = r.groupValues[raceA];
      const wv = r.groupValues[raceB];
      if (fv != null && wv != null && wv !== 0) {
        const dir = getIndicatorDirection(r.indicator_id);
        const fallbackRatio = dir === 'higher_better' ? wv / fv : fv / wv;
        return fallbackRatio > 2.0;
      }
    }
    return false;
  }).length;
  // R-08: Don't show "Near parity" when any race group has critical gaps.
  const gapLabel =
    reliableGapScore == null
      ? 'Insufficient data'
      : reliableGapScore > 25
      ? `${raceALabel} outcomes exceed ${raceBLabel}`
      : reliableGapScore < -25 || criticalCount > 0
      ? 'Significant disparity detected'
      : 'Near parity';

  const cardSt: CSSProperties = {
    border: '1px solid #DFE1E2',
    borderRadius: '4px',
    padding: '1rem 1.5rem',
    backgroundColor: '#FFFFFF',
    minWidth: '150px',
  };
  const cardLblSt: CSSProperties = {
    fontSize: '0.75rem',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    color: '#565C65',
    marginBottom: '0.25rem',
  };
  const bigNum: CSSProperties = { fontSize: '2rem', fontWeight: 700, lineHeight: 1.1 };
  const tabBtn = (active: boolean): CSSProperties => ({
    padding: '0.375rem 0.875rem',
    minHeight: '44px',
    border: '1px solid #005EA2',
    borderRadius: '2px',
    backgroundColor: active ? '#005EA2' : '#FFFFFF',
    color: active ? '#FFFFFF' : '#005EA2',
    cursor: 'pointer',
    fontSize: '0.875rem',
    fontWeight: active ? 700 : 400,
  });

  // DG-OM5/DG-OM3/DG-OM4/BUG-OM1: ZCTA-level context flags
  // 2026-12-17: the /^\d{5}$/ fallback (for links that omit geoType and rely on the geo value's
  // own shape) was firing on every NE county page too — a county FIPS (2-digit state + 3-digit
  // county, e.g. "31055") is ALSO exactly 5 digits, so this showed the ZIP/ZCTA data-quality note
  // and the "not published at the ZIP code level" partial-coverage warning on ordinary county
  // results pages (confirmed live on /results?geo=31055&geoType=county for multiple domain
  // filters). Only fall back to guessing from the digit shape when geoType itself is unset —
  // search-sidebar.tsx does build a geoType-less /results?geo=<5-digit ZIP> URL in one branch
  // (no explicit geo-type selection), so that fallback still has a real case to cover — but never
  // override an explicitly-known, non-ZCTA geoType like 'county'.
  // a geoType-less 5-digit id is a ZIP unless it is a Nebraska county FIPS (31xxx; no Nebraska ZIP starts with 31),
  // so a county page opened as ?geo=31055 does not get the ZIP-precision banner
  const isZctaLevel = normalizedGeoType === 'ZCTA' || (!normalizedGeoType && /^\d{5}$/.test(geo ?? '') && !/^31\d{3}$/.test(geo ?? ''));
  const hasUnemploymentIndicator = pivotedAll.some(
    r => r.indicator_id?.toLowerCase().includes('unemployment') || r.displayLabel?.toLowerCase().includes('unemployment'),
  );
  const hasLimitedDomains = isZctaLevel && availableDomains.length > 0 && availableDomains.length < 6;

  // What the "all groups" figure is measured against. On a statewide search it is the Nebraska figure; on a
  // county, city or ZIP search the data's all-races row is that place's own overall rate (Douglas County's
  // neighborhood poverty is 6.8% there against 3.6% statewide), so the copy says so rather than "Nebraska".
  const isStatewideSearch = (geo ?? '').toUpperCase() === 'NE';
  const baselineLong = isStatewideSearch ? 'the Nebraska average' : `the overall rate for ${resolveGeoName(geo, geoType)}`;
  const baselineShort = isStatewideSearch ? 'Nebraska avg' : 'All residents';

  // Plain-language headline: counts distinct (indicator, measure) pairs at their latest year, not one per year.
  const headlineText = (() => {
    const latest = new Map<string, PivotRow>();
    for (const r of pivotedAll) {
      if (r.gapTier == null) continue;
      const k = `${metricKey(r.indicator_id)}|||${normalizeMeasureForKey(r.measure || r.indicator_id)}`;
      const prev = latest.get(k);
      if (!prev || r.year > prev.year) latest.set(k, r);
    }
    const comparable = [...latest.values()];
    const place = resolveGeoName(geo, geoType);
    // a pooled area is never compared with a place or the state: no gap sentence, only what it is
    if (pooledKey) return `${place} shows pooled values by race group. They are not compared with a county, city or the state, so no gap is rated here.`;
    if (unpublished) {
      const { values, indicators, because } = unpublished;
      return `${place} has ${values} reported value${values !== 1 ? 's' : ''} for ${indicators} indicator${indicators !== 1 ? 's' : ''}, but ${values !== 1 ? 'all are' : 'it is'} suppressed because ${because}, so there is nothing to compare yet.`;
    }
    if (comparable.length === 0) {
      return `There is not enough ${raceALabel} data for ${place} to compare with ${baselineLong}. Try another group in the Compare menu, or search the county.`;
    }
    const large = comparable.filter(r => r.gapTier === 'critical').length;
    const moderate = comparable.filter(r => r.gapTier === 'moderate').length;
    const better = comparable.filter(r => r.gapTier === 'inverse').length;
    const n = comparable.length;
    const betterClause = better > 0 ? `, and fare better on ${better}` : '';
    if (large + moderate === 0) {
      return `${raceALabel} residents of ${place} show no large or moderate gaps against ${baselineLong} on the ${n} measure${n !== 1 ? 's' : ''} we can compare${betterClause}.`;
    }
    const moderateClause = moderate > 0 ? ` and a moderate gap on ${moderate}` : '';
    return `${raceALabel} residents of ${place} have a large gap on ${large} of ${n} measure${n !== 1 ? 's' : ''}${moderateClause}, compared with ${baselineLong}${betterClause}.`;
  })();

  // Columns shown in the main table: canonical order, only groups that exist here (falls back to all available).
  const tableRaces = (() => {
    const shown = CANONICAL_RACE_ORDER.filter(r => shownRaces.includes(r) && availableRaces.includes(r));
    return shown.length > 0 ? [...shown] : availableRaces;
  })();

  const coverageSources = Array.from(new Set(pivotedAll.map(r => r.meta?.source).filter((s): s is string => !!s)));
  // the topic tab is a UI slug (workforce_development); the notes name the canonical domain the rows carry
  const coverageDomains = activeDomain === 'all' ? [] : Array.from(new Set(pivotedAll.filter(r => resolveUiFilterSlug(r.domain) === activeDomain).map(r => r.domain)));

  // Every caveat the page used to show as its own banner, in one list. Order = importance.
  const dataNotes: DataNote[] = [];
  if (smallPopWarning) {
    dataNotes.push({ key: 'smallpop', title: 'Small population: estimates may be unreliable',
      body: smallPopulationNote(raceA) });
  } else if (showDataQualityWarning) {
    dataNotes.push({ key: 'thin', title: 'Limited data reliability',
      body: `The ${raceALabel} population in this area may be too small for statistically reliable estimates. Rates based on fewer than 10 observations are suppressed.` });
  }
  if (statePartsUnavailable.length > 0) {
    dataNotes.push(partsLevel === 'state'
      ? { key: 'partsunavailable', title: 'Some Nebraska data could not be loaded',
          body: 'Part of the statewide data failed to load, so some topics below may be missing. That is a loading problem, not an absence of data. Reload the page to try again.' }
      : { key: 'partsunavailable', title: 'Some data for this place could not be loaded',
          body: 'Part of the data for this place failed to load, so some topics below may be missing. That is a loading problem, not an absence of data. Reload the page to try again.' });
  }
  if (unpublished) {
    dataNotes.push({ key: 'unpublished', title: 'No values to show for this place',
      body: `The source reports ${unpublished.values} value${unpublished.values !== 1 ? 's' : ''} for ${unpublished.indicators} indicator${unpublished.indicators !== 1 ? 's' : ''} here, but ${unpublished.values !== 1 ? 'every one is' : 'it is'} suppressed (${'\u2014\u2020'} in the table) because ${unpublished.because}. Search the county for figures that can be shown.` });
  } else if (pivotedAll.length > 0 && pivotedAll.length < 10) {
    dataNotes.push({ key: 'limited', title: 'Limited data coverage',
      body: `Only ${indicatorsWithDataCount} indicator${indicatorsWithDataCount !== 1 ? 's have' : ' has'} data for this location. Smaller cities often have limited federal data. For more, try searching a nearby county.` });
  }
  if (isZctaLevel) {
    dataNotes.push({ key: 'zcta', title: 'ZIP code estimates are less precise',
      body: 'ACS estimates at ZIP level come from smaller samples than county or state data. For smaller groups (such as AIAN or NHPI) values can be extreme (0% or 100%) or missing. Compare with caution and check the county for steadier numbers.' });
    if (!hasUnemploymentIndicator) {
      dataNotes.push({ key: 'zcta-unemp', title: 'No unemployment rate at ZIP level',
        body: 'The ACS does not publish unemployment for ZIP Code Tabulation Areas. Search a nearby county for unemployment data.' });
    }
    if (suppressedRaces.size > 0) {
      dataNotes.push({ key: 'zcta-supp', title: 'Some race groups suppressed',
        body: `Data for ${[...suppressedRaces].map(r => getRaceLabel(r)).join(', ')} ${suppressedRaces.size === 1 ? 'is' : 'are'} suppressed across all indicators at this ZIP code because the sample is too small. These show as "—†" in the table.` });
    }
  }
  if (hasLimitedDomains) {
    // no "of N" denominator: the number of topics comes from the registry and grows as sources are added
    dataNotes.push({ key: 'domains', title: `Partial topic coverage (${availableDomains.length} ${availableDomains.length === 1 ? 'topic' : 'topics'} at this ZIP code)`,
      body: 'Some topics (such as Criminal Justice or Civic Engagement) are not published at ZIP level. Search the county for full coverage.' });
  }
  if (isThurstonCounty) {
    dataNotes.push({ key: 'thurston', title: 'Tribal communities',
      body: 'Thurston County is home to the Omaha Tribe and Winnebago Tribe of Nebraska. AIAN data for tribal communities may be limited by small federal survey samples.' });
  }
  if (pivotedAll.some(r => Object.values(r.groupSynthetic).some(Boolean))) {
    dataNotes.push({ key: 'tilde', title: 'About the “~” mark',
      body: 'A “~” before a number means the state average was estimated as the plain average of the race groups, because the source has no statewide total. Treat it as approximate.' });
  }

  return (
    <section className="rc-root" data-body-align="results" style={{ padding: '1.5rem 1.5rem 1.5rem var(--rc-pad-l, 1.5rem)', maxWidth: 'calc(1100px - var(--rc-trim, 0px))', margin: '0 auto 0 var(--rc-ml, auto)' }}>
      {/* ── One merged, collapsible notes panel (was 8 separate banners stacked above the table) ── */}
      {pooledKey && (
        <div role="note" data-testid="pooled-area-caveat" style={{ marginBottom: '1rem', border: '1px solid #A9AEB1', borderLeft: '4px solid #005EA2', borderRadius: '4px', backgroundColor: '#F0F6FB', padding: '0.75rem 1rem', fontSize: '0.875rem', color: '#1B1B1B', lineHeight: 1.5 }}>
          <strong>{POOLED_AREA_CAVEAT_TITLE}.</strong> {POOLED_AREA_CAVEAT}
        </div>
      )}
      <PooledAreaPicker current={pooledKey} />
      <DataNotes notes={dataNotes} />
      {/* what a source does and does not publish (lib/coverage-notes.json), matched on the sources, topic and level on screen */}
      <CoverageNotes sources={coverageSources} domains={coverageDomains} level={geoType} />
      {/* a series that serves a combined group under the key 'asian' says so (lib/race-group-labels.json) */}
      {/* a margin of error the Atlas derived (shard moe_basis 'handbook_derived') is approximate: say so, with the count on screen */}
      {(() => {
        const approx = pivotedAll.reduce((n, r) => n + tableRaces.filter((race) => r.groupMoeBasis?.[race] === APPROXIMATE_MOE_BASIS && r.groupValues[race] != null).length, 0);
        return approx > 0 ? (
          <p data-testid="moe-basis-note" style={{ margin: '0 0 1rem', fontSize: '0.8125rem', color: '#454545', lineHeight: 1.5 }}>
            <strong>Approximate margins of error:</strong> for {approx.toLocaleString('en-US')} {approx === 1 ? 'figure' : 'figures'} below, the source does not publish a margin of error, so the Atlas estimated one with a standard Census Bureau formula. Reliability flags and significance tests that use an estimated margin are approximate.
          </p>
        ) : null;
      })()}
      {(tableRaces.includes('asian') || tableRaces.includes('people_of_color')) && <RaceGroupNote races={['asian', 'people_of_color'].filter(r => tableRaces.includes(r))} ids={Array.from(new Set(pivotedAll.filter(r => (tableRaces.includes('asian') && raceCellMatch(r, 'asian')?.certain) || (tableRaces.includes('people_of_color') && r.groupValues['people_of_color'] != null)).map(r => r.indicator_id)))} />}

      {/* ── Plain-language summary: one sentence a non-specialist can read ── */}
      <section aria-labelledby="results-headline" style={{ marginBottom: '1.5rem' }}>
        <h2 id="results-headline" style={{ margin: 0, fontSize: '1.25rem', lineHeight: 1.4, color: '#162E51', fontWeight: 700 }}>
          {headlineText}
        </h2>
        <p style={{ margin: '0.375rem 0 0', fontSize: '0.875rem', color: '#565C65' }}>
          {unpublished
            ? `No indicator has a value to show here yet: the ${unpublished.values} reported value${unpublished.values !== 1 ? 's' : ''} (${unpublished.indicators} indicator${unpublished.indicators !== 1 ? 's' : ''} in ${availableDomains.length} topic${availableDomains.length !== 1 ? 's' : ''}) ${unpublished.values !== 1 ? 'are' : 'is'} suppressed.`
            : pooledKey
            ? `${indicatorsWithDataCount.toLocaleString('en-US')} indicators with data across ${availableDomains.length} topic${availableDomains.length !== 1 ? 's' : ''}. ${POOLED_AREA_NOT_RANKED}`
            : `${indicatorsWithDataCount.toLocaleString('en-US')} indicators with data across ${availableDomains.length} topic${availableDomains.length !== 1 ? 's' : ''}. Gaps are measured against ${baselineLong}.`}
        </p>
        {!pooledKey && <p style={{ margin: '0.25rem 0 0', fontSize: '0.8125rem', color: '#565C65' }}>
          Colors: <span style={{ color: '#D54309', fontWeight: 700 }}>Large gap</span> (2× or more) · <span style={{ color: '#8A5A00', fontWeight: 700 }}>Moderate gap</span> (1.5–2×) · <span style={{ color: '#007A14', fontWeight: 700 }}>Small gap</span> (under 1.5×) · <span style={{ color: '#1A4480', fontWeight: 700 }}>Better than avg</span> (under 0.9×). A “~” before a number is an estimated state average.
        </p>}
      </section>

      {!pooledKey && (
        <TopGapsPanel
          pivotRows={pivotedAll}
          races={gapCardGroups(shownRaces)}
          baselineLong={baselineLong}
          baselineShort={baselineShort}
        />
      )}

      {/* ── Race group selector + toolbar ── */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '0.75rem',
          marginBottom: '1rem',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', minWidth: 0 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.875rem', color: '#1B1B1B', fontWeight: 600 }}>
            Compare
            <select
              value={raceA}
              onChange={e => {
                // The pick takes the previous Compare group's place: the old one used to stay on (Black, by default),
                // so the cards, columns and chips kept showing it beside the new group.
                const v = e.target.value;
                setCompareRace(v);
                setVisibleRaces(prev => chooseFocalGroup(prev.filter(r => r !== compareRace), raceA, v));
              }}
              style={{ minHeight: '44px', padding: '0.375rem 0.75rem', border: '2px solid #005EA2', borderRadius: '2px', fontSize: '0.875rem', backgroundColor: '#FFF', color: '#1B1B1B' }}
            >
              {availableRaces.filter(r => r !== 'all' && r !== 'white' && isComparisonGroup(r)).map(r => (
                <option key={r} value={r}>{getRaceLabel(r)}</option>
              ))}
            </select>
            <span style={{ fontWeight: 400, color: '#565C65' }}>with White and {isStatewideSearch ? "the Nebraska average" : "all residents"}</span>
          </label>
          <details>
            <summary style={{ cursor: 'pointer', minHeight: '44px', display: 'flex', alignItems: 'center', fontSize: '0.875rem', color: '#005EA2', fontWeight: 600 }}>
              Compare more groups
            </summary>
            <RaceGroupSelector
              available={availableRaces}
              active={shownRaces}
              suppressedRaces={suppressedRaces}
              onChange={next => {
                // always compare at least one group, and keep the Compare menu on a group that is still on show
                if (gapCardGroups(next).length === 0) return;
                setVisibleRaces(next);
                setCompareRace(focalAfterChips(next, raceA));
              }}
            />
          </details>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {/* UI-BUG-7: Forest plot toggle — disabled only when this place has no NE State Avg figures to plot against */}
          {(() => {
            // The plot is every group's rate ratio against the NE State Avg ('all') value in the same row, so it
            // needs only that data to exist; it does not depend on which race chips are lit (RES-2).
            const needsAvg = viewMode === 'table' && !availableRaces.includes('all');
            return (
              <button
                type="button"
                onClick={() => { if (viewMode === 'table') writePageParam(1); setViewMode(v => (v === 'table' ? 'forest' : 'table')); }}
                aria-pressed={viewMode === 'forest'}
                disabled={needsAvg}
                title={needsAvg ? 'The Forest Plot compares each group with the NE State Avg, and no NE State Avg figures are available for this place' : undefined}
                style={{
                  padding: '0.375rem 0.875rem',
                  minHeight: '44px',
                  border: '1px solid #005EA2',
                  borderRadius: '2px',
                  backgroundColor: viewMode === 'forest' ? '#005EA2' : '#FFFFFF',
                  color: viewMode === 'forest' ? '#FFFFFF' : '#005EA2',
                  cursor: needsAvg ? 'not-allowed' : 'pointer',
                  fontSize: '0.8125rem',
                  fontWeight: 600,
                  opacity: needsAvg ? 0.5 : 1,
                }}
              >
                {viewMode === 'table' ? 'Forest Plot' : 'Table View'}
              </button>
            );
          })()}
          {/* UI-BUG-6: Download CSV */}
          <button
            type="button"
            onClick={() => exportToCSV(pivotFiltered, geo, { races: tableRaces, raceA, raceB })}
            style={{
              padding: '0.375rem 0.875rem',
              minHeight: '44px',
              border: '1px solid #005EA2',
              borderRadius: '2px',
              backgroundColor: '#FFFFFF',
              color: '#005EA2',
              cursor: 'pointer',
              fontSize: '0.8125rem',
              fontWeight: 600,
            }}
          >
            Download CSV
          </button>
        </div>
      </div>

      {/* ── One topic filter (replaces 14 tab buttons) ── */}
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '1rem' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem', fontWeight: 600, color: '#1B1B1B' }}>
          Topic
          <select
            value={activeDomain}
            onChange={e => setActiveDomain(e.target.value)}
            style={{ minHeight: '44px', padding: '0.375rem 0.75rem', border: '2px solid #005EA2', borderRadius: '2px', fontSize: '0.875rem', backgroundColor: '#FFF', color: '#1B1B1B' }}
          >
            <option value="all">All topics</option>
            {availableDomains.map(d => (
              <option key={d} value={d}>{DOMAIN_LABELS[d] ?? d}</option>
            ))}
          </select>
        </label>
      </div>

      {/* ── Indicator text search ── */}
      <div style={{ marginBottom: '1rem' }}>
        <input
          type="search"
          placeholder="Search indicators…"
          value={searchText}
          onChange={e => setSearchText(e.target.value)}
          aria-label="Search indicators by name or domain"
          style={{
            width: '100%',
            maxWidth: pivotedAll.length > 100 ? '480px' : '360px',
            padding: '0.375rem 0.75rem',
            border: pivotedAll.length > 100 ? '2px solid #005EA2' : '1px solid #A9AEB1',
            borderRadius: '2px',
            fontSize: '0.875rem',
          }}
        />
        {distinctIndicatorCount > 100 && (
          <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
            {indicatorsWithDataCount.toLocaleString('en-US')} indicators with data here — use search or the Topic menu to narrow results. Table shows 20 per page.
          </div>
        )}
      </div>

      {/* ── Main content: table/forest + right panel ── */}
      <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {/* Left: table or forest plot */}
        <div style={{ flex: '1 1 580px', minWidth: 0 }}>
          {viewMode === 'table' ? (
            <>
              <ResultsTable
                rows={pivotFiltered}
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={handleSort}
                searchText={searchText}
                activeRaces={tableRaces}
                raceA={raceA}
                raceB={raceB}
                onRowClick={id => setMapIndicatorId(id)}
                selectedIndicatorId={mapIndicatorId}
                populationShareByRace={populationShareByRace}
                baselineLabel={isStatewideSearch ? undefined : 'All residents'}
                onSourceChange={(mk, src) =>
                  setSourcePreferences(prev => ({ ...prev, [mk]: src }))
                }
              />
              {/* R6: Per-row disparity drill-down — appears when a table row is clicked */}
              {mapIndicatorId && (() => {
                const selectedRow = pivotedAll.find(r => r.indicator_id === mapIndicatorId);
                return selectedRow ? (
                  <div
                    style={{
                      marginTop: '0.75rem',
                      padding: '1rem',
                      border: '2px solid #E1F3F8',
                      borderRadius: '4px',
                      backgroundColor: '#FFFFFF',
                    }}
                  >
                    <DisparityMetricsTable
                      row={selectedRow}
                      onClose={() => setMapIndicatorId(null)}
                      populationShareByRace={populationShareByRace}
                    />
                  </div>
                ) : null;
              })()}
            </>
          ) : (
            <ForestPlot rows={pivotFiltered} races={tableRaces} />
          )}
        </div>
      </div>

      {/* ── Everything beyond the headline, the biggest gaps and the table ── */}
      <details
        onToggle={e => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}
        style={{ marginTop: '1.5rem', border: '1px solid #DFE1E2', borderRadius: '4px', backgroundColor: '#FFFFFF' }}
      >
        <summary style={{ cursor: 'pointer', padding: '0.75rem 1rem', minHeight: '44px', display: 'flex', alignItems: 'center', fontSize: '0.9375rem', fontWeight: 700, color: '#162E51' }}>
          More detail: equity index, topic scores, map and how to read the numbers
        </summary>
        <div style={{ padding: '0 1rem 1rem' }}>
          {moreOpen && (
            <>
      {/* ── R4: REI-NE Score Card (multi-race composite gauge) ── */}
      <ReiScoreCard geo={geo} liveDomainCount={availableDomains.length} />

      {/* ── Summary cards ── */}
      <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
        <div style={cardSt}>
          <div style={cardLblSt}>Equity Gap</div>
          <div style={{ ...bigNum, color: gapColor }}>{reliableGapScore != null ? reliableGapScore : '—'}</div>
          <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
            {gapLabel}
          </div>
        </div>
        <div style={cardSt}>
          <div style={cardLblSt}>Indicators</div>
          <div style={{ ...bigNum, color: '#162E51' }}>
            {pivotedAll.length.toLocaleString('en-US')}
          </div>
          <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
            {availableDomains.length} domain{availableDomains.length !== 1 ? 's' : ''}
          </div>
        </div>
        <div style={cardSt}>
          <div style={cardLblSt}>Critical Gaps</div>
          <div style={{ ...bigNum, color: '#D54309' }}>{criticalCount}</div>
          <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
            Rate ratio &gt; 2.0×
          </div>
        </div>
      </div>

      {/* ── 2026-12-17: plain-language disparity explainer ──
          User-reported, screenshot-driven: a page showing Health Insurance IoD=780.0 next to
          Economics IoD=17.3 (a ~45x scale gap on the same page, same formula) with only the
          terse "IoD = mean |RR−mean| ×100" footnote below. Root-caused both flagged numbers
          against the real ACS source data for this exact page (ZIP 68008): Health Insurance's
          780.0 is driven by a Black uninsured-rate estimate of 90.2% against a reference of
          3.73%, for a race subgroup of only ~83 people in this ZCTA — correctly computed from a
          statistically volatile small-sample input, not a computation bug (same root cause the
          page's own ZIP/ZCTA note already warns about generically; this box makes the mechanism
          concrete). This explainer is Results-page-specific (what these particular columns mean
          given the data actually on screen), not a sitewide glossary rewrite — coordinate with
          interpretability-audit before duplicating broader glossary work. */}
      {reiDomainScores.length > 0 && (
        <details style={{ marginBottom: '1rem', border: '1px solid #99C9E8', borderRadius: '4px', backgroundColor: '#EFF6FB' }}>
          <summary style={{ cursor: 'pointer', padding: '0.625rem 1rem', fontWeight: 700, fontSize: '0.8125rem', color: '#162E51' }}>
            How to read the disparity numbers on this page
          </summary>
          <div style={{ padding: '0 1rem 0.875rem', fontSize: '0.8125rem', color: '#3D4551', lineHeight: 1.5 }}>
            <p style={{ margin: '0 0 0.5rem' }}>
              <strong>Rate Ratio</strong> compares one race group&rsquo;s rate to the NE State Average for that
              one indicator (2.0× = twice the state average; 0.5× = half). Whether a <em>high</em> ratio is the
              bad outcome depends on the indicator — high is bad for something like poverty or unemployment,
              but a <em>low</em> ratio (under 1×) is the bad outcome for something like homeownership or income.
              The colored badges (Large gap / Moderate gap / Small gap / Better than avg) only describe how far the ratio is from
              1.0× — Large gap is over 2×, Moderate gap is 1.5&ndash;2×, Small gap is 0.9&ndash;1.5× (close to the state
              average), Better than avg is under 0.9×. They do not judge whether that direction is good or bad for this
              particular indicator — check that yourself before reading a badge as a bad result.
            </p>
            <p style={{ margin: '0 0 0.5rem' }}>
              <strong>Index of Disparity (IoD)</strong> summarizes how spread out <em>all</em> the race groups&rsquo;
              rates are for one indicator, as a percentage of the state average — it is not a 0&ndash;100 score,
              so it can run well past 100. An IoD of 20 means groups typically differ from the state average by
              about a fifth; an IoD of 780 means they differ by nearly eight times the state average. Two
              domains on this same page can land on very different IoD scales (17 vs. 780, for example) simply
              because one domain&rsquo;s underlying values are more extreme, not because the math is
              inconsistent between them — and the &ldquo;Disparity by Domain&rdquo; cards below use High /
              Moderate / Low labels of their own (above/below 25 and 10), a different cutoff scheme from the
              per-indicator badges above, so the same word can mean a different threshold in each place.
            </p>
            <p style={{ margin: '0 0 0.5rem' }}>
              <strong>Both IoD and Rate Ratio are sensitive to small sample sizes</strong>, especially at the ZIP
              code level: a result built from only a few dozen or a few hundred people in one race group can
              swing to an extreme value from ordinary survey sampling noise alone, not because a real disparity
              that large exists. A domain with very few indicators and a small subgroup population can show a
              far higher IoD than a domain with many, more stable indicators — that is a sample-size effect, see
              the ZIP/ZCTA data quality note above, not a sign that one domain&rsquo;s calculation is broken.
            </p>
            <p style={{ margin: 0 }}>
              <strong>PAR%</strong> estimates how much of a gap could theoretically close if the group&rsquo;s
              rate matched the state average; it only shows when the group is worse off in that indicator&rsquo;s
              own direction. <strong>95% CI</strong> is an approximate confidence range around the Rate Ratio, and
              <strong> Sig.</strong> marks results that passed a statistical correction for testing many
              comparisons at once — neither one accounts for the small-sample issue above, so a wide, uncertain
              estimate can still be marked statistically significant.
            </p>
          </div>
        </details>
      )}

      {/* ── R4: REI-NE Domain Score Card ── */}
      {reiDomainScores.length > 0 && (
        <div style={{ marginBottom: '1.5rem' }}>
          {/* interpretability-audit: this card shows avgIoD (Index of Disparity — higher
              means MORE disparity), not the REI score (higher means LESS disparity, 0-100
              scale). The old header "Race Equity Index — Domain Breakdown" implied the
              opposite scale and could make a high-disparity domain look like a high score. */}
          <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#162E51', marginBottom: '0.5rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Disparity by Domain (Index of Disparity)
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '0.5rem' }}>
            {reiDomainScores.map(({ domain, avgIoD, criticalCount, worstGroup, nIndicators }) => {
              const iodColor = avgIoD == null ? '#71767a' : avgIoD > 25 ? '#D54309' : avgIoD > 10 ? '#C05600' : '#00A91C';
              const tierLabel = avgIoD == null ? '—' : avgIoD > 25 ? 'High' : avgIoD > 10 ? 'Moderate' : 'Low';
              return (
                <div
                  key={domain}
                  role="button"
                  tabIndex={0}
                  aria-pressed={activeDomain === domain}
                  aria-label={`Show ${DOMAIN_LABELS[domain] ?? domain} indicators`}
                  onClick={() => setActiveDomain(domain)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActiveDomain(domain); } }}
                  style={{
                    border: `2px solid ${activeDomain === domain ? '#005EA2' : '#DFE1E2'}`,
                    borderRadius: '4px',
                    padding: '0.75rem',
                    backgroundColor: activeDomain === domain ? '#EFF6FB' : '#FFFFFF',
                    cursor: 'pointer',
                    transition: 'border-color 0.15s',
                  }}
                >
                  <div style={{ fontSize: '0.75rem', color: '#565C65', fontWeight: 600, textTransform: 'uppercase', marginBottom: '0.25rem', overflowWrap: 'anywhere' }}>
                    {DOMAIN_LABELS[domain] ?? domain}
                  </div>
                  <div style={{ fontSize: '1.375rem', fontWeight: 700, color: iodColor, lineHeight: 1.1 }}>
                    {avgIoD != null ? avgIoD.toFixed(1) : '—'}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: iodColor, fontWeight: 600, marginBottom: '0.25rem' }}>{tierLabel} disparity</div>
                  <div style={{ fontSize: '0.75rem', color: '#71767a' }}>
                    {nIndicators} data point{nIndicators !== 1 ? 's' : ''}
                    {criticalCount > 0 && <span style={{ color: '#D54309', marginLeft: '0.25rem' }}>· {criticalCount} critical</span>}
                  </div>
                  {worstGroup && (
                    <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.125rem' }}>
                      Worst: {getRaceLabel(worstGroup)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Related Indicators (urban-planning interdependence lens) ──
          Only shown for a specific selected domain, and only suggests a related domain that
          actually has data for this geography -- see DOMAIN_RELATIONS' comment above. */}
      {activeDomain !== 'all' && (() => {
        const related = (DOMAIN_RELATIONS[activeDomain] ?? []).filter(r => availableDomains.includes(r.domain));
        if (related.length === 0) return null;
        return (
          <div style={{ marginBottom: '1.5rem', padding: '0.75rem 1rem', backgroundColor: '#F0F6FB', border: '1px solid #B6D4EC', borderRadius: '4px' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#162E51', marginBottom: '0.5rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Related to {DOMAIN_LABELS[activeDomain] ?? activeDomain}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
              {related.map(r => (
                <button
                  key={r.domain}
                  type="button"
                  onClick={() => setActiveDomain(r.domain)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    textAlign: 'left',
                    padding: '0.5rem 0.75rem',
                    border: '1px solid #005EA2',
                    borderRadius: '4px',
                    backgroundColor: '#FFFFFF',
                    cursor: 'pointer',
                    maxWidth: '260px',
                  }}
                >
                  <span style={{ fontSize: '0.8125rem', fontWeight: 700, color: '#005EA2' }}>
                    {DOMAIN_LABELS[r.domain] ?? r.domain} →
                  </span>
                  <span style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.125rem', lineHeight: 1.3 }}>
                    {r.why}
                  </span>
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      {/* R5: Nebraska choropleth map — driven by clicked row or first loaded indicator.
          Hidden on ZIP pages: the map only has county-level data, so a ZIP selection rendered an all-grey "No data" map. */}
      {pivotedAll.length > 0 && !isZctaLevel && (
        <div>
          <p style={{ margin: '0 0 0.25rem', fontSize: '0.75rem', color: '#71767A' }}>
            Showing map for:{' '}
            <strong style={{ color: '#162E51' }}>
              {mapIndicatorId
                ? (pivotedAll.find(r => r.indicator_id === mapIndicatorId)?.displayLabel ?? mapIndicatorId)
                : (defaultMapRow?.displayLabel ?? 'first indicator')}
            </strong>
            {!mapIndicatorId && ' — click any row to update the map'}
          </p>
          <ResultsChoroplethMap
            indicatorId={mapIndicatorId ?? defaultMapRow?.indicator_id ?? 'acs5_2022.poverty_rate'}
            indicatorName={
              mapIndicatorId
                ? (pivotedAll.find(r => r.indicator_id === mapIndicatorId)?.displayLabel ?? mapIndicatorId)
                : (defaultMapRow?.displayLabel ?? '')
            }
            raceth={raceA}
          />
        </div>
      )}

            </>
          )}
        </div>
      </details>

      {/* R6: Statistically significant disparities (BH-FDR). Advanced detail, closed by default and
          only mounted once opened, so it no longer duplicates the main table on first view. */}
      <details
        onToggle={e => setDisparityOpen((e.currentTarget as HTMLDetailsElement).open)}
        style={{ marginTop: '1.5rem', border: '1px solid #DFE1E2', borderRadius: '4px', backgroundColor: '#FFFFFF' }}
      >
        <summary style={{ cursor: 'pointer', padding: '0.75rem 1rem', minHeight: '44px', display: 'flex', alignItems: 'center', fontSize: '0.9375rem', fontWeight: 700, color: '#162E51' }}>
          Statistical detail: disparity metrics for every race group
        </summary>
        <div style={{ padding: '0 1rem 1rem' }}>
          {disparityOpen && <DisparityMetricsPanel pivotRows={pivotedAll} populationShareByRace={populationShareByRace} />}
        </div>
      </details>
    </section>
  );
}


