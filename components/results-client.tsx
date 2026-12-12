'use client';

import {
  useState,
  useMemo,
  useCallback,
  useEffect,
  type CSSProperties,
} from 'react';
import dynamic from 'next/dynamic';

const NebraskaChoropleths = dynamic(
  () => import('@/components/nebraska-choropleth-map'),
  { ssr: false },
);
import type { IndicatorRow } from '@/lib/types';
import { RACE_COLORS } from '@/lib/types';
import {
  computeEquityGapScoreFromRows,
  computeIndexOfDisparity,
  computeRateRatio,
  findWorstGroup,
  type HP2030Row,
} from '@/lib/equity-gap';
import { getIndicatorDirection } from '@/lib/indicator-directions';

// ─── Constants ──────────────────────────────────────────────────────────────

const DOMAIN_LABELS: Record<string, string> = {
  health: 'Health',
  economics: 'Economics',
  economic: 'Economic',
  education: 'Education',
  housing: 'Housing',
  social_justice: 'Social Justice',
  criminal_justice: 'Criminal Justice',
  demographics: 'Demographics',
  workforce: 'Workforce',
  civic: 'Civic',
  infrastructure: 'Infrastructure',
  zcta: 'ZIP Code',
  other: 'Other',
  all: 'All Domains',
};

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
  '31113': 'Logan', '31115': 'Loup', '31117': 'Madison', '31119': 'McPherson',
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

/** R12: Canonical display labels for race group slugs */
const RACE_DISPLAY_LABELS: Record<string, string> = {
  'all': 'NE State Avg',
  'ne_state_avg': 'NE State Avg',
  'black': 'Black/African American',
  'white': 'White',
  'hispanic': 'Hispanic/Latino',
  'asian': 'Asian',
  'aian': 'American Indian/Alaska Native',
  'nhpi': 'Native Hawaiian/Pacific Islander',
  'multiracial': 'Multiracial',
  'people_of_color': 'People of Color',
};

/** Map lowercase data race_labels + URL slugs → canonical race_group keys */
const RACE_ALIASES: Record<string, string> = {
  // Black variants (BUG-RACE-NORM-1)
  'black, non-hispanic': 'black',
  'black alone': 'black',
  'black or african american': 'black',
  'african american': 'black',
  'black/african american': 'black',
  // White variants (BUG-RACE-NORM-1)
  'white, non-hispanic': 'white',
  'white alone': 'white',
  'white alone, not hispanic': 'white',
  'white, not hispanic': 'white',
  'non-hispanic white': 'white',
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
  'native american': 'aian',
  'alaska native': 'aian',
  // Asian variants (BUG-RACE-NORM-1)
  'asian alone': 'asian',
  'asian or pacific islander': 'asian',
  'asian american': 'asian',
  // NHPI variants (BUG-RACE-NORM-1)
  'native hawaiian and other pacific islander': 'nhpi',
  'nhpi alone': 'nhpi',
  'pacific islander': 'nhpi',
  'native hawaiian': 'nhpi',
  'native hawaiian/pacific islander': 'nhpi',
  // Multiracial variants (BUG-RACE-NORM-1)
  'two or more races': 'multiracial',
  'multiracial': 'multiracial',
  'mixed/other': 'multiracial',
  'two or more': 'multiracial',
  'multiple races': 'multiracial',
  // URL slug aliases
  'native': 'aian',
  // R6: NE State Average URL slug → 'all' race group
  'ne_state_avg': 'all',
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
  measure?: string;
  value: number | string | null;
  unit?: string;            // CR-L2: raw data unit field
  value_unit?: string;      // CR-L2: alternate raw unit field name
};

/** IndicatorRow extended with fields we capture from RawRow */
type ExtIndicatorRow = IndicatorRow & {
  indicator_label?: string; // raw.indicator — human-readable label (UI-BUG-4)
  measure?: string;         // raw.measure — sub-type key for correct pivot pairing (BUG-R19)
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
  /**
   * Index of Disparity (AHRQ IoD): mean |R_i − R_white| / R_white × 100
   * across all groups with valid data. 0 = perfect equity; higher = more disparity.
   */
  indexOfDisparity: number | null;
  /** Group with the worst direction-adjusted ratio relative to White */
  worstGroup: string | null;
}

type SortKey = 'displayLabel' | 'domain' | 'blackValue' | 'whiteValue' | 'rateRatio' | 'rateDiff';
type SortDir = 'asc' | 'desc';
type ViewMode = 'table' | 'forest';

// ─── Data files ───────────────────────────────────────────────────────────────

type FileEntry = { url: string; domain: string; geoType?: string; domainFn?: (r: RawRow) => string };

const ALL_DATA_FILES: FileEntry[] = [
  {
    url: '/data/geo_indicators_health.json',
    domain: 'health',
    domainFn: r =>
      r.indicator_id?.startsWith('nea_housing_precarity') ? 'housing'
      : r.indicator_id?.startsWith('nea_poverty') ? 'social_justice'
      : r.indicator_id?.startsWith('nea_working_poor') ? 'economics'
      : 'health',
  },
  { url: '/data/geo_indicators_housing.json', domain: 'housing' },
  { url: '/data/geo_indicators_education.json', domain: 'education' },
  { url: '/data/geo_indicators_other.json', domain: 'other' },
  { url: '/data/geo_indicators_economics__employment.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__wages_median.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__business_revenue.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__job_growth.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__occupational_segregation.json', domain: 'economics' },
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
  { url: '/data/geo_indicators_social_justice.json', domain: 'social_justice' },
  { url: '/data/geo_indicators_health_expanded.json', domain: 'health' },
  { url: '/data/geo_indicators_education_kidscount.json', domain: 'education' },
  { url: '/data/geo_indicators_criminal_justice.json', domain: 'criminal_justice' },
  { url: '/data/geo_indicators_economics__full_coverage.json', domain: 'economics' },
  { url: '/data/geo_indicators_housing_expanded.json', domain: 'housing' },
  { url: '/data/geo_indicators_education_expanded.json', domain: 'education' },
  { url: '/data/geo_indicators_economics__unbanked_households.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__snap_takeup.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__quarterly_earnings_qwi.json', domain: 'economics' },
  { url: '/data/geo_indicators_social_justice_jj2025.json', domain: 'social_justice' },
  { url: '/data/geo_indicators_health_wonder_mortality.json', domain: 'health' },
  { url: '/data/geo_indicators_health_brfss.json', domain: 'health' },
  { url: '/data/geo_indicators_health_nchs_mortality.json', domain: 'health' },
  { url: '/data/geo_indicators_economics_commute_disability.json', domain: 'economics' },
  { url: '/data/geo_indicators_workforce.json', domain: 'economics' },
  // Demographics large; fetched only when explicitly requested via domain filter
  { url: '/data/geo_indicators_demographics_part1.json', domain: 'demographics' },
  { url: '/data/geo_indicators_demographics_part2.json', domain: 'demographics' },
  { url: '/data/geo_indicators_demographics_part3.json', domain: 'demographics' },
  // ALL_DATA_FILES additions — previously unwired files verified to exist in public/data/
  { url: '/data/geo_indicators_county_allrace.json', geoType: 'county', domain: 'all' },
  { url: '/data/geo_indicators_city.json', geoType: 'city', domain: 'other', domainFn: (r: RawRow) => r.domain || 'other' },
  { url: '/data/geo_indicators_zcta_comprehensive.json', geoType: 'ZCTA', domain: 'all' },
  { url: '/data/geo_indicators_health_cdc_expanded.json', geoType: 'county', domain: 'health' },
  { url: '/data/geo_indicators_civic.json', geoType: 'county', domain: 'civic' },
  // Pipeline staging files wired 2026-12-10
  { url: '/data/geo_indicators_staging_health.json', domain: 'health' },
  { url: '/data/geo_indicators_staging_economic.json', domain: 'economics' },
  { url: '/data/geo_indicators_staging_housing.json', domain: 'housing' },
  {
    url: '/data/geo_indicators_staging_edu_crim.json',
    domain: 'education',
    domainFn: (r: RawRow) =>
      r.indicator_id?.startsWith('criminal_justice.') ? 'criminal_justice' : 'education',
  },
  { url: '/data/geo_indicators_staging_demographics.json', domain: 'demographics' },
  { url: '/data/geo_indicators_tract.json', domain: 'all' },
  // City supplemental (county proxy data for major cities) — 2026-12-10
  { url: '/data/geo_indicators_city_supplemental.json', geoType: 'city', domain: 'all', domainFn: (r: RawRow) => r.domain || 'other' },
  // Economics wages $15/hr (separate from 15_hr_min)
  { url: '/data/geo_indicators_economics__wages_$15_hr.json', domain: 'economics' },
];

// ─── Utilities ────────────────────────────────────────────────────────────────

/** Numeric raceth codes from iter.duckdb → canonical slug — R9: zero-padded variants added */
const RACETH_CODE_MAP: Record<string, string> = {
  '0': 'all', '00': 'all',
  '1': 'white',  '01': 'white',
  '2': 'black',  '02': 'black',
  '3': 'hispanic', '03': 'hispanic',
  '4': 'asian',  '04': 'asian',
  '5': 'aian',   '05': 'aian',
  '6': 'multiracial', '06': 'multiracial',
  '7': 'people_of_color', '07': 'people_of_color',
  '8': 'asian',  '08': 'asian',
  '9': 'nhpi',   '09': 'nhpi',
};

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
    '4': 'county',
    '7': 'ZCTA',
    // String slug canonicalization (BUG-MAP-2)
    zcta: 'ZCTA',
    zip: 'ZCTA',
    county: 'county',
    city: 'city',
    tract: 'tract',
    census_tract: 'tract',
    place: 'place',
    msa: 'msa',
    national: 'national',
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

/** STAT-BUG-1: Infer a comparable unit dimension from measure + indicator_id.
 *  Returns a value in COMPARABLE_UNIT_DIMS so validateUnitCompatibility() can
 *  return 'compatible' instead of 'unknown' for matched pairs. */
function inferUnit(measure: string, indicatorId: string): string {
  const m = measure ?? '';
  const id = (indicatorId ?? '').toLowerCase();

  // Dollar amounts: 'dlrs' in measure name, or income/wage/earning in id
  if (/dlrs/i.test(m) || /wage/i.test(m) ||
      id.includes('income') || id.includes('wage') || id.includes('earning') ||
      id.includes('salary') || id.includes('revenue') || id.includes('median_earn')) {
    return 'usd';
  }

  // Rate per 100k
  if (id.includes('rate_per_100k') || id.includes('mortality') || id.includes('incarcera')) {
    return 'rate_per_100k';
  }

  // Percentages: measure starts with p + upper/digit, pct_, p_, race_p_
  if (/^p[A-Z0-9]/.test(m) || /^pct[_A-Z]/i.test(m) || /^p_/.test(m) || /^race_p_/i.test(m) ||
      /^p[a-z]+[A-Z]/.test(m)) {
    return 'percent_0_100';
  }

  // Counts: measure starts with n + upper/digit, n_, race_n_
  if (/^n[A-Z0-9]/.test(m) || /^n_/.test(m) || /^race_n_/i.test(m)) {
    return 'count';
  }

  // Index scores
  if (id.includes('index') || id.includes('score') || id.includes('gini')) {
    return 'index';
  }

  return 'count'; // safe default — avoids mixed_units false-positives
}

/** UI-BUG-4: Strip nea_ prefix and _YYYYMMDD suffix; prefer raw indicator label */
export function cleanLabel(id: string, rawLabel?: string): string {
  if (rawLabel && rawLabel.trim()) {
    return rawLabel.trim().replace(/^\w/, c => c.toUpperCase());
  }
  let s = id;
  s = s.replace(/^nea_/, '');
  s = s.replace(/_\d{8}$/, '');
  return s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function fmt(n: number | null | undefined): string {
  if (n == null) return 'N/A';
  if (Math.abs(n) >= 10_000)
    return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (Math.abs(n) >= 100) return n.toFixed(1);
  return n.toFixed(2);
}

function mapRaw(raw: RawRow, domain: string): ExtIndicatorRow {
  const yrRaw = typeof raw.year === 'string' ? parseInt(raw.year, 10) : raw.year;
  const yr = Number.isNaN(yrRaw) ? null : yrRaw;
  const rawVal = raw.value;
  const val = typeof rawVal === 'string' ? parseFloat(rawVal) : rawVal;
  const indId = raw.indicator_id ?? raw.indicator ?? '';
  // CR-M2: detect string suppression markers in addition to null
  const isSuppressed = rawVal === null ||
    (typeof rawVal === 'string' && ['n/a', '*', 's', 'd'].includes(rawVal.toLowerCase()));
  return {
    indicator_id: indId,
    indicator_label: raw.indicator || undefined,
    measure: raw.measure || undefined,
    domain,
    geography_id: raw.geo_code_long ?? raw.geography_id ?? '',
    race_group: (raw.race_label || raw.raceth_label)
      ? normalizeRace(raw.race_label || raw.raceth_label || '')
      : (raw.race_group
          ? normalizeRace(raw.race_group)
          : (raw.race_code
              ? normalizeRace(raw.race_code)
              : (RACETH_CODE_MAP[String(raw.raceth ?? '')] ?? normalizeRace(raw.raceth || '')))),
    value:
      val == null || (typeof val === 'number' && Number.isNaN(val)) ? null : val,
    year: yr ?? 0,
    unit: raw.unit ?? raw.value_unit ?? inferUnit(raw.measure ?? '', indId), // CR-L2 + STAT-BUG-1
    moe: null,
    rse: null,
    rse_flag: false,
    suppressed: isSuppressed, // CR-M2
    suppression_reason: isSuppressed ? 'suppressed' : null, // CR-M2
    quality_tier: 'T3',
    z_score: null,
    p_value: null,
    fdr_significant: false,
    geography_level: raw.geo_type ?? raw.geography_level ?? '',
    vintage_year: yr,
    cohens_d: null, // enriched after pivot — STAT-BUG-2
    index_of_disparity: null,
    hp2030_benchmark: null,
  };
}

/** STAT-BUG-2: Compute Cohen's h (proportions) or d (rates) for matched Black/White
 *  pairs and store on Black rows so computeEquityGapScore Component 2 is active. */
function enrichCohensD(rows: ExtIndicatorRow[]): ExtIndicatorRow[] {
  const byKey = new Map<string, ExtIndicatorRow[]>();
  for (const row of rows) {
    const key = `${row.indicator_id}|||${row.measure ?? ''}|||${row.year}`;
    let bucket = byKey.get(key);
    if (!bucket) { bucket = []; byKey.set(key, bucket); }
    bucket.push(row);
  }

  return rows.map(row => {
    if (row.race_group !== 'black' || row.value == null) return row;
    const key = `${row.indicator_id}|||${row.measure ?? ''}|||${row.year}`;
    const group = byKey.get(key) ?? [];
    const white = group.find(r => r.race_group === 'white');
    if (!white || white.value == null) return row;

    const bVal = Number(row.value);
    const wVal = Number(white.value);
    if (isNaN(bVal) || isNaN(wVal)) return row;

    let cohens_d: number;
    if (row.unit === 'percent_0_100') {
      // Cohen's h for proportions (convert 0-100 → 0-1)
      const bp = Math.max(0, Math.min(1, bVal / 100));
      const wp = Math.max(0, Math.min(1, wVal / 100));
      cohens_d = 2 * (Math.asin(Math.sqrt(bp)) - Math.asin(Math.sqrt(wp)));
    } else {
      // General pooled-SD effect size
      const pooledSD = Math.sqrt((bVal * bVal + wVal * wVal) / 2) || 1;
      cohens_d = (bVal - wVal) / pooledSD;
    }
    return { ...row, cohens_d };
  });
}

/** UI-BUG-1: Pivot flat rows into comparison rows for two race groups.
 *  Groups by indicator_id + measure + year to fix BUG-R19 (per-measure pairing).
 *  raceA defaults to 'black'; raceB defaults to 'white' (reference group).
 *  All race groups in `rows` are captured for multi-group IoD computation. */
export function pivotRows(rows: ExtIndicatorRow[], raceA = 'black', raceB = 'white'): PivotRow[] {
  // Build an index map — react-best-practices: js-index-map rule
  const groups = new Map<string, ExtIndicatorRow[]>();
  for (const row of rows) {
    const key = `${row.indicator_id}|||${row.measure ?? ''}|||${row.year}`;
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

    const rateRatio: number | null =
      focalAsIndicator && refAsIndicator
        ? computeRateRatio(focalAsIndicator as Parameters<typeof computeRateRatio>[0], refAsIndicator as Parameters<typeof computeRateRatio>[1], direction)
        : null;

    // Legacy convenience aliases kept for existing UI consumers
    const bVal = focalRow?.suppressed ? null : (focalRow?.value ?? null);
    const wVal = refRow?.suppressed   ? null : (refRow?.value   ?? null);

    let gapTier: PivotRow['gapTier'] = null;
    if (rateRatio != null) {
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
    for (const r of group) {
      const slug = r.race_group;
      if (!slug) continue;
      groupValues[slug]    = r.suppressed ? null : (r.value ?? null);
      groupSuppressed[slug] = r.suppressed ?? false;
    }

    // Index of Disparity — prefer Nebraska state average ('all') as reference per
    // AHRQ IoD guidance; fall back to White when 'all' is absent.
    const ioRef = 'all' in groupValues ? 'all' : raceB;
    const iod = computeIndexOfDisparity(groupValues, ioRef);

    // Worst group relative to reference, direction-adjusted
    const worst = findWorstGroup(groupValues, raceB, direction);

    result.push({
      key: `${ref.indicator_id}|||${ref.measure ?? ''}|||${ref.year}`,
      indicator_id: ref.indicator_id,
      displayLabel: cleanLabel(ref.indicator_id, ref.indicator_label),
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
      indexOfDisparity: iod,
      worstGroup: worst?.group ?? null,
    });
  }
  return result;
}

/** UI-BUG-6: Export pivot rows to CSV and trigger browser download */
export function exportToCSV(rows: PivotRow[], geo: string): void {
  const headers = [
    'Indicator',
    'Domain',
    'Black Value',
    'White Value',
    'Rate Ratio',
    'Rate Difference',
    'Equity Gap Tier',
    'Year',
  ];
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = [
    headers.join(','),
    ...rows.map(r => [
      esc(r.displayLabel),
      esc(DOMAIN_LABELS[r.domain] ?? r.domain),
      r.blackSuppressed ? '"—"' : (r.blackValue ?? ''),
      r.whiteSuppressed ? '"—"' : (r.whiteValue ?? ''),
      r.rateRatio != null ? r.rateRatio.toFixed(3) : '',
      r.blackValue != null && r.whiteValue != null && !r.blackSuppressed && !r.whiteSuppressed
        ? (r.blackValue - r.whiteValue).toFixed(3) : '',
      r.gapTier ?? '',
      r.year > 0 ? r.year : '',
    ].join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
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

  const tierLabel = tier
    ? tier.charAt(0).toUpperCase() + tier.slice(1)
    : 'Unknown';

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
      {ratio.toFixed(2)}× {tierLabel}
    </span>
  );
}

/** UI-BUG-5: USWDS shimmer skeleton for the results layout */
function ResultsSkeleton() {
  return (
    <>
      <style>{`
        @keyframes nea-skel-pulse {
          0%, 100% { opacity: 1 }
          50% { opacity: 0.4 }
        }
        .nea-skel {
          background: #DFE1E2;
          border-radius: 2px;
          animation: nea-skel-pulse 1.5s ease-in-out infinite;
        }
      `}</style>
      <section
        style={{ padding: '1.5rem', maxWidth: '1100px', margin: '0 auto' }}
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
  onChange,
}: {
  available: string[];
  active: string[];
  onChange: (races: string[]) => void;
}) {
  const toggle = (race: string) => {
    if (active.includes(race)) {
      if (active.length > 1) onChange(active.filter(r => r !== race));
    } else {
      onChange([...active, race]);
    }
  };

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
            {RACE_DISPLAY_LABELS[race] ?? race}
          </button>
        );
      })}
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
        fontSize: '0.7rem',
      }}
    >
      {active ? (dir === 'asc' ? '▲' : '▼') : '⇅'}
    </span>
  );
}

/** UI-BUG-1: Pivot table — Black vs White side-by-side, sortable columns */
function ResultsTable({
  rows,
  sortKey,
  sortDir,
  onSort,
  searchText,
}: {
  rows: PivotRow[];
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (key: SortKey) => void;
  searchText: string;
}) {
  const thBase: CSSProperties = {
    padding: '0.625rem 1rem',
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
  const td: CSSProperties = { padding: '0.5rem 1rem', fontSize: '0.875rem' };
  const tdNum: CSSProperties = {
    ...td,
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
  };

  // R1: pagination state (20 per page)
  const PAGE_SIZE = 20;
  const [currentPage, setCurrentPage] = useState(1);

  const visible = useMemo(() => {
    if (!searchText.trim()) return rows;
    const q = searchText.toLowerCase();
    return rows.filter(
      r =>
        r.displayLabel.toLowerCase().includes(q) ||
        (DOMAIN_LABELS[r.domain] ?? r.domain).toLowerCase().includes(q),
    );
  }, [rows, searchText]);

  // Reset to page 1 when filter changes
  const prevVisibleLen = visible.length;
  useEffect(() => { setCurrentPage(1); }, [prevVisibleLen]);

  const sorted = useMemo(() => {
    return [...visible].sort((a, b) => {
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
  }, [visible, sortKey, sortDir]);

  const Th = ({
    k,
    label,
    align = 'left',
  }: {
    k: SortKey;
    label: string;
    align?: 'left' | 'right';
  }) => (
    <th
      style={{ ...thBase, textAlign: align }}
      onClick={() => onSort(k)}
      aria-sort={
        sortKey === k ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
      }
    >
      {label}
      <SortIcon active={sortKey === k} dir={sortDir} />
    </th>
  );

  // R1: paginate sorted results
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const pageClamped = Math.min(currentPage, totalPages);
  const paged = sorted.slice((pageClamped - 1) * PAGE_SIZE, pageClamped * PAGE_SIZE);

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
        No indicators match the current filter.
      </div>
    );
  }

  return (
    <div style={{ overflowX: 'auto', border: '1px solid #DFE1E2', borderRadius: '4px' }}>
      <table
        style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}
        aria-label="Equity indicators — Black vs White comparison"
      >
        <thead>
          <tr>
            <Th k="displayLabel" label="Indicator" />
            <Th k="domain" label="Domain" />
            <th style={{ ...thBase, textAlign: 'right' }}>
              <span style={{ color: '#1a4480' }}>Black</span> Value
            </th>
            <th style={{ ...thBase, textAlign: 'right' }}>
              <span style={{ color: '#71767a' }}>White</span> Value
            </th>
            <Th k="rateRatio" label="Rate Ratio" align="right" />
            <Th k="rateDiff" label="Rate Diff" align="right" />
            <th style={{ ...thBase, textAlign: 'right' }} title="Population Attributable Risk %: share of burden attributable to racial disparity">PAR%</th>
            <th style={{ ...thBase, textAlign: 'right' }} title="Index of Disparity: mean deviation from White reference across all racial/ethnic groups (AHRQ IoD)">Overall IoD</th>
            <th style={thBase}>Equity Gap</th>
          </tr>
        </thead>
        <tbody>
          {paged.map((row, i) => (
            <tr
              key={row.key}
              style={{
                backgroundColor: i % 2 === 0 ? '#FFFFFF' : '#F9F9F9',
                borderBottom: '1px solid #DFE1E2',
              }}
            >
              <td style={td}>
                <span style={{ fontWeight: 500 }}>{row.displayLabel}</span>
                {row.year > 0 && (
                  <span
                    style={{ display: 'block', fontSize: '0.75rem', color: '#71767A' }}
                  >
                    {row.year}
                  </span>
                )}
              </td>
              <td style={td}>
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
              <td style={{ ...tdNum, color: '#1a4480', fontWeight: 600 }}>
                {row.blackSuppressed ? '—' : row.blackValue != null ? fmt(row.blackValue) : '—'}
              </td>
              <td style={{ ...tdNum, color: '#71767a' }}>
                {row.whiteSuppressed ? '—' : row.whiteValue != null ? fmt(row.whiteValue) : '—'}
              </td>
              <td style={tdNum}>
                {row.rateRatio != null ? row.rateRatio.toFixed(2) : '—'}
              </td>
              {/* R11: Rate Difference = Black − White */}
              <td style={tdNum}>
                {row.blackValue != null && row.whiteValue != null && !row.blackSuppressed && !row.whiteSuppressed
                  ? `${row.blackValue - row.whiteValue >= 0 ? '+' : ''}${(row.blackValue - row.whiteValue).toFixed(2)}`
                  : '—'}
              </td>
              {/* R6: PAR% = ((RR-1)/RR)*100 */}
              <td style={tdNum}>
                {row.rateRatio != null && row.rateRatio > 0
                  ? `${(((row.rateRatio - 1) / row.rateRatio) * 100).toFixed(1)}%`
                  : '—'}
              </td>
              <td style={{ ...tdNum, color: row.indexOfDisparity != null && row.indexOfDisparity > 50 ? '#b50909' : row.indexOfDisparity != null && row.indexOfDisparity > 25 ? '#c05600' : '#1b1b1b' }}>
                {row.indexOfDisparity != null ? `${row.indexOfDisparity.toFixed(1)}%` : '—'}
              </td>
              <td style={td}>
                <EquityBadge
                  ratio={row.rateRatio}
                  suppressed={row.blackSuppressed && row.whiteSuppressed}
                  gapTier={row.gapTier}
                />
              </td>
            </tr>
          ))}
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
        <span>{sorted.length} of {rows.length} indicator{rows.length !== 1 ? 's' : ''}</span>
        {/* R1: pagination controls */}
        {totalPages > 1 && (
          <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
            <button
              type="button"
              disabled={pageClamped <= 1}
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              style={{ padding: '0.125rem 0.5rem', cursor: pageClamped <= 1 ? 'default' : 'pointer', opacity: pageClamped <= 1 ? 0.4 : 1 }}
            >‹ Prev</button>
            <span>Page {pageClamped} of {totalPages}</span>
            <button
              type="button"
              disabled={pageClamped >= totalPages}
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              style={{ padding: '0.125rem 0.5rem', cursor: pageClamped >= totalPages ? 'default' : 'pointer', opacity: pageClamped >= totalPages ? 0.4 : 1 }}
            >Next ›</button>
          </span>
        )}
      </div>
    </div>
  );
}

/** UI-BUG-7: Forest plot — rate ratios on log₂ scale with diamond markers */
function ForestPlot({ rows }: { rows: PivotRow[] }) {
  const withData = rows.filter(r => r.rateRatio != null);
  // BUG-M6: track how many indicators are excluded due to missing paired values
  const excluded = rows.length - withData.length;
  const plotRows = withData.slice(0, 30);

  // CR-H3: dynamic axis label based on indicator direction mix
  const anyHigherBetter = plotRows.some(r => getIndicatorDirection(r.indicator_id) === 'higher_better');
  const anyLowerBetter = plotRows.some(r => getIndicatorDirection(r.indicator_id) !== 'higher_better');
  const dirNote = anyHigherBetter && anyLowerBetter
    ? 'Right of line = Black worse (most indicators); Left of line = Black worse (income/graduation/ownership)'
    : anyHigherBetter
    ? 'Left of line = Black worse outcome'
    : 'Right of line = Black worse outcome';

  if (plotRows.length === 0) {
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
        Not enough data for forest plot (requires paired Black/White values).
      </div>
    );
  }

  const rowH = 34;
  const labelW = 220;
  const plotW = 360;
  const valueW = 70;
  const marginTop = 36;
  const marginBottom = 44;
  const svgW = labelW + plotW + valueW;
  const svgH = marginTop + plotRows.length * rowH + marginBottom;

  // Log₂ scale: 0.25 → 4.0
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
        Rate ratio (Black ÷ White) on log₂ scale — dashed line = parity (1.0×).{' '}
        {dirNote}
      </p>
      <svg
        width={svgW}
        height={svgH}
        style={{ fontFamily: "'Public Sans', sans-serif", display: 'block' }}
        aria-label="Forest plot of equity rate ratios"
        role="img"
      >
        {/* Grid tick lines */}
        {ticks.map(t => (
          <line
            key={t}
            x1={xScale(t)}
            y1={marginTop - 12}
            x2={xScale(t)}
            y2={marginTop + plotRows.length * rowH}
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
            y={marginTop + plotRows.length * rowH + 20}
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
          Rate Ratio (Black ÷ White)
        </text>
        {/* Column headers */}
        <text
          x={labelW - 6}
          y={marginTop - 14}
          textAnchor="end"
          fill="#162E51"
          fontSize={11}
          fontWeight="600"
        >
          Indicator
        </text>
        <text
          x={svgW - 4}
          y={marginTop - 14}
          textAnchor="end"
          fill="#162E51"
          fontSize={11}
          fontWeight="600"
        >
          Ratio
        </text>

        {/* Data rows */}
        {plotRows.map((row, i) => {
          const y = marginTop + i * rowH + rowH / 2;
          const rx = xScale(row.rateRatio!);
          const color = tierColor(row.gapTier);
          const label =
            row.displayLabel.length > 28
              ? row.displayLabel.slice(0, 26) + '…'
              : row.displayLabel;

          return (
            <g key={row.key}>
              {/* Alternating row background */}
              <rect
                x={0}
                y={marginTop + i * rowH}
                width={svgW}
                height={rowH}
                fill={i % 2 === 0 ? '#FFFFFF' : '#F9F9F9'}
              />
              {/* Indicator label */}
              <text
                x={labelW - 8}
                y={y + 4}
                textAnchor="end"
                fill="#162E51"
                fontSize={11}
              >
                {label}
              </text>
              {/* Line from diamond to parity — 2px mark spec */}
              <line
                x1={Math.min(rx, parityX)}
                y1={y}
                x2={Math.max(rx, parityX)}
                y2={y}
                stroke={color}
                strokeWidth={2}
                opacity={0.4}
              />
              {/* Diamond marker — 14px wide (≥8px mark spec) */}
              <path
                d={`M ${rx} ${y - 7} L ${rx + 7} ${y} L ${rx} ${y + 7} L ${rx - 7} ${y} Z`}
                fill={color}
              />
              {/* Value label */}
              <text
                x={svgW - 4}
                y={y + 4}
                textAnchor="end"
                fill={color}
                fontSize={11}
                fontWeight="600"
              >
                {row.rateRatio!.toFixed(2)}×
              </text>
            </g>
          );
        })}
      </svg>
      {withData.length > 30 ? (
        <p style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.5rem', marginBottom: 0 }}>
          Showing top 30. Use domain filter to narrow results.
        </p>
      ) : null}
      {excluded > 0 ? (
        <p style={{ fontSize: '0.75rem', color: '#71767a', marginTop: '0.25rem', marginBottom: 0 }}>
          {excluded} indicator{excluded !== 1 ? 's' : ''} not shown — no paired Black/White values available.
        </p>
      ) : null}
    </div>
  );
}

/** UI-BUG-3: Right-panel top 5 worst gaps, dynamically ranked by rate_ratio */
function TopGapsPanel({ pivotRows: pRows }: { pivotRows: PivotRow[] }) {
  const top5 = useMemo(() => {
    const tierPriority: Record<string, number> = { critical: 4, moderate: 3, low: 2 };
    const gapMag = (r: PivotRow): number => {
      if (r.rateRatio == null) return 0;
      const dir = getIndicatorDirection(r.indicator_id);
      if (dir === 'higher_better' && r.blackValue != null && r.blackValue !== 0) {
        return (r.whiteValue ?? 0) / r.blackValue;
      }
      return r.rateRatio;
    };
    return [...pRows]
      .filter(r => r.gapTier != null && r.gapTier !== 'inverse')
      .sort((a, b) => {
        const tp = (tierPriority[b.gapTier ?? ''] ?? 0) - (tierPriority[a.gapTier ?? ''] ?? 0);
        return tp !== 0 ? tp : gapMag(b) - gapMag(a);
      })
      .slice(0, 5);
  }, [pRows]);

  if (top5.length === 0) return null;

  return (
    <div style={{ border: '1px solid #DFE1E2', borderRadius: '4px', overflow: 'hidden' }}>
      <div
        style={{
          padding: '0.75rem 1rem',
          backgroundColor: '#162E51',
          color: '#FFFFFF',
          fontWeight: 700,
          fontSize: '0.875rem',
        }}
      >
        Top 5 Worst Equity Gaps
      </div>
      {top5.map((row, i) => (
        <div
          key={row.key}
          style={{
            padding: '0.75rem 1rem',
            borderBottom: i < top5.length - 1 ? '1px solid #DFE1E2' : 'none',
            backgroundColor: i % 2 === 0 ? '#FFFFFF' : '#F9F9F9',
          }}
        >
          <div
            style={{ fontWeight: 600, fontSize: '0.8125rem', color: '#162E51', marginBottom: '0.25rem' }}
          >
            {i + 1}. {row.displayLabel}
          </div>
          <div
            style={{ display: 'flex', gap: '0.5rem', fontSize: '0.75rem', flexWrap: 'wrap', marginBottom: '0.25rem' }}
          >
            <span style={{ color: '#1a4480', fontWeight: 600 }}>
              Black:{' '}
              {row.blackSuppressed
                ? '—'
                : row.blackValue != null
                ? fmt(row.blackValue)
                : '—'}
            </span>
            <span style={{ color: '#71767a' }}>
              White:{' '}
              {row.whiteSuppressed
                ? '—'
                : row.whiteValue != null
                ? fmt(row.whiteValue)
                : '—'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <EquityBadge ratio={row.rateRatio} gapTier={row.gapTier} />
            <span style={{ fontSize: '0.75rem', color: '#565C65' }}>
              {DOMAIN_LABELS[row.domain] ?? row.domain}
            </span>
          </div>
        </div>
      ))}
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
  geo,
  geos,
  races,
  domains: domainFilter,
  geoType,
  fundingProgram,
}: Props) {
  const domainKey = domainFilter.join(',');

  const [allGeoRows, setAllGeoRows] = useState<ExtIndicatorRow[]>([]);
  const [hp2030Data, setHp2030Data] = useState<Record<string, HP2030Row>>({}); // STAT-BUG-3
  const [loading, setLoading] = useState(!!geo);
  const [activeDomain, setActiveDomain] = useState<string>(
    domainFilter.length === 1 ? domainFilter[0] : 'all',
  );

  // UI-BUG-2: interactive race selector — initialized from URL param, toggleable
  const [activeRaces, setActiveRaces] = useState<string[]>(() =>
    races.map(r => RACE_ALIASES[r] ?? r),
  );

  const [sortKey, setSortKey] = useState<SortKey>('rateRatio');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [searchText, setSearchText] = useState('');

  useEffect(() => {
    if (!geo) {
      setAllGeoRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const filesToFetch =
      domainFilter.length > 0
        ? ALL_DATA_FILES.filter(f => domainFilter.includes(f.domain) || f.domain === 'zcta' || f.domain === 'all')
        : ALL_DATA_FILES.filter(f => f.domain !== 'demographics');

    // react-best-practices: Promise.all — no sequential waterfall
    // Support city searches: geos = set of ZCTA/county IDs for one city
    const geoSet = geos && geos.length > 0 ? new Set(geos) : null;
    // STAT-BUG-3: load HP2030 benchmarks alongside indicator data
    const hp2030Promise: Promise<Record<string, HP2030Row>> = fetch('/data/hp2030_benchmarks.json')
      .then(r => r.json())
      .then((raw: Record<string, unknown>) => {
        const { _meta: _, ...rest } = raw as Record<string, HP2030Row | unknown>;
        return rest as Record<string, HP2030Row>;
      })
      .catch(() => ({} as Record<string, HP2030Row>));

    Promise.all([
      hp2030Promise,
      ...filesToFetch.map(entry =>
        fetch(entry.url)
          .then(r => r.json() as Promise<RawRow[]>)
          .then(data =>
            data
              .filter(r => {
                const gcl = r.geo_code_long ?? '';
                const gid = r.geography_id ?? '';
                const gname = (r.geography_name ?? '').toLowerCase();
                const geoLower = geo.toLowerCase();
                if (geoSet) {
                  return geoSet.has(gcl) || geoSet.has(gid) ||
                    [...geoSet].some(g => gcl.endsWith(g) || gid.endsWith(g));
                }
                return gcl === geo || gcl.endsWith(geo) ||
                  gid === geo || gid.endsWith(geo) ||
                  normalizeGeoCode(gcl) === normalizeGeoCode(geo) ||
                  (gid && normalizeGeoCode(gid) === normalizeGeoCode(geo)) ||
                  (gname.length > 0 && gname === geoLower);
              })
              .map(r =>
                mapRaw(r, entry.domainFn ? entry.domainFn(r) : entry.domain),
              ),
          )
          .catch(() => [] as ExtIndicatorRow[]),
      ),
    ]).then(([hp2030, ...rowArrays]) => {
      setHp2030Data(hp2030 as Record<string, HP2030Row>);
      // STAT-BUG-2: enrich Black rows with computed Cohen's d
      const enriched = enrichCohensD((rowArrays as ExtIndicatorRow[][]).flat());
      setAllGeoRows(enriched);
      setLoading(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo, geos?.join(','), domainKey]);

  // BUG-R2: translate URL geoType slugs to data geography_level values
  const normalizedGeoType = geoType ? (GEO_TYPE_MAP[geoType] ?? geoType) : '';

  const rows = useMemo(
    () =>
      allGeoRows.filter(r => {
        const domainOk =
          domainFilter.length === 0 || domainFilter.includes(r.domain);
        // BUG-GEOTYPE-1 + BUG-MAP-2: normalize both sides so numeric codes and
        // slug case mismatches ('zcta' vs 'ZCTA') both match correctly
        const geoTypeOk =
          !normalizedGeoType ||
          normalizeGeoType(r.geography_level ?? '') === normalizeGeoType(geoType);
        return domainOk && geoTypeOk;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allGeoRows, domainKey, normalizedGeoType],
  );

  const gapScore = useMemo(() => computeEquityGapScoreFromRows(allGeoRows, 'neutral', hp2030Data), [allGeoRows, hp2030Data]);

  // R4: REI-NE Score from FastAPI
  const [reiScore, setReiScore] = useState<number | null>(null);
  useEffect(() => {
    if (!geo || !geoType) return;
    fetch(`https://data.pprpinnovations.com/api/rei?geo=${encodeURIComponent(geoType)}&geo_id=${encodeURIComponent(geo)}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d && typeof d.score === 'number') setReiScore(d.score); })
      .catch(() => {});
  }, [geo, geoType]);

  const availableRaces = useMemo(() => {
    const seen = new Set<string>();
    for (const r of rows) {
      // R3: include 'all' (NE State Avg); exclude only internal 'overall'/'total' aggregates
      if (r.race_group && r.race_group !== 'overall' && r.race_group !== 'total') {
        seen.add(r.race_group);
      }
    }
    // R3: sort 'all' (NE State Avg) first, then alphabetical
    const arr = [...seen].sort();
    const allIdx = arr.indexOf('all');
    if (allIdx > 0) { arr.splice(allIdx, 1); arr.unshift('all'); }
    return arr;
  }, [rows]);

  // Derive comparison race pair from active race selector
  const raceA = activeRaces.find(r => r !== 'white') ?? 'black';
  const raceB = activeRaces.includes('white')
    ? 'white'
    : (activeRaces.find(r => r !== raceA) ?? 'white');

  /** Issue 3: flag geographies with very small raceA populations */
  const smallPopWarning = useMemo(() => {
    if (allGeoRows.length === 0) return false;
    const raceARows = allGeoRows.filter(r => r.race_group === raceA);
    if (raceARows.length === 0) return false;
    // Check for a population count row to compute share
    const raceAPopRow = raceARows.find(
      r =>
        r.indicator_id === 'acs5_2024.population' ||
        (r.indicator_id?.includes('population') && !r.indicator_id?.includes('share')),
    );
    const refPopRow = allGeoRows.find(
      r =>
        r.race_group !== raceA &&
        (r.indicator_id === 'acs5_2024.population' ||
          (r.indicator_id?.includes('population') && !r.indicator_id?.includes('share'))),
    );
    if (raceAPopRow?.value != null && refPopRow?.value != null) {
      const aPop = Number(raceAPopRow.value);
      const rPop = Number(refPopRow.value);
      if (!isNaN(aPop) && !isNaN(rPop) && rPop > 0 && aPop / rPop < 0.02) return true;
    }
    // Fallback: flag when >50% of non-trivially-sized samples are suppressed
    const suppressedCount = raceARows.filter(r => r.suppressed).length;
    return raceARows.length > 3 && suppressedCount / raceARows.length > 0.5;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allGeoRows, raceA]);

  /** BUG-DATA-QUALITY-WARNING: fires when Black data coverage is very thin
   *  (fewer than 3 non-null, non-suppressed values loaded for this geography) */
  const showDataQualityWarning = useMemo(() => {
    if (allGeoRows.length === 0) return false;
    const blackRows = allGeoRows.filter(r => r.race_group === 'black');
    const nonNullBlack = blackRows.filter(r => r.value != null && !r.suppressed).length;
    return nonNullBlack < 3;
  }, [allGeoRows]);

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

  const availableDomains = useMemo(() => {
    const seen = new Set<string>();
    for (const r of pivotedAll) seen.add(r.domain);
    return [...seen].sort();
  }, [pivotedAll]);

  // Domain tab filter applied to pivoted rows
  const pivotFiltered = useMemo(
    () =>
      activeDomain === 'all'
        ? pivotedAll
        : pivotedAll.filter(r => r.domain === activeDomain),
    [pivotedAll, activeDomain],
  );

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
    return (
      <section style={{ padding: '2rem 1.5rem', maxWidth: '900px', margin: '0 auto' }}>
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
            No data found{geo ? ` for ${geo}` : ''}.
          </p>
          <p style={{ color: '#565C65', marginBottom: '1rem' }}>
            No data found for this location. Return to search and try a different
            county or city.
          </p>
          <a
            href="/search"
            style={{
              color: '#005EA2',
              textDecoration: 'underline',
              display: 'inline-block',
            }}
          >
            Return to search
          </a>
        </div>
      </section>
    );
  }

  // ── Summary card computed values ──
  const gapAbs = gapScore != null ? Math.abs(gapScore) : null;
  const gapColor =
    gapScore == null ? '#71767a' : gapAbs! > 25 ? (gapScore > 0 ? '#00A91C' : '#D54309') : '#FDB81E';
  const gapLabel =
    gapScore == null
      ? 'Insufficient data'
      : gapScore > 25
      ? 'Black outcomes exceed White'
      : gapScore < -25
      ? 'Significant disparity detected'
      : 'Near parity';
  const criticalCount = pivotedAll.filter(r => r.gapTier === 'critical').length;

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
    border: '1px solid #005EA2',
    borderRadius: '2px',
    backgroundColor: active ? '#005EA2' : '#FFFFFF',
    color: active ? '#FFFFFF' : '#005EA2',
    cursor: 'pointer',
    fontSize: '0.875rem',
    fontWeight: active ? 700 : 400,
  });

  return (
    <section style={{ padding: '1.5rem', maxWidth: '1100px', margin: '0 auto' }}>
      {/* ── Summary cards ── */}
      <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
        <div style={cardSt}>
          <div style={cardLblSt}>Equity Gap Score</div>
          <div style={{ ...bigNum, color: gapColor }}>{gapScore != null ? gapScore : '—'}</div>
          <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
            {gapLabel}
          </div>
        </div>
        <div style={cardSt}>
          <div style={cardLblSt}>Indicators</div>
          <div style={{ ...bigNum, color: '#162E51' }}>
            {pivotedAll.length.toLocaleString()}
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
        {/* R4: REI-NE Score card — shown only when API data is available */}
        {reiScore !== null && (
          <div style={cardSt}>
            <div style={cardLblSt}>REI-NE Score</div>
            <div style={{ ...bigNum, color: reiScore >= 70 ? '#00A91C' : reiScore >= 40 ? '#FDB81E' : '#D54309' }}>
              {reiScore.toFixed(1)}
            </div>
            <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
              Racial Equity Index (0–100)
            </div>
          </div>
        )}
      </div>

      {/* ── Issue 3: Small population quality warning ── */}
      {smallPopWarning && (
        <div
          role="alert"
          style={{
            backgroundColor: '#FFF3CD',
            border: '1px solid #FFC107',
            borderLeft: '4px solid #C05600',
            padding: '0.75rem 1rem',
            marginBottom: '1rem',
            borderRadius: '4px',
            display: 'flex',
            gap: '0.75rem',
            alignItems: 'flex-start',
          }}
        >
          <span aria-hidden="true" style={{ fontSize: '1rem', flexShrink: 0 }}>⚠</span>
          <div>
            <strong style={{ fontSize: '0.875rem', color: '#7A4900', display: 'block', marginBottom: '0.25rem' }}>
              Small Population — Estimates May Be Unreliable
            </strong>
            <p style={{ fontSize: '0.8125rem', color: '#7A4900', margin: 0 }}>
              This geography has a small {raceA} population or limited survey sample.
              Many estimates may be suppressed or have high margins of error.
              Use these figures with caution and avoid comparisons across small subgroups.
            </p>
          </div>
        </div>
      )}

      {/* ── BUG-DATA-QUALITY-WARNING: thin Black data coverage ── */}
      {showDataQualityWarning && !smallPopWarning && (
        <div
          role="alert"
          style={{
            backgroundColor: '#FFF3CD',
            border: '1px solid #FFC107',
            borderLeft: '4px solid #C05600',
            padding: '0.75rem 1rem',
            marginBottom: '1rem',
            borderRadius: '4px',
            display: 'flex',
            gap: '0.75rem',
            alignItems: 'flex-start',
          }}
        >
          <span aria-hidden="true" style={{ fontSize: '1rem', flexShrink: 0 }}>⚠</span>
          <div>
            <strong style={{ fontSize: '0.875rem', color: '#7A4900', display: 'block', marginBottom: '0.25rem' }}>
              Limited data reliability:
            </strong>
            <p style={{ fontSize: '0.8125rem', color: '#7A4900', margin: 0 }}>
              The Black population in this area may be too small for statistically reliable estimates.
              Rates based on fewer than 10 observations are suppressed. Use these statistics with caution.
            </p>
          </div>
        </div>
      )}

      {/* ── BUG-AIAN-1: Thurston County tribal community contextual note ── */}
      {isThurstonCounty && (
        <div
          role="note"
          style={{
            backgroundColor: '#EAF4FB',
            border: '1px solid #97D4EA',
            borderLeft: '4px solid #0071BB',
            padding: '0.75rem 1rem',
            marginBottom: '1rem',
            borderRadius: '4px',
            display: 'flex',
            gap: '0.75rem',
            alignItems: 'flex-start',
          }}
        >
          <span aria-hidden="true" style={{ fontSize: '1rem', flexShrink: 0 }}>ℹ</span>
          <div>
            <strong style={{ fontSize: '0.875rem', color: '#003E6B', display: 'block', marginBottom: '0.25rem' }}>
              Tribal Communities
            </strong>
            <p style={{ fontSize: '0.8125rem', color: '#003E6B', margin: 0 }}>
              Thurston County is home to the Omaha Tribe and Winnebago Tribe of Nebraska.
              AIAN data for tribal communities may be limited due to small sample sizes in federal surveys.
            </p>
          </div>
        </div>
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
        <RaceGroupSelector
          available={availableRaces}
          active={activeRaces}
          onChange={setActiveRaces}
        />
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {/* UI-BUG-7: Forest plot toggle */}
          <button
            type="button"
            onClick={() => setViewMode(v => (v === 'table' ? 'forest' : 'table'))}
            aria-pressed={viewMode === 'forest'}
            style={{
              padding: '0.375rem 0.875rem',
              border: '1px solid #005EA2',
              borderRadius: '2px',
              backgroundColor: viewMode === 'forest' ? '#005EA2' : '#FFFFFF',
              color: viewMode === 'forest' ? '#FFFFFF' : '#005EA2',
              cursor: 'pointer',
              fontSize: '0.8125rem',
              fontWeight: 600,
            }}
          >
            {viewMode === 'table' ? 'Forest Plot' : 'Table View'}
          </button>
          {/* UI-BUG-6: Download CSV */}
          <button
            type="button"
            onClick={() => exportToCSV(pivotFiltered, geo)}
            style={{
              padding: '0.375rem 0.875rem',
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

      {/* ── Domain filter tabs ── */}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <button type="button" onClick={() => setActiveDomain('all')} style={tabBtn(activeDomain === 'all')}>
          All Domains
        </button>
        {availableDomains.map(d => (
          <button
            key={d}
            type="button"
            onClick={() => setActiveDomain(d)}
            style={tabBtn(activeDomain === d)}
          >
            {DOMAIN_LABELS[d] ?? d}
          </button>
        ))}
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
            maxWidth: '360px',
            padding: '0.375rem 0.75rem',
            border: '1px solid #A9AEB1',
            borderRadius: '2px',
            fontSize: '0.875rem',
          }}
        />
      </div>

      {/* R5: Nebraska choropleth map — county-level indicator overview */}
      {pivotedAll.length > 0 && (
        <NebraskaChoropleths
          indicatorId={pivotedAll[0]?.indicator_id ?? 'acs5_2022.poverty_rate'}
          geo={geoType}
          geoId={geo}
        />
      )}

      {/* ── Main content: table/forest + right panel ── */}
      <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {/* Left: table or forest plot */}
        <div style={{ flex: '1 1 580px', minWidth: 0 }}>
          {viewMode === 'table' ? (
            <ResultsTable
              rows={pivotFiltered}
              sortKey={sortKey}
              sortDir={sortDir}
              onSort={handleSort}
              searchText={searchText}
            />
          ) : (
            <ForestPlot rows={pivotFiltered} />
          )}
        </div>

        {/* Right: Top 5 worst gaps */}
        <div style={{ flex: '0 0 260px', minWidth: '220px' }}>
          <TopGapsPanel pivotRows={pivotedAll} />
        </div>
      </div>
    </section>
  );
}
