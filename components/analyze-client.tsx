'use client';

import { useState, useMemo, useEffect, useRef, useId, Children, cloneElement, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import type { IndicatorRow } from '@/lib/types';
import supplementalData from '@/public/data/analyze_supplemental_data.json';
import HP2030_RAW from '@/public/data/hp2030_benchmarks.json';
import GEO_OPTIONS from '@/public/data/analyze_geo_options.json';
const ALL_COUNTIES = GEO_OPTIONS.counties;
const ALL_CITIES = (GEO_OPTIONS as unknown as { cities: { id: string; display: string }[] }).cities ?? [];
/** a banner geography id that is a city or town (a city of the select, or a place chosen in the search) */
/** the source line of the REI scorecard figures of a place or county that has its own row */
const REI_SOURCE_LINE = 'Nebraska Equity Atlas Racial Equity Index (REI): mean parity versus White residents across the place\'s indicators that have published, reliable race-specific values; see the REI methodology';
const isCityGeo = (id: string): boolean => id.startsWith('City:') || id.startsWith('city_');
import INDICATOR_OPTIONS from '@/public/data/analyze_indicator_options.json';
type ReiScoreRow = {
  geo_id: string; geo_type: string; rei: number | null; n_domains: number;
  /** rei_scores.json v2: 'not_rated' rows have no score, no tier and a reason (lib/rei-tier.ts isRated / notRatedReason) */
  status?: 'rated' | 'not_rated'; reason?: string | null;
  domain_scores: Record<string, number>; race_disparity: Record<string, number>; group_parity?: Record<string, number>;
  domains: Record<string, { iod: number; n_indicators: number; indicators: Array<{ indicator_id: string; iod: number; race_rrs: Record<string, number>; n_races: number }> }>;
};
let reiScoresCache: ReiScoreRow[] | null = null;
let reiScoresPromise: Promise<ReiScoreRow[]> | null = null;
function loadReiScores(): Promise<ReiScoreRow[]> {
  if (!reiScoresPromise) {
    reiScoresPromise = fetchData('/data/rei_scores.json')
      .then((r) => { if (!r.ok) throw new Error(`rei_scores: HTTP ${r.status}`); return r.json() as Promise<ReiScoreRow[]>; })
      .then((d) => { reiScoresCache = d; return d; });
    reiScoresPromise.catch(() => { reiScoresPromise = null; });
  }
  return reiScoresPromise;
}

import dynamic from 'next/dynamic';
import { TriangleAlert } from 'lucide-react';
import { Icon } from '@/components/icon';
import { fetchAvailableYears } from '@/lib/api';
import { loadGeoShard, geoShardTarget, LOCAL_ANALYZE_IDS, LEGACY_LOCAL_IDS, LOCAL_SERIES_SOURCE, acsFiveYearLabel, type LocalPopulation } from '@/lib/analyze-geo-shard';
import { loadCivicCpsRows, cpsFigure, cpsRaceKey, CPS_REGISTERED, CPS_TURNOUT, type CpsRow, LOW_RELIABILITY_MOE_PTS, differenceWithinMargin } from '@/lib/analyze-civic-shard';
import { buildCanMap, groupValue, dynRateRatio, type CanSummary } from '@/lib/analyze-can-map';
import { publishedValue, safeRateRatio, canonicalDomain, domainLabel as guardDomainLabel, CANONICAL_DOMAINS, type GuardRow } from '@/lib/data-guards';
import RaceBasisNote from '@/components/race-basis-note';
import PrecisionNote from '@/components/precision-note';
import RaceGroupNote from '@/components/race-group-note';
import CoverageNotes from '@/components/coverage-notes';
import {
  classifyRatio, formatDollars, formatNumber, formatByUnit, fourFifths, representationIndex, relativeRepresentationIndex,
  estimateJailRateRatio, overlapNote, geographyNote, NEAR_PARITY_TOLERANCE, parityScore, parseDisparityRange, dissimilarityBand, rangeDash,
  ACS_VINTAGE, currentVintageLabel, isCurrentAcsSeries, isImplausibleZero, tableCellText, NOT_PUBLISHED_CELL, UNVERIFIED_INDICATOR_IDS, PROPORTION_INDICATOR_IDS } from '@/lib/analyze-display';

// recharts is loaded only when a tool actually draws a chart; the fixed-height placeholder keeps layout stable.
const AnalyzeBarChart = dynamic(() => import('@/components/analyze-bar-chart'), {
  ssr: false,
  loading: () => <div style={{ height: 200 }} aria-hidden="true" />,
});
import { getIndicatorDirection } from '@/lib/indicator-directions';
import { DOMAIN_LABELS as CANONICAL_DOMAIN_LABELS } from '@/lib/domain-constants';
import { GlossaryTerm } from '@/components/glossary-term';
import IndicatorVariantPicker from '@/components/indicator-variant-picker';
import { fullLabel, groupRankedRows, groupedRowsHtml } from '@/lib/indicator-display';
import { indicatorLabel } from '@/lib/analyze-labels';
import PlaceSearch from '@/components/analyze-place-search';
import AreaSearch from '@/components/analyze-area-search';
import AnalyzeTopicPanel from '@/components/analyze-topic-panel';
import { areaGeoId, type AreaOption } from '@/lib/analyze-areas';
import { fetchData } from '@/lib/fetch-data';
import { loadCellAvailability, unpublishedFigureLine, type AvailabilityData } from '@/lib/cell-availability';
import { isRated, notRatedSentence, reiTier, findReiRow, TIER_CUTS } from '@/lib/rei-tier';
import { decennialGrowthText } from '@/lib/analyze-decennial';
import { geoKind, placeGeoId, type PlaceOption } from '@/lib/analyze-places';


function fmt(n: number | null | undefined, d = 1): string {
  return n != null ? n.toFixed(d) : 'N/A';
}

function fmtDollar(n: number): string {
  return formatDollars(n);
}

const BAND_COLOR: Record<string, string> = {
  high: '#D54309', moderate: '#FFBE2E', elevated: '#F59E0B', slight: '#FCD34D', near_parity: '#00A91C',
  lower_than_comparison: '#6B7280', higher_than_comparison: '#6B7280', not_computed: '#6B7280',
};

/**
 * Disparity label for a focus / comparison ratio. lowerWorse = the indicator is better when higher.
 * "Near parity" appears only within +/-5% of 1.0 (lib/analyze-display NEAR_PARITY_TOLERANCE); a ratio such as 0.27x is
 * reported as lower than the comparison group, never as parity.
 */
function dispFlag(rr: number, lowerWorse: boolean): string {
  const c = classifyRatio(rr, lowerWorse);
  const shown = c.band === 'not_computed' ? '' : ` (${rr.toFixed(2)}x)`;
  return `<span style="color:${BAND_COLOR[c.band]};font-weight:800">${c.label}${shown}</span>`;
}

function absGap(a: number | null, b: number | null, unit: string): string {
  if (a == null || b == null) return '';
  const gap = a - b;
  const sign = gap > 0 ? '+' : '';
  if (unit === '$') return gap < 0 ? formatDollars(gap) : `${sign}${formatDollars(gap)}`;
  if (unit === '/100K') return `${sign}${fmt(gap, 1)} per 100K`;
  return `${sign}${fmt(gap, 1)} percentage points`;
}

function rrClass(rr: number, lowerWorse: boolean): string {
  if (lowerWorse) return rr < 0.5 ? 'flag-red' : rr < 0.95 ? 'flag-gold' : 'flag-grn';
  return rr > 2 ? 'flag-red' : rr > 1.05 ? 'flag-gold' : 'flag-grn';
}

function row(cls: string, label: string, value: string): string {
  return `<div class="az-result-row ${cls}"><span class="rl">${label}</span><span class="rv">${value}</span></div>`;
}

function cite(src: string): string {
  return `<div class="az-cite">${src}</div>`;
}

function wrap(...items: string[]): string {
  return `<div class="az-result">${items.join('')}</div>`;
}

/** one entry of public/data/hp2030_benchmarks.json: 'hp2030' = a Healthy People 2030 objective, 'parity' = the White non-Hispanic Nebraska value, 'national_comparison' = the U.S. value (a comparison, not a goal); target is null when none exists, year is null unless the objective has one */
/** the typed statewide RENTER cost-burden share (analyze_supplemental_data.json UP-5, a renter figure only) for the two groups it covers, else null */
function renterBurdenSupp(race: string): number | null {
  const s = supplementalData['UP-5'] as unknown as Record<string, number | undefined>;
  const v = race === 'black' ? s.ne_black_cost_burden_pct : race === 'white' ? s.ne_white_cost_burden_pct : undefined;
  return typeof v === 'number' ? v : null;
}
type HP2030Entry = { target: number | null; year: number | null; objective_id: string; direction: string; benchmark_type?: string; applies_to: string };
/** only a direct Healthy People 2030 objective is a target a group can be "on or off track" against */
function isHp2030Target(b: HP2030Entry | undefined): b is HP2030Entry & { target: number } {
  return !!b && b.target != null && Number.isFinite(Number(b.target)) && (b.benchmark_type ?? 'hp2030') === 'hp2030';
}
/** a Healthy People 2030 objective from the benchmark file (target, objective id, year); null when the key is missing, has no numeric target or is not an HP2030 objective. Nothing in a sentence is typed. */
function hpEntry(key: string): { target: number; id: string; year: number | null } | null {
  const b = (HP2030_RAW as unknown as Record<string, HP2030Entry>)[key];
  return isHp2030Target(b) ? { target: Number(b.target), id: b.objective_id, year: b.year ?? null } : null;
}
const POV_BM = 'economics.acs_ne_poverty_rate_black_vs_white_2023';
const INS_BM = 'health.acs_ne_uninsured_black_vs_white_nh_2023';
const GRAD_BM = 'education.nde_ne_graduation_rate_state_2024_2025';
const hpLabel = (key: string, what: string): string => { const e = hpEntry(key); return e ? `${what} vs HP2030 ${e.id} target (${e.target}%)` : `${what} (no numeric HP2030 target in the benchmark file)`; };
function bmk(key: string, unit = '%'): string {
  const b = (HP2030_RAW as unknown as Record<string, HP2030Entry>)[key];
  if (!b || b.target == null || !Number.isFinite(Number(b.target))) return '';
  const type = b.benchmark_type ?? 'hp2030';
  const dir = b.direction === 'decrease' ? '↓' : '↑';
  // '$' is a prefix (the income and home-value targets had no unit at all: live re-test B-05); '%', 'x', '' are suffixes
  const n = Number(b.target).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const shown = unit === '$' ? `$${n}` : `${n}${unit}`;
  // the label says what the number is: a parity value or a U.S. comparison is never called an HP2030 target, and no year is printed when the entry has none ("by null")
  const label = type === 'parity' ? 'White non-Hispanic Nebraska value (parity benchmark)' : type === 'national_comparison' ? 'U.S. comparison value (not a goal)' : `HP2030 Target (${b.objective_id})`;
  const arrow = type === 'hp2030' ? `${dir} ` : '';
  const when = b.year != null ? ` by ${b.year}` : '';
  return `<div class="az-cite" style="border-left:3px solid #0071BC;margin-top:4px"><strong>${label}:</strong> ${arrow}${shown}${when}</div>`;
}
const IND_BENCHMARK: Record<string, string> = {
  'acs5_2024.uninsured': 'health.acs_ne_uninsured_black_vs_white_nh_2023',
  'acs5_2024.poverty_rate': 'economics.acs_ne_poverty_rate_black_vs_white_2023',
  'acs5_2024.homeownership': 'economics.homeownership_2023',
  'acs5_2024.bachelor_s_or_higher_25': 'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023',
  'economics.acs_ne_poverty_rate_black_vs_white_2023': 'economics.acs_ne_poverty_rate_black_vs_white_2023',
  'economics.acs_ne_rent_cost_burden_30plus_2023': 'economics.acs_ne_rent_cost_burden_30plus_2023',
  'economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023': 'economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023',
  'economics.hmda_ne_2023_denial_rate_black_vs_white': 'economics.hmda_ne_2023_denial_rate_black_vs_white',
  'economics.evictionlab_ne_filing_rate': 'economics.evictionlab_ne_filing_rate',
  'economics.homeownership_2023': 'economics.homeownership_2023',
  'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023': 'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023',
  'education.acs_ne_less_than_hs_black_vs_white_nh_2023': 'education.acs_ne_less_than_hs_black_vs_white_nh_2023',
  'education.nde_ne_graduation_rate_state_2024_2025': 'education.nde_ne_graduation_rate_state_2024_2025',
  'health.acs_ne_uninsured_black_vs_white_nh_2023': 'health.acs_ne_uninsured_black_vs_white_nh_2023',
  'health.hud_pit_ne_black_homelessness_rate': 'health.hud_pit_ne_black_homelessness_rate',
  'health.usda_lila_black_share': 'health.usda_lila_black_share',
  'infrastructure.acs_ne_broadband_subscription_2023': 'infrastructure.acs_ne_broadband_subscription_2023',
  'social_justice.vera_ne_jail_population_black_vs_white': 'social_justice.vera_ne_jail_population_black_vs_white',
};

const RACE_COLORS: Record<string, string> = {
  'NE State Avg': '#6B7280',
  'White': '#3B82F6',
  'Black': '#7C3AED',
  'Hispanic': '#F59E0B',
  'Asian': '#10B981',
  'AIAN': '#EF4444',
  'NHPI': '#06B6D4',
  'Two or more races': '#F97316',
  'Other': '#EC4899',
  'Composite of groups of color': '#6366F1',
};

const WHITE_NH_CODES = new Set(['WNH', 'W_NH', 'White alone, not Hispanic', 'White Non-Hispanic', 'White Alone, Non-Hispanic', 'White, Non-Hispanic', 'White alone, non-Hispanic']);
const RACE_CODE_TO_LABEL: Record<string, string> = {
  'B': 'Black', 'BLA': 'Black', 'Black or African American': 'Black', 'black': 'Black',
  'Black or African American alone': 'Black', 'Black/African American': 'Black',
  'W': 'White', 'WNH': 'White', 'WHI': 'White', 'W_NH': 'White', 'white': 'White',
  'White alone': 'White', 'White Non-Hispanic': 'White', 'White Alone, Non-Hispanic': 'White', 'White, Non-Hispanic': 'White',
  'H': 'Hispanic', 'HIS': 'Hispanic', 'Hispanic or Latino': 'Hispanic', 'hispanic': 'Hispanic',
  'Hispanic (any race)': 'Hispanic', 'Hispanic/Latino': 'Hispanic',
  'A': 'Asian', 'ASI': 'Asian', 'asian': 'Asian', 'Asian alone': 'Asian',
  'AIA': 'AIAN', 'AIAN': 'AIAN', 'American Indian or Alaska Native': 'AIAN', 'aian': 'AIAN',
  'American Indian and Alaska Native alone': 'AIAN', 'American Indian and Alaska Native': 'AIAN', 'American Indian/Alaska Native': 'AIAN',
  'NHP': 'NHPI', 'NHPI': 'NHPI', 'NHP_PI': 'NHPI', 'nhpi': 'NHPI',
  'Native Hawaiian and Other Pacific Islander alone': 'NHPI', 'Native Hawaiian and Other Pacific Islander': 'NHPI', 'Native Hawaiian/Pacific Islander': 'NHPI',
  'MUL': 'Two or more races', 'TOM': 'Two or more races', 'multiracial': 'Two or more races',
  'Two or more races': 'Two or more races', 'Two or More Races': 'Two or more races',
  'TWO_PLUS': 'Two or more races', 'Two or more races alone': 'Two or more races',
  'O': 'Other', 'OTH': 'Other', 'OTHER': 'Other', 'other': 'Other', 'Other': 'Other',
  'Some other race alone': 'Other', 'Other race': 'Other',
  'ASIAN': 'Asian', 'American Indian / Alaska Native': 'AIAN',
  'Black alone': 'Black', 'Black alone, not Hispanic': 'Black',
  'White alone, not Hispanic': 'White',
  'American Indian / Alaska Native alone': 'AIAN',
  'All races': 'NE State Avg',
  'UNKNOWN': 'Unknown/Not reported', 'Unknown': 'Unknown/Not reported',
  'Multiple races': 'Two or more races', 'Mixed/other': 'Two or more races', 'Multiracial': 'Two or more races', 'More than one race': 'Two or more races', 'Multiracial NH': 'Two or more races',
  'Native Hawaiian / Pacific Islander': 'NHPI', 'Native Hawaiian / Pacific Islander alone': 'NHPI',
  'Asian + Pacific Islander': 'Asian', 'AAPI': 'Asian',
  'Native American': 'AIAN', 'American Indian': 'AIAN',
  'Other/Two+ races': 'Two or more races',
  'American Indian/Alaska Native alone': 'AIAN',
  'Asian + NHPI': 'Asian',
  'Hispanic or Latino (any race)': 'Hispanic',
  'TOT': 'NE State Avg', 'total': 'NE State Avg', 'ne_state_avg': 'NE State Avg',
  'Nebraska State Average': 'NE State Avg', 'NE State Average': 'NE State Avg', 'Total': 'NE State Avg', 'TOTAL': 'NE State Avg',
  I: 'AIAN', M: 'Two or more races', P: 'NHPI', ALL: 'NE State Avg', POC: 'Composite of groups of color',
};

const LABEL_TO_RACE_KEY: Record<string, string> = {
  'NE State Avg': 'ne_state_avg', 'Black': 'black', 'White': 'white',
  'Hispanic': 'hispanic', 'Asian': 'asian', 'AIAN': 'aian',
  'NHPI': 'nhpi',
  'White alone': 'white', 'White Non-Hispanic': 'white', 'White Alone, Non-Hispanic': 'white', 'White, Non-Hispanic': 'white',
  'Black or African American alone': 'black', 'Black or African American': 'black', 'Black/African American': 'black',
  'Hispanic (any race)': 'hispanic', 'Hispanic or Latino': 'hispanic', 'Hispanic/Latino': 'hispanic',
  'Asian alone': 'asian',
  'American Indian and Alaska Native alone': 'aian', 'American Indian and Alaska Native': 'aian',
  'American Indian or Alaska Native': 'aian', 'American Indian/Alaska Native': 'aian',
  'Native Hawaiian and Other Pacific Islander alone': 'nhpi', 'Native Hawaiian and Other Pacific Islander': 'nhpi',
  'Native Hawaiian/Pacific Islander': 'nhpi',
  'Two or more races': 'multiracial', 'Two or More Races': 'multiracial',
  'TWO_PLUS': 'multiracial', 'Two or more races alone': 'multiracial',
  'Other': 'other', 'Some other race alone': 'other', 'Other race': 'other',
  'Composite of groups of color': 'poc', 'ASIAN': 'asian', 'American Indian / Alaska Native': 'aian',
  'Nebraska State Average': 'ne_state_avg', 'NE State Average': 'ne_state_avg',
  'Total': 'ne_state_avg', 'TOT': 'ne_state_avg', 'total': 'ne_state_avg',
};

const RACE_LABELS: Record<string, string> = {
  black: 'Black', white: 'White', hispanic: 'Hispanic', asian: 'Asian',
  aian: 'AIAN', nhpi: 'NHPI', multiracial: 'Two or more races', other: 'Other',
  poc: 'Composite of groups of color', ne_state_avg: 'NE State Avg',
};

type ToolPrimaryCfg = { id: string; label: string; unit: string; hp2030Key?: string; /** the geography the chart plots, set when the chart is built (R4-2) */ geo?: string };

// Unemployment by race comes from two different series: EPI (2026Q2; Black, Hispanic, White, Asian+NHPI) and ACS 2020-2024
// (adds AIAN, multiracial). A card uses ONE of them for text, chart and comparison, and names it (live re-test B-02).
const EPI_UNEMP_ID = 'economics.unemployment_race_epi';
const ACS_UNEMP_ID = 'acs_unemployment_rate';
const EPI_UNEMP_SERIES = 'EPI State Unemployment by Race, 2026Q2';
// the state-level acs_unemployment_rate rows are the ACS 2019–2023 release (their own vintage field and source file say so): live re-test #4, R4-6
const ACS_UNEMP_SERIES = 'ACS 2019–2023 5-year estimates';
// Homeownership likewise: the pooled ACS 2020-2024 series first, the single-release 2023 series only if it is missing
const HOWN_VINTAGE = 'ACS 2020–2024';

const TOOL_PRIMARY: Record<string, ToolPrimaryCfg> = {
  ph1: { id: 'health.allcause_mortality_age_adjusted', label: 'All-Cause Mortality (per 100K)', unit: '/100K' },
  ph2: { id: 'acs5_2024.uninsured', label: 'Uninsured Rate (%)', unit: '%', hp2030Key: 'health.acs_ne_uninsured_black_vs_white_nh_2023' },
  ph3: { id: 'acs5_2024.uninsured', label: 'Uninsured Rate (%)', unit: '%', hp2030Key: 'health.acs_ne_uninsured_black_vs_white_nh_2023' },
  ph4: { id: 'acs5_2024.uninsured', label: 'Uninsured Rate — Healthcare Access Proxy (%)', unit: '%', hp2030Key: 'health.acs_ne_uninsured_black_vs_white_nh_2023' },
  ph5: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  up1: { id: 'acs5_2024.homeownership', label: 'Homeownership Rate (%)', unit: '%' },
  up2: { id: 'acs5_2024.homeownership', label: 'Homeownership Rate (%)', unit: '%' },
  // no hp2030Key: the poverty-rate target does not belong on a representation-ratio chart (live re-test B-07)
  up3: { id: 'housing.pit_overall_homeless_representation_ratio', label: 'Homeless Representation Ratio', unit: 'x' },
  up4: { id: 'acs5_2024.median_home_value', label: 'Median Home Value ($)', unit: '$' },
  up5: { id: 'acs5_2024.homeownership', label: 'Homeownership Rate (%)', unit: '%' },
  cp1: { id: 'economics.abs_employer_firms_share_race', label: 'Employer-Owned Firms Share by Race (%)', unit: '%' },
  cp2: { id: 'economics.abs_employer_firms_share_race', label: 'Employer-Owned Firms Share by Race (%)', unit: '%' },
  cp3: { id: 'economics.unemployment_race_epi', label: 'Unemployment Rate (%)', unit: '%' },
  cp4: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  cp5: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  ec1: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  ec2: { id: 'economics.unemployment_race_epi', label: 'Unemployment Rate (%)', unit: '%' },
  // EC-3 is the Business Formation Gap: it charts employer firms, not mortgage denial (that is EC-4's chart)
  ec3: { id: 'economics.abs_employer_firms_share_race', label: 'Employer-Owned Firms Share by Race (%)', unit: '%' },
  ec4: { id: 'economics.hmda_home_purchase_denial_race_2024', label: 'Mortgage Denial Rate (%)', unit: '%' },
  ec5: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  gw1: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  gw2: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  gw3: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%' },
  gw4: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  gw5: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  // cl1 (Disparate Impact Calculator) has no chart: a poverty chart under a four-fifths-rule card was unrelated (D-12)
  cl2: { id: 'social_justice.juvenile_placement_race_share', label: 'Juvenile Placement Rate (%)', unit: '%' },
  cl3: { id: 'acs5_2024.homeownership', label: 'Homeownership Rate (%)', unit: '%' },
  cl4: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  cl5: { id: 'social_justice.juvenile_placement_race_share', label: 'Juvenile Placement Rate (%)', unit: '%' },
  // Criminal Justice
  cj1: { id: 'social_justice.juvenile_placement_race_share', label: 'Juvenile Placement Share by Race (%)', unit: '%' },
  cj2: { id: 'social_justice.jail_booking_race_share', label: 'Jail Booking Share by Race (%)', unit: '%' },
  cj3: { id: 'social_justice.nibrs_arrestees_share_race', label: 'Arrestees Share by Race (NIBRS, %)', unit: '%' },
  cj5: { id: 'social_justice.juvenile_placement_race_share', label: 'Juvenile Placement Share by Race (%)', unit: '%' },
  bb1: { id: 'acs5_2024.broadband_subscription', label: 'Broadband Subscription Rate (%)', unit: '%' },
  tr1: { id: 'acs5_2024.public_transit_commute', label: 'Public Transit Commute Rate (%)', unit: '%' },
  // Forecasting
  fc1: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  fc2: { id: 'acs5_2024.uninsured', label: 'Uninsured Rate (%)', unit: '%', hp2030Key: 'health.acs_ne_uninsured_black_vs_white_nh_2023' },
  fc3: { id: 'education.graduation_4yr_cohort_race', label: '4-Year Graduation Rate (%)', unit: '%' },
  fc4: { id: 'social_justice.jail_booking_race_share', label: 'Jail Booking Share by Race (%)', unit: '%' },
  fc5: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  // Geographic & Spatial
  gs1: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  gs2: { id: 'acs5_2024.homeownership', label: 'Homeownership Rate (%)', unit: '%' },
  gs3: { id: 'education.graduation_4yr_cohort_race', label: '4-Year Graduation Rate (%)', unit: '%' },
  gs4: { id: 'acs5_2024.uninsured', label: 'Uninsured Rate (%)', unit: '%', hp2030Key: 'health.acs_ne_uninsured_black_vs_white_nh_2023' },
  gs5: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  // Demographics
  dm1: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  dm2: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  dm3: { id: 'education.graduation_4yr_cohort_race', label: 'Educational Attainment by Race (%)', unit: '%' },
  dm4: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%' },
  dm5: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  // Civic Engagement
  cv1: { id: 'civic.voter_registration', label: 'Voter Registration Rate (%)', unit: '%', hp2030Key: 'civic.voter_registration' },
  cv2: { id: 'civic.voter_turnout', label: 'Voter Turnout Rate (%)', unit: '%', hp2030Key: 'civic.voter_turnout' },
  cv3: { id: 'acs5_2024.broadband_subscription', label: 'Broadband Subscription Rate (%)', unit: '%' },
  cv4: { id: 'economics.abs_employer_firms_share_race', label: 'Employer-Owned Firms Share by Race (%)', unit: '%' },
  cv5: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate — Civic Context (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  // REI Scorecard
  rei1: { id: 'rei_scores', label: 'Racial Equity Index Score', unit: '/100' },
  // Workforce Development
  wf1: { id: 'economics.unemployment_race_epi', label: 'Unemployment Rate (%)', unit: '%' },
  wf2: { id: 'acs5_2024.median_earnings_workers_16', label: 'Median Annual Earnings ($)', unit: '$' },
  wf3: { id: 'economics.abs_employer_firms_share_race', label: 'Employer-Owned Firms Share (%)', unit: '%' },
  wf4: { id: 'acs5_2024.snap_households', label: 'SNAP Recipient Households (%)', unit: '%' },
  wf5: { id: 'economics.unemployment_race_epi', label: 'Unemployment Rate (%)', unit: '%' },
  // Social Services (ss1-ss5) tools reuse other domains' run functions (see onRun wiring below);
  // these aliases give the reused charts/CSV export a config under the SS tool's own id too.
  ss1: { id: 'acs5_2024.median_household_income', label: 'Median Household Income ($)', unit: '$' },
  ss2: { id: 'acs5_2024.poverty_rate', label: 'Poverty Rate (%)', unit: '%', hp2030Key: 'economics.acs_ne_poverty_rate_black_vs_white_2023' },
  ss3: { id: 'acs5_2024.snap_households', label: 'SNAP Recipient Households (%)', unit: '%' },
  ss4: { id: 'acs5_2024.uninsured', label: 'Uninsured Rate (%)', unit: '%', hp2030Key: 'health.acs_ne_uninsured_black_vs_white_nh_2023' },
  ss5: { id: 'economics.unemployment_race_epi', label: 'Unemployment Rate (%)', unit: '%' },
};

type AllraceItem = { indicator_id: string; race_code: string; value: number };
type ToolDataMap = Record<string, { allrace: AllraceItem[] }>;

/** Full reader label of an indicator id, with its source / year (the picker's variant), never shortened. */
function optionLabel(id: string): string {
  const opt = INDICATOR_OPTIONS.indicators.find(i => i.id === id);
  const raw = opt?.label ?? indicatorLabel(id) ?? undefined;
  // the picker data names this series by its release year; every card names the years it covers: "(ACS 2020–2024)" (live re-test R4-6)
  return fullLabel(raw != null ? currentVintageLabel(id, raw) : raw, id);
}
/** the indicator picker's items, with the same vintage name the cards use */
const PICKER_INDICATORS = INDICATOR_OPTIONS.indicators.map(i => ({ ...i, label: currentVintageLabel(i.id, i.label) }));

/** a legacy single-release series and the 2020–2024 series that replaces it: a table lists the current one only */
const SUPERSEDED_BY: Record<string, string> = {
  'economics.acs_ne_poverty_rate_black_vs_white_2023': 'acs5_2024.poverty_rate',
  'health.acs_ne_uninsured_black_vs_white_nh_2023': 'acs5_2024.uninsured',
  'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023': 'acs5_2024.bachelor_s_or_higher_25',
  'economics.homeownership_2023': 'acs5_2024.homeownership',
  // the state-level acs_* rows are the 2019–2023 release (mixed with a 2022 all-races row): a second poverty row beside the 2020–2024 one
  'acs_poverty_rate': 'acs5_2024.poverty_rate',
  'acs_homeownership_rate': 'acs5_2024.homeownership',
  'acs_median_household_income': 'acs5_2024.median_household_income',
};

/** GW-3 (comparable outcomes): the chart is the same indicator as the baseline row of the text, for every program type (R6-3: it was always the poverty rate) */
const GW3_PRIMARY: Record<string, ToolPrimaryCfg> = {
  'Workforce Development': { id: EPI_UNEMP_ID, label: 'Unemployment Rate (%)', unit: '%' },
  'Housing Stability': { id: 'acs5_2024.homeownership', label: `Homeownership Rate (%) — ${ACS_VINTAGE}`, unit: '%' },
  'Education Access': { id: 'education.graduation_4yr_cohort_race', label: 'Four-Year Graduation Rate (%)', unit: '%' },
  'Health Access': { id: 'acs5_2024.uninsured', label: `Uninsured Rate (%) — ${ACS_VINTAGE}`, unit: '%' },
};

export type ZctaBwGap = { status: 'ok' | 'not_enough_data'; pairs?: number; median_rr?: number; sig_worse?: number; reason?: string; top?: Array<{ label: string; black: number; white: number; year: number | string }> };

interface Props {
  data: IndicatorRow[]; countyData?: IndicatorRow[]; toolData: ToolDataMap; zctaGaps: Record<string, number>; /** zcta_black_white_gap.json zctas: per ZIP, status 'ok' with the gap or 'not_enough_data' with a reason */ zctaBwGap?: Record<string, ZctaBwGap>; defaultDomain?: string;
  /** whether the data files have arrived: a tool never runs on the empty tables rendered while they download (R6-1) */
  dataStatus?: 'ready' | 'loading' | 'failed';
}

/** Tool input row: a visible <label> tied to its control(s) so screen readers announce the control by that label.
 *  Every select/input child without its own aria-label receives a shared generated id. */
function AzField({ label, children }: { label: string; children: ReactNode }) {
  const baseId = useId();
  let n = 0;
  const wired = Children.map(children, child => {
    if (!isValidElement(child)) return child;
    const p = child.props as { id?: string; 'aria-label'?: string };
    if ((child.type === 'select' || child.type === 'input') && !p['aria-label'] && !p.id) {
      const id = n === 0 ? baseId : baseId + '-' + n;
      n += 1;
      return cloneElement(child as ReactElement<{ id?: string }>, { id });
    }
    return child;
  });
  return <div className="az-field"><label htmlFor={baseId}>{label}</label>{wired}</div>;
}

export default function AnalyzeClient({ data, countyData, toolData, zctaGaps, zctaBwGap, defaultDomain = 'all', dataStatus = 'ready' }: Props) {
  const [outputs, setOutputs] = useState<Record<string, string>>({});
  // Set by cv() when a tool's result actually used one of the pooled 2020-2024 ACS indicators;
  // read and reset by out() so the disclosure applies only to that one result, not a later one.
  const cvUsedPooledEstimateRef = useRef(false);
  // Which geography each cv() lookup in the current tool run came from (county / city rows vs statewide fallback), so a card
  // can say which geography each figure came from (live-test D-07/D-08; round 7: per input, not per card).
  // local = from the selected county / city; missing = the place has a series for it but no published value here; state = no county or
  // city series exists, so the statewide figure is shown. Each input is resolved on its own (nothing is re-run on statewide data).
  const cvScopeRef = useRef<{ local: string[]; missing: string[]; state: string[]; years: number[]; localNums: string[]; stateNums: string[]; /** source line of figures that are not the ACS shard series (the REI scorecard) */ localSourceText?: string }>({ local: [], missing: [], state: [], years: [], localNums: [], stateNums: [] });
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [domain, setDomain] = useState(defaultDomain);
  // ?domain=... / ?domains=... (including old slugs such as justice or workforce) selects the matching tool group
  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    const raw = qs.get('domain') ?? qs.get('domains');
    if (!raw) return;
    const want = canonicalDomain(raw.split(',')[0]);
    const toolGroup: Record<string, string> = { housing: 'urban', workforce_development: 'workforce_development' };
    const target = toolGroup[want] ?? want;
    if (target === 'all' || TOOLS.some(t => t.domain === target)) setDomain(target);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [indSearch, setIndSearch] = useState('');
  const [selectedGeo, setSelectedGeo] = useState<string>('state');
  const [selectedGeoId, setSelectedGeoId] = useState<string>('NE');
  // why a figure is missing for a place (suppressed by the source for small numbers, not published ...): the pipeline's availability files, once per page
  const [availability, setAvailability] = useState<AvailabilityData | null>(null);
  useEffect(() => {
    let live = true;
    loadCellAvailability((u) => fetchData(u).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })).then((a) => { if (live) setAvailability(a); });
    return () => { live = false; };
  }, []);
  // a place chosen in the place search: any of the 622 places with a shard, not only the ten cities the select lists (R9, F4)
  const [pickedPlace, setPickedPlace] = useState<{ id: string; display: string } | null>(null);
  const [chartData, setChartData] = useState<Record<string, Array<{ race_group: string; rate: number }>>>({});
  // the indicator each chart was actually drawn from (a card may switch series with the focus group)
  const [chartCfg, setChartCfg] = useState<Record<string, ToolPrimaryCfg>>({});
  const [availableYears, setAvailableYears] = useState<number[]>([2018,2019,2020,2021,2022,2023,2024]);
  const [selectedYear, setSelectedYear] = useState<number>(2024);
  const [purify, setPurify] = useState<((s: string) => string) | null>(null);
  // Dynamic race comparison ? no hardcoded Black/White; user-selectable focal/reference
  const [focusRace, setFocalRace] = useState<string>('black');
  const [compareRace, setReferenceRace] = useState<string>('white');
  // Aliases so older helper functions continue to work under either name
  const setFocusRace = setFocalRace;
  const setCompareRace = setReferenceRace;
  useEffect(() => {
    fetchAvailableYears().then(setAvailableYears).catch(() => {});
  }, []);
  // Large lookup tables are fetched only for the domains whose tools need them, not bundled into every analyze page.
  const [reiScores, setReiScores] = useState<ReiScoreRow[] | null>(reiScoresCache);
  useEffect(() => {
    if (reiScores || (domain !== 'demographics' && domain !== 'all')) return;
    let alive = true;
    loadReiScores().then((d) => { if (alive) setReiScores(d); }, () => {});
    return () => { alive = false; };
  }, [domain, reiScores]);
  // the selected county's or city's own shard (loaded when it is selected; never more than one)
  const [localGeo, setLocalGeo] = useState<{ geoId: string; status: 'ready' | 'failed'; rows: IndicatorRow[]; population: LocalPopulation | null } | null>(null);
  // Statewide CPS voter registration / turnout rows (civic tools only)
  const [cpsRows, setCpsRows] = useState<CpsRow[] | null>(null);
  useEffect(() => {
    if (cpsRows || (domain !== 'civic' && domain !== 'all')) return;
    let alive = true;
    loadCivicCpsRows().then((r) => { if (alive) setCpsRows(r); }, () => {});
    return () => { alive = false; };
  }, [domain, cpsRows]);
  useEffect(() => {
    if (!geoShardTarget(selectedGeoId)) return;
    let alive = true;
    loadGeoShard(selectedGeoId).then(
      (shard) => { if (alive) setLocalGeo({ geoId: selectedGeoId, status: 'ready', rows: shard.rows, population: shard.population }); },
      () => { if (alive) setLocalGeo({ geoId: selectedGeoId, status: 'failed', rows: [], population: null }); },
    );
    return () => { alive = false; };
  }, [selectedGeoId]);
  /** where the selected geography's shard stands: 'none' for Nebraska (nothing to load) */
  const localStatus: 'none' | 'loading' | 'ready' | 'failed' = geoShardTarget(selectedGeoId) == null ? 'none' : localGeo?.geoId === selectedGeoId ? localGeo.status : 'loading';
  useEffect(() => {
    import('dompurify').then(m => {
      const dp = m.default;
      setPurify(() => (s: string) => dp.sanitize(s));
    });
  }, []);

  // Sync global geography selector ? tool-level geo inputs (BUG-M3)
  useEffect(() => {
    const county = ALL_COUNTIES.find(c => c.id === selectedGeoId);
    const geoName = county ? county.name : 'Nebraska statewide';
    const countyShort = county ? county.name.replace(' County', '') : 'Nebraska statewide';
    setInputs(prev => ({ ...prev, 'ph1-county': countyShort, 'ph4-county': countyShort, 'cp1-county': countyShort, 'ec1-geo': geoName, 'ec2-geo': geoName, 'ec3-geo': geoName, 'ec4-geo': geoName, 'ec5-geo': geoName, 'wf1-geo': geoName, 'wf2-geo': geoName, 'wf3-geo': geoName, 'wf4-geo': geoName, 'wf5-geo': geoName }));
  }, [selectedGeoId]);

  const geoFilteredData = useMemo(() => {
    if (selectedGeoId === 'NE') return data;
    const normalizeId = (r: IndicatorRow): IndicatorRow =>
      LEGACY_LOCAL_IDS[r.indicator_id] ? { ...r, indicator_id: LEGACY_LOCAL_IDS[r.indicator_id] } : r;
    // the selected geography's shard first: where both it and a legacy county-file row exist, the verified shard row is the one buildCanMap reads
    const fromShard = localGeo && localGeo.geoId === selectedGeoId && localGeo.status === 'ready' ? localGeo.rows : [];
    const legacy = (countyData ?? []).filter((r: IndicatorRow) => r.geography_id === selectedGeoId);
    return [...fromShard, ...legacy, ...data.filter((r: IndicatorRow) => r.geography_id === selectedGeoId)].map(normalizeId);
  }, [data, countyData, selectedGeoId, localGeo]);

  const canMap = useMemo(() => buildCanMap(geoFilteredData), [geoFilteredData]);
  const neCanMap = useMemo(() => buildCanMap(data), [data]);
  /** the domain the statewide data files the county / city series under (the shards of a place with no published value carry no rows to say) */
  const stateDomainOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of data) if (LOCAL_ANALYZE_IDS.has(r.indicator_id) && r.domain && !m.has(r.indicator_id)) m.set(r.indicator_id, r.domain);
    return m;
  }, [data]);
  // Statewide reference figure for a race group, read from the loaded data (never typed into a message): used by the
  // "not available for this group" fallbacks so that every card quotes the same value as the tools themselves (live-test D-13).
  const POV_ID = 'acs5_2024.poverty_rate', UNI_ID = 'acs5_2024.uninsured', HOWN_ID = 'acs5_2024.homeownership';
  const nv = (id: string, race: string, dp = 1): string => {
    const c = neCanMap.get(id);
    const v = c ? (race === 'ne_state_avg' ? c.ne_state_avg : (c as unknown as Record<string, number | null | undefined>)[race]) : null;
    return v != null ? v.toFixed(dp) : 'n/a';
  };
  const HMDA_ID = 'economics.hmda_home_purchase_denial_race_2024', GRAD_ID = 'education.graduation_4yr_cohort_race';
  /** every group's statewide figure of a series, read from the loaded data ("Black x% | White y% ..."): replaces lists that used to be typed by hand */
  const statewideList = (id: string, sep = ' | ', dp = 1): string => {
    const c = (neCanMap.get(id) ?? realMap.get(id)) as unknown as Record<string, number | null | undefined> | undefined;
    if (!c) return 'not available in the loaded data';
    const parts = [['black', 'Black'], ['white', 'White'], ['hispanic', 'Hispanic'], ['asian', 'Asian'], ['aian', 'AIAN'], ['nhpi', 'NHPI'], ['multiracial', 'Two or more races'], ['ne_state_avg', 'NE Avg']]
      .map(([k, l]) => (c[k] != null ? `${l} ${(c[k] as number).toFixed(dp)}%` : null)).filter(Boolean);
    return parts.length ? parts.join(sep) : 'not available in the loaded data';
  };

  const realMap = useMemo(() => {
    type RaceEntry = { black: number | null; white: number | null; rr: number | null; hispanic?: number | null; asian?: number | null; aian?: number | null; nhpi?: number | null; multiracial?: number | null; other?: number | null; ne_state_avg?: number | null };
    const map = new Map<string, RaceEntry>();
    const whiteNh = new Set<string>();
    for (const tool of Object.values(toolData)) {
      for (const row of tool.allrace) {
        if (isImplausibleZero(row.indicator_id, row.value)) continue; // a 0 stored for a group is not a published rate (R4-7)
        if (!map.has(row.indicator_id)) map.set(row.indicator_id, { black: null, white: null, rr: null, hispanic: null, asian: null, aian: null, nhpi: null, multiracial: null, other: null, ne_state_avg: null });
        const entry = map.get(row.indicator_id)!;
        const rc = row.race_code;
        if ((rc === 'B' || rc === 'BLA') && entry.black == null) entry.black = row.value;
        // a series published for both "White alone" (W) and "White alone, not Hispanic" (WNH): prefer White alone, not Hispanic, the
        // White every other card and the economics page read (GW-2 printed White alone, 8.6% / $79,447, beside 8.4% / $79,885 elsewhere)
        else if ((rc === 'WNH' || rc === 'W_NH') && !whiteNh.has(row.indicator_id)) { entry.white = row.value; whiteNh.add(row.indicator_id); }
        else if ((rc === 'W' || rc === 'WHI') && entry.white == null) entry.white = row.value;
        else if ((rc === 'H' || rc === 'HIS') && entry.hispanic == null) entry.hispanic = row.value;
        else if ((rc === 'A' || rc === 'ASI' || rc === 'ASIAN') && entry.asian == null) entry.asian = row.value;
        else if ((rc === 'AIA' || rc === 'AIAN' || rc === 'I') && entry.aian == null) entry.aian = row.value;
        else if ((rc === 'NHP' || rc === 'NHPI' || rc === 'P') && entry.nhpi == null) entry.nhpi = row.value;
        else if ((rc === 'M' || rc === 'MUL' || rc === 'TWO_PLUS') && entry.multiracial == null) entry.multiracial = row.value;
        else if ((rc === 'O' || rc === 'OTH' || rc === 'OTHER') && entry.other == null) entry.other = row.value;
        else if ((rc === 'TOT' || rc === 'total' || rc === 'Total' || rc === 'ALL' || rc === 'All') && entry.ne_state_avg == null) entry.ne_state_avg = row.value;
      }
    }
    for (const [, v] of map) {
      // Use NE State Average as reference if available; fall back to white
      const refVal = (v.ne_state_avg != null && v.ne_state_avg > 0) ? v.ne_state_avg
        : (v.white != null && v.white > 0) ? v.white : null;
      if (v.black != null && refVal != null) v.rr = safeRateRatio({ value: v.black }, { value: refVal });
    }
    return map;
  }, [toolData]);

  const canonicalToolMap = useMemo(() => {
    const map = new Map<string, { black: number | null; white: number | null; rr: number | null; domain?: string; label?: string }>();
    for (const tool of Object.values(toolData)) {
      type CanItem = { indicator_id: string; black?: number | null; white?: number | null; rate_ratio?: number | null; domain?: string; label?: string };
      for (const item of ((tool as unknown as { canonical?: CanItem[] }).canonical ?? [])) {
        if (!map.has(item.indicator_id) && (item.black != null || item.white != null)) {
          const rr = item.rate_ratio != null && Number.isFinite(item.rate_ratio) && item.white !== 0 ? item.rate_ratio : null;
          map.set(item.indicator_id, { black: isImplausibleZero(item.indicator_id, item.black) ? null : item.black ?? null, white: isImplausibleZero(item.indicator_id, item.white) ? null : item.white ?? null, rr, domain: item.domain, label: item.label });
        }
      }
    }
    return map;
  }, [toolData]);

  const neocCharges = useMemo(() => {
    const seen = new Set<number>();
    const years: number[] = [];
    for (const tool of Object.values(toolData)) {
      for (const row of tool.allrace) {
        if (row.indicator_id === 'neoc.race_charges_fepa_annual' && row.race_code === 'total') {
          if (!seen.has(row.value)) { seen.add(row.value); years.push(row.value); }
        }
      }
    }
    return years.sort((a, b) => b - a);
  }, [toolData]);

  type CvResult = { black: number | null; white: number | null; rr: number | null; focal: number | null; ref: number | null; hispanic?: number | null; asian?: number | null; aian?: number | null; nhpi?: number | null; multiracial?: number | null; other?: number | null; ne_state_avg?: number | null; poc?: number | null };

  // Extract a named race group value from any CvResult / CanSummary
  function getGroupValue(c: CvResult | CanSummary | null, race: string): number | null {
    if (!c) return null;
    switch (race) {
      case 'black': return c.black ?? null;
      case 'white': return c.white ?? null;
      case 'hispanic': return (c as CvResult).hispanic ?? null;
      case 'asian': return (c as CvResult).asian ?? null;
      case 'aian': return (c as CvResult).aian ?? null;
      case 'nhpi': return (c as CvResult).nhpi ?? null;
      case 'multiracial': return (c as CvResult).multiracial ?? null;
      case 'other': return (c as CvResult).other ?? null;
      case 'ne_state_avg': return (c as CvResult).ne_state_avg ?? null;
      case 'poc': return (c as CvResult).poc ?? null;
      default: return (c as unknown as Record<string, number | null>)[race] ?? null;
    }
  }

  // Dynamic rate ratio: focusRace / compareRace (uses component state ? no hardcoded Black/White)
  function getDynRR(c: CvResult | CanSummary | null): number | null {
    return dynRateRatio(c as unknown as Record<string, number | null | undefined> | null, focusRace, compareRace);
  }

  // Human-readable labels for the selected races
  const RACE_SLUG_TO_LABEL: Record<string, string> = RACE_LABELS;
  const fLabel = RACE_LABELS[focusRace] ?? focusRace;
  const cLabel = RACE_LABELS[compareRace] ?? compareRace;
  const RACE_SELECTOR_OPTIONS = [
    { key: 'black', label: 'Black' }, { key: 'white', label: 'White' },
    { key: 'hispanic', label: 'Hispanic' }, { key: 'asian', label: 'Asian' },
    { key: 'aian', label: 'AIAN' }, { key: 'nhpi', label: 'NHPI' },
    { key: 'multiracial', label: 'Two or more races' }, { key: 'other', label: 'Other' },
    { key: 'ne_state_avg', label: 'NE State Avg' },
  ];
  const getA = (c: CvResult | CanSummary | null) => getGroupValue(c, focusRace);
  const getB = (c: CvResult | CanSummary | null) => getGroupValue(c, compareRace);

  // These 4 indicators' race-group figures are a pooled 2020-2024 ACS 5-year estimate (IPUMS
  // microdata, person-weighted across 5 release years), not a single ACS release — confirmed by
  // cross-referencing a fresh single-year 2023 API pull in canonical_extended.json ("Fresh 2023
  // vintage; confirms 2020-2024 pooled canonical value"). The companion "All races"/NE State Avg
  // figure for the same indicator_id may come from a different vintage. `out()` below appends a
  // disclosure automatically whenever a tool's result actually used one of these — set here,
  // inside cv() itself, so a `cv(a) ?? cv(b)` fallback chain only flags it when the pooled id is
  // the one that actually resolved, not whenever it merely appears in a chain.
  const POOLED_RACE_INDICATOR_IDS = new Set([
    'acs5_2024.poverty_rate', 'acs5_2024.homeownership',
    'acs5_2024.median_household_income', 'acs5_2024.bachelor_s_or_higher_25',
  ]);

  function noteScope(id: string, scope: 'local' | 'missing' | 'state') {
    const label = currentVintageLabel(id, indicatorLabel(id) ?? indicatorLabel(id, canonicalToolMap.get(id)?.label) ?? optionLabel(id));
    const list = cvScopeRef.current[scope];
    if (!list.includes(label)) list.push(label);
    if (scope === 'local') {
      const yr = Number(localGeo?.rows.find(r => r.indicator_id === id)?.year);
      if (Number.isFinite(yr) && !cvScopeRef.current.years.includes(yr)) cvScopeRef.current.years.push(yr);
    }
  }

  /** the ids that have a county / city series: the table of lib/analyze-geo-shard plus whatever the legacy county files carry */
  const localCapable = useMemo(() => {
    const set = new Set<string>(LOCAL_ANALYZE_IDS);
    // the legacy county files carry rows with an empty indicator id (544 in the education file): an empty id is no series (R9, F2)
    for (const r of countyData ?? []) { const id = LEGACY_LOCAL_IDS[r.indicator_id] ?? r.indicator_id; if (id) set.add(id); }
    return set;
  }, [countyData]);
  /** is `id` (or the current series it was superseded by) one the selected county / city publishes? */
  const hasLocalSeries = (id: string): boolean => localCapable.has(id) || (id in SUPERSEDED_BY && localCapable.has(SUPERSEDED_BY[id]));
  /**
   * The line for a figure the card cannot show. A county / city that has the series but no published value says so; Nebraska (or an
   * input with no county / city series) shows the statewide average read from the data, never a typed approximation.
   */
  function noValue(id: string, dollars = false): string {
    const place = selectedGeoName();
    if (place && hasLocalSeries(id)) return unpublishedFigureLine(availability, id, /^\d{5}$/.test(selectedGeoId) ? 'county' : 'place', focusRace, place, fLabel) ?? `Not published for ${place} for ${fLabel} (small group, suppressed or unreliable estimate)`;
    const avg = neCanMap.get(id)?.ne_state_avg;
    return avg != null ? `NE State Avg: ${dollars ? fmtDollar(avg) : `${fmt(avg, 1)}%`} — no published figure for ${fLabel}` : `No published figure for ${fLabel}`;
  }
  /**
   * R12 (L2): the fallback lines of the older cards were written for Nebraska ("... not separately tabulated for the group in ACS 5-year NE", then a
   * list "Available NE ACS Race Data" that includes the group). Selected for a county or city, that first sentence contradicts the list that
   * follows: the place has no value for the group, Nebraska does. fbNo / fbList say that: "Not published for Black in Archer CDP, NE", and the
   * Nebraska figures are introduced as statewide, not the place.
   */
  const fbNo = (neText: string): string => { const place = selectedGeoName(); return place ? `Not published for ${fLabel} in ${place}` : neText; };
  const fbList = (neLabel: string): string => { const place = selectedGeoName(); if (!place) return neLabel; const rest = neLabel.replace(/^Available NE /, ''); return rest === 'Data' ? `Nebraska statewide, not ${place}` : `Nebraska statewide, not ${place}: ${rest}`; };
  /**
   * R13: the geography a county-table tool (EC-1..EC-4, WF-1..WF-4) titles its rows with: the county of its own select, the city or place picked in
   * the banner (the select lists counties only, so it said "Nebraska statewide" over Omaha's figures), else Nebraska statewide.
   */
  function toolGeo(key: string): string {
    if (selectedGeoId !== 'NE' && !ALL_COUNTIES.some(c => c.id === selectedGeoId)) return selectedGeoName() ?? 'Nebraska statewide';
    return inp(key, 'Nebraska statewide');
  }
  /** R9 re-test F2: " — Nebraska statewide" for the title of a row of a statewide-only card when a county or city is selected; nothing for Nebraska */
  const swSuffix = (): string => (selectedGeoName() ? ' — Nebraska statewide' : '');
  /** R13: "Nebraska statewide, not <place>: " in front of a Nebraska figure printed beside a "Not published for ... in <place>" line; nothing for Nebraska */
  const stateTag = (): string => { const p = selectedGeoName(); return p ? `Nebraska statewide, not ${p}: ` : ''; };
  /** R13: the opening of a row whose input the place does not publish for the group, with the Nebraska list that follows named statewide; nothing for Nebraska, whose rows keep their own text */
  const noPlacePrefix = (): string => { const p = selectedGeoName(); return p ? `Not published for ${fLabel} in ${p}. Nebraska statewide, not ${p}: ` : ''; };
  /** the statewide race list of a series, read from the loaded data (the old rows typed this list's words by hand in six places) */
  const raceList = (id: string, colon = false): string => `NE State Avg${colon ? ':' : ''} ${nv(id,'ne_state_avg')}% — race-specific: Black ${nv(id,'black')}%, Hispanic ${nv(id,'hispanic')}%, AIAN ${nv(id,'aian')}%, White ${nv(id,'white')}%, Asian ${nv(id,'asian')}%`;
  /** the statewide median household income, read from the loaded data (CP-5 typed "~$67,000") */
  const neAvgDollars = (id: string): string | null => { const a = neCanMap.get(id)?.ne_state_avg; return a != null ? fmtDollar(a) : null; };
  /**
   * R13 (G1): one row of a card that resolves each of its inputs for the selected place: the place's own value; "Not published for <group> in
   * <place>" (with the Nebraska list, labelled statewide, when the card has one); or the Nebraska value under a "Nebraska statewide" label.
   * Nebraska keeps the rows it always had (no row for an input without a value, the typed fallback list where the card has one).
   */
  function placeRow(label: string, x: StmtInput, shown: (c: CvResult) => string, listFallback = '', cls = 'flag-red'): string {
    const place = selectedGeoName();
    if (x.c) return row(cls, place && x.scope === 'state' ? `${label} — Nebraska statewide` : label, shown(x.c));
    if (place && x.scope === 'missing') return row('flag-gold', label, `Not published for ${fLabel} in ${place}${listFallback ? `. Nebraska statewide, not ${place}: ${listFallback}` : ''}`);
    return listFallback ? row('flag-gold', label, listFallback) : '';
  }
  /** a statewide figure that has no indicator id (a supplemental table such as KFF Medicaid): named in the card's statewide-only list (R12, L3) */
  /** a card input that is the selected place's own figure but not an ACS shard series (the REI scorecard): counted as local, with its own source line (R-2 a14) */
  function noteLocalOwn(label: string, sourceText: string) {
    if (selectedGeoId === 'NE') return;
    const list = cvScopeRef.current.local;
    if (!list.includes(label)) list.push(label);
    cvScopeRef.current.localSourceText = sourceText;
  }
  function noteStateLabel(label: string) {
    if (selectedGeoId === 'NE') return;
    const list = cvScopeRef.current.state;
    if (!list.includes(label)) list.push(label);
  }
  /** where one input's figures come from for the selected geography */
  function scopeOfId(id: string): 'local' | 'missing' | 'state' {
    if (selectedGeoId === 'NE') return 'state';
    if (canMap.has(id)) return 'local';
    return hasLocalSeries(id) ? 'missing' : 'state';
  }

  /** how a card prints a figure (1 or 2 decimals; whole dollars from 1,000): the forms a printed row is matched against (R12, L3) */
  function numForms(v: number): string[] {
    return Math.abs(v) >= 1000 ? [String(Math.round(v))] : [String(Number(v.toFixed(1))), String(Number(v.toFixed(2)))];
  }
  /** remember the figures a county / city card took from the place ('local') or from Nebraska ('state'), so a printed row can be told apart */
  function recordNums(kind: 'local' | 'state', src: object) {
    if (selectedGeoId === 'NE') return;
    const bucket = kind === 'local' ? cvScopeRef.current.localNums : cvScopeRef.current.stateNums;
    for (const k of ['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other', 'ne_state_avg', 'poc']) {
      const v = (src as Record<string, unknown>)[k];
      if (typeof v === 'number' && Number.isFinite(v)) for (const f of numForms(v)) if (!bucket.includes(f)) bucket.push(f);
    }
  }
  /**
   * R12 (L3): in a card that mixes the place's figures with statewide ones, every row printed from a statewide figure says so. A row is
   * statewide when it prints a number taken from a statewide input, prints none taken from the place, and does not already say statewide /
   * Nebraska / state. (A card with no figure of the place carries one note and a "Nebraska statewide" chart instead of a label on each row.)
   */
  /**
   * R13: "NE State Avg: 7.2%" and "(... 15.5% NE Avg)" label the one figure beside them as Nebraska's; the label does not reach the other figures of
   * the row ("13.7% Black (vs 7.3% White, ... 15.5% NE Avg)" prints a statewide Black figure under a place title, and "NE" in it is no label).
   */
  const SELF_LABELLED_AVG = /[~$]?[\d,]+(?:\.\d+)?%?\s*NE (?:State )?Avg\b|\bNE (?:State )?Avg\b[^\d$~%]{0,40}[~$]?[\d,]+(?:\.\d+)?%?/gi;
  function labelStatewideRows(html: string): string {
    const sc = cvScopeRef.current;
    const place = selectedGeoName();
    if (!place || sc.stateNums.length === 0) return html;
    const placeShort = place.replace(/,\s*NE$/, '');
    return html.replace(/<div class="az-result-row([^"]*)"><span class="rl">([\s\S]*?)<\/span><span class="rv"([^>]*)>([\s\S]*?)<\/span><\/div>/g, (whole, cls: string, rl: string, rvAttr: string, rv: string) => {
      const text = `${rl} ${rv}`.replace(/<[^>]+>/g, ' ').replace(/&#?\w+;/g, ' ').split(place).join(' ').split(placeShort).join(' ').replace(SELF_LABELLED_AVG, ' ');
      if (/statewide|Nebraska|\bNE\b|\bstate\b|\bmetro\b|Douglas|Sarpy|Lancaster|HP2030/i.test(text)) return whole;
      const toks = (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(t => String(Number(t.replace(/,/g, ''))));
      // a number both the place and Nebraska print the same way proves nothing: only a number of Nebraska's alone makes the row statewide, and any number of the place's alone keeps it the place's
      const stateOnly = toks.filter(t => sc.stateNums.includes(t) && !sc.localNums.includes(t));
      const localOnly = toks.filter(t => sc.localNums.includes(t) && !sc.stateNums.includes(t));
      if (stateOnly.length === 0 || localOnly.length > 0) return whole;
      // a title that names the place over Nebraska's figures (a county tool's "Unemployment Rate — Douglas County") names Nebraska instead
      const rlState = rl.includes(place) || rl.includes(placeShort) ? rl.split(place).join('Nebraska statewide').split(placeShort).join('Nebraska statewide') : `${rl} — Nebraska statewide`;
      return `<div class="az-result-row${cls}"><span class="rl">${rlState}</span><span class="rv"${rvAttr}>${rv}</span></div>`;
    });
  }

  /**
   * R9 re-test F2: a card whose every figure is Nebraska's (the note says "This tool has no <place> data") says so on each row that prints a figure,
   * not only in the note and the count line: "Graduation Rate — Black — Nebraska statewide". A row that already says statewide, or names another
   * geography itself (the HOLC rows name Omaha and Douglas Co.), keeps its own title. Only called for a card that declared a statewide input
   * (cv() with a Nebraska series, or noteStateLabel), never for a qualitative card with no figure.
   */
  function labelStatewideOnlyRows(html: string): string {
    const place = selectedGeoName();
    const placeShort = place ? place.replace(/,\s*NE$/, '') : null;
    return html.replace(/<div class="az-result-row([^"]*)"><span class="rl">([\s\S]*?)<\/span><span class="rv"([^>]*)>([\s\S]*?)<\/span><\/div>/g, (whole, cls: string, rl: string, rvAttr: string, rv: string) => {
      const text = `${rl} ${rv}`.replace(/<[^>]+>/g, ' ').replace(/&#?\w+;/g, ' ');
      // a row that names the selected place is rewritten "Nebraska statewide" by withGeographyNote (this card has no figure of the place): no second label
      // a figure is a number that is not just a year ("as of 2024", "ACS 2020–2024"); the title or the value must say statewide ("below statewide average" in a value is a comparison, not a label)
      const hasFigure = /\d/.test(text.replace(/\b(?:19|20)\d{2}(?:\s*[–-]\s*(?:19|20)?\d{2})?\b/g, ' '));
      if (!hasFigure || /^(?:How to read this|About This )/i.test(rl) || /statewide/i.test(rl) || /Nebraska statewide/i.test(rv) || /Omaha|Douglas|Lincoln|Lancaster|Sarpy|\bmetro\b/i.test(text) || (place != null && (text.includes(place) || text.includes(placeShort!)))) return whole;
      return `<div class="az-result-row${cls}"><span class="rl">${rl} — Nebraska statewide</span><span class="rv"${rvAttr}>${rv}</span></div>`;
    });
  }

  function cv(id: string, stateOnly = false): CvResult | null {
    const localSelected = selectedGeoId !== 'NE' && !stateOnly;
    if (localSelected) {
      const lc = canMap.get(id);
      if (lc && getGroupValue(lc, focusRace) != null) {
        noteScope(id, 'local');
        recordNums('local', lc);
        const base = { black: lc.black, white: lc.white ?? null, hispanic: lc.hispanic, asian: lc.asian, aian: lc.aian, nhpi: lc.nhpi, multiracial: lc.multiracial ?? null, other: lc.other ?? null, ne_state_avg: lc.ne_state_avg, poc: lc.poc ?? null };
        return { ...base, rr: getDynRR(base as unknown as CvResult), focal: getGroupValue(base as unknown as CvResult, focusRace), ref: getGroupValue(base as unknown as CvResult, compareRace) };
      }
      // the county / city publishes this series but has no value for this group: say so, never put the Nebraska figure in its place
      if (localCapable.has(id)) { noteScope(id, 'missing'); return null; }
      // a legacy statewide variant of a series the place publishes (2019–2023 release, Black / White only): covered by the local series
      if (SUPERSEDED_BY[id] && localCapable.has(SUPERSEDED_BY[id])) return null;
    }
    // no county / city series exists for this input: the statewide row the Nebraska selection uses, so one indicator has one value
    // whatever geography is selected (live-test D-13: White poverty 8.4% vs 8.6%)
    const nc = neCanMap.get(id);
    if (nc && getGroupValue(nc, focusRace) != null) {
      if (POOLED_RACE_INDICATOR_IDS.has(id)) cvUsedPooledEstimateRef.current = true;
      noteScope(id, 'state');
      recordNums('state', nc);
      const base = { black: nc.black, white: nc.white ?? null, hispanic: nc.hispanic, asian: nc.asian, aian: nc.aian, nhpi: nc.nhpi, multiracial: nc.multiracial ?? null, other: nc.other ?? null, ne_state_avg: nc.ne_state_avg, poc: nc.poc ?? null };
      return { ...base, rr: getDynRR(base as unknown as CvResult), focal: getGroupValue(base as unknown as CvResult, focusRace), ref: getGroupValue(base as unknown as CvResult, compareRace) };
    }
    const r = realMap.get(id);
    if (r && getGroupValue(r as unknown as CvResult, focusRace) != null) {
      if (POOLED_RACE_INDICATOR_IDS.has(id)) cvUsedPooledEstimateRef.current = true;
      noteScope(id, 'state');
      // realMap (built from analyze_tools_data.json) has no People of Color rows today
      // (confirmed via grep) -- poc is always null here, same as before this fix.
      recordNums('state', r);
      const base = { black: r.black, white: r.white ?? null, hispanic: r.hispanic, asian: r.asian, aian: r.aian, nhpi: r.nhpi, multiracial: r.multiracial ?? null, other: r.other ?? null, ne_state_avg: r.ne_state_avg, poc: null };
      return { ...base, rr: getDynRR(base as unknown as CvResult), focal: getGroupValue(base as unknown as CvResult, focusRace), ref: getGroupValue(base as unknown as CvResult, compareRace) };
    }
    const ct = canonicalToolMap.get(id);
    if (ct && getGroupValue(ct as unknown as CvResult, focusRace) != null) {
      if (POOLED_RACE_INDICATOR_IDS.has(id)) cvUsedPooledEstimateRef.current = true;
      noteScope(id, 'state');
      recordNums('state', ct);
      const base = { black: ct.black, white: ct.white ?? null, hispanic: null, asian: null, aian: null, nhpi: null, multiracial: null, ne_state_avg: null, poc: null };
      return { ...base, rr: getDynRR(base as unknown as CvResult), focal: getGroupValue(base as unknown as CvResult, focusRace), ref: getGroupValue(base as unknown as CvResult, compareRace) };
    }
    return null;
  }

  // Build a dynamic comparison string showing all available races vs the focus race
  function dynCmpStr(c: CvResult | null, unit = '%', dp = 1): string {
    if (!c) return 'Data not available for selected indicator.';
    const focusVal = getGroupValue(c, focusRace);
    if (focusVal == null) return 'Race-specific data not separately tabulated; NE statewide data available.';
    // 2026-12-17: dollar-amount callers used to pass unit='' (to avoid a bogus '%' suffix on a
    // dollar figure) and lost the '$' and thousands separator entirely -- e.g. EC-5's Income
    // Parity Score showed "67528 Hispanic" instead of "$67,528 Hispanic". Pass unit='$' instead
    // and format each value with fmtDollar() here, same helper the rest of the file already uses
    // for dollar amounts.
    const fmtVal = (v: number) => unit === '$' ? fmtDollar(v) : `${fmt(v, dp)}${unit}`;
    const others: string[] = [];
    const allRaces: Array<[string, string]> = [
      ['white', 'White'], ['black', 'Black'], ['hispanic', 'Hispanic'], ['asian', 'Asian'],
      ['aian', 'AIAN'], ['nhpi', 'NHPI'], ['multiracial', 'Two or more races'], ['other', 'Other'], ['poc', 'Composite of groups of color'], ['ne_state_avg', 'NE Avg'],
    ];
    for (const [key, label] of allRaces) {
      if (key === focusRace) continue;
      const v = getGroupValue(c, key);
      if (v != null) others.push(`${fmtVal(v)} ${label}`);
    }
    return `${fmtVal(focusVal)} ${fLabel}${others.length ? ` (vs ${others.join(', ')})` : ''}`;
  }

  /**
   * The focus group's figure in prose, with the comparison group named once: "21.9%, compared with 8.4% for White". dynCmpStr lists every
   * group in brackets; that list read badly when pasted into a sentence ("a 21.9% AIAN (vs 8.4% White, 26.6% Black ...) poverty rate").
   */
  function cmpPhrase(c: CvResult | null, unit = '%', dp = 1): string | null {
    const f = getGroupValue(c, focusRace);
    if (f == null) return null;
    const fmtVal = (v: number) => unit === '$' ? fmtDollar(v) : `${fmt(v, dp)}${unit}`;
    const r = focusRace === compareRace ? null : getGroupValue(c, compareRace);
    return r != null ? `${fmtVal(f)}, compared with ${fmtVal(r)} for ${cLabel}` : fmtVal(f);
  }

  /** the closing line of every generated needs statement: nothing is asserted beyond the values the statement shows */
  const NEEDS_NOTE = 'This statement uses only values loaded in the Atlas; indicators marked not published could not be assessed.';
  /** is the focus group worse off than the comparison group in this series? false when either value is missing or the groups are the same */
  function gapAgainst(c: CvResult | null, higherIsWorse: boolean): boolean {
    const f = getGroupValue(c, focusRace), r = getGroupValue(c, compareRace);
    return f != null && r != null && focusRace !== compareRace && (higherIsWorse ? f > r : f < r);
  }

  // ---- statement inputs (R11): every input of a generated statement is resolved the way the cards resolve it -----------------------
  type StmtScope = 'local' | 'state' | 'missing' | 'none';
  type StmtInput = { c: CvResult | null; scope: StmtScope };
  /** the geography a statement names: the county or city chosen in the banner, else Nebraska (never a typed label) */
  const placeName = (): string => selectedGeoName() ?? 'Nebraska';
  /**
   * One statement input: the selected place's own value ('local'), the statewide value because no county / city series exists ('state'),
   * nothing because the place has the series but no value for this group ('missing'), or nothing anywhere ('none').
   */
  function scopedCv(ids: string[]): StmtInput {
    for (const id of ids) {
      const c = cv(id);
      if (c) {
        const lc = canMap.get(id);
        const local = selectedGeoId !== 'NE' && lc != null && getGroupValue(lc, focusRace) != null;
        return { c, scope: local ? 'local' : 'state' };
      }
    }
    return { c: null, scope: selectedGeoId !== 'NE' && ids.some(hasLocalSeries) ? 'missing' : 'none' };
  }
  /** "statewide " in front of a figure that describes Nebraska while a county or city is selected */
  const sw = (scope: StmtScope): string => (selectedGeoId !== 'NE' && scope === 'state' ? 'statewide ' : '');
  /** "Statewide, " in front of a sentence about a figure that describes Nebraska while a place is selected */
  const sl = (scope: StmtScope): string => (selectedGeoId !== 'NE' && scope === 'state' ? 'Statewide, ' : '');
  /** a gap counts toward a place's need only when its figures are the place's own (statewide gaps are shown, labelled, but conclude nothing about the place) */
  const placeGap = (x: StmtInput, higherIsWorse: boolean): boolean => (selectedGeoId === 'NE' || x.scope === 'local') && gapAgainst(x.c, higherIsWorse);
  /** the closing lines every place statement shares: what the place does not publish, and that statewide figures describe Nebraska */
  function stmtTail(items: Array<{ label: string; x: StmtInput }>): string {
    const place = selectedGeoName();
    if (!place) return '';
    const missing = items.filter(i => i.x.scope === 'missing').map(i => i.label);
    const anyState = items.some(i => i.x.c != null && i.x.scope === 'state');
    return (missing.length ? `Not published for ${fLabel} in ${place}: ${missing.join(', ')}. ` : '') +
      (anyState ? `Figures marked statewide describe Nebraska, not ${place}. ` : '');
  }
  /** unemployment for a statement: a place uses its own ACS series when it has a value; otherwise (and for Nebraska) the series every card uses, labelled statewide for a place */
  function stmtUnemp(): StmtInput & { name: string } {
    if (selectedGeoId !== 'NE') {
      const a = scopedCv(['acs5_2024.unemployment_rate']);
      if (a.c && a.scope === 'local') return { ...a, name: `${ACS_VINTAGE} 5-year estimates (county / city series)` };
    }
    const u = unempSeries();
    if (!u.c) return { c: null, scope: selectedGeoId !== 'NE' ? 'missing' : 'none', name: u.name };
    return { ...scopedCv([u.isAcs ? ACS_UNEMP_ID : EPI_UNEMP_ID]), name: u.name };
  }
  /** homeownership for a statement, resolved like the cards (hownSeries) and classified for the selected geography */
  function stmtHown(): StmtInput {
    const c = hownSeries();
    return { c, scope: c ? (selectedGeoId === 'NE' ? 'state' : 'local') : (selectedGeoId !== 'NE' && hasLocalSeries(HOWN_ID) ? 'missing' : 'none') };
  }

  // Build per-race rows: focus race with dynamic RR, then all other available races
  function dynRaceRows(c: CvResult | null, label: string, unit = '%', dp = 1): string {
    if (!c) return row('flag-gold', label, 'Data not available for selected indicator.');
    const focusVal = getGroupValue(c, focusRace);
    const compareVal = getGroupValue(c, compareRace);
    const dynRR = safeRateRatio({ value: focusVal }, { value: compareVal });
    const lw = (dynRR ?? 1) < 1;
    const cls = focusVal != null ? rrClass(dynRR ?? 1, lw) : 'flag-gold';
    const rrStr = dynRR != null ? ` — ${dynRR.toFixed(2)}x vs ${cLabel}` : '';
    const focusDisplay = focusVal != null ? `${fmt(focusVal, dp)}${unit}${rrStr}` : `No ${fLabel} data available for this indicator`;
    const smallFlag = (v: number) => unit === '%' && (v < 2 || v > 98) ? ' <span title="Small sample; interpret with caution">(small sample)</span>' : '';
    let html = row(cls, `${label} — ${fLabel}`, focusDisplay);
    if (focusRace !== 'white' && c.white != null) html += row('', `${label} — White`, `${fmt(c.white, dp)}${unit}`);
    if (focusRace !== 'black' && c.black != null) html += row('', `${label} — Black`, `${fmt(c.black, dp)}${unit}`);
    if (focusRace !== 'hispanic' && c.hispanic != null) html += row('', `${label} — Hispanic`, `${fmt(c.hispanic, dp)}${unit}`);
    if (focusRace !== 'asian' && c.asian != null) html += row('', `${label} — Asian`, `${fmt(c.asian, dp)}${unit}`);
    if (focusRace !== 'aian' && c.aian != null) html += row('', `${label} — AIAN`, `${fmt(c.aian, dp)}${unit}${smallFlag(c.aian)}`);
    if (focusRace !== 'nhpi' && c.nhpi != null) html += row('', `${label} — NHPI`, `${fmt(c.nhpi, dp)}${unit}${smallFlag(c.nhpi)}`);
    if (focusRace !== 'multiracial' && (c as CvResult).multiracial != null) html += row('', `${label} — Two or more races`, `${fmt((c as CvResult).multiracial ?? 0, dp)}${unit}`);
    if (focusRace !== 'other' && (c as CvResult).other != null) html += row('', `${label} — Other`, `${fmt((c as CvResult).other ?? 0, dp)}${unit}`);
    if (focusRace !== 'ne_state_avg' && c.ne_state_avg != null) html += row('', `${label} — NE State Avg`, `${fmt(c.ne_state_avg, dp)}${unit}`);
    return html;
  }

  function cvAll(indicatorId: string, stateOnly = false): Array<{ race_group: string; rate: number }> {
    const result: Array<{ race_group: string; rate: number }> = [];
    const seen = new Set<string>();
    const addRow = (code: string, value: number) => {
      if (value == null) return;
      const label = RACE_CODE_TO_LABEL[code] ?? code;
      if (!seen.has(label)) { seen.add(label); result.push({ race_group: label, rate: value }); if (WHITE_NH_CODES.has(code)) whiteNhSeen = true; return; }
      // prefer White alone, not Hispanic over White alone when a series carries both (the White every other card reads)
      if (label === 'White' && WHITE_NH_CODES.has(code) && !whiteNhSeen) { const w = result.find(x => x.race_group === 'White'); if (w) w.rate = value; whiteNhSeen = true; }
    };
    let whiteNhSeen = false;
    // Process toolData FIRST so curated tool values take priority over raw geo data. A county / city selection reads only that place's rows
    // for a series the place publishes (the statewide tool values would put Nebraska's figures in its table), and the statewide values
    // for a series with no county / city series.
    if (selectedGeoId === 'NE' || stateOnly || !hasLocalSeries(indicatorId)) {
      for (const tool of Object.values(toolData)) {
        for (const ar of tool.allrace) {
          if (ar.indicator_id === indicatorId && !isImplausibleZero(indicatorId, ar.value)) addRow(ar.race_code, ar.value);
        }
      }
    }
    // Then geoFilteredData (supplements with race groups not already captured)
    for (const r of stateOnly ? [] : geoFilteredData) {
      if (r.indicator_id === indicatorId && (selectedGeoId === 'NE' || r.geography_id === selectedGeoId)) {
        const code = (r as IndicatorRow & { race_code?: string }).race_code ?? r.race_group ?? '';
        const pv = publishedValue(r as unknown as GuardRow);
        if (pv != null && !isImplausibleZero(indicatorId, pv)) addRow(code, pv);
      }
    }
    const ORDER = ['NE State Avg', 'Black', 'White', 'Hispanic', 'Asian', 'AIAN', 'NHPI', 'Two or more races'];
    return result.sort((a, b) => {
      const ia = ORDER.indexOf(a.race_group); const ib = ORDER.indexOf(b.race_group);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }

  function inp(id: string, def = ''): string { return inputs[id] ?? def; }
  function setInp(id: string, v: string) { setInputs(prev => ({ ...prev, [id]: v })); }
  /** display name of the geography chosen in the banner, null for Nebraska statewide */
  function selectedGeoName(): string | null {
    if (selectedGeoId === 'NE') return null;
    return ALL_COUNTIES.find(c => c.id === selectedGeoId)?.display
      ?? ALL_CITIES.find(c => c.id === selectedGeoId)?.display
      ?? (pickedPlace?.id === selectedGeoId ? pickedPlace.display : null)
      ?? selectedGeoId;
  }

  /** the county / city a figure may be labelled with: only when the card's figures actually came from it, else "Nebraska" */
  function effectiveGeoName(): string {
    const n = selectedGeoName();
    return n && cvScopeRef.current.local.length > 0 ? n : 'Nebraska';
  }

  /**
   * Every card states the one geography its figures describe. When the card's data are statewide while a county or city is
   * selected, no county or city name may remain in the card (a county label on a statewide figure was D-07), and a note says so.
   */
  function withGeographyNote(html: string): string {
    const name = selectedGeoName();
    const sc = cvScopeRef.current;
    const localSource = sc.years.length
      ? `${sc.years.sort((a, b) => b - a).map(acsFiveYearLabel).join(', ')}, ${LOCAL_SERIES_SOURCE.name}. Race basis: ${LOCAL_SERIES_SOURCE.raceBasis}`
      : sc.localSourceText; // the county / city shard series carry the Census source line; the REI scorecard carries its own
    const note = geographyNote({ selectedName: name, local: sc.local, missing: sc.missing, stateOnly: sc.state, localSource });
    // only a card whose every figure is statewide drops the county / city name from its text (a county label on a statewide figure was D-07)
    const allStatewide = name != null && sc.local.length === 0 && sc.missing.length === 0;
    let body = html;
    if (allStatewide && name) {
      const variants = new Set<string>();
      for (const c of ALL_COUNTIES) if (c.id === selectedGeoId) { variants.add(c.display); variants.add(c.name); }
      for (const c of ALL_CITIES) if (c.id === selectedGeoId) variants.add(c.display);
      variants.add(name);
      for (const v of variants) if (v && v.length > 3) body = body.split(v).join('Nebraska statewide');
    }
    const strong = name != null;
    // the counts are visible on the card itself, not only inside the note: how many inputs are for the place, not published for it, or statewide-only
    const counts = name != null && sc.local.length + sc.missing.length + sc.state.length > 0
      ? `<div data-scope-counts="true" style="font-size:11px;font-weight:700;color:#3d4551;margin-top:6px">${sc.local.length} for ${name} · ${sc.missing.length} not published · ${sc.state.length} statewide-only</div>`
      : '';
    return body + counts + `<div class="az-cite" data-geography-note="${strong ? 'selected' : 'statewide'}"${strong ? ' style="border-left:3px solid #FFBE2E;margin-top:4px"' : ''}>${note}</div>`;
  }

  /** is the statewide series `id` published for this group? (no side effects: does not note a geography scope) */
  function statewideHas(id: string, race: string): boolean {
    const c = (neCanMap.get(id) ?? realMap.get(id) ?? null) as CvResult | null;
    return c != null && getGroupValue(c, race) != null;
  }
  /** does the statewide data hold a value for the focus group in series `id`? (a statewide-only input of a county / city table) */
  function statewideHasFocus(id: string): boolean {
    if (statewideHas(id, focusRace)) return true;
    const ct = canonicalToolMap.get(id);
    return ct != null && (focusRace === 'black' ? ct.black != null : focusRace === 'white' ? ct.white != null : false);
  }
  /** EPI has no AIAN / multiracial unemployment rate: the ACS series is used for the whole card when it lacks the focus or comparison group */
  function unempUsesAcs(): boolean {
    return !(statewideHas(EPI_UNEMP_ID, focusRace) && (focusRace === compareRace || statewideHas(EPI_UNEMP_ID, compareRace)));
  }
  function unempSeries(): { c: CvResult | null; name: string; isAcs: boolean } {
    const order = unempUsesAcs() ? [ACS_UNEMP_ID, EPI_UNEMP_ID] : [EPI_UNEMP_ID, ACS_UNEMP_ID];
    for (const id of order) {
      const c = cv(id);
      if (c) return { c, name: id === EPI_UNEMP_ID ? EPI_UNEMP_SERIES : ACS_UNEMP_SERIES, isAcs: id !== EPI_UNEMP_ID };
    }
    return { c: null, name: EPI_UNEMP_SERIES, isAcs: false };
  }
  function unempSeriesNote(isAcs: boolean): string {
    if (!isAcs) return `Series: ${EPI_UNEMP_SERIES} (EPI State of Working America Data Library); the chart below plots the same series.`;
    const missing = [focusRace, compareRace].filter((r, i, a) => a.indexOf(r) === i && !statewideHas(EPI_UNEMP_ID, r)).map((r) => RACE_LABELS[r] ?? r);
    return `Series: ${ACS_UNEMP_SERIES}. The EPI series (${EPI_UNEMP_SERIES}) does not publish a rate for ${missing.join(' or ') || 'this group'}, so this card and its chart use the ACS series for every group; the figures differ from the EPI series used on other cards.`;
  }
  /** homeownership: ONE series for every card, named with its vintage (live re-test B-06: 31.3% on one card, 30.4% on another) */
  function hownSeries(): (CvResult & { vintage: string }) | null {
    const a = cv(HOWN_ID);
    if (a) return { ...a, vintage: HOWN_VINTAGE };
    const b = cv('economics.homeownership_2023');
    if (b) return { ...b, vintage: 'ACS 2019–2023' };
    const c = cv('acs_homeownership_rate');
    return c ? { ...c, vintage: 'ACS' } : null;
  }
  /** the chart configuration of a tool; unemployment charts follow the series the card used */
  function primaryCfg(toolId: string): ToolPrimaryCfg | undefined {
    const cfg = toolId === 'gw3' ? GW3_PRIMARY[inp('gw3-type', 'Workforce Development')] : TOOL_PRIMARY[toolId];
    if (cfg && cfg.id === EPI_UNEMP_ID && unempUsesAcs()) return { ...cfg, id: ACS_UNEMP_ID, label: `Unemployment Rate (%) — ${ACS_UNEMP_SERIES}` };
    return cfg;
  }

  /**
   * The chart's rows: the SAME figures the card states (cv resolution, incl. its statewide fallback), else the raw series,
   * and the geography those rows describe (live re-test R4-2: a chart titled "Nebraska statewide" while a county was selected).
   */
  function chartFor(indicatorId: string, stateOnly = false): { rows: Array<{ race_group: string; rate: number }>; geo: string } {
    const savedScope = { local: [...cvScopeRef.current.local], missing: [...cvScopeRef.current.missing], state: [...cvScopeRef.current.state], years: [...cvScopeRef.current.years], localNums: [...cvScopeRef.current.localNums], stateNums: [...cvScopeRef.current.stateNums], localSourceText: cvScopeRef.current.localSourceText };
    const savedPooled = cvUsedPooledEstimateRef.current;
    const c = cv(indicatorId, stateOnly);
    cvScopeRef.current = savedScope;
    cvUsedPooledEstimateRef.current = savedPooled;
    const name = selectedGeoName();
    const localSelected = name != null && !stateOnly;
    if (c) {
      const rows: Array<{ race_group: string; rate: number }> = [];
      for (const [k, l] of [['ne_state_avg', 'NE State Avg'], ['black', 'Black'], ['white', 'White'], ['hispanic', 'Hispanic'], ['asian', 'Asian'], ['aian', 'AIAN'], ['nhpi', 'NHPI'], ['multiracial', 'Two or more races']] as Array<[string, string]>) {
        const v = getGroupValue(c, k);
        if (v != null) rows.push({ race_group: l, rate: v });
      }
      if (rows.length >= 2) {
        const lc = localSelected ? canMap.get(indicatorId) : undefined;
        return { rows, geo: lc && getGroupValue(lc, focusRace) != null ? name! : 'Nebraska statewide' };
      }
    }
    // cv found nothing: the raw rows of the series for this geography (a series the place publishes is never filled with Nebraska values)
    return { rows: cvAll(indicatorId, stateOnly), geo: localSelected && hasLocalSeries(indicatorId) ? name! : 'Nebraska statewide' };
  }
  function setChart(id: string, indicatorId: string, cfg: ToolPrimaryCfg | undefined, stateOnly = false) {
    const { rows, geo } = chartFor(indicatorId, stateOnly);
    if (cfg && rows.length >= 2) {
      setChartData(prev => ({ ...prev, [id]: rows }));
      setChartCfg(prev => ({ ...prev, [id]: { ...cfg, geo } }));
    } else {
      // never leave the chart of an earlier run (another focus group or geography) beside the new text
      setChartData(prev => { const next = { ...prev }; delete next[id]; return next; });
      setChartCfg(prev => { const next = { ...prev }; delete next[id]; return next; });
    }
  }

  function out(id: string, html: string) {
    // a card with no figure of the selected place (the note says "This tool has no <place> data") draws the statewide series under a statewide title (R12, L4);
    // a card that mixes the place's figures with statewide ones labels each statewide row (R12, L3)
    const sc0 = cvScopeRef.current;
    const statewideCard = selectedGeoName() != null && sc0.local.length === 0 && sc0.missing.length === 0;
    const withNote = withGeographyNote(statewideCard ? (sc0.state.length > 0 ? labelStatewideOnlyRows(html) : html) : labelStatewideRows(html));
    const finalHtml = cvUsedPooledEstimateRef.current
      ? withNote + cite('Race-group figures above are a pooled 2020–2024 ACS 5-year estimate (not a single ACS release); the NE State Avg/comparison figure for this indicator may reflect a different ACS vintage.')
      : withNote;
    cvUsedPooledEstimateRef.current = false;
    setOutputs(prev => ({ ...prev, [id]: finalHtml }));
    const cfg = primaryCfg(id);
    if (cfg) setChart(id, cfg.id, cfg, statewideCard);
  }

  /**
   * Run one tool card. Every input resolves on its own (cv): the selected county / city where it has a published value, "not published
   * for <place>" where it has the series but no value, and the statewide figure only where no county / city series exists. The card's
   * note names which inputs fall in which group.
   */
  function runTool(fn: () => void, toolId: string) {
    // belt and braces for the disabled button: a tool never reads tables that are still empty because the data has not arrived
    if (dataStatus !== 'ready') {
      const msg = dataStatus === 'loading' ? 'Loading the data… run the analysis again in a moment.' : 'The data could not be loaded. Use "Try again" above, then run the analysis.';
      setOutputs(prev => ({ ...prev, [toolId]: `<div class="az-result"><span style="font-style:italic">${msg}</span></div>` }));
      return;
    }
    const name = selectedGeoName();
    if (name && (localStatus === 'loading' || localStatus === 'failed')) {
      const msg = localStatus === 'loading'
        ? `Loading ${name} data… run the analysis again in a moment.`
        : `Could not load the ${name} data. Select it again, or run the analysis again; no Nebraska figures are shown in its place.`;
      setOutputs(prev => ({ ...prev, [toolId]: `<div class="az-result"><span style="font-style:italic">${msg}</span></div>` }));
      setChart(toolId, '', undefined);
      return;
    }
    cvScopeRef.current = { local: [], missing: [], state: [], years: [], localNums: [], stateNums: [] };
    fn();
  }

  function exportCsv(toolId: string, toolTitle: string) {
    const rows = chartData[toolId];
    if (!rows?.length) return;
    const cfg = chartCfg[toolId] ?? TOOL_PRIMARY[toolId];
    const header = 'race_group,rate,year,geo,geo_id,indicator_id';
    const geoName = cfg?.geo ?? 'Nebraska statewide';
    const geoId = geoName === 'Nebraska statewide' ? '31' : selectedGeoId;
    // no year column value: the chart does not carry one, and a typed "2023" was wrong for the 2020–2024 series
    // rates are written at the precision the chart shows (a NE State Avg of 3.068964 reads 3.1; dollars are whole)
    const rateTxt = (v: number) => (cfg?.unit === '$' ? String(Math.round(v)) : String(Number(v.toFixed(1))));
    const csvRows = rows.map(r =>
      '"' + r.race_group + '",' + rateTxt(r.rate) + ',"","' + geoName.replace(/"/g, '""') + '","' + geoId + '","' + (cfg?.id ?? '') + '"'
    );
    const csv = [header, ...csvRows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = toolId + '-analysis.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  // -- PH-1: Premature Death Gap Calculator ----------------------------------
  function runPH1() {
    const mortality = cv('health.allcause_mortality_age_adjusted');
    if (!mortality) { out('ph1', wrap(row('flag-gold', `${fLabel} All-Cause Mortality`, `${fbNo(`Race-specific mortality data not available for ${fLabel} in CDC WONDER NE estimates`)}`), cite('Source: CDC WONDER 2018–2022 mortality data.'))); return; }
    const county = inp('ph1-county', 'Nebraska statewide');
    const fv1 = getGroupValue(mortality, focusRace) ?? 0;
    const cv1 = getGroupValue(mortality, compareRace);
    const rr = cv1 ? fv1 / cv1 : null;
    // health.allcause_mortality_age_adjusted is 'lower_better' — a HIGH focus/compare
    // ratio is the adverse direction; a ratio below 1 means LOWER mortality, not disparity.
    const ph1Lw = getIndicatorDirection('health.allcause_mortality_age_adjusted') === 'higher_better';
    const ph1Cls = rr != null ? rrClass(rr, ph1Lw) : 'flag-red';
    out('ph1', wrap(
      row('flag-red', `${fLabel} All-Cause Mortality (age-adjusted)`, `${fmt(fv1, 1)}/100K`),
      cv1 != null ? row('', `${cLabel} All-Cause Mortality (age-adjusted)`, `${fmt(cv1, 1)}/100K`) : '',
      rr != null ? row(ph1Cls, `Mortality Rate Ratio (${fLabel}/${cLabel})`, `${rr.toFixed(2)}x — ${dispFlag(rr, ph1Lw)}`) : '',
      rr != null ? row('', 'Absolute Gap (Mortality)', absGap(fv1, cv1, '/100K')) : '',
      (() => { const fpKey = `ne_${focusRace}_total_pop`; const fp = (supplementalData['GW-1'] as unknown as Record<string, number | undefined>)[fpKey]; return rr != null && cv1 != null && fp != null ? row('flag-red', 'Excess Deaths (NE, est.)', `${Math.round((fv1 - cv1) / 100000 * fp)} excess deaths/yr (${fLabel} pop. ~${Math.round(fp / 1000)}K)`) : (rr != null && rr > 1 && cv1 != null ? row('flag-gold', 'Excess Deaths (NE, est.)', `Population-specific estimate unavailable for ${fLabel}; disparity ratio = ${rr.toFixed(2)}x`) : ''); })(),
      row('flag-gold', 'Geography Context', county === 'Nebraska statewide' ? 'Nebraska statewide — select a county to see local context' : `${county} County — urban concentration amplifies health inequity`),
      (focusRace === 'aian' || compareRace === 'aian') ? row('flag-gold', 'Data Quality: AI/AN Mortality', 'Race is frequently misclassified on death certificates for American Indian and Alaska Native decedents, and Nebraska counts are small, so published AI/AN mortality rates are likely understated and imprecise. A ratio near or below 1.0x here does not establish parity.') : '',
      cite('Source: CDC WONDER All-Cause Mortality 2020–2024 (NE); HP2030 baseline.'),
    ));
  }

  // -- PH-2: Health Disparity Screener ---------------------------------------
  /** "%" for share / rate indicators, nothing for counts, dollars and per-100K measures */
  function indUnit(id: string): string {
    const l = optionLabel(id);
    return /rate|share|percent|%|uninsured|proficien|ownership|poverty|burden/i.test(l) && !/per 100|mortality|dollar|\$|income|value|score|index|ratio/i.test(l) ? '%' : '';
  }
  function runPH2() {
    const indId = inp('ph2-ind', 'acs5_2024.uninsured');
    const c = cv(indId);
    if (!c) { out('ph2', wrap(row('flag-gold', 'Selected Health Indicator', `${fbNo(`Race-specific data not available for ${fLabel} in this indicator`)} — try selecting a different indicator above`), cite('Source: ACS 2020–2024 5-year estimates; Nebraska health domain indicators.'))); return; }
    const lw = (c.rr ?? 1) < 1;
    const cls = rrClass(c.rr ?? 1, lw);
    // 2026-12-18: these used to push hispanic/asian/aian/nhpi unconditionally, so whichever of
    // them was the current focusRace (already shown in its own row just above) got listed a
    // second time inside "Other Races" -- e.g. focus=AIAN showed "AIAN 18.4" once, then
    // "Other Races: ... 18.4 AIAN" again. Exclude the race already shown as fLabel/cLabel.
    // one row per group (the old single "Other Races  19.4 Hispanic - 6.2 Asian" row read as a flattened label; live re-test B-03)
    const others2: Array<[string, string]> = [];
    if (c.hispanic != null && focusRace !== 'hispanic' && compareRace !== 'hispanic') others2.push(['Hispanic', fmt(c.hispanic)]);
    if (c.asian != null && focusRace !== 'asian' && compareRace !== 'asian') others2.push(['Asian', fmt(c.asian)]);
    if (c.aian != null && focusRace !== 'aian' && compareRace !== 'aian') others2.push(['AIAN', fmt(c.aian)]);
    if (c.nhpi != null && focusRace !== 'nhpi' && compareRace !== 'nhpi') others2.push(['NHPI', fmt(c.nhpi)]);
    out('ph2', wrap(
      row('', 'Indicator', optionLabel(indId)),
      row(cls, fLabel, `${fmt(getGroupValue(c, focusRace) ?? 0)}${indUnit(indId)}`),
      getGroupValue(c, compareRace) != null ? row('', cLabel, `${fmt(getGroupValue(c, compareRace)!)}${indUnit(indId)}`) : '',
      ...others2.map(([label, v]) => row('', label, `${v}${indUnit(indId)}`)),
      row(cls, `Rate Ratio (${fLabel}/${cLabel})`, c.rr != null ? `${c.rr.toFixed(2)}x` : 'N/A'),
      row('', 'Absolute Gap', absGap(getGroupValue(c, focusRace) ?? 0, getGroupValue(c, compareRace), '%')),
      row(cls, 'Disparity Classification', dispFlag(c.rr ?? 1, lw)),
      cite(indId.startsWith('acs5_2024.') ? 'Source: ACS 2020–2024 5-year estimates (2024 release).' : `Source: ${optionLabel(indId)}, Nebraska Equity Atlas health indicators (the vintage is in the indicator name).`),
      bmk(IND_BENCHMARK[indId] ?? ''),
    ));
    // the chart shows the selected indicator (not the TOOL_PRIMARY default), from the same figures as the text
    const base = TOOL_PRIMARY.ph2;
    setChart('ph2', indId, base ? { ...base, id: indId, label: optionLabel(indId), hp2030Key: indId === base.id ? base.hp2030Key : undefined } : undefined);
  }

  // -- PH-3: Uninsured Rate Access Panel -------------------------------------
  function runPH3(outId = 'ph3') {
    const r = cv('acs5_2024.uninsured');
    if (!r) { out(outId, wrap(row('flag-gold', `${fLabel} Medicaid/Coverage Profile`, `${fbNo(`Race-specific uninsured data not available for ${fLabel} in ACS 5-year NE estimates`)} — NE State Avg uninsured rate: ${nv(UNI_ID,'ne_state_avg')}%`), row('', fbList('Available NE Data'), `Black ${nv(UNI_ID,'black')}% | Hispanic ${nv(UNI_ID,'hispanic')}% | AIAN ${nv(UNI_ID,'aian')}% | White ${nv(UNI_ID,'white')}% | Asian ${nv(UNI_ID,'asian')}%`), cite('Source: ACS 2020–2024 5-year estimates (Table B27020); KFF Medicaid Race NE 2024.'))); return; }
    const medicaid_black = supplementalData['PH-3'].medicaid_black; // KFF Medicaid Race/Ethnicity Data NE 2024
    // 2026-12-18: same self-listing bug as PH-2 -- exclude the current focusRace (PH-3 has no
    // separate compareRace row, so only focusRace needs excluding here).
    const ph3cmpParts: string[] = [];
    if (r.white != null && focusRace !== 'white') ph3cmpParts.push(`${fmt(r.white)}% White`);
    if (r.hispanic != null && focusRace !== 'hispanic') ph3cmpParts.push(`${fmt(r.hispanic)}% Hispanic`);
    if (r.asian != null && focusRace !== 'asian') ph3cmpParts.push(`${fmt(r.asian)}% Asian`);
    if (r.aian != null && focusRace !== 'aian') ph3cmpParts.push(`${fmt(r.aian)}% AIAN`);
    if ((supplementalData['PH-3'] as unknown as Record<string, number | undefined>)[`medicaid_${focusRace}`] != null) noteStateLabel('KFF Medicaid enrollee share by race (Nebraska, 2024)');
    out(outId, wrap(
      row('flag-red', `${fLabel} Uninsured Rate`, `${fmt(getGroupValue(r, focusRace) ?? 0)}%`),
      ph3cmpParts.length ? row('', 'Comparison Races', ph3cmpParts.join(' — ')) : '',
      (() => { const fv = getGroupValue(r, focusRace) ?? 0; const cv2 = getGroupValue(r, compareRace) ?? r.ne_state_avg ?? fv; return row('flag-red', `Disparity Ratio (${fLabel}/${cLabel})`, `${cv2 > 0 ? (fv / cv2).toFixed(2) : 'N/A'}x`); })(),
      row('', 'Absolute Gap (Uninsured)', absGap(getGroupValue(r, focusRace) ?? 0, getGroupValue(r, compareRace), '%')),
      (() => { const mk = `medicaid_${focusRace}`; const pk = `ne_${focusRace}_population_share_pct`; const med = (supplementalData['PH-3'] as unknown as Record<string, number | undefined>)[mk]; const ps = (supplementalData['CP-1'] as unknown as Record<string, number | undefined>)[pk]; return med != null && ps != null ? row('flag-gold', `${fLabel} Medicaid Enrollee Share${selectedGeoName() ? ' — Nebraska statewide (KFF 2024)' : ''}`, `${med}% (vs ~${ps}% ${fLabel} population share${selectedGeoName() ? ', statewide' : ''})`) : row('flag-gold', `${fLabel} Medicaid Enrollee Share`, `${fLabel} uninsured rate: ${fmt(getGroupValue(r, focusRace) ?? 0)}% — Medicaid enrollment not disaggregated for ${fLabel}; uninsured rate used as coverage access indicator`); })(),
      (() => { const mk = `medicaid_${focusRace}`; const pk = `ne_${focusRace}_population_share_pct`; const med = (supplementalData['PH-3'] as unknown as Record<string, number | undefined>)[mk]; const ps = (supplementalData['CP-1'] as unknown as Record<string, number | undefined>)[pk]; return med != null && ps != null && ps > 0 ? row('', `${fLabel} Medicaid Overrepresentation${selectedGeoName() ? ' — Nebraska statewide' : ''}`, `${(med / ps).toFixed(1)}x population share`) : ''; })(),
      cite('Source: ACS 5-year 2020–2024 (B27020) + KFF Medicaid Race NE 2024.'),
      bmk('health.acs_ne_uninsured_black_vs_white_nh_2023'),
    ));
  }

  // -- PH-4: Mental Health Resource Gap --------------------------------------
  function runPH4() {
    const r = cv('acs5_2024.uninsured');
    out('ph4', wrap(
      row('flag-red', 'NE Primary Care Shortage Areas', `${supplementalData['PH-4'].hpsa_count} HPSA designations (KFF; snapshot date not stated)`),
      r
        ? row('flag-red', `${fLabel}: Uninsured Rate (Healthcare Access Proxy)`, `${fmt(getGroupValue(r, focusRace) ?? 0)}%`)
        : row('flag-gold', 'Healthcare Access Proxy', `${supplementalData['PH-4'].hpsa_count} HPSA designations indicate primary care shortages across NE — uninsured rate data unavailable for this selection`),
      r && getGroupValue(r, compareRace) != null ? row('', `${cLabel}: Uninsured Rate (Healthcare Access Proxy)`, `${fmt(getGroupValue(r, compareRace)!)}%`) : '',
      r && r.hispanic != null && focusRace !== 'hispanic' && compareRace !== 'hispanic' ? row('', 'Hispanic: Uninsured Rate (Proxy)', `${fmt(r.hispanic)}%`) : '',
      r && r.asian != null && focusRace !== 'asian' && compareRace !== 'asian' ? row('', 'Asian: Uninsured Rate (Proxy)', `${fmt(r.asian)}%`) : '',
      (() => { if (!r) return ''; const fv = getGroupValue(r, focusRace) ?? 0; const cv2 = getGroupValue(r, compareRace); return cv2 != null && cv2 > 0 ? row('flag-gold', 'Cost Access Gap', `${(fv / cv2).toFixed(2)}x higher uninsured rate for ${fLabel} vs ${cLabel} Nebraskans in ${effectiveGeoName()}`) : ''; })(),
      row('flag-gold', 'Healthcare Access Context', 'HPSA shortage area designations and uninsured rate serve as healthcare access proxy indicators for financial barriers to care.'),
      cite('Source: KFF primary care HPSA designations (snapshot date not stated) + ACS 2020–2024 5-year (B27020).'),
    ));
  }

  // -- PH-5: Environmental Burden Index --------------------------------------
  function runPH5(outId = 'ph5') {
    const ph5sup = supplementalData['PH-5'] as unknown as Record<string, number | undefined>; // USDA FARA 2019
    const focal_lila = ph5sup[`food_access_limited_${focusRace}`];
    const cmp_lila = ph5sup[`food_access_limited_${compareRace}`];
    const black_lila_ref = ph5sup['food_access_limited_black'];
    const pov = cv('acs5_2024.poverty_rate') ?? cv('SS001');
    const disability = cv('SS006');
    const snap = cv('acs5_2024.snap_households') ?? cv('SS003');
    const pov_fv = pov ? getGroupValue(pov, focusRace) ?? 0 : 0;
    const pov_b = pov ? `${fmt(pov_fv)}%` : selectedGeoName() ? `${noPlacePrefix()}NE State Avg: ${nv(POV_ID,'ne_state_avg')}%` : `NE State Avg: ${nv(POV_ID,'ne_state_avg')}% (race-specific data unavailable for this group)`;
    const pov_cv = pov ? getGroupValue(pov, compareRace) : null;
    const pov_rr = pov_cv != null && pov_cv > 0 ? `(${(pov_fv / pov_cv).toFixed(1)}x ${cLabel} rate)` : '';
    out(outId, wrap(
      focal_lila != null
        ? row('flag-red', `${fLabel} Nebraskans in LILA Food Tracts (NE statewide)`, `${focal_lila}%`)
        : pov_fv > 0
          ? row('flag-gold', `${fLabel} Poverty Rate (Food Access Proxy)`, `${fmt(pov_fv)}% — USDA LILA data not disaggregated for ${fLabel}; poverty rate used as food access burden proxy`)
          : row('', `${fLabel} Food Access`, `USDA LILA data not disaggregated for ${fLabel}`),
      cmp_lila != null ? row('', `${cLabel} Nebraskans in LILA Food Tracts (NE statewide)`, `${cmp_lila}%`) : '',
      focal_lila != null && cmp_lila != null ? row('flag-gold', `${fLabel}/${cLabel} Food Access Disparity (Statewide)`, `${(focal_lila / cmp_lila).toFixed(2)}x — ${fLabel} Nebraskans bear disproportionate food access burden`) : '',
      row('', `${fLabel} Poverty Rate`, `${pov_b} ${pov_rr}`),
      snap ? row('flag-red', 'SNAP Participation Rate', dynCmpStr(snap)) : '',
      disability ? (() => { const dfv = getGroupValue(disability, focusRace) ?? 0; const dcv = getGroupValue(disability, compareRace); const sc = dfv > 0 && dfv < 2 ? 100 : 1; return row('flag-gold', 'Disability Rate by Race', `${fmt(dfv * sc)}% ${fLabel}` + (dcv != null ? ` / ${fmt(dcv * sc)}% ${cLabel}` : '')); })() : '',
      row('flag-red', 'Composite Env. Burden Score', 'High — food access + poverty + disability intersection'),
      cite('Source: USDA FARA 2019 (LILA); ACS 2019–2023; Social Services indicators of the Nebraska Equity Atlas.'),
      bmk('health.usda_lila_black_share'),
    ));
  }

  // -- HI-1: Uninsured Rate Gap Analyzer ------------------------------------
  function runHI1() {
    const r = cv('acs5_2024.uninsured');
    if (!r) { out('hi1', wrap(row('flag-gold', `${fLabel} Uninsured Rate`, `${fbNo(`Race-specific uninsured data not separately tabulated for ${fLabel} in ACS 5-year NE`)} — NE State Avg: ${nv(UNI_ID,'ne_state_avg')}%`), row('', fbList('Available NE ACS Race Data'), `Black ${nv(UNI_ID,'black')}% | Hispanic ${nv(UNI_ID,'hispanic')}% | AIAN ${nv(UNI_ID,'aian')}% | White ${nv(UNI_ID,'white')}% | Asian ${nv(UNI_ID,'asian')}%`), cite('Source: ACS 2020–2024 5-year estimates (Table B27020).'))); return; }
    const fv = getGroupValue(r, focusRace) ?? 0;
    const cv2 = getGroupValue(r, compareRace);
    const rr = cv2 != null && cv2 > 0 ? fv / cv2 : null;
    out('hi1', wrap(
      row('flag-red', `${fLabel} Uninsured Rate`, `${fmt(fv)}%`),
      cv2 != null ? row('', `${cLabel} Uninsured Rate`, `${fmt(cv2)}%`) : '',
      rr != null ? row(rrClass(rr, false), `Uninsured Ratio (${fLabel}/${cLabel})`, `${rr.toFixed(2)}x — ${dispFlag(rr, false)}`) : '',
      fv != null && cv2 != null ? row('', 'Absolute Coverage Gap', absGap(fv, cv2, 'pp')) : '',
      row('', 'All-Race Comparison', dynCmpStr(r)),
      cite('Source: ACS 2020–2024 5-year estimates (Table B27020). % uninsured.'),
      bmk('health.acs_ne_uninsured_black_vs_white_nh_2023'),
    ));
  }

  // -- HI-2: Insurance Disparity Screener -----------------------------------
  function runHI2() {
    const indId = inp('hi2-ind', 'acs5_2024.uninsured');
    const c = cv(indId);
    if (!c) { out('hi2', wrap(row('flag-gold', 'Selected Insurance Indicator', `${fbNo(`Race-specific data not available for ${fLabel} in this indicator`)} — select a different indicator above`), cite('Source: ACS 2020–2024 5-year estimates; BRFSS Nebraska.'))); return; }
    const lw = (c.rr ?? 1) < 1;
    const cls = rrClass(c.rr ?? 1, lw);
    out('hi2', wrap(
      row('', 'Indicator', optionLabel(indId)),
      row(cls, fLabel, `${fmt(getGroupValue(c, focusRace) ?? 0)}${indUnit(indId)}`),
      getGroupValue(c, compareRace) != null ? row('', cLabel, `${fmt(getGroupValue(c, compareRace)!)}${indUnit(indId)}`) : '',
      row(cls, `Rate Ratio (${fLabel}/${cLabel})`, c.rr != null ? `${c.rr.toFixed(2)}x` : 'N/A'),
      row('', 'Absolute Gap', absGap(getGroupValue(c, focusRace) ?? 0, getGroupValue(c, compareRace), '%')),
      row(cls, 'Disparity Classification', dispFlag(c.rr ?? 1, lw)),
      cite(indId.startsWith('acs5_2024.') ? 'Source: ACS 2020–2024 5-year estimates (2024 release).' : `Source: ${optionLabel(indId)} (the vintage is in the indicator name).`),
      bmk(IND_BENCHMARK[indId] ?? ''),
    ));
  }

  // -- HI-3: Medicaid/CHIP Enrollment Profile --------------------------------
  function runHI3() {
    const r = cv('acs5_2024.uninsured');
    if (!r) { out('hi3', wrap(row('flag-gold', `${fLabel} Medicaid/CHIP Profile`, `${fbNo(`Race-specific uninsured data not separately tabulated for ${fLabel} in ACS 5-year NE`)} — NE State Avg: ${nv(UNI_ID,'ne_state_avg')}%`), row('', fbList('Available NE ACS Race Data'), `Black ${nv(UNI_ID,'black')}% | Hispanic ${nv(UNI_ID,'hispanic')}% | AIAN ${nv(UNI_ID,'aian')}% | White ${nv(UNI_ID,'white')}% | Asian ${nv(UNI_ID,'asian')}%`), row('', 'HP2030 Target (AHS-01)', '7.7% by 2030'), cite('Source: ACS 2020–2024 5-year estimates; KFF Medicaid Race NE 2024; HP2030 AHS-01.'))); return; }
    // KFF Medicaid enrollee share is published for Black Nebraskans only (supplemental PH-3.medicaid_black). It is shown under
    // its own group's name, never under the selected focus race (live-test D-05: Hispanic focus showed Black's 9.29%).
    const ph3sup = supplementalData['PH-3'] as unknown as Record<string, number | string | undefined>;
    const cp1sup = supplementalData['CP-1'] as unknown as Record<string, number | string | undefined>;
    const medicaidFor = (race: string): number | null => { const v = ph3sup[`medicaid_${race}`]; return typeof v === 'number' ? v : null; };
    const popShareFor = (race: string): number | null => { const v = cp1sup[`ne_${race}_population_share_pct`]; return typeof v === 'number' ? v : null; };
    const medFocus = medicaidFor(focusRace);
    const medCompare = focusRace !== compareRace ? medicaidFor(compareRace) : null;
    const fv = getGroupValue(r, focusRace) ?? 0;
    const HP2030_TARGET = hpEntry(INS_BM)?.target ?? null;
    const hiId = hpEntry(INS_BM)?.id ?? 'AHS-01';
    const medRows = (race: string, label: string, med: number): string[] => {
      const ps = popShareFor(race);
      return [
        row('flag-gold', `${label} Medicaid Enrollee Share (NE, KFF 2024)`, `${med}%${ps != null ? ` (vs ~${ps}% NE ${label} population share)` : ''}`),
        ps != null && ps > 0 ? row('', `${label} Medicaid Overrepresentation`, `${(med / ps).toFixed(1)}x ${label} population share`) : '',
      ];
    };
    out('hi3', wrap(
      row('flag-red', `${fLabel} Uninsured Rate`, `${fmt(fv)}%`),
      ...(medFocus != null ? medRows(focusRace, fLabel, medFocus) : []),
      ...(medCompare != null ? medRows(compareRace, cLabel, medCompare) : []),
      medFocus == null && medCompare == null ? row('flag-gold', 'Medicaid Enrollment Share', `KFF Medicaid enrollment by race is available in this atlas for Black Nebraskans only; it is not available for ${fLabel}${focusRace !== compareRace ? ` or ${cLabel}` : ''}. The uninsured rate above is the coverage indicator used for ${fLabel}.`) : '',
      HP2030_TARGET != null ? row('', `HP2030 Uninsured Target (${hiId})`, `${HP2030_TARGET}%`) : '',
      HP2030_TARGET == null ? '' : fv > HP2030_TARGET ? row('flag-red', `${fLabel} HP2030 Gap`, `${fmt(fv - HP2030_TARGET)}pp above target`) : row('flag-grn', `${fLabel} HP2030 Status`, `On track — ${fmt(HP2030_TARGET - fv)}pp below target`),
      cite('Source: KFF Medicaid Race/Ethnicity Data NE 2024; ACS 2020–2024; HP2030 AHS-01.'),
    ));
  }

  // -- HI-4: Insurance Coverage Barriers ------------------------------------
  function runHI4() {
    const unins = cv('acs5_2024.uninsured');
    const barrier = cv('cost_barrier_care');
    if (!unins && !barrier) { out('hi4', wrap(row('flag-gold', `${fLabel} Coverage Barriers`, `${fbNo(`Race-specific uninsured and cost-barrier data not available for ${fLabel} in ACS/BRFSS NE`)} — NE State Avg uninsured: ${nv(UNI_ID,'ne_state_avg')}%`), row('', fbList('Available NE ACS Race Data'), `Black ${nv(UNI_ID,'black')}% | Hispanic ${nv(UNI_ID,'hispanic')}% | AIAN ${nv(UNI_ID,'aian')}% | White ${nv(UNI_ID,'white')}% | Asian ${nv(UNI_ID,'asian')}%`), cite('Source: ACS 2020–2024 (B27020); BRFSS cost-barrier indicator.'))); return; }
    const unins_fv = unins ? getGroupValue(unins, focusRace) ?? 0 : null;
    const barrier_fv = barrier ? getGroupValue(barrier, focusRace) ?? 0 : null;
    out('hi4', wrap(
      unins && unins_fv != null ? row('flag-red', `${fLabel} Uninsured Rate`, `${fmt(unins_fv)}%`) : '',
      barrier && barrier_fv != null ? row('flag-red', `${fLabel}: Could Not See Doctor Due to Cost`, `${fmt(barrier_fv)}%`) : '',
      unins_fv != null && barrier_fv != null ? row('flag-gold', 'Coverage + Access Barrier (Combined)', `${fmt(unins_fv + barrier_fv)}% dual burden`) : '',
      unins ? row('', 'All-Race Uninsured Comparison', dynCmpStr(unins)) : '',
      cite('Source: ACS 2020–2024 (B27020); BRFSS cost-barrier indicator.'),
    ));
  }

  // -- HI-5: Health Insurance Needs Statement --------------------------------
  function runHI5() {
    const place = placeName();
    const U = scopedCv(['acs5_2024.uninsured']);
    const B = scopedCv(['cost_barrier_care']);
    const uninsVal = getGroupValue(U.c, focusRace);
    const uninsRef = getGroupValue(U.c, compareRace);
    const uninsRatio = U.c?.rr != null ? `${fmt(U.c.rr, 1)}x` : null;
    const barrierVal = getGroupValue(B.c, focusRace);
    const hiShown = uninsVal != null || barrierVal != null;
    const hiGap = placeGap(U, true);
    const people = selectedGeoId === 'NE' ? `${fLabel} Nebraskans` : `${fLabel} residents`;
    // the HP2030 uninsured target is cited in the source line, not typed into the statement
    const statement = `In ${place}, the loaded health insurance values for ${fLabel} residents are as follows. ` +
      (uninsVal != null ? `The ${sw(U.scope)}${fLabel} uninsured rate stands at ${fmt(uninsVal)}%` +
        (uninsRef != null ? `, compared to ${fmt(uninsRef)}% for ${cLabel} residents` : '') +
        (uninsRatio ? ` — a ${uninsRatio} disparity ratio` : '') + '. ' : '') +
      (barrierVal != null ? `${sl(B.scope)}${fmt(barrierVal)}% of ${people} report being unable to see a doctor due to cost. ` : '') +
      (hiShown ? '' : stmtTail([{ label: 'uninsured rate', x: U }, { label: 'cost-barrier rate', x: B }]) ? '' : `No health insurance value is published for ${fLabel} in ${place}. `) +
      stmtTail([{ label: 'uninsured rate', x: U }, { label: 'cost-barrier rate', x: B }]) +
      (hiGap ? `The gaps shown indicate a need for targeted outreach and enrollment assistance for Medicaid/CHIP, state marketplace subsidies, and community health worker programs to close the ${fLabel} coverage gap in ${place}. ` : '') +
      NEEDS_NOTE;
    out('hi5', wrap(
      `<div class="az-needs-stmt" style="padding:12px;background:var(--g-bg-secondary,#f8f8f8);border-radius:6px;border-left:4px solid var(--color-ph,#7c3aed);line-height:1.6;font-size:0.88rem">${statement}</div>`,
      cite('Source: ACS 2020–2024; BRFSS; HP2030 AHS-01 (uninsured rate target); KFF Medicaid Race NE 2024.'),
    ));
  }

  // -- UP-1: Segregation Index ------------------------------------------------
  function runUP1() {
    const geo = inp('up1-geo', 'Omaha');
    const up1 = supplementalData['UP-1']; // Univ. Richmond HOLC 1935–37; ACS 2019–2023
    // The HOLC rows name their own city (Omaha, Douglas Co.), so the card has no count line ("0 for Omaha" over an Omaha row would contradict it); the two rows that name
    // no place say Nebraska statewide when a place is selected (R9 re-test F2)
    out('up1', wrap(
      row('flag-red', `HOLC "Hazardous" (D-grade) Areas — ${geo}`, `${up1.holc_hazardous_zones} redlined zones (1935–37)`),
      row('', `Total HOLC Areas Mapped${swSuffix()}`, `${up1.holc_total_zones} zones (A through D)`),
      // 2026-12-18: this used to show up1.black_concentration_pct (a single Black-only figure
      // from the Univ. Richmond Mapping Inequality / HOLC analysis, confirmed via
      // analyze_supplemental_data.json: UP-1 has no per-race equivalent) under a label that read
      // ${fLabel} -- so selecting e.g. Hispanic produced "Hispanic Concentration -- Douglas Co.:
      // 66.2% of all NE Black residents", label and value from two different races in one
      // sentence. Deriving a real per-race version would mean combining DEM001's county-level
      // population SHARES with each county's total population count (not present alongside
      // DEM001) across all 93 counties + statewide, to back out a genuine population count and
      // the ratio this card actually means -- a real data-pipeline undertaking, not a UI fix, and
      // not safely done inside this change. Gate the value on 'black' instead, honest for
      // everyone else, consistent with the established pattern for single-race-only
      // supplemental data elsewhere in this file (e.g. DM-1's Metro Omaha concentration row).
      row('flag-red', `${fLabel} Concentration — Douglas Co.`, focusRace === 'black' ? `${up1.black_concentration_pct}% of all NE Black residents` : `Historical HOLC/Mapping Inequality concentration data is Black-specific — not separately available for ${fLabel}`),
      row('flag-gold', `Dissimilarity Index (Proxy)${swSuffix()}`, (() => { const u1 = up1 as unknown as { dissimilarity_geography?: string; dissimilarity_basis?: string }; const band = dissimilarityBand(up1.dissimilarity_index); return `${up1.dissimilarity_index} (${band ?? 'not computed'} segregation by the convention above 60 high, 30 to 60 moderate, below 30 low) — ${u1.dissimilarity_geography ?? 'Douglas County, Nebraska, census tracts'}; ${rangeDash(u1.dissimilarity_basis ?? '')}`; })()),
      cite('Source: Univ. Richmond Mapping Inequality (HOLC 1935–37) for the zone counts; ACS 2020–2024 B02001 for the Douglas County share and the dissimilarity index.'),
    ));
  }

  // -- UP-2: Transit Equity Analyzer -----------------------------------------
  function runUP2() {
    const mobility = cv('acs5_2024.moved_in_past_year');
    const homeown = cv('acs5_2024.homeownership');
    if (!mobility && !homeown) { out('up2', wrap(row('flag-gold', `${fLabel} Transit & Housing Mobility`, `${fbNo(`Race-specific mobility and homeownership data not separately tabulated for ${fLabel} in ACS 5-year NE`)} — NE State Avg homeownership: ${nv(HOWN_ID,'ne_state_avg')}%`), row('', fbList('Available NE Homeownership Data'), `Black ${nv(HOWN_ID,'black')}% | Hispanic ${nv(HOWN_ID,'hispanic')}% | AIAN ${nv(HOWN_ID,'aian')}% | White ${nv(HOWN_ID,'white')}% | Asian ${nv(HOWN_ID,'asian')}%`), cite('Source: ACS 2020–2024 5-year estimates (B25003, B07001).'))); return; }
    out('up2', wrap(
      mobility
        ? row('flag-red', `${fLabel} Residential Mobility Rate (1yr)`, `${fmt(getGroupValue(mobility, focusRace) ?? 0)}% moved in past year`)
        : row('flag-gold', 'Residential Mobility', `Residential mobility data not separately tracked by race in ACS 5-year NE estimates`),
      mobility && getGroupValue(mobility, compareRace) != null ? row('', `${cLabel} Residential Mobility Rate`, `${fmt(getGroupValue(mobility, compareRace)!)}% moved in past year`) : '',
      mobility?.rr != null ? row('flag-red', `Mobility Ratio (${fLabel}/${cLabel})`, `${fmt(mobility.rr, 2)}x — housing instability indicator`) : '',
      mobility ? row('', 'Absolute Gap (Mobility)', absGap(getGroupValue(mobility, focusRace) ?? 0, getGroupValue(mobility, compareRace), '%')) : '',
      homeown
        ? row('flag-red', `${fLabel} Homeownership Rate (${HOWN_VINTAGE})`, dynCmpStr(homeown) + (getGroupValue(homeown, compareRace) != null ? ` — ${((getGroupValue(homeown, compareRace)!) - (getGroupValue(homeown, focusRace) ?? 0)).toFixed(1)}pp gap` : ''))
        : '',
      row('flag-gold', 'Transit Data Note', '<strong>Note — Proxy indicator:</strong> ACS public-transit-by-race data is not available at the statewide NE level. Residential mobility (frequency of moving) is used as a housing stability proxy — it does NOT measure transit access or ridership. National Transit Database (NTD) ridership by race is not currently available at the state level.'),
      cite('Source: ACS 2019–2023 5-year B07003 (residential mobility); B25003 (homeownership by race). Proxy relationship: high residential mobility — housing instability — reduced transit-dependent commuter stability.'),
    ));
  }

  // -- UP-3: Housing Instability & Environmental Burden (proxy; no green-space data in the atlas) ----------
  function runUP3() {
    const pov = cv('acs5_2024.poverty_rate');
    const homeless = cv('housing.pit_overall_homeless_representation_ratio');
    if (!pov && !homeless) { out('up3', wrap(row('', 'Environmental Burden', 'No environmental burden data available for this geography.'))); return; }
    const fHomeless = homeless ? getGroupValue(homeless, focusRace) : null;
    const cHomeless = homeless ? getGroupValue(homeless, compareRace) : null;
    out('up3', wrap(
      homeless && fHomeless != null
        ? row('flag-red', `${fLabel} Homeless Representation Ratio (NE, 2024)`,
            `${fmt(fHomeless, 2)}x — ${fHomeless > 2 ? 'significantly overrepresented' : fHomeless > 1 ? 'overrepresented' : 'underrepresented'} in homeless population${cHomeless != null ? ` vs ${fmt(cHomeless, 2)}x ${cLabel}` : ''}`)
        : '',
      pov && getGroupValue(pov, focusRace) != null
        ? row('flag-red', `${fLabel} Poverty Rate (NE)`, `${fmt(getGroupValue(pov, focusRace)!)}%`)
        : '',
      pov && getGroupValue(pov, compareRace) != null
        ? row('', `${cLabel} Poverty Rate (NE)`, `${fmt(getGroupValue(pov, compareRace)!)}%`)
        : '',
      // a Black-only supplemental figure: it is Douglas County's share of Nebraska's Black residents, shown for the Black selection only
      focusRace === 'black' ? row('flag-gold', "Share of Nebraska's Black Population Living in Douglas County", `${supplementalData['UP-1'].black_concentration_pct}% — urban concentration increases environmental burden`) : '',
      row('', 'Environmental Burden Context', 'High urban concentration, housing instability, and poverty intersect to amplify environmental burdens — park access, air quality, and green space are unequally distributed across NE communities'),
      cite(`Source: ACS 2020–2024 (poverty rate by race); HUD PIT Count 2024 (homelessness representation ratio)${focusRace === 'black' ? '; UP-1 supplemental (Douglas County share of the state\'s Black residents)' : ''}.`),
    ));
  }

  // -- UP-4: ZIP context: housing costs, lending and Black population concentration ----------------
  function runUP4() {
    const zip = inp('up4-zip', '68104').trim();
    // an entry that is not a 5-digit ZIP gets the prompt only: no "No data" score, statewide rows or Omaha-area note (live re-test R4-5)
    if (!/^\d{5}$/.test(zip)) { out('up4', wrap(row('flag-gold', 'ZIP Code', 'Enter a 5-digit Nebraska ZIP code, for example 68104, then run the analysis again.'))); setChart('up4', '', undefined); return; }
    const hmda = cv('economics.hmda_home_purchase_denial_race_2024');
    const mv = cv('acs5_2024.median_home_value');
    const renterShare = cv('SS005');
    const zipScore: number | undefined = zip ? zctaGaps[zip] : undefined;
    const hasScore = zipScore !== undefined && zipScore > 0;
    // the ZIP-level file is the Black population concentration percentile (zcta_black_population_concentration.json), not a disparity or a risk score:
    // 0 = no Black residents estimated, absent = no estimate; no colour and no risk wording is attached to it
    const scoreLabel = hasScore
      ? `${Math.round(zipScore!)}/100 percentile among Nebraska ZIP codes (share of residents who are Black, ranked; not a disparity measure)`
      : 'No estimate for this ZIP (Black population not estimated here)';
    const scoreFlag = '';
    const bw = zctaBwGap?.[zip];
    const bwRow = bw == null ? '' : bw.status === 'ok'
      ? row('', `Black vs White gap — ZIP ${zip}`, `typical ratio ${fmt(bw.median_rr ?? 0, 2)}x across ${bw.pairs} indicators (${bw.sig_worse ?? 0} significantly worse for Black residents, BH q=0.05)${bw.top?.[0] ? `; top: ${bw.top[0].label}: Black ${fmt(bw.top[0].black, 1)} vs White ${fmt(bw.top[0].white, 1)} (${bw.top[0].year})` : ''}. Black alone vs White alone, both including Hispanic residents.`)
      : row('flag-gold', `Black vs White gap — ZIP ${zip}`, `Not shown: ${bw.reason ?? 'not enough reliable data'}`);
    // the ALICE figure is Nebraska statewide (analyze_supplemental_data UP-4 'geography'), shown for every ZIP and labelled statewide
    out('up4', wrap(
      row('', 'Data Scope', `${zctaBwGap ? 'Only the Black population concentration and the Black vs White gap are' : 'Only the Black population concentration is'} specific to ZIP ${zip}. The other rows are Nebraska statewide figures, labelled as such.`),
      row(scoreFlag, `Black population concentration — ZIP ${zip}`, scoreLabel),
      bwRow,
      mv
        ? row('flag-red', `Median Home Value — ${fLabel} vs ${cLabel} (${effectiveGeoName()}, ACS)`, `${fLabel} ${fmtDollar(getGroupValue(mv, focusRace) ?? 0)} vs ${cLabel} ${fmtDollar(getGroupValue(mv, compareRace) ?? 0)}`)
        : row('flag-red', `${fLabel} Renter Cost Burden 30%+ (NE statewide)`, (renterBurdenSupp(focusRace) != null ? `${renterBurdenSupp(focusRace)}% of ${fLabel} renter households — ACS 2019–2023` : `Not published for ${fLabel} in the loaded data`)),
      (() => { const fv = getGroupValue(mv, focusRace); const cv2 = getGroupValue(mv, compareRace); return fv != null && cv2 != null ? row('flag-gold', `Home Value Gap (Wealth) — ${fLabel} vs ${cLabel}`, `${fmtDollar(Math.abs(cv2 - fv))}/household`) : row('', `${cLabel} Renter Cost Burden 30%+ (NE statewide)`, `${compareRace === 'white' ? supplementalData['UP-5'].ne_white_cost_burden_pct : (compareRace === 'black' ? supplementalData['UP-5'].ne_black_cost_burden_pct : null) ?? 'N/A'}% — ACS 2019–2023`); })(),
      row('flag-red', `Mortgage Denial Rate — ${fLabel} (NE statewide, 2024)`, hmda && getGroupValue(hmda, focusRace) != null ? `${fmt(getGroupValue(hmda, focusRace)!)}%` : hmda ? `${fmt(hmda.ne_state_avg ?? 0)}% NE avg — ${fLabel} not separately reported in HMDA 2024` : `NE statewide mortgage denial rate: ${nv(HMDA_ID, 'ne_state_avg')}% (HMDA 2024)`),
      row('flag-red', `${fLabel} ALICE Distress (2024) — Nebraska statewide`, focusRace === 'black'
        ? `${supplementalData['UP-4'].alice_black_douglas_pct}% of ${fLabel} households below the ALICE threshold (Nebraska statewide, not ${zip})`
        : hmda && getGroupValue(hmda, focusRace) != null
          ? `${fLabel} HMDA mortgage denial: ${fmt(getGroupValue(hmda, focusRace)!)}% — economic access proxy (ALICE not disaggregated for ${fLabel})`
          : mv && getGroupValue(mv, focusRace) != null
            ? `${fLabel} median home value: ${fmtDollar(getGroupValue(mv, focusRace)!)} — wealth gap proxy (ALICE not disaggregated for ${fLabel})`
            : `${fLabel} ALICE data are not available in the atlas`),
      cite('Source: Black population concentration percentile (ACS 5-year, table B01001, by ZIP); ACS 2020–2024 (median home values, NE statewide); HMDA 2024 (NE statewide); ALICE 2024 (NE statewide).'),
    ));
  }

  // -- UP-5: Infrastructure Investment Gap ------------------------------------
  function runUP5() {
    const burden = cv('economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023');
    const pre1940 = cv('economics.acs_ne_housing_pre1940_share_2023');
    const own = cv('acs5_2024.homeownership');
    const ownFv = own ? getGroupValue(own, focusRace) ?? 0 : 0;
    const ownCv = own ? getGroupValue(own, compareRace) : null;
    const ownGap = (ownFv && ownCv) ? (ownCv / ownFv) : null;
    out('up5', wrap(
      own
        ? row('flag-red', `Homeownership Rate (${HOWN_VINTAGE})`, dynCmpStr(own) + (ownGap ? ` — ${fmt(ownGap, 2)}x gap` : ''))
        : row('flag-red', 'Homeownership Rate', `${fLabel} homeownership significantly below ${cLabel}`),
      pre1940
        ? row('flag-gold', 'Pre-1940 Housing Stock Share', `${fmt(getGroupValue(pre1940, focusRace) ?? 0)}% ${fLabel}-occupied${getGroupValue(pre1940, compareRace) != null ? ` vs ${fmt(getGroupValue(pre1940, compareRace)!)}% ${cLabel}` : ''} — older housing = higher infra costs`)
        : row('flag-gold', 'Pre-1940 Housing Stock Share', typeof (supplementalData['UP-5'] as unknown as Record<string, unknown>).pre1940_all_housing_pct === 'number'
            ? `${(supplementalData['UP-5'] as unknown as Record<string, number>).pre1940_all_housing_pct}% of all Nebraska housing units were built before 1940 (not specific to ${fLabel}-occupied housing)`
            : own && getGroupValue(own, focusRace) != null
              ? `${fLabel} homeownership: ${fmt(getGroupValue(own, focusRace)!)}% — pre-1940 stock data not disaggregated for ${fLabel}; homeownership shown as housing quality proxy`
              : `NE pre-1940 housing data not disaggregated by race beyond Black population`),
      burden
        ? row('flag-red', 'Homeowner Cost Burden 30%+', `${fLabel} ${fmt(getGroupValue(burden, focusRace) ?? 0)}% vs ${cLabel} ${fmt(getGroupValue(burden, compareRace) ?? 0)}%${burden.rr != null ? ` — ${fmt(burden.rr, 2)}x disparity` : ''}`)
        : row('flag-red', 'Homeowner Cost Burden 30%+', `Not published for ${fLabel} in the loaded data (the supplemental cost-burden figure is a renter share and is not used for homeowners)`),
      bmk('economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023'),
      bmk('economics.acs_ne_median_home_value_black_vs_white_2023', '$'),
      cite('Source: ACS 2019–2023 DP04 (housing conditions).'),
    ));
  }

  // -- CP-1: Minority Contractor Finder --------------------------------------
  function runCP1() {
    const county = inp('cp1-county', 'Nebraska statewide');
    const cp1 = supplementalData['CP-1']; // EEO-4 PUF 2023; ABS 2022
    // 2026-12-18: every row here used to read a Black-only supplementalData constant (govt
    // employment share, population share, a precomputed near-parity ratio, employer firm count)
    // under a dynamic ${fLabel} label -- so any non-Black selection showed Black's own numbers
    // mislabeled as the selected race's. Checked what real per-race data actually exists before
    // fixing: EEO-4 govt-employment share is only published for Black + White (confirmed via
    // supplementalData['CL-1'], the only other place this metric appears); population share has
    // full real per-race coverage via cv('population.race_share_2023') (same source DM-1 already
    // uses); employer-firm ownership has real per-race ABS 2022 SHARE data for White/Asian/Black
    // via cv('economics.abs_employer_firms_share_race') -- a genuinely different, more complete
    // metric than the old single Black firm-count constant. Wire in what's real; honest fallback
    // for the rest, instead of fabricating or defaulting to Black's numbers.
    const cl1 = supplementalData['CL-1']; // EEO-4 PUF 2023 (govt employment) -- Black + White only
    const govtShare = focusRace === 'black' ? cp1.govt_employment_share : (focusRace === 'white' ? cl1.govt_employment_white_pct : null);
    const popShare = cv('population.race_share_2023');
    const popSharePct = getGroupValue(popShare, focusRace);
    const nearParity = (govtShare != null && popSharePct != null && popSharePct > 0) ? govtShare / popSharePct : null;
    const firmShare = cv('economics.abs_employer_firms_share_race');
    const firmShareVal = firmShare ? getGroupValue(firmShare, focusRace) : null;
    out('cp1', wrap(
      govtShare != null
        ? row('flag-red', `${fLabel} Share of NE State/Local Govt Employment`, `${fmt(govtShare, 2)}% (EEO-4, not independently verified)`)
        : row('flag-gold', `${fLabel} Share of NE State/Local Govt Employment`, `EEO-4 government-employment share not separately published for ${fLabel} in NE — available for Black and White`),
      popSharePct != null
        ? row('', `${fLabel} Population Share (NE)`, `~${popSharePct < 0.1 ? popSharePct.toFixed(3) : fmt(popSharePct, 1)}% (2020–2024 ACS estimate)`)
        : row('', `${fLabel} Population Share (NE)`, `Population share data not separately available for ${fLabel}`),
      nearParity != null ? row('flag-gold', 'Near-Parity Ratio', `${fmt(nearParity, 2)}x (employment ÷ population share)`) : '',
      firmShareVal != null
        ? row('flag-red', `${fLabel}-Owned Employer Firms Share (NE)`, `${fmt(firmShareVal, 2)}% of NE employer firms (ABS 2022)`)
        : row('flag-gold', `${fLabel}-Owned Employer Firms Share (NE)`, `ABS 2022 employer-firm ownership share not separately published for ${fLabel} — available for White, Asian, Black`),
      row('', 'DBE/MBE Registry Note', county === 'Nebraska statewide' ? 'NDOT.nebraska.gov certified DBE directory (statewide)' : `${county} County area: NDOT.nebraska.gov certified DBE directory`),
      cite('Source: EEO-4 PUF 2023; ABS 2022 (employer firms by race of owner); ACS 2020–2024 (population share).'),
    ));
  }

  // -- CP-2: DBE Goal Calculator ----------------------------------------------
  function runCP2() {
    const rawAmt = inp('cp2-amt', '5000000');
    const amt = parseFloat(rawAmt.replace(/[^0-9.]/g, '')) || 5000000;
    const dbe_goal = 0.04 * amt;
    const cp2 = supplementalData['CP-2']; // ABS 2022; USDOT DBE regulations 49 CFR Part 26
    // 2026-12-18: the firm-share and market-share rows used to read cp2.black_employer_firms /
    // cp2.black_market_share_pct unconditionally under ${fLabel} -- same bug as CP-1. Real
    // per-race ABS 2022 ownership-share data exists (White/Asian/Black) via
    // cv('economics.abs_employer_firms_share_race'); wire it in and fall back honestly for the
    // other 7 races instead of showing Black's 3.8% market share as if it were theirs.
    const firmShare = cv('economics.abs_employer_firms_share_race');
    const firmShareVal = firmShare ? getGroupValue(firmShare, focusRace) : null;
    out('cp2', wrap(
      row('', 'Project Amount', fmtDollar(amt)),
      row('flag-gold', 'Recommended DBE Participation Goal', `4.0% — ${fmtDollar(dbe_goal)}`),
      firmShareVal != null
        ? row('flag-red', `${fLabel}-Owned Employer Firms Share (NE)`, `${fmt(firmShareVal, 2)}% of NE employer firms (ABS 2022) — supply-side pipeline basis`)
        : row('flag-gold', `${fLabel}-Owned Employer Firms Share (NE)`, `ABS 2022 employer-firm ownership share not separately published for ${fLabel} — available for White, Asian, Black`),
      firmShareVal != null
        ? row('', 'Disparity Ratio Basis', `${fLabel} employer firms: ${fmt(firmShareVal, 2)}% of NE employer firms (ABS 2022 share) — reference counts: ${cp2.black_employer_firms} Black-owned of an estimated ${formatNumber(cp2.white_employer_firms_est)}+ statewide`)
        : row('', 'Disparity Ratio Basis', `NE employer-firm counts by race (ABS 2022): ${formatNumber(cp2.black_employer_firms)} Black-owned of an estimated ${formatNumber(cp2.white_employer_firms_est)}+ statewide`),
      row('', 'About This Goal', 'Illustrative planning figure: 4.0% is a placeholder. Actual DBE contract goals are set by the contracting agency for each project under its goal methodology (49 CFR 26.45).'),
      cite('Source: ABS 2022 (employer firms by race of owner); USDOT DBE regulations 49 CFR Part 26.'),
    ));
  }

  // -- CP-3: Prevailing Wage Checker -----------------------------------------
  function runCP3() {
    const unemp = cv('economics.unemployment_race_epi');
    const exec = cv('economics.eeo1_share_executives');
    const cp3 = supplementalData['CP-3']; // NLIHC Out of Reach 2026
    out('cp3', wrap(
      exec
        ? row('flag-red', 'Exec/Senior Officials Share (EEO-1 2023)', dynCmpStr(exec))
        : row('flag-red', `${fLabel} Workers in Mgmt/Professional`, `${fbNo(`Management/professional occupation data not separately tabulated for ${fLabel} in EEO-1 NE`)}`),
      exec
        ? row('flag-red', `${fLabel}:${cLabel} Executive Representation Gap`, `${(() => { const fv = getGroupValue(exec, focusRace); const cv2 = getGroupValue(exec, compareRace); return (fv != null && cv2 != null && cv2 > 0) ? (fv / cv2 * 100).toFixed(1) : 'N/A'; })()}% — severe leadership underrepresentation`)
        : '',
      unemp
        ? row('flag-red', 'Unemployment Rate', dynCmpStr(unemp))
        : row('flag-red', `${fLabel} Unemployment Rate`, `NE statewide: ${statewideList(EPI_UNEMP_ID, ', ')} (EPI 2026Q2)`),
      row('flag-red', 'Wage Access Gap', `${fLabel} workers concentrated in lower-wage sectors`),
      row('', 'NE 2026 Housing Wage', `$${cp3.housing_wage}/hr needed for 2BR — well above $${cp3.min_wage} min wage`),
      cite('Source: EEOC EEO-1 PUF 2023 (executive/senior official shares); ACS 2019–2023 B24010; NLIHC Out of Reach 2026.'),
    ));
  }

  // -- CP-4: Section 3 Workforce Requirements --------------------------------
  function runCP4() {
    const rawAmt = inp('cp4-amt', '500000');
    const amt = parseFloat(rawAmt.replace(/[^0-9.]/g, '')) || 500000;
    const required = amt >= 200000;
    const pov = cv('acs5_2024.poverty_rate');
    const pov_b = pov ? `${fmt(getGroupValue(pov, focusRace) ?? 0)}%` : 'elevated';
    out('cp4', wrap(
      row(required ? 'flag-gold' : 'flag-grn', 'Section 3 Trigger', required ? 'YES — Project amount meets $200k threshold' : 'Below $200k threshold — Section 3 not triggered'),
      required ? row('', 'Required Section 3 Worker Hire %', '25% of new hires must be Section 3 workers') : '',
      row('flag-red', `${fLabel} Poverty Rate (NE)`, `${pov_b} — large Section 3-eligible pool`),
      row('', 'Section 3 Worker Definition', 'Income =80% Area Median Income OR residing in public housing'),
      cite('Source: HUD Section 3 Final Rule (24 CFR Part 75); ACS 2019–2023 poverty data.'),
    ));
  }

  // -- CP-5: Community Benefit Tracker ---------------------------------------
  function runCP5() {
    const inc = cv('acs5_2024.median_household_income');
    const pov = cv('acs5_2024.poverty_rate');
    if (!inc && !pov) { out('cp5', wrap(row('flag-gold', `${fLabel} Community Benefit Baseline`, `${fbNo(`Income and poverty data not available for ${fLabel} in ACS 5-year NE estimates`)} — ${stateTag()}NE State Avg poverty: ${nv(POV_ID,'ne_state_avg')}%${neAvgDollars('acs5_2024.median_household_income') ? `, median HH income: ${neAvgDollars('acs5_2024.median_household_income')}` : ''}`), row('', fbList('Available NE ACS Race Data'), `Black poverty ${nv(POV_ID,'black')}% | Hispanic ${nv(POV_ID,'hispanic')}% | AIAN ${nv(POV_ID,'aian')}% | White ${nv(POV_ID,'white')}% | Asian ${nv(POV_ID,'asian')}%`), cite('Source: ACS 2020–2024 5-year estimates (B17001, S1901).'))); return; }
    const incFv = inc ? (getGroupValue(inc, focusRace) ?? 0) : 0;
    const incCv = inc ? getGroupValue(inc, compareRace) : null;
    const gap = incFv && incCv ? incCv - incFv : null;
    out('cp5', wrap(
      pov ? row('flag-red', `${fLabel} Poverty Rate — Baseline`, `${fmt(getGroupValue(pov, focusRace) ?? 0)}%`) : row('flag-red', `${fLabel} Poverty Rate`, selectedGeoName() ? `${fbNo('')} (statewide NE State Avg: ${nv(POV_ID,'ne_state_avg')}%)` : `NE State Avg: ${nv(POV_ID,'ne_state_avg')}% (race-specific data not separately tabulated for ${fLabel} in ACS 5-year NE)`),
      inc ? row('flag-red', `${fLabel} Median Household Income`, fmtDollar(incFv)) : row('flag-red', `${fLabel} Median Household Income`, selectedGeoName() ? fbNo('') : `${nv('acs5_2024.median_household_income','ne_state_avg') != null ? `NE State Avg: ${fmtDollar(Number(nv('acs5_2024.median_household_income','ne_state_avg')))} (all races); ` : ''}race-specific income data not separately tabulated for ${fLabel} in ACS 5-year NE`),
      incCv != null ? row('', `${cLabel} Median Household Income`, fmtDollar(incCv)) : '',
      inc?.hispanic != null && focusRace !== 'hispanic' && compareRace !== 'hispanic' ? row('', 'Hispanic Median Household Income', fmtDollar(inc.hispanic!)) : '',
      inc?.asian != null && focusRace !== 'asian' && compareRace !== 'asian' ? row('', 'Asian Median Household Income', fmtDollar(inc.asian!)) : '',
      gap ? row('flag-gold', 'Income Gap to Close', `${fmtDollar(gap)}/year per household`) : '',
      inc ? row('', 'Living Wage NE (single adult)', `~${fmtDollar(supplementalData['CP-5'].ne_living_wage_annual)}/yr — ${fLabel} median ${(incFv / supplementalData['CP-5'].ne_living_wage_annual * 100).toFixed(0)}% of living wage`) : '',
      cite('Source: ACS 2019–2023; MIT Living Wage Calculator (NE, 2025).'),
    ));
  }

  // -- BB-1: Broadband Access Equity -------------------------------------------
  function runBB1() {
    let bb = cv('acs5_2024.broadband_subscription');
    let bbStatewide = false;
    if (!bb && selectedGeoId !== 'NE') {
      const neC = neCanMap.get('acs5_2024.broadband_subscription');
      if (neC) recordNums('state', neC);
      if (neC && getGroupValue(neC, focusRace) != null) {
        const base = { black: neC.black, white: neC.white ?? null, hispanic: neC.hispanic, asian: neC.asian, aian: neC.aian, nhpi: neC.nhpi, multiracial: neC.multiracial ?? null, other: neC.other ?? null, ne_state_avg: neC.ne_state_avg };
        bb = { ...base, rr: getDynRR(base as unknown as CvResult), focal: getGroupValue(base as unknown as CvResult, focusRace), ref: getGroupValue(base as unknown as CvResult, compareRace) };
        bbStatewide = true;
      }
    }
    if (!bb) { out('bb1', wrap(row('flag-gold', `${fLabel} Broadband Access`, `${fbNo(`Race-specific broadband data not available for ${fLabel} in ACS 5-year NE`)} — NE State Avg: ${nv('acs5_2024.broadband_subscription', 'ne_state_avg')}%`), row('', fbList('Available NE ACS Race Data'), statewideList('acs5_2024.broadband_subscription')), cite('Source: ACS 2020–2024 5-year estimates (Table B28009).'))); return; }
    const bbF = getGroupValue(bb, focusRace) ?? 0;
    const bbC = getGroupValue(bb, compareRace) ?? 0;
    const bbN = bb.ne_state_avg;
    const rr = bbC > 0 ? bbF / bbC : null;
    out('bb1', wrap(
      bbStatewide ? row('flag-gold', 'Geography Note', 'County-level broadband data not available — Nebraska statewide data shown') : '',
      row(bbF < 70 ? 'flag-red' : bbF < 80 ? 'flag-gold' : '', `${fLabel} Broadband Subscription Rate`, `${fmt(bbF)}%`),
      row('', `${cLabel} Broadband Subscription Rate`, `${fmt(bbC)}%`),
      bbN != null ? row('', 'Nebraska State Average', `${fmt(bbN)}%`) : '',
      rr != null ? row(rr < 0.95 ? 'flag-red' : '', `Subscription Rate Ratio (${fLabel}/${cLabel})`, `${fmt(rr, 2)}x — ${rr < 0.95 ? 'Digital access disparity present' : 'Near parity'}`) : '',
      bbF > 0 && bbC > 0 ? row('flag-gold', 'Absolute Gap', absGap(bbF, bbC, '%') + ` — ${fLabel} vs ${cLabel}`) : '',
      row('', 'Policy Context', 'Broadband gaps limit remote work, telehealth, and educational access in underserved communities'),
      cite('Source: ACS 5-Year 2020–2024 (Table B28009); U.S. Census Bureau.'),
    ));
  }

  // -- TR-1: Public Transit Access Equity ---------------------------------------
  function runTR1() {
    let tr = cv('acs5_2024.public_transit_commute');
    let trStatewide = false;
    if (!tr && selectedGeoId !== 'NE') {
      const neC = neCanMap.get('acs5_2024.public_transit_commute');
      if (neC) recordNums('state', neC);
      if (neC && getGroupValue(neC, focusRace) != null) {
        const base = { black: neC.black, white: neC.white ?? null, hispanic: neC.hispanic, asian: neC.asian, aian: neC.aian, nhpi: neC.nhpi, multiracial: neC.multiracial ?? null, other: neC.other ?? null, ne_state_avg: neC.ne_state_avg };
        tr = { ...base, rr: getDynRR(base as unknown as CvResult), focal: getGroupValue(base as unknown as CvResult, focusRace), ref: getGroupValue(base as unknown as CvResult, compareRace) };
        trStatewide = true;
      }
    }
    if (!tr) { out('tr1', wrap(row('flag-gold', `${fLabel} Public Transit Commute`, `${fbNo(`Race-specific transit data not available for ${fLabel} in ACS 5-year NE`)} — NE State Avg: ${nv('acs5_2024.public_transit_commute', 'ne_state_avg')}%`), row('', fbList('Available NE ACS Race Data'), statewideList('acs5_2024.public_transit_commute')), cite('Source: ACS 2020–2024 5-year estimates (Table B08301).'))); return; }
    const trF = getGroupValue(tr, focusRace) ?? 0;
    const trC = getGroupValue(tr, compareRace) ?? 0;
    const trN = tr.ne_state_avg;
    const rr = trC > 0 ? trF / trC : null;
    out('tr1', wrap(
      trStatewide ? row('flag-gold', 'Geography Note', 'County-level transit data not available — Nebraska statewide data shown') : '',
      row('', `${fLabel} Public Transit Commute Rate`, `${fmt(trF)}%`),
      row('', `${cLabel} Public Transit Commute Rate`, `${fmt(trC)}%`),
      trN != null ? row('', 'Nebraska State Average', `${fmt(trN)}%`) : '',
      rr != null ? row(rr > 1.2 ? 'flag-gold' : '', `Transit Use Ratio (${fLabel}/${cLabel})`, `${fmt(rr, 2)}x — ${rr > 1.2 ? `${trF > trC ? fLabel : cLabel} commuters more transit-dependent` : 'Similar transit use rates'}`) : '',
      trF > 0 && trC > 0 ? row('', 'Absolute Gap', absGap(trF, trC, '%') + ` — ${fLabel} vs ${cLabel} transit commute rate`) : '',
      row('', 'Policy Context', 'Higher transit dependency signals infrastructure gaps — lower car ownership rates and limited transit routes in rural NE affect access to employment and services'),
      cite('Source: ACS 5-Year 2020–2024 (Table B08301); U.S. Census Bureau.'),
    ));
  }

  // -- EC-1: Income Inequality Decomposition ---------------------------------
  function runEC1(outId = 'ec1') {
    const geo = toolGeo('ec1-geo');
    const inc = cv('acs5_2024.median_household_income');
    const pov = cv('acs5_2024.poverty_rate');
    const pc = cv('acs5_2024.per_capita_income');
    out(outId, wrap(
      inc
        ? row('flag-red', `${fLabel} Median HH Income — ${geo}`, fmtDollar(getGroupValue(inc, focusRace) ?? 0))
        : row('flag-red', `${fLabel} Median HH Income — ${geo}`, noValue('acs5_2024.median_household_income', true)),
      inc && getGroupValue(inc, compareRace) != null ? row('', `${cLabel} Median HH Income`, fmtDollar(getGroupValue(inc, compareRace)!)) : '',
      inc?.hispanic != null && focusRace !== 'hispanic' && compareRace !== 'hispanic' ? row('', 'Hispanic Median HH Income', fmtDollar(inc.hispanic!)) : '',
      inc?.asian != null && focusRace !== 'asian' && compareRace !== 'asian' ? row('', 'Asian Median HH Income', fmtDollar(inc.asian!)) : '',
      inc?.rr ? row('flag-red', `Income Ratio (${fLabel}/${cLabel})`, `${fmt(inc.rr, 2)}x — ${fLabel} earn ${(inc.rr * 100).toFixed(0)} cents per ${cLabel} dollar`) : '',
      inc ? row('', 'Absolute Gap (Income)', absGap(getGroupValue(inc, focusRace) ?? 0, getGroupValue(inc, compareRace), '$')) : '',
      pov ? row('flag-red', 'Poverty Rate', dynCmpStr(pov)) : row('flag-red', `${fLabel} Poverty Rate`, noValue(POV_ID)),
      pc
        ? row('flag-red', `${fLabel} Per Capita Income`, fmtDollar(getGroupValue(pc, focusRace) ?? 0))
        : row('flag-red', `${fLabel} Per Capita Income`, noValue('acs5_2024.per_capita_income', true)),
      cite(`Source: ${ACS_VINTAGE} 5-year estimates (S1901, B17001, S1902).`),
      bmk('economics.median_household_income_2023', '$'),
    ));
  }

  // -- EC-2: Labor Market Discrimination Index --------------------------------
  /**
   * R9 re-test F1: the "Median Earnings" row of a card that has no earnings figure for the group. For a county or city that is "Not published for
   * <group> in <place>", the Nebraska average (when the loaded data holds one) after it, labelled statewide; Nebraska keeps its own sentence.
   */
  function earningsMissing(): string {
    const place = selectedGeoName();
    if (!place) return `NE State Avg median earnings not disaggregated for ${fLabel} in ACS 5-year NE estimates`;
    const avg = neAvgDollars('acs5_2024.median_earnings_workers_16');
    return `Not published for ${fLabel} in ${place}${avg ? `. Nebraska statewide, not ${place}: NE State Avg ${avg}` : ''}`;
  }
  function runEC2() {
    const geo = toolGeo('ec2-geo');
    const unemp = cv('economics.unemployment_race_epi') ?? cv('WF001');
    const earn = cv('acs5_2024.median_earnings_workers_16') ?? cv('WF004');
    const lfpr = cv('WF003');
    const empRatio = cv('WF002');
    const occSeg = cv('WF006');
    const blueCollar = cv('WF007');
    const wageGap = cv('WF008');
    // economics.unemployment_race_epi is 'lower_better' — a HIGH focus/compare ratio is
    // the adverse direction (same indicator/direction as WF-1's identical fix).
    const ec2Lw = getIndicatorDirection('economics.unemployment_race_epi') === 'higher_better';
    const ec2Cls = unemp?.rr != null ? rrClass(unemp.rr, ec2Lw) : 'flag-red';
    out('ec2', wrap(
      unemp
        ? row('flag-red', `Unemployment Rate — ${geo}`, dynCmpStr(unemp))
        : row('flag-red', `${fLabel} Unemployment Rate — ${geo}`, `NE statewide: ${statewideList(EPI_UNEMP_ID, ', ')} (EPI 2026Q2)`),
      unemp?.rr != null ? row(ec2Cls, `Unemployment Ratio (${fLabel}/${cLabel})`, `${fmt(unemp.rr, 2)}x — ${dispFlag(unemp.rr, ec2Lw)}`) : '',
      unemp ? row('', 'Absolute Gap (Unemployment)', absGap(getGroupValue(unemp, focusRace) ?? 0, getGroupValue(unemp, compareRace), '%')) : '',
      lfpr ? row('', 'Labor Force Participation Rate', dynCmpStr(lfpr)) : '',
      empRatio ? row('', 'Employment-Population Ratio', dynCmpStr(empRatio)) : '',
      earn
        ? row('flag-red', 'Median Earnings (Full-Time)', dynCmpStr(earn, '$', 0) + (earn.rr != null ? ` — ${fmt(earn.rr, 2)}x ratio` : ''))
        : row(selectedGeoName() ? 'flag-gold' : 'flag-red', 'Median Earnings', earningsMissing()),
      wageGap ? row('flag-red', 'Wage Gap (Focal vs. Reference Race)', dynCmpStr(wageGap)) : '',
      occSeg ? row('flag-gold', 'Occupation Segregation Index', dynCmpStr(occSeg)) : '',
      blueCollar ? row('', 'Blue-Collar Occupation Concentration', dynCmpStr(blueCollar)) : '',
      unemp?.rr != null ? row(ec2Cls, 'Labor Market Discrimination Score', `${dispFlag(unemp.rr, ec2Lw)} — ${fmt(unemp.rr, 1)}x unemployment ratio`) : '',
      cite('Source: ACS 2020–2024 median earnings; Workforce indicators of the Nebraska Equity Atlas; NE BLS LAUS 2024.'),
    ));
  }

  // -- EC-3: Business Formation Gap ------------------------------------------
  function runEC3() {
    const geo = toolGeo('ec3-geo');
    const hmda = cv('economics.hmda_home_purchase_denial_race_2024');
    const hmdaFv = hmda ? (getGroupValue(hmda, focusRace) ?? 0) : 0;
    const hmdaCv = hmda ? getGroupValue(hmda, compareRace) : null;
    const ratio = hmda ? (hmdaCv ? (hmdaFv / hmdaCv).toFixed(2) : hmdaFv > 0 ? '1.00' : null) : null;
    const ec3 = supplementalData['EC-3']; // ABS 2022; SBA FOIA 2026-06-30 (Black-owned firms only -- no per-race equivalent exists)
    // 2026-12-18: the firm-count row used ec3.black_employer_firms unconditionally under
    // ${fLabel}, same bug as CP-1/CP-2. Real per-race ABS 2022 ownership-SHARE data exists
    // (White/Asian/Black) via cv('economics.abs_employer_firms_share_race') -- wire it in.
    // The SBA 7(a) loan rows are genuinely Black-only: they come from a specific SBA FOIA
    // request scoped to Black-owned firms (confirmed: no per-race SBA indicator exists anywhere
    // in the canonical data), so there's no honest way to make them dynamic -- relabel them
    // explicitly as Black-specific instead of leaving them silently wrong for every other race.
    const firmShare = cv('economics.abs_employer_firms_share_race');
    const firmShareVal = firmShare ? getGroupValue(firmShare, focusRace) : null;
    out('ec3', wrap(
      firmShareVal != null
        ? row('flag-red', `${fLabel}-Owned Employer Firms Share (NE) — ${geo}`, `${fmt(firmShareVal, 2)}% of NE employer firms (ABS 2022)`)
        : row('flag-gold', `${fLabel}-Owned Employer Firms Share (NE) — ${geo}`, `ABS 2022 employer-firm ownership share not separately published for ${fLabel} — available for White, Asian, Black`),
      row('', 'Black-Owned Employer Firms (NE, count)', `${ec3.black_employer_firms} firms (ABS 2022)`),
      row('', 'SBA 7(a) NE Loans, Black-Owned Firms (FY 2020–FY 2026)', `$${ec3.sba_7a_total_amount_millions}M total — ${ec3.sba_7a_total_loans.toLocaleString()} loans`),
      row('flag-red', 'SBA Douglas + Lancaster Concentration — Black-Owned Firms', `${ec3.sba_douglas_lancaster_loan_pct}% of loans — SBA loan data is only tracked by race for Black-owned firms`),
      hmda
        ? row('flag-red', `Mortgage Denial Rate — ${fLabel} (2024)`, `${fmt(hmdaFv)}% (proxy for capital access)`)
        : row('flag-red', `Mortgage Denial Rate — ${fLabel} (2024)`, `HMDA 2024 NE statewide: ${statewideList(HMDA_ID, ', ')}`),
      hmdaCv != null ? row('', `Mortgage Denial Rate — ${cLabel} (2024)`, `${fmt(hmdaCv)}%`) : '',
      ratio ? row('flag-red', 'Capital Access Gap', `${ratio}x the ${cLabel} denial rate`) : '',
      cite('Source: ABS 2022; SBA FOIA 2026-06-30; HMDA 2024 (FFIEC).'),
    ));
  }

  // -- EC-4: Credit Access Disparity (HMDA) ----------------------------------
  function runEC4() {
    const geo = toolGeo('ec4-geo');
    const yr = selectedYear;
    const hmda = cv(`economics.hmda_home_purchase_denial_race_${yr}`);
    const homeown = cv('acs5_2024.homeownership');
    if (!hmda) { out('ec4', wrap(row('flag-gold', `HMDA ${yr} Data`, `HMDA data not available for the selected year (${yr}) — available years: 2024`), row('', 'NE 2024 Mortgage Denial Rates', statewideList(HMDA_ID)), cite('Source: HMDA/FFIEC 2024 NE Aggregations.'))); return; }
    const ec4Fv = getGroupValue(hmda, focusRace) ?? 0;
    const ec4Cv = getGroupValue(hmda, compareRace);
    const ec4RatioNum = ec4Cv != null && ec4Cv > 0 ? ec4Fv / ec4Cv : null;
    const ratio = ec4RatioNum != null ? ec4RatioNum.toFixed(2) : 'N/A';
    // economics.hmda_home_purchase_denial_race_* is 'lower_better' — a HIGH focus/compare
    // denial-rate ratio is the adverse direction.
    const ec4Lw = getIndicatorDirection(`economics.hmda_home_purchase_denial_race_${yr}`) === 'higher_better';
    const ec4Cls = ec4RatioNum != null ? rrClass(ec4RatioNum, ec4Lw) : 'flag-red';
    out('ec4', wrap(
      row('flag-red', `Mortgage Denial Rate — ${geo} (${yr})`, dynCmpStr(hmda)),
      hmda.hispanic != null && focusRace !== 'hispanic' && compareRace !== 'hispanic' ? row('flag-red', `Hispanic Mortgage Denial Rate (${yr})`, `${fmt(hmda.hispanic)}%`) : '',
      hmda.asian != null && focusRace !== 'asian' && compareRace !== 'asian' ? row('', `Asian Mortgage Denial Rate (${yr})`, `${fmt(hmda.asian)}%`) : '',
      hmda.aian != null && focusRace !== 'aian' && compareRace !== 'aian' ? row('', `AIAN Mortgage Denial Rate (${yr})`, `${fmt(hmda.aian)}%`) : '',
      ec4RatioNum != null ? row(ec4Cls, `Denial Ratio (${fLabel}/${cLabel})`, `${ratio}x — ${dispFlag(ec4RatioNum, ec4Lw)}`) : row('', `Denial Ratio (${fLabel}/${cLabel})`, 'N/A'),
      row('', 'Absolute Gap (Denial Rate)', absGap(getGroupValue(hmda, focusRace) ?? 0, getGroupValue(hmda, compareRace), '%')),
      homeown
        ? row('flag-red', `Homeownership Rate (${HOWN_VINTAGE})`, dynCmpStr(homeown) + (getGroupValue(homeown, compareRace) != null ? ` — ${((getGroupValue(homeown, compareRace)!) - (getGroupValue(homeown, focusRace) ?? 0)).toFixed(1)}pp gap` : ''))
        : row('flag-red', `${fLabel} Homeownership Rate`, `${noPlacePrefix()}${raceList(HOWN_ID, true)}`),
      cite(`Source: HMDA/FFIEC ${yr} NE Aggregations; ACS 2019–2023 homeownership. Vintage: ${yr}.`),
    ));
  }

  // -- EC-5: Economic Mobility Predictor -------------------------------------
  function runEC5() {
    const inc = cv('acs5_2024.median_household_income');
    const own = cv('acs5_2024.homeownership');
    const edu = cv('acs5_2024.bachelor_s_or_higher_25');
    const unemp = cv('economics.unemployment_race_epi');
    // R14 (B1): the score names the banner place only when a component it averages is the place's own value; the employment component is always
    // Nebraska's (EPI has no county or city series), so a place with no published income, homeownership or education figure gets "Nebraska statewide"
    const isOwn = (id: string): boolean => selectedGeoId !== 'NE' && getGroupValue(canMap.get(id) ?? null, focusRace) != null;
    const usesPlace = (inc?.rr != null && isOwn('acs5_2024.median_household_income')) || (own?.rr != null && isOwn('acs5_2024.homeownership')) || (edu?.rr != null && isOwn('acs5_2024.bachelor_s_or_higher_25'));
    const geo = selectedGeoName() != null && !usesPlace ? 'Nebraska statewide' : toolGeo('ec5-geo');
    const mixed = selectedGeoName() != null && usesPlace && unemp?.rr != null;
    // the REI-NE parity rule for every component (lib/analyze-display parityScore): 100 x min(1, value / comparison) when higher is better, 100 x min(1, comparison / value) when lower is better
    const incPar = parityScore(inc?.rr, true); const ownPar = parityScore(own?.rr, true); const eduPar = parityScore(edu?.rr, true); const unempPar = parityScore(unemp?.rr, false);
    const scores: number[] = [incPar, ownPar, eduPar, unempPar].filter((s): s is number => s != null);
    if (!scores.length) { out('ec5', wrap(row('flag-gold', `${fLabel} Economic Mobility`, `${fbNo(`Race-specific economic mobility indicators not available for ${fLabel} in ACS 5-year NE`)} — ${stateTag()}NE State Avg poverty ${nv(POV_ID,'ne_state_avg')}%, homeownership ${nv(HOWN_ID,'ne_state_avg')}%`), row('', fbList('Available NE ACS Data'), `Black poverty ${nv(POV_ID,'black')}%, homeownership ${nv(HOWN_ID,'black')}% | Hispanic poverty ${nv(POV_ID,'hispanic')}%, homeownership ${nv(HOWN_ID,'hispanic')}%`), cite('Source: ACS 2020–2024 5-year estimates; EPI Unemployment data.'))); return; }
    const composite = (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(0);
    out('ec5', wrap(
      row('flag-red', `Economic Mobility Score — ${geo}`, `<span style="font-size:20px;font-weight:900;color:#D54309">${composite}/100</span>${mixed ? ' <span style="font-size:12px;font-weight:400">(employment component: Nebraska statewide)</span>' : ''}`),
      inc?.rr != null ? row('flag-red', 'Income Parity Score', `${incPar!.toFixed(0)}/100 — ${dynCmpStr(inc, '$', 0)}`) : '',
      own?.rr != null ? row('flag-red', 'Homeownership Parity Score', `${ownPar!.toFixed(0)}/100 — ${dynCmpStr(own)}`) : '',
      edu ? row('flag-red', 'Education Parity Score', edu?.rr != null ? `${eduPar!.toFixed(0)}/100 — ${dynCmpStr(edu)}` : `${dynCmpStr(edu)}`) : row('flag-red', 'Education Parity Score', `${fbNo(`Education parity data not separately tabulated for ${fLabel} in ACS 5-year NE`)}`),
      unemp?.rr != null ? row('flag-red', selectedGeoName() ? 'Employment Parity Score — Nebraska statewide' : 'Employment Parity Score', `${unempPar!.toFixed(0)}/100 (Unemp ratio: ${fmt(unemp.rr, 2)}x)`) : '',
      cite('Each component\u2019s parity score is 100 × the focus group\u2019s value relative to the comparison group\u2019s (reversed for unemployment, where lower is better), capped at 100 (the REI-NE parity rule; 50 means twice as bad). The composite is their simple average. ACS 2020–2024 and EPI unemployment.'),
      bmk('workforce.acs_ne_unemp_by_education_2023'),
    ));
  }

  // -- GW-1: Needs Statement Generator --------------------------------------
  function runGW1() {
    const area = inp('gw1-area', 'Health');
    const place = placeName();
    const placeSel = selectedGeoName() != null;
    const pov = scopedCv(['acs5_2024.poverty_rate']);
    const inc = scopedCv(['acs5_2024.median_household_income']);
    const unemp = stmtUnemp();
    const unins = scopedCv(['acs5_2024.uninsured']);
    const hm = scopedCv([HMDA_ID]);
    const grad = scopedCv([GRAD_ID]);
    const hown = stmtHown();
    const has = (x: StmtInput) => x.c != null && getGroupValue(x.c, focusRace) != null;
    const a = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a');
    // each program area names the inputs its statement is about; only a value that is shown can support a gap, and only the place's own gaps
    // support a place's need (R11, N3)
    type Clause = { text: string; scope: StmtScope; gap: boolean };
    const clauses: Clause[] = [];
    const tailItems: Array<{ label: string; x: StmtInput }> = [{ label: 'poverty rate', x: pov }, { label: 'median household income', x: inc }];
    const add = (x: StmtInput, word: string, higherIsWorse: boolean, unit: '%' | '$' = '%') => {
      tailItems.push({ label: word, x });
      if (has(x)) clauses.push({ text: `${a(word)} ${word} of ${cmpPhrase(x.c, unit)}`, scope: x.scope, gap: placeGap(x, higherIsWorse) });
    };
    if (area === 'Health' || area === 'Child & Family Welfare') add(unins, 'uninsured rate', true);
    if (area === 'Employment' || area === 'Workforce Development') add(unemp, 'unemployment rate', true);
    if (area === 'Housing') { add(hm, 'mortgage denial rate', true); add(hown, 'homeownership rate', false); }
    if (area === 'Education') {
      if (focusRace === 'black') clauses.push({ text: `ACT Math scores averaging ${supplementalData['GW-1'].act_math_black_avg}, with ${supplementalData['GW-1'].act_developing_pct}% scoring in the Developing range (not independently verified)`, scope: 'state', gap: false });
      else add(grad, 'four-year graduation rate', false);
    }
    if ((area === 'Justice' || area === 'Criminal Justice') && focusRace === 'black') {
      clauses.push({ text: `a traffic stop disparity index of ${supplementalData['CJ-4'].black_disparity_min}–${supplementalData['CJ-4'].black_disparity_max} (${supplementalData['CJ-4'].years}), and ${supplementalData['GW-1'].ne_homeless_black_pct}% of the homeless population against ~${supplementalData['CP-1'].ne_black_population_share_pct}% of the state population`, scope: 'state', gap: false });
    }
    const own = clauses.filter(c => !placeSel || c.scope === 'local');
    const stateC = clauses.filter(c => placeSel && c.scope !== 'local');
    const areaSentence = own.length
      ? `In ${place}, the loaded data for ${fLabel} residents show ${own.map(c => c.text).join(', and ')}. `
      : placeSel
        ? `No values for this program area are published for ${place}${stateC.length ? '; Nebraska-wide values are shown below where noted' : ''}. `
        : `The loaded data hold no value for this program area for ${fLabel} residents. `;
    const stateSentence = stateC.length ? `Statewide, the loaded data for ${fLabel} residents show ${stateC.map(c => c.text).join(', and ')}. ` : '';
    const povSentence = has(pov) ? `The ${fLabel} poverty rate is ${cmpPhrase(pov.c)}${pov.c?.rr ? ` — ${fmt(pov.c.rr, 1)}x the ${cLabel} rate` : ''}. ` : '';
    const incSentence = has(inc) ? `The median ${fLabel} household income is ${cmpPhrase(inc.c, '$')}${inc.c?.rr ? ` (${(inc.c.rr * 100).toFixed(0)} cents per ${cLabel} dollar)` : ''}. ` : '';
    // the population: the place's own count when a place is selected (as DM-5), the loaded statewide count for Nebraska
    const lp = localGeo && localGeo.geoId === selectedGeoId && localGeo.status === 'ready' ? localGeo.population : null;
    const lcnt = lp ? lp.byRace[focusRace] : undefined;
    const popEst = placeSel
      ? (lp && lcnt != null && lcnt > 0 ? `The ${fLabel} population of ${place} is ${lcnt.toLocaleString('en-US')} (${acsFiveYearLabel(lp.year)}). ` : '')
      : (focusRace === 'black' ? `The estimated ${fLabel} population is ${supplementalData['GW-1'].ne_black_total_pop.toLocaleString()}+ residents (loaded supplemental data). ` : '');
    const areaGap = own.some(c => c.gap);
    const genGap = placeGap(pov, true) || placeGap(inc, false);
    const gw1Text = areaSentence + stateSentence + povSentence + incSentence + popEst + stmtTail(tailItems) +
      (areaGap ? `The gaps shown indicate a need for targeted ${area.toLowerCase()}-focused programming in ${place}. ` : genGap ? `The poverty and income gaps shown indicate a need for targeted programming in ${place}. ` : '') +
      NEEDS_NOTE;
    out('gw1', `<div class="az-needs">${gw1Text}</div><div class="az-cite" style="margin-top:8px">Data citations: ACS 2019–2023 5-year; ${area === 'Health' ? 'SAHIE 2022; HRSA HPSA 2024' : area === 'Employment' ? 'ACS S2301; EEO-4 2023' : area === 'Housing' ? 'HMDA 2024; ALICE 2024' : area === 'Education' ? 'NDE ACT 2024–2025; ACS B15002' : 'NCC Traffic Stop Report 2020; HUD PIT 2024'}. Vintage: 2023–2025.</div>`);
  }

  // -- GW-2: Target Population Data Pull -------------------------------------
  function runGW2() {
    const domainKey = inp('gw2-domain', 'economics');
    const CANON_ORDER = ['ne_state_avg', 'black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];
    const DISPLAY_SHORT: Record<string, string> = {
      ne_state_avg: selectedGeoId === 'NE' ? 'NE Avg' : 'NE Avg (statewide rows only)', black: 'Black', white: 'White',
      hispanic: 'Hisp.', asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: 'Two or more races',
    };

    const domainInds = new Set<string>();
    const wantDomain = canonicalDomain(domainKey);
    for (const [id, c] of canonicalToolMap.entries()) { if (canonicalDomain(c.domain) === wantDomain) domainInds.add(id); }
    for (const r of geoFilteredData) { if (canonicalDomain(r.domain) === wantDomain) domainInds.add(r.indicator_id); }
    // a place that has no published row at all (Archer CDP: every value suppressed) still has these series: each is "not published for <place>"
    if (selectedGeoId !== 'NE') for (const id of LOCAL_ANALYZE_IDS) { const d = stateDomainOf.get(id); if (d && canonicalDomain(d) === wantDomain) domainInds.add(id); }

    /** "ACS 2019–2023" for a state-level series whose rows carry a vintage; null when the data names none */
    const seriesVintage = (id: string): string | null => {
      const r = data.find(x => x.indicator_id === id && typeof (x as unknown as { vintage?: unknown }).vintage === 'string') as unknown as { vintage?: string } | undefined;
      const m = r?.vintage && /ACS/i.test(r.vintage) ? /(\d{4})\s*[-–]\s*(\d{4})/.exec(r.vintage) : null;
      return m ? `ACS ${m[1]}–${m[2]}` : null;
    };
    const isDollarLabel = (label: string) => /\(\$\)|income|home value|dollar/i.test(label);
    const rows0 = Array.from(domainInds).filter(id => !UNVERIFIED_INDICATOR_IDS.has(id)).map(id => {
      const raceVals = cvAll(id);
      if (PROPORTION_INDICATOR_IDS.has(id)) for (const rv of raceVals) rv.rate = rv.rate * 100; // a 0-1 share is shown in percent
      const byKey = new Map<string, number>();
      for (const rv of raceVals) {
        const key = LABEL_TO_RACE_KEY[rv.race_group] ?? rv.race_group.toLowerCase().replace(/ /g, '_');
        if (CANON_ORDER.includes(key)) byKey.set(key, rv.rate);
      }
      const focalVal = byKey.get(focusRace);
      if (focalVal == null) {
        // a county / city table lists the place's own series. An input the place has a series for but no value for this group is "not published
        // for <place>"; one with no county or city series at all is "statewide-only" (no row, and never "not published"). A legacy single-release
        // series that a current one replaces is neither: the current series' row speaks for it (R9, F2).
        if (selectedGeoId !== 'NE') {
          if (hasLocalSeries(id)) { if (!SUPERSEDED_BY[id]) noteScope(id, 'missing'); }
          else if (statewideHasFocus(id)) noteScope(id, 'state');
        }
        return null;
      }
      const ref = byKey.get(compareRace) ?? byKey.get('ne_state_avg') ?? byKey.get('white');
      const rr = ref && ref > 0 ? focalVal / ref : 1;
      const ctEntry = canonicalToolMap.get(id);
      const raw0 = indicatorLabel(id, ctEntry?.label) ?? id;
      const raw = PROPORTION_INDICATOR_IDS.has(id) ? `${raw0} (%)` : raw0;
      // a row names its series' vintage (two rows of one measure used to read "Standard" / "Standard"): live re-test R4-3
      const vint = isCurrentAcsSeries(id) ? ACS_VINTAGE : seriesVintage(id);
      const baseLabel = vint && !/\((?:ACS|[^)]*\d{4})/.test(raw) ? `${raw.replace(/\s*\((?:%|\$)\)\s*$/, '')} (${vint})` : currentVintageLabel(id, raw);
      // a county / city table: an input with no county or city series is the statewide figure and says so in its row
      const label = selectedGeoId !== 'NE' && scopeOfId(id) === 'state' ? `${baseLabel} — Nebraska statewide` : baseLabel;
      return { id, label, byKey, rr, dollars: isDollarLabel(raw) };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);
    // one source per measure: the legacy single-release series is listed only when the 2020–2024 series has no row for this group
    const presentIds = new Set(rows0.map(r => r.id));
    const rows = rows0
      .filter(r => !(SUPERSEDED_BY[r.id] && presentIds.has(SUPERSEDED_BY[r.id])))
      // Symmetric-around-1.0 magnitude (max(r,1/r)), not abs(r-1): the latter isn't symmetric
      // under r -> 1/r (e.g. abs(0.4-1)=0.6 vs abs(1.8-1)=0.8 would rank a 1.8x gap above an
      // equally-real 2.5x gap in the opposite direction, since 0.4 = 1/2.5) and would
      // systematically under-rank indicators where the focal group's rate is far BELOW the
      // comparison rate vs. equally-extreme indicators where it's far above.
      .sort((a, b) => (b.rr >= 1 ? b.rr : 1 / b.rr) - (a.rr >= 1 ? a.rr : 1 / a.rr));
    // R2: the same indicator published for several sources / years is ONE entry; the top 8 are indicators, not rows.
    const grouped = groupRankedRows(rows, r => (r.rr >= 1 ? r.rr : 1 / r.rr), 8);

    if (!rows.length) {
      const place = selectedGeoName();
      out('gw2', wrap(row('flag-gold', 'Cross-Domain Equity Analysis', place
        ? `No ${fLabel} value is published for ${place} in this domain, so there is no table to show. The note below says which inputs the place publishes for other groups and which exist only for Nebraska; select Nebraska (Statewide) to see the statewide figures.`
        : `No race-disaggregated indicator data found for the selected domain — try selecting a different domain or switching to Nebraska (Statewide) geography`), cite('Source: Nebraska Equity Atlas canonical indicators database.')));
      return;
    }
    const headerCols = CANON_ORDER.map(k => `<th style="text-align:center;min-width:46px">${DISPLAY_SHORT[k]}</th>`).join('');
    const rowCells = ({ id, byKey, dollars }: { id: string; byKey: Map<string, number>; dollars: boolean }) => {
      noteScope(id, scopeOfId(id));
      const ref = byKey.get('ne_state_avg');
      return CANON_ORDER.map(key => {
        const val = byKey.get(key);
        if (val == null) return `<td style="text-align:center;color:#6b7280" title="Not published for this group in this geography">${NOT_PUBLISHED_CELL}</td>`;
        const rr = ref && ref > 0 && key !== 'ne_state_avg' ? val / ref : null;
        const color = rr != null ? (rr > 2 || rr < 0.5 ? '#D54309' : rr > 1.5 || rr < 0.75 ? '#B45309' : '#374151') : '#374151';
        const bold = key === focusRace ? 'font-weight:800;' : '';
        return `<td style="${bold}color:${color};text-align:center">${tableCellText(id, val, dollars ? '$' : '')}</td>`;
      }).join('');
    };
    const tableRows = groupedRowsHtml(grouped, CANON_ORDER.length, rowCells);
    out('gw2', `<div style="overflow-x:auto"><table class="az-data-table" style="font-size:11px"><thead><tr><th style="text-align:left">Indicator</th>${headerCols}</tr></thead><tbody>${tableRows}</tbody></table></div><div class="az-cite" style="margin-top:4px;font-size:10px">All 8 racial/ethnic groups. Orange = disparity vs NE Avg. n/a = not published for that group in this geography (small group, suppressed or not in the source). Source: Nebraska Equity Atlas (${domainKey}); each row names its series and vintage.</div>`);
  }

  // -- GW-3: Comparable Outcomes Database ------------------------------------
  function runGW3() {
    const ptype = inp('gw3-type', 'Workforce Development');
    // The atlas holds no published program-evaluation results. This card used to print typed examples ("avg wage gain $8,200/yr for
    // participants of color", placement and retention rates of named programs) that did not change with geography or group and had no
    // loaded source (live re-test #5, R5-2). It now says so and shows the one atlas indicator each program area is judged against.
    // only the selected program type's baseline is read: the chart below plots the same indicator (GW3_PRIMARY), and the geography note
    // lists only the inputs this card used
    const baselines: Record<string, () => { label: string; x: StmtInput }> = {
      'Workforce Development': () => { const u = unempSeries(); return { label: `Unemployment rate (${u.name})`, x: u.c ? scopedCv([u.isAcs ? ACS_UNEMP_ID : EPI_UNEMP_ID]) : { c: null, scope: selectedGeoId !== 'NE' ? 'missing' : 'none' } }; },
      'Housing Stability': () => { const hs = hownSeries(); return { label: `Homeownership rate (${hs?.vintage ?? HOWN_VINTAGE})`, x: stmtHown() }; },
      'Education Access': () => ({ label: 'Four-year graduation rate', x: scopedCv([GRAD_ID]) }),
      'Health Access': () => ({ label: `Uninsured rate (${ACS_VINTAGE})`, x: scopedCv(['acs5_2024.uninsured']) }),
    };
    const base = (baselines[ptype] ?? baselines['Workforce Development'])();
    const phrase = cmpPhrase(base.x.c);
    const place = selectedGeoName();
    // a figure that describes Nebraska while a place is selected says so in its own row (R12, L5: the EPI unemployment series is statewide only)
    const baseLabel = `${base.label}${place && base.x.scope === 'state' ? ', Nebraska statewide' : ''}`;
    out('gw3', wrap(
      row('flag-gold', 'Comparable program outcomes', 'Not available in the atlas: it holds no published program-evaluation results (placement, retention or wage-gain rates), so none are shown. Cite the evaluation reports of the programs you compare against.'),
      row('flag-red', `Atlas baseline — ${baseLabel}`, phrase ? `${fLabel}: ${phrase}` : place ? `not published for ${fLabel} in ${place}` : `not available for ${fLabel} in this geography`),
      cite(`Source: Nebraska Equity Atlas loaded data (${base.label}). The baseline is the gap a program in this area is meant to close; it is not a program result.`),
    ));
  }

  // -- GW-4: Budget Justification Builder ------------------------------------
  function runGW4() {
    const ptype = inp('gw4-type', 'Workforce Development');
    // the same unemployment series and priority as GW-3 and GW-2 (EPI first, ACS where EPI has no rate for the group), named in the text
    const unSeries = unempSeries();
    const unemp = unSeries.c;
    const inc = cv('acs5_2024.median_household_income');
    const earn = cv('acs5_2024.median_earnings_workers_16');
    // Cost-per-participant ranges, staff wages and overhead rates were typed here ("$4,200–$7,800 WIOA comparable", "$22–28/hr coordinator",
    // "15–20%") with no loaded source: they did not change with geography or group. Like GW-3, the card says the atlas holds none and shows
    // the loaded wage figure it does have (R9, GW-4).
    const unempFoc = getGroupValue(unemp, focusRace);
    const unemp_txt = unemp && unempFoc != null
      ? `${selectedGeoName() ? 'statewide ' : ''}unemployment rate ${fmt(unempFoc)}%${unemp.rr != null && focusRace !== compareRace ? ` (${fmt(unemp.rr, 1)}x the ${cLabel} rate)` : ''} — ${unSeries.name}`
      : 'unemployment rate not available in the loaded data';
    const incFoc = getGroupValue(inc, focusRace); const incCmp = getGroupValue(inc, compareRace);
    const gap_txt = incFoc != null && incCmp != null ? `Median household income gap of ${fmtDollar(Math.abs(incCmp - incFoc))}/year between ${fLabel} and ${cLabel} households justifies investment.` : `The median household income gap between ${fLabel} and ${cLabel} households is not available in this geography.`;
    const earnPhrase = cmpPhrase(earn, '$', 0);
    const earn_txt = earnPhrase ? `Wage reference from the atlas: median earnings of workers 16+ are ${earnPhrase} (${ACS_VINTAGE}); this is a reference for the community, not a program wage benchmark.` : `Median earnings of workers 16+ are not published for ${fLabel} in ${selectedGeoName() ?? 'this geography'}.`;
    const gw4 = supplementalData['GW-4']; // NLIHC Out of Reach 2026
    out('gw4', `<div class="az-needs">Program cost benchmarks (${ptype}): not available in the atlas. It holds no cost-per-participant, staff-wage or overhead figures for this program type, so none are shown. Use your own quotes, your funder's rates or a published source.\n\n${earn_txt}\n\nTarget population: ${fLabel} Nebraskans, ${unemp_txt}. ${gap_txt}\n\nNLIHC 2026: Nebraska 2BR housing wage = $${Number(gw4.housing_wage).toFixed(2)}/hr vs $${Number(gw4.min_wage).toFixed(2)}/hr minimum wage. Living wage gap = $${Number(gw4.hourly_shortfall).toFixed(2)}/hr (Nebraska) — ${Number(gw4.annual_hours).toLocaleString('en-US')} hrs = $${Number(gw4.annual_shortfall).toLocaleString('en-US')}/year shortfall per worker.</div><div class="az-cite">Source: NLIHC Out of Reach 2026; ${ACS_VINTAGE} (median household income, median earnings); ${unSeries.name} (unemployment). Program cost benchmarks are not in the atlas.</div>`);
  }

  // -- GW-5: Logic Model Validator -------------------------------------------
  function runGW5() {
    const goal = inp('gw5-goal', '');
    if (!goal.trim()) { out('gw5', '<span style="color:var(--g-text-secondary,#6b7280);font-style:italic">Enter a program goal above and click Run Analysis to validate it against Nebraska equity data.</span>'); return; }
    const pov = cv('acs5_2024.poverty_rate');
    const inc = cv('acs5_2024.median_household_income');
    const pov_b = pov ? `${fmt(getGroupValue(pov, focusRace) ?? 0)}%` : 'elevated';
    const inc_b = inc ? fmtDollar(getGroupValue(inc, focusRace) ?? 0) : 'below median';
    out('gw5', wrap(
      row('flag-red', 'Problem Statement Baseline', `${fLabel} poverty rate: ${pov_b} | Median income: ${inc_b}`),
      row('', 'Program Goal', goal),
      row('', 'Suggested Output Measure', '# participants served; # completing program; # obtaining employment/housing/certification'),
      row('', 'Suggested Outcome Measure', '% change in income; % increase in homeownership; % reduction in uninsurance'),
      row('', 'Long-Term Impact Indicator', 'Movement in REI-NE Composite Score (tracked via portal)'),
      cite('Source: W.K. Kellogg Foundation Logic Model Guide; ACS 2019–2023 canonical baselines.'),
    ));
  }

  // -- shared juvenile-placement analysis (CJ-1, CL-1, CL-2) -------------------------
  // The share of placements of two groups is NOT a disparity rate: a group that is 1% of the population and 7.5% of placements
  // is over-represented 7.5x even when its share of placements (7.5%) is far below White's (28%). Disparity is judged from the
  // relative rate index: (placement share / population share) of the focus group over the same for the comparison group.
  function juvenileDisparity() {
    const jj = cv('social_justice.juvenile_placement_race_share');
    if (!jj) return null;
    const pop = cv('population.race_share_2023');
    const popF = getGroupValue(pop, focusRace);
    const popR = getGroupValue(pop, compareRace);
    const placeF = getGroupValue(jj, focusRace);
    const placeR = getGroupValue(jj, compareRace);
    const repF = representationIndex(placeF, popF);
    const rri = relativeRepresentationIndex({ outcomePct: placeF, popPct: popF }, { outcomePct: placeR, popPct: popR });
    const lowerWorse = getIndicatorDirection('social_justice.juvenile_placement_race_share') === 'higher_better';
    const popStr = (v: number | null) => v == null ? null : `${v < 0.1 ? v.toFixed(3) : fmt(v, 1)}%`;
    const rows = [
      row(rri != null ? rrClass(rri, lowerWorse) : 'flag-gold', 'Juvenile Placement Share', dynCmpStr(jj) + (popStr(popF) != null ? ` — vs ~${popStr(popF)} NE population (ACS 2023, race alone)` : ` — population share not available for ${fLabel}`)),
      row('', `Ratio of Placement Shares (${fLabel}/${cLabel})`, jj.rr != null ? `${fmt(jj.rr, 2)}x — compares two shares of placements only; it ignores group size, so it is not a disparity rate` : 'N/A'),
      repF != null ? row(rrClass(repF, lowerWorse), `${fLabel} Over-/Under-Representation vs Population`, `${fmt(repF, 2)}x its population share — ${dispFlag(repF, lowerWorse)}`) : row('flag-gold', `${fLabel} Representation vs Population`, `not computed — population share not available for ${fLabel}`),
      rri != null ? row(rrClass(rri, lowerWorse), `Relative Rate Index (${fLabel}/${cLabel})`, `${fmt(rri, 2)}x — ${dispFlag(rri, lowerWorse)} (approximate: placement share ÷ all-ages population share)`) : row('flag-gold', `Relative Rate Index (${fLabel}/${cLabel})`, `not computed — needs a placement share and a population share for both groups`),
    ];
    return { jj, rows, rri, repF, lowerWorse };
  }

  // -- CL-1: Disparate Impact Calculator ------------------------------------
  function runCL1() {
    const ptype = inp('cl1-type', 'Employment');
    if (ptype === 'Employment') {
      // The four-fifths rule (EEOC Uniform Guidelines, 29 CFR 1607.4D) compares SELECTION RATES: selected / applicants for each
      // group. The EEO-4 file only has workforce SHARES, which cannot show a violation (any small group has a small share), so
      // this card computes the rule only from applicant and selection counts the user enters (live-test D-01).
      const num = (k: string): number | null => { const v = inp(k, '').trim(); return v === '' ? null : Number(v); };
      const fa = num('cl1-fa'), fs = num('cl1-fs'), ca = num('cl1-ca'), cs = num('cl1-cs');
      const entered = [fa, fs, ca, cs].every(v => v != null);
      const sup = supplementalData['CL-1'];
      const pop = cv('population.race_share_2023');
      const popB = getGroupValue(pop, 'black'), popW = getGroupValue(pop, 'white');
      const repB = representationIndex(sup.govt_employment_black_pct, popB), repW = representationIndex(sup.govt_employment_white_pct, popW);
      const context = [
        row('', 'Workforce Representation (context)', `Not a hiring test. Black ${sup.govt_employment_black_pct}% and White ${sup.govt_employment_white_pct}% of Nebraska state/local government employees (EEO-4, not independently verified)${repB != null && repW != null ? ` — representation index (share of employees ÷ share of population): Black ${fmt(repB, 2)}x, White ${fmt(repW, 2)}x` : ''}`),
      ];
      if (!entered) {
        out('cl1', wrap(
          row('flag-gold', 'Four-Fifths (80%) Rule', `Enter the number of applicants and the number selected (hired or promoted) for ${fLabel} and ${cLabel} above, then run again. The rule compares selection rates (selected ÷ applicants); employment shares cannot be used for it.`),
          ...context,
          cite('Source: EEOC Uniform Guidelines on Employee Selection Procedures, 29 CFR 1607.4D; EEO-4 PUF 2023 (NE state/local government, workforce shares).'),
        ));
        return;
      }
      const r = fourFifths({ selected: fs!, applicants: fa! }, { selected: cs!, applicants: ca! });
      if (r.ratio == null) {
        out('cl1', wrap(
          row('flag-gold', 'Four-Fifths (80%) Rule', 'Cannot be computed: applicants must be whole numbers above 0, and selected must be a whole number between 0 and applicants. If no one was selected in either group there is no selection rate to compare.'),
          cite('Source: EEOC Uniform Guidelines, 29 CFR 1607.4D.'),
        ));
        return;
      }
      const lowName = r.lowerGroup === 'focus' ? fLabel : r.lowerGroup === 'reference' ? cLabel : null;
      out('cl1', wrap(
        row('', `${fLabel} Selection Rate`, `${(r.focusRate! * 100).toFixed(1)}% (${fs} of ${fa})`),
        row('', `${cLabel} Selection Rate`, `${(r.referenceRate! * 100).toFixed(1)}% (${cs} of ${ca})`),
        row(r.adverseImpactIndicated ? 'flag-red' : 'flag-grn', 'Impact Ratio (lower rate ÷ higher rate)', `${r.ratio.toFixed(4)} (four-fifths threshold: 0.8000)`),
        row(r.adverseImpactIndicated ? 'flag-red' : 'flag-grn', 'Four-Fifths Rule', r.adverseImpactIndicated
          ? `Adverse impact indicated — ${lowName}'s selection rate is ${(r.ratio * 100).toFixed(1)}% of the higher rate, below the 80% threshold`
          : `Not indicated — the lower selection rate is ${(r.ratio * 100).toFixed(1)}% of the higher rate, at or above 80%`),
        r.smallSample ? row('flag-gold', 'Small Sample', 'Fewer than 30 applicants or fewer than 5 selections in a group: one more or fewer selection can change the result. Use a significance test rather than the rule of thumb alone.') : '',
        row('', 'How to read this', 'The four-fifths rule is a rule of thumb for spotting adverse impact, not a legal finding; courts and the EEOC also weigh statistical significance and job-relatedness.'),
        ...context,
        cite('Source: EEOC Uniform Guidelines on Employee Selection Procedures, 29 CFR 1607.4D; counts entered by the user; EEO-4 PUF 2023 (context).'),
      ));
    } else if (ptype === 'Juvenile Justice') {
      const jd = juvenileDisparity();
      if (!jd) { out('cl1', wrap(row('flag-gold', `${fLabel} Juvenile Justice`, `Juvenile placement data are not available for ${fLabel} in this tool.`), cite('Source: Nebraska JJ Annual Report FY2025.'))); return; }
      out('cl1', wrap(
        ...jd.rows,
        row('', 'Four-Fifths Rule', 'Not applicable: the four-fifths rule tests selection rates for a hiring-type decision, and placement data have no applicant pool. Over-representation is shown with the relative rate index above.'),
        cite('Source: Nebraska JJ Annual Report FY2025; ACS 2023 population shares (race alone; groups overlap with Hispanic origin).'),
      ));
    } else {
      const homeless = cv('housing.pit_overall_homeless_representation_ratio');
      if (!homeless) { out('cl1', wrap(row('flag-gold', `${fLabel} Homelessness`, `Homeless representation data are not available for ${fLabel} in this tool.`), cite('Source: HUD PIT Count 2024.'))); return; }
      // housing.pit_overall_homeless_representation_ratio: share of the homeless population / share of the population,
      // already on a "1.0 = proportionate" scale, so the focus group's own value is classified directly.
      const cl1HomelessVal = getGroupValue(homeless, focusRace);
      const cl1HomelessLw = getIndicatorDirection('housing.pit_overall_homeless_representation_ratio') === 'higher_better';
      if (cl1HomelessVal == null) { out('cl1', wrap(row('flag-gold', `${fLabel} Homelessness`, `Homeless representation data are not available for ${fLabel}.`), cite('Source: HUD PIT Count 2024.'))); return; }
      const cl1HomelessCls = rrClass(cl1HomelessVal, cl1HomelessLw);
      out('cl1', wrap(
        row(cl1HomelessCls, `${fLabel} Homeless Representation Ratio`, `${fmt(cl1HomelessVal, 2)}x its population share — ${dispFlag(cl1HomelessVal, cl1HomelessLw)}`),
        getGroupValue(homeless, compareRace) != null && focusRace !== compareRace ? row('', `${cLabel} Homeless Representation Ratio`, `${fmt(getGroupValue(homeless, compareRace)!, 2)}x its population share`) : '',
        row('', 'Four-Fifths Rule', 'Not applicable: this is a representation ratio (share of people experiencing homelessness ÷ share of the population), not a selection rate.'),
        cite('Source: HUD PIT Count 2024; ACS population estimates.'),
      ));
    }
  }

  // -- CL-2: Discrimination Evidence Compiler --------------------------------
  function runCL2() {
    const type = inp('cl2-type', 'All');
    const jj = cv('social_justice.juvenile_placement_race_share');
    const hmda = cv('economics.hmda_home_purchase_denial_race_2024');
    const items: string[] = [];
    if (type === 'Employment' || type === 'All') {
      if (neocCharges.length > 0) {
        const avg = Math.round(neocCharges.reduce((a, b) => a + b, 0) / neocCharges.length);
        items.push(row('flag-red', 'NEOC Race Charges (Annual Total)', `${avg} avg/yr (${neocCharges.join(', ')} — recent years)`));
      } else {
        items.push(row('flag-red', 'NEOC Race Charges (est.)', `${supplementalData['CL-5'].neoc_race_charge_pct_min}–${supplementalData['CL-5'].neoc_race_charge_pct_max}% of all NEOC cases are race-based (FY2013–2025 avg; NEOC Annual Reports; not independently verified)`));
      }
    }
    if (type === 'Juvenile Justice' || type === 'All') {
      if (jj) {
        // 2026-12-18: psStr_cl2 used to fall back to Black's hardcoded statewide population
        // share for ANY focus race whenever population.race_share_2023 had no row for the
        // current geography (e.g. a county/city selection, which this indicator never covers) --
        // same bug class fixed in DM-1 previously. Gate the fallback on 'black' and omit the
        // clause entirely for other races instead of mislabeling Black's % as theirs.
        const psD_cl2 = cv('population.race_share_2023'); const psPct_cl2 = getGroupValue(psD_cl2, focusRace) ?? 0; const psStr_cl2 = psD_cl2 && getGroupValue(psD_cl2, focusRace) != null ? (psPct_cl2 < 0.1 ? psPct_cl2.toFixed(3) : fmt(psPct_cl2, 1)) : (focusRace === 'black' ? `${supplementalData['CP-1'].ne_black_population_share_pct}` : null);
        items.push(row('flag-red', `JJ ${fLabel} Placement Share`, `${fmt(getGroupValue(jj, focusRace) ?? 0)}%${psStr_cl2 != null ? ` — disproportionate to ~${psStr_cl2}% state population share` : ` — population share not separately available for ${fLabel}`}`));
        const jdCl2 = juvenileDisparity();
        if (jdCl2) items.push(...jdCl2.rows.slice(2));
      } else {
        items.push(row('flag-gold', 'Juvenile Justice Data', `Juvenile placement data are not available for ${fLabel} in this tool.`));
      }
    }
    if (type === 'Housing' || type === 'All') {
      if (hmda) {
        items.push(row('flag-red', 'Mortgage Denial 2024', `${dynCmpStr(hmda)} — ${fmt(hmda.rr, 2)}x ratio (HMDA)`));
      } else {
        items.push(row('flag-red', 'Mortgage Denial Data', `NE HMDA 2024 available: ${statewideList(HMDA_ID, ', ')}`));
      }
    }
    { const cj4 = supplementalData['CJ-4']; items.push(row('', 'Traffic Stop Disparity Index', `Black: ${cj4.black_disparity_min}–${cj4.black_disparity_max} | AIAN: ${cj4.aian_disparity_min}–${cj4.aian_disparity_max} | White: ${cj4.white_disparity} (${cj4.years})`)); }
    items.push(cite('Source: NEOC Annual Reports FY2013–2025; NE JJ Annual Report FY2025; HMDA 2024; NCC Traffic Stop Report 2020. Formatted for legal brief use.'));
    out('cl2', `<div class="az-result">${items.join('')}</div>`);
  }

  // -- CL-3: Fair Housing Violation Screener ---------------------------------
  function runCL3() {
    const zip = inp('cl3-zip', '68104');
    const homeown = cv('acs5_2024.homeownership');
    const hmda = cv('economics.hmda_home_purchase_denial_race_2024');
    const alice = cv('acs5_2024.poverty_rate');
    out('cl3', wrap(
      homeown
        ? row('flag-red', `Homeownership Gap (${HOWN_VINTAGE})`, dynCmpStr(homeown) + (getGroupValue(homeown, compareRace) != null && getGroupValue(homeown, focusRace) != null ? ` — ${Math.abs((getGroupValue(homeown, compareRace)!) - (getGroupValue(homeown, focusRace)!)).toFixed(1)}pp gap` : ''))
        : row('flag-red', 'Homeownership Gap', `${noPlacePrefix()}NE State Avg ${nv(HOWN_ID,'ne_state_avg')}% — race-specific: Black ${nv(HOWN_ID,'black')}% (${fmt((neCanMap.get(HOWN_ID)?.black ?? 0) - (neCanMap.get(HOWN_ID)?.white ?? 0))}pp gap vs White ${nv(HOWN_ID,'white')}%), Hispanic ${nv(HOWN_ID,'hispanic')}%, AIAN ${nv(HOWN_ID,'aian')}%, Asian ${nv(HOWN_ID,'asian')}%`),
      hmda
        ? row('flag-red', `Mortgage Denial Rate — ${fLabel} (2024)`, `${fmt(getGroupValue(hmda, focusRace) ?? 0)}%`)
        : row('flag-red', `Mortgage Denial Rate — ${fLabel} (2024)`, `NE HMDA 2024: ${statewideList(HMDA_ID, ', ')}`),
      alice
        ? row('flag-red', 'Poverty Rate', dynCmpStr(alice))
        : row('flag-red', 'Financial Hardship', `NE poverty data: Black ${nv(POV_ID,'black')}%, Hispanic ${nv(POV_ID,'hispanic')}%, AIAN ${nv(POV_ID,'aian')}%, White ${nv(POV_ID,'white')}%, Asian ${nv(POV_ID,'asian')}%, NE Avg ${nv(POV_ID,'ne_state_avg')}%`),
      row('flag-red', `Renter Cost Burden — ${fLabel} 30%+`, (renterBurdenSupp(focusRace) != null ? `${renterBurdenSupp(focusRace)}% of ${fLabel} renters — ACS 2019–2023 NE statewide` : `Not published for ${fLabel} in the loaded data`)),
      row('flag-gold', 'Historical Redlining (HOLC)', `${supplementalData['UP-1'].holc_hazardous_zones} D-grade zones in Omaha/Lincoln (1935–37)`),
      row('flag-red', `Fair Housing Violation Risk — ZIP ${zip}`, '<span style="color:#D54309;font-weight:800">HIGH — multiple FHA protected-class indicators present</span>'),
      cite('Source: ACS 2019–2023; HMDA 2024; ACS Poverty Data 2019–2023; HOLC Mapping Inequality. Consult HUD FHEO for formal investigation.'),
    ));
  }

  // -- CL-4: Title VI Compliance Checker -------------------------------------
  function runCL4() {
    const ptype = inp('cl4-prog', 'Community Development');
    const pov = cv('acs5_2024.poverty_rate');
    const unemp = cv('economics.unemployment_race_epi');
    const inc = cv('acs5_2024.median_household_income');
    const pov_b = pov ? `${fmt(getGroupValue(pov, focusRace) ?? 0)}% ${fLabel} vs ${fmt(getGroupValue(pov, compareRace) ?? 0)}% ${cLabel} poverty` : 'elevated poverty rate';
    out('cl4', wrap(
      row('flag-gold', 'Program Type', ptype),
      row('', 'Required Demographic Disclosure', 'Race/ethnicity breakdown of participants, applicants, and beneficiaries'),
      row('flag-red', 'Disparate Impact Threshold', `Service rate for ${fLabel} beneficiaries must be >= 80% of ${cLabel} beneficiary rate (4/5ths rule)`),
      row('flag-gold', `${fLabel} Population Baseline (NE)`, (() => { const psD_cl4 = cv('population.race_share_2023'); const psPct_cl4 = getGroupValue(psD_cl4, focusRace) ?? 0; const psStr_cl4 = psD_cl4 && getGroupValue(psD_cl4, focusRace) != null ? (psPct_cl4 < 0.1 ? psPct_cl4.toFixed(3) : fmt(psPct_cl4, 1)) : (focusRace === 'black' ? `${supplementalData['CP-1'].ne_black_population_share_pct}` : null); return psStr_cl4 != null ? `~${psStr_cl4}% of state population; ${pov_b}` : `Population share not separately available for ${fLabel}; ${pov_b}`; })()),
      unemp
        ? row('flag-red', 'Unemployment Rate', dynCmpStr(unemp) + (unemp.rr != null ? ` — ${fmt(unemp.rr, 2)}x disparity` : '') + ' (EPI 2026Q2)')
        : row('flag-gold', 'Unemployment Disparity', `Not published for ${fLabel} in the loaded EPI unemployment data`),
      inc
        ? row('flag-red', 'Median Household Income', dynCmpStr(inc, '$', 0) + ' — ACS 2019–2023')
        : row('flag-red', 'Income Gap', 'Significant racial median household income gap in Nebraska (ACS 2019–2023)'),
      row('', 'Required Documentation', 'LEP Plan + Annual Demographic Service Data + Complaint Log + Outreach Documentation'),
      cite('Source: Title VI Civil Rights Act 1964; Executive Order 13166 (LEP); USDOT Title VI Guidelines. Data: ACS 2019–2023; EPI 2026Q2.'),
    ));
  }

  // -- CL-5: Pattern & Practice Documenter -----------------------------------
  function runCL5() {
    const type = inp('cl5-type', 'Employment Discrimination');
    if (type === 'Employment Discrimination') {
      noteStateLabel('NEOC race-based charges (NEOC Annual Reports)'); // statewide agency data: no county or city series (R9 re-test F2)
      const neocAvg = neocCharges.length > 0 ? Math.round(neocCharges.reduce((a, b) => a + b, 0) / neocCharges.length) : null;
      const neocVal = neocAvg != null ? `${neocAvg} avg/yr (${neocCharges.join(', ')} — recent years)` : `${supplementalData['CL-5'].neoc_race_charge_pct_min}–${supplementalData['CL-5'].neoc_race_charge_pct_max}% of all NEOC cases are race-based (FY2013–2025 avg; NEOC Annual Reports; not independently verified)`;
      out('cl5', `<div class="az-result"><div class="az-result-row flag-red"><span class="rl">NEOC Race Charges (Annual)</span><span class="rv">${neocVal}</span></div><div class="az-needs" style="margin-top:8px">NEOC race-based employment discrimination charges represent ${supplementalData['CL-5'].neoc_race_charge_pct_min}–${supplementalData['CL-5'].neoc_race_charge_pct_max}% of all NEOC cases filed annually in Nebraska.</div></div><div class="az-cite">Source: NEOC Annual Reports FY2013–2025; FEPA pipeline data.</div>`);
    } else if (type === 'Juvenile Justice') {
      const jj = cv('social_justice.juvenile_placement_race_share');
      if (!jj) { out('cl5', wrap(row('flag-gold', `${fLabel} Juvenile Justice Pattern`, `JJ placement data not separately available for ${fLabel}`), cite('Source: Nebraska JJ Annual Report FY2025.'))); return; }
      out('cl5', wrap(
        (() => { const psD_cl5 = cv('population.race_share_2023'); const psPct_cl5 = getGroupValue(psD_cl5, focusRace) ?? 0; const psStr_cl5 = psD_cl5 && getGroupValue(psD_cl5, focusRace) != null ? (psPct_cl5 < 0.1 ? psPct_cl5.toFixed(3) : fmt(psPct_cl5, 1)) : (focusRace === 'black' ? `${supplementalData['CP-1'].ne_black_population_share_pct}` : null); return row('flag-red', 'Juvenile Placement Share', dynCmpStr(jj) + (psStr_cl5 != null ? ` — disproportionate to ~${psStr_cl5}% state population` : ` — population share not separately available for ${fLabel}`)); })(),
        row('flag-red', 'Representation Ratio', `${fmt(jj.rr, 2)}x — Pattern of disproportionate contact`),
        cite('Source: Nebraska Equity Atlas canonical data, Social Justice domain.'),
      ));
    } else {
      const homeless = cv('housing.pit_overall_homeless_representation_ratio');
      noteStateLabel('Traffic stop disparity index (NCC Traffic Stop Report 2020)'); // statewide report: no county or city series (R9 re-test F2)
      out('cl5', wrap(
        row('flag-red', 'Traffic Stop Disparity — Black', `${supplementalData['CJ-4'].black_disparity_min}–${supplementalData['CJ-4'].black_disparity_max} index (${supplementalData['CJ-4'].years}) — highest of all race groups`),
        row('flag-gold', 'Traffic Stop Disparity — AIAN', `${supplementalData['CJ-4'].aian_disparity_min}–${supplementalData['CJ-4'].aian_disparity_max} index`),
        row('', 'Traffic Stop Disparity — White', `${supplementalData['CJ-4'].white_disparity} (baseline)`),
        homeless
          ? row('flag-red', 'Homeless Representation Ratio', dynCmpStr(homeless, '', 2) + (homeless.rr != null ? ` — ${fmt(homeless.rr, 2)}x ratio` : ''))
          : row('flag-red', 'Homeless Representation', `Homeless representation ratio is not published for ${fLabel} in the loaded HUD PIT Count NE data`),
        cite('Source: NCC Traffic Stop Report 2020; HUD PIT Count 2024.'),
      ));
    }
  }

  // -- CJ-1: Juvenile Justice Disparity Calculator --------------------------
  function runCJ1() {
    const jd = juvenileDisparity();
    if (!jd) { out('cj1', wrap(row('flag-gold', `${fLabel} Juvenile Justice Disparity`, `Juvenile placement data are not available for ${fLabel} in this tool.`), cite('Source: Nebraska JJ Annual Report FY2025.'))); return; }
    const { jj, rows, rri, lowerWorse } = jd;
    // DMC pattern is judged from the relative rate index only. Without it the card says "not computed", never "near parity".
    const dmc = rri == null ? '<span style="color:#6B7280;font-weight:800">NOT COMPUTED — population share unavailable</span>'
      : rri > 2 && !lowerWorse ? '<span style="color:#D54309;font-weight:800">Pattern of Disproportionate Minority Contact</span>'
      : dispFlag(rri, lowerWorse);
    out('cj1', wrap(
      ...rows,
      row('', 'Absolute Gap (Placement Share)', absGap(getGroupValue(jj, focusRace), getGroupValue(jj, compareRace), '%')),
      row(rri != null ? rrClass(rri, lowerWorse) : 'flag-gold', 'DMC Classification', dmc),
      cite('Source: Nebraska JJ Annual Report FY2025; ACS 2023 population shares (race alone; groups overlap with Hispanic origin); Nebraska Equity Atlas Social Justice domain.'),
    ));
  }

  /**
   * Vera Incarceration Trends gives the AVERAGE DAILY JAIL POPULATION (a head count) for Black and White Nebraskans only. It is never
   * a ratio: the old cards printed the Black count as "728.62x" (live-test D-02, re-test B-01). Every card that talks about jail
   * incarceration takes its figures from here: the labelled counts and an ESTIMATED rate ratio (count ratio / population-share ratio).
   */
  function jailFigures() {
    const vera = cv('social_justice.vera_ne_jail_population_black_vs_white');
    const psD = cv('population.race_share_2023');
    const popF = getGroupValue(psD, focusRace);
    const popR = getGroupValue(psD, compareRace);
    const countF = vera ? getGroupValue(vera, focusRace) : null;
    const countR = vera ? getGroupValue(vera, compareRace) : null;
    const est = estimateJailRateRatio({ focusCount: countF, referenceCount: countR, focusPopPct: popF, referencePopPct: popR });
    return { vera, popF, popR, countF, countR, est };
  }
  const JAIL_ESTIMATE_BASIS = 'estimate: jail population ratio ÷ population-share ratio, ACS 2023 all ages';

  // -- CJ-2: Incarceration Rate Gap -----------------------------------------
  function runCJ2() {
    const jail = cv('social_justice.jail_booking_race_share');
    const { popF: popF2, countF: veraF, countR: veraR, est } = jailFigures();
    const popSharePct2b = popF2 != null ? `${popF2 < 0.1 ? popF2.toFixed(3) : fmt(popF2, 1)}%` : null;
    const bookF = jail ? getGroupValue(jail, focusRace) : null;
    const bookRep = representationIndex(bookF, popF2);
    // social_justice.jail_booking_race_share is 'lower_better' — only a HIGH ratio (over-representation) is adverse.
    const cj2Lw = getIndicatorDirection('social_justice.jail_booking_race_share') === 'higher_better';
    out('cj2', wrap(
      jail && bookF != null
        ? row(bookRep != null ? rrClass(bookRep, cj2Lw) : 'flag-gold', `${fLabel} Jail Booking Share`, `${fmt(bookF)}%${popSharePct2b != null ? ` — vs ~${popSharePct2b} state population` : ''}`)
        : row('flag-gold', 'Jail Booking Data', `Jail booking shares are not available for ${fLabel} in this tool.`),
      bookRep != null ? row(rrClass(bookRep, cj2Lw), `${fLabel} Booking Representation`, `${fmt(bookRep, 2)}x booking share ÷ population share — ${dispFlag(bookRep, cj2Lw)}`) : '',
      jail ? row('', 'All Races — Jail Booking', [jail.white != null ? `${fmt(jail.white)}% White` : '', jail.black != null ? `${fmt(jail.black)}% Black` : '', jail.hispanic != null ? `${fmt(jail.hispanic)}% Hispanic` : '', jail.asian != null ? `${fmt(jail.asian)}% Asian` : '', jail.aian != null ? `${fmt(jail.aian)}% AIAN` : ''].filter(Boolean).join(' — ')) : '',
      veraF != null && veraR != null
        ? row('', 'Vera Average Daily Jail Population (2023)', `${fLabel}: ${formatNumber(veraF)} people | ${cLabel}: ${formatNumber(veraR)} people (head counts, not rates)`)
        : row('flag-gold', 'Vera Jail Population', `Vera Institute jail population counts are available for Black and White Nebraskans only; not for ${veraF == null ? fLabel : cLabel}.`),
      est != null
        ? row(rrClass(est.ratio, cj2Lw), `Estimated Jail Rate Ratio (${fLabel}/${cLabel})`, `≈ ${fmt(est.ratio, 1)}x — ${dispFlag(est.ratio, cj2Lw)} (${JAIL_ESTIMATE_BASIS})`)
        : (veraF != null && veraR != null ? row('flag-gold', `Estimated Jail Rate Ratio (${fLabel}/${cLabel})`, 'not computed — population share not available for both groups') : ''),
      cite('Source: Nebraska Dept. of Corrections; Vera Institute Incarceration Trends 2023 (average daily jail population, Black and White only); ACS 2023 population shares (race alone).'),
    ));
  }

  // -- CJ-3: Crime Victim & Arrest Profile ----------------------------------
  function runCJ3() {
    const victims = cv('social_justice.nibrs_victims_share_race');
    const offenders = cv('social_justice.nibrs_offenders_share_race');
    const arrestees = cv('social_justice.nibrs_arrestees_share_race');
    const psD3 = cv('population.race_share_2023'); const psPct3 = getGroupValue(psD3, focusRace) ?? 0;
    const popSharePct3 = psD3 && getGroupValue(psD3, focusRace) != null ? `${psPct3 < 0.1 ? psPct3.toFixed(3) : fmt(psPct3, 1)}%` : (focusRace === 'black' ? `${supplementalData['CP-1'].ne_black_population_share_pct}%` : null);
    const popShareSuffix3 = popSharePct3 != null ? ` — vs ~${popSharePct3} NE state population` : '';
    // All three NIBRS share indicators are 'lower_better' — overrepresentation vs. population
    // share (ratio > 1) is the adverse direction, not any departure from 1 in either direction.
    const cj3Lw = getIndicatorDirection('social_justice.nibrs_victims_share_race') === 'higher_better';
    const repRatio = (c: CvResult | null) => { const v = c ? getGroupValue(c, focusRace) : null; return v != null && psPct3 > 0 ? v / psPct3 : null; };
    const victimsCls = victims ? rrClass(repRatio(victims) ?? 1, cj3Lw) : 'flag-gold';
    const offendersCls = offenders ? rrClass(repRatio(offenders) ?? 1, cj3Lw) : 'flag-gold';
    const arresteesCls = arrestees ? rrClass(repRatio(arrestees) ?? 1, cj3Lw) : 'flag-gold';
    out('cj3', wrap(
      victims
        ? row(victimsCls, `${fLabel} Crime Victimization Share (NIBRS)`, `${fmt(getGroupValue(victims, focusRace) ?? 0)}%${popShareSuffix3}`)
        : row('flag-gold', 'Crime Victim Data', `NIBRS victim share data not separately available for ${fLabel} — data available for: Black, White, AIAN, Asian, NHPI, Two or more races`),
      offenders ? row(offendersCls, `${fLabel} Known Offender Share (NIBRS)`, `${fmt(getGroupValue(offenders, focusRace) ?? 0)}%${popShareSuffix3}`) : '',
      arrestees
        ? row(arresteesCls, `${fLabel} Arrestee Share (NIBRS)`, `${fmt(getGroupValue(arrestees, focusRace) ?? 0)}%${popShareSuffix3}`)
        : row('flag-gold', 'Arrest Data', `NIBRS arrestee share data not separately available for ${fLabel} — data available for: Black, White, AIAN, Asian, NHPI, Two or more races`),
      row('', 'Structural Context', 'Victimization reflects harm done to a community, not behavior by it — a high victimization share and a high offender/arrestee share should not be read the same way even when both appear for the same group.'),
      cite('Source: Nebraska NIBRS 2022–2023; FBI UCR; Nebraska Equity Atlas Social Justice domain.'),
    ));
  }

  // -- CJ-4: Traffic Stop Disparity Index -----------------------------------
  function runCJ4() {
    const jj = cv('social_justice.juvenile_placement_race_share');
    const cj4 = supplementalData['CJ-4'];
    const cj4RaceDisp: Record<string, { min: number; max: number }> = {
      black: { min: cj4.black_disparity_min, max: cj4.black_disparity_max },
      aian:  { min: cj4.aian_disparity_min,  max: cj4.aian_disparity_max },
      white: parseDisparityRange(cj4.white_disparity) ?? { min: NaN, max: NaN },
    };
    const focalDisp = cj4RaceDisp[focusRace] ?? null;
    out('cj4', wrap(
      focalDisp
        ? row('flag-red', `${fLabel} Traffic Stop Disparity Index`, `${focalDisp.min === focalDisp.max ? focalDisp.min : `${focalDisp.min}–${focalDisp.max}`} (${cj4.years})`)
        : row('flag-gold', `${fLabel} Traffic Stop Disparity Index`, `NE traffic stop data only disaggregated for Black and AIAN — ${fLabel} not separately tracked in NCC report (see Black and AIAN rows below)`),
      row('flag-red', 'Black Traffic Stop Disparity Index', `${cj4.black_disparity_min}–${cj4.black_disparity_max} (${cj4.years}) — highest of all race groups`),
      row('flag-gold', 'AIAN Traffic Stop Disparity Index', `${cj4.aian_disparity_min}–${cj4.aian_disparity_max} (${cj4.years})`),
      row('', 'White Traffic Stop Disparity Index', `${cj4.white_disparity} (${cj4.years}) — reference group`),
      row('flag-red', 'Interpretation', `${fLabel} Nebraskans stopped ${focalDisp ? `${focalDisp.min === focalDisp.max ? focalDisp.min : `${focalDisp.min}–${focalDisp.max}`}×` : 'disproportionately'} more than expected given their licensed-driver share`),
      (() => { const rp = juvenileDisparity()?.repF ?? null; return rp != null ? row(rrClass(rp, false), 'Related: Juvenile Placement vs Population', `${fmt(rp, 2)}x its population share — ${dispFlag(rp, false)}`) : ''; })(),
      cite('Source: Nebraska Crime Commission Traffic Stop Report 2020; ACS 2019–2023.'),
    ));
    setChartData(prev => ({ ...prev, cj4: [
      { race_group: 'Black', rate: (cj4.black_disparity_min + cj4.black_disparity_max) / 2 },
      { race_group: 'AIAN',  rate: (cj4.aian_disparity_min + cj4.aian_disparity_max) / 2 },
      ...(typeof cj4.white_disparity === 'number' ? [{ race_group: 'White', rate: cj4.white_disparity }] : []), // a published range has no single bar height
    ]}));
  }

  // -- CJ-5: Criminal Justice Needs Statement -------------------------------
  function runCJ5() {
    const jj = cv('social_justice.juvenile_placement_race_share');
    const jail = cv('social_justice.jail_booking_race_share');
    const pov = scopedCv(['acs5_2024.poverty_rate']);
    const unemp = stmtUnemp();
    // the justice figures exist for Nebraska only: while a county or city is selected they are labelled statewide (R11)
    const SW = selectedGeoName() ? 'Statewide, ' : '';
    const psD5 = cv('population.race_share_2023'); const psPct5 = getGroupValue(psD5, focusRace) ?? 0;
    const popSharePctCJ5 = psD5 && getGroupValue(psD5, focusRace) != null ? (psPct5 < 0.1 ? psPct5.toFixed(3) : fmt(psPct5, 1)) : (focusRace === 'black' ? `${supplementalData['CP-1'].ne_black_population_share_pct}` : null);
    const cj4s = supplementalData['CJ-4'];
    const cj4RaceDisp2: Record<string, { min: number; max: number }> = {
      black: { min: cj4s.black_disparity_min, max: cj4s.black_disparity_max },
      aian:  { min: cj4s.aian_disparity_min,  max: cj4s.aian_disparity_max },
      white: parseDisparityRange(cj4s.white_disparity) ?? { min: NaN, max: NaN },
    };
    const focalDisp2 = cj4RaceDisp2[focusRace] ?? null;
    const trafficStat = focalDisp2
      ? ` ${SW}${SW ? 't' : 'T'}raffic stop data show ${fLabel} motorists are stopped ${focalDisp2.min === focalDisp2.max ? focalDisp2.min : `${focalDisp2.min}–${focalDisp2.max}`}× more than their licensed-driver population share (NCC 2020).`
      : ` ${SW}${SW ? 't' : 'T'}raffic stop disparities are documented for Black (${cj4s.black_disparity_min}–${cj4s.black_disparity_max}×) and AIAN (${cj4s.aian_disparity_min}–${cj4s.aian_disparity_max}×) motorists; NE traffic stop data only disaggregated for Black and AIAN in NCC 2020 report.`;
    const jjStat = jj ? `${SW}${fLabel} youth represent ${fmt(getGroupValue(jj, focusRace) ?? 0)}% of juvenile placements${popSharePctCJ5 != null ? ` despite comprising ~${popSharePctCJ5}% of Nebraska's population` : ''}${(() => { const rp = juvenileDisparity()?.repF ?? null; return rp != null ? ` (${fmt(rp, 2)}x its population share).` : '.'; })()}` : `Juvenile placement data are not available for ${fLabel} in this tool.`;
    const jailStat = jail ? ` ${fLabel} adults represent ${fmt(getGroupValue(jail, focusRace) ?? 0)}% of jail bookings statewide.` : ` Jail booking data are not available for ${fLabel} in this tool.`;
    const place = selectedGeoName();
    const econParts: string[] = [];
    const povPhr = cmpPhrase(pov.c); const unPhr = cmpPhrase(unemp.c);
    if (povPhr) econParts.push(`${sl(pov.scope)}${sl(pov.scope) ? 'the ' : 'The '}${fLabel} poverty rate is ${povPhr}.`);
    if (unPhr) econParts.push(`${sl(unemp.scope)}${sl(unemp.scope) ? 'the ' : 'The '}${fLabel} unemployment rate is ${unPhr}.`);
    const placeMissing = place != null && (pov.scope === 'missing' || unemp.scope === 'missing');
    const econStat = econParts.length ? ` ${econParts.join(' ')}` : placeMissing ? '' : ` Poverty and unemployment rates are not published for ${fLabel} in the loaded data.`;
    // the justice figures exist for Nebraska only; the closing line rests on figures that describe the selected geography: Nebraska's own at Nebraska, the place's own gap at a place (R12, M1)
    const cj5Shown = jj != null || jail != null || focalDisp2 != null;
    const needShown = place ? (placeGap(pov, true) || placeGap(unemp, true)) : cj5Shown;
    const justiceInput: StmtInput = { c: jj ?? jail ?? (focalDisp2 ? ({} as CvResult) : null), scope: 'state' };
    const tail = stmtTail([{ label: 'poverty rate', x: pov }, { label: 'unemployment rate', x: unemp }, { label: 'criminal justice figures', x: justiceInput }]);
    const opener = place ? `In ${place}, the loaded criminal justice and economic data for ${fLabel} residents:` : `The loaded criminal justice data for ${fLabel} Nebraskans:`;
    out('cj5', `<div class="az-result"><div class="az-result-row flag-red"><span class="rl">Needs Statement</span><span class="rv" style="font-style:italic">${opener} ${jjStat}${jailStat}${trafficStat}${econStat}${needShown ? ' The figures shown indicate a need for targeted intervention and policy review.' : ''} ${tail}${NEEDS_NOTE}</span></div><div class="az-cite">Sources: Nebraska JJ Annual Report FY2025; Vera Institute; NCC Traffic Stop Report 2020; ACS 2019–2023; EPI 2026Q2.</div></div>`);
  }

  // -- FC-1: Poverty Rate 2030 Target Gap -----------------------------------
  function runFC1() {
    const pov = cv('acs5_2024.poverty_rate') ?? cv('economics.acs_ne_poverty_rate_black_vs_white_2023');
    if (!pov) { out('fc1', wrap(row('flag-gold', `${fLabel} Poverty Rate 2030 Target`, `${fbNo(`Race-specific poverty data not available for ${fLabel} in ACS 5-year NE`)} — NE State Avg: ${nv(POV_ID,'ne_state_avg')}%`), row('', fbList('Available NE ACS Race Data'), `Black ${nv(POV_ID,'black')}% | Hispanic ${nv(POV_ID,'hispanic')}% | AIAN ${nv(POV_ID,'aian')}% | White ${nv(POV_ID,'white')}% | Asian ${nv(POV_ID,'asian')}%`), row('', 'HP2030 Target (SDOH-01)', '7.5% by 2030'), cite('Source: ACS 2020–2024 5-year estimates (B17001); HP2030 SDOH-01.'))); return; }
    const focVal1 = getGroupValue(pov, focusRace); const hp1 = hpEntry(POV_BM); const target = hp1?.target ?? NaN; const gap = (focVal1 ?? 0) - target; const ann = gap / 7;
    out('fc1', wrap(
      row('flag-red', `Poverty Rate (${ACS_VINTAGE})`, dynCmpStr(pov)),
      row('flag-red', `${fLabel}/${cLabel} Poverty Ratio`, `${fmt(pov.rr, 2)}x`),
      row('', 'Absolute Gap (Poverty)', absGap(getGroupValue(pov, focusRace), getGroupValue(pov, compareRace), '%')),
      hp1 ? row('', `HP2030 Target (${hp1.id})`, `${target}%${hp1.year ? ` by ${hp1.year}` : ''}`) : row('flag-gold', 'HP2030 Target', 'No numeric target in the benchmark file'),
      hp1 ? row(gap > 0 ? 'flag-red' : 'flag-grn', 'Gap to Target', gap > 0 ? `${fmt(gap, 1)}pp above target — OFF TRACK` : 'At or below target — ON TRACK') : '',
      hp1 && gap > 0 ? row('flag-gold', 'Annual Reduction Needed', `${fmt(ann, 2)}pp/year through ${hp1.year ?? 2030}`) : '',
      bmk(POV_BM),
      cite(`Source: ACS 5-year 2020–2024 (B17001); HP2030 ${hp1?.id ?? 'SDOH-01'}, measured by the Current Population Survey, a different survey from the ACS, so the gap is indicative.`),
    ));
  }

  // -- FC-2: Uninsured Rate Progress -----------------------------------------
  function runFC2() {
    const ins = cv('acs5_2024.uninsured') ?? cv('health.acs_ne_uninsured_black_vs_white_nh_2023');
    if (!ins) { out('fc2', wrap(row('flag-gold', `${fLabel} Uninsured Rate Progress`, `${fbNo(`Race-specific uninsured data not available for ${fLabel} in ACS 5-year NE`)}`), row('', fbList('Available NE ACS Uninsured Data'), `Black ${nv(UNI_ID,'black')}% | Hispanic ${nv(UNI_ID,'hispanic')}% | AIAN ${nv(UNI_ID,'aian')}% | White ${nv(UNI_ID,'white')}% | Asian ${nv(UNI_ID,'asian')}% | NE Avg ${nv(UNI_ID,'ne_state_avg')}%`), row('', 'HP2030 Target (AHS-01)', '7.7% by 2030'), cite('Source: ACS 2020–2024 5-year estimates (B27001); HP2030 AHS-01.'))); return; }
    const focVal2 = getGroupValue(ins, focusRace); const hp2 = hpEntry(INS_BM); const target = hp2?.target ?? NaN; const gap = (focVal2 ?? 0) - target; const ann = Math.max(0, gap) / 7;
    out('fc2', wrap(
      row('flag-red', `Uninsured Rate (${ACS_VINTAGE})`, dynCmpStr(ins)),
      row('flag-red', `${fLabel}/${cLabel} Uninsured Ratio`, `${fmt(ins.rr, 2)}x`),
      row('', 'Absolute Gap (Uninsured)', absGap(getGroupValue(ins, focusRace), getGroupValue(ins, compareRace), '%')),
      hp2 ? row('', `HP2030 Target (${hp2.id})`, `${target}%${hp2.year ? ` by ${hp2.year}` : ''}`) : row('flag-gold', 'HP2030 Target', 'No numeric target in the benchmark file'),
      hp2 ? row(gap > 0 ? 'flag-red' : 'flag-grn', 'Gap to Target', gap > 0 ? `${fmt(gap, 1)}pp above target — OFF TRACK` : 'At or below target — ON TRACK') : '',
      hp2 && gap > 0 ? row('flag-gold', 'Annual Reduction Needed', `${fmt(ann, 2)}pp/year through ${hp2.year ?? 2030}`) : '',
      bmk(INS_BM),
      cite(`Source: ACS 5-year 2020–2024 (B27001); HP2030 ${hp2?.id ?? 'AHS-01'}, measured for people under 65 in the National Health Interview Survey, so the gap is indicative.`),
    ));
  }

  // -- FC-3: Graduation Rate Progress ----------------------------------------
  function runFC3() {
    const grad = cv('education.nde_ne_graduation_rate_state_2024_2025') ?? cv('education.graduation_4yr_cohort_race');
    if (!grad) { out('fc3', wrap(row('flag-gold', `${fLabel} Graduation Rate Progress`, `Race-specific graduation data not available for ${fLabel} — NE 4-yr cohort: ${statewideList(GRAD_ID, ', ')}`), hpEntry(GRAD_BM) ? row('', `HP2030 Target (${hpEntry(GRAD_BM)!.id})`, `${hpEntry(GRAD_BM)!.target}%${hpEntry(GRAD_BM)!.year ? ` by ${hpEntry(GRAD_BM)!.year}` : ''}`) : '', cite('Source: NE Dept. of Education 4-yr cohort graduation data; HP2030.'))); return; }
    const hp3 = hpEntry(GRAD_BM); const focVal3 = getGroupValue(grad, focusRace); const target = hp3?.target ?? NaN; const gap = target - (focVal3 ?? 0); const ann = Math.max(0, gap) / 7;
    out('fc3', wrap(
      row('flag-red', 'Graduation Rate (2024–25)', dynCmpStr(grad)),
      row('flag-red', `${fLabel}/${cLabel} Graduation Ratio`, `${fmt(grad.rr, 2)}x`),
      row('', 'Absolute Gap (Graduation)', absGap(getGroupValue(grad, focusRace), getGroupValue(grad, compareRace), '%')),
      hp3 ? row('', `HP2030 Target (${hp3.id})`, `${target}%${hp3.year ? ` by ${hp3.year}` : ''}`) : row('flag-gold', 'HP2030 Target', 'No numeric target in the benchmark file'),
      hp3 ? row(gap > 0 ? 'flag-red' : 'flag-grn', 'Gap to Target', gap > 0 ? `${fmt(gap, 1)}pp below target — OFF TRACK` : 'At or above target — ON TRACK') : '',
      hp3 && gap > 0 ? row('flag-gold', 'Annual Increase Needed', `${fmt(ann, 2)}pp/year through ${hp3.year ?? 2030}`) : '',
      bmk(GRAD_BM),
      cite(`Source: Nebraska Dept. of Education 2024–25 Report Card; HP2030 ${hp3?.id ?? 'AH-08'}.`),
    ));
  }

  // -- FC-4: Incarceration Parity Goal --------------------------------------
  function runFC4() {
    const { countF: jailF, countR: jailR, est: jailEst } = jailFigures();
    const jj = cv('social_justice.juvenile_placement_race_share');
    const cj4fc = supplementalData['CJ-4'];
    const cj4RaceDispFC: Record<string, { min: number; max: number }> = {
      black: { min: cj4fc.black_disparity_min, max: cj4fc.black_disparity_max },
      aian:  { min: cj4fc.aian_disparity_min,  max: cj4fc.aian_disparity_max },
      white: parseDisparityRange(cj4fc.white_disparity) ?? { min: NaN, max: NaN },
    };
    const focalDispFC = cj4RaceDispFC[focusRace] ?? null;
    const trafficStopStr = focalDispFC
      ? `${focalDispFC.min === focalDispFC.max ? focalDispFC.min : `${focalDispFC.min}–${focalDispFC.max}`}× — first-contact disparity feeding downstream incarceration`
      : `Black: ${cj4fc.black_disparity_min}–${cj4fc.black_disparity_max}× | AIAN: ${cj4fc.aian_disparity_min}–${cj4fc.aian_disparity_max}× | NE traffic stop data only disaggregated for Black and AIAN`;
    out('fc4', wrap(
      jailF != null && jailR != null
        ? row('', 'Vera Average Daily Jail Population (2023)', `${fLabel}: ${formatNumber(jailF)} people | ${cLabel}: ${formatNumber(jailR)} people (head counts, not rates)`)
        : row('flag-gold', 'Vera Jail Population', `Vera Institute jail population counts are available for Black and White Nebraskans only; not for ${jailF == null ? fLabel : cLabel}. NE Black incarceration is among the largest racial disparities nationally.`),
      jailEst != null
        ? row(rrClass(jailEst.ratio, false), `Estimated Jail Rate Ratio (${fLabel}/${cLabel})`, `≈ ${fmt(jailEst.ratio, 1)}x — ${dispFlag(jailEst.ratio, false)} (${JAIL_ESTIMATE_BASIS})`)
        : '',
      jailEst != null ? row('', 'Parity Target (SDOH-parity)', '1.0x — equal incarceration rates') : '',
      jailEst != null && jailEst.ratio > 1 + NEAR_PARITY_TOLERANCE
        ? row('flag-red', 'Gap to Parity', `≈ ${fmt(jailEst.ratio - 1, 1)} ratio points above parity (estimate) — the ${fLabel} jail rate would have to fall by about ${((1 - 1 / jailEst.ratio) * 100).toFixed(0)}% to match ${cLabel}`)
        : (jailEst != null ? row('flag-grn', 'Gap to Parity', `The estimated ratio is within ${NEAR_PARITY_TOLERANCE * 100}% of parity or below it.`) : ''),
      (() => { const rp = juvenileDisparity()?.repF ?? null; return rp != null ? row(rrClass(rp, false), 'Juvenile Placement vs Population', `${fmt(rp, 2)}x its population share`) : ''; })(),
      row('flag-red', `${fLabel} Traffic Stop Index`, trafficStopStr),
      bmk('social_justice.vera_ne_jail_population_black_vs_white', 'x'),
      cite('Source: Vera Institute Incarceration Trends NE 2023 (average daily jail population, Black and White only); ACS 2023 population shares; NCC Traffic Stop Report 2020.'),
    ));
  }

  // -- FC-5: HP2030 Multi-Metric Progress Scorecard -------------------------
  function runFC5() {
    const pov = cv('acs5_2024.poverty_rate') ?? cv('economics.acs_ne_poverty_rate_black_vs_white_2023');
    const ins = cv('acs5_2024.uninsured') ?? cv('health.acs_ne_uninsured_black_vs_white_nh_2023');
    const grad = cv('education.nde_ne_graduation_rate_state_2024_2025') ?? cv('education.graduation_4yr_cohort_race');
    const { est: jailEst5 } = jailFigures();
    const hown = hownSeries();
    const h2 = HP2030_RAW as unknown as Record<string, HP2030Entry>;
    // targets come from the benchmark file only (no typed fallback); a benchmark that is not a Healthy People 2030 objective is a comparison, never a target
    const tgt = (k: string): number | null => { const e = h2[k]; return e && e.target != null && Number.isFinite(Number(e.target)) ? Number(e.target) : null; };
    const povTarget = isHp2030Target(h2['economics.acs_ne_poverty_rate_black_vs_white_2023']) ? tgt('economics.acs_ne_poverty_rate_black_vs_white_2023') : null;
    const insTarget = isHp2030Target(h2['health.acs_ne_uninsured_black_vs_white_nh_2023']) ? tgt('health.acs_ne_uninsured_black_vs_white_nh_2023') : null;
    const gradTarget = isHp2030Target(h2['education.nde_ne_graduation_rate_state_2024_2025']) ? tgt('education.nde_ne_graduation_rate_state_2024_2025') : null;
    const veraTarget = tgt('social_justice.vera_ne_jail_population_black_vs_white');
    const hownTarget = tgt('economics.homeownership_2023');
    type Check = [string, string, string, boolean];
    const checks: Check[] = [];
    const fc5Pov = getGroupValue(pov, focusRace);
    const fc5Ins = getGroupValue(ins, focusRace);
    const fc5Grad = getGroupValue(grad, focusRace);
    const fc5Hown = getGroupValue(hown, focusRace);
    if (pov && fc5Pov != null && povTarget != null) checks.push([`Poverty Rate (${fLabel})`, `${fmt(fc5Pov)}% vs ${povTarget}% target`, fc5Pov > povTarget ? 'Off Track' : 'On Track', fc5Pov > povTarget]);
    if (ins && fc5Ins != null && insTarget != null) checks.push([`Uninsured Rate (${fLabel})`, `${fmt(fc5Ins)}% vs ${insTarget}% target`, fc5Ins > insTarget ? 'Off Track' : 'On Track', fc5Ins > insTarget]);
    if (grad && fc5Grad != null && gradTarget != null) checks.push([`Graduation Rate (${fLabel})`, `${fmt(fc5Grad)}% vs ${gradTarget}% target`, fc5Grad < gradTarget ? 'Off Track' : 'On Track', fc5Grad < gradTarget]);
    if (jailEst5 != null && veraTarget != null) { const off = jailEst5.ratio > veraTarget * (1 + NEAR_PARITY_TOLERANCE); checks.push(['Incarceration Parity (jail rate ratio)', `≈ ${fmt(jailEst5.ratio, 1)}x (estimate) vs ${veraTarget}x parity benchmark`, off ? 'Off Track' : 'On Track', off]); }
    // the homeownership figure is a U.S. comparison value, not a Healthy People 2030 objective: it is reported against the comparison, not as a goal
    if (hown && fc5Hown != null && hownTarget != null) checks.push([`Homeownership (${fLabel}, ${hown.vintage})`, `${fmt(fc5Hown)}% vs ${hownTarget}% U.S. comparison value`, fc5Hown < hownTarget ? 'Below U.S. rate' : 'At or above U.S. rate', fc5Hown < hownTarget]);
    const offTrack = checks.filter(c => c[3]).length;
    out('fc5', wrap(
      row('flag-red', 'Overall HP2030 Progress', `${offTrack}/${checks.length} indicators off track`),
      ...checks.map(([label, val, status, bad]: Check) => row(bad ? 'flag-red' : 'flag-grn', label, `${val} — <span style="color:${bad ? '#D54309' : '#00a91c'};font-weight:700">${status}</span>`)),
      cite(`Source: ACS 5-year 2020–2024 (poverty, uninsured, homeownership); NDE 2024–25; Vera Institute 2023 jail population with ACS 2023 population shares (the incarceration ratio is an estimate); HP2030 objectives (SDOH-01, AHS-01, AH-08) and the benchmark file's parity and comparison values.`),
    ));
  }

  // -- GS-1: Geographic Equity Profile --------------------------------------
  function runGS1() {
    const geoLabel = selectedGeoId === 'NE' ? 'Nebraska (Statewide)'
      : selectedGeoName() ?? selectedGeoId;
    // R13 (G1): every input resolves on its own, as on the other cards. A place uses its own unemployment series when it has a value (the one
    // WF-5 and GW-2 show); Nebraska keeps the EPI series. Rows print the place's value, "Not published for <group> in <place>", or the Nebraska
    // value labelled statewide.
    const pov = scopedCv(['acs5_2024.poverty_rate']);
    const inc = scopedCv(['acs5_2024.median_household_income']);
    const unemp: StmtInput = selectedGeoId !== 'NE' ? stmtUnemp() : { c: cv('economics.unemployment_race_epi'), scope: 'state' };
    const ins = scopedCv(['acs5_2024.uninsured', 'health.acs_ne_uninsured_black_vs_white_nh_2023']);
    out('gs1', wrap(
      row('', 'Geography', geoLabel),
      placeRow('Poverty Rate', pov, (c) => dynCmpStr(c) + (c.rr ? ` — ${fmt(c.rr, 2)}x ratio` : ''), raceList(POV_ID)),
      placeRow('Median HH Income', inc, (c) => `${fLabel} ${fmtDollar(getGroupValue(c, focusRace) ?? 0)}` + (getGroupValue(c, compareRace) != null ? ` vs ${cLabel} ${fmtDollar(getGroupValue(c, compareRace)!)}` : '') + (c.hispanic != null && focusRace !== 'hispanic' && compareRace !== 'hispanic' ? ` / Hispanic ${fmtDollar(c.hispanic!)}` : '')),
      placeRow('Unemployment Rate', unemp, (c) => dynCmpStr(c) + (c.rr ? ` — ${fmt(c.rr, 2)}x ratio` : '')),
      placeRow('Uninsured Rate', ins, (c) => dynCmpStr(c)),
      cite(`Source: ACS 5-year 2020–2024 (B17001, S1901, S2301, B27001).${selectedGeoId !== 'NE' ? ' County/city coverage varies by indicator.' : ''}`),
    ));
  }

  // -- GS-2: Housing & Economic Spatial Analysis -----------------------------
  function runGS2() {
    const geoLabel = selectedGeoId === 'NE' ? 'Nebraska (Statewide)'
      : selectedGeoName() ?? selectedGeoId;
    // R13 (G1): each input resolves on its own (see runGS1)
    const hown = stmtHown();
    const rent = scopedCv(['economics.acs_ne_rent_cost_burden_30plus_2023']);
    const hmda = scopedCv(['economics.hmda_home_purchase_denial_race_2024']);
    const evict = scopedCv(['economics.evictionlab_ne_filing_rate']);
    out('gs2', wrap(
      row('', 'Geography', geoLabel),
      placeRow(`Homeownership Rate${hown.c ? ` (${(hown.c as CvResult & { vintage?: string }).vintage ?? HOWN_VINTAGE})` : ''}`, hown, (c) => dynCmpStr(c) + (c.rr ? ` — ${fmt(c.rr, 2)}x gap` : ''), raceList(HOWN_ID)),
      placeRow('Renter Cost Burden (30%+)', rent, (c) => dynCmpStr(c)),
      placeRow('Mortgage Denial Rate', hmda, (c) => dynCmpStr(c)),
      placeRow(`${fLabel} Eviction Filing Rate`, evict, (c) => `${fmt(getGroupValue(c, focusRace) ?? 0)}% — housing instability indicator`),
      bmk('economics.homeownership_2023'),
      bmk('economics.acs_ne_rent_cost_burden_30plus_2023'),
      bmk('economics.hmda_home_purchase_denial_race_2024'),
      bmk('economics.evictionlab_ne_filing_rate'),
      cite(`Source: ACS 2019–2023 (B25003); HMDA 2023; EvictionLab NE.${selectedGeoId !== 'NE' ? ' County/city coverage varies.' : ''}`),
    ));
  }

  // -- GS-3: Education Access by Location ------------------------------------
  function runGS3() {
    const geoLabel = selectedGeoId === 'NE' ? 'Nebraska (Statewide)'
      : selectedGeoName() ?? selectedGeoId;
    const grad = cv('education.nde_ne_graduation_rate_state_2024_2025') ?? cv('education.graduation_4yr_cohort_race');
    const bach = cv('acs5_2024.bachelor_s_or_higher_25') ?? cv('education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023');
    const lesshs = cv('education.acs_ne_less_than_hs_black_vs_white_nh_2023');
    const broad = cv('acs5_2024.broadband_subscription') ?? cv('infrastructure.acs_ne_broadband_subscription_2023');
    out('gs3', wrap(
      row('', 'Geography', geoLabel),
      grad ? row('flag-red', 'Graduation Rate', dynCmpStr(grad)) : row('flag-gold', 'Graduation Rate', `NE 4-yr cohort: ${statewideList(GRAD_ID, ', ')}`),
      bach ? row('flag-red', "Bachelor's+ Attainment", dynCmpStr(bach)) : '',
      lesshs ? row('flag-red', '< HS Diploma', dynCmpStr(lesshs)) : '',
      broad ? row('flag-gold', `${fLabel} Broadband Access`, dynCmpStr(broad) + ' — digital access barrier') : '',
      bmk('education.nde_ne_graduation_rate_state_2024_2025'),
      bmk('education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023'),
      bmk('education.acs_ne_less_than_hs_black_vs_white_nh_2023'),
      bmk('infrastructure.acs_ne_broadband_subscription_2023'),
      cite(`Source: NDE 2024–25 Report Card; ACS 2019–2023 (B15003); HP2030 ${hpEntry(GRAD_BM)?.id ?? 'AH-08'}.${selectedGeoId !== 'NE' ? ' County/city coverage varies.' : ''}`),
    ));
  }

  // -- GS-4: Regional Health Access ------------------------------------------
  function runGS4() {
    const geoLabel = selectedGeoId === 'NE' ? 'Nebraska (Statewide)'
      : selectedGeoName() ?? selectedGeoId;
    // R13 (G1): each input resolves on its own (see runGS1)
    const ins = scopedCv(['acs5_2024.uninsured', 'health.acs_ne_uninsured_black_vs_white_nh_2023']);
    const food = scopedCv(['health.usda_lila_black_share']);
    const homeless = scopedCv(['housing.pit_overall_homeless_representation_ratio']);
    const mort = scopedCv(['health.allcause_mortality_age_adjusted']);
    const homelessVal = homeless.c ? getGroupValue(homeless.c, focusRace) : null;
    out('gs4', wrap(
      row('', 'Geography', geoLabel),
      placeRow('Uninsured Rate', ins, (c) => dynCmpStr(c) + (c.rr ? ` — ${fmt(c.rr, 2)}x ratio` : ''), raceList(UNI_ID)),
      placeRow(`${fLabel} Food Desert Exposure`, food, (c) => `${fmt(getGroupValue(c, focusRace) ?? 0)}% in low-income low-access areas`),
      homelessVal != null ? row(rrClass(homelessVal, false), selectedGeoName() && homeless.scope === 'state' ? `${fLabel} Homeless Representation — Nebraska statewide` : `${fLabel} Homeless Representation`, `${fmt(homelessVal, 2)}x its population share (HUD PIT 2024)`) : '',
      placeRow('All-Cause Mortality (adj.)', mort, (c) => dynCmpStr(c, '/100K')),
      bmk('health.acs_ne_uninsured_black_vs_white_nh_2023'),
      bmk('health.usda_lila_black_share'),
      cite(`Source: ACS 5-year 2020–2024; USDA LILA 2022; HUD PIT Count 2024; CDC WONDER 2020–2024.${selectedGeoId !== 'NE' ? ' County/city coverage varies.' : ''}`),
    ));
  }

  // -- GS-5: Geographic Needs Statement --------------------------------------
  function runGS5() {
    const geoLabel = selectedGeoName() ?? 'Nebraska (Statewide)';
    const pov = scopedCv(['acs5_2024.poverty_rate']);
    const ins = scopedCv(['acs5_2024.uninsured', 'health.acs_ne_uninsured_black_vs_white_nh_2023']);
    const hown = stmtHown();
    const unemp = stmtUnemp();
    // each shown value is its own sentence, labelled statewide when it describes Nebraska and not the selected place; the need sentence rests on
    // the place's own gaps only (R11, N1)
    const parts: string[] = [];
    if (pov.c) parts.push(`The ${sw(pov.scope)}poverty rate is ${dynCmpStr(pov.c)}${pov.c.rr ? ' (' + fmt(pov.c.rr, 2) + 'x rate ratio)' : ''}.`);
    if (unemp.c) parts.push(`The ${sw(unemp.scope)}unemployment rate is ${dynCmpStr(unemp.c)}${unemp.c.rr ? ' (' + fmt(unemp.c.rr, 2) + 'x gap)' : ''}.`);
    if (ins.c) parts.push(`The ${sw(ins.scope)}uninsured rate is ${dynCmpStr(ins.c)}.`);
    if (hown.c) parts.push(`The ${sw(hown.scope)}homeownership rate is ${dynCmpStr(hown.c)}${hown.c.rr ? ' (' + fmt(hown.c.rr, 2) + 'x gap)' : ''}.`);
    const gs5Gap = placeGap(pov, true) || placeGap(unemp, true) || placeGap(ins, true) || placeGap(hown, false);
    const gs5Text = `In ${geoLabel}, ${parts.length ? `the loaded values for ${fLabel} residents are as follows.` : `no value is published for ${fLabel} for the indicators of this statement.`} ${parts.join(' ')} ` +
      stmtTail([{ label: 'poverty rate', x: pov }, { label: 'unemployment rate', x: unemp }, { label: 'uninsured rate', x: ins }, { label: 'homeownership rate', x: hown }]) +
      (gs5Gap ? `The gaps shown indicate a need for place-based interventions in ${geoLabel}. ` : '') + NEEDS_NOTE;
    out('gs5', `<div class="az-result"><div class="az-result-row flag-red"><span class="rl">Geographic Needs Statement</span><span class="rv" style="font-style:italic">${gs5Text.replace(/\s+/g, ' ')}</span></div><div class="az-cite">Sources: ACS 5-year 2020–2024 (B17001, B25003, S1901, S2301, B27001).</div></div>`);
  }

  // -- DM-1: Racial Population Profile --------------------------------------
  function runDM1() {
    const pov = cv('SS001') ?? cv('acs5_2024.poverty_rate') ?? cv('acs_poverty_rate');
    const inc = cv('acs5_2024.median_household_income') ?? cv('acs_median_household_income');
    const popShare = cv('population.race_share_2023');
    // DEM002 is suppressed in the registry ("values not credible": it printed White -7.1%, Black +12.8%, Asian -4.8% where the Census count change is
    // -1.0%, +16.6%, +64.0%), so it is never read; the growth row below comes from the verified PL 94-171 counts (lib/analyze-decennial.ts).
    const _psPct = getGroupValue(popShare, focusRace) ?? 0;
    // 2026-12-17: this used to fall back to supplementalData['CP-1'].ne_black_population_share_pct
    // (Black's hardcoded share) for ANY race with no real popShare row -- e.g. "People of Color"
    // showed Black's real 5% as if it were POC's own population share, with no indication the
    // number belonged to a different group. Only 'black' has a legitimate reason to use that
    // constant (it's the one case a dedicated supplemental value exists for); everyone else gets
    // an honest "not separately available" message when popShare has no real row for them.
    const popSharePct = popShare && getGroupValue(popShare, focusRace) != null ? `${_psPct < 0.1 ? _psPct.toFixed(3) : fmt(_psPct, 1)}%` : (focusRace === 'black' ? `${supplementalData['CP-1'].ne_black_population_share_pct}%` : null);
    out('dm1', wrap(
      row('', `Nebraska ${fLabel} Population`, focusRace === 'black' ? `~${supplementalData['GW-1'].ne_black_total_pop.toLocaleString()} residents (${popSharePct} of state)` : popSharePct != null ? `${popSharePct} of state population` : `Population share data not separately available for ${fLabel}`),
      popShare ? row('', 'Population Share by Race (ACS 2023)', dynCmpStr(popShare)) : '',
      popShare ? (() => { const n = overlapNote(['black','white','hispanic','asian','aian','nhpi','multiracial','other'].map(k => getGroupValue(popShare, k))); return n ? row('flag-gold', 'Basis of Population Shares', n) : ''; })() : '',
      row('', `${fLabel} Population — Metro Omaha`, focusRace === 'black' ? `~${supplementalData['GW-1'].ne_black_urban_pop.toLocaleString()} (largest concentration; Douglas + Sarpy counties)` : `Highest concentration in Douglas/Lancaster counties`),
      pov ? row('flag-red', `${fLabel} Poverty Rate`, `${dynCmpStr(pov)}${pov.rr ? ` — ${fmt(pov.rr, 1)}x rate ratio` : ''}`) : row('flag-red', 'Poverty Rate', `${noPlacePrefix()}${raceList(POV_ID)}`),
      (inc && getGroupValue(inc, focusRace) != null) ? row('flag-red', `${fLabel} Median Household Income`, `${fmtDollar(getGroupValue(inc, focusRace)!)}${getGroupValue(inc, compareRace) != null ? ` — vs ${fmtDollar(getGroupValue(inc, compareRace)!)} ${cLabel} (${((inc.rr ?? 1) * 100).toFixed(0)}\xA2 per ${cLabel} dollar)` : ''}`) : '',
      row('', `${fLabel} Population Growth 2010–2020 (Nebraska statewide)`,
        // stat-ui: the figures are the Census PL 94-171 counts in lib/analyze-decennial.ts (verified against api.census.gov and the state shard),
        // not typed text; the causal explanations that used to follow them ("driven by refugee resettlement") were never sourced and are gone.
        decennialGrowthText(focusRace === 'ne_state_avg' ? 'all' : focusRace) ?? `Population growth (2010–2020) data not separately available for ${fLabel} — available for Black, White, Hispanic, Asian, AIAN, NHPI, Two or more races`),
      row('', 'Primary Counties', 'Douglas (Omaha), Lancaster (Lincoln), Sarpy, Hall, Dakota'),
      cite('Source: ACS 5-year (B02001, B17001, S1901); 2010 and 2020 Decennial Census PL 94-171 (population growth); Demographics and Social Services indicators of the Nebraska Equity Atlas.'),
    ));
  }

  // -- DM-2: Age & Household Structure --------------------------------------
  function runDM2() {
    const pov = cv('acs5_2024.poverty_rate') ?? cv('acs_poverty_rate');
    const hown = hownSeries();
    const medAge = cv('acs5_2024.median_age');
    const singleParent = cv('acs5_2024.female_householder_no_spouse_households');
    // Every figure on this card is read from the loaded ACS data. The under-18 poverty rate by race and the household size / youth
    // share by race are not in the atlas, so they are not shown (live re-test N-2 / N-3: hand-typed and rounded figures disagreed with the ACS data).
    out('dm2', wrap(
      (medAge && getGroupValue(medAge, focusRace) != null) ? row('', `${fLabel} Median Age`, `${fmt(getGroupValue(medAge, focusRace)!, 1)} years${getGroupValue(medAge, compareRace) != null ? ` — vs ${fmt(getGroupValue(medAge, compareRace)!, 1)} for ${cLabel} residents (${fmt(Math.abs((getGroupValue(medAge, compareRace) ?? 0) - (getGroupValue(medAge, focusRace)!)), 1)}-year gap)` : ''}`) : row('flag-gold', `${fLabel} Median Age`, fbNo(`Median age is not available for ${fLabel} in the loaded ACS data`)),
      // the atlas measures female-headed households with no spouse present (% of households), not all single-parent households:
      // the same figure and the same label as the Child & Family Welfare card (live re-test B-11)
      singleParent ? row('flag-red', `${fLabel} Female-Headed Households (no spouse present)`, `${dynCmpStr(singleParent)}${singleParent.rr ? ` — ${fmt(singleParent.rr, 1)}x rate ratio` : ''} of households — a proxy for single-parent households (male-headed households are not counted)`) : row('flag-gold', `${fLabel} Female-Headed Households`, `${fbNo(`Not available for ${fLabel} in this tool`)}.`),
      (pov && getGroupValue(pov, focusRace) != null)
        ? row('flag-red', `${fLabel} Poverty Rate (all ages)`, `${dynCmpStr(pov)} — the under-18 poverty rate by race is not in the atlas, so the all-ages rate is shown`)
        : row('flag-gold', `${fLabel} Poverty Rate (all ages)`, `${fbNo(`Not available for ${fLabel} in this geography`)}. The under-18 poverty rate by race is not in the atlas.`),
      hown ? row('flag-red', `${fLabel} Homeownership Rate (${hown.vintage})`, `${dynCmpStr(hown)}${hown.rr ? ` — ${fmt(hown.rr, 1)}x gap; key wealth-building barrier` : ' — key wealth-building barrier'}`) : row('flag-gold', `${fLabel} Homeownership Rate`, `${fbNo(`Not available for ${fLabel} in this geography`)}.`),
      cite('Source: ACS 2020–2024 5-year estimates (B01002, B11001, B17001, B25003).'),
    ));
  }

  // -- DM-3: Educational Attainment by Race ---------------------------------
  function runDM3() {
    const bach = cv('acs5_2024.bachelor_s_or_higher_25') ?? cv('acs_bachelors_or_higher') ?? cv('education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023');
    const grad = cv('education.graduation_4yr_cohort_race') ?? cv('education.nde_ne_graduation_rate_state_2024_2025');
    const nscasMath = cv('education.nscas_math_proficient_race');
    const nscasEla = cv('education.nscas_ela_proficient_race');
    const broadband = cv('acs5_2024.broadband_subscription') ?? cv('infrastructure.acs_ne_broadband_subscription_2023');
    // rows without data say so; no per-group estimate is typed in (live re-test N-2 sweep)
    out('dm3', wrap(
      nscasMath ? row('flag-red', `${fLabel} NSCAS Math Proficiency`, `${dynCmpStr(nscasMath)} — NDE statewide assessment (grades 3-8)`) : row('flag-gold', `${fLabel} NSCAS Math Proficiency`, `Not published for ${fLabel} in ${selectedGeoName() ?? 'the loaded data'} (a value stored as 0 for a group is not a measured 0%, so it is not shown). Nebraska statewide: ${statewideList('education.nscas_math_proficient_race', ', ')}`),
      nscasEla ? row('flag-red', `${fLabel} NSCAS ELA Proficiency`, `${dynCmpStr(nscasEla)} — NDE statewide assessment`) : row('flag-gold', `${fLabel} NSCAS ELA Proficiency`, `Not published for ${fLabel} in ${selectedGeoName() ?? 'the loaded data'}. Nebraska statewide: ${statewideList('education.nscas_ela_proficient_race', ', ')}`),
      bach ? row('flag-red', `${fLabel} Bachelor's Degree Rate`, `${dynCmpStr(bach)}${bach.rr ? ` — ${fmt(bach.rr, 2)}x gap` : ' — significant attainment gap'}`) : row('flag-gold', `${fLabel} Bachelor's Degree Rate`, fbNo(`Not available for ${fLabel} in this geography`)),
      grad ? row('flag-red', `${fLabel} Graduation Rate`, `${dynCmpStr(grad)}${grad.rr ? ` — ${fmt(grad.rr, 2)}x ratio` : ''}`) : row('flag-gold', `${fLabel} Graduation Rate`, fbNo(`Not available for ${fLabel} in this geography`)),
      broadband ? row('', 'Broadband Access Gap', `${dynCmpStr(broadband)}${broadband.rr ? ` — digital equity barrier for remote education` : ''}`) : row('flag-gold', 'Broadband Access Gap', fbNo(`Not available for ${fLabel} in this geography`)),
      cite('Source: NDE NSCAS 2024–25 Report Card; ACS 2020–2024 5-year estimates (B15002, B28003); NDE 4-year cohort graduation rates.'),
    ));
  }

  // -- DM-4: Nativity & Immigration Profile ---------------------------------
  function runDM4() {
    // qualitative context only: the atlas has no per-group foreign-born share, so no percentage is typed in (live re-test N-2 sweep)
    const foreignBornStat = focusRace === 'black'
      ? `Foreign-born ${fLabel} Nebraskans include communities from East Africa (Sudan, Somalia, Liberia, Ethiopia, Kenya)`
      : focusRace === 'hispanic'
      ? `Foreign-born ${fLabel} Nebraskans form a large immigrant community, primarily from Mexico and Central America`
      : focusRace === 'asian'
      ? `Elevated foreign-born share among ${fLabel} Nebraskans → communities from South Asia, Southeast Asia, and East Asia represented`
      : focusRace === 'aian'
      ? `Predominantly U.S.-born; tribal nation citizenship and sovereignty context shapes benefit access and self-identification`
      : focusRace === 'nhpi'
      ? `Small but growing ${fLabel} population; Pacific Islander communities concentrated in the Omaha metropolitan area`
      : `${fLabel} communities contribute to Nebraska's diversity across Omaha and Lincoln`;
    const langStat = focusRace === 'black'
      ? `Somali, Arabic, Swahili, Amharic spoken at home → LOTE population requires translation services for equitable access`
      : focusRace === 'hispanic'
      ? `Spanish is the primary home language for many ${fLabel} households — linguistic isolation affects access to services, courts, and healthcare`
      : focusRace === 'asian'
      ? `${fLabel} households speak diverse languages including Vietnamese, Hindi, Tagalog, and Chinese — translation services critical for equitable access`
      : `${fLabel} households with limited English proficiency face barriers to government services, healthcare, and legal processes`;
    out('dm4', wrap(
      row('', `Foreign-Born ${fLabel} Nebraskans`, foreignBornStat),
      row('', 'Refugee Resettlement Communities', 'Omaha and Lincoln are top 15 U.S. refugee resettlement cities → significant diaspora communities from Africa, Latin America, and Asia'),
      row('flag-gold', 'Language Barrier', langStat),
      row('flag-gold', 'Foreign-Born Poverty Rate', `Poverty by nativity is not separately available in the atlas for ${fLabel}; barriers include credential non-recognition, limited credit history, and restricted benefit eligibility`),
      row('flag-gold', 'Documentation Status Impact', 'DACA, TPS, refugee status affect access to federal benefits, public housing, and state aid programs across all immigrant communities'),
      cite('Source: qualitative context from ACS 5-year estimates (B05003, B16001, B05007); UNHCR Refugee Data 2023; Nebraska DHHS Office of Refugee Resettlement. No per-group percentage is shown because the atlas does not carry one.'),
    ));
  }

  // -- DM-5: Demographics Needs Statement -----------------------------------
  function runDM5() {
    // Every figure comes from the loaded ACS data. The foreign-born share and linguistic-isolation rate by race (DEM004 / DEM005) are
    // not used: DEM004 is suppressed in the registry (about 0.5 for every group) and DEM005 was never value-checked, so the old
    // statement printed "81.4% foreign-born" for AIAN beside DM-4, which says no per-group percentage exists (live re-test R4-1).
    const pov = cv('SS001') ?? cv('acs5_2024.poverty_rate') ?? cv('acs_poverty_rate');
    const inc = cv('acs5_2024.median_household_income') ?? cv('acs_median_household_income');
    const hown = hownSeries();
    // the group's share of the PLACE comes from the place's own population (ACS B01001, race alone) when the shard has it; otherwise the
    // statewide share is shown and said to be statewide (R9, F5: the statement read "Nebraska's Black population (4.8% of the state)" beside county values)
    const place = selectedGeoName();
    const placeShort = place ? place.replace(/,\s*NE$/, '') : null;
    const pop = localGeo && localGeo.geoId === selectedGeoId && localGeo.status === 'ready' ? localGeo.population : null;
    const placeKind = geoKind(selectedGeoId, place, pop ? { acs: pop.total, census2020: pop.census2020 } : null);
    const groupCount = pop ? pop.byRace[focusRace] : undefined;
    const localShare = place && pop && groupCount != null && groupCount > 0 ? (groupCount / pop.total) * 100 : null;
    if (localShare != null) noteScope('acs5_2024.population', 'local');
    const popShareD = localShare != null ? null : cv('population.race_share_2023');
    const _psPctD = localShare ?? getGroupValue(popShareD, focusRace) ?? 0;
    const popSharePct = localShare != null || popShareD ? `${_psPctD < 0.1 ? _psPctD.toFixed(3) : fmt(_psPctD, 1)}%` : null;
    const who = placeShort ? `${fLabel} residents of ${placeShort}` : `${fLabel} Nebraskans`;
    const where = placeShort ?? 'this geography';
    const povPhrase = cmpPhrase(pov);
    const incPhrase = cmpPhrase(inc, '$');
    const hownPhrase = cmpPhrase(hown);
    const povStat = povPhrase ? `a poverty rate of ${povPhrase}${pov?.rr != null && focusRace !== compareRace ? ` (${fmt(pov.rr, 1)}x the ${cLabel} rate)` : ''}` : `a poverty rate that is ${place ? 'not published' : 'not available'} for ${fLabel} in ${where}`;
    const incStat = incPhrase ? `a median household income of ${incPhrase}` : `a median household income that is ${place ? 'not published' : 'not available'} for ${fLabel} in ${where}`;
    // the wealth-building clause is a claim about the homeownership gap: made only when both values are shown and the focus group is behind,
    // phrased with those numbers; not published: the sentence is dropped (R10, G1)
    const hownGap = gapAgainst(hown, false);
    const hownSentence = hownPhrase == null ? '' : hownGap
      ? `${who} have a homeownership rate of ${hownPhrase}, a gap in the primary vehicle of family wealth building. `
      : `The homeownership rate of ${who} is ${hownPhrase}. `;
    const dm5Gap = gapAgainst(pov, true) || gapAgainst(inc, false) || hownGap;
    const nativityStat = `The foreign-born share and the linguistic-isolation rate of the ${fLabel} community are not available in the atlas, so this statement does not quantify language-access, credential-recognition or benefit-eligibility barriers.`;
    const subject = !placeShort
      ? `Nebraska's ${fLabel} population${popSharePct != null ? ` (${popSharePct} of the state)` : ''}`
      : localShare != null
        ? `${placeShort}'s ${fLabel} population (${popSharePct} of the ${placeKind}, ${acsFiveYearLabel(pop!.year)})`
        : `${placeShort}'s ${fLabel} population (its share of the ${placeKind} is not published in the atlas${popSharePct != null ? `; statewide, ${fLabel} Nebraskans are ${popSharePct} of the state` : ''})`;
    const dm5Lead = dm5Gap ? `${subject} shows measurable disparities against ${cLabel}:` : `${subject}:`;
    out('dm5', `<div class="az-result"><div class="az-result-row flag-red"><span class="rl">Demographics Needs Statement</span><span class="rv" style="font-style:italic">${dm5Lead} ${who} experience ${povStat}, and ${incStat}. ${nativityStat} ${hownSentence}${NEEDS_NOTE}</span></div><div class="az-cite">Sources: ACS 5-year 2020–2024 (B02001, B17001, S1901, B25003). Per-group foreign-born and linguistic-isolation figures are not shown because the atlas has no verified value for them.</div></div>`);
  }

  // -- CV-1: Voter Registration & Turnout Gap --------------------------------
  function runCV1() {
    // Statewide CPS Voting and Registration Supplement, read from the state shard (live-test D-08/D-15). The figures used to
    // be typed by hand ("ACS CPS 2022": CPS is not ACS) and did not change with the selected county or city.
    if (!cpsRows) { out('cv1', wrap(row('flag-gold', 'Voter Registration & Turnout', 'The voter data are still loading, or could not be loaded. Run the analysis again in a moment.'), cite('Source: U.S. Census Bureau, Current Population Survey Voting and Registration Supplement (Nebraska).'))); return; }
    noteStateLabel('Voter registration and turnout (CPS Voting and Registration Supplement)'); // statewide only: no county or city series (R9 re-test F2)
    const fKey = cpsRaceKey(focusRace), cKey = cpsRaceKey(compareRace);
    const show = (ind: string, key: string | null, year: number, who: string) => {
      const f = cpsFigure(cpsRows, ind, key, year);
      if (f.status === 'published') return `${fmt(f.value, 1)}%${f.moe != null ? ` (±${fmt(f.moe, 1)} pts, 90% margin of error)` : ''}${f.lowReliability ? ' — low reliability: margin of error wider than ±' + LOW_RELIABILITY_MOE_PTS + ' points, treat as approximate' : ''}`;
      if (f.status === 'suppressed') return `not published — sample too small for ${who} in ${year}`;
      if (f.status === 'unreliable') return `not shown — margin of error too wide to publish for ${who} in ${year}`;
      return `not published for ${who}`;
    };
    const rowsOut: string[] = [];
    const elections: Array<[number, string]> = [[2024, '2024 presidential'], [2022, '2022 midterm'], [2020, '2020 presidential']];
    for (const [ind, name] of [[CPS_REGISTERED, 'Voter Registration'], [CPS_TURNOUT, 'Voter Turnout']] as const) {
      for (const [yr, label] of elections) {
        const fv = cpsFigure(cpsRows, ind, fKey, yr), cvv = cpsFigure(cpsRows, ind, cKey, yr);
        const gap = fv.status === 'published' && cvv.status === 'published' ? fv.value - cvv.value : null;
        // a gap smaller than the combined margin of error is not a detectable difference (63.0 +/-22.7 vs 72.9 +/-4.1)
        const dm = fv.status === 'published' && cvv.status === 'published' ? differenceWithinMargin(fv, cvv) : null;
        const gapText = gap != null ? ` — gap ${gap > 0 ? '+' : ''}${fmt(gap, 1)} percentage points${dm ? (dm.within ? ` — within the margin of error (±${fmt(dm.moe, 1)} pts): not a detectable difference` : ` — larger than the margin of error (±${fmt(dm.moe, 1)} pts)`) : ''}` : '';
        // the survey is Nebraska's only, so "not published — sample too small" is a statement about Nebraska too: each row says so when a place is selected (R9 re-test F2)
        const swTag = selectedGeoName() ? ' — Nebraska statewide' : '';
        rowsOut.push(row(gap != null && gap < -2 && !(dm && dm.within) ? 'flag-red' : '', `${name} (${label}) — ${fLabel}${swTag}`, `${show(ind, fKey, yr, fLabel)}`));
        if (focusRace !== compareRace) rowsOut.push(row('', `${name} (${label}) — ${cLabel}${swTag}`, `${show(ind, cKey, yr, cLabel)}${gapText}`));
      }
    }
    out('cv1', wrap(
      ...rowsOut,
      row('flag-gold', 'How to read this', `Survey estimates for small groups carry wide margins of error. One rule applies to every figure: where the source withholds an estimate (sample too small) or its coefficient of variation exceeds 0.40, no number is shown; any published estimate with a 90% margin of error wider than ±${LOW_RELIABILITY_MOE_PTS} points is marked low reliability. Registration and turnout are shares of the citizen voting-age population.`),
      cite('Source: U.S. Census Bureau, Current Population Survey Voting and Registration Supplement, Nebraska, November 2020, 2022 and 2024 (atlas indicators: voter registration rate and voter turnout rate). Statewide only: not available by county or city.'),
      bmk('civic.voter_registration'),
      bmk('civic.voter_turnout'),
    ));
  }

  // -- CV-2: Political Representation Gap -----------------------------------
  function runCV2() {
    const isBlack = focusRace === 'black';
    const popShare2 = `${supplementalData['CP-1'].ne_black_population_share_pct}%`;
    // static statewide roster values with no county or city series; the Omaha City Council row names its own city, so the card has no count line (R9 re-test F2: the other figure rows say Nebraska statewide)
    const legRep = cv('legislative_representation_pct_seats');
    const legRatio = cv('legislative_representation_ratio');
    out('cv2', wrap(
      legRep ? row(legRatio && (getGroupValue(legRatio, focusRace) ?? 1) < 1 ? 'flag-red' : 'flag-gold', `Legislative Seat Share${swSuffix()}`, dynCmpStr(legRep) + (legRatio ? ` — Representation Ratio: ${dynCmpStr(legRatio, '', 2)}` : '')) : row('flag-red', `${fLabel} NE State Senators${swSuffix()}`, `${fLabel} legislative seat share is not in the atlas data and was not verified against a published roster`),
      row('flag-red', `${fLabel} Omaha City Council`, `${fLabel} Omaha City Council representation is not in the atlas data and was not verified against a published roster`),
      row('flag-red', `${fLabel} Mayors / County Exec${swSuffix()}`, `${fLabel} county commissioner and county executive counts are not in the atlas data and were not verified`),
      row('flag-red', `${fLabel} U.S. Congress (NE)${swSuffix()}`, `${fLabel} representation in Nebraska's 3 U.S. House and 2 U.S. Senate seats is not in the atlas data; check the current member roster (not verified here)`),
      row('flag-gold', `${fLabel} Appointed Officials`, `${fLabel} Nebraskans are underrepresented on boards, commissions, and advisory panels`),
      row('', 'Trend', `${fLabel} representation at the state legislature — positive trajectory but representation gains needed`),
      row('flag-gold', 'Reference Values', 'Roster counts are not stored in the atlas and have not been verified against a published roster, so none are printed; the seat-share row above appears only when the atlas data has it.'),
      cite('Source: Nebraska Equity Atlas civic domain (legislative seat share, where the atlas has it). Roster counts are not stored in the atlas and have not been verified.'),
    ));
  }

  // -- CV-3: Civic Participation Index --------------------------------------
  function runCV3() {
    const isBlack = focusRace === 'black';
    noteStateLabel('Civic participation reference estimates (CPS Civic Engagement Supplement, National Civic Index)'); // static statewide values (R9 re-test F2)
    out('cv3', wrap(
      row('', `${fLabel} Community Organization Density`, `${fLabel}-led nonprofit counts are not in the atlas data and were not verified`),
      row('flag-gold', `Civic Participation Score (${fLabel} NE)`, `No verified composite civic participation score exists for ${fLabel}; the atlas does not compute one`),
      row('flag-gold', 'Public Hearing Participation', `Public comment participation by race is not tracked in the atlas data and was not verified`),
      // the place's own broadband figure when it has one (county and city series exist), else Nebraska's under a statewide label, else "not published"
      placeRow('Digital Civic Access (Broadband)', scopedCv(['acs5_2024.broadband_subscription']), (c) => `${dynCmpStr(c)} — households with a broadband subscription (ACS 2020–2024)`, '', 'flag-gold'),
      row('', 'Neighborhood Association Membership', `Neighborhood association membership is not tracked in the atlas data and was not verified`),
      row('', `${fLabel} Faith Community Civic Role`, `Faith communities serve as primary civic infrastructure in many ${fLabel} NE communities — critical civic partner for outreach`),
      row('flag-gold', 'Reference Values', selectedGeoName() ? 'Only the broadband row is computed from the atlas database; the other civic participation figures are not in the atlas and have not been verified, so none are printed.' : 'Only the broadband row is computed from the atlas database; the other civic participation figures are not in the atlas and have not been verified, so none are printed.'),
      cite('Source: ACS 5-year 2020–2024 (broadband subscription). No other figure on this card is stored in the atlas.'),
    ));
  }

  // -- CV-4: Civic Infrastructure Assessment --------------------------------
  function runCV4() {
    const isBlack = focusRace === 'black';
    const pov = cv('acs5_2024.poverty_rate') ?? cv('acs_poverty_rate');
    out('cv4', wrap(
      row('', `${fLabel}-Serving Nonprofits (Nebraska statewide reference)`, `${fLabel}-serving nonprofit counts are not in the atlas data and were not verified`),
      row('', `${fLabel}-Serving Social Services (Nebraska statewide reference)`, 'Primary providers: Heartland Family Service, Lutheran Family Services, YWCA Omaha — cultural competence varies'),
      row('flag-red', `${fLabel} Business Association Presence (Nebraska statewide reference)`, `${fLabel} business association counts are not in the atlas data and were not verified`),
      pov ? row('', `${fLabel} Poverty Rate`, `${fmt(getGroupValue(pov, focusRace) ?? 0)}%`) : '',
      row('', 'Funding Gap (Nebraska statewide reference)', `Foundation funding share for ${fLabel}-led nonprofits is not in the atlas data and was not verified`),
      row('flag-gold', 'Reference Values', 'Only the poverty row is computed from the atlas database; the other rows are not in the atlas and have not been verified, so no counts are printed.'),
      cite('Source: ACS 5-year 2020–2024 (poverty rate). The other rows are not stored in the atlas and have not been verified.'),
    ));
  }

  // -- CV-5: Civic Engagement Needs Statement -------------------------------
  function runCV5() {
    const place = placeName();
    const placeShort = selectedGeoName() ? place.replace(/,\s*NE$/, '') : null;
    const P = scopedCv(['acs5_2024.poverty_rate', 'acs_poverty_rate']);
    // the group's share of the PLACE comes from the place's own population when the shard has it (as DM-5); otherwise the statewide share, labelled
    const pop = localGeo && localGeo.geoId === selectedGeoId && localGeo.status === 'ready' ? localGeo.population : null;
    const cnt = pop ? pop.byRace[focusRace] : undefined;
    const localShare = placeShort && pop && cnt != null && cnt > 0 ? (cnt / pop.total) * 100 : null;
    const stateShareC = localShare != null ? null : cv('population.race_share_2023');
    const shareVal = localShare ?? getGroupValue(stateShareC, focusRace);
    const shareTxt = shareVal != null ? `${shareVal < 0.1 ? shareVal.toFixed(3) : fmt(shareVal, 1)}%` : null;
    const parts: string[] = [];
    if (shareTxt != null) parts.push(localShare != null ? `${fLabel} residents are ${shareTxt} of ${placeShort} (${acsFiveYearLabel(pop!.year)}).` : `${placeShort ? 'Statewide, ' : ''}${fLabel} Nebraskans are ${shareTxt} of the state population.`);
    const povVal = getGroupValue(P.c, focusRace);
    if (povVal != null) parts.push(`The ${sw(P.scope)}${fLabel} poverty rate is ${cmpPhrase(P.c)}.`);
    // voter registration is a statewide Census CPS figure: shown with its margin of error, labelled statewide for a place
    let cpsGap = false;
    if (cpsRows) {
      const fv = cpsFigure(cpsRows, CPS_REGISTERED, cpsRaceKey(focusRace), 2024);
      const cvv = cpsFigure(cpsRows, CPS_REGISTERED, cpsRaceKey(compareRace), 2024);
      if (fv.status === 'published') {
        parts.push(`${placeShort ? 'Statewide, in' : 'In'} 2024, voter registration was ${fmt(fv.value, 1)}% for ${fLabel}${cvv.status === 'published' && focusRace !== compareRace ? ` and ${fmt(cvv.value, 1)}% for ${cLabel}` : ''} (Census CPS${fv.moe != null ? `, ±${fmt(fv.moe, 1)} points` : ''}).`);
        const dm = cvv.status === 'published' ? differenceWithinMargin(fv, cvv) : null;
        cpsGap = cvv.status === 'published' && focusRace !== compareRace && fv.value < cvv.value && dm != null && !dm.within;
      }
    }
    const cv5Gap = placeGap(P, true) || (selectedGeoId === 'NE' && cpsGap);
    const statement = `In ${place}, the loaded civic engagement values for ${fLabel} residents are as follows. ${parts.join(' ')} ` +
      (parts.length ? '' : stmtTail([{ label: 'poverty rate', x: P }]) ? '' : `No civic engagement value is published for ${fLabel} in ${place}. `) +
      stmtTail([{ label: 'poverty rate', x: P }]) +
      (cv5Gap ? `The gaps shown indicate a need for civic participation support — voter registration assistance, nonprofit capacity, leadership pipelines, and digital access — for ${fLabel} residents of ${place}. ` : '') +
      NEEDS_NOTE;
    out('cv5', `<div class="az-result"><div class="az-result-row flag-red"><span class="rl">Civic Engagement Needs Statement</span><span class="rv" style="font-style:italic">${statement.replace(/\s+/g, ' ')}</span></div><div class="az-cite">Sources: Census Bureau Current Population Survey Voting and Registration Supplement 2024 (statewide); ACS 5-year 2020–2024.</div></div>`);
  }

  // -- REI-1: Racial Equity Index Scorecard ---------------------------------
  function runREI1() {
    const REI_DOM_LABELS: Record<string, string> = {
      civic: 'Civic Engagement', economics: 'Economics', education: 'Education',
      health: 'Health', social_justice: 'Social Justice',
    };
    const REI_RACE_LABELS: Record<string, string> = {
      white: 'White', black: 'Black', hispanic: 'Hispanic',
      asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: 'Two or more races',
    };
    const geoId = selectedGeoId === 'NE' ? '31'
      : isCityGeo(selectedGeoId) ? '31'
      : selectedGeoId;
    const reiList = reiScores ?? [];
    // the selected county or city's own row when it has one (a row with status not_rated says so, it never borrows the Nebraska score);
    // any other geography falls back to Nebraska and the card labels that
    const placeRow = selectedGeoId === 'NE' ? null : findReiRow(reiList, selectedGeoId);
    const reiRow = placeRow ?? reiList.find(r => r.geo_id === geoId)
      ?? reiList.find(r => r.geo_id === '31');
    if (!reiRow) {
      out('rei1', wrap(row('flag-gold', 'Racial Equity Index', `REI data not available for the selected geography — NE statewide data is loading. Try selecting Nebraska (statewide) if another geography is selected.`), cite('Source: Nebraska Equity Atlas REI methodology. Scores 0–100; 100 = perfect equity.')));
      return;
    }
    if (!isRated(reiRow)) {
      // the place's own state: no score, no tier, no rank; the sentence says why and the verified Black–White gaps (rei_scores.json row.gaps) are listed
      const nr = reiRow as unknown as { cause?: string | null; gaps?: Array<{ label?: string; indicator_id: string; unit?: string; year?: number | string; white: number; black: number; rr: number }> };
      const gapRows = (nr.gaps ?? []).map((g) => row('', g.label ?? g.indicator_id, `Black ${formatByUnit(g.black, g.unit ?? '', 1)} vs White ${formatByUnit(g.white, g.unit ?? '', 1)} (${g.year ?? 'latest'}) — ${fmt(g.rr, 2)}x rate ratio, direction-aware`));
      if (placeRow && gapRows.length > 0) noteLocalOwn('Racial Equity Index (REI): Black–White gaps', REI_SOURCE_LINE);
      out('rei1', wrap(
        row('flag-gold', 'Racial Equity Index — Not rated', `${placeRow ? `${selectedGeoName() ?? 'This place'} is` : 'Nebraska is'} not rated. ${notRatedSentence(nr)}`),
        ...gapRows,
        cite('Source: Nebraska Equity Atlas REI methodology. A county or place is rated only when its race-specific values come with published population counts of at least 100 people and at least two domains have two such indicators; otherwise no composite is shown.'),
      ));
      return;
    }
    // a place or county with no row of its own shows the Nebraska score: the card says so on its rows, in its count line and in its note (R9 re-test F2).
    // A place or county with its own REI row is local: the note says "local estimates" and carries the REI source line, not an ACS one (R-2 a14).
    if (selectedGeoId !== 'NE' && !placeRow) noteStateLabel('Racial Equity Index (REI) composite and domain scores');
    else if (placeRow) noteLocalOwn('Racial Equity Index (REI) composite and domain scores', REI_SOURCE_LINE);
    // same cut points as the Results badge and the REI card (lib/rei-tier.ts): 91 strong, 67 moderate
    const parityCls = (s: number) => { const r = Math.round(s); return r >= TIER_CUTS.strong ? 'flag-grn' : r >= TIER_CUTS.moderate ? 'flag-gold' : 'flag-red'; };
    const reiTierLabel = reiTier(reiRow.rei, reiRow.domain_scores);
    const reiCls = /^Strong/.test(reiTierLabel) ? 'flag-grn' : /^(Moderate|Mixed)/.test(reiTierLabel) ? 'flag-gold' : 'flag-red';
    const totalIndicators = Object.values(reiRow.domains).reduce((s, d) => s + d.n_indicators, 0);
    // gifted_talented is an input to the Education score but is not comparable across race groups (registry: comparableAcrossRaces=false)
    const domainRows = Object.entries(reiRow.domain_scores)
      .sort((a, b) => b[1] - a[1])
      .map(([d, s]) => {
        const cls = parityCls(s);
        return row(cls, REI_DOM_LABELS[d] ?? d, `${s.toFixed(1)} / 100`);
      });
    const raceRows = Object.entries(reiRow.group_parity ?? reiRow.race_disparity)
      .sort((a, b) => b[1] - a[1])
      .map(([race, s]) => {
        const cls = parityCls(s);
        return row(cls, `Equity — ${REI_RACE_LABELS[race] ?? race}`, `${s.toFixed(1)} / 100`);
      });
    out('rei1', wrap(
      row(reiCls, 'Overall Racial Equity Index Score',
        `${reiRow.rei.toFixed(1)} / 100 — ${reiTierLabel}`),
      row('', 'Coverage', `${reiRow.n_domains} domains — ${totalIndicators} indicators`),
      '<div class="az-cite" style="font-weight:700;border-left:3px solid #374151;margin-top:8px;background:transparent">Domain Scores (higher = more equitable)</div>',
      ...domainRows,
      '<div class="az-cite" style="font-weight:700;border-left:3px solid #374151;margin-top:8px;background:transparent">Race-Specific Equity Scores</div>',
      ...raceRows,
      cite('REI = mean parity vs White residents (direction applied); not rated where fewer than 2 domains have reliable race-specific values. Scores 0–100; 100 = every group at parity with, or better than, White.'),
    ));
  }

  // -- WF-1: Unemployment Gap Analyzer ----------------------------------------
  function runWF1() {
    const geo = toolGeo('wf1-geo');
    const us = unempSeries();
    const unemp = us.c;
    if (!unemp) { out('wf1', wrap(row('flag-gold', `${fLabel} Unemployment Gap — ${geo}`, `${fbNo(`Unemployment data not separately available for ${fLabel} in ACS 5-year NE`)}`), row('', fbList('Available NE EPI/ACS Data'), `${statewideList(EPI_UNEMP_ID)} (EPI 2026Q2)`), cite('Source: EPI State of Working America Data Library 2026Q2.'))); return; }
    const fVal = getGroupValue(unemp, focusRace);
    const cVal = getGroupValue(unemp, compareRace);
    // economics.unemployment_race_epi (and the acs_unemployment_rate fallback) are
    // 'lower_better' — a HIGH focus/compare ratio is the adverse direction.
    const wf1Lw = getIndicatorDirection('economics.unemployment_race_epi') === 'higher_better';
    const wf1Cls = unemp.rr != null ? rrClass(unemp.rr, wf1Lw) : 'flag-red';
    out('wf1', wrap(
      fVal != null ? row('flag-red', `${fLabel} Unemployment Rate — ${geo}`, `${fmt(fVal)}%`) : '',
      cVal != null ? row('', `${cLabel} Unemployment Rate`, `${fmt(cVal)}%`) : '',
      unemp.rr != null ? row(wf1Cls, `Unemployment Ratio (${fLabel}/${cLabel})`, `${fmt(unemp.rr, 2)}x — ${dispFlag(unemp.rr, wf1Lw)}`) : '',
      fVal != null && cVal != null ? row('', 'Absolute Gap', absGap(fVal, cVal, 'pp')) : '',
      row('flag-red', 'All-Race Comparison', dynCmpStr(unemp)),
      cite(unempSeriesNote(us.isAcs)),
      cite(us.isAcs ? `Source: ${ACS_UNEMP_SERIES}.` : 'Source: EPI State of Working America Data Library 2026Q2.'),
    ));
  }

  // -- WF-2: Wage Equity Index ------------------------------------------------
  function runWF2() {
    const geo = toolGeo('wf2-geo');
    const earn = cv('acs5_2024.median_earnings_workers_16');
    if (!earn) { out('wf2', wrap(row('flag-gold', `${fLabel} Wage Equity Index — ${geo}`, `${fbNo(`Median earnings data not separately available for ${fLabel} in ACS 5-year NE`)}`), row('', selectedGeoName() ? 'Nebraska statewide context' : 'NE Context', 'Black median earnings lower than White counterparts — race-specific ACS earnings data not separately tabulated for NHPI/Two or more races in NE'), cite('Source: ACS 2020–2024 5-year estimates (Table B20017).'))); return; }
    const fVal = getGroupValue(earn, focusRace);
    const cVal = getGroupValue(earn, compareRace);
    out('wf2', wrap(
      fVal != null ? row('flag-red', `${fLabel} Median Annual Earnings — ${geo}`, fmtDollar(fVal)) : '',
      cVal != null ? row('', `${cLabel} Median Annual Earnings`, fmtDollar(cVal)) : '',
      earn.rr != null ? row('flag-red', `Earnings Ratio (${fLabel}/${cLabel})`, `${fmt(earn.rr, 2)}x — ${fLabel} earn ${(earn.rr * 100).toFixed(0)} cents per ${cLabel} dollar`) : '',
      fVal != null && cVal != null ? row('flag-red', 'Annual Wage Gap', absGap(fVal, cVal, '$')) : '',
      row('', 'All-Race Comparison', dynCmpStr(earn, '$', 0)),
      cite('Source: ACS 2020–2024 5-year estimates (Table B20017). Full/part-time workers 16+.'),
    ));
  }

  // -- WF-3: Workforce Representation Index -----------------------------------
  function runWF3() {
    const geo = toolGeo('wf3-geo');
    const emp = cv('economics.eeo1_share_all_employees');
    const firms = cv('economics.abs_employer_firms_share_race');
    if (!emp && !firms) { out('wf3', wrap(row('flag-gold', `${fLabel} Workforce Representation — ${geo}`, `Employment share and employer firm data not separately available for ${fLabel} in EEO-1/ABS`), row('', selectedGeoName() ? 'Nebraska statewide context' : 'NE Context', 'Black workers represent ~4.7% of NE population; underrepresentation in management documented in EEO-4 PUF 2023'), cite('Source: EEOC EEO-1 2023 (private sector, NE); ABS 2022 employer firms by race of owner.'))); return; }
    const fVal = emp ? getGroupValue(emp, focusRace) : null;
    const cVal = emp ? getGroupValue(emp, compareRace) : null;
    out('wf3', wrap(
      emp ? row('flag-red', `${fLabel} Private-Sector Employment Share — ${geo}`, fVal != null ? `${fmt(fVal)}%` : `${fbNo(`Employment share data not separately tabulated for ${fLabel} in EEO-1 NE`)}`) : '',
      emp && cVal != null ? row('', `${cLabel} Employment Share`, `${fmt(cVal)}%`) : '',
      emp ? row('', 'All-Race Employment Representation', dynCmpStr(emp)) : '',
      firms ? row('flag-red', `${fLabel} Employer Firm Share`, `${fmt(getGroupValue(firms, focusRace) ?? 0)}% of NE employer firms`) : '',
      cite('Source: EEOC EEO-1 2023 (private sector, NE); ABS 2022 employer firms by race of owner.'),
    ));
  }

  // -- WF-4: Economic Participation Barriers ---------------------------------
  function runWF4(outId = 'wf4') {
    const geo = toolGeo('wf4-geo');
    const snap = cv('acs5_2024.snap_households');
    const pov = cv('acs5_2024.poverty_rate');
    const earn = cv('acs5_2024.median_earnings_workers_16');
    if (!snap && !pov) { out(outId, wrap(row('flag-gold', `${fLabel} Economic Participation Barriers — ${geo}`, `${fbNo(`SNAP and poverty data not separately available for ${fLabel} in ACS 5-year NE`)}`), row('', fbList('Available NE ACS Data'), `Black poverty ${nv(POV_ID,'black')}% | Hispanic ${nv(POV_ID,'hispanic')}% | AIAN ${nv(POV_ID,'aian')}% | White ${nv(POV_ID,'white')}% | Asian ${nv(POV_ID,'asian')}% | NE Avg ${nv(POV_ID,'ne_state_avg')}%`), cite('Source: ACS 2020–2024 5-year estimates (B22005, B17001).'))); return; }
    out(outId, wrap(
      snap ? row('flag-red', `SNAP Household Rate — ${geo}`, dynCmpStr(snap)) : '',
      pov ? row('flag-red', 'Poverty Rate', dynCmpStr(pov)) : '',
      earn && earn.rr != null ? row('flag-red', 'Wage Parity Score', `${(earn.rr * 100).toFixed(0)}/100 — earnings ratio ${fmt(earn.rr, 2)}x`) : '',
      cite('Source: ACS 2020–2024 5-year estimates (B22005, B17001, B20017).'),
    ));
  }

  // -- WF-5: Workforce Development Needs Statement ----------------------------
  function runWF5(outId = 'wf5') {
    const place = placeName();
    const U = stmtUnemp();
    const earn = scopedCv(['acs5_2024.median_earnings_workers_16']);
    const snap = scopedCv(['acs5_2024.snap_households']);
    const unempVal = getGroupValue(U.c, focusRace);
    const earnVal = getGroupValue(earn.c, focusRace);
    const snapVal = getGroupValue(snap.c, focusRace);
    const unempRef = getGroupValue(U.c, compareRace);
    const earnRef = getGroupValue(earn.c, compareRace);
    const unempRatio = U.c?.rr != null ? `${fmt(U.c.rr, 2)}x` : null;
    const earnRatio = earn.c?.rr != null ? `${(earn.c.rr * 100).toFixed(0)} cents per ${cLabel} dollar` : null;
    const wfShown = unempVal != null || earnVal != null || snapVal != null;
    const wfGap = placeGap(U, true) || placeGap(earn, false);
    const statement = `In ${place}, the loaded workforce indicators for ${fLabel} residents are as follows. ` +
      (unempVal != null ? `The ${sw(U.scope)}${fLabel} unemployment rate stands at ${fmt(unempVal)}%` +
        (unempRef != null ? `, compared to ${fmt(unempRef)}% for ${cLabel} workers` : '') +
        (unempRatio ? ` — a ${unempRatio} disparity ratio` : '') + '. ' : '') +
      (earnVal != null ? `${sl(earn.scope)}Median annual earnings for ${fLabel} workers are ${fmtDollar(earnVal)}` +
        (earnRef != null ? `, versus ${fmtDollar(earnRef)} for ${cLabel} workers` : '') +
        (earnRatio ? ` (${fLabel} earn ${earnRatio})` : '') + '. ' : '') +
      (snapVal != null ? `${sl(snap.scope)}${fmt(snapVal)}% of ${fLabel} households receive SNAP benefits. ` : '') +
      (wfShown ? '' : stmtTail([{ label: 'unemployment rate', x: U }, { label: 'median earnings', x: earn }, { label: 'SNAP receipt', x: snap }]) ? '' : `No workforce value is published for ${fLabel} in ${place}. `) +
      stmtTail([{ label: 'unemployment rate', x: U }, { label: 'median earnings', x: earn }, { label: 'SNAP receipt', x: snap }]) +
      (wfGap ? `The gaps shown indicate a need for targeted workforce development investments including job training, apprenticeship pathways, wage equity interventions, and employer accountability measures to close employment gaps in ${place}. ` : '') +
      NEEDS_NOTE;
    out(outId, wrap(
      `<div class="az-needs-stmt" style="padding:12px;background:var(--g-bg-secondary,#f8f8f8);border-radius:6px;border-left:4px solid var(--color-ec,#1a73e8);line-height:1.6;font-size:0.88rem">${statement}</div>`,
      cite(`Source: ${U.name} (unemployment); ACS 2020–2024 (earnings, SNAP).`),
    ));
  }

  // -- SS-5: Social Services Needs Statement ----------------------------------
  // 2026-12-18: SS-5's tool-registry entry used to call runWF5() (Workforce
  // Development's needs-statement generator) -- there was never a dedicated
  // SS-5 function, so every selection generated unemployment/job-training/
  // apprenticeship text under the "Social Services Needs Statement" heading,
  // with no mention of poverty, food security, Medicaid, or housing -- the
  // SS domain's own stated scope. Modeled on HI-5's pattern (same 'ph' color
  // family as the other SS tools), using the same poverty/uninsured/SNAP/
  // rent-cost-burden indicators SS-1 through SS-4 already draw on.
  function runSS5(outId = 'ss5') {
    const place = placeName();
    const pov = scopedCv(['SS001', 'acs5_2024.poverty_rate', 'acs_poverty_rate']);
    const unins = scopedCv(['acs5_2024.uninsured']);
    const snap = scopedCv(['acs5_2024.snap_households', 'SS003']);
    const rent = scopedCv(['economics.acs_ne_rent_cost_burden_30plus_2023']);
    const povVal = getGroupValue(pov.c, focusRace);
    const povRef = getGroupValue(pov.c, compareRace);
    const uninsVal = getGroupValue(unins.c, focusRace);
    const snapVal = getGroupValue(snap.c, focusRace);
    const rentVal = getGroupValue(rent.c, focusRace);
    const povRatio = pov.c?.rr != null ? `${fmt(pov.c.rr, 2)}x` : null;
    const ssShown = povVal != null || uninsVal != null || snapVal != null || rentVal != null;
    const ssGap = placeGap(pov, true) || placeGap(unins, true);
    // the HP2030 poverty target is cited in the source line, not typed into the statement
    const statement = `In ${place}, the loaded social services indicators for ${fLabel} residents are as follows. ` +
      (povVal != null ? `The ${sw(pov.scope)}${fLabel} poverty rate stands at ${fmt(povVal)}%` +
        (povRef != null ? `, compared to ${fmt(povRef)}% for ${cLabel} residents` : '') +
        (povRatio ? ` — a ${povRatio} disparity ratio` : '') + '. ' : '') +
      (uninsVal != null ? `The ${sw(unins.scope)}${fLabel} uninsured rate is ${cmpPhrase(unins.c)}. ` : '') +
      (snapVal != null ? `${sl(snap.scope)}${fmt(snapVal)}% of ${fLabel} households receive SNAP benefits. ` : '') +
      (rentVal != null ? `${sl(rent.scope)}${fmt(rentVal)}% of ${fLabel} renter households are cost-burdened (spending 30%+ of income on rent). ` : '') +
      (ssShown ? '' : stmtTail([{ label: 'poverty rate', x: pov }, { label: 'uninsured rate', x: unins }, { label: 'SNAP receipt', x: snap }]) ? '' : `No social services value is published for ${fLabel} in ${place}. `) +
      stmtTail([{ label: 'poverty rate', x: pov }, { label: 'uninsured rate', x: unins }, { label: 'SNAP receipt', x: snap }]) +
      (ssGap ? `The gaps shown indicate a need for targeted social services investments — food assistance, health coverage outreach, housing stability programs, and culturally responsive case management — to close the equity gaps in ${place}. ` : '') +
      NEEDS_NOTE;
    out(outId, wrap(
      `<div class="az-needs-stmt" style="padding:12px;background:var(--g-bg-secondary,#f8f8f8);border-radius:6px;border-left:4px solid var(--color-ph,#7c3aed);line-height:1.6;font-size:0.88rem">${statement}</div>`,
      cite('Source: ACS 2020–2024 5-year estimates (B17001, B27020, B22005, B25070); HP2030 SDOH-01 (poverty rate target).'),
    ));
  }

  // -- Education domain run functions -----------------------------------------

  function runED1() {
    const bach = cv('acs5_2024.bachelor_s_or_higher_25') ?? cv('education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023');
    const hs = cv('education.acs_ne_less_than_hs_black_vs_white_nh_2023');
    // 2026-12-18: bach/hs/grad are all NE-statewide-only indicators (confirmed zero county/city
    // rows in the canonical data) -- this fallback fires for ANY focus race once a county/city
    // geography is selected, not specifically for races lacking data (verified live: even Black,
    // which has full data, hits this branch at a city geography). The old message ("not
    // separately available for ${fLabel}") wrongly implied a race-specific gap, then listed all
    // 7 named races as "available" directly below it -- self-contradictory for any of them. It
    // also showed 4-yr GRADUATION-rate numbers mislabeled as "Education Attainment" data (the
    // list even said "(4-yr graduation)" right next to a header about attainment). Reworded to
    // name the real cause (geography), and swapped in the real bachelor's-degree-attainment
    // numbers this tool is actually about.
    if (!bach && !hs) { out('ed1', wrap(row('flag-gold', `${fLabel} Education Attainment`, `Education attainment data is only available at the NE statewide level — not computed for the selected geography`), row('', "NE Statewide Bachelor's Degree or Higher (ACS 2020–2024)", statewideList('acs5_2024.bachelor_s_or_higher_25', ', ')), cite('Source: ACS 5-Year 2020–2024; NDE 2024–25.'))); return; }
    out('ed1', wrap(
      bach ? dynRaceRows(bach, "Bachelor's Degree or Higher") : '',
      hs ? dynRaceRows(hs, 'Less Than HS Diploma') : '',
      cite('ACS 5-Year 2020–2024'),
    ));
  }

  function runED2() {
    const grad = cv('education.nde_ne_graduation_rate_state_2024_2025') ?? cv('education.graduation_4yr_cohort_race');
    // 2026-12-18: same geography-only root cause as ED-1 (grad is NE-statewide-only) -- reworded
    // to name geography instead of implying a race-specific gap while listing that very race as
    // "available" in the same sentence.
    if (!grad) { out('ed2', wrap(row('flag-gold', `${fLabel} Graduation Rate Progress`, `Graduation rate data is only available at the NE statewide level — not computed for the selected geography`), row('', 'NE Statewide 4-Yr Graduation Rate (NDE 2024–25)', statewideList(GRAD_ID, ', ')), row('', 'HP2030 Target (AH-08)', '90% by 2030'), cite('Source: NDE 2024–25; ACS 5-Year 2020–2024.'))); return; }
    const focVal = getGroupValue(grad, focusRace);
    const target = 90;
    const gap = target - (focVal ?? 0);
    const ann = Math.max(0, gap) / 7;
    const rr = getDynRR(grad);
    out('ed2', wrap(
      row(rrClass(rr ?? 1, true), `Graduation Rate — ${fLabel}`, `${fmt(focVal)}%${rr != null ? ` | ${dispFlag(rr, true)}` : ''}`),
      hpEntry(GRAD_BM) ? row('', `HP2030 Target (${hpEntry(GRAD_BM)!.id})`, `${hpEntry(GRAD_BM)!.target}%${hpEntry(GRAD_BM)!.year ? ` by ${hpEntry(GRAD_BM)!.year}` : ''}`) : '',
      row(gap > 0 ? 'flag-gold' : 'flag-grn', 'Gap to Target', `${fmt(gap, 1)} pp | ${fmt(ann, 1)} pp/yr needed`),
      dynRaceRows(grad, 'Graduation Rate'),
      cite('NDE 2024–25; ACS 5-Year 2020–2024'),
    ));
  }

  function runED3() {
    const bach = cv('acs5_2024.bachelor_s_or_higher_25');
    const grad = cv('education.graduation_4yr_cohort_race');
    const broad = cv('infrastructure.acs_ne_broadband_subscription_2023');
    if (!bach && !grad && !broad) { out('ed3', wrap(row('flag-gold', `${fLabel} Education Access`, `${fbNo(`Education access data not separately available for ${fLabel} in ACS 5-year NE`)}`), row('', fbList('Available NE Broadband Data'), statewideList('acs5_2024.broadband_subscription')), cite('Source: ACS 5-Year 2020–2024; NDE 2024–25.'))); return; }
    out('ed3', wrap(
      grad ? dynRaceRows(grad, '4-Year Graduation Rate') : '',
      bach ? dynRaceRows(bach, "Bachelor's Degree or Higher") : '',
      broad ? dynRaceRows(broad, 'Broadband Access') : '',
      cite('ACS 5-Year 2020–2024; NDE 2024–25'),
    ));
  }

  function runED4() {
    // School discipline only. The card used to fall back to the less-than-high-school rate and to append the bachelor's-degree rows
    // of ED-1 under a "School Discipline" title (live re-test B-07).
    const disc = cv('education.students_disciplined_pct_race');
    if (!disc) { out('ed4', wrap(row('flag-gold', `${fLabel} School Discipline`, `School discipline data is only available at the NE statewide level — not available for ${fLabel} in the selected geography`), cite('Source: NDE School Discipline 2025.'))); return; }
    out('ed4', wrap(
      dynRaceRows(disc, 'School Discipline Rate'),
      cite('NDE School Discipline 2025'),
    ));
  }

  function runED5() {
    const place = placeName();
    const B = scopedCv(['acs5_2024.bachelor_s_or_higher_25']);
    const G = scopedCv(['education.graduation_4yr_cohort_race']);
    const P = scopedCv(['acs5_2024.poverty_rate']);
    const focBach = getGroupValue(B.c, focusRace);
    const focGrad = getGroupValue(G.c, focusRace);
    const focPov = getGroupValue(P.c, focusRace);
    const edGap = placeGap(B, false) || placeGap(G, false) || placeGap(P, true);
    const body = `In ${place}, the loaded education values for ${fLabel} residents are as follows. ` +
      (focBach != null ? `The ${sw(B.scope)}${fLabel} bachelor's degree attainment (adults 25+) is ${cmpPhrase(B.c)}. ` : '') +
      (focGrad != null ? `The ${sw(G.scope)}four-year graduation rate for ${fLabel} students is ${cmpPhrase(G.c)}. ` : '') +
      (focPov != null ? `The ${sw(P.scope)}${fLabel} poverty rate is ${cmpPhrase(P.c)}. ` : '') +
      (focBach != null || focGrad != null || focPov != null ? '' : stmtTail([{ label: "bachelor's degree attainment", x: B }, { label: 'graduation rate', x: G }, { label: 'poverty rate', x: P }]) ? '' : `No education value is published for ${fLabel} in ${place}. `) +
      stmtTail([{ label: "bachelor's degree attainment", x: B }, { label: 'graduation rate', x: G }, { label: 'poverty rate', x: P }]) +
      (edGap ? `The gaps shown indicate a need for investments in early childhood education, K-12 support systems, and post-secondary access in ${place}. ` : '') +
      NEEDS_NOTE;
    out('ed5', wrap(
      `<div class="az-narr"><strong>Education Needs Statement — ${fLabel}</strong><br>${body}</div>`,
      cite('ACS 5-Year 2020–2024; NDE 2024–25'),
    ));
  }

  // -- Child/Family Welfare domain run functions --------------------------------

  function runCFW1() {
    const pov = cv('acs5_2024.poverty_rate');
    const unins = cv('acs5_2024.uninsured');
    if (!pov && !unins) { out('cfw1', wrap(row('flag-gold', `${fLabel} Child/Family Welfare`, selectedGeoName() ? `Poverty and uninsured rates are not published for ${fLabel} in ${selectedGeoName()}` : `${fbNo(`Child welfare data not separately available for ${fLabel} in ACS 5-year NE`)}`), row('', selectedGeoName() ? 'Nebraska statewide poverty, for reference' : 'Available NE Poverty Data', `Black ${nv(POV_ID,'black')}% | Hispanic ${nv(POV_ID,'hispanic')}% | AIAN ${nv(POV_ID,'aian')}% | White ${nv(POV_ID,'white')}% | Asian ${nv(POV_ID,'asian')}% | NE Avg ${nv(POV_ID,'ne_state_avg')}%`), row('', selectedGeoName() ? 'Nebraska statewide uninsured, for reference' : 'Available NE Uninsured Data', `Black ${nv(UNI_ID,'black')}% | Hispanic ${nv(UNI_ID,'hispanic')}% | AIAN ${nv(UNI_ID,'aian')}% | White ${nv(UNI_ID,'white')}% | Asian ${nv(UNI_ID,'asian')}%`), cite('Source: ACS 5-Year 2020–2024.'))); return; }
    out('cfw1', wrap(
      pov ? dynRaceRows(pov, 'Poverty Rate') : '',
      unins ? dynRaceRows(unins, 'Uninsured Rate') : '',
      cite('ACS 5-Year 2020–2024'),
    ));
  }

  function runCFW2() {
    // Single parent: the atlas carries female-headed households with no spouse present (ACS), not total single-parent households.
    // The old card fell back to the POVERTY rate when that was missing, so its "single parent" rows repeated CFW-1 (live-test D-04).
    const sing = cv('acs5_2024.female_householder_no_spouse_households');
    // Homelessness: HUD PIT rate per 100,000 people (Black and White only) and the representation ratio (all groups).
    const homRate = cv('health.hud_pit_ne_black_homelessness_rate');
    const homRep = cv('housing.pit_overall_homeless_representation_ratio');
    const homRepVal = homRep ? getGroupValue(homRep, focusRace) : null;
    if (!sing && !homRate && homRepVal == null) { out('cfw2', wrap(row('flag-gold', `${fLabel} Family Structure`, `${fbNo(`Female-headed household and homelessness data are not available for ${fLabel} in this tool`)}.`), cite('Source: ACS 5-Year; HUD PIT 2024.'))); return; }
    out('cfw2', wrap(
      sing ? dynRaceRows(sing, 'Female-Headed Households') : row('flag-gold', 'Female-Headed Households', `${fbNo(`Not available for ${fLabel} in this tool`)}.`),
      homRate && getGroupValue(homRate, focusRace) != null ? dynRaceRows(homRate, 'Homelessness Rate', ' per 100K', 1) : row('flag-gold', 'Homelessness Rate (per 100,000 people)', `HUD PIT rates per 100,000 are available for Black and White Nebraskans only; not for ${fLabel}.`),
      homRepVal != null ? row(rrClass(homRepVal, false), `Homeless Representation Ratio — ${fLabel}`, `${fmt(homRepVal, 2)}x its population share — ${dispFlag(homRepVal, false)}`) : '',
      cite('ACS 5-Year 2020–2024 (female-headed households with no spouse present, % of households); HUD PIT Count 2024 (rates per 100,000 persons in the group; representation = share of homeless ÷ share of population)'),
    ));
  }

  function runCFW3() {
    const place = placeName();
    const P = scopedCv(['acs5_2024.poverty_rate']);
    const U = scopedCv(['acs5_2024.uninsured']);
    const focPov = getGroupValue(P.c, focusRace);
    const focUnins = getGroupValue(U.c, focusRace);
    const cfwGap = placeGap(P, true) || placeGap(U, true);
    const body = `In ${place}, the loaded values for ${fLabel} children and families are as follows. ` +
      (focPov != null ? `The ${sw(P.scope)}${fLabel} poverty rate is ${cmpPhrase(P.c)}. ` : '') +
      (focUnins != null ? `The ${sw(U.scope)}${fLabel} uninsured rate is ${cmpPhrase(U.c)}. ` : '') +
      (focPov != null || focUnins != null ? '' : stmtTail([{ label: 'poverty rate', x: P }, { label: 'uninsured rate', x: U }]) ? '' : `No child and family welfare value is published for ${fLabel} in ${place}. `) +
      stmtTail([{ label: 'poverty rate', x: P }, { label: 'uninsured rate', x: U }]) +
      (cfwGap ? `The gaps shown indicate a need for family stabilization, child care subsidies, early intervention programs, and culturally responsive services in ${place}. ` : '') +
      NEEDS_NOTE;
    out('cfw3', wrap(
      `<div class="az-narr"><strong>Child &amp; Family Welfare Needs Statement — ${fLabel}</strong><br>${body}</div>`,
      cite('ACS 5-Year 2020–2024'),
    ));
  }

  function runCFW4() {
    // Housing stability only: poverty and uninsured rates are the Child Poverty & Coverage Gap card (CFW-1); this card used to repeat them
    const cost = cv('economics.acs_ne_rent_cost_burden_30plus_2023');
    const ownCost = cv('economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023');
    const evict = cv('economics.evictionlab_ne_filing_rate');
    const hown = hownSeries();
    if (!cost && !ownCost && !evict && !hown) { out('cfw4', wrap(row('flag-gold', `${fLabel} Family Housing Stability`, `Housing cost burden, eviction filing and homeownership data are not available for ${fLabel} in this tool.`), cite('Source: ACS 5-Year; Eviction Lab.'))); return; }
    out('cfw4', wrap(
      cost ? dynRaceRows(cost, 'Renter Housing Cost Burden (30%+ of income)') : '',
      ownCost ? dynRaceRows(ownCost, 'Owner Housing Cost Burden (30%+ of income, with mortgage)') : '',
      evict ? dynRaceRows(evict, 'Eviction Filing Rate') : '',
      hown ? dynRaceRows(hown, `Homeownership Rate (${hown.vintage})`) : '',
      cite('ACS 5-Year (B25070, B25091, B25003); Eviction Lab. Poverty and uninsured rates are on the Child Poverty & Coverage Gap card.'),
    ));
  }

  function runCFW5() {
    const grad = cv('education.graduation_4yr_cohort_race');
    const pov = cv('acs5_2024.poverty_rate');
    const bach = cv('acs5_2024.bachelor_s_or_higher_25');
    if (!grad && !pov && !bach) { out('cfw5', wrap(row('flag-gold', `${fLabel} Geographic Child/Family Welfare`, `${fbNo(`Graduation, poverty, and bachelor's degree data not separately available for ${fLabel} in ACS 5-year NE`)}`), row('', fbList('Available NE Data'), `Poverty — Black ${nv(POV_ID,'black')}% | Hispanic ${nv(POV_ID,'hispanic')}% | White ${nv(POV_ID,'white')}%`), cite('Source: ACS 5-Year 2020–2024; NDE 2024–25.'))); return; }
    out('cfw5', wrap(
      grad ? dynRaceRows(grad, 'Graduation Rate') : '',
      pov ? dynRaceRows(pov, 'Poverty Rate') : '',
      bach ? dynRaceRows(bach, "Bachelor's Degree or Higher") : '',
      cite('ACS 5-Year 2020–2024; NDE 2024–25'),
    ));
  }

  /** Error text for a tool's ZIP input (empty when fine). Shown, and announced through aria-invalid / aria-describedby, once the tool has been run. */
  function zipError(toolId: 'up4' | 'cl3'): string {
    if (outputs[toolId] === undefined) return '';
    const zip = inp(`${toolId}-zip`, '68104').trim();
    if (!/^\d{5}$/.test(zip)) return 'Enter a 5-digit Nebraska ZIP code, for example 68104.';
    if (toolId === 'up4' && !((zctaGaps[zip] ?? 0) > 0)) return `No Black population concentration estimate for ZIP ${zip}. Enter a Nebraska ZIP code that has data.`;
    return '';
  }

  // -- Tool definitions -------------------------------------------------------

  type ToolDef = {
    id: string; domain: string; badge: string; color: string;
    title: string; desc: string; onRun: () => void;
    inputs: React.ReactNode;
  };

  const domainLabel = (d: string) => CANONICAL_DOMAIN_LABELS[d] ?? d;

  const TOOLS: ToolDef[] = [
    { id:'ph1', domain:'health', badge:'PH-1', color:'ph', title:'Premature Death Gap Calculator', desc:'Compute years of potential life lost (YPLL) by race from CHR 2025 vs HP2030 benchmark.', onRun:runPH1,
      inputs: <AzField label="County"><select value={inp('ph1-county','Nebraska statewide')} onChange={e=>{setInp('ph1-county',e.target.value);const c=ALL_COUNTIES.find(x=>x.name.replace(' County','')===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=>{const v=c.name.replace(' County','');return <option key={v} value={v}>{c.display}</option>;})}</select></AzField> },
    { id:'ph2', domain:'health', badge:'PH-2', color:'ph', title:'Health Disparity Screener', desc:'Compare rates across racial and ethnic groups for any health indicator.', onRun:runPH2,
      inputs: <IndicatorVariantPicker label="Indicator" items={PICKER_INDICATORS.filter(ind=>ind.domain==='health'&&(!indSearch||ind.label.toLowerCase().includes(indSearch.toLowerCase())||ind.id.toLowerCase().includes(indSearch.toLowerCase())))} value={inp('ph2-ind','acs5_2024.uninsured')} onChange={id=>setInp('ph2-ind',id)} search={{value:indSearch,onChange:setIndSearch,ariaLabel:'Search health indicators',placeholder:'Search health indicators…'}} /> },
    { id:'ph3', domain:'health', badge:'PH-3', color:'ph', title:'Uninsured Rate Access Panel', desc:'Statewide uninsurance and Medicaid enrollment analysis by race and ethnicity.', onRun:() => runPH3(), inputs:null },
    { id:'ph4', domain:'health', badge:'PH-4', color:'ph', title:'Mental Health Resource Gap', desc:'HPSA shortage areas combined with uninsurance as access barriers.', onRun:runPH4,
      inputs: <AzField label="County"><select value={inp('ph4-county','Nebraska statewide')} onChange={e=>{setInp('ph4-county',e.target.value);const c=ALL_COUNTIES.find(x=>x.name.replace(' County','')===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=>{const v=c.name.replace(' County','');return <option key={v} value={v}>{c.display}</option>;})}</select></AzField> },
    { id:'ph5', domain:'health', badge:'PH-5', color:'ph', title:'Environmental Burden Index', desc:'Food access desert exposure and poverty concentration by race.', onRun:() => runPH5(), inputs:null },
    { id:'hi1', domain:'health_insurance', badge:'HI-1', color:'ph', title:'Uninsured Rate Gap Analyzer', desc:'Uninsured rate by race with disparity ratio, absolute gap, and HP2030 benchmark comparison.', onRun:runHI1, inputs:null },
    { id:'hi2', domain:'health_insurance', badge:'HI-2', color:'ph', title:'Insurance Disparity Screener', desc:'Compare health insurance coverage indicators across racial and ethnic groups.', onRun:runHI2,
      inputs: <IndicatorVariantPicker label="Indicator" items={PICKER_INDICATORS.filter(ind=>!indSearch||ind.label.toLowerCase().includes(indSearch.toLowerCase())||ind.id.toLowerCase().includes(indSearch.toLowerCase()))} value={inp('hi2-ind','acs5_2024.uninsured')} onChange={id=>setInp('hi2-ind',id)} search={{value:indSearch,onChange:setIndSearch,ariaLabel:'Search indicators',placeholder:'Search indicators…'}} /> },
    { id:'hi3', domain:'health_insurance', badge:'HI-3', color:'ph', title:'Medicaid/CHIP Enrollment Profile', desc:'KFF Medicaid enrollment data by race with HP2030 benchmark comparison.', onRun:runHI3, inputs:null },
    { id:'hi4', domain:'health_insurance', badge:'HI-4', color:'ph', title:'Insurance Coverage Barriers', desc:'Combined uninsured rate and cost-barrier-to-care analysis by race.', onRun:runHI4, inputs:null },
    { id:'hi5', domain:'health_insurance', badge:'HI-5', color:'ph', title:'Health Insurance Needs Statement', desc:'Auto-generate a data-driven health insurance needs statement for grant applications.', onRun:runHI5, inputs:null },
    { id:'up1', domain:'urban', badge:'UP-1', color:'urban', title:'Segregation Index', desc:'HOLC redlining zones and residential dissimilarity in Nebraska cities.', onRun:runUP1,
      inputs: <AzField label="Geography"><select value={inp('up1-geo','City:Omaha')} onChange={e=>setInp('up1-geo',e.target.value)}>{[...GEO_OPTIONS.state.map(s=><option key={s.id} value={s.id}>{s.display}</option>),...GEO_OPTIONS.cities.map(c=><option key={c.id} value={c.id}>{c.display}</option>)]}</select></AzField> },
    { id:'up2', domain:'urban', badge:'UP-2', color:'urban', title:'Transit Equity Analyzer', desc:'Public transit dependency gap by race and ethnicity.', onRun:runUP2, inputs:null },
    { id:'up3', domain:'urban', badge:'UP-3', color:'urban', title:'Housing Instability & Environmental Burden', desc:'Homelessness representation and poverty by race, used as proxies for environmental burden. Park and green-space access data are not yet in the atlas.', onRun:runUP3, inputs:null },
    { id:'up4', domain:'urban', badge:'UP-4', color:'urban', title:'ZIP Context: Housing Costs, Lending and Black Population Concentration', desc:'Nebraska statewide housing cost, mortgage denial and ALICE figures, plus the ZIP\u2019s own Black population concentration and Black vs White gap where published.', onRun:runUP4,
      inputs: <AzField label="ZIP Code"><input type="text" inputMode="numeric" value={inp('up4-zip','68104')} onChange={e=>setInp('up4-zip',e.target.value)} style={{width:'90px'}} maxLength={5} aria-invalid={zipError('up4') ? true : undefined} aria-describedby={zipError('up4') ? 'up4-zip-error' : undefined} />{zipError('up4') ? <span id="up4-zip-error" role="alert" style={{display:'block',marginTop:'4px',fontSize:'11px',color:'#b50909'}}>{zipError('up4')}</span> : null}</AzField> },
    { id:'up5', domain:'urban', badge:'UP-5', color:'urban', title:'Infrastructure Investment Gap', desc:'Plumbing deficiencies, pre-1940 housing, and cost burden disparities.', onRun:runUP5, inputs:null },
    { id:'cp1', domain:'construction', badge:'CP-1', color:'cp', title:'Minority Contractor Finder', desc:'Black employer firm supply and government contracting representation.', onRun:runCP1,
      inputs: <AzField label="County"><select value={inp('cp1-county','Nebraska statewide')} onChange={e=>{setInp('cp1-county',e.target.value);const c=ALL_COUNTIES.find(x=>x.name.replace(' County','')===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=>{const v=c.name.replace(' County','');return <option key={v} value={v}>{c.display}</option>;})}</select></AzField> },
    { id:'cp2', domain:'construction', badge:'CP-2', color:'cp', title:'DBE Goal Calculator', desc:'Recommended DBE participation goal based on project value and market share.', onRun:runCP2,
      inputs: <AzField label="Project Amount ($)"><input type="text" value={inp('cp2-amt','5000000')} onChange={e=>setInp('cp2-amt',e.target.value)} style={{width:'120px'}} /></AzField> },
    { id:'cp3', domain:'construction', badge:'CP-3', color:'cp', title:'Prevailing Wage Checker', desc:'Wage access disparities and housing wage gap for NE workers.', onRun:runCP3, inputs:null },
    { id:'cp4', domain:'construction', badge:'CP-4', color:'cp', title:'Section 3 Workforce Requirements', desc:'HUD Section 3 trigger analysis and local hire requirement calculation.', onRun:runCP4,
      inputs: <AzField label="Project Amount ($)"><input type="text" value={inp('cp4-amt','500000')} onChange={e=>setInp('cp4-amt',e.target.value)} style={{width:'120px'}} /></AzField> },
    { id:'cp5', domain:'construction', badge:'CP-5', color:'cp', title:'Community Benefit Tracker', desc:'Project baseline metrics: poverty, income gap, living wage deficit.', onRun:runCP5, inputs:null },
    { id:'bb1', domain:'infrastructure', badge:'BB-1', color:'cp', title:'Broadband Access Equity', desc:'Broadband subscription rates by race — digital divide analysis across Nebraska.', onRun:runBB1, inputs:null },
    { id:'tr1', domain:'infrastructure', badge:'TR-1', color:'cp', title:'Public Transit Access Equity', desc:'Public transit commute rates by race — transportation access disparity analysis.', onRun:runTR1, inputs:null },
    { id:'ec1', domain:'economics', badge:'EC-1', color:'ec', title:'Income Inequality Decomposition', desc:'Income and poverty gap by race with per capita breakdown.', onRun:() => runEC1(),
      inputs: <AzField label="Geography"><select value={inp('ec1-geo','Nebraska statewide')} onChange={e=>{setInp('ec1-geo',e.target.value);const c=ALL_COUNTIES.find(x=>x.name===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></AzField> },
    { id:'ec2', domain:'economics', badge:'EC-2', color:'ec', title:'Labor Market Discrimination Index', desc:'Unemployment ratio and occupational concentration — structural barriers.', onRun:runEC2,
      inputs: <AzField label="Geography"><select value={inp('ec2-geo','Nebraska statewide')} onChange={e=>{setInp('ec2-geo',e.target.value);const c=ALL_COUNTIES.find(x=>x.name===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></AzField> },
    { id:'ec3', domain:'economics', badge:'EC-3', color:'ec', title:'Business Formation Gap', desc:'Minority-owned firms, SBA loan data, and capital access denial rates.', onRun:runEC3,
      inputs: <AzField label="Geography"><select value={inp('ec3-geo','Nebraska statewide')} onChange={e=>{setInp('ec3-geo',e.target.value);const c=ALL_COUNTIES.find(x=>x.name===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></AzField> },
    { id:'ec4', domain:'economics', badge:'EC-4', color:'ec', title:'Credit Access Disparity (HMDA)', desc:'Mortgage denial rate by year and race across all racial and ethnic groups.', onRun:runEC4,
      inputs: <><AzField label="Geography"><select value={inp('ec4-geo','Nebraska statewide')} onChange={e=>{setInp('ec4-geo',e.target.value);const c=ALL_COUNTIES.find(x=>x.name===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></AzField><AzField label="Year"><select value={String(selectedYear)} onChange={e=>setSelectedYear(Number(e.target.value))}>{[...availableYears].sort((a,b)=>b-a).map(y=><option key={y} value={String(y)}>{y}</option>)}</select></AzField></> },
    { id:'ec5', domain:'economics', badge:'EC-5', color:'ec', title:'Economic Mobility Predictor', desc:'Composite mobility score: income + homeownership + education + employment.', onRun:runEC5,
      inputs: <AzField label="Geography"><select value={inp('ec5-geo','Nebraska statewide')} onChange={e=>{setInp('ec5-geo',e.target.value);const c=ALL_COUNTIES.find(x=>x.name===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></AzField> },
    { id:'gw1', domain:'grants', badge:'GW-1', color:'gw', title:'Needs Statement Generator', desc:'Auto-generate a data-driven needs statement by program area.', onRun:runGW1,
      inputs: <><AzField label="Program Area"><select value={inp('gw1-area','Health')} onChange={e=>setInp('gw1-area',e.target.value)}>{(supplementalData as unknown as {gw1ProgramAreas:string[]}).gw1ProgramAreas?.map(a=><option key={a} value={a}>{a}</option>)}</select></AzField><AzField label="Geography (set by the selector above)"><input type="text" value={selectedGeoName() ?? 'Nebraska statewide'} readOnly aria-readonly="true" style={{width:'160px'}} /></AzField></> },
    { id:'gw2', domain:'grants', badge:'GW-2', color:'gw', title:'Target Population Data Pull', desc:'Pull top 8 disparity indicators for a domain — ready to paste.', onRun:runGW2,
      inputs: <AzField label="Domain"><select value={inp('gw2-domain','economics')} onChange={e=>setInp('gw2-domain',e.target.value)}>{CANONICAL_DOMAINS.map(d=><option key={d} value={d}>{guardDomainLabel(d)}</option>)}</select></AzField> },
    { id:'gw3', domain:'grants', badge:'GW-3', color:'gw', title:'Comparable Outcomes Database', desc:'Evidence from comparable programs for outcome-based grant writing.', onRun:runGW3,
      inputs: <AzField label="Program Type"><select value={inp('gw3-type','Workforce Development')} onChange={e=>setInp('gw3-type',e.target.value)}>{(supplementalData as unknown as {gw3ProgramTypes:{value:string;label:string}[]}).gw3ProgramTypes?.map(t=><option key={t.value} value={t.value}>{t.label}</option>)}</select></AzField> },
    { id:'gw4', domain:'grants', badge:'GW-4', color:'gw', title:'Budget Justification Builder', desc:'Cost benchmarks and wage data for HUD/ED/HRSA grant budgets.', onRun:runGW4,
      inputs: <AzField label="Program Type"><select value={inp('gw4-type','Workforce Development')} onChange={e=>setInp('gw4-type',e.target.value)}>{(supplementalData as unknown as {gw4ProgramTypes:{value:string;label:string}[]}).gw4ProgramTypes?.map(t=><option key={t.value} value={t.value}>{t.label}</option>)}</select></AzField> },
    { id:'gw5', domain:'grants', badge:'GW-5', color:'gw', title:'Logic Model Validator', desc:'Validate a program goal against equity baselines and logic model structure.', onRun:runGW5,
      inputs: <AzField label="Program Goal"><input type="text" value={inp('gw5-goal','')} onChange={e=>setInp('gw5-goal',e.target.value)} placeholder="e.g. Increase Black homeownership by 10pp" style={{width:'260px'}} /></AzField> },
    { id:'cl1', domain:'legal', badge:'CL-1', color:'cl', title:'Disparate Impact Calculator', desc:'Four-fifths (80%) rule from applicant and selection counts you enter; representation checks for juvenile justice and housing.', onRun:runCL1,
      inputs: <><AzField label="Area"><select value={inp('cl1-type','Employment')} onChange={e=>setInp('cl1-type',e.target.value)}>{(supplementalData as unknown as {cl1Areas:{value:string;label:string}[]}).cl1Areas?.map(a=><option key={a.value} value={a.value}>{a.label}</option>)}</select></AzField>{inp('cl1-type','Employment')==='Employment' && <>{([['cl1-fa',`${fLabel} applicants`],['cl1-fs',`${fLabel} selected (hired or promoted)`],['cl1-ca',`${cLabel} applicants`],['cl1-cs',`${cLabel} selected (hired or promoted)`]] as const).map(([k,l])=><AzField key={k} label={l}><input type="number" inputMode="numeric" min="0" step="1" value={inp(k,'')} onChange={e=>setInp(k,e.target.value)} style={{width:'110px'}} /></AzField>)}</>}</> },
    { id:'cl2', domain:'legal', badge:'CL-2', color:'cl', title:'Discrimination Evidence Compiler', desc:'NEOC charges, JJ petitions, HMDA, and traffic stop data for legal briefs.', onRun:runCL2,
      inputs: <AzField label="Evidence Type"><select value={inp('cl2-type','All')} onChange={e=>setInp('cl2-type',e.target.value)}>{(supplementalData as unknown as {cl2EvidenceTypes:{value:string;label:string}[]}).cl2EvidenceTypes?.map(t=><option key={t.value} value={t.value}>{t.label}</option>)}</select></AzField> },
    { id:'cl3', domain:'legal', badge:'CL-3', color:'cl', title:'Fair Housing Violation Screener', desc:'FHA protected-class indicators: homeownership, denial rates, HOLC, ALICE.', onRun:runCL3,
      inputs: <AzField label="ZIP Code"><input type="text" inputMode="numeric" value={inp('cl3-zip','68104')} onChange={e=>setInp('cl3-zip',e.target.value)} style={{width:'80px'}} maxLength={5} aria-invalid={zipError('cl3') ? true : undefined} aria-describedby={zipError('cl3') ? 'cl3-zip-error' : undefined} />{zipError('cl3') ? <span id="cl3-zip-error" role="alert" style={{display:'block',marginTop:'4px',fontSize:'11px',color:'#b50909'}}>{zipError('cl3')}</span> : null}</AzField> },
    { id:'cl4', domain:'legal', badge:'CL-4', color:'cl', title:'Title VI Compliance Checker', desc:'Title VI documentation requirements by program type.', onRun:runCL4,
      inputs: <AzField label="Program Type"><select value={inp('cl4-prog','Community Development')} onChange={e=>setInp('cl4-prog',e.target.value)}>{(supplementalData as unknown as {cl4ProgramTypes:string[]}).cl4ProgramTypes?.map(t=><option key={t} value={t}>{t}</option>)}</select></AzField> },
    { id:'cl5', domain:'legal', badge:'CL-5', color:'cl', title:'Pattern & Practice Documenter', desc:'Longitudinal evidence tables for pattern-or-practice discrimination cases.', onRun:runCL5,
      inputs: <AzField label="Discrimination Type"><select value={inp('cl5-type','Employment Discrimination')} onChange={e=>setInp('cl5-type',e.target.value)}>{(supplementalData as unknown as {cl5DiscriminationTypes:{value:string;label:string}[]}).cl5DiscriminationTypes?.map(t=><option key={t.value} value={t.value}>{t.label}</option>)}</select></AzField> },
    { id:'cj1', domain:'criminal_justice', badge:'CJ-1', color:'cl', title:'Juvenile Justice Disparity Calculator', desc:'Juvenile placement share by race and disproportionate minority contact (DMC) analysis.', onRun:runCJ1, inputs:null },
    { id:'cj2', domain:'criminal_justice', badge:'CJ-2', color:'cl', title:'Incarceration Rate Gap', desc:'Jail booking share and Vera Institute incarceration rate ratio by race.', onRun:runCJ2, inputs:null },
    { id:'cj3', domain:'criminal_justice', badge:'CJ-3', color:'cl', title:'Crime Victim & Arrest Profile', desc:'NIBRS crime victim, known offender, and arrestee shares by race for Nebraska.', onRun:runCJ3, inputs:null },
    { id:'cj4', domain:'criminal_justice', badge:'CJ-4', color:'cl', title:'Traffic Stop Disparity Index', desc:'Nebraska traffic stop disparity index by race — 2016–2020 NCC data.', onRun:runCJ4, inputs:null },
    { id:'cj5', domain:'criminal_justice', badge:'CJ-5', color:'cl', title:'Criminal Justice Needs Statement', desc:'Auto-generate a data-driven criminal justice needs statement for grant applications or program design.', onRun:runCJ5, inputs:null },
    { id:'fc1', domain:'forecasting', badge:'FC-1', color:'ec', title:'Poverty Rate 2030 Target Gap', desc:`${hpLabel(POV_BM, 'Poverty rate')} — gap and annual reduction needed.`, onRun:runFC1, inputs:null },
    { id:'fc2', domain:'forecasting', badge:'FC-2', color:'ec', title:'Uninsured Rate Progress', desc:`${hpLabel(INS_BM, 'Uninsured rate')} — progress and trajectory.`, onRun:runFC2, inputs:null },
    { id:'fc3', domain:'forecasting', badge:'FC-3', color:'ec', title:'Graduation Rate Progress', desc:`${hpLabel(GRAD_BM, 'Graduation rate')} — gap and annual increase needed.`, onRun:runFC3, inputs:null },
    { id:'fc4', domain:'forecasting', badge:'FC-4', color:'ec', title:'Incarceration Parity Goal', desc:'Jail rate ratio by race vs HP2030 parity target — gap and reduction required.', onRun:runFC4, inputs:null },
    { id:'fc5', domain:'forecasting', badge:'FC-5', color:'ec', title:'HP2030 Multi-Metric Scorecard', desc:'Cross-domain scorecard: on-track vs off-track status for all HP2030 benchmark indicators.', onRun:runFC5, inputs:null },
    { id:'gs1', domain:'geographic_spatial', badge:'GS-1', color:'ph', title:'Geographic Equity Profile', desc:'Poverty, income, unemployment, and uninsured rate by race for selected county or city.', onRun:runGS1, inputs:null },
    { id:'gs2', domain:'geographic_spatial', badge:'GS-2', color:'ph', title:'Housing & Economic Spatial Analysis', desc:'Homeownership, cost burden, mortgage denial, and eviction rates by race and location.', onRun:runGS2, inputs:null },
    { id:'gs3', domain:'geographic_spatial', badge:'GS-3', color:'ph', title:'Education Access by Location', desc:'Graduation rate, degree attainment, and broadband access by race for selected geography.', onRun:runGS3, inputs:null },
    { id:'gs4', domain:'geographic_spatial', badge:'GS-4', color:'ph', title:'Regional Health Access', desc:'Uninsured rate, food desert exposure, homelessness, and mortality by race and location.', onRun:runGS4, inputs:null },
    { id:'gs5', domain:'geographic_spatial', badge:'GS-5', color:'ph', title:'Geographic Needs Statement', desc:'Auto-generate a place-based equity needs statement for selected county or city.', onRun:runGS5, inputs:null },
    { id:'dm1', domain:'demographics', badge:'DM-1', color:'ph', title:'Racial Population Profile', desc:'Population size, growth, geographic concentration, income, and poverty overview for selected racial group.', onRun:runDM1, inputs:null },
    { id:'dm2', domain:'demographics', badge:'DM-2', color:'ph', title:'Age & Household Structure', desc:'Median age, female-headed household share, poverty rate (all ages) and homeownership gap for the selected racial group.', onRun:runDM2, inputs:null },
    { id:'dm3', domain:'demographics', badge:'DM-3', color:'ph', title:'Educational Attainment by Race', desc:'ACT scores, degree attainment, high school diploma rates, and broadband access by race.', onRun:runDM3, inputs:null },
    { id:'dm4', domain:'demographics', badge:'DM-4', color:'ph', title:'Nativity & Immigration Profile', desc:'Foreign-born population, refugee resettlement, language access, and documentation status impacts.', onRun:runDM4, inputs:null },
    { id:'dm5', domain:'demographics', badge:'DM-5', color:'ph', title:'Demographics Needs Statement', desc:'Auto-generate a data-driven demographics needs statement for grant applications or program design.', onRun:runDM5, inputs:null },
    { id:'rei1', domain:'demographics', badge:'DM-6', color:'ph', title:'Racial Equity Index Scorecard', desc:'Overall REI score (0–100), domain scores, and race-specific equity scores from the Nebraska Equity Atlas REI methodology.', onRun:runREI1, inputs:null },
    { id:'cv1', domain:'civic', badge:'CV-1', color:'ec', title:'Voter Registration & Turnout Gap', desc:'Voter registration rates, turnout by election cycle, and early voting access by race.', onRun:runCV1, inputs:null },
    { id:'cv2', domain:'civic', badge:'CV-2', color:'ec', title:'Political Representation Gap', desc:'Black elected and appointed officials at state, county, and municipal levels vs population share.', onRun:runCV2, inputs:null },
    { id:'cv3', domain:'civic', badge:'CV-3', color:'ec', title:'Civic Participation Index', desc:'Composite civic participation score: voting, associations, public hearings, digital access.', onRun:runCV3, inputs:null },
    { id:'cv4', domain:'civic', badge:'CV-4', color:'ec', title:'Civic Infrastructure Assessment', desc:'Black-led nonprofits, Black business associations, civic deserts, and foundation funding gaps.', onRun:runCV4, inputs:null },
    { id:'cv5', domain:'civic', badge:'CV-5', color:'ec', title:'Civic Engagement Needs Statement', desc:'Auto-generate a data-driven civic engagement needs statement for grant applications or advocacy.', onRun:runCV5, inputs:null },
    { id:'wf1', domain:'workforce_development', badge:'WF-1', color:'ec', title:'Unemployment Gap Analyzer', desc:'Unemployment rate and disparity ratio by race — structural employment barriers.', onRun:runWF1,
      inputs: <AzField label="Geography"><select value={inp('wf1-geo','Nebraska statewide')} onChange={e=>{setInp('wf1-geo',e.target.value);const c=ALL_COUNTIES.find(x=>x.name===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></AzField> },
    { id:'wf2', domain:'workforce_development', badge:'WF-2', color:'ec', title:'Wage Equity Index', desc:'Median earnings by race, earnings ratio, and annual wage gap across all racial and ethnic groups.', onRun:runWF2,
      inputs: <AzField label="Geography"><select value={inp('wf2-geo','Nebraska statewide')} onChange={e=>{setInp('wf2-geo',e.target.value);const c=ALL_COUNTIES.find(x=>x.name===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></AzField> },
    { id:'wf3', domain:'workforce_development', badge:'WF-3', color:'ec', title:'Workforce Representation Index', desc:'Private-sector employment share and employer firm ownership rates by race.', onRun:runWF3,
      inputs: <AzField label="Geography"><select value={inp('wf3-geo','Nebraska statewide')} onChange={e=>{setInp('wf3-geo',e.target.value);const c=ALL_COUNTIES.find(x=>x.name===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></AzField> },
    { id:'wf4', domain:'workforce_development', badge:'WF-4', color:'ec', title:'Economic Participation Barriers', desc:'SNAP enrollment, poverty rate, and wage parity score — barriers to workforce entry by race.', onRun:() => runWF4(),
      inputs: <AzField label="Geography"><select value={inp('wf4-geo','Nebraska statewide')} onChange={e=>{setInp('wf4-geo',e.target.value);const c=ALL_COUNTIES.find(x=>x.name===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></AzField> },
    { id:'wf5', domain:'workforce_development', badge:'WF-5', color:'ec', title:'Workforce Development Needs Statement', desc:'Auto-generate a data-driven workforce development needs statement for grant applications or program design.', onRun:() => runWF5(),
      inputs: <AzField label="Geography"><select value={inp('wf5-geo','Nebraska statewide')} onChange={e=>{setInp('wf5-geo',e.target.value);const c=ALL_COUNTIES.find(x=>x.name===e.target.value);setSelectedGeoId(c?c.id:'NE');}}><option value="Nebraska statewide">Nebraska statewide</option>{ALL_COUNTIES.map(c=><option key={c.name} value={c.name}>{c.display}</option>)}</select></AzField> },
    { id:'ed1', domain:'education', badge:'ED-1', color:'ph', title:'Educational Attainment Gap', desc:"Bachelor's degree attainment, HS diploma rates, and graduation by race.", onRun:runED1, inputs:null },
    { id:'ed2', domain:'education', badge:'ED-2', color:'ph', title:'Graduation Rate Progress', desc:`${hpLabel(GRAD_BM, '4-year graduation rate by race')} — gap and annual increase needed.`, onRun:runED2, inputs:null },
    { id:'ed3', domain:'education', badge:'ED-3', color:'ph', title:'Education Access by Location', desc:'Graduation rate, degree attainment, and broadband access by race for selected geography.', onRun:runED3, inputs:null },
    { id:'ed4', domain:'education', badge:'ED-4', color:'ph', title:'School Discipline Disparity', desc:'School discipline rate by race — discipline gap and equity implications.', onRun:runED4, inputs:null },
    { id:'ed5', domain:'education', badge:'ED-5', color:'ph', title:'Education Needs Statement', desc:'Auto-generate a data-driven education needs statement for grant applications or program design.', onRun:runED5, inputs:null },
    { id:'cfw1', domain:'child_family_welfare', badge:'CFW-1', color:'ph', title:'Family Poverty & Coverage Gap', desc:'All-ages poverty rate and uninsured rate by race, shown as proxies for family welfare need. Under-18 rates by race are not in the atlas.', onRun:runCFW1, inputs:null },
    { id:'cfw2', domain:'child_family_welfare', badge:'CFW-2', color:'ph', title:'Family Structure & Homelessness', desc:'Female-headed household share and homelessness rate by race.', onRun:runCFW2, inputs:null },
    { id:'cfw3', domain:'child_family_welfare', badge:'CFW-3', color:'ph', title:'Child & Family Welfare Needs Statement', desc:'Auto-generate a data-driven child and family welfare needs statement for grant applications.', onRun:runCFW3, inputs:null },
    { id:'cfw4', domain:'child_family_welfare', badge:'CFW-4', color:'ph', title:'Family Housing Stability', desc:'Rent and mortgage cost burden, eviction filings, and homeownership by race — housing stability for families.', onRun:runCFW4, inputs:null },
    { id:'cfw5', domain:'child_family_welfare', badge:'CFW-5', color:'ph', title:'Geographic Child Welfare Profile', desc:'Graduation rate, poverty, and educational attainment by race for selected geography.', onRun:runCFW5, inputs:null },
    { id:'ss1', domain:'social_services', badge:'SS-1', color:'ph', title:'Poverty & Economic Hardship', desc:'Poverty rate, income gap, and economic distress indicators by race.', onRun:() => runEC1('ss1'), inputs:null },
    { id:'ss2', domain:'social_services', badge:'SS-2', color:'ph', title:'Food Security & Environmental Burden', desc:'Food desert exposure, poverty concentration, and nutrition access by race.', onRun:() => runPH5('ss2'), inputs:null },
    { id:'ss3', domain:'social_services', badge:'SS-3', color:'ph', title:'Economic Participation Barriers', desc:'SNAP enrollment, poverty rate, and wage parity — barriers to economic stability by race.', onRun:() => runWF4('ss3'), inputs:null },
    { id:'ss4', domain:'social_services', badge:'SS-4', color:'ph', title:'Public Assistance & Health Access', desc:'Medicaid enrollment, uninsurance rates, and benefit access barriers by race.', onRun:() => runPH3('ss4'), inputs:null },
    { id:'ss5', domain:'social_services', badge:'SS-5', color:'ph', title:'Social Services Needs Statement', desc:'Auto-generate a data-driven social services needs statement for grant applications or program design.', onRun:() => runSS5('ss5'), inputs:null },
  ];

  const domainCount = (d: string) => TOOLS.filter(t => t.domain === d).length;
  // Built from the canonical domain-label source (lib/domain-constants.ts) instead of a
  // hand-maintained, independently-drifting label list, and derived from the domains TOOLS
  // actually uses instead of a fixed literal — so a domain with tools (e.g. 'infrastructure')
  // can never again be silently missing its own sidebar filter pill.
  const DOMAIN_LABELS: Record<string, string> = { all: `All (${TOOLS.length})` };
  for (const d of Array.from(new Set(TOOLS.map(t => t.domain))).sort((a, b) => (CANONICAL_DOMAIN_LABELS[a] ?? a).localeCompare(CANONICAL_DOMAIN_LABELS[b] ?? b))) {
    DOMAIN_LABELS[d] = `${CANONICAL_DOMAIN_LABELS[d] ?? d} (${domainCount(d)})`;
  }

  const visibleTools = domain === 'all' ? TOOLS : TOOLS.filter(t => t.domain === domain);
  // Indicators the visible tools read. Tools without a primary indicator fall back to the statewide indicators of the same
  // domain, so every page that compares race groups says on what race and ethnicity basis (RaceBasisNote).
  const toolIndicatorIds = useMemo(() => {
    const primary = Array.from(new Set(visibleTools.map(t => TOOL_PRIMARY[t.id]?.id).filter((x): x is string => !!x)));
    if (primary.length > 0) return primary;
    const want = domain === 'all' ? null : canonicalDomain(domain === 'urban' ? 'housing' : domain);
    const ids = new Set<string>();
    for (const r of data) if (!want || canonicalDomain(r.domain) === want) ids.add(r.indicator_id);
    return Array.from(ids);
  }, [domain, data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="container" style={{ padding: 'var(--space-6) var(--space-4)' }}>
      <div className="az-wrap">
        {/* Domain sidebar */}
        <aside className="az-sidebar">
          <div className="az-sidebar-head">Domains</div>
          {Object.entries(DOMAIN_LABELS).map(([k, label]) => (
            <button key={k} className={`az-pill${domain === k ? ' active' : ''}`} onClick={() => setDomain(k)}>
              {label}
            </button>
          ))}
        </aside>

        {/* Tool grid */}
        <div className="az-main">
          <div className="az-geo-banner" style={{ display:'flex', alignItems:'center', gap:'var(--space-3)', marginBottom:'var(--space-4)', padding:'var(--space-3) var(--space-4)', background:'var(--g-surface-2,#f3f4f6)', borderRadius:'8px', flexWrap:'wrap' }}>
            <label htmlFor="az-banner-geo" style={{ fontWeight:700, fontSize:'0.875rem' }}>Geography:</label>
            <select
              id="az-banner-geo"
              value={selectedGeoId}
              onChange={e => {
                const val = e.target.value;
                setSelectedGeoId(val);
                setSelectedGeo(val === 'NE' ? 'state' : isCityGeo(val) ? 'city' : 'county');
                setOutputs({});
              }}
              style={{ fontSize:'0.875rem', padding:'4px 8px', borderRadius:'6px', border:'1px solid var(--g-border)' }}
            >
              <option value="NE">Nebraska (Statewide)</option>
              <optgroup label="Counties">
                {ALL_COUNTIES.map(c => <option key={c.id} value={c.id}>{c.display}</option>)}
              </optgroup>
              <optgroup label="Cities / Places">
                {ALL_CITIES.map(c => <option key={c.id} value={c.id}>{c.display}</option>)}
              </optgroup>
              {pickedPlace && pickedPlace.id === selectedGeoId && !ALL_CITIES.some(c => c.id === pickedPlace.id) && (
                <optgroup label={/^(ZIP|Tract):/.test(pickedPlace.id) ? 'ZIP code or tract found by search' : 'Place found by search'}>
                  <option value={pickedPlace.id}>{pickedPlace.display}</option>
                </optgroup>
              )}
            </select>
            <PlaceSearch selectedName={isCityGeo(selectedGeoId) ? (selectedGeoName() ?? '') : ''} onPick={(place: PlaceOption) => {
              const id = placeGeoId(place, ALL_CITIES.map(c => ({ id: c.id, shardKey: geoShardTarget(c.id)?.key ?? null })));
              setPickedPlace({ id, display: place.name });
              setSelectedGeoId(id);
              setSelectedGeo('city');
              setOutputs({});
            }} />
            {/* R-2 a9: a ZIP code area (611) or a census tract (711) as the banner geography; each reads its own shard (lib/analyze-geo-shard.ts) */}
            {(['zip', 'tract'] as const).map(kind => (
              <AreaSearch key={kind} kind={kind}
                selectedName={selectedGeoId.startsWith(kind === 'zip' ? 'ZIP:' : 'Tract:') && pickedPlace?.id === selectedGeoId ? pickedPlace.display : ''}
                onPick={(a: AreaOption) => {
                  const id = areaGeoId(a);
                  setPickedPlace({ id, display: a.name });
                  setSelectedGeoId(id);
                  setSelectedGeo(a.kind);
                  setOutputs({});
                }} />
            ))}
            {selectedGeoId !== 'NE' && (
              <span style={{ fontSize:'0.8rem', color:'var(--g-ink-light)' }}>
                {(() => { const k = geoKind(selectedGeoId, selectedGeoName()); return k === 'CDP' ? 'CDP' : k[0].toUpperCase() + k.slice(1); })()}-level each result lists which inputs are for this place, which are not published for it, and which have only statewide figures
              </span>
            )}
            <label htmlFor="az-banner-year" style={{ marginLeft:'var(--space-3)', fontWeight:700, fontSize:'0.875rem' }}>Year:</label>
            <select
              id="az-banner-year"
              value={selectedYear}
              onChange={e => setSelectedYear(Number(e.target.value))}
              style={{ fontSize:'0.875rem', padding:'4px 8px', borderRadius:'6px', border:'1px solid var(--g-border)' }}
            >
              {[...availableYears].sort((a,b)=>b-a).map(y=><option key={y} value={y}>{y}</option>)}
            </select>
            <label htmlFor="az-banner-focus-race" style={{ marginLeft:'var(--space-3)', fontWeight:700, fontSize:'0.875rem' }}>Focus Race:</label>
            <select id="az-banner-focus-race" value={focusRace} onChange={e => { setFocusRace(e.target.value); setOutputs({}); }} style={{ fontSize:'0.875rem', padding:'4px 8px', borderRadius:'6px', border:'1px solid var(--g-border)' }}>
              {(['black','white','hispanic','asian','aian','nhpi','multiracial','other','ne_state_avg'] as string[]).map(k => <option key={k} value={k}>{RACE_SLUG_TO_LABEL[k]??k}</option>)}
            </select>
            <span style={{ fontWeight:700, fontSize:'0.875rem' }} aria-hidden="true">vs.</span>
            <select aria-label="vs. comparison race" value={compareRace} onChange={e => { setCompareRace(e.target.value); setOutputs({}); }} style={{ fontSize:'0.875rem', padding:'4px 8px', borderRadius:'6px', border:'1px solid var(--g-border)' }}>
              {(['white','black','hispanic','asian','aian','nhpi','multiracial','other','ne_state_avg'] as string[]).map(k => <option key={k} value={k}>{RACE_SLUG_TO_LABEL[k]??k}</option>)}
            </select>
            <span style={{ fontSize:'0.75rem', color:'var(--g-ink-light)', marginLeft:'4px' }}>RR = {fLabel} / {cLabel}</span>
            {focusRace === compareRace && <span style={{ fontSize:'0.75rem', color:'#D54309', marginLeft:'4px', fontWeight:600 }}><Icon icon={TriangleAlert} /> Focus and comparison races are the same</span>}
          </div>
          <div className="az-tools-header">
            <h2>{DOMAIN_LABELS[domain]}</h2>
            <p style={{ fontSize: '0.875rem', color: 'var(--g-ink-light)', margin: '0 0 var(--space-4)' }}>
              Configure inputs and click <strong>Run Analysis</strong> on any tool to compute values from the Nebraska Equity Atlas database.
            </p>
          </div>
          <div className="az-grid">
            {visibleTools.length === 0 && (
              <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: 'var(--space-8) var(--space-4)', color: 'var(--g-ink-light)', background: 'var(--g-surface-2,#f3f4f6)', borderRadius: '8px' }}>
                <p style={{ fontSize: '1.1rem', fontWeight: 600, margin: '0 0 var(--space-2)' }}>Analysis tools for this domain are being developed.</p>
                <p style={{ fontSize: '0.875rem', margin: 0 }}>Check back soon, or <a href="/analyze" style={{ color: 'var(--accent-blue,#2563eb)' }}>browse all available analysis tools</a>.</p>
              </div>
            )}
            {visibleTools.map(tool => {
              const cfg = chartCfg[tool.id] ?? TOOL_PRIMARY[tool.id];
              const rows = chartData[tool.id];
              const hp2030Entry = cfg?.hp2030Key
                ? (HP2030_RAW as unknown as Record<string, HP2030Entry>)[cfg.hp2030Key] ?? null
                : null;
              const chartTarget = hp2030Entry && hp2030Entry.target != null && Number.isFinite(Number(hp2030Entry.target)) ? Number(hp2030Entry.target) : null;
              const chartTargetLabel = (hp2030Entry?.benchmark_type ?? 'hp2030') === 'parity' ? 'White non-Hispanic' : hp2030Entry?.benchmark_type === 'national_comparison' ? 'U.S. comparison' : 'HP2030';
              return (
                <div key={tool.id} className="az-card">
                  <div className="az-head">
                    <span className={`az-num ${tool.color}`}>{tool.badge} — {domainLabel(tool.domain)}</span>
                    <h3>{tool.title}</h3>
                    <p>{tool.desc}</p>
                  </div>
                  <div className="az-inputs">
                    {tool.inputs}
                    <button className="az-run" disabled={dataStatus !== 'ready'} aria-disabled={dataStatus !== 'ready'} onClick={() => runTool(tool.onRun, tool.id)}>{dataStatus === 'loading' ? 'Loading data…' : dataStatus === 'failed' ? 'Data not loaded' : 'Run Analysis'}</button>
                  </div>
                  {outputs[tool.id]
                    ? <div className="az-output" dangerouslySetInnerHTML={{ __html: purify ? purify(outputs[tool.id]) : outputs[tool.id] }} />
                    : <div className="az-output"><span style={{ color: 'var(--g-text-secondary, #6b7280)', fontStyle: 'italic' }}>Configure inputs above and click Run Analysis to view results.</span></div>
                  }
                  {outputs[tool.id] && rows && rows.length >= 2 && cfg && (
                    <div className="az-chart-panel" style={{ marginTop: '8px', borderTop: '1px solid var(--g-rule, #e5e7eb)', paddingTop: '8px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--g-ink-light)' }}>{cfg.label} — {cfg.geo ?? 'Nebraska statewide'}</span>
                        <button
                          onClick={() => exportCsv(tool.id, tool.title)}
                          className="az-export"
                          style={{ fontSize: '0.72rem', padding: '2px 8px', cursor: 'pointer', border: '1px solid var(--g-ink-light,#9ca3af)', borderRadius: '4px', background: 'transparent', color: 'var(--g-ink)' }}
                        >
                          Export CSV
                        </button>
                      </div>
                      <AnalyzeBarChart rows={rows} unit={cfg.unit} label={cfg.label} hp2030Target={chartTarget} targetLabel={chartTargetLabel} colors={RACE_COLORS} />
                      {(() => {
                        const ref = rows.find(r => r.race_group === 'NE State Avg');
                        const refRate = ref?.rate ?? 0;
                        if (refRate === 0) return null;
                        const minRate = Math.min(...rows.map(r => r.rate));
                        const par = (refRate - minRate) / refRate * 100;
                        const nonRef = rows.filter(r => r.race_group !== 'NE State Avg');
                        const iod = nonRef.length > 0
                          ? nonRef.reduce((s, r) => s + Math.abs(r.rate - refRate) / refRate * 100, 0) / nonRef.length
                          : 0;
                        return (
                          <div style={{ marginTop: '8px', paddingTop: '6px', borderTop: '1px dashed var(--g-rule,#e5e7eb)', fontSize: '0.72rem' }}>
                            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', color: 'var(--g-ink-light)', marginBottom: '4px' }}>
                              <span><GlossaryTerm glossaryKey="mapd"><strong>MAPD</strong></GlossaryTerm>: {iod.toFixed(1)}%</span>
                              <span><GlossaryTerm glossaryKey="par-chart"><strong>PAR%</strong></GlossaryTerm>: {par.toFixed(1)}%</span>
                            </div>
                            <div style={{ color: 'var(--g-ink-light)', marginBottom: '4px' }}>
                              RD and RR compare each group with the NE State Avg bar above (RR = group rate ÷ NE State Avg), not with the comparison group chosen at the top. MAPD = the average gap of the groups from the NE State Avg, as a % of it. PAR% = (NE State Avg − lowest group rate) ÷ NE State Avg.
                            </div>
                            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                              {nonRef.map(r => {
                                const rd = r.rate - refRate;
                                const rr = r.rate / refRate;
                                // 2026-12-17: for dollar-unit tools (UP-4, EC-5, EC-1, ...) this used to
                                // concatenate the raw number with '$' as a literal suffix and no thousands
                                // separator (e.g. "-36900.0$" instead of "$-36,900") -- same bug family as
                                // the already-known EC-5 Income Parity Score formatting gap, same fix: route
                                // through fmtDollar() exactly like the chart tooltip just above already does.
                                const rdStr = cfg.unit === '$' ? `${rd >= 0 ? '+' : ''}${fmtDollar(rd)}` : `${rd >= 0 ? '+' : ''}${rd.toFixed(1)}${cfg.unit}`;
                                return (
                                  <span key={r.race_group} style={{ color: rd > 0 ? '#D54309' : rd < 0 ? '#00A91C' : 'var(--g-ink-light)' }}>
                                    <strong>{r.race_group}:</strong> <GlossaryTerm glossaryKey="rate-diff">RD</GlossaryTerm> {rdStr} &#x2014; <GlossaryTerm glossaryKey="rr">RR</GlossaryTerm> {rr.toFixed(2)}x
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {/* placed after the tools so the caption loading in never pushes the controls down (CLS) */}
          <div style={{ marginTop: '1rem' }}><RaceBasisNote ids={toolIndicatorIds} /><PrecisionNote ids={toolIndicatorIds} /><RaceGroupNote ids={toolIndicatorIds} /><CoverageNotes ids={toolIndicatorIds} domains={domain === 'all' ? [] : [canonicalDomain(domain === 'urban' ? 'housing' : domain) ?? domain]} /></div>
          {/* R-2 a10: the Phase 2 and 3 topics of this page (registry and shards; nothing fetched until a topic is opened) */}
          <AnalyzeTopicPanel domain={domain} geoId={selectedGeoId} geoName={selectedGeoName()} />
        </div>
      </div>
    </div>
  );
}
