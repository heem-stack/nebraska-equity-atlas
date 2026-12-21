// Resolves raw geo IDs (FIPS, ZIP, 'NE') to human-readable location names.
const COUNTY_NAMES: Record<string, string> = {
  '31001': 'Adams County, Nebraska',
  '31003': 'Antelope County, Nebraska',
  '31005': 'Arthur County, Nebraska',
  '31007': 'Banner County, Nebraska',
  '31009': 'Blaine County, Nebraska',
  '31011': 'Boone County, Nebraska',
  '31013': 'Box Butte County, Nebraska',
  '31015': 'Boyd County, Nebraska',
  '31017': 'Brown County, Nebraska',
  '31019': 'Buffalo County, Nebraska',
  '31021': 'Burt County, Nebraska',
  '31023': 'Butler County, Nebraska',
  '31025': 'Cass County, Nebraska',
  '31027': 'Cedar County, Nebraska',
  '31029': 'Chase County, Nebraska',
  '31031': 'Cherry County, Nebraska',
  '31033': 'Cheyenne County, Nebraska',
  '31035': 'Clay County, Nebraska',
  '31037': 'Colfax County, Nebraska',
  '31039': 'Cuming County, Nebraska',
  '31041': 'Custer County, Nebraska',
  '31043': 'Dakota County, Nebraska',
  '31045': 'Dawes County, Nebraska',
  '31047': 'Dawson County, Nebraska',
  '31049': 'Deuel County, Nebraska',
  '31051': 'Dixon County, Nebraska',
  '31053': 'Dodge County, Nebraska',
  '31055': 'Douglas County, Nebraska',
  '31057': 'Dundy County, Nebraska',
  '31059': 'Fillmore County, Nebraska',
  '31061': 'Franklin County, Nebraska',
  '31063': 'Frontier County, Nebraska',
  '31065': 'Furnas County, Nebraska',
  '31067': 'Gage County, Nebraska',
  '31069': 'Garden County, Nebraska',
  '31071': 'Garfield County, Nebraska',
  '31073': 'Gosper County, Nebraska',
  '31075': 'Grant County, Nebraska',
  '31077': 'Greeley County, Nebraska',
  '31079': 'Hall County, Nebraska',
  '31081': 'Hamilton County, Nebraska',
  '31083': 'Harlan County, Nebraska',
  '31085': 'Hayes County, Nebraska',
  '31087': 'Hitchcock County, Nebraska',
  '31089': 'Holt County, Nebraska',
  '31091': 'Hooker County, Nebraska',
  '31093': 'Howard County, Nebraska',
  '31095': 'Jefferson County, Nebraska',
  '31097': 'Johnson County, Nebraska',
  '31099': 'Kearney County, Nebraska',
  '31101': 'Keith County, Nebraska',
  '31103': 'Keya Paha County, Nebraska',
  '31105': 'Kimball County, Nebraska',
  '31107': 'Knox County, Nebraska',
  '31109': 'Lancaster County, Nebraska',
  '31111': 'Lincoln County, Nebraska',
  '31113': 'Logan County, Nebraska',
  '31115': 'Loup County, Nebraska',
  '31117': 'McPherson County, Nebraska',
  '31119': 'Madison County, Nebraska',
  '31121': 'Merrick County, Nebraska',
  '31123': 'Morrill County, Nebraska',
  '31125': 'Nance County, Nebraska',
  '31127': 'Nemaha County, Nebraska',
  '31129': 'Nuckolls County, Nebraska',
  '31131': 'Otoe County, Nebraska',
  '31133': 'Pawnee County, Nebraska',
  '31135': 'Perkins County, Nebraska',
  '31137': 'Phelps County, Nebraska',
  '31139': 'Pierce County, Nebraska',
  '31141': 'Platte County, Nebraska',
  '31143': 'Polk County, Nebraska',
  '31145': 'Red Willow County, Nebraska',
  '31147': 'Richardson County, Nebraska',
  '31149': 'Rock County, Nebraska',
  '31151': 'Saline County, Nebraska',
  '31153': 'Sarpy County, Nebraska',
  '31155': 'Saunders County, Nebraska',
  '31157': 'Scotts Bluff County, Nebraska',
  '31159': 'Seward County, Nebraska',
  '31161': 'Sheridan County, Nebraska',
  '31163': 'Sherman County, Nebraska',
  '31165': 'Sioux County, Nebraska',
  '31167': 'Stanton County, Nebraska',
  '31169': 'Thayer County, Nebraska',
  '31171': 'Thomas County, Nebraska',
  '31173': 'Thurston County, Nebraska',
  '31175': 'Valley County, Nebraska',
  '31177': 'Washington County, Nebraska',
  '31179': 'Wayne County, Nebraska',
  '31181': 'Webster County, Nebraska',
  '31183': 'Wheeler County, Nebraska',
  '31185': 'York County, Nebraska',
};

/**
 * 2026-12-18 (Census Tract / QCT page-title bug): an 11-digit tract FIPS (state+county+tract,
 * e.g. "31055000200") splits into a real, human-readable location -- state+county FIPS
 * ("31055" -> Douglas County) plus a tract number (the trailing 6 digits, conventionally an
 * implied 2-decimal number: "000200" -> tract "2", "094200" -> tract "942"). Resolving this
 * instead of just the county means a tract-specific search no longer looks like a countywide
 * one.
 */
function resolveTractName(fips11: string): string {
  const stateCounty = fips11.slice(0, 5);
  const tractCode = fips11.slice(5);
  const county = COUNTY_NAMES[stateCounty];
  const tractNumRaw = Number(tractCode);
  const tractLabel = Number.isFinite(tractNumRaw)
    ? (tractNumRaw % 100 === 0 ? String(tractNumRaw / 100) : (tractNumRaw / 100).toFixed(2))
    : tractCode;
  return county ? `Census Tract ${tractLabel}, ${county}` : `Census Tract ${tractLabel} (FIPS ${fips11})`;
}

export function resolveGeoName(rawGeoId: string, geoType?: string): string {
  if (!rawGeoId) return '';
  // 2026-12-18 (Census Tract / QCT page-title bug): checked before the generic ">5-digit FIPS"
  // truncation below, which was built for a different purpose (search-sidebar.tsx's fixed
  // National/CBSA geo ids) and silently ate every tract/QCT id's trailing 6 digits, truncating
  // an 11-digit tract FIPS to its first 5 (the county) and showing just the county name --
  // confirmed live: a Census Tract or QCT search for one specific tract rendered the page title
  // "Douglas County, Nebraska", indistinguishable from an actual countywide search. Also strips
  // a literal "QCT:" prefix (the format public/data/geo_qct_crosswalk.json's own geography_id
  // field uses) so a QCT id copied from that file, rather than typed in the bare-FIPS format
  // search-sidebar.tsx's own placeholder asks for, still resolves to a real name instead of
  // rendering completely unresolved ("QCT:31043094200" verbatim, confirmed live) — the data
  // mismatch itself is handled separately in search-sidebar.tsx and components/results-client.tsx.
  if (geoType === 'census_tract' || geoType === 'tract' || geoType === 'qct') {
    const bareFips = rawGeoId.replace(/^QCT:/i, '');
    if (/^\d{11}$/.test(bareFips)) return resolveTractName(bareFips);
  }
  // 2026-12-17: added while wiring search-sidebar.tsx's new 'National (US)' and 'Metro Area
  // (CBSA)' Search options -- this function previously guessed the geography TYPE purely from
  // the shape of rawGeoId (digit count, prefix, etc.), with no access to the geoType URL param
  // at all. Their fixed geo ids (search-sidebar.tsx's FIXED_GEO_IDS) are all-digit and longer
  // than 5 chars, which the generic fallback below truncates to the first 5 digits and
  // misreads as a ZIP code -- confirmed live, geo=1000000000000000&geoType=us rendered the page
  // title "ZIP Code 10000, Nebraska" instead of "United States". Checking geoType first avoids
  // touching any of the existing shape-based heuristics for the geo types that already worked.
  // Only one real CBSA exists in this dataset (Omaha-Council Bluffs, confirmed by scanning every
  // wired file's geo_type=='3' rows), so this is a fixed name for now, same as 'NE' below.
  // an 11-digit Nebraska id with no geoType is a census tract (a county is 5 digits), so the title names the tract,
  // not the county its first five digits would truncate to
  if (!geoType && /^31\d{9}$/.test(rawGeoId)) return resolveTractName(rawGeoId);
  if (geoType === 'us' || geoType === 'national') return 'United States';
  if (geoType === 'cbsa') return 'Omaha-Council Bluffs, NE-IA Metro Area';
  if (rawGeoId === 'NE' || rawGeoId === '31') return 'Nebraska (Statewide)';
  // Normalize IPUMS long FIPS (>5 all-digit chars) to standard 5-char county FIPS
  // (only when those five digits really are a Nebraska county: an unrecognised 6-digit id such as 123456 must not
  // be renamed "ZIP Code 12345")
  const geoId = rawGeoId.length > 5 && /^\d+$/.test(rawGeoId) && COUNTY_NAMES[rawGeoId.substring(0, 5)] ? rawGeoId.substring(0, 5) : rawGeoId;
  const county = COUNTY_NAMES[geoId];
  if (county) return county;
  if (/^\d{5}$/.test(geoId)) return `ZIP Code ${geoId}, Nebraska`;
  if (geoId.startsWith('City:')) {
    const cityName = geoId.slice(5).trim();
    return `${cityName}, Nebraska`;
  }
  // city_omaha → "Omaha, Nebraska" (geo_crosswalk place IDs)
  if (/^city_/i.test(geoId)) {
    const cityName = geoId.slice(5).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    return `${cityName}, Nebraska`;
  }
  // Plain-text geo params: lowercase city names (geo=omaha) or county names (geo=douglas).
  // These come from ?geo=omaha&geoType=city or ?geo=douglas&geoType=county URL patterns.
  if (/^[a-z][a-z\s'-]*$/i.test(geoId)) {
    const lowerGeoId = geoId.toLowerCase().trim();
    // Check Nebraska county names (e.g. "douglas" → "Douglas County, Nebraska")
    for (const countyFull of Object.values(COUNTY_NAMES)) {
      const countyNameOnly = countyFull.split(' County')[0].toLowerCase();
      if (
        lowerGeoId === countyNameOnly ||
        lowerGeoId === countyNameOnly + ' county' ||
        lowerGeoId === countyNameOnly + ' county, nebraska'
      ) {
        return countyFull;
      }
    }
    // Not a county — assume it is a city name, title-case it
    const titled = geoId.trim().replace(/\b\w/g, c => c.toUpperCase());
    return `${titled}, Nebraska`;
  }
  return rawGeoId;
}
