/**
 * Resolves a city name or partial text into a list of geography IDs (ZCTAs or
 * county FIPS) that the results page can filter on.
 *
 * Usage:
 *   const ids = resolveCityToGeographies('Lincoln', crosswalkRows);
 *   // returns ['68501', '68502', ...] for Lincoln, NE ZCTAs
 */

/** Hard-coded Nebraska city → ZCTA list (top 10 cities by population) */
const CITY_ZCTA_MAP: Record<string, string[]> = {
  omaha: [
    '68104', '68105', '68106', '68107', '68108', '68110', '68111', '68112',
    '68114', '68116', '68117', '68118', '68122', '68124', '68127', '68130',
    '68131', '68132', '68134', '68135', '68136', '68137', '68138', '68142',
    '68144', '68147', '68152', '68154', '68157', '68164',
  ],
  lincoln: [
    '68501', '68502', '68503', '68504', '68505', '68506', '68507', '68508',
    '68510', '68512', '68514', '68516', '68517', '68520', '68521', '68522',
    '68523', '68524', '68526', '68527', '68528', '68531', '68542',
  ],
  bellevue: ['68005', '68123'],
  'grand island': ['68801', '68803'],
  kearney: ['68845', '68847', '68848'],
  fremont: ['68025'],
  hastings: ['68901', '68902'],
  'north platte': ['69101', '69103'],
  norfolk: ['68701', '68702'],
  'columbus': ['68601'],
};

/** Hard-coded Nebraska city → county FIPS (for county-level fallback).
 *  Corrected 2026-12-16 (re-audit on fix/main-canonical-reconciliation): 4 of these 10 FIPS
 *  codes were still wrong counties (bellevue, kearney, fremont, norfolk) — verified against
 *  the canonical county list used elsewhere in this app (lib/geo-name.ts / results-client.tsx's
 *  NE_COUNTY_FIPS). 'north platte' was already correct on this branch (31111/Lincoln County),
 *  unlike the other 4 — this branch evolved independently from the one where this was first
 *  audited, so don't assume the same 5 entries are wrong here. Currently unreachable in the
 *  normal search flow (CITY_ZCTA_MAP below pre-empts this map for all 10 exact city names),
 *  but kept correct as a landmine fix in case that ever changes. */
const CITY_COUNTY_MAP: Record<string, string> = {
  omaha: '31055',       // Douglas County
  bellevue: '31153',    // Sarpy County (was wrongly 31055/Douglas)
  lincoln: '31109',     // Lancaster County
  'grand island': '31079', // Hall County
  kearney: '31019',     // Buffalo County (was wrongly 31099/Kearney County — name collision)
  fremont: '31053',     // Dodge County (was wrongly 31167/Stanton)
  hastings: '31001',    // Adams County
  'north platte': '31111', // Lincoln County (already correct on this branch)
  norfolk: '31117',     // Madison County (was wrongly 31119/McPherson)
  columbus: '31141',    // Platte County
};

/**
 * Returns the county FIPS for a city name, or null if not found.
 * Used as a fallback when ZCTA-level data is unavailable for a city search.
 */
export function getCityCountyFips(cityName: string): string | null {
  const q = cityName.trim().toLowerCase();
  return CITY_COUNTY_MAP[q] ?? null;
}

export interface GeoEntry {
  geography_id: string;
  geography_type?: string;
  name?: string;
}

/**
 * Resolves a city name or ZIP to a list of geography IDs.
 * Checks hardcoded map first, then falls back to crosswalk name matching.
 */
export function resolveCityToGeographies(
  input: string,
  crosswalk: GeoEntry[] = [],
): string[] {
  const q = input.trim().toLowerCase();

  // 1. Direct ZIP passthrough (5 digits)
  if (/^\d{5}$/.test(q)) return [q];

  // 2. Hardcoded ZCTA map
  if (CITY_ZCTA_MAP[q]) return CITY_ZCTA_MAP[q];

  // 3. Partial match in hardcoded map (e.g. "omah" matches "omaha")
  for (const [city, zctas] of Object.entries(CITY_ZCTA_MAP)) {
    if (city.startsWith(q) || q.startsWith(city)) return zctas;
  }

  // 4. County FIPS fallback
  if (CITY_COUNTY_MAP[q]) return [CITY_COUNTY_MAP[q]];

  // 5. Crosswalk name match (dynamic data)
  const matches = crosswalk.filter((g) => {
    const name = (g.name ?? '').toLowerCase();
    return name.includes(q) || q.includes(name.split(' ')[0]);
  });
  if (matches.length) return matches.map((g) => g.geography_id);

  // 6. No match — return empty; caller should show "not found" message
  return [];
}
