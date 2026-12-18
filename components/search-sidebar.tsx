'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { resolveCityToGeographies, getCityCountyFips } from '@/lib/city-search';
import { VALID_NE_ZCTAS } from '@/lib/valid-zctas';
import { getDomainCatalog, resolveDomainAlias, resolveUiFilterSlug } from '@/lib/canonical/domains';

// S6: 9 race groups including NE State Average (raceth='00') and People of Color aggregate
// 2026-12-17: added 'Other' (slug 'other') -- results-client.tsx's CANONICAL_RACE_ORDER has 10
// groups, not 9; 'other' was the one missing here. Real data exists under it (lib/data.ts's
// RACE_LABEL_TO_GROUP maps dozens of real label spellings -- 'other race', 'unknown', etc. --
// to 'other', ~thousands of rows). Without this checkbox, 'other' is still shown by default
// (ResultsClient's activeRaces defaults to the full CANONICAL_RACE_ORDER when no `races` URL
// param is present), but the moment a user unchecks even one other race box here, the resulting
// `races=` URL param silently excludes 'other' with no checkbox to add it back from this page
// (it's still recoverable via the Results page's own in-page race-filter buttons, which do
// include "Other", but Search's checklist should offer every real race group on equal footing).
const RACES: Array<{ label: string; slug: string }> = [
  { label: 'Nebraska State Average', slug: 'ne_state_avg' },
  { label: 'Black / African American', slug: 'black' },
  { label: 'Hispanic / Latino', slug: 'hispanic' },
  { label: 'White', slug: 'white' },
  { label: 'Asian', slug: 'asian' },
  { label: 'American Indian/Alaska Native', slug: 'aian' },
  { label: 'Native Hawaiian / Pacific Islander', slug: 'nhpi' },
  { label: 'Two or More Races', slug: 'multiracial' },
  { label: 'People of Color', slug: 'people_of_color' },
  { label: 'Other', slug: 'other' },
];
const ALL_RACE_SLUGS = RACES.map(r => r.slug);

// S3: Full 13-domain taxonomy — ZIP Code Data and Other removed
const CATEGORIES: Array<{ label: string; slug: string }> = [
  { label: 'Education', slug: 'education' },
  { label: 'Health', slug: 'health' },
  { label: 'Economics', slug: 'economics' },
  { label: 'Social Justice', slug: 'social_justice' },
  { label: 'Civic Engagement', slug: 'civic' },
  { label: 'Workforce Development', slug: 'workforce' },
  { label: 'Demographics', slug: 'demographics' },
  { label: 'Social Services', slug: 'social_services' },
  { label: 'Housing & Infrastructure', slug: 'housing' },
  { label: 'Criminal Justice', slug: 'criminal_justice' },
  { label: 'Environmental Health', slug: 'environmental_health' },
  { label: 'Health Insurance', slug: 'health_insurance' },
  { label: 'Child & Family Welfare', slug: 'child_family_welfare' },
  // 'Policy & Legislation' removed 2026-12-16: matches zero ALL_DATA_FILES entries — not an
  // indicator domain at all. Legislation/bill-tracking data lives in the separate /legislation
  // feature, structurally incompatible with race-disaggregated indicator rows. Checking this
  // box always returned an empty results table.
  // 2026-12-17: added 'Other' and 'Geographic' -- both are real, live, already-wired domains
  // (results-client.tsx's ALL_DATA_FILES has `{ domain: 'other' }` entries, e.g.
  // geo_indicators_other.json, and a `{ domain: 'geographic' }` entry,
  // geo_indicators_geographic.json), and both are visibly listed with real indicator counts in
  // the page's own "Browse by Domain" panel ("Other: 19", "Geographic: 1") -- but neither had a
  // checkbox here, so `?domains=other`/`?domains=geographic` only worked if a user typed the URL
  // by hand. The site's own domain-count display was advertising domains this filter couldn't
  // reach.
  { label: 'Other', slug: 'other' },
  { label: 'Geographic', slug: 'geographic' },
];

// S7: Added QCT; S4: County listed for sub-selector trigger
// 2026-12-17: added 'us' and 'cbsa' -- lib/canonical/geography.ts recognizes 10 real GeoLevel
// values, and this list was missing 5 of them (us, cbsa, county_subdivision, school, district).
// Of those 5, only 'us' and 'cbsa' are ready to surface here today:
//  - 'us' (National): exactly one real geography (the whole country, GEO_NAME "United States"
//    on every wired file that carries it), same single-geography shape as 'state' above, so it
//    needs no text input -- searchNow() below hardcodes its geo id the same way 'state' does.
//  - 'cbsa' (Metro Area): only one real CBSA exists in this dataset (Omaha-Council Bluffs,
//    NE-IA MSA) -- confirmed by scanning every wired file's geo_type=='3' rows -- so it's also a
//    single fixed selection, no text input, same pattern as 'us'.
// 'school', 'district', and 'county_subdivision' are deliberately NOT added here:
//  - 'school' has 108,206 real rows, but geo_code_long at this level is the SCHOOL DISTRICT
//    code, not a unique per-building id -- 341 of 2,748 distinct codes are shared by multiple
//    different schools within the same indicator (e.g. code "01-0018" alone spans 8 different
//    Hastings-area schools under nea_demographics_enrollment_2025). A usable picker needs a
//    name-based autocomplete (matched by exact GEO_NAME, not by this ambiguous code) -- a real,
//    scoped feature, not a quick addition; see the scope estimate given to the coordinator.
//  - 'district' has 38,246 real rows (nea_demographics_disability_sped_2425), but every single
//    row's GEO_NAME is corrupted placeholder text ("00 County, NE", "89 County, NE", etc., not
//    real district names) -- there is no usable name or label to search by at all today. A
//    pipeline-level fix (not a UI fix) is needed before this level can be surfaced anywhere.
//  - 'county_subdivision' has only 372 rows, all in one file (geo_indicators_housing_expanded.json,
//    Eviction Filings), and every one of them is actually COUNTY-level data (all 93 GEO_NAMEs are
//    "<County Name> County") mistagged with the subdivision level code -- no genuine county
//    subdivision-level data exists anywhere in this dataset to surface.
const GEO_TYPES: Array<{ label: string; slug: string }> = [
  { label: 'Statewide', slug: 'state' },
  { label: 'National (US)', slug: 'us' },
  { label: 'County', slug: 'county' },
  { label: 'Metro Area (CBSA)', slug: 'cbsa' },
  { label: 'City/Place', slug: 'city' },
  { label: 'ZIP/ZCTA', slug: 'zcta' },
  { label: 'Census Tract', slug: 'census_tract' },
  { label: 'Qualified Census Tract (QCT)', slug: 'qct' },
];

// 2026-12-17: fixed geo ids for the two single-geography GEO_TYPES added above -- searchNow()
// uses these in place of the free-text input, the same way 'state' already hardcodes 'NE'.
// 'us': the exact geo_code_long every wired us-level file uses (verified across all 18 files
// that carry real us-level rows); matched via the fetch filter's `gcl === geo` exact-match path.
// 'cbsa': the bare 5-digit CBSA code (not the full composite id) -- the composite id has two
// different paddings across files (16-char "3000000000036540" vs 17-char "03000000000036540"),
// but both end in this bare code, so this relies on the fetch filter's `gcl.endsWith(geo)`
// fallback path, which both paddings satisfy.
const FIXED_GEO_IDS: Record<string, string> = {
  us: '1000000000000000',
  cbsa: '36540',
};

// S5: Funding program options
const FUNDING_PROGRAMS = [
  'HUD CDBG',
  'DOL WIOA',
  'USDA RCDI',
  'ARP',
  'Title I',
];

// S4: 93 Nebraska counties with FIPS codes
const NE_COUNTIES: Array<{ name: string; fips: string }> = [
  { name: 'Adams', fips: '31001' },
  { name: 'Antelope', fips: '31003' },
  { name: 'Arthur', fips: '31005' },
  { name: 'Banner', fips: '31007' },
  { name: 'Blaine', fips: '31009' },
  { name: 'Boone', fips: '31011' },
  { name: 'Box Butte', fips: '31013' },
  { name: 'Boyd', fips: '31015' },
  { name: 'Brown', fips: '31017' },
  { name: 'Buffalo', fips: '31019' },
  { name: 'Burt', fips: '31021' },
  { name: 'Butler', fips: '31023' },
  { name: 'Cass', fips: '31025' },
  { name: 'Cedar', fips: '31027' },
  { name: 'Chase', fips: '31029' },
  { name: 'Cherry', fips: '31031' },
  { name: 'Cheyenne', fips: '31033' },
  { name: 'Clay', fips: '31035' },
  { name: 'Colfax', fips: '31037' },
  { name: 'Cuming', fips: '31039' },
  { name: 'Custer', fips: '31041' },
  { name: 'Dakota', fips: '31043' },
  { name: 'Dawes', fips: '31045' },
  { name: 'Dawson', fips: '31047' },
  { name: 'Deuel', fips: '31049' },
  { name: 'Dixon', fips: '31051' },
  { name: 'Dodge', fips: '31053' },
  { name: 'Douglas', fips: '31055' },
  { name: 'Dundy', fips: '31057' },
  { name: 'Fillmore', fips: '31059' },
  { name: 'Franklin', fips: '31061' },
  { name: 'Frontier', fips: '31063' },
  { name: 'Furnas', fips: '31065' },
  { name: 'Gage', fips: '31067' },
  { name: 'Garden', fips: '31069' },
  { name: 'Garfield', fips: '31071' },
  { name: 'Gosper', fips: '31073' },
  { name: 'Grant', fips: '31075' },
  { name: 'Greeley', fips: '31077' },
  { name: 'Hall', fips: '31079' },
  { name: 'Hamilton', fips: '31081' },
  { name: 'Harlan', fips: '31083' },
  { name: 'Hayes', fips: '31085' },
  { name: 'Hitchcock', fips: '31087' },
  { name: 'Holt', fips: '31089' },
  { name: 'Hooker', fips: '31091' },
  { name: 'Howard', fips: '31093' },
  { name: 'Jefferson', fips: '31095' },
  { name: 'Johnson', fips: '31097' },
  { name: 'Kearney', fips: '31099' },
  { name: 'Keith', fips: '31101' },
  { name: 'Keya Paha', fips: '31103' },
  { name: 'Kimball', fips: '31105' },
  { name: 'Knox', fips: '31107' },
  { name: 'Lancaster', fips: '31109' },
  { name: 'Lincoln', fips: '31111' },
  { name: 'Logan', fips: '31113' },
  { name: 'Loup', fips: '31115' },
  { name: 'Madison', fips: '31119' },
  { name: 'McPherson', fips: '31117' },
  { name: 'Merrick', fips: '31121' },
  { name: 'Morrill', fips: '31123' },
  { name: 'Nance', fips: '31125' },
  { name: 'Nemaha', fips: '31127' },
  { name: 'Nuckolls', fips: '31129' },
  { name: 'Otoe', fips: '31131' },
  { name: 'Pawnee', fips: '31133' },
  { name: 'Perkins', fips: '31135' },
  { name: 'Phelps', fips: '31137' },
  { name: 'Pierce', fips: '31139' },
  { name: 'Platte', fips: '31141' },
  { name: 'Polk', fips: '31143' },
  { name: 'Red Willow', fips: '31145' },
  { name: 'Richardson', fips: '31147' },
  { name: 'Rock', fips: '31149' },
  { name: 'Saline', fips: '31151' },
  { name: 'Sarpy', fips: '31153' },
  { name: 'Saunders', fips: '31155' },
  { name: 'Scotts Bluff', fips: '31157' },
  { name: 'Seward', fips: '31159' },
  { name: 'Sheridan', fips: '31161' },
  { name: 'Sherman', fips: '31163' },
  { name: 'Sioux', fips: '31165' },
  { name: 'Stanton', fips: '31167' },
  { name: 'Thayer', fips: '31169' },
  { name: 'Thomas', fips: '31171' },
  { name: 'Thurston', fips: '31173' },
  { name: 'Valley', fips: '31175' },
  { name: 'Washington', fips: '31177' },
  { name: 'Wayne', fips: '31179' },
  { name: 'Webster', fips: '31181' },
  { name: 'Wheeler', fips: '31183' },
  { name: 'York', fips: '31185' },
];

export default function SearchSidebar() {
  const router = useRouter();
  const params = useSearchParams();
  const [geo, setGeo] = useState(params.get('q') ?? '');
  const [zipError, setZipError] = useState<string | null>(null);
  const [fundingProgram, setFundingProgram] = useState('');
  // S9: domain count badges. 2026-12-18: this used to fetch
  // 'https://data.pprpinnovations.com/api/domains/counts' -- a URL lib/api.ts's own comment
  // already documents as "not a real backend for this static-JSON site". That domain isn't in
  // the CSP connect-src allowlist either, so every page load threw a blocked-by-CSP console
  // error for a request that could never succeed -- the badges have silently never rendered
  // (domainCounts stayed {} forever, so the `domainCounts[slug] != null` check below was always
  // false). Fixed by computing counts the same way topic-pills.tsx already does for Home's
  // pills: getDomainCatalog() is a local, synchronous, already-loaded catalog -- no fetch, no
  // network, no CSP issue, and the badges actually show real numbers now. Lazy useState
  // initializer so this only runs once, not on every render.
  const [domainCounts] = useState<Record<string, number>>(() => {
    const domainCatalog = getDomainCatalog();
    const computed: Record<string, number> = {};
    for (const { slug } of CATEGORIES) {
      const uiSlug = resolveUiFilterSlug(resolveDomainAlias(slug));
      computed[slug] = domainCatalog
        .filter((d) => resolveUiFilterSlug(resolveDomainAlias(d.slug)) === uiSlug)
        .reduce((sum, d) => sum + d.indicatorCount, 0);
    }
    return computed;
  });

  // S6: default all 8 races checked when no URL param present
  const urlRaces = params.get('races')?.split(',').filter(Boolean) ?? [];
  const races = urlRaces.length > 0 ? urlRaces : ALL_RACE_SLUGS;

  const domains = params.get('domains')?.split(',').filter(Boolean) ?? [];
  const geoType = params.get('geoType') ?? 'county';

  const searchNow = () => {
    // S-01: statewide searches use 'NE' as the geo code, no text input needed
    // 2026-12-17: 'us' and 'cbsa' are the same kind of single-geography type as 'state' -- see
    // FIXED_GEO_IDS above for why each of these two exact values is correct.
    let q = geoType === 'state' ? 'NE' : FIXED_GEO_IDS[geoType] ?? geo.trim();
    if (!q) return;

    // S-02: skip ZIP validation for county FIPS codes (also 5 digits) and for the fixed CBSA
    // code above (also exactly 5 digits, e.g. "36540", but not a ZCTA)
    // 2026-12-17: also skip for 'qct' -- a real QCT value is an 11-digit tract FIPS, never a
    // ZIP, but a user who (reasonably) types a shorter code (e.g. a county FIPS) while QCT is
    // selected was hitting the literal "ZIP code ... has no equity data" error, which is
    // confusing/wrong copy for a field that was never being read as a ZIP in the first place --
    // confirmed live (coordinator's report: typing "31055" with QCT selected produced exactly
    // this message).
    if (geoType !== 'county' && geoType !== 'cbsa' && geoType !== 'qct' && /^\d{5}$/.test(q) && !VALID_NE_ZCTAS.has(q)) {
      setZipError(
        `ZIP code ${q} has no equity data in this atlas. Try a Nebraska ZIP like 68104 (Omaha) or 68501 (Lincoln).`,
      );
      return;
    }
    setZipError(null);

    // S-04: resolve county name text input to FIPS when county type is selected
    if (geoType === 'county' && !/^\d{5}$/.test(q)) {
      const normalized = q.toLowerCase().replace(/\s+county\s*$/i, '').trim();
      const match = NE_COUNTIES.find(c => c.name.toLowerCase() === normalized);
      if (match) q = match.fips;
    }

    // Build race param — omit entirely when all 8 are selected (use Results default)
    const raceParam = races.length > 0 && races.length < ALL_RACE_SLUGS.length
      ? `&races=${races.join(',')}`
      : '';
    const domainParam = domains.length > 0 ? `&domains=${domains.join(',')}` : '';
    const geoTypeParam = geoType ? `&geoType=${encodeURIComponent(geoType)}` : '';
    const fundingParam = fundingProgram ? `&fundingProgram=${encodeURIComponent(fundingProgram)}` : '';

    // City/place data matches by City:<name> ID format — ensure prefix is present
    let url: string;
    if (geoType === 'city' || geoType === 'place') {
      const cityGeoId = /^\d{5}$/.test(q) || q.startsWith('City:') ? q : `City:${q}`;
      url = `/results?geo=${encodeURIComponent(cityGeoId)}${raceParam}${domainParam}${geoTypeParam}${fundingParam}`;
    } else {
      const resolved = resolveCityToGeographies(q);
      if (resolved.length === 0) {
        const countyFips = getCityCountyFips(q);
        if (countyFips) {
          url = `/results?geo=${encodeURIComponent(countyFips)}&geoType=county&cityFallback=${encodeURIComponent(q)}${raceParam}${domainParam}${fundingParam}`;
        } else {
          url = `/results?geo=${encodeURIComponent(q)}${raceParam}${domainParam}${geoTypeParam}${fundingParam}`;
        }
      } else if (resolved.length === 1) {
        url = `/results?geo=${encodeURIComponent(resolved[0])}${raceParam}${domainParam}${geoTypeParam}${fundingParam}`;
      } else {
        url = `/results?geo=${encodeURIComponent(q)}&geoType=city${raceParam}${domainParam}${fundingParam}`;
      }
    }
    router.push(url);
  };

  const push = (next: URLSearchParams) => {
    router.replace(`/search?${next.toString()}`, { scroll: false });
  };

  const toggleRace = (slug: string) => {
    const current = urlRaces.length > 0 ? urlRaces : ALL_RACE_SLUGS;
    const updated = current.includes(slug)
      ? current.filter(x => x !== slug)
      : [...current, slug];
    const next = new URLSearchParams(params.toString());
    // If all selected, remove param (implicit default)
    if (updated.length === ALL_RACE_SLUGS.length || updated.length === 0) {
      next.delete('races');
    } else {
      next.set('races', updated.join(','));
    }
    push(next);
  };

  const toggleDomain = (slug: string) => {
    const next = new URLSearchParams(params.toString());
    const updated = domains.includes(slug)
      ? domains.filter(x => x !== slug)
      : [...domains, slug];
    if (updated.length) next.set('domains', updated.join(','));
    else next.delete('domains');
    push(next);
  };

  const setGeoTypeSlug = (slug: string) => {
    const next = new URLSearchParams(params.toString());
    if (slug) next.set('geoType', slug);
    else next.delete('geoType');
    push(next);
  };

  // S8: Clear All filters
  const clearAll = () => {
    const next = new URLSearchParams();
    router.replace(`/search?${next.toString()}`, { scroll: false });
    setGeo('');
    setZipError(null);
    setFundingProgram('');
  };

  const hasFilters = urlRaces.length > 0 || domains.length > 0 || geoType || fundingProgram;

  // 2026-12-17: the geo text input's label/placeholder were a single fixed string regardless of
  // which Geography Type radio was selected -- fine for County/City/ZIP (a ZIP, city or county
  // name all fit "e.g. 68104 or Lincoln"), but gave no guidance at all for Census Tract or QCT,
  // which need an 11-digit tract FIPS code (e.g. "31055000100"), a completely different format a
  // user has no way to guess from "Enter a ZIP code, city, or county". Confirmed via live
  // click-through: typing the right 11-digit value in the (unconditionally rendered, so it was
  // never literally missing) field works correctly for both -- this was a labeling gap, not a
  // missing field or a dead geoType. 'state'/'us'/'cbsa' need no input at all (see FIXED_GEO_IDS
  // above), so the field doesn't need its own text there either.
  const GEO_INPUT_HINTS: Partial<Record<string, { label: string; placeholder: string }>> = {
    census_tract: { label: 'Enter a Census Tract FIPS code', placeholder: 'e.g. 31055000100 (11 digits)' },
    qct: { label: 'Enter the Census Tract FIPS code for the QCT', placeholder: 'e.g. 31043094200 (11 digits)' },
  };
  const geoInputHint = GEO_INPUT_HINTS[geoType];
  const geoInputDisabled = geoType === 'state' || geoType === 'us' || geoType === 'cbsa';

  return (
    <aside className="search-sidebar">
      {/* Geo text input */}
      <div className="sidebar-group">
        <label className="zip-search__label" htmlFor="sidebar-geo-input">
          {geoInputDisabled ? 'No location needed for this geography type' : (geoInputHint?.label ?? 'Enter a ZIP code, city, or county')}
        </label>
        <div className="zip-search__row">
          <input
            id="sidebar-geo-input"
            className="zip-search__input"
            type="text"
            value={geo}
            onChange={e => { setGeo(e.target.value); setZipError(null); }}
            onKeyDown={e => e.key === 'Enter' && searchNow()}
            placeholder={geoInputDisabled ? '' : (geoInputHint?.placeholder ?? 'e.g. 68104 or Lincoln')}
            disabled={geoInputDisabled}
            aria-describedby={zipError ? 'zip-error' : undefined}
          />
        </div>
        {zipError && (
          <p
            id="zip-error"
            role="alert"
            style={{ marginTop: '0.375rem', fontSize: '0.8125rem', color: '#D54309', fontWeight: 500 }}
          >
            {zipError}
          </p>
        )}
      </div>

      {/* Geography Type — S7: includes QCT */}
      <div className="sidebar-group">
        <div className="sidebar-group__title">Geography Type</div>
        {GEO_TYPES.map(({ label, slug }) => (
          <label key={slug} className="sidebar-option">
            <input
              type="radio"
              name="geo-type"
              value={slug}
              checked={geoType === slug}
              onChange={() => setGeoTypeSlug(slug)}
            />
            {label}
          </label>
        ))}
      </div>

      {/* S4: County sub-selector — shown only when County geo type active */}
      {geoType === 'county' && (
        <div className="sidebar-group">
          <label className="zip-search__label" htmlFor="county-select">
            Select a county
          </label>
          <select
            id="county-select"
            value={geo}
            onChange={e => { setGeo(e.target.value); setZipError(null); }}
            style={{
              width: '100%',
              padding: '0.375rem 0.75rem',
              border: '1px solid #A9AEB1',
              borderRadius: '2px',
              fontSize: '0.875rem',
              backgroundColor: '#FFFFFF',
            }}
          >
            <option value="">— Select county —</option>
            {NE_COUNTIES.map(c => (
              <option key={c.fips} value={c.fips}>
                {c.name} County
              </option>
            ))}
          </select>
        </div>
      )}

      {/* S5: Funding Program dropdown */}
      <div className="sidebar-group">
        <label className="zip-search__label" htmlFor="funding-select">
          Funding Program <span style={{ color: '#71767a', fontWeight: 400 }}>(optional)</span>
        </label>
        <select
          id="funding-select"
          value={fundingProgram}
          onChange={e => setFundingProgram(e.target.value)}
          style={{
            width: '100%',
            padding: '0.375rem 0.75rem',
            border: '1px solid #A9AEB1',
            borderRadius: '2px',
            fontSize: '0.875rem',
            backgroundColor: '#FFFFFF',
          }}
        >
          <option value="">— All programs —</option>
          {FUNDING_PROGRAMS.map(p => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
      </div>

      {/* Race / Ethnicity — S6: 8 options, all checked by default */}
      <div className="sidebar-group">
        <div className="sidebar-group__title">Race / Ethnicity</div>
        {RACES.map(({ label, slug }) => (
          <label key={slug} className="sidebar-option">
            <input
              type="checkbox"
              checked={races.includes(slug)}
              onChange={e => { e.preventDefault(); toggleRace(slug); }}
            />
            {label}
          </label>
        ))}
      </div>

      {/* Categories — S3: 13 domains, S9: count badges */}
      <div className="sidebar-group">
        <div className="sidebar-group__title">Categories</div>
        {CATEGORIES.map(({ label, slug }) => (
          <label key={slug} className="sidebar-option">
            <input
              type="checkbox"
              checked={domains.includes(slug)}
              onChange={e => { e.preventDefault(); toggleDomain(slug); }}
            />
            {label}
            {/* S9: indicator count badge */}
            {domainCounts[slug] != null && (
              <span
                style={{
                  marginLeft: '0.375rem',
                  fontSize: '0.6875rem',
                  backgroundColor: '#E1F3F8',
                  color: '#005EA2',
                  borderRadius: '99px',
                  padding: '0.0625rem 0.375rem',
                  fontWeight: 600,
                  verticalAlign: 'middle',
                }}
              >
                {domainCounts[slug]}
              </span>
            )}
          </label>
        ))}
      </div>

      {/* Action buttons */}
      <div className="sidebar-group" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <button
          className="zip-search__btn"
          onClick={searchNow}
          // 2026-12-17: 'us' and 'cbsa' are fixed single-geography types exactly like 'state'
          // (see FIXED_GEO_IDS and the searchNow() comment above) -- they need no typed value,
          // but this check only ever exempted 'state', so with the geo text input left empty
          // (the natural thing to do for a type the sidebar's own comments describe as needing
          // "no text input") the button stayed permanently disabled and the form could never be
          // submitted. Confirmed live: selecting "National (US)" with the text field empty left
          // Search Now disabled with no way to proceed.
          disabled={geoType !== 'state' && geoType !== 'us' && geoType !== 'cbsa' && !geo.trim()}
          style={{ width: '100%' }}
        >
          Search Now
        </button>
        {/* S8: Clear All Filters — shown only when filters are active */}
        {hasFilters && (
          <button
            type="button"
            onClick={clearAll}
            style={{
              width: '100%',
              padding: '0.5rem',
              border: '1px solid #A9AEB1',
              borderRadius: '2px',
              backgroundColor: '#FFFFFF',
              color: '#565C65',
              cursor: 'pointer',
              fontSize: '0.875rem',
              fontWeight: 400,
            }}
          >
            Clear All Filters
          </button>
        )}
      </div>
    </aside>
  );
}
