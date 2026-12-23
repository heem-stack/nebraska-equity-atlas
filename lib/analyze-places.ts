import { fetchData } from '@/lib/fetch-data';
import { censusPlaceClass } from '@/lib/analyze-place-class';

/**
 * Every Nebraska place that has a place shard (622 incl. census-designated places), for the /analyze geography search (Round 9, F4).
 *
 * The names and shard ids are geo_crosswalk.json's `place` entries ("Archer CDP, NE" is id `city_archer_cdp`, the file
 * public/data/geo_shards/place/city_archer_cdp.json). The list is fetched on first use, never bundled, and the search shows only the few
 * best matches, so the page never renders 622 options.
 */
export interface PlaceOption {
  /** the place shard id, e.g. "city_archer_cdp" */
  id: string;
  /** reader name as the crosswalk spells it, e.g. "Archer CDP, NE" */
  name: string;
}

interface CrosswalkEntry { geography_id?: string; geography_type?: string; name?: string }

/** the crosswalk's place entries, by name */
export function placesFromCrosswalk(rows: readonly CrosswalkEntry[]): PlaceOption[] {
  const out: PlaceOption[] = [];
  for (const r of rows) {
    if (r.geography_type !== 'place' || !r.geography_id || !r.name) continue;
    out.push({ id: r.geography_id, name: r.name });
  }
  return out.sort((a, b) => plain(a).localeCompare(plain(b), 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

/** "Archer CDP, NE" -> "Archer CDP" */
export const plain = (p: PlaceOption): string => p.name.replace(/,\s*NE$/, '');

const norm = (s: string) => s.toLowerCase().replace(/[.’']/g, '').replace(/\s+/g, ' ').trim();

/**
 * The best matches for a typed query: names that start with it, then names with a word that starts with it, then names that contain it.
 * At most `limit` results; an empty query matches nothing (the control shows its hint instead of a list).
 */
export function searchPlaces(places: readonly PlaceOption[], query: string, limit = 8): PlaceOption[] {
  const q = norm(query);
  if (!q) return [];
  const starts: PlaceOption[] = [];
  const words: PlaceOption[] = [];
  const inside: PlaceOption[] = [];
  for (const p of places) {
    const n = norm(plain(p));
    if (n.startsWith(q)) starts.push(p);
    else if (n.split(' ').some((w) => w.startsWith(q))) words.push(p);
    else if (n.includes(q)) inside.push(p);
  }
  return [...starts, ...words, ...inside].slice(0, limit);
}

/**
 * The geography id the banner uses for a place: the ten cities the select has always listed keep their "City:Omaha" id (so a place picked
 * in the search and the same city picked in the select are one selection); every other place uses its shard id.
 */
export function placeGeoId(place: PlaceOption, knownCities: ReadonlyArray<{ id: string; shardKey: string | null }>): string {
  return knownCities.find((c) => c.shardKey === place.id)?.id ?? place.id;
}

/**
 * The noun for a geography in a sentence ("11.8% of the city", "its share of the CDP"). The atlas knows a county id from a place id, the ten
 * cities of the select ("City:Omaha") and census-designated places (the name carries "CDP"). The crosswalk gives every other place the type
 * "place" and no municipal class, but the Census files the atlas is built from do (lib/analyze-place-class.ts, Round 15): that class is used
 * whenever it is known, so Chalco, Offutt AFB and Woodland Park read "CDP", not "city". Only a place those files give no class falls to the
 * population rule below. Nebraska law makes a municipality of more than 800 residents a city and a smaller one a village, but a
 * municipality's class follows proclamation and history, and the Census figures near 800 are estimates; a wrong noun is worse than a neutral one.
 * So the class is named only when BOTH the latest ACS population and the 2020 census count are clearly on one side of 800, by a margin of
 * 25%: 1,000 or more is a city, 600 or fewer is a village. Everything else (the two sources disagree, either is inside the band, either is
 * unknown) stays "place" (Round 12 M2: Archer CDP is a CDP; Round 13: McCook is a city; Round 14: conservative thresholds).
 */
export type GeoKind = 'county' | 'city' | 'village' | 'CDP' | 'place';
/** the 800-resident line between a Nebraska village and a city, and the 25% band around it inside which the class is not named */
export const NE_CITY_LINE = 800;
export const NE_CITY_MIN_CLEAR = NE_CITY_LINE * 1.25;
export const NE_VILLAGE_MAX_CLEAR = NE_CITY_LINE * 0.75;
/** the two population figures of a place that decide its noun */
export interface PlacePopulation { acs: number | null; census2020: number | null }
export function geoKind(geoId: string, name: string | null, population: PlacePopulation | null = null): GeoKind {
  if (geoId.startsWith('City:')) return 'city';
  if (!geoId.startsWith('city_')) return 'county';
  if (/\bCDP\b/.test(name ?? '') || /_cdp$/.test(geoId)) return 'CDP';
  const known = censusPlaceClass(geoId);
  if (known) return known;
  const a = population?.acs, c = population?.census2020;
  if (a == null || c == null || !Number.isFinite(a) || !Number.isFinite(c) || a <= 0 || c <= 0) return 'place';
  if (a >= NE_CITY_MIN_CLEAR && c >= NE_CITY_MIN_CLEAR) return 'city';
  if (a <= NE_VILLAGE_MAX_CLEAR && c <= NE_VILLAGE_MAX_CLEAR) return 'village';
  return 'place';
}

let cache: Promise<PlaceOption[]> | null = null;

async function fetchPlaces(init?: RequestInit): Promise<PlaceOption[]> {
  const r = await fetchData('/data/geo_crosswalk.json', init);
  if (!r.ok) throw new Error(`geo_crosswalk: HTTP ${r.status}`);
  const rows = (await r.json()) as CrosswalkEntry[];
  if (!Array.isArray(rows)) throw new Error('geo_crosswalk: not a list');
  return placesFromCrosswalk(rows);
}

/**
 * Fetches geo_crosswalk.json once (about 40 KB gzipped); a failed fetch is not cached, so the next use retries.
 *
 * Round 12 (F1): a browser that stored the pre-Release-7 file (1,232 entries, no places) under "max-age=31536000, immutable" serves it to a
 * default fetch for up to a year. fetchData() asks for revalidation; if the list STILL holds no place (a proxy answering from its own old
 * copy) it is fetched once more with cache "reload", which bypasses every cache and refreshes the stored entry. A list with no place after
 * that is an error, never an empty list: the search then says it could not load the places instead of "No place matches".
 */
export function loadPlaceOptions(): Promise<PlaceOption[]> {
  if (!cache) {
    cache = (async () => {
      let places = await fetchPlaces();
      if (places.length === 0) places = await fetchPlaces({ cache: 'reload' });
      if (places.length === 0) throw new Error('geo_crosswalk: no places in the list');
      return places;
    })();
    cache.catch(() => { cache = null; });
  }
  return cache;
}

/** test hook: forget the fetched list */
export function resetPlaceOptionsCache(): void { cache = null; }
