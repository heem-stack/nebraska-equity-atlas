'use client'

import { useState, useMemo, useEffect, useRef } from 'react';
import { normalizeRace } from '@/lib/canonical/race';
import { TWO_OR_MORE_RACES_LABEL } from '@/lib/race-label-constants';
import { displayRaceName, raceGroupMatch } from '@/lib/race-labels';
import { resolveGeo, type GeoLevel } from '@/lib/canonical/geography';
import { fetchData } from '@/lib/fetch-data';
import { loadIndicatorRegistry, type Registry } from '@/lib/indicator-registry';
import CoverageNotes from '@/components/coverage-notes';
import RaceGroupNote from '@/components/race-group-note';
import { registryPublishesNoPrecision, registryIsModeled, MODELED_BADGE, MODELED_NOTE, SOURCE_NO_PRECISION_BADGE, SOURCE_NO_PRECISION_NOTE } from '@/lib/cell-precision';
import { applyExportUnits } from '@/lib/export-units';
import { loadGeoRowsDetailed, type ShardFetcher } from '@/lib/geo-shard';
import { resolvePlaceSlug } from '@/lib/place-alias';
import { CANONICAL_DOMAINS, canonicalDomain, domainLabel, isSuppressedRow, publishedValue } from '@/lib/data-guards';
import { GlossaryTerm } from '@/components/glossary-term';
import { BarChart3, Database, Hourglass, Map as MapIcon, MapPin, Scale, Target } from 'lucide-react';
import { Icon } from '@/components/icon';
import { WRAP_LABEL_STYLE, fullLabel, groupIndicatorVariants, splitVintage } from '@/lib/indicator-display';

type RawRow = {
  indicator?: string;
  indicator_id?: string;
  year?: number | string;
  vintage_year?: number | string;
  raceth?: string | number;
  raceth_label?: string;
  race_code?: string;
  race_label?: string;
  race_group?: string;
  geo_code_long?: string;
  geography_id?: string;
  geo_id?: string;
  geo_type?: string;
  geography_level?: string;
  value?: number | string | null;
  domain?: string;
  // canonical_extended.json's wide schema only -- see the expansion in the main fetch loop.
  black?: number | string | null;
  white?: number | string | null;
  vintage?: string;
  measure?: string | number;
};

export type IndicatorMeta = { id: string; domain: string; rowCount: number; /** rows per geography level, newer (sharded) indicators only */ levels?: Record<string, number>; canonical_domain?: string; unit?: string; name?: string; description?: string; vintage?: string; source?: string; data_year?: number | string };

type DownloadsMeta = {
  totalRows: number;
  totalIndicators: number;
  /** site-wide indicator count: registry ids minus superseded and hidden (lib/data-guards.ts indicatorCount) */
  indicatorHeadline?: number;
  /** curated legacy series with no registry entry; listed, not counted in the headline */
  legacyCount?: number;
  /** registry series that exist only as school-level (institution) files; counted in the headline, downloadable */
  downloadOnlyCount?: number;
  totalDomains: number;
  indicators: IndicatorMeta[];
  domainFiles: Record<string, string[]>;
  /** number of geographies (shard files) per level, for per-geography size estimates */
  shardGeos?: Record<string, number>;
};

type ExportRow = {
  indicator_id: string;
  indicator_name: string;
  domain: string;
  geography_id: string;
  race_group: string;
  value: number | null;
  year: number;
  measure: string;
  unit: string;
  /** true when the cell must not be used as an estimate (small universe, high margin of error, top/bottom-coded, not published ...). The raw value, when one exists, is kept for transparency. */
  suppressed?: boolean;
  /** Why a cell is suppressed; '' for published values. */
  suppression_reason?: string;
};

// Race group definitions. Matching is delegated to lib/canonical/race.ts's normalizeRace(),
// the single table covering every numeric code and the ~38 raw label variants found across
// this app's data files -- replaces this file's own narrower, independently-maintained regex
// set, which silently excluded any label variant it hadn't been taught (undercounting race
// coverage in any export where the user deselects even one race checkbox). The raw string here
// is passed as code/label/group simultaneously since this file's own fallback chain
// (raceth_label ?? race_label ?? raceth ?? race_code ?? race_group) already flattened whichever
// field it came from into one string -- normalizeRace() checks its code table first, then its
// label table, so passing the same value for all three resolves correctly regardless of origin.
function matchRace(r: string, race: ReturnType<typeof normalizeRace>['race']): boolean {
  return normalizeRace({ code: r, label: r, group: r }).race === race;
}

const RACE_GROUPS = [
  { code: 'Black', label: 'Black/African American',
    match: (r: string) => matchRace(r, 'black') },
  { code: 'White', label: 'White (Non-Hispanic)',
    match: (r: string) => matchRace(r, 'white') },
  { code: 'Hispanic', label: 'Hispanic/Latino',
    match: (r: string) => matchRace(r, 'hispanic') },
  { code: 'Asian', label: 'Asian',
    match: (r: string) => matchRace(r, 'asian') },
  { code: 'AIAN', label: 'AIAN',
    match: (r: string) => matchRace(r, 'aian') },
  { code: 'NHPI', label: 'NHPI',
    match: (r: string) => matchRace(r, 'nhpi') },
  { code: 'Multiracial', label: TWO_OR_MORE_RACES_LABEL,
    match: (r: string) => matchRace(r, 'multiracial') },
  { code: 'Total', label: 'NE State Avg',
    match: (r: string) => r.trim() === '' || matchRace(r, 'all') },
] as const;

// D2: Nebraska 93 counties with FIPS codes for county dropdown
const NE_COUNTIES = [
  { name: 'Adams', fips: '31001' }, { name: 'Antelope', fips: '31003' },
  { name: 'Arthur', fips: '31005' }, { name: 'Banner', fips: '31007' },
  { name: 'Blaine', fips: '31009' }, { name: 'Boone', fips: '31011' },
  { name: 'Box Butte', fips: '31013' }, { name: 'Boyd', fips: '31015' },
  { name: 'Brown', fips: '31017' }, { name: 'Buffalo', fips: '31019' },
  { name: 'Burt', fips: '31021' }, { name: 'Butler', fips: '31023' },
  { name: 'Cass', fips: '31025' }, { name: 'Cedar', fips: '31027' },
  { name: 'Chase', fips: '31029' }, { name: 'Cherry', fips: '31031' },
  { name: 'Cheyenne', fips: '31033' }, { name: 'Clay', fips: '31035' },
  { name: 'Colfax', fips: '31037' }, { name: 'Cuming', fips: '31039' },
  { name: 'Custer', fips: '31041' }, { name: 'Dakota', fips: '31043' },
  { name: 'Dawes', fips: '31045' }, { name: 'Dawson', fips: '31047' },
  { name: 'Deuel', fips: '31049' }, { name: 'Dixon', fips: '31051' },
  { name: 'Dodge', fips: '31053' }, { name: 'Douglas', fips: '31055' },
  { name: 'Dundy', fips: '31057' }, { name: 'Fillmore', fips: '31059' },
  { name: 'Franklin', fips: '31061' }, { name: 'Frontier', fips: '31063' },
  { name: 'Furnas', fips: '31065' }, { name: 'Gage', fips: '31067' },
  { name: 'Garden', fips: '31069' }, { name: 'Garfield', fips: '31071' },
  { name: 'Gosper', fips: '31073' }, { name: 'Grant', fips: '31075' },
  { name: 'Greeley', fips: '31077' }, { name: 'Hall', fips: '31079' },
  { name: 'Hamilton', fips: '31081' }, { name: 'Harlan', fips: '31083' },
  { name: 'Hayes', fips: '31085' }, { name: 'Hitchcock', fips: '31087' },
  { name: 'Holt', fips: '31089' }, { name: 'Hooker', fips: '31091' },
  { name: 'Howard', fips: '31093' }, { name: 'Jefferson', fips: '31095' },
  { name: 'Johnson', fips: '31097' }, { name: 'Kearney', fips: '31099' },
  { name: 'Keith', fips: '31101' }, { name: 'Keya Paha', fips: '31103' },
  { name: 'Kimball', fips: '31105' }, { name: 'Knox', fips: '31107' },
  { name: 'Lancaster', fips: '31109' }, { name: 'Lincoln', fips: '31111' },
  { name: 'Logan', fips: '31113' }, { name: 'Loup', fips: '31115' },
  { name: 'McPherson', fips: '31117' }, { name: 'Madison', fips: '31119' },
  { name: 'Merrick', fips: '31121' }, { name: 'Morrill', fips: '31123' },
  { name: 'Nance', fips: '31125' }, { name: 'Nemaha', fips: '31127' },
  { name: 'Nuckolls', fips: '31129' }, { name: 'Otoe', fips: '31131' },
  { name: 'Pawnee', fips: '31133' }, { name: 'Perkins', fips: '31135' },
  { name: 'Phelps', fips: '31137' }, { name: 'Pierce', fips: '31139' },
  { name: 'Platte', fips: '31141' }, { name: 'Polk', fips: '31143' },
  { name: 'Red Willow', fips: '31145' }, { name: 'Richardson', fips: '31147' },
  { name: 'Rock', fips: '31149' }, { name: 'Saline', fips: '31151' },
  { name: 'Sarpy', fips: '31153' }, { name: 'Saunders', fips: '31155' },
  { name: 'Scotts Bluff', fips: '31157' }, { name: 'Seward', fips: '31159' },
  { name: 'Sheridan', fips: '31161' }, { name: 'Sherman', fips: '31163' },
  { name: 'Sioux', fips: '31165' }, { name: 'Stanton', fips: '31167' },
  { name: 'Thayer', fips: '31169' }, { name: 'Thomas', fips: '31171' },
  { name: 'Thurston', fips: '31173' }, { name: 'Valley', fips: '31175' },
  { name: 'Washington', fips: '31177' }, { name: 'Wayne', fips: '31179' },
  { name: 'Webster', fips: '31181' }, { name: 'Wheeler', fips: '31183' },
  { name: 'York', fips: '31185' },
] as const;

// D7/D8: Extract the most recent 4-digit year from a vintage string
function extractYear(vintage: string | undefined): string {
  if (!vintage) return '';
  const matches = vintage.match(/\b(20\d{2}|19\d{2})\b/g);
  if (!matches || matches.length === 0) return '';
  if (matches.length === 1) return matches[0];
  return `${matches[0]}–${matches[matches.length - 1]}`;
}

// D2: Geography file classification -- used only to pick which files to FETCH (an
// optimization), never to decide which ROWS are included; that's resolveGeo()'s job, applied
// per-row below, since several files mix multiple geo levels under one filename.
//
// Returns undefined -- "the filename gives no signal" -- rather than defaulting to 'state', on
// purpose: this used to default unrecognized names to 'state', which live export testing proved
// wrong twice over (geo_indicators_infrastructure_allrace.json is 100% county-level content
// under a name with no county/zcta/tract/city substring; economics_r1_allrace.json is majority
// county-level under a name with no such substring either) -- that default silently made the
// pre-filter EXCLUDE a file's real geo-level content at every non-state filter setting, with no
// row-level check ever getting a chance to catch it, since the file was never even fetched.
// 'state' is only returned when the name is positively state-scoped; an unknown-by-name file is
// now always fetched and left to the row-level resolveGeo() filter below to sort out correctly.
// This page's geography-filter UI values. Was missing 5 of lib/canonical/geography.ts's 10 real
// GeoLevel values entirely (us, cbsa, county_subdivision, school, district) -- confirmed live,
// those 5 levels account for 150,000+ rows across 23 wired files (school: 108,206 rows in the
// demographics files alone; district: 38,523; us/cbsa: ~27,000 combined across economics,
// education, housing, workforce, civic, social_justice, environmental_health), every one of them
// EXCLUDED from every export regardless of which of the 5 old filter options was picked, since
// the row-level resolveGeo() check `resolvedRow.level !== GEO_FILTER_TO_LEVEL[geoFilter]` had no
// filter value that could ever match those 5 levels. Added all 5 so their data is reachable.
type GeoFilterOption = 'state' | 'county' | 'zip' | 'qct' | 'city' | 'us' | 'cbsa' | 'county_subdivision' | 'school' | 'district';

function classifyFile(path: string): 'state' | 'county' | 'zip' | 'qct' | 'city' | undefined {
  if (path.includes('zcta')) return 'zip';
  if (path.includes('county')) return 'county';
  if (path.includes('tract')) return 'qct';
  if (path.includes('city')) return 'city';
  if (path.includes('state')) return 'state';
  return undefined;
}

// Maps this page's geography-filter UI values to lib/canonical/geography.ts's GeoLevel.
const GEO_FILTER_TO_LEVEL: Record<GeoFilterOption, GeoLevel> = {
  state: 'state',
  county: 'county',
  zip: 'zcta',
  qct: 'tract',
  city: 'place',
  us: 'us',
  cbsa: 'cbsa',
  county_subdivision: 'county_subdivision',
  school: 'school',
  district: 'district',
};

// Dropdown option labels and stat-tile descriptions, single source instead of a long ternary chain.
const GEO_FILTER_LABELS: Record<GeoFilterOption, { option: string; stat: string; idLabel: string; idPlaceholder: string }> = {
  state: { option: 'State (Nebraska)', stat: 'state-level', idLabel: '', idPlaceholder: '' },
  county: { option: 'County (93 counties)', stat: 'county-level', idLabel: 'County (optional)', idPlaceholder: '' },
  zip: { option: 'ZIP / ZCTA', stat: 'ZIP code', idLabel: 'ZIP code (optional)', idPlaceholder: 'e.g. 68104' },
  qct: { option: 'Census Tract (QCT)', stat: 'census tract', idLabel: 'Tract GEOID (optional)', idPlaceholder: 'e.g. 31055...' },
  city: { option: 'City / Place', stat: 'city-level', idLabel: 'City/Place name (optional)', idPlaceholder: 'e.g. Omaha' },
  us: { option: 'National (US)', stat: 'national', idLabel: '', idPlaceholder: '' },
  cbsa: { option: 'Metro Area (CBSA)', stat: 'metro area', idLabel: 'CBSA code (optional)', idPlaceholder: 'e.g. 36540' },
  county_subdivision: { option: 'County Subdivision', stat: 'county subdivision', idLabel: 'Subdivision GEOID (optional)', idPlaceholder: '' },
  // Two distinct real levels, confirmed against the actual data -- 'school' is individual schools
  // (e.g. enrollment by race per named school), 'district' is school-district-level aggregates
  // (e.g. special education counts per district); not the same thing despite the similar names.
  school: { option: 'School (individual)', stat: 'individual school', idLabel: 'School name (optional)', idPlaceholder: 'e.g. Kenesaw...' },
  district: { option: 'School District', stat: 'school district', idLabel: 'District name (optional)', idPlaceholder: '' },
};

// DL-9: Files containing geo-specific data not listed in downloads_meta.json domainFiles
const GEO_SUPPLEMENTAL_FILES: Partial<Record<GeoFilterOption, string[]>> = {
  city: ['/data/geo_indicators_city.json', '/data/geo_indicators_city_supplemental.json'],
  qct: ['/data/geo_indicators_tract.json'],
  // ZIP / ZCTA data is served from the per-ZIP shards (see planShardLoad / fetchShardRows below), not from whole files: the ten
  // geo_indicators_acs_allrace_zcta_<year>.json files that used to be listed here are empty after data-integrity's
  // supersession fixes.
};

// DL-6: Approximate Nebraska county centroids [lng, lat] keyed by 5-digit FIPS
const COUNTY_CENTROIDS: Record<string, [number, number]> = {
  '31001': [-98.502, 40.524], '31003': [-98.064, 42.166], '31005': [-101.698, 41.573],
  '31007': [-103.717, 41.556], '31009': [-99.967, 41.907], '31011': [-98.070, 41.700],
  '31013': [-102.979, 42.219], '31015': [-98.779, 42.904], '31017': [-99.925, 42.411],
  '31019': [-98.870, 40.845], '31021': [-96.344, 41.839], '31023': [-97.133, 41.228],
  '31025': [-96.127, 40.898], '31027': [-97.258, 42.611], '31029': [-101.698, 40.526],
  '31031': [-101.016, 42.549], '31033': [-102.978, 41.212], '31035': [-98.054, 40.524],
  '31037': [-96.906, 41.577], '31039': [-96.785, 42.001], '31041': [-99.620, 41.396],
  '31043': [-96.561, 42.330], '31045': [-103.027, 42.722], '31047': [-99.869, 40.871],
  '31049': [-102.329, 41.112], '31051': [-96.837, 42.489], '31053': [-96.651, 41.591],
  '31055': [-96.198, 41.313], '31057': [-101.700, 40.177], '31059': [-97.598, 40.524],
  '31061': [-98.952, 40.182], '31063': [-100.623, 40.527], '31065': [-99.946, 40.181],
  '31067': [-96.693, 40.274], '31069': [-102.359, 41.619], '31071': [-98.976, 41.914],
  '31073': [-99.879, 40.521], '31075': [-101.722, 41.916], '31077': [-98.509, 41.569],
  '31079': [-98.491, 40.874], '31081': [-98.009, 40.876], '31083': [-99.431, 40.182],
  '31085': [-101.044, 40.521], '31087': [-101.045, 40.183], '31089': [-98.796, 42.457],
  '31091': [-101.126, 41.916], '31093': [-98.513, 41.218], '31095': [-97.149, 40.183],
  '31097': [-96.267, 40.389], '31099': [-99.014, 40.527], '31101': [-101.659, 41.187],
  '31103': [-99.731, 42.883], '31105': [-103.714, 41.187], '31107': [-98.153, 42.616],
  '31109': [-96.699, 40.784], '31111': [-100.740, 41.049], '31113': [-100.472, 41.567],
  '31115': [-99.456, 41.918], '31117': [-101.064, 41.571], '31119': [-97.610, 41.919],
  '31121': [-97.980, 41.172], '31123': [-103.043, 41.712], '31125': [-97.980, 41.396],
  '31127': [-95.876, 40.360], '31129': [-98.051, 40.183], '31131': [-96.147, 40.657],
  '31133': [-96.249, 40.132], '31135': [-101.651, 40.838], '31137': [-99.428, 40.524],
  '31139': [-97.610, 42.265], '31141': [-97.414, 41.579], '31143': [-97.600, 41.228],
  '31145': [-100.472, 40.179], '31147': [-95.700, 40.123], '31149': [-99.471, 42.411],
  '31151': [-97.133, 40.527], '31153': [-96.126, 41.112], '31155': [-96.655, 41.218],
  '31157': [-103.717, 41.845], '31159': [-97.147, 40.876], '31161': [-102.360, 42.504],
  '31163': [-98.976, 41.219], '31165': [-103.763, 42.483], '31167': [-97.218, 41.919],
  '31169': [-97.600, 40.183], '31171': [-100.571, 41.916], '31173': [-96.556, 42.146],
  '31175': [-98.983, 41.571], '31177': [-96.212, 41.541], '31179': [-97.088, 42.207],
  '31181': [-98.509, 40.179], '31183': [-98.521, 41.914], '31185': [-97.598, 40.871],
};

// Domain-per-file used to be a second, independently hand-maintained map (FILE_DOMAIN_MAP)
// that drifted from domainFiles (the catalog's own file list) for years -- e.g. 100% of
// Infrastructure/Environmental Health, 53%/44%/41% of Education/Health/Economics, and 33% of
// ZCTA's wired files had no entry (or a wrong one) and silently exported zero rows despite the
// catalog claiming they existed. Fixed by deriving the file->domain lookup from domainFiles
// itself at render time (buildFileToDomain(), below) so there is only ONE list to maintain --
// the same "stop maintaining two things that must agree" fix used for domainBreakdown earlier.
// Verified zero files are wired under more than one domain, so this reverse lookup is unambiguous.
function buildFileToDomain(domainFiles: Record<string, string[]>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [domain, files] of Object.entries(domainFiles)) {
    for (const f of files) map[f] = domain;
  }
  return map;
}

function getRowDomain(file: string, indicatorId: string, row: RawRow | undefined, fileToDomain: Record<string, string>): string {
  if (file === '/data/geo_indicators_health.json') {
    if (indicatorId.startsWith('nea_housing_precarity')) return 'housing';
    if (indicatorId.startsWith('nea_poverty')) return 'social_justice';
    if (indicatorId.startsWith('nea_working_poor')) return 'economics';
    return 'health';
  }
  // canonical_extended_allrace.json mixes multiple domains in one file (health, social_justice,
  // education, economics, population, housing, civic, demographics) -- a single file->domain
  // lookup can't classify it correctly. It's the only real source for `population`-domain data
  // (no dedicated geo_indicators_population*.json exists), so trust the row's own `domain`
  // field here rather than the file-level map, which doesn't apply to this file.
  if (file === '/data/canonical_extended_allrace.json' && row?.domain) {
    return row.domain;
  }
  // geo_indicators_justice_canonical.json's justice.juvenile_placement_rate rows carry their
  // own correct domain ('social_justice'), deliberately held out of the criminal_justice
  // catalog this round due to contamination concerns elsewhere -- live export testing proved
  // the file-level criminal_justice tag was leaking it back in, since file-level tagging can't
  // see inside a file to exclude one id. Trust the row's own domain here too, same reasoning as
  // canonical_extended_allrace.json above.
  if (file === '/data/geo_indicators_justice_canonical.json' && row?.domain) {
    return row.domain;
  }
  // canonical_extended.json is a 77-row "highlights" file spanning 8 different domains (civic,
  // demographics, economics, education, geographic, health, infrastructure, social_justice,
  // workforce), one row per indicator_id -- same reasoning as canonical_extended_allrace.json
  // above, a single file->domain map can't classify it. canonical_trends_allrace.json has the
  // same problem at a smaller scale: its 5 indicator_ids split across 3 domains (economics,
  // education, health), not one. Both newly wired into downloads_meta.json's catalog; trust
  // each row's own domain for both.
  if ((file === '/data/canonical_extended.json' || file === '/data/canonical_trends_allrace.json') && row?.domain) {
    return row.domain;
  }
  // geo_indicators_social_justice.json carries no row-level domain field at all, and 71 of its
  // 92 indicator_ids are criminal-justice-topical (NIBRS arrests by offense type, incarceration,
  // jail population, parole revocation, juvenile-probation outcomes, traffic-stop disparity) --
  // the whole file was previously wired under the single file-level tag 'social_justice', which
  // made these ~71 indicators unreachable from the Criminal Justice filter even though they're
  // fully present and catalogued. Routed by indicator_id pattern here since there's no row field
  // to trust; the remaining ~21 ids (poverty, eviction, homelessness, SNAP, NEOC civil-rights
  // charges, federally-assisted-housing tenancy) are genuinely social-justice-topical and keep the
  // file-level default.
  if (file === '/data/geo_indicators_social_justice.json' && indicatorId) {
    if (
      indicatorId.startsWith('nea_sj_nibrs_') ||
      indicatorId.startsWith('nea_sj_jj_') ||
      indicatorId === 'nea_sj_bjs_incarceration_rate_per100k' ||
      indicatorId === 'nea_sj_traffic_stop_disparity_index' ||
      indicatorId === 'nea_sj_parole_revocation_rate' ||
      indicatorId === 'nea_sj_parole_revocation_rate_pooled' ||
      indicatorId === 'nea_sj_jail_population_2024'
    ) {
      return 'criminal_justice';
    }
  }
  // 2026-12-17: geo_indicators_staging_economic.json is wired under BOTH 'economics' and
  // 'housing' in domainFiles -- its nea.neighborhood_poverty_exposure rows belong in 'housing'
  // (a neighborhood-context measure, not an income-level one; the same id also appears in
  // fork3_neighborhood_city_rows.json, wired entirely under 'housing', so both files' rows for
  // this one id land together, matching the catalog's single 53-row entry rather than splitting
  // 32/21), while every other id in the file (nea.unemployment_rate, wages, poverty rates, etc.)
  // belongs in 'economics'.
  //
  // downloads-audit caught a real regression in an earlier version of this fix: wiring the file
  // into domainFiles.housing (needed so the Housing export actually fetches it at all -- without
  // that, the override below was dead code and the 32 rows were unreachable under any domain)
  // made buildFileToDomain()'s single file->domain map ambiguous for this file, since a plain
  // object can only remember the LAST domain written for a given key -- 'housing' comes after
  // 'economics' in domainFiles' own key order, so the generic fileToDomain[file] fallback below
  // would have silently reclassified every OTHER id in this file (unemployment, wages, poverty)
  // as 'housing' too, removing them from Economics exports. Returning an explicit domain for
  // every id in this file (never falling through to fileToDomain for it) avoids that.
  if (file === '/data/geo_indicators_staging_economic.json') {
    return indicatorId === 'nea.neighborhood_poverty_exposure' ? 'housing' : 'economics';
  }
  // 2026-12-17: geo_city_data.json is wired under 6 different domains (education, demographics,
  // housing, economics, health, social_justice) since its 36 ids genuinely span all 6 -- a
  // single file->domain map can only remember one of those. Its rows carry their own `domain`
  // field (confirmed: e.g. 'owner_occupancy_rate' rows say "housing", 'poverty_rate' rows say
  // "social_justice"), so trust that, same reasoning as canonical_extended_allrace.json above.
  if (file === '/data/geo_city_data.json' && row?.domain) {
    return row.domain;
  }
  // 2026-12-19 (downloads-audit, systematic rowCount audit + exact-key verification): this file
  // is wired under domainFiles.economics for nea_working_poor_20221207, which has no other
  // source -- that part is correct and intentional. But it also carries 4 other ids already
  // separately, correctly wired via their own dedicated economics files, so the generic
  // fileToDomain[file] fallback below tags every row 'economics' regardless of id, duplicating
  // (tripling, for wages_15hr) exports of the same real-world data under one indicator_id.
  if (file === '/data/geo_indicators_workforce.json') {
    if (indicatorId === 'nea_employment_20220725') {
      // geo_indicators_economics__employment.json already has every row this file carries for
      // this id EXCEPT county-level (geo_type '04') -- confirmed by exact key match across all
      // 4,064 rows (geo_type, geo_code_long, year, raceth, measure, value): all 3,064 non-county
      // rows here are byte-identical duplicates of the dedicated file's content, while the 990
      // county-level rows have no counterpart there at all. Only the unique county rows should
      // come from this file; every other geo level duplicates the dedicated file.
      return String(row?.geo_type) === '04' ? 'economics' : 'other';
    }
    if (['nea_wages_15hr_20221122', 'nea_wages_median_20221021', 'nea_occupation_segregation_20220718'].includes(indicatorId)) {
      // Confirmed exact duplicates of geo_indicators_economics__wages_15_hr_min.json,
      // ..._wages_median.json, and ..._occupational_segregation.json respectively (identical row
      // counts: 2,628/2,628/1,984 each). Live-reproduced triplication for wages_15hr specifically
      // (a 3rd near-duplicate file, geo_indicators_economics__wages_$15_hr.json, was already
      // wired under economics before this fix landed -- separate pre-existing issue, not
      // addressed here, worth a follow-up to delete one of the two near-identical filenames).
      // Tag to a domain the catalog doesn't list these 3 ids under so the catalog-membership
      // filter drops this file's copies entirely, leaving the dedicated files as sole source.
      return 'other';
    }
  }
  return fileToDomain[file] ?? 'other';
}

// Best-effort unit classifier for the Data Dictionary's new `unit` column. Raw `measure`
// values use dozens of inconsistent conventions across source files (confirmed this audit:
// 133 indicator_ids mix 2+ measures under one id with no distinguishing export column).
// Patterns here are grounded only in measure values directly observed during this audit,
// not a blind guess at all ~133 ids -- anything unrecognized falls through to the raw
// measure string itself rather than a guessed label or a blank, so no row is ever silently
// unclassified. Extend with new patterns only once confirmed against real data, same as
// every other table in this file.
function inferUnit(raw: RawRow): string {
  const m = raw.measure != null ? String(raw.measure).trim() : '';
  if (!m) return '';
  const lower = m.toLowerCase();
  if (/per[\s_-]?100[,]?000|per[\s_-]?100k/.test(lower)) return 'rate_per_100k';
  if (/per[\s_-]?10[,]?000|per[\s_-]?10k/.test(lower)) return 'rate_per_10k';
  if (/per[\s_-]?1[,]?000|per[\s_-]?1k/.test(lower)) return 'rate_per_1k';
  if (/life_exp|life expectancy/.test(lower)) return 'years';
  if (/dollar|wage|income|mhi\b/.test(lower)) return 'dollars';
  if (/^p[_A-Z]/.test(m) || /\bpct\b|percent|proportion|\bshare\b/.test(lower)) return 'percent_or_proportion';
  if (/^n[_A-Z]/.test(m) || /\bcount\b/.test(lower)) return 'count';
  if (/ratio/.test(lower)) return 'ratio';
  return m;
}

function mapRaw(raw: RawRow, domain: string): ExportRow {
  const id = raw.indicator_id ?? raw.indicator ?? '';
  // Some files (geo_indicators_infrastructure_allrace.json, geo_indicators_health_cdc_expanded.json)
  // carry no `year` field at all, only `vintage_year` -- confirmed live, exports of those files
  // showed year: 0 for every row. Falls back the same way the rest of mapRaw() already does for
  // other inconsistently-named source fields.
  const yearRaw = raw.year ?? raw.vintage_year;
  const yr = typeof yearRaw === 'string' ? parseInt(yearRaw, 10) : (yearRaw ?? 0);
  const rawVal = typeof raw.value === 'string' ? parseFloat(raw.value) : raw.value;
  // Was raw.geo_code_long ?? '' only -- some fetched files (e.g. canonical_extended_allrace.json,
  // used for population exports) use `geography_id` instead, so rows from those files exported
  // with a blank geography_id -- confirmed live via a real production export (population rows
  // all showed geography_id: "" despite the source having geography_id: "NE" on every row).
  const resolved = resolveGeo(raw);
  return {
    indicator_id: id,
    indicator_name: formatLabel(id),
    domain,
    geography_id: resolved.id,
    race_group: (() => { const v = raw.raceth_label ?? raw.race_label ?? raw.raceth ?? raw.race_code ?? raw.race_group; return v != null ? String(v) : ''; })(),
    value: rawVal == null || Number.isNaN(rawVal as number) ? null : (rawVal as number),
    year: Number.isNaN(yr as number) ? 0 : (yr as number),
    measure: raw.measure != null ? String(raw.measure) : '',
    unit: inferUnit(raw),
    suppressed: rawVal == null || Number.isNaN(rawVal as number) || isSuppressedRow(raw as never),
  };
}

// Domains: tabs, badges and the exported domain column all use the 14 canonical slugs (lib/data-guards.ts); the catalog's
// `domain` field stays the technical tag rows are matched on (`${row.domain}|${id}`), `canonical_domain` is what readers see.
/** indicator rows rendered per page: the catalog (1,300+ entries) is filtered in memory but only one page is in the DOM */
export const CATALOG_PAGE_SIZE = 50;

function canonicalOf(i: { domain: string; canonical_domain?: string }): string {
  return i.canonical_domain ?? canonicalDomain(i.domain);
}

function formatLabel(id: string): string {
  const part = id.includes('.') ? id.split('.').slice(1).join(' ') : id;
  return part.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

// ── Per-geography export from the sharded Census pipeline (public/data/geo_shards) ───────────────────
// The 229 newer data files (housing, demographics, education, economics, workforce, justice/civic,
// health/social services/infrastructure) are served as one small shard per geography instead of whole
// files (see lib/geo-shard.ts). The export reads the shard(s) for the chosen geography level (state,
// county, ZIP/ZCTA, census tract, city/place) and, with an id, exactly one geography.
const GEO_FILTER_TO_SHARD_LEVEL: Partial<Record<GeoFilterOption, string>> = { state: 'state', county: 'county', zip: 'zcta', qct: 'tract', city: 'place' };
// Above this many rows an in-browser export freezes the tab: ask the user to narrow it instead.
export const MAX_SHARD_EXPORT_ROWS = 900_000;

export function shardIdFor(level: string, geoId: string): string {
  const raw = geoId.trim();
  if (level === 'place') {
    const norm = raw.replace(/[\s:]+/g, '_').toLowerCase();
    // a twin spelling ("Archer CDP", "Boys Town") has no shard of its own: its rows are in its sibling's (lib/place-alias.ts)
    return resolvePlaceSlug(norm.startsWith('city_') ? norm : `city_${norm}`);
  }
  return raw;
}

type ShardPlan = { level: string; ids: string[]; rows: number; message?: string };

export async function planShardLoad(geoFilter: GeoFilterOption, geoId: string, activeDomain: string): Promise<ShardPlan | null> {
  const level = GEO_FILTER_TO_SHARD_LEVEL[geoFilter];
  if (!level) return null;
  const idx = await fetchData('/data/geo_shards/index.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const known: Record<string, { rows: number }> | undefined = idx?.levels?.[level];
  if (!known) return null;
  let ids: string[];
  if (level === 'state') ids = ['31'];
  else if (geoId.trim()) ids = [shardIdFor(level, geoId)].filter((id) => id in known);
  else ids = Object.keys(known);
  const rows = ids.reduce((n, id) => n + (known[id]?.rows ?? 0), 0);
  if (geoId.trim() && ids.length === 0) return { level, ids, rows: 0, message: `No newer-pipeline data found for "${geoId}" at this geography level.` };
  if (rows > MAX_SHARD_EXPORT_ROWS && activeDomain === 'all') {
    return { level, ids, rows, message: `This selection is about ${rows.toLocaleString()} rows, too many for one in-browser download. Pick one domain or enter a single ${GEO_FILTER_LABELS[geoFilter].stat} (e.g. ${GEO_FILTER_LABELS[geoFilter].idPlaceholder || 'an id'}) and try again.` };
  }
  return { level, ids, rows };
}

/** one geography whose rows could not all be loaded: `parts` names the overflow parts that failed; empty = its core file (or the whole shard) failed */
export type ShardLoadFailure = { id: string; parts: string[] };

/**
 * Loads the rows of each listed geography: its core file plus the overflow parts of the level's manifest, when it has one (lib/geo-shard.ts
 * loadGeoRowsDetailed; no manifest = one file). The geographies come from the shard index, so a file that does not load is a fault, never "no data":
 * every failure is RETURNED (the caller must not hand out a file that looks complete but has gaps), none is swallowed.
 */
export async function fetchShardRows(level: string, ids: string[], onShard: (rows: RawRow[]) => void): Promise<ShardLoadFailure[]> {
  let next = 0;
  const failures: ShardLoadFailure[] = [];
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++];
      try {
        const res = await loadGeoRowsDetailed(fetchData as unknown as ShardFetcher, level, id);
        if (res.rows.length > 0) onShard(res.rows as unknown as RawRow[]);
        if (res.unavailable.length > 0) failures.push({ id, parts: res.unavailable });
      } catch {
        failures.push({ id, parts: [] });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, Math.max(1, ids.length)) }, worker));
  return failures;
}

/** the alert text for a download that could not be completed because some figures did not load */
export function shardFailureMessage(failures: ShardLoadFailure[]): string {
  const name = (f: ShardLoadFailure) => (f.id === '31' ? 'Nebraska' : f.id.replace(/^city_/, '').replace(/_/g, ' '));
  const shown = failures.slice(0, 5).map((f) => `${name(f)}${f.parts.length ? ` (${f.parts.join(', ')})` : ''}`).join('; ');
  const more = failures.length > 5 ? ` and ${failures.length - 5} more` : '';
  return `Some figures could not be loaded: ${shown}${more}. No file was made, because a download with gaps would look complete. This is a loading problem, not an absence of data. Check your connection and try again.`;
}

export function mapShardRow(raw: RawRow, domain: string): ExportRow {
  const id = raw.indicator_id ?? '';
  const unit = (raw as { unit?: string }).unit ?? '';
  const num = typeof raw.value === 'number' && Number.isFinite(raw.value) ? raw.value : null;
  const flagged = isSuppressedRow(raw as never);
  // the page rule (CV > 0.40, zero share with a wide margin) also applies to a cell the producer did not flag
  const unreliable = !flagged && num != null && publishedValue(raw as never, unit) == null;
  const suppressed = num == null || flagged || unreliable;
  const yr = typeof raw.year === 'string' ? parseInt(raw.year, 10) : (raw.year ?? 0);
  const label = (raw as { raceth_label?: string }).raceth_label ?? raw.race_group ?? '';
  const reason = (raw as { suppression_reason?: string }).suppression_reason;
  return {
    indicator_id: id,
    indicator_name: raw.indicator ?? formatLabel(id),
    domain,
    geography_id: String(raw.geography_id ?? ''),
    race_group: label,
    value: num, // the raw value is kept when the source has one; `suppressed` says whether it may be used
    year: Number.isNaN(yr as number) ? 0 : (yr as number),
    measure: raw.measure != null ? String(raw.measure) : '',
    unit,
    suppressed,
    suppression_reason: suppressed ? (reason ?? (unreliable ? 'unreliable_estimate' : 'suppressed')) : '',
  };
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ── Export formats and columns ──────────────────────────────────────────────────────────────────────
// ONE list of formats and ONE list of columns drive the format <select>, every export writer (CSV, XLSX,
// JSON, GeoJSON, shapefile table, PDF report) and the on-page Data Dictionary, so the page can never
// document a schema the files do not have (DL-3: the dictionary said 9 columns, exports had 11).

export const EXPORT_FORMATS = [
  { value: 'csv', label: 'CSV (comma-separated)' },
  { value: 'xlsx', label: 'Excel (.xlsx)' },
  { value: 'json', label: 'JSON' },
  { value: 'geojson', label: 'GeoJSON' },
  { value: 'shapefile', label: 'Shapefile (.zip)' },
  { value: 'pdf', label: 'PDF Report' },
] as const;
type ExportFormat = (typeof EXPORT_FORMATS)[number]['value'];

/**
 * The race group a file row names: the plain label, 'Two or more races' for the multiracial group (never 'Mixed/other'),
 * and 'Asian and Pacific Islander combined' for a series that serves the combined group under the key 'asian'
 * (lib/race-group-labels.json, matched on the registry and the row's year).
 */
export function exportRaceLabel(row: { indicator_id: string; race_group: string; year: number }, registry: Registry | null): string {
  const slug = normalizeRace({ label: row.race_group }).race;
  if (slug === 'asian' || slug === 'people_of_color') {
    const m = raceGroupMatch(row.indicator_id, slug, { registry, year: row.year || null });
    if (m?.certain) return m.rule.label;
  }
  return displayRaceName(row.race_group, slug === 'multiracial' || slug === 'people_of_color' ? slug : null);
}

export const EXPORT_COLUMNS = [
  { key: 'indicator_id', label: 'Indicator ID', type: 'string', description: 'Unique indicator identifier (domain-prefixed)', example: 'nea_health_diabetes_prevalence' },
  { key: 'indicator_name', label: 'Indicator', type: 'string', description: 'Human-readable indicator label', example: 'Diabetes Prevalence' },
  { key: 'domain', label: 'Domain', type: 'string', description: 'Policy domain (one of the 14 canonical domains: economics, health, education, housing, etc.)', example: 'health' },
  { key: 'geography_id', label: 'Geography', type: 'string', description: 'FIPS code or place identifier for geographic unit', example: '31055 (Douglas County)' },
  { key: 'race_group', label: 'Race Group', type: 'string', description: 'Race/ethnicity label from source data', example: 'Black or African American' },
  { key: 'value', label: 'Value', type: 'number | null', description: 'Indicator value (rate, percent, count, or index score). Empty when the source has no value. On a row where suppressed is true the value, when the source has one, is kept only for transparency and must not be used as an estimate.', example: '12.4' },
  { key: 'year', label: 'Year', type: 'integer', description: 'Reference data year (ACS vintage or survey year)', example: '2022' },
  { key: 'measure', label: 'Measure', type: 'string', description: 'Raw source measurement label, where available — distinguishes multiple measures some indicators mix under one id', example: 'Heart Disease Mortality (per 100K)' },
  { key: 'unit', label: 'Unit', type: 'string', description: 'Best-effort unit classification (rate_per_100k, percent_or_proportion, count, dollars, years, ratio) — falls back to the raw measure text when unclassified', example: 'rate_per_100k' },
  { key: 'suppressed', label: 'Suppressed', type: 'boolean', description: 'true when the cell must not be used as an estimate (small universe, high margin of error, top/bottom-coded, or not published); false otherwise. Written as true/false text in CSV, XLSX, PDF and shapefile tables.', example: 'false' },
  { key: 'suppression_reason', label: 'Suppression reason', type: 'string', description: 'Why the cell is suppressed (for example small_denominator, unreliable_estimate, suppressed); empty text when the value is published', example: 'unreliable_estimate' },
] as const;
type ExportKey = (typeof EXPORT_COLUMNS)[number]['key'];
const EXPORT_KEYS: readonly ExportKey[] = EXPORT_COLUMNS.map((c) => c.key);

type ExportRecord = {
  indicator_id: string; indicator_name: string; domain: string; geography_id: string; race_group: string;
  value: number | null; year: number; measure: string; unit: string; suppressed: boolean; suppression_reason: string;
};

/** A row projected onto exactly EXPORT_COLUMNS, in order (rows without suppression fields get false / ''). */
export function toExportRecord(r: ExportRow): ExportRecord {
  return {
    indicator_id: r.indicator_id,
    indicator_name: r.indicator_name,
    domain: r.domain,
    geography_id: r.geography_id,
    race_group: r.race_group,
    value: r.value,
    year: r.year,
    measure: r.measure,
    unit: r.unit,
    suppressed: r.suppressed ?? false,
    suppression_reason: r.suppression_reason ?? '',
  };
}

/** Drops rows identical in every exported column (the same rows can arrive from more than one source file); first occurrence wins, order is kept. */
export function dedupeExportRows(rows: ExportRow[]): { rows: ExportRow[]; removed: number } {
  const seen = new Set<string>();
  const kept: ExportRow[] = [];
  for (const r of rows) {
    const rec = toExportRecord(r);
    const key = JSON.stringify(EXPORT_KEYS.map((k) => rec[k]));
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(r);
  }
  return { rows: kept, removed: rows.length - kept.length };
}

function csvCell(v: string | number | boolean | null): string {
  if (v == null) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildCsv(rows: ExportRow[]): string {
  const lines = rows.map((r) => {
    const rec = toExportRecord(r);
    return EXPORT_KEYS.map((k) => csvCell(rec[k])).join(',');
  });
  return [EXPORT_KEYS.join(','), ...lines].join('\n') + '\n';
}

export function buildJson(rows: ExportRow[]): string {
  return JSON.stringify(rows.map(toExportRecord), null, 2);
}

export function buildGeoJson(rows: ExportRow[], geoFilter: string): string {
  // GeoJSON: tabular data as a FeatureCollection; county exports get Point geometry from centroids
  const features = rows.map((r) => ({
    type: 'Feature' as const,
    geometry: geoFilter === 'county' && COUNTY_CENTROIDS[r.geography_id]
      ? { type: 'Point' as const, coordinates: COUNTY_CENTROIDS[r.geography_id] }
      : null,
    properties: toExportRecord(r),
  }));
  return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
}

function escHtml(s: string | number | boolean | null): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildPdfHtml(rows: ExportRow[], suffix: string): string {
  const tableRows = rows.slice(0, 500).map((r) => {
    const rec = toExportRecord(r);
    return `<tr>${EXPORT_KEYS.map((k) => `<td>${k === 'value' && rec.value == null ? '—' : escHtml(rec[k])}</td>`).join('')}</tr>`;
  }).join('');
  return `<!DOCTYPE html><html><head><title>Nebraska Equity Atlas${escHtml(suffix)}</title><style>body{font-family:sans-serif;font-size:10px;margin:16px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:3px 5px;text-align:left}th{background:#1a3f5c;color:#fff}tr:nth-child(even){background:#f5f5f5}h2{font-size:14px;margin-bottom:4px}p{margin:4px 0 8px}button{padding:6px 12px;margin-bottom:12px;cursor:pointer}@media print{button{display:none}}</style></head><body><h2>Nebraska Equity Atlas — Data Report${suffix ? ` (${escHtml(suffix)})` : ''}</h2><p>Generated: ${new Date().toLocaleDateString()} · ${rows.length.toLocaleString()} records</p><button onclick="window.print()">Print / Save as PDF</button><table><thead><tr>${EXPORT_COLUMNS.map((c) => `<th>${escHtml(c.label)}</th>`).join('')}</tr></thead><tbody>${tableRows}</tbody></table>${rows.length > 500 ? `<p><em>Showing first 500 of ${rows.length.toLocaleString()} records. Download CSV for full dataset.</em></p>` : ''}</body></html>`;
}

// ── Zip container (stored, no compression) shared by .xlsx and the shapefile bundle ────────────────

function crc32(data: Uint8Array): number {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let j = 0; j < 8; j++) {
      if (crc & 1) crc = (crc >>> 1) ^ 0xEDB88320;
      else crc = crc >>> 1;
    }
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

export function createZipBytes(files: Array<{ name: string; data: Uint8Array }>): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const centralDir: Uint8Array[] = [];
  let offset = 0;
  const DOS_DATE = 0x0021; // 1980-01-01, a valid DOS date (zeros are not)
  for (const file of files) {
    const nameBytes = new TextEncoder().encode(file.name);
    const crc = crc32(file.data);
    const local = new Uint8Array(30 + nameBytes.length + file.data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); // bit 11: UTF-8 names
    lv.setUint16(8, 0, true); lv.setUint16(10, 0, true); lv.setUint16(12, DOS_DATE, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, file.data.length, true);
    lv.setUint32(22, file.data.length, true); lv.setUint16(26, nameBytes.length, true); lv.setUint16(28, 0, true);
    local.set(nameBytes, 30); local.set(file.data, 30 + nameBytes.length);
    parts.push(local);
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true); cv.setUint16(12, 0, true); cv.setUint16(14, DOS_DATE, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, file.data.length, true);
    cv.setUint32(24, file.data.length, true); cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); cv.setUint16(32, 0, true); cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true); cv.setUint32(38, 0, true); cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46); centralDir.push(cd);
    offset += local.length;
  }
  const cdSize = centralDir.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true); ev.setUint16(20, 0, true);
  const all = [...parts, ...centralDir, eocd];
  const totalLen = all.reduce((s, a) => s + a.length, 0);
  const result = new Uint8Array(totalLen);
  let pos = 0;
  for (const a of all) { result.set(a, pos); pos += a.length; }
  return result;
}

// ── .xlsx: a real OpenXML (SpreadsheetML 2006) package ─────────────────────────────────────────────
// Parts: [Content_Types].xml, _rels/.rels, xl/workbook.xml (+ rels), xl/styles.xml, xl/sharedStrings.xml and one
// worksheet per XLSX_SHEET_ROWS rows (a sheet holds at most 1,048,576 rows; extra rows spill to further sheets,
// each with its own header row). Strings go through the shared-strings table, which keeps big exports small.

const XLSX_SHEET_ROWS = 1_000_000;
const colRef = (n: number) => String.fromCharCode(64 + n); // 1 -> A ... 11 -> K (EXPORT_COLUMNS stays under 26)
const XML_ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const escXml = (s: string) => s.replace(XML_ILLEGAL, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

export function buildXlsx(rows: ExportRow[], opts: { maxRowsPerSheet?: number } = {}): Uint8Array<ArrayBuffer> {
  const per = Math.max(1, Math.min(opts.maxRowsPerSheet ?? XLSX_SHEET_ROWS, 1_048_575));
  const sst = new Map<string, number>();
  const sstXml: string[] = [];
  const str = (s: string) => {
    let i = sst.get(s);
    if (i === undefined) {
      i = sst.size;
      sst.set(s, i);
      sstXml.push(`<si><t xml:space="preserve">${escXml(s)}</t></si>`);
    }
    return i;
  };
  const sCell = (s: string, style = '') => (s === '' && !style ? '<c/>' : `<c t="s"${style}><v>${str(s)}</v></c>`);
  const header = `<row>${EXPORT_COLUMNS.map((c) => sCell(c.key, ' s="1"')).join('')}</row>`;
  const sheetCount = Math.max(1, Math.ceil(rows.length / per));
  const sheets: string[] = [];
  for (let n = 0; n < sheetCount; n++) {
    const body: string[] = [header];
    for (const r of rows.slice(n * per, (n + 1) * per)) {
      const rec = toExportRecord(r);
      body.push(`<row>${EXPORT_KEYS.map((k) => {
        const v = rec[k];
        if (typeof v === 'number') return Number.isFinite(v) ? `<c><v>${v}</v></c>` : '<c/>';
        if (v === null) return '<c/>';
        return sCell(String(v));
      }).join('')}</row>`);
    }
    sheets.push(`${XML_HEAD}<worksheet xmlns="${NS_MAIN}"><dimension ref="A1:${colRef(EXPORT_COLUMNS.length)}${body.length}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>${body.join('')}</sheetData></worksheet>`);
  }
  const enc = (s: string) => new TextEncoder().encode(s);
  const name = (n: number) => (n === 0 ? 'Nebraska Equity Atlas' : `Nebraska Equity Atlas ${n + 1}`);
  const files: Array<{ name: string; data: Uint8Array }> = [
    {
      name: '[Content_Types].xml',
      data: enc(`${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`),
    },
    {
      name: '_rels/.rels',
      data: enc(`${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}"><Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    },
    {
      name: 'xl/workbook.xml',
      data: enc(`${XML_HEAD}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets>${sheets.map((_, i) => `<sheet name="${name(i)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: enc(`${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS_REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${NS_REL}/styles" Target="styles.xml"/><Relationship Id="rId${sheets.length + 2}" Type="${NS_REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`),
    },
    {
      name: 'xl/styles.xml',
      data: enc(`${XML_HEAD}<styleSheet xmlns="${NS_MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
    },
    ...sheets.map((x, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc(x) })),
  ];
  files.push({
    name: 'xl/sharedStrings.xml',
    data: enc(`${XML_HEAD}<sst xmlns="${NS_MAIN}" count="${sst.size}" uniqueCount="${sst.size}">${sstXml.join('')}</sst>`),
  });
  return createZipBytes(files);
}

// ── Shapefile: real .shp/.shx/.dbf/.prj where boundary geometry ships with the site ──────────────────
// County and ZIP/ZCTA boundaries are already served for the maps (public/data/nebraska-counties.geojson,
// nebraska-zips.geojson). Boundaries are written ONCE per geography (a polygon layer, not one copy per data
// row) and the indicator rows travel in the same zip as a CSV table to join on geography_id = GEOID. Levels
// with no shipped geometry (state, city/place, tract ...) keep the plain table + README, labelled as such.

export type BoundaryFeature = {
  id: string;
  name: string;
  geometry: { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] };
};

export const SHAPEFILE_GEOMETRY: Partial<Record<GeoFilterOption, { path: string; idProp: string; nameProp: string }>> = {
  county: { path: '/data/nebraska-counties.geojson', idProp: 'FIPS', nameProp: 'NAMELSAD' },
  zip: { path: '/data/nebraska-zips.geojson', idProp: 'ZCTA5', nameProp: 'NAME' },
};

export function shapefileOptionLabel(geoFilter: string): string {
  return SHAPEFILE_GEOMETRY[geoFilter as GeoFilterOption]
    ? 'Shapefile (.zip, boundaries + CSV table)'
    : 'CSV Attribute Table (.zip, no boundaries)';
}

type GeoJsonFeature = { properties?: Record<string, unknown> | null; geometry?: { type?: string; coordinates?: unknown } | null };

/** The boundary features for exactly the requested geography ids, one per id (first wins). */
export function selectBoundaries(geojson: { features?: GeoJsonFeature[] }, idProp: string, nameProp: string, ids: Set<string>): BoundaryFeature[] {
  const out = new Map<string, BoundaryFeature>();
  for (const f of geojson.features ?? []) {
    const id = f.properties?.[idProp] != null ? String(f.properties[idProp]) : '';
    const g = f.geometry;
    if (!id || !ids.has(id) || out.has(id) || !g) continue;
    if (g.type !== 'Polygon' && g.type !== 'MultiPolygon') continue;
    out.set(id, { id, name: String(f.properties?.[nameProp] ?? ''), geometry: g as BoundaryFeature['geometry'] });
  }
  return [...out.values()];
}

// Positive when the ring runs clockwise (y up). The shapefile spec wants outer rings clockwise, holes counter-clockwise;
// GeoJSON (RFC 7946) is the opposite.
function ringTurn(ring: number[][]): number {
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) s += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1]);
  return s;
}
function closed(ring: number[][]): number[][] {
  const a = ring[0], b = ring[ring.length - 1];
  return a[0] === b[0] && a[1] === b[1] ? ring : [...ring, a];
}
function shapefileRings(g: BoundaryFeature['geometry']): number[][][] {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const rings: number[][][] = [];
  for (const poly of polys) {
    poly.forEach((raw, k) => {
      const ring = closed(raw);
      const turn = ringTurn(ring);
      const wantClockwise = k === 0;
      rings.push((turn > 0) === wantClockwise ? ring : [...ring].reverse());
    });
  }
  return rings;
}

export function buildShapefileLayer(features: BoundaryFeature[]): { shp: Uint8Array; shx: Uint8Array; dbf: Uint8Array; prj: string; cpg: string } {
  const records = features.map((f) => shapefileRings(f.geometry));
  const contentLen = records.map((rings) => 44 + 4 * rings.length + 16 * rings.reduce((n, r) => n + r.length, 0));
  const shpLen = 100 + contentLen.reduce((n, c) => n + 8 + c, 0);
  const shxLen = 100 + 8 * features.length;
  const shp = new Uint8Array(shpLen);
  const shx = new Uint8Array(shxLen);
  const sv = new DataView(shp.buffer);
  const xv = new DataView(shx.buffer);
  let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
  const bboxes = records.map((rings) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const ring of rings) for (const [x, y] of ring) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
    xmin = Math.min(xmin, a); ymin = Math.min(ymin, b); xmax = Math.max(xmax, c); ymax = Math.max(ymax, d);
    return [a, b, c, d];
  });
  for (const [v, len] of [[sv, shpLen], [xv, shxLen]] as const) {
    v.setInt32(0, 9994, false); v.setInt32(24, len / 2, false); v.setInt32(28, 1000, true); v.setInt32(32, 5, true);
    v.setFloat64(36, xmin, true); v.setFloat64(44, ymin, true); v.setFloat64(52, xmax, true); v.setFloat64(60, ymax, true);
  }
  let off = 100;
  records.forEach((rings, i) => {
    xv.setInt32(100 + 8 * i, off / 2, false);
    xv.setInt32(104 + 8 * i, contentLen[i] / 2, false);
    sv.setInt32(off, i + 1, false);
    sv.setInt32(off + 4, contentLen[i] / 2, false);
    sv.setInt32(off + 8, 5, true);
    bboxes[i].forEach((n, k) => sv.setFloat64(off + 12 + 8 * k, n, true));
    sv.setInt32(off + 44, rings.length, true);
    sv.setInt32(off + 48, rings.reduce((n, r) => n + r.length, 0), true);
    let part = 0, p = off + 52 + 4 * rings.length;
    rings.forEach((ring, k) => {
      sv.setInt32(off + 52 + 4 * k, part, true);
      for (const [x, y] of ring) { sv.setFloat64(p, x, true); sv.setFloat64(p + 8, y, true); p += 16; }
      part += ring.length;
    });
    off += 8 + contentLen[i];
  });

  // dBASE III attribute table: GEOID (join key) and NAME
  const fields = [{ name: 'GEOID', len: 12 }, { name: 'NAME', len: 80 }];
  const hdrLen = 32 + 32 * fields.length + 1;
  const recLen = 1 + fields.reduce((n, f) => n + f.len, 0);
  const dbf = new Uint8Array(hdrLen + recLen * features.length + 1);
  const dv = new DataView(dbf.buffer);
  const now = new Date();
  dbf[0] = 0x03; dbf[1] = now.getFullYear() - 1900; dbf[2] = now.getMonth() + 1; dbf[3] = now.getDate();
  dv.setUint32(4, features.length, true); dv.setUint16(8, hdrLen, true); dv.setUint16(10, recLen, true);
  const te = new TextEncoder();
  fields.forEach((f, i) => { dbf.set(te.encode(f.name), 32 + 32 * i); dbf[32 + 32 * i + 11] = 0x43; dbf[32 + 32 * i + 16] = f.len; });
  dbf[hdrLen - 1] = 0x0d;
  features.forEach((f, i) => {
    let p = hdrLen + recLen * i;
    dbf[p++] = 0x20;
    [f.id, f.name].forEach((val, k) => {
      const bytes = te.encode(val).subarray(0, fields[k].len);
      dbf.fill(0x20, p, p + fields[k].len);
      dbf.set(bytes, p);
      p += fields[k].len;
    });
  });
  dbf[dbf.length - 1] = 0x1a;

  return {
    shp, shx, dbf,
    prj: 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]',
    cpg: 'UTF-8',
  };
}

/** The shapefile download: a boundary layer when `boundaries` has features, plus the full data table and a README. */
export function buildShapefileZip(rows: ExportRow[], boundaries: BoundaryFeature[] | null, suffix: string, geoFilter: string): Uint8Array<ArrayBuffer> {
  const enc = (s: string) => new TextEncoder().encode(s);
  const base = `nebraska-equity-atlas${suffix}`;
  const files: Array<{ name: string; data: Uint8Array }> = [];
  const have = boundaries && boundaries.length > 0 ? boundaries : null;
  const geoLabel = GEO_FILTER_LABELS[geoFilter as GeoFilterOption]?.stat ?? geoFilter;
  const lines: string[] = ['Nebraska Equity Atlas — Shapefile export', ''];
  if (have) {
    const layer = buildShapefileLayer(have);
    const stem = `${base}-boundaries`;
    files.push(
      { name: `${stem}.shp`, data: layer.shp }, { name: `${stem}.shx`, data: layer.shx }, { name: `${stem}.dbf`, data: layer.dbf },
      { name: `${stem}.prj`, data: enc(layer.prj) }, { name: `${stem}.cpg`, data: enc(layer.cpg) },
    );
    const withShape = new Set(have.map((b) => b.id));
    const missing = [...new Set(rows.map((r) => r.geography_id))].filter((id) => id && !withShape.has(id));
    lines.push(
      `${stem}.shp/.shx/.dbf/.prj/.cpg — polygon layer, one feature per geography in the data table (${geoLabel}) (${have.length} features, WGS84 longitude/latitude).`,
      `${base}-data.csv — the indicator data table (${rows.length.toLocaleString()} rows; every row is distinct, but an indicator with a further breakdown the export has no column for, such as industry sector, repeats its indicator/geography/race/year combination).`,
      '',
      'To map a value: add both to QGIS or ArcGIS and join the table to the layer on geography_id (table) = GEOID (layer).',
      'The join is one-to-many by design: each boundary is stored once, the table holds every row. Filter the table to one indicator, year and race group before styling.',
      missing.length > 0
        ? `Geographies in the table with no boundary polygon (kept in the table, absent from the layer): ${missing.slice(0, 50).join(', ')}${missing.length > 50 ? ` and ${missing.length - 50} more` : ''}.`
        : 'Every geography in the table has a boundary polygon.',
    );
  } else {
    lines.push(
      `${base}-data.csv — the indicator data table (${rows.length.toLocaleString()} rows).`,
      '',
      `No boundary geometry is shipped for this geography (${geoLabel}); boundaries exist for county and ZIP/ZCTA only. This ZIP therefore holds the attribute table only and no .shp/.shx/.dbf/.prj files.`,
      'Import the CSV into QGIS or ArcGIS as a table layer and join it to your own boundaries on geography_id.',
    );
  }
  lines.push('', 'The suppressed column marks cells that must NOT be used as estimates (small universe, high margin of error, top/bottom-coded, not published); suppression_reason says why. Any value on such a row is kept only for transparency.');
  files.push({ name: `${base}-data.csv`, data: enc(buildCsv(rows)) }, { name: 'README.txt', data: enc(lines.join('\r\n') + '\r\n') });
  return createZipBytes(files);
}

// ── Catalog: one row per indicator, years inside (R2) ───────────────────────────────────────────────
// The catalog lists SERIES (one per source file / vintage). Readers want INDICATORS: "Poverty rate" was ten rows.
// Series whose names differ only by a source / year qualifier (lib/indicator-display.ts groupIndicatorVariants) are one
// group inside the same canonical domain; the group's years are chips, latest year first and selected by default.
// The export is unchanged by grouping: it still covers every series of the listed indicators; the Years control narrows rows.

export const YEAR_MIN = 1980;
export const YEAR_MAX = 2030;
const seriesKey = (i: { domain: string; id: string }) => `${i.domain}|${i.id}`;
/** data-file text carries U+FFFD where an en dash was lost in encoding: show the dash */
const cleanVintage = (s: string) => s.replace(/\uFFFD/g, '–').replace(/\s+/g, ' ').trim();

/** The first and last year a series covers, read from data_year and every 4-digit year in its vintage text. */
export function seriesYears(i: { vintage?: string; data_year?: number | string }): { min: number | null; max: number | null } {
  const found: number[] = [];
  const dy = i.data_year != null ? Number(i.data_year) : NaN;
  if (Number.isFinite(dy)) found.push(dy);
  for (const m of String(i.vintage ?? '').matchAll(/\b(?:19|20)\d{2}\b/g)) found.push(Number(m[0]));
  return found.length ? { min: Math.min(...found), max: Math.max(...found) } : { min: null, max: null };
}

export type CatalogGroup = {
  key: string;
  /** the indicator title, full and unshortened */
  label: string;
  /** canonical domain slug shared by every variant */
  domain: string;
  /** the series of this indicator, latest year first */
  variants: IndicatorMeta[];
  /** `${domain}|${id}` of the variant shown first: the latest year */
  defaultId: string;
};

export function groupCatalog(list: IndicatorMeta[]): CatalogGroup[] {
  const position = new Map(list.map((i, n) => [seriesKey(i), n]));
  const byDomain = new Map<string, IndicatorMeta[]>();
  for (const i of list) {
    const d = canonicalOf(i);
    byDomain.set(d, [...(byDomain.get(d) ?? []), i]);
  }
  const out: CatalogGroup[] = [];
  for (const [domain, items] of byDomain) {
    const groups = groupIndicatorVariants(items.map((i) => ({ id: seriesKey(i), label: i.name ?? formatLabel(i.id), meta: i })));
    for (const g of groups) {
      const variants = g.variants
        .map((v) => v.item.meta)
        .sort((a, b) => (seriesYears(b).max ?? -1) - (seriesYears(a).max ?? -1) || b.rowCount - a.rowCount || position.get(seriesKey(a))! - position.get(seriesKey(b))!);
      // the title most of the series carry (the helper's shortest base can drop a word, e.g. "Poverty" for "Poverty rate")
      const bases = variants.map((v) => splitVintage(fullLabel(v.name, v.id)).base);
      const counts = new Map<string, number>();
      bases.forEach((b) => counts.set(b, (counts.get(b) ?? 0) + 1));
      const label = variants.length === 1 ? g.label : bases.reduce((best, b) => ((counts.get(b) ?? 0) > (counts.get(best) ?? 0) ? b : best), bases[0]);
      out.push({ key: g.key, label, domain, variants, defaultId: seriesKey(variants[0]) });
    }
  }
  return out.sort((a, b) => position.get(seriesKey(a.variants[0]))! - position.get(seriesKey(b.variants[0]))!);
}

/** Chip text per variant (`${domain}|${id}` -> text): the series' years / vintage, made unique inside the group. */
export function variantChipLabels(g: CatalogGroup): Record<string, string> {
  const base = (v: IndicatorMeta) => (v.vintage && /\d/.test(v.vintage) ? cleanVintage(v.vintage) : v.data_year ? String(v.data_year) : 'Year not listed');
  const text = g.variants.map(base);
  const dup = (arr: string[]) => arr.map((t, n) => arr.indexOf(t) !== n || arr.lastIndexOf(t) !== n);
  let cur = text;
  const apply = (extra: (v: IndicatorMeta) => string) => {
    const d = dup(cur);
    cur = cur.map((t, n) => (d[n] && extra(g.variants[n]) ? `${t} · ${extra(g.variants[n])}` : t));
  };
  if (dup(cur).some(Boolean)) apply((v) => splitVintage(fullLabel(v.name, v.id)).qualifier ?? '');
  if (dup(cur).some(Boolean)) apply((v) => (v.source ?? '').trim());
  if (dup(cur).some(Boolean)) cur = cur.map((t, n) => (dup(cur)[n] ? `${t} · series ${n + 1}` : t));
  return Object.fromEntries(g.variants.map((v, n) => [seriesKey(v), cur[n]]));
}

export type YearSelection = { mode: 'all' } | { mode: 'latest' } | { mode: 'range'; from: number; to: number };

/** The years offered in the Years control: every year the listed series cover (within 1980-2030), newest first. */
export function yearOptionsFor(list: Array<{ vintage?: string; data_year?: number | string }>): number[] {
  const s = new Set<number>();
  for (const i of list) {
    const { min, max } = seriesYears(i);
    if (min == null || max == null) continue;
    for (let y = Math.max(min, YEAR_MIN); y <= Math.min(max, YEAR_MAX); y++) s.add(y);
  }
  return [...s].sort((a, b) => b - a);
}

/** The first and last year covered by a set of series (data_year and vintage text of all of them). */
export function groupYearSpan(list: Array<{ vintage?: string; data_year?: number | string }>): { min: number | null; max: number | null } {
  const ys = list.map(seriesYears).flatMap((y) => (y.min == null || y.max == null ? [] : [y.min, y.max]));
  return ys.length ? { min: Math.min(...ys), max: Math.max(...ys) } : { min: null, max: null };
}

/**
 * Keep a chosen year range valid for the years currently offered: each end snaps to the nearest offered year and from <= to.
 * (Changing the domain or search changes the offered years; a stale range would show one thing and export another.)
 */
export function clampYearRange(from: number, to: number, offered: number[]): { from: number; to: number } {
  if (offered.length === 0) return { from: Math.min(from, to), to: Math.max(from, to) };
  const nearest = (y: number) => offered.reduce((best, o) => (Math.abs(o - y) < Math.abs(best - y) || (Math.abs(o - y) === Math.abs(best - y) && o < best) ? o : best), offered[0]);
  const a = nearest(from), b = nearest(to);
  return { from: Math.min(a, b), to: Math.max(a, b) };
}

/** Share of a series' rows a Years choice keeps, for the row / size estimate (1 when the series has no listed years). */
export function yearShare(i: { vintage?: string; data_year?: number | string }, sel: YearSelection): number {
  if (sel.mode === 'all') return 1;
  const { min, max } = seriesYears(i);
  if (min == null || max == null) return 1;
  const span = max - min + 1;
  if (sel.mode === 'latest') return 1 / span;
  return Math.max(0, Math.min(sel.to, max) - Math.max(sel.from, min) + 1) / span;
}

/**
 * Apply the Years choice to export rows. latest: per indicator / geography / race / measure only the newest year
 * (a series with no known year, year 0, is kept as is). range: rows inside from..to, inclusive (unknown years drop out).
 */
export function applyYearSelection(rows: ExportRow[], sel: YearSelection): ExportRow[] {
  if (sel.mode === 'all') return rows;
  if (sel.mode === 'range') return rows.filter((r) => r.year >= sel.from && r.year <= sel.to);
  const k = (r: ExportRow) => `${r.domain}|${r.indicator_id}|${r.geography_id}|${r.race_group}|${r.measure}`;
  const newest = new Map<string, number>();
  for (const r of rows) if (r.year > 0 && r.year > (newest.get(k(r)) ?? 0)) newest.set(k(r), r.year);
  return rows.filter((r) => (newest.has(k(r)) ? r.year === newest.get(k(r)) : r.year === 0));
}

/** The Source cell: the source name, linked to its glossary entry where one exists. */
function renderSource(src: string | undefined) {
  if (!src) return '—';
  // 2026-12-17: extended the BRFSS pattern below to 3 more sources
  // interpretability-audit researched real public methodology for
  // (ACLU Nebraska/Vera Institute traffic-stop data, Eviction Lab) or
  // honestly disclosed the lack of one for (the internal eviction-risk
  // tiers) -- same wiring pattern, just more entries.
  const key = /brfss/i.test(src)
    ? 'brfss'
    : /aclu|vera institute/i.test(src)
    ? 'ne-traffic-stop-data'
    : /evictionlab/i.test(src)
    ? 'eviction-lab'
    : /cx__dl_trackc_nea_housing_precarity/i.test(src)
    ? 'eviction-risk-tier'
    : null;
  return key ? <GlossaryTerm glossaryKey={key}>{src}</GlossaryTerm> : src;
}

export default function DownloadsClient() {
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [meta, setMeta] = useState<DownloadsMeta | null>(null);
  // the registry says which series' sources publish no precision: those rows are marked in the list (the same words as Results and Analyze)
  const [precisionRegistry, setPrecisionRegistry] = useState<Registry | null>(null);
  useEffect(() => {
    let live = true;
    loadIndicatorRegistry().then((r) => { if (live) setPrecisionRegistry(r); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const [activeDomain, setActiveDomain] = useState<string>('all');
  const [format, setFormat] = useState<ExportFormat>('xlsx');

  // D1: Race group filter — all selected by default
  const [selectedRaces, setSelectedRaces] = useState<string[]>(RACE_GROUPS.map(g => g.code));

  // D2: Geography filter
  const [geoFilter, setGeoFilter] = useState<GeoFilterOption>('state');
  const [geoId, setGeoId] = useState('');

  // D11: Indicator search
  const [search, setSearch] = useState('');
  // Years control (R2): which years of every listed series the download keeps
  const [yearMode, setYearMode] = useState<'all' | 'latest' | 'range'>('all');
  const [yearFrom, setYearFrom] = useState<number | null>(null);
  const [yearTo, setYearTo] = useState<number | null>(null);
  // chip choice per indicator group: which series the row shows (latest year by default)
  const [pickedVariant, setPickedVariant] = useState<Record<string, string>>({});

  // Gate URL write-back until after the initial URL read completes
  const hasReadUrl = useRef(false);

  // D5: Pre-populate from URL params (indicator IDs, geo, race groups, domain)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const geo = params.get('geo');
    const geoIdParam = params.get('geo_id');
    const domainParam = params.get('domain');
    const raceParam = params.get('race_groups');
    // 2026-12-17: this whitelist was missing the 5 geo levels 9da0d93 added to the dropdown/
    // export logic (us, cbsa, county_subdivision, school, district) -- found live: navigating to
    // ?geo=school&domain=education loaded with Geography silently reset to "State (Nebraska)",
    // and the URL-sync effect below then rewrote the address bar to strip geo=school entirely,
    // with no warning. Anyone who bookmarked, shared, or reloaded a Downloads link filtered to
    // one of these 5 levels lost that filter silently.
    if (geo && ['state', 'county', 'zip', 'qct', 'city', 'us', 'cbsa', 'county_subdivision', 'school', 'district'].includes(geo)) {
      setGeoFilter(geo as GeoFilterOption);
    }
    if (geoIdParam) setGeoId(geoIdParam);
    if (domainParam) setActiveDomain(domainParam);
    if (raceParam) {
      const races = raceParam.split(',').filter(r => RACE_GROUPS.some(g => g.code === r));
      if (races.length) setSelectedRaces(races);
    }
    hasReadUrl.current = true;
  }, []);

  // D1: Sync race_groups[] to URL params after initial read
  useEffect(() => {
    if (!hasReadUrl.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (selectedRaces.length === RACE_GROUPS.length) {
      params.delete('race_groups');
    } else {
      params.set('race_groups', selectedRaces.join(','));
    }
    const qs = params.toString();
    window.history.replaceState({}, '', window.location.pathname + (qs ? '?' + qs : ''));
  }, [selectedRaces]);

  // D2: Sync geo/geo_id to URL params after initial read
  useEffect(() => {
    if (!hasReadUrl.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (geoFilter !== 'state') {
      params.set('geo', geoFilter);
    } else {
      params.delete('geo');
    }
    if (geoId) {
      params.set('geo_id', geoId);
    } else {
      params.delete('geo_id');
    }
    const qs = params.toString();
    window.history.replaceState({}, '', window.location.pathname + (qs ? '?' + qs : ''));
  }, [geoFilter, geoId]);

  useEffect(() => {
    fetchData('/data/downloads_meta.json')
      .then((r) => r.json())
      .then((raw: DownloadsMeta) => {
        // The catalog and its totals are used exactly as downloads_meta.json states them (one source, no id special-casing):
        // the Rows tile therefore equals the home / registry total whenever the generators ran together.
        setMeta(raw);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const domains = useMemo(() => {
    if (!meta) return [];
    // one list for the whole site: the 14 canonical slugs of domains_meta.json (data-guards), never the legacy tags
    const d = new Set(meta.indicators.map((i) => canonicalOf(i)));
    return CANONICAL_DOMAINS.filter((dom) => d.has(dom));
  }, [meta]);

  // technical row-domain tags (`${row.domain}|${id}` is how rows match catalog entries) behind the selected canonical domain
  const techDomains = useMemo(() => {
    if (!meta || activeDomain === 'all') return null;
    return new Set(meta.indicators.filter((i) => canonicalOf(i) === activeDomain).map((i) => i.domain));
  }, [meta, activeDomain]);

  const filtered = useMemo(() => {
    if (!meta) return [];
    let list = activeDomain === 'all'
      ? meta.indicators
      : meta.indicators.filter((i) => canonicalOf(i) === activeDomain);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(i =>
        (i.name ?? formatLabel(i.id)).toLowerCase().includes(q) ||
        i.id.toLowerCase().includes(q) ||
        (i.description ?? '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [meta, activeDomain, search]);

  // one row per indicator (R2): the filtered series are grouped, paging and counts are over indicators
  const groups = useMemo(() => groupCatalog(filtered), [filtered]);
  const yearOptions = useMemo(() => yearOptionsFor(filtered), [filtered]);
  const yearSel: YearSelection = useMemo(() => {
    if (yearMode !== 'range') return { mode: yearMode };
    const hi = yearTo ?? yearOptions[0] ?? YEAR_MAX;
    const lo = yearFrom ?? yearOptions[yearOptions.length - 1] ?? YEAR_MIN;
    return { mode: 'range', ...clampYearRange(lo, hi, yearOptions) };
  }, [yearMode, yearFrom, yearTo, yearOptions]);

  // paging: search/filter run on the full catalog in memory, only one page of rows is rendered
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [activeDomain, search]);
  const pageCount = Math.max(1, Math.ceil(groups.length / CATALOG_PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageGroups = useMemo(
    () => groups.slice((safePage - 1) * CATALOG_PAGE_SIZE, safePage * CATALOG_PAGE_SIZE),
    [groups, safePage],
  );

  // Row estimate for the selected geography level: newer (sharded) indicators carry exact per-level row counts
  // (divided by the number of geographies at that level when a single geography is chosen); legacy catalog
  // entries only have one flat total across levels.
  const filteredRowCount = useMemo(() => {
    const level = GEO_FILTER_TO_SHARD_LEVEL[geoFilter];
    const geos = level && geoId.trim() ? Math.max(1, meta?.shardGeos?.[level] ?? 1) : 1;
    return Math.round(filtered.reduce((sum, i) => sum + (i.levels && level ? (i.levels[level] ?? 0) / geos : i.rowCount) * yearShare(i, yearSel), 0));
  }, [filtered, geoFilter, geoId, meta, yearSel]);

  const fileToDomain = useMemo(
    () => (meta ? buildFileToDomain(meta.domainFiles) : {}),
    [meta],
  );

  function toggleRace(code: string) {
    setSelectedRaces(prev =>
      prev.includes(code) ? prev.filter(c => c !== code) : [...prev, code]
    );
  }

  async function handleExport() {
    if (!meta || exporting) return;
    setExporting(true);
    try {
      // D2: select files based on geography filter
      let filesToFetch: string[];
      if (activeDomain === 'all') {
        const all = new Set<string>(['/data/geo_indicators_health.json']);
        Object.values(meta.domainFiles).forEach((files) => files.forEach((f) => all.add(f)));
        // A file whose name gives no geo-level signal (classifyFile() returns undefined) is
        // always included here rather than excluded -- see classifyFile()'s comment -- and the
        // row-level resolveGeo() filter a few lines below is what actually decides inclusion.
        filesToFetch = [...all].filter(f => { const c = classifyFile(f); return c === geoFilter || c === undefined; });
      } else {
        const domainFiles = [...new Set([...(techDomains ?? [])].flatMap((t) => meta.domainFiles[t] ?? []))];
        filesToFetch = domainFiles.filter(f => { const c = classifyFile(f); return c === geoFilter || c === undefined; });
        // health domain uses the mixed health.json file for state-level
        if (geoFilter === 'state' && activeDomain === 'health' && !filesToFetch.includes('/data/geo_indicators_health.json')) {
          filesToFetch = ['/data/geo_indicators_health.json', ...filesToFetch];
        }
      }

      // DL-9: inject supplemental geo files not listed in meta.domainFiles
      const supplemental = (GEO_SUPPLEMENTAL_FILES[geoFilter] ?? []).filter(f => !filesToFetch.includes(f));
      filesToFetch = [...filesToFetch, ...supplemental];

      const results = await Promise.all(
        filesToFetch.map((file) =>
          fetchData(file).then((r) => r.json()).then((rows: RawRow[]) => ({ file, rows }))
        )
      );

      let exportRows: ExportRow[] = [];
      for (const { file, rows } of results) {
        // BUG (downloads-audit, 2026-12-17): canonical_extended.json's 77 "highlights" rows use
        // a WIDE schema -- one row per indicator_id with separate black/white numeric columns --
        // instead of the long/tidy schema (raceth_label + value) every other wired file uses.
        // mapRaw() only reads the long schema, so every row from this file exported with
        // value: null, race_group: '' -- confirmed live on 3 sampled ids, including the only
        // source for the entire Geographic domain. Expand each row into up to 2 long-form rows
        // (Black, White) before the normal per-row processing below.
        //
        // geo_code_long is hardcoded to Nebraska's state FIPS and geo_type to 'state' for every
        // row, overriding the source's own geography_level -- confirmed none of these 77 rows
        // carry an actual county/tract/zcta identifier field anywhere; a geography_level of
        // 'county' or 'tract' here describes the SCOPE of the underlying analysis (e.g. "range
        // across census tracts"), not a specific geography, so every row is really one
        // Nebraska-wide summary statistic regardless of that label -- tagging it by the literal
        // geography_level value would wrongly exclude these rows from the State geography filter
        // and leak a bogus single '31' row into County/Tract filters instead.
        const expandedRows: RawRow[] =
          file === '/data/canonical_extended.json'
            ? rows.flatMap((row) => {
                const year = row.vintage_year ?? (extractYear(row.vintage) || undefined);
                const base = { ...row, geo_code_long: '31', geo_type: 'state', year };
                return [
                  { ...base, raceth_label: 'Black', value: row.black },
                  { ...base, raceth_label: 'White', value: row.white },
                ];
              })
            : rows;
        for (const row of expandedRows) {
          const id = row.indicator_id ?? row.indicator ?? '';
          const domain = getRowDomain(file, id, row, fileToDomain);
          if (techDomains && !techDomains.has(domain)) continue;
          // Row-level geography safety check: classifyFile() picks files by filename, but
          // several files are schema-mixed across geo levels (national/state/CBSA/county/ZCTA
          // rows all in one file) -- a file classified "state" can still contain mostly non-
          // state rows. This confirms each row's OWN geo_type/geography_level actually matches
          // the requested level before including it. Rows with no determinable level
          // (classifyGeoLevel/resolveGeo return undefined for anything unrecognized) are passed
          // through rather than dropped, so this only tightens accuracy, never silently removes
          // previously-included data.
          // College Scorecard rows are institution-level: the closest download geography is 'school'
          const resolvedRow = resolveGeo(row.geography_level === 'institution' ? { ...row, geo_type: 'school' } : row);
          if (resolvedRow.level !== undefined && resolvedRow.level !== GEO_FILTER_TO_LEVEL[geoFilter]) continue;
          // D2: filter by specific geo_id if provided -- normalize both sides so a composite
          // geo_code_long ("4000000000031055") correctly matches a plain 5-digit FIPS ("31055")
          // instead of failing a raw .startsWith() comparison. Falls back to the raw id when the
          // level can't be determined, rather than guessing a level to normalize against.
          if (geoId) {
            const comparableId = resolvedRow.level !== undefined ? resolvedRow.id : (row.geo_code_long ?? row.geography_id ?? row.geo_id ?? '');
            if (comparableId !== geoId) continue;
          }
          exportRows.push(mapRaw(row, domain));
        }
      }

      // Newer-pipeline rows for the chosen geography (shards). Domain comes from the row itself.
      const shardPlan = await planShardLoad(geoFilter, geoId, activeDomain);
      // too large for one in-browser download: stop before building anything (a missing geography is not an error: legacy rows may still exist)
      if (shardPlan && shardPlan.rows > MAX_SHARD_EXPORT_ROWS && shardPlan.message) { alert(shardPlan.message); return; }
      if (shardPlan && shardPlan.ids.length > 0) {
        const failures = await fetchShardRows(shardPlan.level, shardPlan.ids, (rows) => {
          for (const row of rows) {
            const domain = (row.domain as string | undefined) ?? 'other';
            if (techDomains && !techDomains.has(domain)) continue;
            exportRows.push(mapShardRow(row, domain));
          }
        });
        if (failures.length > 0) { alert(shardFailureMessage(failures)); return; }
      }

      // Catalog-membership filter: some ids (poverty_rate, total_population, owner_occupancy_rate
      // confirmed live) were deliberately left out of downloads_meta.json's indicators[] as
      // ambiguous/unresolved, but the export loop above only filters rows by domain, never checks
      // whether the row's own id is actually in the catalog -- so those excluded ids still leaked
      // into every export regardless. The catalog decision and the export are two separate code
      // paths that must agree; this is the one place that enforces it.
      //
      // Built from `filtered` (not `meta.indicators` directly) so the search box's own filtering
      // is enforced here too -- found live: searching "trends.homeownership_rate" showed "1
      // indicator * 60 rows" in the preview, but Download ignored `search` entirely and exported
      // the full unfiltered domain (9,717 rows across 69 unrelated indicators), silently giving
      // the user something completely different from what the UI told them they were about to
      // get. `filtered` already combines activeDomain + search correctly for the preview; reusing
      // it here means the preview and the export can never diverge again, by construction, rather
      // than needing the search condition duplicated and kept in sync by hand.
      const catalogIds = new Set(filtered.map(i => `${i.domain}|${i.id}`));
      exportRows = exportRows.filter(r => catalogIds.has(`${r.domain}|${r.indicator_id}`));

      // BUG (found 2026-12-18): indicator_name above was always formatLabel(id) from mapRaw(),
      // which only reformats a dotted or underscored id -- a bare short code like "DEM003",
      // "WF008", or "SS001" has neither, so formatLabel() returns it unchanged. The on-screen
      // table shows the correct name (reads ind.name straight from the catalog), but every one
      // of this round's newly-backfilled short-code indicators exported with the literal raw
      // code in the indicator_name column instead. Every row here has already survived the
      // catalogIds filter above, so a matching catalog entry (and its real name) is guaranteed
      // to exist; overwrite with it instead of re-deriving a label from the id.
      const catalogNames = new Map(filtered.map(i => [`${i.domain}|${i.id}`, i.name]));
      // Units: the catalog carries the registry's reader-facing unit text (indicator_labels.json), so the unit
      // column is the same vocabulary for every pipeline instead of whatever string each producer wrote
      // ('percent', 'dollars', 'persons_per_household', ...). Entries without a registry unit keep the row's own.
      const catalogUnits = new Map(filtered.map(i => [`${i.domain}|${i.id}`, (i as { unit?: string }).unit]));
      const catalogCanon = new Map(filtered.map(i => [`${i.domain}|${i.id}`, canonicalOf(i)]));
      // per row: the registry's unit of the exported VALUE for this (indicator, measure) (lib/export-units.ts); a 0-1 proportion is exported as "proportion (0 to 1)", not "percent"
      const exportRegistry = await loadIndicatorRegistry().catch(() => null);
      exportRows = applyExportUnits(exportRows, exportRegistry, catalogUnits);
      exportRows = exportRows.map(r => {
        const key = `${r.domain}|${r.indicator_id}`;
        // the exported domain column is the canonical domain, never the legacy tag ('zcta', 'other', 'geographic' ...)
        return { ...r, indicator_name: catalogNames.get(key) || r.indicator_name, domain: catalogCanon.get(key) || canonicalDomain(r.domain) };
      });

      // D1: filter by selected race groups
      const allRacesSelected = selectedRaces.length === RACE_GROUPS.length;
      if (!allRacesSelected && selectedRaces.length > 0) {
        exportRows = exportRows.filter(r => {
          const rg = r.race_group;
          return RACE_GROUPS.some(g => selectedRaces.includes(g.code) && g.match(rg));
        });
      }

      // the group is named for what it is (Two or more races; Asian and Pacific Islander combined) in every format
      exportRows = exportRows.map(r => ({ ...r, race_group: exportRaceLabel(r, precisionRegistry) }));

      // identical rows can arrive from more than one source file: every format gets each row once
      exportRows = dedupeExportRows(exportRows).rows;

      // Years control: all years of every series (default), the newest year of each series, or a range
      exportRows = applyYearSelection(exportRows, yearSel);
      if (exportRows.length === 0) {
        alert('No rows match the years you chose. Pick "All years" or a wider range and try again.');
        return;
      }

      const suffix = activeDomain !== 'all' ? `-${activeDomain}` : '';

      if (format === 'csv') {
        triggerDownload(new Blob([buildCsv(exportRows)], { type: 'text/csv;charset=utf-8' }), `nebraska-equity-atlas${suffix}.csv`);
      } else if (format === 'shapefile') {
        const spec = SHAPEFILE_GEOMETRY[geoFilter];
        let boundaries: BoundaryFeature[] | null = null;
        if (spec) {
          // boundary geometry already ships for the maps; only the geographies in this export are written
          const res = await fetchData(spec.path);
          if (!res.ok) {
            alert('The boundary file could not be loaded, so the shapefile was not created. Please try again.');
            return;
          }
          boundaries = selectBoundaries(await res.json(), spec.idProp, spec.nameProp, new Set(exportRows.map((r) => r.geography_id)));
        }
        triggerDownload(
          new Blob([buildShapefileZip(exportRows, boundaries, suffix, geoFilter)], { type: 'application/zip' }),
          `nebraska-equity-atlas${suffix}.zip`
        );
      } else if (format === 'pdf') {
        const html = buildPdfHtml(exportRows, suffix);
        const win = window.open('', '_blank');
        if (win) {
          win.document.write(html);
          win.document.close();
        } else {
          // 2026-12-17: unlike every other format (blob+anchor-download, immune to popup
          // blockers), PDF Report uses window.open(), which many browsers block outside a
          // "trusted" click context -- the `exporting` state still correctly resets via the
          // `finally` block below, so the UI never hangs, but there was previously zero
          // user-facing indication that anything had gone wrong: the button would just do
          // nothing. Making the failure visible, not switching this format to blob+anchor.
          alert('Your browser blocked the PDF report popup. Please allow popups for this site and try again.');
        }
      } else if (format === 'json') {
        triggerDownload(new Blob([buildJson(exportRows)], { type: 'application/json' }), `nebraska-equity-atlas${suffix}.json`);
      } else if (format === 'geojson') {
        triggerDownload(new Blob([buildGeoJson(exportRows, geoFilter)], { type: 'application/geo+json' }), `nebraska-equity-atlas${suffix}.geojson`);
      } else {
        // xlsx: a real OpenXML package
        triggerDownload(
          new Blob([buildXlsx(exportRows)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
          `nebraska-equity-atlas${suffix}.xlsx`
        );
      }
    } finally {
      setExporting(false);
    }
  }

  if (loading) {
    return (
      <div className="container" style={{ padding: 'var(--space-8) var(--space-4)', textAlign: 'center' }}>
        <p style={{ color: 'var(--g-ink-light)' }}>Loading downloads catalog…</p>
      </div>
    );
  }

  if (!meta) {
    return (
      <div className="container" style={{ padding: 'var(--space-8) var(--space-4)', textAlign: 'center' }}>
        <p style={{ color: 'var(--g-error)' }}>Failed to load downloads catalog.</p>
      </div>
    );
  }

  return (
    <div className="container dl-root" style={{ padding: 'var(--space-8) var(--space-4)' }}>
      {/* Summary tiles */}
      <div className="stat-tiles">
        <div className="stat-tile">
          <div className="stat-tile__value">{(meta.indicatorHeadline ?? meta.totalIndicators).toLocaleString()}</div>
          <div className="stat-tile__label">Indicators available</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile__value">{meta.totalRows.toLocaleString()}</div>
          <div className="stat-tile__label">Total data rows</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile__value">{domains.length}</div>
          <div className="stat-tile__label">Domains covered</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile__value">NE</div>
          <div className="stat-tile__label">Geography ({GEO_FILTER_LABELS[geoFilter].stat})</div>
        </div>
      </div>
      {(meta.downloadOnlyCount || meta.legacyCount) ? (
        <p style={{ fontSize: '0.82rem', color: 'var(--g-ink-light)', margin: 'var(--space-2) 0 0' }}>
          The indicator count is the number of indicators in the Nebraska Equity Atlas indicator registry.
          {meta.downloadOnlyCount ? <> It includes {meta.downloadOnlyCount} school-level download-only series (college institutions) that are not shown on the results pages.</> : null}
          {meta.legacyCount ? <> Not counted: {meta.legacyCount} legacy files, older curated series that are listed below for download but are not in the registry.</> : null}
        </p>
      ) : null}

      {/* Domain filter */}
      <div className="downloads-domain-filter">
        <span className="downloads-domain-filter__label">Filter by domain:</span>
        <div className="topic-pills" style={{ margin: 0 }}>
          <button
            className="topic-pill"
            style={{
              background: activeDomain === 'all' ? 'var(--g-primary-darker)' : 'var(--g-bg-light)',
              color: activeDomain === 'all' ? '#fff' : 'var(--g-ink)',
              border: 'none',
              cursor: 'pointer',
              fontFamily: 'var(--font-body)',
            }}
            onClick={() => setActiveDomain('all')}
          >
            All Domains
          </button>
          {domains.map((d) => (
            <button
              key={d}
              className={`topic-pill topic-pill--${d}`}
              style={{
                cursor: 'pointer',
                border: 'none',
                fontFamily: 'var(--font-body)',
                opacity: activeDomain !== 'all' && activeDomain !== d ? 0.45 : 1,
                fontWeight: activeDomain === d ? 700 : undefined,
              }}
              onClick={() => setActiveDomain(activeDomain === d ? 'all' : d)}
            >
              {domainLabel(d)}
            </button>
          ))}
        </div>
      </div>

      {/* D2: Geography filter */}
      <div style={{ marginTop: 'var(--space-5)', display: 'flex', flexWrap: 'wrap', gap: 'var(--space-4)', alignItems: 'flex-end' }}>
        <div>
          <label htmlFor="dl-geo" style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-1)' }}>
            Geography level:
          </label>
          <select
            id="dl-geo"
            value={geoFilter}
            onChange={(e) => { setGeoFilter(e.target.value as GeoFilterOption); setGeoId(''); }}
            style={{ padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-sm)', border: '2px solid var(--g-border)', fontFamily: 'var(--font-body)', fontSize: '0.9rem' }}
          >
            {(Object.keys(GEO_FILTER_LABELS) as GeoFilterOption[]).map(opt => (
              <option key={opt} value={opt}>{GEO_FILTER_LABELS[opt].option}</option>
            ))}
          </select>
        </div>
        {geoFilter === 'county' && (
          <div>
            <label htmlFor="dl-geo-county" style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-1)' }}>
              County (optional):
            </label>
            <select
              id="dl-geo-county"
              value={geoId}
              onChange={(e) => setGeoId(e.target.value)}
              style={{ padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-sm)', border: '2px solid var(--g-border)', fontFamily: 'var(--font-body)', fontSize: '0.9rem', minWidth: '200px' }}
            >
              <option value="">All 93 counties</option>
              {NE_COUNTIES.map(c => (
                <option key={c.fips} value={c.fips}>{c.name} ({c.fips})</option>
              ))}
            </select>
          </div>
        )}
        {geoFilter !== 'state' && geoFilter !== 'county' && geoFilter !== 'us' && (
          <div>
            <label htmlFor="dl-geo-id" style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-1)' }}>
              {GEO_FILTER_LABELS[geoFilter].idLabel}:
            </label>
            <input
              id="dl-geo-id"
              type="text"
              value={geoId}
              onChange={(e) => setGeoId(e.target.value)}
              placeholder={GEO_FILTER_LABELS[geoFilter].idPlaceholder}
              style={{ padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-sm)', border: '2px solid var(--g-border)', fontFamily: 'var(--font-body)', fontSize: '0.9rem', width: '160px' }}
            />
          </div>
        )}
      </div>

      {/* D1: Race group filter */}
      <div style={{ marginTop: 'var(--space-4)' }}>
        <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-2)' }}>
          Race / Ethnicity groups:
          <button
            onClick={() => setSelectedRaces(RACE_GROUPS.map(g => g.code))}
            style={{ marginLeft: 'var(--space-3)', fontSize: '0.78rem', color: 'var(--g-primary)', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
          >
            All
          </button>
          <button
            onClick={() => setSelectedRaces([])}
            style={{ marginLeft: 'var(--space-2)', fontSize: '0.78rem', color: 'var(--g-ink-light)', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}
          >
            None
          </button>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
          {RACE_GROUPS.map(g => (
            <label key={g.code} className="dl-race-pill" style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.85rem', cursor: 'pointer', padding: '4px 10px', borderRadius: '999px', border: '1.5px solid var(--g-border)', background: selectedRaces.includes(g.code) ? 'var(--g-primary)' : 'var(--g-bg-light)', color: selectedRaces.includes(g.code) ? '#fff' : 'var(--g-ink)' }}>
              <input
                type="checkbox"
                checked={selectedRaces.includes(g.code)}
                onChange={() => toggleRace(g.code)}
                style={{ position: 'absolute', opacity: 0, width: 0, height: 0 }}
              />
              {g.label}
            </label>
          ))}
        </div>
      </div>

      {/* Export bar */}
      <div className="downloads-export-bar" style={{ marginTop: 'var(--space-5)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
          <label htmlFor="dl-format" style={{ fontWeight: 600, fontSize: '0.9rem' }}>
            Format:
          </label>
          <select
            id="dl-format"
            value={format}
            onChange={(e) => setFormat(e.target.value as typeof format)}
            style={{
              padding: 'var(--space-2) var(--space-3)',
              borderRadius: 'var(--radius-sm)',
              border: '2px solid var(--g-border)',
              fontFamily: 'var(--font-body)',
              fontSize: '0.9rem',
              maxWidth: '100%',
            }}
          >
            {EXPORT_FORMATS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.value === 'shapefile' ? shapefileOptionLabel(geoFilter) : f.label}
              </option>
            ))}
          </select>
          {/* 2026-12-17: GeoJSON only has real point geometry at the County level
              (ResultsChoroplethMap/export logic's COUNTY_CENTROIDS lookup) -- every other
              geography level's "GeoJSON" export has geometry: null on every feature, with
              nothing in the UI saying so before the download starts. */}
          {format === 'geojson' && geoFilter !== 'county' && (
            <span style={{ fontSize: '0.8rem', color: 'var(--g-ink-light)', maxWidth: 280 }}>
              GeoJSON currently includes real point geometry only at the County level — other geographies export the same data without coordinates.
            </span>
          )}
          <label htmlFor="dl-years" style={{ fontWeight: 600, fontSize: '0.9rem' }}>
            Years:
          </label>
          <select
            id="dl-years"
            value={yearMode}
            onChange={(e) => {
              const m = e.target.value as 'all' | 'latest' | 'range';
              setYearMode(m);
              if (m === 'range') { setYearTo(yearOptions[0] ?? null); setYearFrom(yearOptions[Math.min(4, yearOptions.length - 1)] ?? null); }
            }}
            style={{ padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-sm)', border: '2px solid var(--g-border)', fontFamily: 'var(--font-body)', fontSize: '0.9rem', maxWidth: '100%' }}
          >
            <option value="all">All years of each series</option>
            <option value="latest">Latest year of each series</option>
            <option value="range">Choose a range of years</option>
          </select>
          {yearMode === 'range' && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
              <label htmlFor="dl-year-from" style={{ fontSize: '0.85rem' }}>From</label>
              <select id="dl-year-from" value={yearSel.mode === 'range' ? yearSel.from : ''} onChange={(e) => setYearFrom(Number(e.target.value))} style={{ padding: 'var(--space-1) var(--space-2)', border: '2px solid var(--g-border)', borderRadius: 'var(--radius-sm)' }}>
                {[...yearOptions].reverse().map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
              <label htmlFor="dl-year-to" style={{ fontSize: '0.85rem' }}>to</label>
              <select id="dl-year-to" value={yearSel.mode === 'range' ? yearSel.to : ''} onChange={(e) => setYearTo(Number(e.target.value))} style={{ padding: 'var(--space-1) var(--space-2)', border: '2px solid var(--g-border)', borderRadius: 'var(--radius-sm)' }}>
                {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </span>
          )}
        </div>
        <button
          className="btn btn--primary"
          onClick={handleExport}
          disabled={exporting || selectedRaces.length === 0}
          style={{ opacity: (exporting || selectedRaces.length === 0) ? 0.6 : 1 }}
        >
          {exporting
            ? <><Icon icon={Hourglass} /> Preparing download…</>
            : selectedRaces.length === 0
            ? 'Select at least one race group'
            : (() => {
                const rowCount = selectedRaces.length < RACE_GROUPS.length ? Math.round(filteredRowCount * selectedRaces.length / RACE_GROUPS.length) : filteredRowCount;
                const bytesPerRow = format === 'json' || format === 'geojson' ? 260 : format === 'xlsx' ? 180 : 150;
                const mb = Math.round(rowCount * bytesPerRow / 1048576 * 10) / 10;
                const sizeLabel = mb < 0.1 ? '' : mb < 1 ? ` · ~${Math.round(mb * 1000) / 1000} MB` : ` · ~${mb} MB`;
                return `↓ Download ${groups.length.toLocaleString()} indicator${groups.length !== 1 ? 's' : ''} (${filtered.length.toLocaleString()} series) · ${rowCount.toLocaleString()} rows${sizeLabel}`;
              })()}
        </button>
      </div>
      {/*
       * 2026-12-17: this row/size estimate is computed from each indicator's catalog rowCount --
       * a single flat total across every geography level that indicator has data for -- and never
       * reflects the Geography level filter above, since downloads_meta.json has no per-geography
       * breakdown to compute from. Adding geoFilter to a useMemo's dependency list wouldn't fix
       * this: the computation itself doesn't reference geoFilter, so its output can't change.
       * A real fix means extending the catalog with per-geography-level row counts at build time
       * -- a data-pipeline change, not a component-level one. Labeling the number honestly here
       * instead, so it's not read as reflecting the current geography selection.
       */}
      <p style={{ fontSize: '0.8rem', color: 'var(--g-ink-light)', marginTop: 'var(--space-2)', marginBottom: 0 }}>
        Row counts for the newer Census-sourced indicators are estimated for &quot;{GEO_FILTER_LABELS[geoFilter].option}&quot;{geoId.trim() ? ' and the geography you entered' : ''}; older indicators show their total across all geography levels, so the actual export may contain fewer rows.
      </p>

      {/* Data quality note */}
      <p style={{ fontSize: '0.82rem', color: 'var(--g-ink-light)', marginTop: 'var(--space-4)', marginBottom: 0 }}>
        <strong>Data quality note:</strong> Estimates are flagged as suppressed (with a reason in the suppression_reason column) when a group&apos;s
        denominator is under 100, when the margin of error is more than 40% of the estimate, or when a zero percentage has a margin of error above 9 points. Every export has a <code>suppressed</code> column; a value on a row where suppressed is true must not be used as an estimate.
        {geoFilter !== 'state' && (
          <> Geography filter applied: <strong>{GEO_FILTER_LABELS[geoFilter].option}</strong>{geoId ? ` — ID: ${geoId}` : ' (all)'}.</>
        )}
      </p>

      {/* D11: Indicator search */}
      <div style={{ marginTop: 'var(--space-5)' }}>
        <label htmlFor="dl-search" style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-1)' }}>
          Search indicators:
        </label>
        <input
          id="dl-search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name, ID, or description…"
          style={{ padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-sm)', border: '2px solid var(--g-border)', fontFamily: 'var(--font-body)', fontSize: '0.9rem', width: '100%', maxWidth: '480px' }}
        />
        {search && (
          <span style={{ marginLeft: 'var(--space-3)', fontSize: '0.82rem', color: 'var(--g-ink-light)' }}>
            {groups.length} indicator{groups.length !== 1 ? 's' : ''}
          </span>
        )}
      </div>

      {/* Indicator table */}
      <div className="gov-table-wrap" style={{ marginTop: 'var(--space-6)' }}>
        <table className="gov-table" aria-describedby="dl-table-status">
          <caption style={{ position: "absolute", left: "-9999px" }}>Indicators available for download</caption>
          <thead>
            <tr>
              <th>Indicator</th>
              <th>Domain</th>
              <th>Source</th>
              <th>Years</th>
              <th>Rows</th>
            </tr>
          </thead>
          <tbody>
            {pageGroups.map((g) => {
              const gKey = `${g.domain}|${g.key}`;
              const chosen = g.variants.find((v) => `${v.domain}|${v.id}` === pickedVariant[gKey]) ?? g.variants[0];
              const chips = g.variants.length > 1 ? variantChipLabels(g) : null;
              const span = groupYearSpan(g.variants);
              const totalRows = g.variants.reduce((n, v) => n + v.rowCount, 0);
              return (
                <tr key={gKey}>
                  <td style={{ minWidth: 240 }}>
                    <div style={{ fontWeight: 600, ...WRAP_LABEL_STYLE }}>{g.label}</div>
                    {chosen.description && (
                      <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)', marginTop: '2px', ...WRAP_LABEL_STYLE }}>
                        {chosen.description}
                      </div>
                    )}
                    {chips && (
                      <div role="group" aria-label={`Years and sources for ${g.label}`} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '6px' }}>
                        {g.variants.map((v) => {
                          const vk = `${v.domain}|${v.id}`;
                          const on = vk === `${chosen.domain}|${chosen.id}`;
                          return (
                            <button
                              key={vk}
                              type="button"
                              data-variant={vk}
                              aria-pressed={on}
                              onClick={() => setPickedVariant((p) => ({ ...p, [gKey]: vk }))}
                              style={{
                                font: 'inherit', fontSize: '0.75rem', textAlign: 'left', cursor: 'pointer',
                                padding: '4px 10px', minHeight: 28, borderRadius: 999,
                                border: '1px solid var(--g-border)',
                                background: on ? 'var(--g-ink, #162e51)' : '#fff',
                                color: on ? '#fff' : 'inherit',
                                ...WRAP_LABEL_STYLE,
                              }}
                            >
                              {chips[vk]}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div style={{ fontSize: '0.75rem', color: 'var(--g-ink-light)', marginTop: '2px', fontFamily: 'monospace', ...WRAP_LABEL_STYLE }}>
                      {chosen.id}
                    </div>
                    {registryIsModeled(precisionRegistry, chosen.id) && (
                      <div data-modeled="true" title={MODELED_NOTE} style={{ fontSize: '0.75rem', color: '#7a4a00', fontWeight: 600, marginTop: '2px', ...WRAP_LABEL_STYLE }}>
                        {MODELED_BADGE}
                      </div>
                    )}
                    {registryPublishesNoPrecision(precisionRegistry, chosen.id) && (
                      <div data-no-precision="true" title={SOURCE_NO_PRECISION_NOTE} style={{ fontSize: '0.75rem', color: '#7a4a00', fontWeight: 600, marginTop: '2px', ...WRAP_LABEL_STYLE }}>
                        {SOURCE_NO_PRECISION_BADGE}
                      </div>
                    )}
                  </td>
                  <td>
                    <span
                      className={`topic-pill topic-pill--${g.domain}`}
                      style={{ display: 'inline-block', fontSize: '0.75rem', padding: '2px 8px' }}
                    >
                      {domainLabel(g.domain)}
                    </span>
                  </td>
                  <td style={{ fontSize: '0.82rem', ...WRAP_LABEL_STYLE }}>
                    {renderSource(chosen.source)}
                  </td>
                  <td style={{ fontSize: '0.82rem', ...WRAP_LABEL_STYLE }}>
                    <div>
                      {chosen.data_year
                        ? String(chosen.data_year)
                        : (chosen.vintage ? cleanVintage(chosen.vintage) : '') || '—'}
                    </div>
                    {chips && span.min != null && span.max != null && (
                      <div style={{ fontSize: '0.75rem', color: 'var(--g-ink-light)', marginTop: '2px' }}>
                        {g.variants.length} series, {span.min === span.max ? span.min : `${span.min}–${span.max}`}
                      </div>
                    )}
                  </td>
                  <td>
                    <div>{chosen.rowCount > 0 ? chosen.rowCount.toLocaleString() : '—'}</div>
                    {chips && (
                      <div style={{ fontSize: '0.75rem', color: 'var(--g-ink-light)', marginTop: '2px' }}>{totalRows.toLocaleString()} in all series</div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <RaceGroupNote ids={pageGroups.flatMap((g) => g.variants.map((v) => v.id))} registry={precisionRegistry} />
      <CoverageNotes ids={pageGroups.flatMap((g) => g.variants.map((v) => v.id))} domains={activeDomain === 'all' ? [] : [activeDomain]} registry={precisionRegistry} />
      <nav aria-label="Indicator table pages" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', marginTop: 'var(--space-3)', flexWrap: 'wrap' }}>
        <p id="dl-table-status" role="status" aria-live="polite" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--g-ink-light)' }}>
          {groups.length === 0
            ? 'No indicators match.'
            : `Showing ${(safePage - 1) * CATALOG_PAGE_SIZE + 1}–${Math.min(safePage * CATALOG_PAGE_SIZE, groups.length)} of ${groups.length.toLocaleString()} listed indicators (${filtered.length.toLocaleString()} series; page ${safePage} of ${pageCount}).`}
        </p>
        <button type="button" onClick={() => setPage(safePage - 1)} disabled={safePage <= 1} aria-label="Previous page of indicators" style={{ padding: 'var(--space-2) var(--space-3)', border: '2px solid var(--g-border)', borderRadius: 'var(--radius-sm)', background: 'var(--g-bg-light)', cursor: safePage <= 1 ? 'default' : 'pointer', opacity: safePage <= 1 ? 0.5 : 1 }}>Previous</button>
        <button type="button" onClick={() => setPage(safePage + 1)} disabled={safePage >= pageCount} aria-label="Next page of indicators" style={{ padding: 'var(--space-2) var(--space-3)', border: '2px solid var(--g-border)', borderRadius: 'var(--radius-sm)', background: 'var(--g-bg-light)', cursor: safePage >= pageCount ? 'default' : 'pointer', opacity: safePage >= pageCount ? 0.5 : 1 }}>Next</button>
      </nav>

      {/* D9: Canonical bulk download links */}
      <div className="equity-gap-panel" style={{ marginTop: 'var(--space-8)' }}>
        <h3>Canonical Bulk Downloads</h3>
        <p style={{ fontSize: '0.875rem', color: 'var(--g-ink-light)', marginBottom: 'var(--space-4)' }}>
          Pre-built exports of the full Nebraska Equity Atlas dataset, regenerated quarterly.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.25rem', color: 'var(--g-ink-light)' }}><Icon icon={Database} size="1.25rem" /></span>
            <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong>iter.duckdb</strong> — Full analytical database snapshot
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>
                DuckDB format · All indicators · All geographies · All race groups · ~21&nbsp;GB — needs a DuckDB client (not a spreadsheet app); the same file this site&apos;s own in-browser queries use.
              </div>
            </div>
            {process.env.NEXT_PUBLIC_R2_URL ? (
              <a
                href={`${process.env.NEXT_PUBLIC_R2_URL}/iter.duckdb`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn--secondary"
                style={{ fontSize: '0.85rem' }}
              >
                Download (~21 GB)
              </a>
            ) : (
              <span style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>Unavailable</span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.25rem', color: 'var(--g-ink-light)' }}><Icon icon={BarChart3} size="1.25rem" /></span>
            <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong>canonical_extended_allrace.json</strong> — All-race statewide canonical indicators
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · Multi-race statewide values (Black, White, Hispanic, Asian, AIAN) · Best for disparity analysis</div>
            </div>
            <a href="/data/canonical_extended_allrace.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.25rem', color: 'var(--g-ink-light)' }}><Icon icon={MapIcon} size="1.25rem" /></span>
            <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong>geo_indicators_zcta_comprehensive.json</strong> — ZCTA ZIP-level equity indicators
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · Nebraska ZCTAs · Black population concentration percentile + key indicators</div>
            </div>
            <a href="/data/geo_indicators_zcta_comprehensive.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.25rem', color: 'var(--g-ink-light)' }}><Icon icon={Scale} size="1.25rem" /></span>
            <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong>legislation_bills_v2.json</strong> — Nebraska equity-related legislation bills
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · State + federal bills · Bill status, sponsors, and equity tags</div>
            </div>
            <a href="/data/legislation_bills_v2.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.25rem', color: 'var(--g-ink-light)' }}><Icon icon={Target} size="1.25rem" /></span>
            <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong>hp2030_benchmarks.json</strong> — Healthy People 2030 targets, White-parity values and U.S. comparison values
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · Each entry says whether it is an HP2030 objective, a parity value or a U.S. comparison (benchmark_type)</div>
            </div>
            <a href="/data/hp2030_benchmarks.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.25rem', color: 'var(--g-ink-light)' }}><Icon icon={MapPin} size="1.25rem" /></span>
            <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong>zcta_black_population_concentration.json</strong> — Black population concentration percentile by ZIP code (0 = none estimated, null = no estimate; not a disparity measure)
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · Black share of residents and its percentile among Nebraska ZCTAs · ACS 5-year</div>
            </div>
            <a href="/data/zcta_black_population_concentration.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.25rem', color: 'var(--g-ink-light)' }}><Icon icon={MapPin} size="1.25rem" /></span>
            <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong>zcta_black_white_gap.json</strong> — Black vs White gap by ZIP code
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · Direction-aware rate ratios from published estimates with margins of error; ZIP codes without enough reliable data are marked not_enough_data with a reason</div>
            </div>
            <a href="/data/zcta_black_white_gap.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
        </div>
      </div>

      {/* Data Dictionary */}
      <div className="equity-gap-panel" style={{ marginTop: 'var(--space-8)' }}>
        <h3>Data Dictionary &amp; Codebook</h3>
        <p style={{ fontSize: '0.875rem', color: 'var(--g-ink-light)', marginBottom: 'var(--space-4)' }}>
          Every exported file uses the same {EXPORT_COLUMNS.length}-column schema. Race group codes match across all formats and geographies.
          A group, year or place with no row in a file has no value to export: the source either suppressed it (small numbers) or did not publish it for that group or year. The Results table says which.
          A series marked &ldquo;{SOURCE_NO_PRECISION_BADGE}&rdquo; in the list has values with no margin of error, standard error or counts to export: {SOURCE_NO_PRECISION_NOTE} A series marked &ldquo;{MODELED_BADGE}&rdquo; is a model-based estimate, not a direct count.
        </p>
        <div className="gov-table-wrap">
          <table className="gov-table" style={{ fontSize: '0.82rem' }}>
            <thead>
              <tr>
                <th>Field</th>
                <th>Type</th>
                <th>Description</th>
                <th>Example</th>
              </tr>
            </thead>
            <tbody>
              {EXPORT_COLUMNS.map(({ key: field, type, description: desc, example }) => (
                <tr key={field}>
                  <td><code style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{field}</code></td>
                  <td style={{ whiteSpace: 'nowrap', color: 'var(--g-ink-light)' }}>{type}</td>
                  <td>{desc}</td>
                  <td style={{ color: 'var(--g-ink-light)', fontFamily: 'monospace', fontSize: '0.78rem' }}>{example}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ marginTop: 'var(--space-4)', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 'var(--space-3)' }}>
          <div style={{ padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)' }}>
            <strong style={{ fontSize: '0.85rem' }}>Race Groups (8 codes)</strong>
            <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)', marginTop: 'var(--space-1)', lineHeight: 1.6 }}>
              Black/African American · White (Non-Hispanic) · Hispanic/Latino ·
              Asian · <GlossaryTerm glossaryKey="aian">AIAN</GlossaryTerm> ·{' '}
              <GlossaryTerm glossaryKey="nhpi">NHPI</GlossaryTerm> · Two or more races · NE State Avg (Total)
            </div>
          </div>
          <div style={{ padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)' }}>
            <strong style={{ fontSize: '0.85rem' }}>Suppression Rule</strong>
            <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)', marginTop: 'var(--space-1)', lineHeight: 1.6 }}>
              Values are flagged suppressed (suppressed = true, with a suppression_reason) when a group&apos;s denominator is under 100, when the
              margin of error exceeds 40% of the estimate, or when a zero percentage has a margin of error above 9 points.
            </div>
          </div>
          <div style={{ padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)' }}>
            <strong style={{ fontSize: '0.85rem' }}>Primary Data Sources</strong>
            <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)', marginTop: 'var(--space-1)', lineHeight: 1.6 }}>
              ACS 5-Year Estimates · NDE (NSCAS/NAEP/Graduation) · NE DHHS ·
              BLS LAUS · HUD PIT Count · NIBRS/UCR · CDC BRFSS/WONDER
            </div>
          </div>
        </div>
      </div>

      {/* Citation */}
      <div className="equity-gap-panel" style={{ marginTop: 'var(--space-8)' }}>
        <h3>Data Citation</h3>
        <p>
          Nebraska Equity Atlas. (2024–2026).{' '}
          <em>State of Black Nebraska: Canonical Indicators Dataset</em> [Data file]. PPRP Innovations.
          Retrieved from neequityatlas.com. Sources include U.S. Census Bureau (ACS 5-Year Estimates),
          Nebraska Department of Education (NSCAS, NAEP, Graduation Cohort), Nebraska DHHS, Bureau of
          Labor Statistics (LAUS), HUD Point-in-Time Count, NIBRS/UCR, and additional state and federal
          sources. Geography: Nebraska statewide.
        </p>
      </div>
    </div>
  );
}
