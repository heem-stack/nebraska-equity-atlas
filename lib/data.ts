import homeStatsData from '@/public/data/home_stats.json';
import canonicalAllraceData from '@/public/data/canonical_extended_allrace.json';
import geoCrosswalkData from '@/public/data/geo_crosswalk.json';
import stagingForkA from '@/public/data/pipeline_staging/forkA_health.json';
import stagingForkB from '@/public/data/pipeline_staging/forkB_economic.json';
import stagingForkC from '@/public/data/pipeline_staging/forkC_housing.json';
import stagingForkD from '@/public/data/pipeline_staging/forkD_edu_crim.json';
import stagingForkE from '@/public/data/pipeline_staging/forkE_demographics.json';
import reiScoresData from '@/public/data/rei_scores.json';
import type { HomeStats, IndicatorRow } from '@/lib/types';
// 2026-12-18: fallback for RACE_LABEL_TO_GROUP below -- see the comment on LABEL_MAP's export in
// lib/canonical/race.ts for why this is needed (two separate race-label tables, only this file's
// own RACE_LABEL_TO_GROUP was actually wired into the Results page's real mapping path).
import { LABEL_MAP as CANONICAL_RACE_LABEL_MAP } from '@/lib/canonical/race';

export type GeoCrosswalkEntry = {
  geography_id: string;
  geography_type: string;
  name: string;
  parent_county: string;
  parent_cbsa: string;
};

// ─── SCHEMA-BUG-1: Race code → canonical 7-group slug ─────────────────────────
// Raw files carry 24 race_code values; map all to the 7 canonical UI slugs.
const RACE_CODE_TO_GROUP: Record<string, string> = {
  B: 'black',  BLA: 'black',
  W: 'white',  WNH: 'white',  WHI: 'white',  W_NH: 'white',
  H: 'hispanic', HIS: 'hispanic',
  A: 'asian',  ASI: 'asian',  ASIAN: 'asian', AAPI: 'asian',
  I: 'aian',   AIA: 'aian',   AIAN: 'aian',
  P: 'nhpi',   NHP: 'nhpi',   NHPI: 'nhpi',
  MUL: 'multiracial', TWO_PLUS: 'multiracial', M: 'multiracial',
  ALL: 'all',  OTHER: 'other',
  // geo_indicators_justice_canonical.json uses numeric codes '01'–'06'
  '01': 'black', '02': 'white', '03': 'hispanic',
  '04': 'asian', '05': 'aian',  '06': 'nhpi',
};

const RACE_LABEL_TO_GROUP: Record<string, string> = {
  'black alone': 'black',
  'black': 'black',
  'black or african american': 'black',
  'black alone, not hispanic': 'black',
  'black alone, not hispanic or latino': 'black',
  'white alone': 'white',
  'white': 'white',
  'white alone, not hispanic': 'white',
  'white alone, non-hispanic': 'white',
  'white alone non-hispanic': 'white',
  'hispanic or latino': 'hispanic',
  'hispanic (any race)': 'hispanic',
  'hispanic or latino (any race)': 'hispanic',
  'hispanic': 'hispanic',
  'latino': 'hispanic',
  'asian alone': 'asian',
  'asian': 'asian',
  'asian + pacific islander': 'asian',
  'asian + nhpi': 'asian',
  'asian alone, not hispanic': 'asian',
  'asian american': 'asian',
  'american indian/alaska native alone': 'aian',
  'aian': 'aian',
  'american indian / alaska native': 'aian',
  'american indian / alaska native alone': 'aian',
  'native american': 'aian',
  'aian alone, not hispanic': 'aian',
  'american indian': 'aian',
  'nhpi': 'nhpi',
  'native hawaiian / pacific islander': 'nhpi',
  'native hawaiian / pacific islander alone': 'nhpi',
  'nhpi alone, not hispanic': 'nhpi',
  'pacific islander': 'nhpi',
  'two or more races': 'multiracial',
  'multiracial': 'multiracial',
  'two or more races, not hispanic': 'multiracial',
  'multiple races': 'multiracial',
  'other/two+ races': 'multiracial',
  'mixed/other': 'multiracial',
  'all races': 'all',
  'all': 'all',
  'some other race alone': 'other',
  // 'unknown / not reported / not recorded' are NOT a race (data-standard s3): deliberately unmapped so they stay out of the 9 groups and out of Other
  // Long-form ACS/Census labels found in geo_indicators_health_allrace_county.json et al.
  'black or african american alone, not hispanic or latino': 'black',
  'white alone, not hispanic or latino': 'white',
  'asian alone, not hispanic or latino': 'asian',
  'american indian and alaska native alone, not hispanic or latino': 'aian',
  'native hawaiian and other pacific islander alone, not hispanic or latino': 'nhpi',
  'two or more races, not hispanic or latino': 'multiracial',
  'other/multiracial': 'multiracial',
  'poc': 'people_of_color',
  'people of color': 'people_of_color',
  'total': 'all',
  // 2026-12-17: found while independently verifying whether Results has its own race-matching
  // path (per a heads-up that lib/canonical/race.ts's LABEL_MAP was silently dropping rows for
  // several real spellings). mapRacethlabel()/RACE_LABEL_TO_GROUP here is a THIRD, separate
  // table from both lib/canonical/race.ts's LABEL_MAP and results-client.tsx's own RACE_ALIASES
  // (used only as a fallback for race_group/race_code fields, not race_label/raceth_label) --
  // it is the PRIMARY path for any row with a real text race_label/raceth_label, and it had far
  // larger gaps than either of the other two. Verified by replicating the exact resolution order
  // results-client.tsx's mapRaw() uses and running it against every race-bearing row in
  // public/data/*.json (451,993 rows): 85 distinct real label spellings fell through unmapped,
  // the single largest being "All Students" at 44,450 rows alone (the school-demographics files'
  // own NE-State-Average-equivalent baseline, completely invisible to any race comparison
  // without this entry). Every entry below is an unambiguous respelling/reordering of a group
  // already decided above (confirmed count > 0 for all, several in the thousands) -- not added:
  // a handful of single-digit-row genuinely ambiguous or new categories (e.g. "Asian/P.I.",
  // "Middle Eastern or North African", "Minority") that still need a real decision, not a guess.
  // The ~98,500 rows across 18 real sex-combined labels ("White Female", "Black - Male", etc.)
  // mentioned here previously are now handled below -- the user decided (2026-12-17, after
  // downloads-audit flagged a 97,818-row indicator unreachable under any specific race filter)
  // to map each to its race only, dropping the sex dimension.
  'all students': 'all',
  'overall': 'all',
  'white nh': 'white',
  'multiracial nh': 'multiracial',
  'aian nh': 'aian',
  'hispanic/latino': 'hispanic',
  'asian nh': 'asian',
  'black/african american': 'black',
  'american indian/alaska native': 'aian',
  'nhpi nh': 'nhpi',
  'american indian or alaska native': 'aian',
  'native hawaiian/pacific islander': 'nhpi',
  'white, non-hispanic': 'white',
  'white (non-hispanic)': 'white',
  'native hawaiian and other pacific islander': 'nhpi',
  'black, non-hispanic': 'black',
  'other race': 'other',
  'asian and pacific islander': 'asian',
  'non-hispanic white': 'white',
  'american indian and alaska native': 'aian',
  'native hawaiian or pacific islander': 'nhpi',
  'multiracial, non-hispanic': 'multiracial',
  'total / all races': 'all',
  'american indian or alaskan native, non-hispanic': 'aian',
  'asian, non-hispanic': 'asian',
  'white non-hispanic': 'white',
  'american indian non-hispanic': 'aian',
  'black/african american non-hispanic': 'black',
  'multiple races, non-hispanic': 'multiracial',
  'non-hispanic white alone': 'white',
  'non-hispanic black alone': 'black',
  'non-hispanic american indian or alaska native alone': 'aian',
  'non-hispanic asian alone': 'asian',
  'non-hispanic native hawaiian and other pacific islander alone': 'nhpi',
  'non-hispanic two or more race groups': 'multiracial',
  'ne state avg': 'all',
  'native hawaiian or pacific islander, non-hispanic': 'nhpi',
  'black nh': 'black',
  'am. indian': 'aian',
  'asian or pacific islander': 'asian',
  'more than one race': 'multiracial',
  'native hawaiian or other pacific islander': 'nhpi',
  'aian alone': 'aian',
  'nhpi alone': 'nhpi',
  'white alone nh': 'white',
  'black alone nh': 'black',
  'other/unknown': 'other',
  'other / multiracial': 'multiracial',
  'ne state average': 'all',
  'asian or asian american': 'asian',
  'black, african american, or african': 'black',
  'hispanic/latina/e/o only': 'hispanic',
  'non-hispanic and multiple race': 'multiracial',
  'hispanic, any race': 'hispanic',

  // 2026-12-17: the sex-combined labels this file's own comment above used to defer -- confirmed
  // by scanning every raceth_label/race_label/race_group value in every wired public/data/*.json
  // file for a "female"/"male" word: 14 "<Race> <Sex>" rows in geo_indicators_demographics_part1/
  // 2/3.json (nea_demographics_enrollment_2025, 97,818 rows -- the single largest indicator in
  // the catalog) and 4 "<Race> - <Sex>" rows in geo_indicators_health_nchs_mortality.json (744
  // rows), 98,562 total. Per the user's decision, mapped to race only; a "White Female" row and a
  // "White Male" row both become plain "White" with no deduplication between them, so a caller
  // summing "White" rows for one geography/year on these two indicators will double-count
  // (once per sex), not undercount -- same caveat as lib/canonical/race.ts's copy of this fix.
  'white female': 'white',
  'white male': 'white',
  'black female': 'black',
  'black male': 'black',
  'hispanic female': 'hispanic',
  'hispanic male': 'hispanic',
  'asian female': 'asian',
  'asian male': 'asian',
  'aian female': 'aian',
  'aian male': 'aian',
  'nhpi female': 'nhpi',
  'nhpi male': 'nhpi',
  'multiracial female': 'multiracial',
  'multiracial male': 'multiracial',
  'black - female': 'black',
  'white - female': 'white',
  'black - male': 'black',
  'white - male': 'white',
  // Same mortality file's sex-split "all races" baseline (372 rows) -- not a race at all, same
  // treatment as 'all students'/'overall' above.
  'all races - female': 'all',
  'all races - male': 'all',

  // 2026-12-19 (data-integrity standard, docs/data-standard.md section 3): the four remaining real
  // spellings scripts/data-quality/validate.mjs found unresolved in wired files. Each is an
  // unambiguous respelling, not a guess: 'Total less than 18' is KIDS COUNT's all-children baseline
  // (52 rows, geo_indicators_education_kidscount.json); 'Minority' is HUD PSH's aggregate (27 rows,
  // geo_indicators_housing_expanded.json) -- an aggregate of non-White groups, i.e. 'people_of_color',
  // never a race; the two 'Other' spellings are residual categories (4 rows each).
  'total less than 18': 'all',
  'minority': 'people_of_color',
  'middle eastern or north african': 'other',
  'other (including multiple races, non-hispanic)': 'other',
};

export function mapRaceCode(raceCode: string, raceLabel?: string): string {
  const label = (raceLabel ?? '').toLowerCase();
  return (
    RACE_CODE_TO_GROUP[raceCode] ??
    RACE_LABEL_TO_GROUP[label] ??
    // 2026-12-18: fall back to lib/canonical/race.ts's LABEL_MAP so a label fix landed only
    // there (this table is the one actually exercised by every real row) isn't silently lost.
    CANONICAL_RACE_LABEL_MAP[label] ??
    (raceCode ?? '').toLowerCase()
  );
}

/** Maps raceth_label (from geo_indicators_*.json) to a canonical UI slug. */
export function mapRacethlabel(racethLabel: string): string {
  const label = racethLabel.toLowerCase();
  return RACE_LABEL_TO_GROUP[label] ?? CANONICAL_RACE_LABEL_MAP[label] ?? label;
}

/** Maps raw geo_type numeric/string codes to canonical UI slugs. */
export function normalizeGeoType(raw: string): string {
  const GEO_TYPE_MAP: Record<string, string> = {
    '1': 'us',    '01': 'us',
    '2': 'state', '02': 'state',
    '3': 'cbsa',  '03': 'cbsa',
    '4': 'county','04': 'county',
    '5': 'county_subdivision', '05': 'county_subdivision',
    '7': 'zcta',  '07': 'zcta',
    'ZCTA': 'zcta',
    'county': 'county',
    'counties': 'county',
    'state':  'state',
    'school': 'school',
    'district': 'district',
  };
  return GEO_TYPE_MAP[raw] ?? raw;
}

/** Normalizes geo_code_long to a 5-digit FIPS/ZIP for consistent geo lookups. */
export function normalizeGeoCode(code: string, geoType: string): string {
  const normalized = normalizeGeoType(geoType);
  if (normalized === 'zcta' || normalized === 'county') return code.slice(-5);
  if (normalized === 'state') {
    // Composite IPUMS-style codes (e.g. "02000000000031000", 17 chars) pack
    // the state FIPS into the 3 chars before the trailing 3-char county
    // suffix, not the last 2 chars — "02000000000031000".slice(-2) is "00",
    // not Nebraska's "31". Plain already-short codes pass through as before.
    if (code.length > 5) return code.slice(-6, -3).replace(/^0+/, '').padStart(2, '0');
    return code.slice(-2);
  }
  return code;
}

// ─── SCHEMA-BUG-1: rate_ratio derivation (two-pass join on black/white) ───────
type RawAllraceRow = {
  indicator_id: string;
  domain: string;
  label?: string;
  // 98.6% of canonical_extended_allrace.json rows carry neither race_code
  // nor race_label — only this plain-text race_group field (e.g.
  // "All races", "White alone", "black"). race_code/race_label are typed
  // optional to match what the JSON actually has; both were previously
  // declared required, which TS's JSON-import typing never caught.
  race_code?: string;
  race_label?: string;
  race_group?: string;
  value: number | null;
  unit?: string;
  vintage?: string;
  source_file?: string;
  note?: string;
  geography_level?: string;
  vintage_year?: number | null;
};

function computeRateRatios(rows: RawAllraceRow[]): Map<string, number> {
  const byIndicator = new Map<string, { black?: number; white?: number }>();
  for (const r of rows) {
    if (r.value === null) continue;
    const group = mapRaceCode(r.race_code ?? r.race_group ?? '', r.race_label ?? r.race_group);
    if (group === 'black' || group === 'white') {
      const entry = byIndicator.get(r.indicator_id) ?? {};
      if (group === 'black') entry.black = r.value;
      if (group === 'white') entry.white = r.value;
      byIndicator.set(r.indicator_id, entry);
    }
  }
  const ratios = new Map<string, number>();
  for (const [id, { black, white }] of byIndicator) {
    if (black != null && white != null && white !== 0) {
      ratios.set(id, black / white);
    }
  }
  return ratios;
}

// ─── SCHEMA-BUG-4: home_stats race_groups fix + equity_gaps unit sanity ────────
export function getHomeStats(): HomeStats {
  const raw = homeStatsData as unknown as HomeStats;
  return {
    ...raw,
    race_groups: 7,
    equity_gaps: (raw.equity_gaps ?? []).filter(
      (g) => !g.unit?.includes('_and_') && (g.rate_ratio == null || Math.abs(g.rate_ratio) < 1000),
    ),
  };
}

// ─── BUG-SCHEMA-4: canonical_extended_allrace normalization ──────────────────
// JSON rows omit geography_id (always state-level NE), race_group (must be
// derived from race_code/race_label), and year (must be extracted from
// vintage_year which may be a float like 2024.0 or a string like "2024").

function extractYear(vintage_year: number | string | null | undefined): number {
  if (typeof vintage_year === 'number') return Math.round(vintage_year);
  if (typeof vintage_year === 'string') {
    const n = parseInt(vintage_year, 10);
    return isNaN(n) ? 0 : n;
  }
  return 0;
}

function normalizeAllraceRow(r: RawAllraceRow, rateRatios: Map<string, number>): IndicatorRow {
  return {
    indicator_id:    r.indicator_id,
    domain:          r.domain,
    geography_id:    'NE',                                 // JSON rows are state-level; field absent in source
    race_group:      mapRaceCode(r.race_code ?? r.race_group ?? '', r.race_label ?? r.race_group), // race_group is the only field present on 98.6% of rows
    race_code:       r.race_code,
    race_label:      r.race_label,
    value:           r.value,
    year:            extractYear(r.vintage_year),          // handles float, string, null
    vintage_year:    r.vintage_year ?? null,
    label:           r.label,
    unit:            r.unit,
    vintage:         r.vintage,
    source_file:     r.source_file,
    geography_level: r.geography_level ?? 'state',
    suppressed:      r.value === null,
    rate_ratio:      rateRatios.get(r.indicator_id),
  };
}

export function getAllRaceRows(): IndicatorRow[] {
  const raw = canonicalAllraceData as unknown as RawAllraceRow[];
  const rateRatios = computeRateRatios(raw);
  return raw.map((r) => normalizeAllraceRow(r, rateRatios));
}

export function getGeoCrosswalk(): GeoCrosswalkEntry[] {
  return geoCrosswalkData as unknown as GeoCrosswalkEntry[];
}

// ─── Staging pipeline rows (forkA–forkE) ─────────────────────────────────────
// These files have race_group already in canonical form but need minor cleanup:
// - domain derived from indicator_id prefix
// - suppressed may be boolean or string "False"/"True"
// - rate_ratio / equity_gap_score may be empty string → coerce to undefined
// - white_nh race_group → canonical 'white'
type RawStagingRow = {
  indicator_id: string;
  geography_id: string;
  geography_level?: string;
  geography_name?: string;
  geo_code_long?: string;
  race_group: string;
  year: number | string;
  value: number | null;
  unit?: string;
  suppressed?: boolean | string;
  rate_ratio?: number | string | null;
  equity_gap_score?: number | string | null;
  source?: string;
};

const STAGING_RACE_OVERRIDES: Record<string, string> = {
  white_nh: 'white',
  'white non-hispanic': 'white',
  'white, non-hispanic': 'white',
};

const STAGING_PREFIX_TO_DOMAIN: Record<string, string> = {
  // forkA health indicators use dot notation: brfss.*, hp2030.*, cdc.*, etc.
  brfss:            'health',
  hp2030:           'health',
  cdc:              'health',
  yrbs:             'health',
  nchs:             'health',
  wonder:           'health',
  // forkB economics indicators use dot notation: nea.*, qwi.*
  nea:              'economics',
  qwi:              'economics',
  // forkD uses dot notation: criminal_justice.*, education.*
  // Was mapped to 'social_justice' — these are two distinct canonical
  // domains everywhere else in the app (lib/domain-constants.ts,
  // app/search/page.tsx, components/analyze-client.tsx, domains_meta.json).
  criminal_justice: 'criminal_justice',
  education:        'education',
  // forkE uses dot notation: demographics.*
  demographics:     'demographics',
};

function normalizeStagingRow(r: RawStagingRow): IndicatorRow {
  const dotPrefix = r.indicator_id.split('.')[0] ?? '';
  // forkC housing indicators have no '.' separator (nea_*, acs5_*, cfpb_*)
  const domain = STAGING_PREFIX_TO_DOMAIN[dotPrefix]
    ?? (!r.indicator_id.includes('.') ? 'housing' : dotPrefix);
  const raceGroup = STAGING_RACE_OVERRIDES[r.race_group] ?? r.race_group;
  const yr = typeof r.year === 'string' ? parseInt(r.year, 10) : (r.year ?? 0);
  const rr = (r.rate_ratio === '' || r.rate_ratio == null) ? undefined : Number(r.rate_ratio);
  const suppressed = r.suppressed === 'True' || r.suppressed === true || r.value === null;
  return {
    indicator_id:    r.indicator_id,
    domain,
    geography_id:    r.geography_id,
    geography_level: r.geography_level ?? 'state',
    race_group:      raceGroup,
    year:            isNaN(yr) ? 0 : yr,
    value:           r.value,
    unit:            r.unit,
    suppressed,
    rate_ratio:      isNaN(rr as number) ? undefined : rr,
    equity_gap_score: (r.equity_gap_score === '' || r.equity_gap_score == null) ? undefined : Number(r.equity_gap_score),
    source_file:     r.source,
  };
}

export function getStagingRows(): IndicatorRow[] {
  const allRaw = [
    ...(stagingForkA as unknown as RawStagingRow[]),
    ...(stagingForkB as unknown as RawStagingRow[]),
    ...(stagingForkC as unknown as RawStagingRow[]),
    ...(stagingForkD as unknown as RawStagingRow[]),
    ...(stagingForkE as unknown as RawStagingRow[]),
  ];
  return allRaw.map(normalizeStagingRow);
}

// ─── SCHEMA-BUG-5: Domain taxonomy normalization ──────────────────────────────
// canonical_extended domains → human-readable display labels
export const DOMAIN_DISPLAY: Record<string, string> = {
  economics:     'Economic Security',
  education:     'Education',
  health:        'Health',
  social_justice:'Criminal Justice',
  workforce:     'Employment',
  demographic:   'Demographics',
  demographics:  'Demographics',
  infrastructure:'Infrastructure',
  geographic:    'Geographic',
  civic:         'Civic',
  housing:       'Housing',
};

// wireframe UI label → one or more canonical domain slugs
export const UI_DOMAIN_TO_CANONICAL: Record<string, string[]> = {
  'Economic Security': ['economics'],
  'Education':         ['education'],
  'Health':            ['health'],
  // Housing-specific indicators live under the economics domain
  'Housing':           ['economics'],
  'Criminal Justice':  ['social_justice'],
  'Employment':        ['workforce'],
  'Demographics':      ['demographic'],
};

export function normalizeDisplayDomain(canonical: string): string {
  return DOMAIN_DISPLAY[canonical] ?? canonical;
}

/** Returns all canonical domain slugs that map to a UI display label. */
export function uiDomainToCanonical(uiLabel: string): string[] {
  return UI_DOMAIN_TO_CANONICAL[uiLabel] ?? [uiLabel.toLowerCase()];
}

// ─── rei_scores.json — Racial Equity Index scores by geography ────────────────
// Contract (v2, scripts/data-quality/rei-method.mjs): rei is null and status is 'not_rated' (with a reason, no tier, no rank) when a place has too
// little reliable race-by-race data; domain_scores and group_parity are PARITY scores (0-100, higher = more equitable, 100 = at or better than White).
export type ReiScore = {
  geo_id: string;
  geo_type: string;
  name?: string;
  status?: 'rated' | 'not_rated';
  reason?: string | null;
  rei: number | null;
  tier?: string | null;
  rank?: number | null;
  rank_of?: number | null;
  rank_peer?: string | null;
  rei_range?: [number, number] | null;
  confidence?: 'ok' | 'low' | null;
  n_domains: number;
  domain_scores: Record<string, number>;
  group_parity?: Record<string, number>;
  /** deprecated alias of group_parity (v1 stored a different quantity under this name) */
  race_disparity: Record<string, number>;
  domains?: Record<string, {
    parity?: number;
    /** 100 - parity */
    iod: number;
    n_indicators: number;
    indicators: Array<{
      indicator_id: string;
      parity?: number;
      iod: number;
      race_parity?: Record<string, number>;
      n_races: number;
      year?: string;
    }>;
  }>;
};

export function getReiScores(): ReiScore[] {
  return reiScoresData as unknown as ReiScore[];
}

