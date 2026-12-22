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

let cache: Promise<PlaceOption[]> | null = null;

/** Fetches geo_crosswalk.json once (about 40 KB gzipped); a failed fetch is not cached, so the next use retries. */
export function loadPlaceOptions(): Promise<PlaceOption[]> {
  if (!cache) {
    cache = fetch('/data/geo_crosswalk.json')
      .then((r) => { if (!r.ok) throw new Error(`geo_crosswalk: HTTP ${r.status}`); return r.json() as Promise<CrosswalkEntry[]>; })
      .then((rows) => {
        if (!Array.isArray(rows)) throw new Error('geo_crosswalk: not a list');
        return placesFromCrosswalk(rows);
      });
    cache.catch(() => { cache = null; });
  }
  return cache;
}

/** test hook: forget the fetched list */
export function resetPlaceOptionsCache(): void { cache = null; }
