'use client'

import { useState, useMemo, useEffect, useRef } from 'react';
import { normalizeRace } from '@/lib/canonical/race';
import { resolveGeo, type GeoLevel } from '@/lib/canonical/geography';
import { fetchData } from '@/lib/fetch-data';
import { decodeShard, type GeoShard } from '@/lib/geo-shard';
import { CANONICAL_DOMAINS, canonicalDomain, domainLabel, isSuppressedRow, publishedValue } from '@/lib/data-guards';
import { GlossaryTerm } from '@/components/glossary-term';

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

type IndicatorMeta = { id: string; domain: string; rowCount: number; /** rows per geography level, newer (sharded) indicators only */ levels?: Record<string, number>; canonical_domain?: string; unit?: string; name?: string; description?: string; vintage?: string; source?: string; data_year?: number | string };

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
  { code: 'Multiracial', label: 'Multiracial',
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
    return norm.startsWith('city_') ? norm : `city_${norm}`;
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

async function fetchShardRows(level: string, ids: string[], onShard: (rows: RawRow[]) => void): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++];
      const shard = await fetchData(`/data/geo_shards/${level}/${encodeURIComponent(id)}.json`).then((r) => (r.ok ? (r.json() as Promise<GeoShard>) : null)).catch(() => null);
      if (shard) onShard(decodeShard(shard) as unknown as RawRow[]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, Math.max(1, ids.length)) }, worker));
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

function createZip(files: Array<{ name: string; data: Uint8Array }>): Blob {
  const parts: Uint8Array[] = [];
  const centralDir: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const nameBytes = new TextEncoder().encode(file.name);
    const local = new Uint8Array(30 + nameBytes.length + file.data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true); lv.setUint16(10, 0, true); lv.setUint16(12, 0, true);
    lv.setUint32(14, crc32(file.data), true); lv.setUint32(18, file.data.length, true);
    lv.setUint32(22, file.data.length, true); lv.setUint16(26, nameBytes.length, true); lv.setUint16(28, 0, true);
    local.set(nameBytes, 30); local.set(file.data, 30 + nameBytes.length);
    parts.push(local);
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true); cv.setUint16(10, 0, true); cv.setUint16(12, 0, true); cv.setUint16(14, 0, true);
    cv.setUint32(16, crc32(file.data), true); cv.setUint32(20, file.data.length, true);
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
  return new Blob([result], { type: 'application/zip' });
}

export default function DownloadsClient() {
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [meta, setMeta] = useState<DownloadsMeta | null>(null);
  const [activeDomain, setActiveDomain] = useState<string>('all');
  const [format, setFormat] = useState<'csv' | 'xlsx' | 'json' | 'geojson' | 'shapefile' | 'pdf' | 'stata' | 'r'>('xlsx');

  // D1: Race group filter — all selected by default
  const [selectedRaces, setSelectedRaces] = useState<string[]>(RACE_GROUPS.map(g => g.code));

  // D2: Geography filter
  const [geoFilter, setGeoFilter] = useState<GeoFilterOption>('state');
  const [geoId, setGeoId] = useState('');

  // D11: Indicator search
  const [search, setSearch] = useState('');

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
        // Filter out test/placeholder datasets
        const indicators = raw.indicators.filter(
          (i) => !/^(nea_test|testing)/i.test(i.id)
        );
        setMeta({
          ...raw,
          indicators,
          totalIndicators: indicators.length,
          totalRows: indicators.reduce((sum, i) => sum + i.rowCount, 0),
        });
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

  // paging: search/filter run on the full catalog in memory, only one page of rows is rendered
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [activeDomain, search]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / CATALOG_PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageRows = useMemo(
    () => filtered.slice((safePage - 1) * CATALOG_PAGE_SIZE, safePage * CATALOG_PAGE_SIZE),
    [filtered, safePage],
  );

  // Row estimate for the selected geography level: newer (sharded) indicators carry exact per-level row counts
  // (divided by the number of geographies at that level when a single geography is chosen); legacy catalog
  // entries only have one flat total across levels.
  const filteredRowCount = useMemo(() => {
    const level = GEO_FILTER_TO_SHARD_LEVEL[geoFilter];
    const geos = level && geoId.trim() ? Math.max(1, meta?.shardGeos?.[level] ?? 1) : 1;
    return Math.round(filtered.reduce((sum, i) => sum + (i.levels && level ? (i.levels[level] ?? 0) / geos : i.rowCount), 0));
  }, [filtered, geoFilter, geoId, meta]);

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
        await fetchShardRows(shardPlan.level, shardPlan.ids, (rows) => {
          for (const row of rows) {
            const domain = (row.domain as string | undefined) ?? 'other';
            if (techDomains && !techDomains.has(domain)) continue;
            exportRows.push(mapShardRow(row, domain));
          }
        });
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
      exportRows = exportRows.map(r => {
        const key = `${r.domain}|${r.indicator_id}`;
        // the exported domain column is the canonical domain, never the legacy tag ('zcta', 'other', 'geographic' ...)
        return { ...r, indicator_name: catalogNames.get(key) || r.indicator_name, unit: catalogUnits.get(key) || r.unit, domain: catalogCanon.get(key) || canonicalDomain(r.domain) };
      });

      // D1: filter by selected race groups
      const allRacesSelected = selectedRaces.length === RACE_GROUPS.length;
      if (!allRacesSelected && selectedRaces.length > 0) {
        exportRows = exportRows.filter(r => {
          const rg = r.race_group;
          return RACE_GROUPS.some(g => selectedRaces.includes(g.code) && g.match(rg));
        });
      }

      const suffix = activeDomain !== 'all' ? `-${activeDomain}` : '';

      if (format === 'csv') {
        const headers = ['indicator_id', 'indicator_name', 'domain', 'geography_id', 'race_group', 'value', 'year', 'measure', 'unit', 'suppressed', 'suppression_reason'];
        const rows = exportRows.map((r) =>
          [r.indicator_id, `"${r.indicator_name}"`, r.domain, r.geography_id, `"${r.race_group}"`, r.value ?? '', r.year, `"${r.measure}"`, r.unit, r.suppressed ? 'true' : 'false', r.suppression_reason ?? ''].join(',')
        );
        triggerDownload(
          new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv' }),
          `nebraska-equity-atlas${suffix}.csv`
        );
      } else if (format === 'shapefile') {
        const headers = ['indicator_id', 'indicator_name', 'domain', 'geography_id', 'race_group', 'value', 'year', 'measure', 'unit', 'suppressed', 'suppression_reason'];
        const rows = exportRows.map((r) =>
          [r.indicator_id, `"${r.indicator_name}"`, r.domain, r.geography_id, `"${r.race_group}"`, r.value ?? '', r.year, `"${r.measure}"`, r.unit, r.suppressed ? 'true' : 'false', r.suppression_reason ?? ''].join(',')
        );
        const csvData = new TextEncoder().encode([headers.join(','), ...rows].join('\n'));
        const readmeData = new TextEncoder().encode(
          'Nebraska Equity Atlas — Shapefile Export\r\nThis ZIP contains the attribute table as CSV for use with GIS software.\r\nImport the CSV into QGIS or ArcGIS as a table layer.\r\nGeography IDs correspond to FIPS codes for the selected geography level.\r\nThe suppressed column marks cells that must NOT be used as estimates (small universe, high margin of error, top/bottom-coded, not published); suppression_reason says why. Any value on such a row is kept only for transparency.\r\n'
        );
        triggerDownload(
          createZip([
            { name: `nebraska-equity-atlas${suffix}.csv`, data: csvData },
            { name: 'README.txt', data: readmeData },
          ]),
          `nebraska-equity-atlas${suffix}.zip`
        );
      } else if (format === 'pdf') {
        const headers = ['Indicator ID', 'Indicator', 'Domain', 'Geography', 'Race Group', 'Value', 'Year', 'Measure', 'Unit', 'Suppressed', 'Suppression reason'];
        const tableRows = exportRows.slice(0, 500).map(r =>
          `<tr><td>${r.indicator_id}</td><td>${r.indicator_name}</td><td>${r.domain}</td><td>${r.geography_id}</td><td>${r.race_group}</td><td>${r.value ?? '—'}</td><td>${r.year}</td><td>${r.measure}</td><td>${r.unit}</td><td>${r.suppressed ? 'true' : 'false'}</td><td>${r.suppression_reason ?? ''}</td></tr>`
        ).join('');
        const html = `<!DOCTYPE html><html><head><title>Nebraska Equity Atlas${suffix}</title><style>body{font-family:sans-serif;font-size:10px;margin:16px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:3px 5px;text-align:left}th{background:#1a3f5c;color:#fff}tr:nth-child(even){background:#f5f5f5}h2{font-size:14px;margin-bottom:4px}p{margin:4px 0 8px}button{padding:6px 12px;margin-bottom:12px;cursor:pointer}@media print{button{display:none}}</style></head><body><h2>Nebraska Equity Atlas — Data Report${suffix ? ` (${suffix})` : ''}</h2><p>Generated: ${new Date().toLocaleDateString()} · ${exportRows.length.toLocaleString()} records</p><button onclick="window.print()">Print / Save as PDF</button><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${tableRows}</tbody></table>${exportRows.length > 500 ? `<p><em>Showing first 500 of ${exportRows.length.toLocaleString()} records. Download CSV for full dataset.</em></p>` : ''}</body></html>`;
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
        triggerDownload(
          new Blob([JSON.stringify(exportRows, null, 2)], { type: 'application/json' }),
          `nebraska-equity-atlas${suffix}.json`
        );
      } else if (format === 'geojson') {
        // D4: GeoJSON — tabular data as FeatureCollection; county exports get Point geometry from centroids
        const features = exportRows.map(r => ({
          type: 'Feature' as const,
          geometry: geoFilter === 'county' && COUNTY_CENTROIDS[r.geography_id]
            ? { type: 'Point' as const, coordinates: COUNTY_CENTROIDS[r.geography_id] }
            : null,
          properties: {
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
          },
        }));
        triggerDownload(
          new Blob([JSON.stringify({ type: 'FeatureCollection', features }, null, 2)], { type: 'application/geo+json' }),
          `nebraska-equity-atlas${suffix}.geojson`
        );
      } else if (format === 'stata') {
        // Stata-ready CSV: standard CSV importable with `import delimited` in Stata
        const headers = ['indicator_id', 'indicator_name', 'domain', 'geography_id', 'race_group', 'value', 'year', 'measure', 'unit', 'suppressed', 'suppression_reason'];
        const rows = exportRows.map((r) =>
          [r.indicator_id, `"${r.indicator_name.replace(/"/g, '""')}"`, r.domain, r.geography_id, `"${r.race_group.replace(/"/g, '""')}"`, r.value ?? '', r.year, `"${r.measure.replace(/"/g, '""')}"`, r.unit, r.suppressed ? 'true' : 'false', r.suppression_reason ?? ''].join(',')
        );
        triggerDownload(
          new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv' }),
          `nebraska-equity-atlas${suffix}-stata.csv`
        );
      } else if (format === 'r') {
        // R-ready JSON: importable with jsonlite::fromJSON() in R
        triggerDownload(
          new Blob([JSON.stringify(exportRows, null, 2)], { type: 'application/json' }),
          `nebraska-equity-atlas${suffix}-r.json`
        );
      } else {
        // xlsx (SpreadsheetML)
        const escXml = (s: string | number | null) => {
          if (s == null) return '';
          return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        };
        const cols = ['indicator_id', 'indicator_name', 'domain', 'geography_id', 'race_group', 'value', 'year', 'measure', 'unit', 'suppressed', 'suppression_reason'] as const;
        const headerRow = `<Row>${cols.map((c) => `<Cell><Data ss:Type="String">${escXml(c)}</Data></Cell>`).join('')}</Row>`;
        const dataRows = exportRows.map((r) =>
          `<Row>${cols.map((c) => {
            const val = r[c];
            const type = typeof val === 'number' ? 'Number' : 'String';
            return `<Cell><Data ss:Type="${type}">${escXml(val as string | number | null)}</Data></Cell>`;
          }).join('')}</Row>`
        ).join('');
        const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Nebraska Equity Atlas"><Table>${headerRow}${dataRows}</Table></Worksheet></Workbook>`;
        triggerDownload(
          new Blob([xml], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=utf-8;' }),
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
    <div className="container" style={{ padding: 'var(--space-8) var(--space-4)' }}>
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
            <label key={g.code} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.85rem', cursor: 'pointer', padding: '4px 10px', borderRadius: '999px', border: '1.5px solid var(--g-border)', background: selectedRaces.includes(g.code) ? 'var(--g-primary)' : 'var(--g-bg-light)', color: selectedRaces.includes(g.code) ? '#fff' : 'var(--g-ink)' }}>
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
            }}
          >
            <option value="csv">CSV (comma-separated)</option>
            <option value="xlsx">Excel (SpreadsheetML)</option>
            <option value="json">JSON</option>
            <option value="geojson">GeoJSON</option>
            {/* 2026-12-17: renamed from "Shapefile (.zip)" -- the export itself is a valid ZIP
                but contains only a CSV attribute table + a README explaining there's no real
                .shp/.shx/.dbf geometry, at any geography level. The format PICKER should say
                that too, before the download starts, not just after opening the zip. */}
            <option value="shapefile">CSV Attribute Table (.zip, no geometry)</option>
            <option value="pdf">PDF Report</option>
            <option value="stata">Stata-compatible CSV (.csv)</option>
            <option value="r">R JSON (jsonlite-compatible)</option>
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
        </div>
        <button
          className="btn btn--primary"
          onClick={handleExport}
          disabled={exporting || selectedRaces.length === 0}
          style={{ opacity: (exporting || selectedRaces.length === 0) ? 0.6 : 1 }}
        >
          {exporting
            ? '⏳ Preparing download…'
            : selectedRaces.length === 0
            ? 'Select at least one race group'
            : (() => {
                const rowCount = selectedRaces.length < RACE_GROUPS.length ? Math.round(filteredRowCount * selectedRaces.length / RACE_GROUPS.length) : filteredRowCount;
                const bytesPerRow = format === 'json' || format === 'geojson' || format === 'r' ? 260 : format === 'xlsx' ? 180 : 150;
                const mb = Math.round(rowCount * bytesPerRow / 1048576 * 10) / 10;
                const sizeLabel = mb < 0.1 ? '' : mb < 1 ? ` · ~${Math.round(mb * 1000) / 1000} MB` : ` · ~${mb} MB`;
                return `↓ Download ${filtered.length} indicator${filtered.length !== 1 ? 's' : ''} · ${rowCount.toLocaleString()} rows${sizeLabel}`;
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
        <strong>Data quality note:</strong> Estimates are left blank (suppressed, with a reason in the suppression_reason column) when a group&apos;s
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
            {filtered.length} result{filtered.length !== 1 ? 's' : ''}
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
              <th>Data Year</th>
              <th>Rows</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((ind) => (
              <tr key={`${ind.domain}|${ind.id}`}>
                <td>
                  <div style={{ fontWeight: 600 }}>{ind.name ?? formatLabel(ind.id)}</div>
                  {ind.description && (
                    <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)', marginTop: '2px' }}>
                      {ind.description}
                    </div>
                  )}
                  <div style={{ fontSize: '0.75rem', color: 'var(--g-ink-light)', marginTop: '2px', fontFamily: 'monospace' }}>
                    {ind.id}
                  </div>
                </td>
                <td>
                  <span
                    className={`topic-pill topic-pill--${canonicalOf(ind)}`}
                    style={{ display: 'inline-block', fontSize: '0.75rem', padding: '2px 8px' }}
                  >
                    {domainLabel(canonicalOf(ind))}
                  </span>
                </td>
                <td style={{ fontSize: '0.82rem' }}>
                  {(() => {
                    const src = ind.source;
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
                  })()}
                </td>
                <td style={{ fontSize: '0.82rem', whiteSpace: 'nowrap' }}>
                  {ind.data_year
                    ? String(ind.data_year)
                    : extractYear(ind.vintage) || ind.vintage || '—'}
                </td>
                <td>{ind.rowCount > 0 ? ind.rowCount.toLocaleString() : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <nav aria-label="Indicator table pages" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', marginTop: 'var(--space-3)', flexWrap: 'wrap' }}>
        <p id="dl-table-status" role="status" aria-live="polite" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--g-ink-light)' }}>
          {filtered.length === 0
            ? 'No series match.'
            : `Showing ${(safePage - 1) * CATALOG_PAGE_SIZE + 1}–${Math.min(safePage * CATALOG_PAGE_SIZE, filtered.length)} of ${filtered.length.toLocaleString()} listed series (page ${safePage} of ${pageCount}).`}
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
            <span style={{ fontSize: '1.25rem' }}>🦆</span>
            <div style={{ flex: 1 }}>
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
            <span style={{ fontSize: '1.25rem' }}>📊</span>
            <div style={{ flex: 1 }}>
              <strong>canonical_extended_allrace.json</strong> — All-race statewide canonical indicators
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · Multi-race statewide values (Black, White, Hispanic, Asian, AIAN) · Best for disparity analysis</div>
            </div>
            <a href="/data/canonical_extended_allrace.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.25rem' }}>🗺️</span>
            <div style={{ flex: 1 }}>
              <strong>geo_indicators_zcta_comprehensive.json</strong> — ZCTA ZIP-level equity indicators
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · 592 Nebraska ZCTAs · Equity gap scores + key indicators</div>
            </div>
            <a href="/data/geo_indicators_zcta_comprehensive.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.25rem' }}>⚖️</span>
            <div style={{ flex: 1 }}>
              <strong>legislation_bills_v2.json</strong> — Nebraska equity-related legislation bills
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · State + federal bills · Bill status, sponsors, and equity tags</div>
            </div>
            <a href="/data/legislation_bills_v2.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.25rem' }}>🎯</span>
            <div style={{ flex: 1 }}>
              <strong>hp2030_benchmarks.json</strong> — Healthy People 2030 benchmark targets
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · Federal HP2030 targets for Nebraska health indicators</div>
            </div>
            <a href="/data/hp2030_benchmarks.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '1.25rem' }}>📍</span>
            <div style={{ flex: 1 }}>
              <strong>equity_gap_by_zcta.json</strong> — Composite equity gap scores by ZIP code
              <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)' }}>JSON format · Racial equity gap composite per ZCTA · Best for grant/policy mapping</div>
            </div>
            <a href="/data/equity_gap_by_zcta.json" download className="btn btn--secondary" style={{ fontSize: '0.85rem' }}>Download JSON</a>
          </div>
        </div>
      </div>

      {/* Data Dictionary */}
      <div className="equity-gap-panel" style={{ marginTop: 'var(--space-8)' }}>
        <h3>Data Dictionary &amp; Codebook</h3>
        <p style={{ fontSize: '0.875rem', color: 'var(--g-ink-light)', marginBottom: 'var(--space-4)' }}>
          Every exported file uses the same 9-column schema. Race group codes match across all formats and geographies.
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
              {[
                ['indicator_id', 'string', 'Unique indicator identifier (domain-prefixed)', 'nea_health_diabetes_prevalence'],
                ['indicator_name', 'string', 'Human-readable indicator label', 'Diabetes Prevalence'],
                ['domain', 'string', 'Policy domain (economics, health, education, housing, etc.)', 'health'],
                ['geography_id', 'string', 'FIPS code or place identifier for geographic unit', '31055 (Douglas County)'],
                ['race_group', 'string', 'Race/ethnicity label from source data', 'Black or African American'],
                ['value', 'number | null', 'Indicator value (rate, percent, count, or index score). Null = suppressed.', '12.4'],
                ['year', 'integer', 'Reference data year (ACS vintage or survey year)', '2022'],
                ['measure', 'string', 'Raw source measurement label, where available — distinguishes multiple measures some indicators mix under one id', 'Heart Disease Mortality (per 100K)'],
                ['unit', 'string', 'Best-effort unit classification (rate_per_100k, percent_or_proportion, count, dollars, years, ratio) — falls back to the raw measure text when unclassified', 'rate_per_100k'],
              ].map(([field, type, desc, example]) => (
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
              <GlossaryTerm glossaryKey="nhpi">NHPI</GlossaryTerm> · Multiracial · NE State Avg (Total)
            </div>
          </div>
          <div style={{ padding: 'var(--space-3)', background: 'var(--g-bg-light)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--g-border)' }}>
            <strong style={{ fontSize: '0.85rem' }}>Suppression Rule</strong>
            <div style={{ fontSize: '0.78rem', color: 'var(--g-ink-light)', marginTop: 'var(--space-1)', lineHeight: 1.6 }}>
              Values are suppressed (null, with a suppression_reason) when a group&apos;s denominator is under 100, when the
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
