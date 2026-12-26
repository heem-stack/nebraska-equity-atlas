// Reads ONE geography's rows at any level through the shared split-aware reader (scripts/data-pull/wiring/lib/state-parts.mjs readGeoShardRows: core file + the parts named by
// geo_shards/state-parts.json or <level>-parts.json). decodeV1 mirrors lib/geo-shard.ts decodeShard (v1 codec).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../census-verify/lib/census-client.mjs';
import { readGeoShardRows } from '../../../data-pull/wiring/lib/state-parts.mjs';
export const SHARDS_ROOT = path.join(ROOT, 'public', 'data', 'geo_shards');
export function decodeV1(shard) {
  const ver = shard.v; if (ver !== undefined && ver !== 1) throw new Error(`shard v${ver}: use the v2 decoder`);
  return shard.rows.map((r) => {
    const [i, ri, year, value, s, mi, extra] = r; const ind = shard.ind[i];
    const row = { indicator_id: ind[0], geography_id: shard.gid, geography_level: shard.level, race_group: shard.race[ri][0], value, year };
    if (shard.src[ind[4]]) row.source_file = shard.src[ind[4]];
    if (s > 0) { row.suppressed = true; if (s > 1) row.suppression_reason = shard.why[s - 2]; }
    if (mi > 0) row.measure = shard.meas[mi];
    if (extra) Object.assign(row, extra);
    return row;
  });
}
export const readRows = (root, level, id) => readGeoShardRows(root, level, id, decodeV1);
/** every file (relative to root) that makes up one geography: core + parts per the manifests */
export function filesOf(root, level, id) {
  const files = [`${level}/${id}.json`];
  let m = null; try { m = JSON.parse(fs.readFileSync(path.join(root, `${level}-parts.json`), 'utf8')); } catch { /* not split */ }
  for (const p of m?.parts ?? []) { if (p.ids && !p.ids.includes(id)) continue; files.push(p.file ? p.file.replace('{id}', id) : `${level}/${id}.${p.key}.json`); }
  return files;
}
