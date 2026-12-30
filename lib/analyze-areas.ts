import { fetchData } from '@/lib/fetch-data';

/**
 * ZIP code areas (611) and census tracts (711) for the /analyze geography banner (R-2 a9). The lists are the `zcta` and `tract` entries of
 * geo_crosswalk.json (the same file the place search reads); each one has a shard under public/data/geo_shards/<zcta|tract>/<id>.json.
 * The banner holds them as "ZIP:68104" and "Tract:31055000200" (lib/analyze-geo-shard.ts geoShardTarget reads those ids).
 */
export interface AreaOption {
  kind: 'zip' | 'tract';
  /** the 5-digit ZIP code area or the 11-digit tract id */
  id: string;
  /** reader name: "ZIP 68104", "Census Tract 001400, Hall County, NE" */
  name: string;
}

interface CrosswalkEntry { geography_id?: string; geography_type?: string; name?: string }

/** the banner geography id of an area: "ZIP:68104", "Tract:31055000200" */
export const areaGeoId = (a: Pick<AreaOption, 'kind' | 'id'>): string => (a.kind === 'zip' ? `ZIP:${a.id}` : `Tract:${a.id}`);

export function zipsFromCrosswalk(rows: readonly CrosswalkEntry[]): AreaOption[] {
  const out: AreaOption[] = [];
  for (const r of rows) {
    if (r.geography_type !== 'zcta' || !r.geography_id || !/^\d{5}$/.test(r.geography_id)) continue;
    out.push({ kind: 'zip', id: r.geography_id, name: `ZIP ${r.geography_id}` });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export function tractsFromCrosswalk(rows: readonly CrosswalkEntry[]): AreaOption[] {
  const out: AreaOption[] = [];
  for (const r of rows) {
    if (r.geography_type !== 'tract' || !r.geography_id || !/^\d{11}$/.test(r.geography_id) || !r.name) continue;
    out.push({ kind: 'tract', id: r.geography_id, name: r.name });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** ZIP codes that start with the typed digits (at most `limit`); letters or an empty box match nothing */
export function searchZips(zips: readonly AreaOption[], query: string, limit = 8): AreaOption[] {
  const q = query.trim().replace(/^zip\s*/i, '');
  if (!/^\d+$/.test(q)) return [];
  return zips.filter((z) => z.id.startsWith(q)).slice(0, limit);
}

const norm = (s: string) => s.toLowerCase().replace(/,\s*ne$/, '').replace(/\s+/g, ' ').trim();

/**
 * Tracts matching a typed query: an 11-digit id (or its start), a tract number as the name prints it ("001400"), or words of the name
 * such as a county ("butler"). At most `limit`; an empty query matches nothing.
 */
export function searchTracts(tracts: readonly AreaOption[], query: string, limit = 8): AreaOption[] {
  const q = norm(query).replace(/^census tract\s*/, '');
  if (!q) return [];
  const starts: AreaOption[] = [];
  const inside: AreaOption[] = [];
  for (const t of tracts) {
    const n = norm(t.name).replace(/^census tract\s*/, '');
    if (t.id.startsWith(q) || n.startsWith(q)) starts.push(t);
    else if (n.split(/[ ,]+/).some((w) => w.startsWith(q)) || n.includes(q)) inside.push(t);
  }
  return [...starts, ...inside].slice(0, limit);
}

export interface AreaLists { zips: AreaOption[]; tracts: AreaOption[] }
let cache: Promise<AreaLists> | null = null;

/** Fetches geo_crosswalk.json once; a failed fetch is not cached, so the next use retries. */
export function loadAreaLists(): Promise<AreaLists> {
  if (!cache) {
    cache = (async () => {
      const r = await fetchData('/data/geo_crosswalk.json');
      if (!r.ok) throw new Error(`geo_crosswalk: HTTP ${r.status}`);
      const rows = (await r.json()) as CrosswalkEntry[];
      if (!Array.isArray(rows)) throw new Error('geo_crosswalk: not a list');
      const zips = zipsFromCrosswalk(rows);
      const tracts = tractsFromCrosswalk(rows);
      if (zips.length === 0 && tracts.length === 0) throw new Error('geo_crosswalk: no ZIP codes or tracts in the list');
      return { zips, tracts };
    })();
    cache.catch(() => { cache = null; });
  }
  return cache;
}

/** test hook */
export function resetAreaListsCache(): void { cache = null; }
