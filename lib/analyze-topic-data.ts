import { fetchData } from '@/lib/fetch-data';
import { loadGeoRows, type DecodedRow, type ShardFetcher } from '@/lib/geo-shard';
import { geoShardTarget } from '@/lib/analyze-geo-shard';

/**
 * All the rows of the geography an Analyze page has selected, for the topic panel (R-2 a10): Nebraska reads the state shard (core and parts),
 * a county, place, ZIP code area or tract reads its own. Loaded when a reader opens a topic, once per geography; a failed load is not cached and
 * rejects (a shard that cannot be fetched is a fault, never "no data").
 */
const cache = new Map<string, Promise<DecodedRow[]>>();

export function loadTopicRows(geoId: string): Promise<DecodedRow[]> {
  const t = geoId === 'NE' ? { level: 'state' as const, key: '31' } : geoShardTarget(geoId);
  if (!t) return Promise.resolve([]);
  let p = cache.get(geoId);
  if (!p) {
    p = loadGeoRows(fetchData as unknown as ShardFetcher, t.level, t.key);
    p.catch(() => { cache.delete(geoId); });
    cache.set(geoId, p);
  }
  return p;
}

/** test hook: forget the rows fetched so far */
export function resetTopicRowsCache(): void { cache.clear(); }
