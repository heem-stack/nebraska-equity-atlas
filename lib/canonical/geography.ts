export type GeoLevel =
  | 'national' | 'state' | 'county' | 'zcta' | 'tract' | 'place' | 'cbsa'
  | 'school' | 'district' | 'county_subdivision' | 'unknown';

export type GeoResolution = {
  level: GeoLevel;
  /** The real, minimal identifier: 2-digit state FIPS, 5-digit county/ZCTA FIPS, 11-digit tract
   *  FIPS, or the raw place code — never a composite. */
  id: string;
};

// Composite scope prefixes seen across TRACKC/IPUMS-style geo_code_long values, keyed by the
// leading scope digits as they appear BEFORE any leading-zero stripping, so both the 17/18-char
// form ('04000000000031055') and the leading-zero-dropped 16-char form ('4000000000031055')
// resolve to the same level.
const SCOPE_TO_LEVEL: Record<string, GeoLevel> = {
  '1': 'national', '01': 'national',
  '2': 'state', '02': 'state',
  '3': 'cbsa', '03': 'cbsa',
  '4': 'county', '04': 'county',
  '5': 'county_subdivision', '05': 'county_subdivision',
  '7': 'place', '07': 'place',
};

const SLUG_TO_LEVEL: Record<string, GeoLevel> = {
  zcta: 'zcta', zip: 'zcta', county: 'county', city: 'place', place: 'place',
  tract: 'tract', census_tract: 'tract', qct: 'tract', msa: 'cbsa', cbsa: 'cbsa',
  national: 'national', us: 'national', state: 'state', school: 'school', district: 'district',
};

/**
 * A row's OWN geo_type/geography_level field, when present, is authoritative. Falls back to
 * 'unknown' rather than guessing from the id's own shape or from a filename, since guessing is
 * exactly the pattern this module exists to replace.
 */
export function classifyGeoLevel(row: {
  geo_type?: string | number | null;
  geography_level?: string | number | null;
}): GeoLevel {
  const raw = row.geo_type ?? row.geography_level;
  if (raw != null) {
    const s = String(raw).trim().toLowerCase();
    if (SCOPE_TO_LEVEL[s]) return SCOPE_TO_LEVEL[s];
    if (SLUG_TO_LEVEL[s]) return SLUG_TO_LEVEL[s];
  }
  return 'unknown';
}

/**
 * Extracts the real, minimal geo id from any format seen in this codebase:
 *   - already-minimal: "31055" (county/ZCTA), "31" (state), "31055001400" (11-digit tract)
 *   - IPUMS/TRACKC composite, with or without a leading zero on the scope prefix:
 *     "04000000000031055" / "4000000000031055" -> county "31055"
 *     "02000000000031000" / "2000000000031000" -> state "31" (NOT the last 5 digits — a
 *       state-level row's composite still carries a bogus-looking 5-digit tail, but state FIPS
 *       is 2 digits; the two pre-existing normalizeGeoCode() implementations in this codebase
 *       (lib/data.ts and results-client.tsx) both got this wrong, always slicing the last 5
 *       regardless of scope)
 *     "07000000003128000" -> place "3128000" (7-digit Census place code — NOT sliced to 5; both
 *       pre-existing implementations' blanket slice(-5) would truncate this to "28000", a wrong,
 *       non-existent place code)
 * Requires the row's already-classified level to decide how to slice a composite correctly.
 */
export function normalizeGeoId(rawId: string | number | null | undefined, level: GeoLevel): string {
  if (rawId == null) return '';
  const code = String(rawId).trim();

  // Non-numeric ids (e.g. city-level rows encoded as "City:Omaha", "City:Grand Island") are
  // never composite FIPS codes, however long -- the length/slicing logic below assumes a
  // purely numeric string. Without this check, a name like "City:Bellevue" (> 11 chars) hit
  // the 'place' branch's positional code.slice(-7) and came out as "ellevue": confirmed to
  // corrupt 77 of 115 real city ids before this fix (geo_indicators_city.json / _supplemental),
  // worse than the blank geography_id it replaced. Strip the known "City:" prefix and return
  // the real name unsliced; a future, differently-prefixed non-numeric id falls through to the
  // plain `code` return below rather than being guessed at.
  if (!/^\d+$/.test(code)) {
    return code.replace(/^City:/i, '');
  }

  if (code.length <= 11) return code; // already minimal (state/county/zcta/tract-length)

  switch (level) {
    case 'state':
      // The trailing 2 chars of this composite are always zero-fill, not the state FIPS --
      // real rows (confirmed: geo_indicators_housing.json / education.json's Nebraska row,
      // "...0000031000" and "0...031000" leading-zero forms both) carry the 2-digit,
      // zero-padded-to-3 state FIPS at [-6,-3) ("031" -> "31"), not the tail. slice(-2) on
      // '2000000000031000' silently returned '00' -- a value that *looks* valid but is wrong
      // for every real state row, worse than the blank it replaced. One source file
      // (geo_indicators_civic.json) encodes its state row as all zeros with no real FIPS
      // anywhere in it -- a source-data gap no slicing strategy can recover from; that case
      // correctly falls through to '' here rather than returning a fake-looking '0'.
      return code.slice(-6, -3).replace(/^0+/, '');
    case 'place':
      return code.slice(-7);
    case 'county':
    case 'zcta':
    case 'county_subdivision':
      return code.slice(-5);
    case 'tract':
      return code.slice(-11);
    default:
      // Unknown level on a composite-looking id — best-effort last-5; should be rare.
      return code.slice(-5);
  }
}

/** Convenience wrapper combining classifyGeoLevel + normalizeGeoId for a row that carries both
 *  its own type field and its own id field. */
export function resolveGeo(row: {
  geo_type?: string | number | null;
  geography_level?: string | number | null;
  geo_code_long?: string | number | null;
  geography_id?: string | number | null;
}): GeoResolution {
  const level = classifyGeoLevel(row);
  const rawId = row.geo_code_long ?? row.geography_id;
  return { level, id: normalizeGeoId(rawId, level) };
}

// ── ZCTA <-> county bridge (ragged hierarchy — a ZCTA can span multiple counties) ────────────

export type ZctaCountyLink = {
  zcta: string;
  countyFips: string;
  /** Share of the ZCTA's population/area in this county, 0-1. Sums to ~1 across all links for a
   *  given ZCTA. A ZCTA<->county relationship is many-to-many, not 1:1 — a single parent_county
   *  column cannot represent this correctly even once padding is fixed. */
  shareOfZcta: number;
};

let _zctaCountyBridge: Map<string, ZctaCountyLink[]> | null = null;

/**
 * Loads the ZCTA-to-county bridge. Source: Census Bureau's published "ZCTA to County
 * Relationship File" — NOT derivable from geo_crosswalk.json's existing columns. Expects the
 * relationship file to be fetched/placed at public/data/zcta_county_bridge.json by a pipeline
 * step that does not exist yet (see lib/canonical/ hand-over notes). Until that step exists,
 * this throws loudly rather than returning an empty/wrong bridge silently.
 */
export async function getZctaCountyBridge(baseUrl = ''): Promise<Map<string, ZctaCountyLink[]>> {
  if (_zctaCountyBridge) return _zctaCountyBridge;
  const res = await fetch(`${baseUrl}/data/zcta_county_bridge.json`);
  if (!res.ok) {
    throw new Error(
      'zcta_county_bridge.json not found — this file does not exist yet; ZIP-to-county lookups ' +
        'cannot be answered until the bridge-table pipeline step is built.'
    );
  }
  const rows = (await res.json()) as ZctaCountyLink[];
  const map = new Map<string, ZctaCountyLink[]>();
  for (const r of rows) {
    const list = map.get(r.zcta) ?? [];
    list.push(r);
    map.set(r.zcta, list);
  }
  _zctaCountyBridge = map;
  return map;
}

/** Returns the county with the largest population/area share for a ZCTA — the right answer when
 *  a single county is required (e.g. a search result label). */
export async function primaryCountyForZcta(zcta: string, baseUrl = ''): Promise<string | null> {
  const bridge = await getZctaCountyBridge(baseUrl);
  const links = bridge.get(zcta);
  if (!links || links.length === 0) return null;
  return links.reduce((best, l) => (l.shareOfZcta > best.shareOfZcta ? l : best)).countyFips;
}
