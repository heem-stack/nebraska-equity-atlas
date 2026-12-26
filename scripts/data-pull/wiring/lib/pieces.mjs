/**
 * pieces.mjs -- piece cache + merge for the incremental, content-addressed shard builder (ADR-001 / R1).
 *
 * A PIECE is everything ONE source file contributes to the shards, already encoded with the site's own codec
 * (lib/geo-shard.ts, unchanged): for every (level, shard id) a "mini shard" built from that file's rows only, plus the
 * row / value-sum / suppressed counts taken from the SOURCE rows. Merging the mini shards of all sources in sorted source
 * order (remapping the small dictionaries, first appearance wins) yields exactly the shard the legacy builder writes,
 * byte for byte, because encodeShard() numbers dictionary entries by first appearance.
 *
 * On disk, in the cache folder only (side effects of this module are limited to it):
 *   <key>.<level>.piece   binary: [u32le headerLen][header json][bucket 0][bucket 1]...[bucket 15]
 *                         header = { fmt, nb, lens:[bytes per bucket] }; bucket b = JSON [[id, mini, stats], ...]
 *                         for the ids with bucketOf(id) === b. A merge reads ONE bucket of a piece at a time, so a
 *                         full-corpus merge only ever holds 1/16 of a level in memory.
 *   <key>.meta.json       written LAST (after every piece file): { fmt, key, file, sourceHash, codecId, rowsIn, skipped,
 *                         skippedSamples, levels: { level: { ids, rows, bytes, sha256 } } }
 * key = sha256(sourceHash | codecId | fileName). Everything is written to a temp name and renamed, so a crash leaves
 * either nothing or a complete piece; a truncated or altered piece is detected (size / header / JSON) and rebuilt.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { rowsOf } from '../../lib/results-path.mjs';

export { rowsOf };
export const PIECE_FORMAT = 1;
export const BUCKETS = 16;

// ------------------------------------------------------------------------------------------------ errors
/** Data is wrong (invalid JSON, shard id collision, in != out). Exit code 10. */
export class DataRejected extends Error { constructor(m) { super(m); this.name = 'DataRejected'; this.exitCode = 10; } }
/** Inputs are stale / changed / missing, or publishing is not allowed right now. Exit code 20. */
export class StaleInputs extends Error { constructor(m) { super(m); this.name = 'StaleInputs'; this.exitCode = 20; } }
/** A cached piece failed validation while being read (caller rebuilds it). */
export class PieceCorrupt extends Error { constructor(key, why) { super(`corrupt piece ${key}: ${why}`); this.name = 'PieceCorrupt'; this.key = key; } }

// ------------------------------------------------------------------------------------------------ hashing
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
/** The legacy rule: BOM stripped, CRLF normalised, SHA-256 of the text (so index.json sourceHashes stay interchangeable). */
export const sourceHashOfText = (text) => sha256(text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'));
/** Same value as sourceHashOfText(buf.toString('utf8')), without decoding to a string in the common case: when the bytes are valid
 *  UTF-8, carry no BOM and contain no CR, the legacy normalisation is the identity, so the bytes can be hashed directly.
 *  Anything else (BOM, any CR, invalid UTF-8 that the legacy decode would turn into U+FFFD) takes the exact text path. */
export function sourceHashOfBuffer(buf) {
  const bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  if (!bom && buf.indexOf(13) === -1 && isUtf8(buf)) return sha256(buf);
  return sourceHashOfText(buf.toString('utf8'));
}
/** The codec identity folded into every piece key: the codec source hash plus this module's on-disk format. */
export const codecIdFor = (codecHash) => sha256(`${codecHash}|piece-format-${PIECE_FORMAT}|buckets-${BUCKETS}`).slice(0, 32);
export const pieceKey = (sourceHash, codecId, file) => sha256(`${sourceHash}|${codecId}|${file}`).slice(0, 32);
export const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : null);

export function bucketOf(id) {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h % BUCKETS;
}

// ------------------------------------------------------------------------------------------------ atomic file writes
let tmpSeq = 0;
function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
export function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      if (i < 6 && ['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { sleepSync(25 * (i + 1)); continue; }
      throw e;
    }
  }
}
/** Write to a temp name and rename over `p`. NEVER writes through to an existing file (which may be a hard link to the live
 *  folder): rename replaces the directory entry, so the other link keeps its old content. */
export function atomicWrite(p, body) {
  const tmp = `${p}.tmp-${process.pid}-${++tmpSeq}`;
  try { fs.writeFileSync(tmp, body); renameRetry(tmp, p); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* nothing to clean */ } throw e; }
}

const metaPath = (cache, key) => path.join(cache, `${key}.meta.json`);
const piecePath = (cache, key, level) => path.join(cache, `${key}.${level}.piece`);

// ------------------------------------------------------------------------------------------------ meta validation
/** { meta } when the piece is complete and consistent, else { meta: null, reason: 'absent' | 'corrupt', why }.
 *  `deep` also re-hashes every piece file (slow: reads the whole cache). */
export function loadMeta(cache, key, { deep = false } = {}) {
  const mp = metaPath(cache, key);
  let text;
  try { text = fs.readFileSync(mp, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { meta: null, reason: 'absent' }; return { meta: null, reason: 'corrupt', why: e.message }; }
  let meta;
  try { meta = JSON.parse(text); } catch (e) { return { meta: null, reason: 'corrupt', why: 'meta is not valid JSON' }; }
  if (!meta || meta.fmt !== PIECE_FORMAT || meta.key !== key || typeof meta.levels !== 'object' || typeof meta.rowsIn !== 'number') return { meta: null, reason: 'corrupt', why: 'meta fields' };
  for (const [level, info] of Object.entries(meta.levels)) {
    const pp = piecePath(cache, key, level);
    let size;
    try { size = fs.statSync(pp).size; } catch { return { meta: null, reason: 'corrupt', why: `piece file missing: ${level}` }; }
    if (size !== info.bytes) return { meta: null, reason: 'corrupt', why: `piece file ${level}: ${size} bytes on disk, ${info.bytes} recorded` };
    if (deep && sha256(fs.readFileSync(pp)) !== info.sha256) return { meta: null, reason: 'corrupt', why: `piece file ${level}: sha256 mismatch` };
  }
  return { meta };
}
/** Remove a piece's meta first (so it is never trusted again), then its level files. */
export function dropPiece(cache, key) {
  try { fs.unlinkSync(metaPath(cache, key)); } catch { /* absent */ }
  for (const f of fs.readdirSync(cache)) if (f.startsWith(key + '.') && f.endsWith('.piece')) { try { fs.unlinkSync(path.join(cache, f)); } catch { /* best effort */ } }
}

// ------------------------------------------------------------------------------------------------ building a piece
/**
 * Group one source's rows by (level, shard id), encode each geography with the unchanged codec and store the piece.
 * Applies the legacy per-row accounting (skipped rows, shard id collision, value sum, suppressed count).
 * `timer(stage, fn)` is optional. Returns the meta (already written).
 */
export function buildPiece({ cache, key, file, sourceHash, codecId, rows, codec, timer = (_s, fn) => fn() }) {
  const byLevel = new Map();   // level -> Map(id -> { k, rows[], st })
  const gidOf = new Map();     // 'level__id' -> gid (collision guard, same rule as the legacy builder)
  let rowsIn = 0, skipped = 0; const skippedSamples = [];
  const source_file = '/data/' + file;
  timer('group', () => {
    for (const r of rows) {
      rowsIn++;
      const k = codec.shardKeyOf(r);
      if (!k) { skipped++; if (skippedSamples.length < 5) skippedSamples.push(`${file}:${r.geography_level ?? r.geo_type}`); continue; }
      const name = `${k.level}__${k.id}`;
      const prev = gidOf.get(name);
      if (prev !== undefined && prev !== k.gid) throw new DataRejected(`shard id collision: ${prev} and ${k.gid} both -> ${k.level}/${k.id} (in ${file})`);
      gidOf.set(name, k.gid);
      let L = byLevel.get(k.level); if (!L) byLevel.set(k.level, (L = new Map()));
      let g = L.get(k.id); if (!g) L.set(k.id, (g = { k, rows: [], st: { rows: 0, sum: 0, supp: 0 } }));
      g.k = k; // the LAST row's key wins (place name), as in the legacy builder
      g.rows.push({ ...r, source_file });
      g.st.rows++; const v = num(r.value); if (v !== null) g.st.sum += v;
      if (r.suppressed === true || r.suppressed === 1 || r.suppression_reason) g.st.supp++;
    }
  });
  const levels = {};
  const written = [];
  for (const [level, L] of byLevel) {
    const chunks = Array.from({ length: BUCKETS }, () => []);
    let lrows = 0;
    timer('encode_piece', () => { for (const [id, g] of L) { chunks[bucketOf(id)].push([id, codec.encodeShard(g.k, g.rows), g.st]); lrows += g.st.rows; } });
    const bodies = chunks.map((c) => Buffer.from(JSON.stringify(c), 'utf8'));
    const header = Buffer.from(JSON.stringify({ fmt: PIECE_FORMAT, nb: BUCKETS, lens: bodies.map((b) => b.length) }), 'utf8');
    const hl = Buffer.alloc(4); hl.writeUInt32LE(header.length, 0);
    const whole = Buffer.concat([hl, header, ...bodies]);
    timer('write_piece', () => atomicWrite(piecePath(cache, key, level), whole));
    levels[level] = { ids: L.size, rows: lrows, bytes: whole.length, sha256: sha256(whole) };
    written.push(level);
  }
  const meta = { fmt: PIECE_FORMAT, key, file, sourceHash, codecId, rowsIn, skipped, skippedSamples, levels };
  atomicWrite(metaPath(cache, key), JSON.stringify(meta)); // LAST: a crashed build never leaves a half-valid piece
  return meta;
}

// ------------------------------------------------------------------------------------------------ merging pieces
const newAcc = () => ({ src: [], srcIdx: new Map(), ind: [], indIdx: new Map(), race: [], raceIdx: new Map(), meas: [''], measIdx: new Map([['', 0]]), why: [], whyIdx: new Map(), rows: [], gid: undefined, gn: undefined, level: undefined, id: undefined });
const idxOf = (list, map, key, value) => { let i = map.get(key); if (i === undefined) { i = list.length; list.push(value); map.set(key, i); } return i; };

/** Append one mini shard (one source's rows for one geography) to the accumulator, remapping its dictionaries. */
function mergeMini(acc, mini) {
  if (acc.gid !== undefined && acc.gid !== mini.gid) throw new DataRejected(`shard id collision: ${acc.gid} and ${mini.gid} both -> ${mini.level}/${mini.id}`);
  const sm = mini.src.map((s) => idxOf(acc.src, acc.srcIdx, s, s));
  const im = mini.ind.map(([id, lab, dom, unit, si]) => { const t = [id, lab, dom, unit, sm[si]]; return idxOf(acc.ind, acc.indIdx, JSON.stringify(t), t); });
  const rm = mini.race.map((t) => idxOf(acc.race, acc.raceIdx, JSON.stringify(t), t));
  const mm = mini.meas.map((s) => idxOf(acc.meas, acc.measIdx, s, s));
  const wm = mini.why.map((s) => idxOf(acc.why, acc.whyIdx, s, s));
  for (const r of mini.rows) {
    const s = r[4];
    const row = [im[r[0]], rm[r[1]], r[2], r[3], s >= 2 ? 2 + wm[s - 2] : s, mm[r[5]]];
    if (r.length > 6) row.push(r[6]);
    acc.rows.push(row);
  }
  acc.gn = mini.gn ?? acc.gn; acc.level = mini.level; acc.id = mini.id; acc.gid = mini.gid; // last piece wins, like the last row in the legacy builder; a twin place's piece has no gn: keep the sibling's name (stat-ui, place alias)
}
const finishShard = (a) => { const shard = { v: 1, level: a.level, id: a.id, gid: a.gid, ind: a.ind, src: a.src, race: a.race, meas: a.meas, why: a.why, rows: a.rows }; if (a.gn) shard.gn = a.gn; return shard; };

/** Reader for the buckets of piece files; keeps parsed headers so each bucket read is one positioned read. */
export class PieceReader {
  constructor(cache) { this.cache = cache; this.headers = new Map(); this.fds = new Map(); }
  /** One open handle per piece file for the duration of a level merge (opening a file per bucket read is slow on Windows). */
  fd(pp) { let fd = this.fds.get(pp); if (fd === undefined) { fd = fs.openSync(pp, 'r'); this.fds.set(pp, fd); } return fd; }
  closeAll() { for (const fd of this.fds.values()) { try { fs.closeSync(fd); } catch { /* already closed */ } } this.fds.clear(); }
  header(fd, pp, expectedBytes, key) {
    let h = this.headers.get(pp);
    if (h) return h;
    const hl = Buffer.alloc(4);
    if (fs.readSync(fd, hl, 0, 4, 0) !== 4) throw new PieceCorrupt(key, 'short header');
    const hlen = hl.readUInt32LE(0);
    if (hlen <= 0 || hlen > 1 << 20) throw new PieceCorrupt(key, 'header length');
    const hb = Buffer.alloc(hlen);
    if (fs.readSync(fd, hb, 0, hlen, 4) !== hlen) throw new PieceCorrupt(key, 'short header');
    let hd; try { hd = JSON.parse(hb.toString('utf8')); } catch { throw new PieceCorrupt(key, 'header json'); }
    if (hd.fmt !== PIECE_FORMAT || hd.nb !== BUCKETS || !Array.isArray(hd.lens) || hd.lens.length !== BUCKETS) throw new PieceCorrupt(key, 'header fields');
    const offs = []; let o = 4 + hlen; for (const l of hd.lens) { offs.push(o); o += l; }
    if (o !== expectedBytes) throw new PieceCorrupt(key, `layout says ${o} bytes, meta says ${expectedBytes}`);
    h = { offs, lens: hd.lens }; this.headers.set(pp, h); return h;
  }
  /** [[id, mini, stats], ...] for one bucket of one piece. */
  bucket(key, level, info, b) {
    const pp = piecePath(this.cache, key, level);
    try {
      const fd = this.fd(pp);
      const h = this.header(fd, pp, info.bytes, key);
      const len = h.lens[b]; const buf = Buffer.alloc(len);
      if (len && fs.readSync(fd, buf, 0, len, h.offs[b]) !== len) throw new PieceCorrupt(key, 'short bucket read');
      let parsed; try { parsed = JSON.parse(buf.toString('utf8')); } catch { throw new PieceCorrupt(key, `bucket ${b} of ${level} is not valid JSON`); }
      if (!Array.isArray(parsed)) throw new PieceCorrupt(key, `bucket ${b} of ${level} has the wrong shape`);
      return parsed;
    } catch (e) { if (e instanceof PieceCorrupt) throw e; throw new PieceCorrupt(key, e.message); }
  }
}

/**
 * Merge the pieces of one level into final shards, one hash bucket at a time (bounded memory).
 * `pieces` = [{ key, meta }] in sorted source order. Yields { id, shard, stats } where stats are the summed SOURCE-side counts.
 */
export function* iterLevelShards(reader, level, pieces, timer = (_s, fn) => fn()) {
  try { yield* mergeBuckets(reader, level, pieces, timer); } finally { reader.closeAll(); }
}
function* mergeBuckets(reader, level, pieces, timer) {
  for (let b = 0; b < BUCKETS; b++) {
    const accs = new Map(); const stats = new Map();
    for (const p of pieces) {
      const info = p.meta.levels[level]; if (!info) continue;
      const chunk = timer('read_piece', () => reader.bucket(p.key, level, info, b));
      timer('merge', () => {
        for (const [id, mini, st] of chunk) {
          let a = accs.get(id); if (!a) accs.set(id, (a = newAcc()));
          mergeMini(a, mini);
          const t = stats.get(id) ?? stats.set(id, { rows: 0, sum: 0, supp: 0 }).get(id);
          t.rows += st.rows; t.sum += st.sum; t.supp += st.supp;
        }
      });
    }
    for (const [id, a] of accs) yield { id, shard: finishShard(a), stats: stats.get(id) };
  }
}
