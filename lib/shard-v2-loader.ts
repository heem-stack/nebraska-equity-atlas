/**
 * shard-v2-loader.ts -- client side of shard format v2 (R3 / ADR-006). Pure fetch + decode; no React, no page logic.
 *
 * Flag: NEXT_PUBLIC_SHARD_V2=1 at build time turns it on. Default OFF: the constant below is then the literal `false`, and
 * components/results-client.tsx behaves exactly as before.
 *
 * What it does for ONE geography (the first candidate shardCandidates() gives that the v2 map lists):
 *   1. GET /data/geo_shards_v2/map.<level>.json          small id -> hash8 map (short TTL, published after the shards it names)
 *   2. GET /data/geo_shards_v2/s/<level>/<id>.<hash8>.json   content-hashed shard (immutable): v2 rows of the sharded sources
 *      AND of the 81 former legacy files, which are therefore not fetched whole any more.
 * It returns null whenever it cannot serve the search (no candidate listed, fetch failed, bad JSON, unknown shard version): the
 * caller then runs today's path unchanged. A stale cached map (its shard no longer deployed) is retried once with a cache-busting
 * query before giving up.
 */
import { decodeShardAny, hashedShardUrl, shardMapUrl, type GeoShardV2, type ShardMapV2 } from './geo-shard-v2';
import type { DecodedRow, GeoShard } from './geo-shard';

export const SHARD_V2_ENABLED: boolean = process.env.NEXT_PUBLIC_SHARD_V2 === '1';

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
export type ShardV2Result = { level: string; id: string; hash: string; rows: DecodedRow[] };

async function getJson<T>(fetcher: Fetcher, url: string): Promise<T | null> {
  try { const res = await fetcher(url); return res.ok ? ((await res.json()) as T) : null; } catch { return null; }
}

export async function loadShardV2Rows(fetcher: Fetcher, candidates: Array<{ level: string; id: string }>): Promise<ShardV2Result | null> {
  const maps = new Map<string, ShardMapV2 | null>();
  for (const c of candidates) {
    for (const attempt of [0, 1]) {
      let map = maps.get(c.level);
      if (map === undefined || attempt === 1) {
        map = await getJson<ShardMapV2>(fetcher, attempt === 0 ? shardMapUrl(c.level) : `${shardMapUrl(c.level)}?r=${Date.now()}`);
        maps.set(c.level, map);
      }
      const hash = map && map.v === 2 && map.shards ? map.shards[c.id] : undefined;
      if (!hash) break; // this candidate is not in the v2 tree: try the next candidate (a stale map is only retried when its shard is missing)
      const shard = await getJson<GeoShardV2 | GeoShard>(fetcher, hashedShardUrl(c.level, c.id, hash));
      if (!shard) { if (attempt === 0) continue; return null; }
      try { return { level: c.level, id: c.id, hash, rows: decodeShardAny(shard) }; } catch { return null; }
    }
  }
  return null;
}
