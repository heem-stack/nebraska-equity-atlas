// stat-ui: shared reader for the ui-verify audits. A geography is its core shard PLUS the overflow parts the level's manifest names
// (geo_shards/state-parts.json, <level>-parts.json), so the audits read through readGeoShardRows (scripts/data-pull/wiring/lib/state-parts.mjs) and never
// the core file alone: a core-only read would drop rows for every split geography (Douglas, Lancaster, Sarpy) and under-count what the pages show.
// Listing a level's geographies must also skip the part files that sit beside the cores (county/31055.health.json is not a county).
// Read-only. No keys involved.
import fs from 'node:fs';
import path from 'node:path';
import { readGeoShardRows } from '../../data-pull/wiring/lib/state-parts.mjs';

export const SHARDS_ROOT = path.join(process.cwd(), 'public/data/geo_shards');

/**
 * one decoded row: [indicatorId, raceGroup, year, value, suppressed (0 | 1 | 2), measure, rawUnit, reason] -- every index into the shard's own dictionaries is resolved
 * per file (a part has its own indicator, race, measure and reason lists), so rows from the core and from parts concatenate and compare safely. suppressed > 0 keeps
 * the audits' `s > 0` meaning; 2 = suppressed with a reason, the text being `reason`.
 */
export function decodeRaw(sh) {
  if (sh.v !== 1) throw new Error(`geo-shard-io: shard v${sh.v} is not a v1 shard (use lib/geo-shard-v2.ts decodeShardAny in the app)`);
  return sh.rows.map(([i, ri, y, v, s, mi]) => [sh.ind[i][0], sh.race[ri][0], y, v, s > 1 ? 2 : s, sh.meas?.[mi] || '', sh.ind[i][3], s > 1 ? (sh.why?.[s - 2] ?? null) : null]);
}

function partRelPath(level, id, p) {
  return (p.file ?? `${level}/{id}.${p.key}.json`).replace(/^\/+/, '').replace(/\{id\}/g, id);
}

/** shard ids that have a core file in geo_shards/<level>, without the part files the manifest names (place ids may contain a dot, so a part is known by the manifest, not by a dot) */
export function shardIds(level, root = SHARDS_ROOT) {
  const names = fs.readdirSync(path.join(root, level)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  let parts = [];
  try { parts = JSON.parse(fs.readFileSync(path.join(root, `${level}-parts.json`), 'utf8')).parts ?? []; } catch { /* level not split */ }
  if (!parts.length) return names.sort();
  const partNames = new Set();
  for (const id of names) {
    for (const p of parts) {
      if (p.ids && !p.ids.includes(id)) continue;
      const rel = partRelPath(level, id, p);
      if (path.posix.dirname(rel) === level) partNames.add(path.posix.basename(rel).replace(/\.json$/, ''));
    }
  }
  return names.filter((n) => !partNames.has(n)).sort();
}

/** every decoded row of one geography: core + parts */
export function readRows(level, id, root = SHARDS_ROOT) {
  return readGeoShardRows(root, level, id, decodeRaw);
}
