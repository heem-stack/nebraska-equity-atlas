import { fetchData } from '@/lib/fetch-data';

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
 * cities of the select ("City:Omaha") and census-designated places (the name carries "CDP"); it does not know a city from a village among
 * the other places, so those are "place" (Round 12, M2: DM-5 said "its share of the city" for Archer CDP).
 */
export type GeoKind = 'county' | 'city' | 'CDP' | 'place';
export function geoKind(geoId: string, name: string | null): GeoKind {
  if (geoId.startsWith('City:')) return 'city';
  if (!geoId.startsWith('city_')) return 'county';
  return /\bCDP\b/.test(name ?? '') || /_cdp$/.test(geoId) ? 'CDP' : 'place';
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
