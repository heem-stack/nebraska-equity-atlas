/**
 * scripts/data-quality/standard.mjs -- the machine-checkable half of docs/data-standard.md.
 * Every constant the validator, the registry builder and the jest tests share lives here.
 * Change a rule here AND in docs/data-standard.md (the doc quotes these values).
 */

/** The ONLY units an indicator may declare. One (indicator_id, measure) = exactly one unit, never mixed. */
export const UNITS = {
  percent_0_100: { scale: 'stored 0-100', min: 0, max: 100, decimals: 1, comparable: true },
  proportion:    { scale: 'stored 0-1, displayed x100 as percent', min: 0, max: 1, decimals: 1, comparable: true },
  usd:           { scale: 'dollars (number)', min: 0, max: Infinity, decimals: 0, comparable: true },
  rate_per_100k: { scale: 'events per 100,000 people', min: 0, max: 100000, decimals: 1, comparable: true },
  count:         { scale: 'integer headcount / event count', min: 0, max: Infinity, decimals: 0, comparable: false },
  index:         { scale: 'unitless index/score (may be signed)', min: -Infinity, max: Infinity, decimals: 1, comparable: false },
  zscore:        { scale: 'standard-deviation units (signed)', min: -Infinity, max: Infinity, decimals: 2, comparable: false },
  quintile:      { scale: '1-5', min: 1, max: 5, decimals: 0, comparable: false },
  percentile:    { scale: '0-100 rank', min: 0, max: 100, decimals: 0, comparable: false },
  percent_change: { scale: 'signed percent change, unbounded (growth/decline)', min: -100, max: Infinity, decimals: 1, comparable: false },
  rate:          { scale: 'events per N people; N is the entry\'s `per` text (e.g. "per 1,000")', min: 0, max: Infinity, decimals: 1, comparable: true },
  ratio:         { scale: 'x-times ratio', min: 0, max: Infinity, decimals: 2, comparable: false },
  years:         { scale: 'years (age/duration)', min: 0, max: 130, decimals: 1, comparable: true },
};
export const UNIT_NAMES = Object.keys(UNITS);

/** Display format per unit (docs/data-standard.md section 11). Values are stored raw; rounding + thousands separators happen only at display
 *  (lib/indicator-registry.ts formatIndicatorValue). `decimals` in the registry must fall inside [min,max]; thousands separators are always on. */
export const FORMAT_BY_UNIT = {
  percent_0_100: { min: 0, max: 2, symbol: '%', text: 'percent' },
  proportion:    { min: 0, max: 2, symbol: '%', text: 'percent' },
  percent_change: { min: 0, max: 2, symbol: '%', text: 'percent change' },
  usd:           { min: 0, max: 2, symbol: '$', text: 'dollars' },
  count:         { min: 0, max: 0, symbol: '', text: 'count' },
  rate_per_100k: { min: 0, max: 2, symbol: ' per 100k', text: 'rate per 100,000' },
  rate:          { min: 0, max: 2, symbol: '', text: 'rate' },
  ratio:         { min: 1, max: 3, symbol: 'x', text: 'ratio' },
  index:         { min: 0, max: 3, symbol: '', text: 'index' },
  zscore:        { min: 1, max: 3, symbol: ' \u03c3', text: 'z-score (standard deviations)' },
  quintile:      { min: 0, max: 0, symbol: 'Q', text: 'quintile (1\u20135)' },
  percentile:    { min: 0, max: 0, symbol: 'th percentile', text: 'percentile' },
  years:         { min: 0, max: 2, symbol: ' yrs', text: 'years' },
};

export const MEASURE_TYPES = ['rate', 'share', 'median', 'mean', 'per_capita', 'total', 'count', 'index', 'ratio', 'composition', 'gap', 'descriptive'];
/** never ranked, never in the REI, never a rate ratio: they track group size or are already comparisons */
export const NOT_RANKED_TYPES = ['total', 'count', 'index', 'ratio', 'composition', 'gap', 'descriptive'];
export const KINDS = ['share', 'rate', 'count', 'amount', 'index', 'score', 'ratio', 'duration'];
export const DIRECTIONS = ['higher_better', 'lower_better', 'neutral'];

/** Canonical race groups (slug -> display label). 'all' is the statewide/all-races baseline, not a race. */
export const RACE_LABELS = {
  all: 'All', white: 'White', black: 'Black', hispanic: 'Hispanic/Latino', asian: 'Asian',
  aian: 'AIAN', nhpi: 'NHPI', multiracial: 'Multiracial', other: 'Other',
};
/** tolerated aggregate: not a race, never counted as one of the 9 groups */
export const AGGREGATE_RACES = ['people_of_color'];

/** Geography id formats (the id AFTER normalizeGeoId). */
export const GEO_FORMATS = {
  state: /^31$/,
  county: /^31\d{3}$/,           // 5-digit FIPS, Nebraska
  zcta: /^\d{5}$/,               // 5-digit ZCTA (resolved against geo_crosswalk.json)
  tract: /^31\d{9}$/,            // 11-digit FIPS
  place: /^(\d{7}|city_[a-z0-9_]+|City:.+)$/, // 7-digit Census Place FIPS preferred; legacy slug/name forms tolerated
  us: /.*/,
  cbsa: /^\d{5}$/,
};

export const YEAR_MIN = 1970; // decennial census vintages (1980/1990/2000) are legitimate
export const YEAR_MAX = 2100; // projections (e.g. OG Atlas 2030 population) are legitimate; the registry label says 'projected'

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const SHARED = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../lib/data-standard-constants.json', import.meta.url)), 'utf8'));

/** Statistics rules (see docs/data-standard.md section 6). */
export const STATS = {
  /** a rate whose denominator (or sample size) is below this is SUPPRESSED, not shown */
  MIN_DENOMINATOR: 100,
  /** if an MOE is shipped: suppress/flag when coefficient of variation exceeds this */
  MAX_CV: 0.4,
  /** a percent estimate of exactly 0 whose MOE exceeds this many percentage points is suppressed (high_moe): at a zero estimate CV is undefined, and the ACS zero-count MOE (~9-15 people) over a universe of MIN_DENOMINATOR is 9-15 points. Shared with the app via lib/data-standard-constants.json */
  ZERO_PCT_MAX_MOE_PTS: SHARED.ZERO_PCT_MAX_MOE_PTS,
  /** disparity ratios are only valid between comparable (rate/share/amount) measures */
  RATIO_UNITS: ['percent_0_100', 'proportion', 'usd', 'rate_per_100k', 'years'],
  CI_Z: 1.96,
  /** display rounding is done at the edge only; stored values keep source precision, <= 6 decimals */
  MAX_STORED_DECIMALS: 6,
};

/** Required row fields. A row may use any ONE spelling from each alias group. */
export const REQUIRED_FIELDS = {
  indicator: ['indicator_id'],
  value: ['value'],
  geography: ['geo_code_long', 'geography_id', 'geo_id'],
  race: ['raceth_label', 'race_label', 'race_group', 'race_code', 'raceth'],
  year: ['year', 'vintage_year'],
};

/** Defect classes: 'error' fails `npm run data:validate`; 'warn' is reported only. */
/**
 * True when a row is a percent-type estimate of exactly 0 whose published MOE exceeds STATS.ZERO_PCT_MAX_MOE_PTS percentage points.
 * unit: 'percent_0_100' (MOE in points) or 'proportion' (0-1; MOE x 100 = points). Counts, rates per 100k, non-zero estimates, rows with no MOE: false.
 */
export function zeroPctHighMoe(value, moe, unit) {
  if (value !== 0 || typeof moe !== 'number' || !Number.isFinite(moe)) return false;
  const pts = unit === 'percent_0_100' ? moe : unit === 'proportion' ? moe * 100 : null;
  return pts !== null && pts > STATS.ZERO_PCT_MAX_MOE_PTS;
}

/** true when a race label claims non-Hispanic ('NH', 'non-Hispanic') on a group of an id whose race basis is race alone, any origin (only White is non-Hispanic there; Hispanic and all-groups rows are exempt) */
export function nhLabelOnAlone(label, basis, race) {
  if (basis !== 'acs_iteration' && basis !== 'alone_any_origin') return false;
  if (['white', 'hispanic', 'all'].includes(race ?? '')) return false;
  return /(^|[^a-z])NH($|[^a-z])|non-?\s?hispanic/i.test(String(label ?? ''));
}

export const SEVERITY = {
  SCHEMA: 'error',          // row not an object / indicator_id missing / value type
  UNIT_RANGE: 'error',      // value outside the declared unit's range
  SCALE_MIX: 'error',       // two scales inside one (indicator_id, measure)
  RACE_UNMAPPED: 'error',
  RACE_MISSING: 'error',
  YEAR_BAD: 'error',
  ORPHAN_GEO: 'error',
  DUP_KEY_CONFLICT: 'error',
  UNIT_INCONSISTENT: 'error', // one indicator_id carries both a 0-1 fraction and a 0-100 percent measure
  STRATA_COLLAPSE: 'error', // rows differing only in extra dimension fields (poverty status, age group...) that the display key ignores
  LABEL_CONFLICT: 'error',  // 2+ different questions under one (indicator_id, measure)
  GAP_ELIGIBILITY: 'error', // count/total/index/ratio/composition id (or count-scale data) not flagged comparableAcrossRaces:false
  META_MISSING: 'error',    // indicator_id not in indicator_registry.json
  META_INCOMPLETE: 'error', // label/unit/direction/domain missing or invalid
  LABEL_RAW: 'error',       // label still looks like an id / table code / snake_case / per100k
  LABEL_CASE: 'error',      // label is Title Case (house style: sentence case)
  LABEL_UNIT: 'error',      // label names a scale the unit does not have ("%" on a count, "per 100,000" on a percent)
  UNITLABEL_MISSING: 'error', // registry entry lacks the reader-facing unitLabel
  FORMAT_DECIMALS: 'error', // decimals outside the allowed range for the unit (see FORMAT_BY_UNIT)
  COVERAGE_COMPLETE: 'error', // served cells dropped below the independent source-denominator snapshot, or open gaps exceed the acknowledged allowance (coverage-allow.json)
  MOJIBAKE: 'error',        // garbled text (UTF-8 read as cp1252, U+FFFD, control chars) in a user-facing string
  RACE_BASIS: 'error',      // registry id without a valid race_basis code
  RACE_BASIS_COPY: 'error', // page/doc copy claims all race groups are non-Hispanic (or equivalent overclaim)
  LABEL_UNDEFINED: 'error', // a visible registry id whose label or definition contains undefined / null / NaN: a generator wrote a missing field as text
  PRECISION_BASIS_MISSING: 'warn', // a visible id with no registry precision_basis (moe | se | counts | exact_count | modeled | source_publishes_none): reliability unknown until the owner states it
  PRECISION_BASIS_BAD: 'warn', // precision_basis outside the vocabulary
  RACE_BASIS_UNVERIFIED: 'warn', // race_basis 'unverified': the owner must state the source basis
  RETIRED_REFERENCED: 'error', // code/test/catalog names a data file that is retired (legacy_file_decisions.json / fileDeletedAfter) or missing from public/data
  LABEL_DUP: 'error',        // the same reader label under 2+ ids (ambiguous in lists; usually vintage/duplicate ids)
  UNIT_MISMATCH: 'error',   // data contradicts declared unit (range evidence)
  VALUE_TYPE: 'error',      // non-numeric text (Yes/No/-9) in a numeric value field
  STRING_NUMBERS: 'warn',   // numeric stored as a JSON string
  BOM: 'warn',
  DUP_KEY_IDENTICAL: 'error',
  SMALL_N: 'warn',
  BOUNDARY: 'warn',
  LABEL_DOMAIN_SPLIT: 'error', // the same reader label under two domains (results show it twice); fix with FORCE rules in domain-rules.mjs
  GEO_LEVEL_MISMATCH: 'error', // a row's declared level (geo_type / geography_level), its name ("X County", "Census Tract ...") and its code (17-digit legacy code prefix) disagree
  RACE_LABEL_BASIS: 'error', // a race label says NH / non-Hispanic on a group whose registry race_basis (acs_iteration, alone_any_origin) is race alone, any origin
  GEO_MISSING: 'error',      // a row with no geography id
  VALUE_TWIN: 'error',        // two ids carry the same numbers (>= 90% of sampled cells identical): one is redundant -> supersededBy in the registry
  SOURCE_MISSING: 'warn',    // registry entry without a real source string (warn while owners backfill; becomes an error at zero)
  PLACE_CLASS: 'error',       // a geo_crosswalk.json place entry without a valid place_class (city | village | CDP | null), or an _cdp/CDP place that is not class CDP
  ZERO_PCT_HIGH_MOE: 'error', // an unsuppressed percent of exactly 0 with MOE > STATS.ZERO_PCT_MAX_MOE_PTS points (fix F97 flags existing files; new files must arrive suppressed)
  SENTINEL_VALUE: 'error',  // a Census/ACS sentinel (-666666666 ...) or any value <= -1e8 in value/moe/numerator/denominator (sanity.mjs)
  VALUE_RANGE: 'error',     // value outside the declared unit's plausible range (percent 0-100, proportion 0-1, rate per N 0-N, ...) or a negative/non-finite MOE
  NUM_EXCEEDS_DEN: 'error', // numerator larger than its denominator on a share/rate row
  DERIVED_MISMATCH: 'error', // value != scale x numerator / denominator (within one display step / 0.5 percent; a percent STORED AT INTEGER PRECISION may differ by half a unit of its own precision, never more: the acs5_2022.* place cells, stat-census 2026-12-25 'not wrong', Grand Island AIAN 40 vs 59/149 = 39.597; pinned in __tests__/data-sanity.test.ts)
  VINTAGE_MISMATCH: 'error', // period label ('2006-2010') whose end year is not the row's year
  SUBGROUP_EXCEEDS_ALL: 'error', // a race-subgroup count larger than the all-race total of the same cell
  PARTITION_SUM: 'error',   // shares of mutually exclusive race groups do not sum to ~100 (registry compositionOf: population)
  ADDITIVITY: 'error',      // statewide count differs from the sum of the 93 counties beyond tolerance
  WEIGHTED_AGGREGATE: 'error', // statewide rate differs from the denominator-weighted aggregate of its counties
  YEAR_GAP: 'error',        // missing interior year of an annual series that sanity-allow.json does not explain
  ALL_EQUALS_MEAN_OF_GROUPS: 'error', // the all-race value of a rate/mean is the unweighted mean of the group rows: derived-from-derived, not a source total
  COUNT_NOT_INTEGER: 'error', // a registry 'count' id whose served values are mostly fractions: it is a rate/score/average mis-typed as a headcount (the unit drives ranking eligibility and display)
  MEASURE_LABEL_COLLISION: 'error', // 2+ served measures of one visible id print under the same reader label
  SUPERSESSION_CYCLE: 'error', // supersededBy chain loops or names an unregistered id: both ids vanish from every page
  OUTLIER_REVIEW: 'warn',   // robust (median/MAD + IQR) outliers: listed in reports/sanity-review.json for review, never auto-deleted
  NULLS: 'warn',
  CONTAMINATION: 'error',
  UNWIRED: 'warn',
};
