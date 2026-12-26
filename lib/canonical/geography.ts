/**
 * Canonical geography normalization — rebuilt against `fix/main-canonical-reconciliation`.
 *
 * Rebuilt from scratch, not ported verbatim from phase-1-foundation-canonical.
 * Two different geo-id formats coexist in this branch's data, confirmed by
 * direct inspection, and they must NOT be normalized the same way:
 *
 *  1. Plain/natural ids — geo_crosswalk.json (the reference/lookup table):
 *     zcta and county are already 5-digit FIPS, tract is already 11-digit
 *     FIPS, and PLACE IS NOT A FIPS CODE AT ALL — all 573 place rows use a
 *     hand-rolled `city_<slug>` id (e.g. "city_omaha"), not a Census Place
 *     FIPS/GNIS code. Porting the prior branch's blanket "slice last 7
 *     chars" place logic here would silently mangle every place id.
 *
 *  2. Composite IPUMS-style padded codes — 17-char codes like
 *     "02000000000031000" (state), "04000000000031055" (county), and
 *     "07000000003128000" (place: "07" + padding + a 7-digit Census Place
 *     FIPS, e.g. Lincoln City's "3128000" — confirmed against
 *     geo_indicators_economics__business_revenue.json's `GEO_NAME: "Lincoln
 *     City, NE"` row). A broader data-warehouse audit (2026-12-16) found
 *     this place composite form IS present and live, in several
 *     results-client.tsx ALL_DATA_FILES entries (business_revenue,
 *     employment, full_coverage, poverty_allrace, wages_*, housing,
 *     education, environmental_health, other, workforce, social_justice) —
 *     correcting this module's earlier claim that "no zcta/tract/place
 *     composite form exists," which only checked the 5
 *     geo_indicators_staging_*.json files, not this much larger file set.
 *     results-client.tsx's OWN local normalizeGeoCode() (not this module)
 *     blanket-slices every geo_code_long to the last 5 chars regardless of
 *     level — for this place form that truncates the 7-digit FIPS to its
 *     last 5 (e.g. "3128000" -> "28000"), corrupting geography_id for every
 *     place-level row from those files. Flagged to search-results-audit,
 *     not fixed here — that file is their territory.
 *
 * lib/data.ts's normalizeGeoCode() already handled the county composite
 * form correctly (`.slice(-5)` happens to land on the right 5 chars), but
 * its state branch (`.slice(-2)`) grabs the trailing county-suffix padding
 * instead of the embedded state FIPS, e.g. "02000000000031000".slice(-2)
 * is "00", not "31" — confirmed live via libNormalizeGeoCode in
 * results-client.tsx, which processes exactly this field. See the lib/data.ts
 * fix applied in the same commit as this module.
 */

export type GeoLevel =
  | 'us'
  | 'state'
  | 'cbsa'
  | 'county'
  | 'county_subdivision'
  | 'zcta'
  | 'tract'
  | 'place'
  | 'school'
  | 'district'
  /** a pooled rural / urban / frontier area (ids 'rural_pool:<key>'): not a place; only the Rural vs urban view and the thin-group fallback read it */
  | 'region';

const SCOPE_TO_LEVEL: Record<string, GeoLevel> = {
  region: 'region',
  '1': 'us', '01': 'us', us: 'us',
  '2': 'state', '02': 'state', state: 'state',
  '3': 'cbsa', '03': 'cbsa', cbsa: 'cbsa',
  '4': 'county', '04': 'county', county: 'county', counties: 'county',
  '5': 'county_subdivision', '05': 'county_subdivision', county_subdivision: 'county_subdivision',
  // '7'/'07' is place in the composite-code family (confirmed via GEO_NAME
  // "Lincoln City, NE" on a "07"-typed row), not zcta — corrected from this
  // module's first draft, which copied lib/data.ts's GEO_TYPE_MAP entry
  // without re-verifying it against this specific composite-code family.
  // lib/data.ts's own '7'/'07'->'zcta' entry is unreached today (no live
  // staging row uses geo_type '7'), so it was never actually exercised either.
  '7': 'place', '07': 'place',
  zcta: 'zcta', ZCTA: 'zcta',
  tract: 'tract',
  place: 'place',
  school: 'school',
  district: 'district',

  // 2026-12-17: pipeline-etl-audit's full-catalog completeness sweep found 3 more real
  // geo_type/geography_level spellings this table was missing, confirmed safe to add because
  // normalizeGeoId() either has no special branch for the target level ('us', 'cbsa' -- the id
  // passes through unchanged either way, and still satisfies search-sidebar.tsx's
  // gcl.endsWith(FIXED_GEO_IDS[...]) match) or the raw id these rows actually carry is already
  // short enough that the branch is a no-op ('county' -- see 'local' below). Unlike those three,
  // 'city'/'City' (geo_city_data.json, geo_indicators_city.json, ~22,300 rows combined) is
  // deliberately NOT added here: their ids are a third, previously undocumented place-id scheme
  // ("City:Ainsworth", colon-separated) distinct from both schemes this module's file header
  // already documents (geo_crosswalk.json's "city_<slug>" and the 17-char composite form) --
  // normalizeGeoId's place branch would blind-slice "City:Ainsworth" to its last 7 characters
  // and corrupt it (e.g. "City:Ainsworth".slice(-7) = "nsworth"). Flagged to
  // search-results-audit/downloads-audit as a real finding, not fixed here.
  national: 'us', // pipeline_staging/employment_*_rows.json (21 rows): id "01000000000000000"
  // ends with FIXED_GEO_IDS.us's "1000000000000000", confirmed live.
  metro: 'cbsa', // pipeline_staging/employment_*_rows.json, fork3/4/5_*_rows.json (85 rows): id
  // "0[13]000000000036540" ends with FIXED_GEO_IDS.cbsa's "36540", confirmed live.
  local: 'county', // geo_indicators_social_justice_r1_allrace.json (14 rows): geography_id is
  // already a bare 5-digit county FIPS (e.g. "31109" = Lancaster County), not a level needing
  // decoding -- same mistagged-as-county-data pattern search-sidebar.tsx already documented for
  // 'county_subdivision', just a different raw spelling.

  // 2026-12-17 (downloads-audit): 'city'/'City' were left out above deliberately, per the
  // comment at this table's start, because geo_city_data.json/geo_indicators_city.json's
  // ~12,500 rows use the colon-separated "City:<name>" scheme, not the 17-char composite form
  // normalizeGeoId()'s place branch decodes -- adding a blind 'city'->'place' entry would have
  // corrupted those ids. But employment_lfpr_rows.json/employment_joblessness_rows.json/
  // employment_ep_ratio_rows.json (41 rows combined) ALSO use geo_type 'city' and DO use the
  // 17-char composite form ("07000000003128000" = Lincoln City's 7-digit Place FIPS, same family
  // as 'national'/'metro' above) -- confirmed by direct inspection of all 3 files. Since
  // classifyGeoLevel() only sees the geo_type STRING, not the id's own shape, one 'city' entry
  // has to serve both id schemes; normalizeGeoId()'s place branch below is taught to recognize
  // and pass through the colon scheme unchanged, the same way it already does for geo_crosswalk.
  // json's "city_<slug>" scheme. Without this, ALL of city/national/metro's composite-form rows
  // in these 3 files leaked through every geography filter (classifyGeoLevel returned undefined
  // for 'city', so the filter's `level !== undefined` guard never excluded them) -- confirmed
  // live: geoFilter=state on nea.labor_force_participation_rate returned 28 rows spanning
  // national/state/metro/city levels, only 1 of which was actually state-level.
  city: 'place', City: 'place',
};

/** Classifies a raw geo_type/geography_level value into a canonical level. */
export function classifyGeoLevel(raw: string): GeoLevel | undefined {
  return SCOPE_TO_LEVEL[raw];
}

/**
 * Normalizes a geo id for the given level. Level-aware (unlike a blanket
 * `.slice(-N)`). Place has two coexisting, incompatible id schemes on this
 * branch: geo_crosswalk.json's hand-rolled `city_<slug>` (not a FIPS code —
 * passed through unchanged) and a 17-char composite form carrying a real
 * 7-digit Census Place FIPS in its last 7 chars (decoded). There is no
 * bridge between the two schemes (geo_crosswalk.json's place table uses
 * city_<slug> only, never a Place FIPS) — resolveGeo() cannot join a
 * decoded Place FIPS id back to geo_crosswalk.json; that gap is separate
 * from this function's job of decoding the id correctly in the first place.
 */
export function normalizeGeoId(rawId: string, level: GeoLevel): string {
  if (level === 'region') return rawId; // 'rural_pool:<key>' is an id, never sliced
  if (level === 'place') {
    if (/^city_/i.test(rawId)) return rawId; // geo_crosswalk.json's own scheme
    // geo_city_data.json/geo_indicators_city.json's "City:<name>" scheme (e.g. "City:Ainsworth")
    // -- confirmed these never carry a real Place FIPS, so pass through unchanged rather than
    // blind-slicing the last 7 chars, which would corrupt it (e.g. "City:Ainsworth" -> "nsworth").
    if (rawId.includes(':')) return rawId;
    return rawId.length > 7 ? rawId.slice(-7) : rawId;
  }
  if (level === 'zcta') return rawId.slice(-5);
  if (level === 'tract') return rawId.length > 11 ? rawId.slice(-11) : rawId;
  if (level === 'county') {
    // geo_indicators_civic.json uses a 16-char composite id with the same
    // trailing 3-char suffix convention the 'state' branch below already
    // accounts for, but applied after the 5-digit county FIPS instead of
    // after the state FIPS, e.g. "4000000031055000" (Douglas County) where
    // the real FIPS "31055" sits before a literal "000" suffix, not in the
    // last 5 chars. Confirmed live: all 558 county rows across every one of
    // the 93 NE counties in that file share this exact 16-char/"000"-suffix
    // shape, and no real NE county FIPS suffix is "000" (NE's own are all
    // odd, 001-199), so detecting it by length+suffix is safe and leaves
    // the standard 17-char no-suffix form (used by every other wired file)
    // unaffected.
    if (rawId.length === 16 && rawId.endsWith('000')) return rawId.slice(-8, -3);
    return rawId.slice(-5);
  }
  if (level === 'state') {
    if (rawId.length > 5) {
      // Composite form: state FIPS sits in the 3 chars before the trailing
      // 3-char county suffix, e.g. "02000000000031000" -> "031" -> "31".
      const chunk = rawId.slice(-6, -3).replace(/^0+/, '');
      return chunk.padStart(2, '0');
    }
    return rawId.slice(-2);
  }
  return rawId;
}

export function resolveGeo(row: {
  geography_id?: string | number;
  geo_code_long?: string | number;
  geo_id?: string | number;
  geo_type?: string;
  geography_level?: string;
}): { level: GeoLevel | undefined; id: string } {
  const level = classifyGeoLevel(row.geo_type ?? row.geography_level ?? '');
  // Coerce to string at this boundary: confirmed live (geo_indicators_civic_allrace.json's
  // geo_code_long is a JSON number, 31, not "31") that real row data sometimes violates the
  // string type this function and normalizeGeoId() declare -- JSON isn't type-checked at
  // runtime, so a `?? ''` fallback alone doesn't help when the field IS present but numeric.
  // Crashed normalizeGeoId's `.slice()` call before this fix (reproduced live via the
  // Downloads page's Civic-domain export, not something newly introduced).
  const rawId = String(row.geo_code_long ?? row.geography_id ?? row.geo_id ?? '');
  if (level === 'state') {
    // This app is single-state (Nebraska) scope -- no genuine state-level row can be FIPS "00".
    // Confirmed 3 malformed geo_code_long/geography_id shapes across 8 wired files that defeat
    // normalizeGeoId()'s composite-extraction logic and produce "00" instead of "31": an
    // all-zero composite with no real FIPS embedded, a 5-char code with the FIPS at the start
    // instead of embedded before a 3-char suffix, and a 17-char code with the FIPS at the start
    // followed by zeros. Trusting the postcondition (any "00" result here is wrong) instead of
    // special-casing each shape, since a new malformed shape in a future file would otherwise
    // slip through uncaught. 3 more files skip geo_code_long and carry the literal string "NE"
    // in geography_id directly -- valid but inconsistent with the FIPS convention every other
    // file uses; mapped to "31" too so the same real place always gets the same geography_id.
    const normalized = normalizeGeoId(rawId, level);
    return { level, id: (normalized === '00' || rawId === 'NE') ? '31' : normalized };
  }
  return { level, id: level ? normalizeGeoId(rawId, level) : rawId };
}

/**
 * geo_crosswalk.json's tract rows carry `parent_county` as an UNPADDED
 * 3-digit county FIPS fragment (e.g. "023"), not the 5-digit
 * state+county `geography_id` county rows use (e.g. "31023") — joining a
 * tract to its county means combining the tract's own 2-digit state
 * prefix with this padded fragment, not a direct string match.
 */
export function tractParentCountyFips(tract: { geography_id: string; parent_county: string }): string {
  const stateFips = tract.geography_id.slice(0, 2);
  const countyFips = tract.parent_county.padStart(3, '0');
  return stateFips + countyFips;
}

/**
 * No zcta_county_bridge.json exists on this branch (same governance gap as
 * phase-1-foundation-canonical) — geo_crosswalk.json's zcta rows never
 * populate parent_county, and a ZCTA can span multiple counties, so there
 * is no correct answer to synthesize here. Throws loudly rather than
 * guessing a wrong primary county.
 */
export function getZctaCountyBridge(_baseUrl?: string): never {
  throw new Error(
    'public/data/zcta_county_bridge.json does not exist. ZCTA-to-county ' +
      'joins need a real bridge table (a ZCTA can span multiple counties); ' +
      'geo_crosswalk.json leaves parent_county empty for every zcta row.',
  );
}

export function primaryCountyForZcta(_zcta: string, _baseUrl?: string): never {
  return getZctaCountyBridge(_baseUrl);
}
