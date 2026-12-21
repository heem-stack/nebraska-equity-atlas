/**
 * pieces-v2.mjs -- piece build + level merge for shard format v2 (R3). Companion of lib/pieces.mjs (R1), which is NOT modified:
 * everything format-independent (hashing, atomic writes, the piece file container, the bucket reader, meta validation, errors)
 * is imported from it; only what depends on the shard format lives here (encode with encodeShardV2, merge with mergeMiniV2,
 * per-row preparation for legacy files, extra source-side counters for in = out).
 *
 * Piece container is the R1 one (u32 header length, header JSON, 16 buckets of JSON [[id, mini, stats], ...]); the pieces live in a
 * SEPARATE cache folder and their key includes the v2 codec id, so a v1 piece can never be mistaken for a v2 one.
 */
import {
  BUCKETS, PIECE_FORMAT, DataRejected, atomicWrite, bucketOf, sha256,
} from './pieces.mjs';
import path from 'node:path';

export const piecePathV2 = (cache, key, level) => path.join(cache, `${key}.${level}.piece`);
export const metaPathV2 = (cache, key) => path.join(cache, `${key}.meta.json`);

const isSupp = (r) => r.suppressed === true || r.suppressed === 1 || !!r.suppression_reason;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Group one source's rows by (level, shard id), encode each geography as a v2 mini shard and store the piece.
 * `prep(row)` (legacy files only) returns the prepared row or null when a page rule excludes it.
 * Stats are taken from the rows AS ENCODED (after prep), plus `excluded` rows that never reach a shard.
 */
export function buildPieceV2({ cache, key, file, sourceHash, codecId, rows, codec, prep = null, faithful = false, carryNumDen = false, counters = null, timer = (_s, fn) => fn() }) {
  const byLevel = new Map();
  const gidOf = new Map();
  let rowsIn = 0, skipped = 0, excluded = 0; const skippedSamples = [];
  const source_file = '/data/' + file;
  timer('group', () => {
    for (const raw of rows) {
      rowsIn++;
      const r = prep ? prep(raw) : raw;
      if (r === null) { excluded++; continue; }
      const k = codec.shardKeyOf(r);
      if (!k) { skipped++; if (skippedSamples.length < 5) skippedSamples.push(`${file}:${r.__gl ?? r.geography_level ?? r.geo_type}`); continue; }
      const name = `${k.level}__${k.id}`;
      const prev = gidOf.get(name);
      if (prev !== undefined && prev !== k.gid) throw new DataRejected(`shard id collision: ${prev} and ${k.gid} both -> ${k.level}/${k.id} (in ${file})`);
      gidOf.set(name, k.gid);
      let L = byLevel.get(k.level); if (!L) byLevel.set(k.level, (L = new Map()));
      let g = L.get(k.id); if (!g) L.set(k.id, (g = { k, rows: [], st: { rows: 0, sum: 0, supp: 0, moeN: 0, relN: 0, numN: 0, denN: 0 } }));
      g.k = k;
      g.rows.push({ ...r, source_file });
      const st = g.st; st.rows++; const v = codec.encodedValue(r, faithful); if (typeof v === 'number') st.sum += v;
      if (isSupp(r)) st.supp++;
      if (isNum(r.moe)) st.moeN++;
      if ((typeof r.reliability === 'string' && r.reliability !== '') || isNum(r.reliability) || typeof r.reliability === 'boolean' || r.low_reliability === true || r.low_reliability === 1) st.relN++;
      if (carryNumDen) { if (isNum(r.numerator)) st.numN++; if (isNum(r.denominator)) st.denN++; }
    }
  });
  const levels = {};
  for (const [level, L] of byLevel) {
    const chunks = Array.from({ length: BUCKETS }, () => []);
    let lrows = 0;
    timer('encode_piece', () => { for (const [id, g] of L) { chunks[bucketOf(id)].push([id, codec.encodeShardV2(g.k, g.rows, { faithful, carryNumDen }), g.st]); lrows += g.st.rows; } });
    const bodies = chunks.map((c) => Buffer.from(JSON.stringify(c), 'utf8'));
    const header = Buffer.from(JSON.stringify({ fmt: PIECE_FORMAT, nb: BUCKETS, lens: bodies.map((b) => b.length) }), 'utf8');
    const hl = Buffer.alloc(4); hl.writeUInt32LE(header.length, 0);
    const whole = Buffer.concat([hl, header, ...bodies]);
    timer('write_piece', () => atomicWrite(piecePathV2(cache, key, level), whole));
    levels[level] = { ids: L.size, rows: lrows, bytes: whole.length, sha256: sha256(whole) };
  }
  const meta = { fmt: PIECE_FORMAT, key, file, sourceHash, codecId, rowsIn, skipped, excluded, skippedSamples, levels, counters: counters ? { ...counters } : null };
  atomicWrite(metaPathV2(cache, key), JSON.stringify(meta)); // LAST
  return meta;
}

/** Merge the pieces of one level into final v2 shards, one hash bucket at a time. `pieces` = [{ key, meta }] in build order. */
export function* iterLevelShardsV2(reader, level, pieces, codec, timer = (_s, fn) => fn()) {
  try {
    for (let b = 0; b < BUCKETS; b++) {
      const accs = new Map(); const stats = new Map();
      for (const p of pieces) {
        const info = p.meta.levels[level]; if (!info) continue;
        const chunk = timer('read_piece', () => reader.bucket(p.key, level, info, b));
        timer('merge', () => {
          for (const [id, mini, st] of chunk) {
            let a = accs.get(id); if (!a) accs.set(id, (a = codec.newAccV2()));
            codec.mergeMiniV2(a, mini);
            const t = stats.get(id) ?? stats.set(id, { rows: 0, sum: 0, supp: 0, moeN: 0, relN: 0, numN: 0, denN: 0 }).get(id);
            for (const f of Object.keys(t)) t[f] += st[f] ?? 0;
          }
        });
      }
      for (const [id, a] of accs) yield { id, shard: codec.finishShardV2(a), stats: stats.get(id) };
    }
  } finally { reader.closeAll(); }
}
