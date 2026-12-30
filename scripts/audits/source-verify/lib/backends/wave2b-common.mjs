// source-verify / lib / backends / wave2b-common.mjs   (Wave 2B: bulk-file sources)
// Shared plumbing of the bulk-file backends: which series belong to them, one shard-tree extract for all of them, the fingerprint of an ORIGINAL
// file (size + sha256, cached by path/size/mtime), small streaming readers (gz csv, zip entries by name) and the recipe block that records the file
// fingerprint. Nothing here touches the network, public/data or the project's staging files; downloaded or cached originals are parsed as DATA only.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { readShard, shardIds, shardSig } from '../../../census-verify/lib/served.mjs';
import { SCRATCH_DIR, MANIFEST_DIR, atomicWrite } from '../paths.mjs';

/** the source systems this wave reaches (verifier `origin.system` of the manifest entries; all of them were bulk_file_not_api or no_api) */
export const W2B_SYSTEMS = Object.freeze(['ed-crdc', 'census-lehd-lodes', 'epa-open-data', 'nces-ipeds', 'fema-noaa', 'research-bulk-files', 'bls-qcew', 'sba-foia', 'ed-edfacts-nde-osep', 'ssa', 'hud-user', 'justice-civic-files', 'usda', 'federal-health-lists', 'nces-ccd']);
export const W2B_BACKENDS = Object.freeze(['lodes', 'crdc', 'qcew', 'ipeds', 'epa', 'sba', 'edfacts', 'ccd', 'misc', 'research']);
export const EXTRACT_DIR = path.join(SCRATCH_DIR, 'extract-w2b');
export const FILE_FP_CACHE = path.join(SCRATCH_DIR, 'w2b-file-fingerprints.json');

/** ids of every manifest series of the wave-2B systems */
export function w2bIds(manifest) {
  return Object.entries(manifest).filter(([, e]) => W2B_SYSTEMS.includes(e.origin?.system)).map(([id]) => id).sort();
}

const ALL_LEVELS = ['state', 'county', 'place', 'zcta', 'tract'];
function signature(ids) {
  const h = crypto.createHash('sha1');
  h.update(ids.join(',') + '\n');
  for (const level of ALL_LEVELS) for (const id of shardIds(level).sort()) h.update(`${level}/${id}:${shardSig(level, id)}\n`);
  return h.digest('hex');
}
/**
 * ONE extract of the served rows of every wave-2B series (the heavy shard-tree scan: run it under heavy.lock). One JSONL file, one line per served cell:
 * [level, year, id, gid, race, meas, value, s, why, moe]  (s: 0 not suppressed, 1 suppressed no reason, 2 suppressed with reason). Reused while the shard signatures are unchanged.
 */
export function ensureExtract({ ids, log = () => {} }) {
  fs.mkdirSync(EXTRACT_DIR, { recursive: true });
  const sig = signature(ids);
  const file = path.join(EXTRACT_DIR, 'w2b-all.jsonl'), sigFile = path.join(EXTRACT_DIR, 'w2b-all.sig');
  let fresh = false;
  try { fresh = fs.existsSync(file) && fs.readFileSync(sigFile, 'utf8') === sig; } catch { /* rebuild */ }
  if (fresh) { log('w2b extract reused'); return file; }
  const idSet = new Set(ids);
  const t0 = Date.now();
  const out = fs.openSync(file + '.tmp', 'w');
  let n = 0, buf = '';
  for (const level of ALL_LEVELS) {
    for (const sid of shardIds(level)) {
      const { rows } = readShard(level, sid);
      for (const r of rows) {
        if (!idSet.has(r.id)) continue;
        buf += JSON.stringify([level, r.year, r.id, r.gid, r.race, r.meas || '', r.value, r.s, r.why, r.moe]) + '\n'; n++;
        if (buf.length > 1 << 20) { fs.writeSync(out, buf); buf = ''; }
      }
    }
    log(`w2b extract ${level} done (${n} rows, ${Math.round((Date.now() - t0) / 1000)}s)`);
  }
  if (buf) fs.writeSync(out, buf);
  fs.closeSync(out);
  fs.renameSync(file + '.tmp', file);
  atomicWrite(sigFile, sig);
  return file;
}

/** stream the served rows of the series for which `want(id)` is true -> objects { level, year, id, gid, race, meas, value, s, why, moe } */
export async function* streamServed({ want, levels = null }) {
  const file = path.join(EXTRACT_DIR, 'w2b-all.jsonl');
  if (!fs.existsSync(file)) throw new Error('w2b extract missing: run once with --extract-only under heavy.lock');
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const a = JSON.parse(line);
    if (!want(a[2]) || (levels && !levels.includes(a[0]))) continue;
    yield { level: a[0], year: String(a[1]), id: a[2], gid: a[3], race: a[4], meas: a[5], value: a[6], s: a[7], why: a[8], moe: a[9] };
  }
}

/** sha256 + size of an original file, cached by (path, size, mtime) so a rerun costs one stat; the cache never stores anything but those numbers */
export function fingerprint(file) {
  const st = fs.statSync(file);
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(FILE_FP_CACHE, 'utf8')); } catch { /* none */ }
  const k = file.replace(/\\/g, '/');
  const c = cache[k];
  if (c && c.size === st.size && c.mtimeMs === Math.round(st.mtimeMs)) return { size: c.size, sha256: c.sha256 };
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r'); const b = Buffer.allocUnsafe(1 << 22);
  try { for (;;) { const n = fs.readSync(fd, b, 0, b.length, null); if (!n) break; h.update(b.subarray(0, n)); } } finally { fs.closeSync(fd); }
  const fp = { size: st.size, sha256: h.digest('hex') };
  cache[k] = { ...fp, mtimeMs: Math.round(st.mtimeMs) };
  atomicWrite(FILE_FP_CACHE, JSON.stringify(cache));
  return fp;
}

/** committed fingerprints of the originals (manifest/bulk-files.json: written by the fingerprint step, verified against the live file on use) */
export function loadBulkFiles() {
  try { return JSON.parse(fs.readFileSync(path.join(MANIFEST_DIR, 'bulk-files.json'), 'utf8')); } catch { return { files: {} }; }
}

/** lines of a gzip'd text file (csv), as an async iterator */
export function gzLines(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  return rl;
}
/** split one csv line (no quoted commas in the LEHD files) */
export const splitSimple = (line) => line.split(',');

/** the breadcrumb recipe body (CONTRACT.md) of a bulk-file series; `files` = [{ name, size, sha256, publisher_url }] */
export function bulkRecipe({ system, api, dataset, urlTemplate, vintageRule, levels, selection, transform, formula, decimals, generator, files }) {
  return {
    source: { system, api, dataset },
    request: { template: urlTemplate },
    vintage: { rule: vintageRule },
    geography: { levels },
    selection: { kind: 'bulk_file', ...selection, files },
    transform: { id: transform, formula },
    rounding: { decimals, tolerance: 'half a unit of the larger of the registry decimals and the written decimals' },
    precision: { basis: 'published_margin_or_none', fields: [] },
    generator,
  };
}

// ---------- minimal read-only zip reader (central directory + stored/deflate members; zip64 sizes and offsets). Parses the archive as DATA only. ----------
/** { file, size, entries: Map(name -> { name, method, csize, usize, offset }) } */
export function zipIndex(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 1 << 17); const tail = Buffer.alloc(tailLen); fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    let e = -1; for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('not a zip (no end-of-central-directory): ' + file);
    let total = tail.readUInt16LE(e + 10), cdSize = tail.readUInt32LE(e + 12), cdOff = tail.readUInt32LE(e + 16);
    if (total === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {   // zip64: the locator sits right before the EOCD
      const l = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]), e);
      if (l < 0) throw new Error('zip64 locator missing: ' + file);
      const z64off = Number(tail.readBigUInt64LE(l + 8)); const h = Buffer.alloc(56); fs.readSync(fd, h, 0, 56, z64off);
      if (h.readUInt32LE(0) !== 0x06064b50) throw new Error('bad zip64 end record: ' + file);
      total = Number(h.readBigUInt64LE(32)); cdSize = Number(h.readBigUInt64LE(40)); cdOff = Number(h.readBigUInt64LE(48));
    }
    const cd = Buffer.alloc(cdSize); fs.readSync(fd, cd, 0, cdSize, cdOff);
    const entries = new Map();
    for (let p = 0, n = 0; n < total && p + 46 <= cd.length; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory entry: ' + file);
      const method = cd.readUInt16LE(p + 10); let csize = cd.readUInt32LE(p + 20), usize = cd.readUInt32LE(p + 24);
      const nl = cd.readUInt16LE(p + 28), xl = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32); let off = cd.readUInt32LE(p + 42);
      const name = cd.toString('utf8', p + 46, p + 46 + nl);
      if (usize === 0xffffffff || csize === 0xffffffff || off === 0xffffffff) {
        let q = p + 46 + nl; const end = q + xl;
        while (q + 4 <= end) { const id = cd.readUInt16LE(q), sz = cd.readUInt16LE(q + 2); if (id === 1) { let r = q + 4; if (usize === 0xffffffff) { usize = Number(cd.readBigUInt64LE(r)); r += 8; } if (csize === 0xffffffff) { csize = Number(cd.readBigUInt64LE(r)); r += 8; } if (off === 0xffffffff) off = Number(cd.readBigUInt64LE(r)); } q += 4 + sz; }
      }
      entries.set(name, { name, method, csize, usize, offset: off });
      p += 46 + nl + xl + cl;
    }
    return { file, size, entries };
  } finally { fs.closeSync(fd); }
}
function dataStart(idx, ent) {
  const fd = fs.openSync(idx.file, 'r');
  try { const h = Buffer.alloc(30); fs.readSync(fd, h, 0, 30, ent.offset); if (h.readUInt32LE(0) !== 0x04034b50) throw new Error('bad local header for ' + ent.name); return ent.offset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28); } finally { fs.closeSync(fd); }
}
/** the whole member as a Buffer (use zipStream for members of hundreds of MB) */
export function zipRead(idx, ent) {
  const start = dataStart(idx, ent); const fd = fs.openSync(idx.file, 'r');
  try { const b = Buffer.alloc(ent.csize); fs.readSync(fd, b, 0, ent.csize, start); return ent.method === 0 ? b : zlib.inflateRawSync(b); } finally { fs.closeSync(fd); }
}
/** the member as a readable stream (inflated) */
export function zipStream(idx, ent) {
  const start = dataStart(idx, ent);
  const raw = fs.createReadStream(idx.file, { start, end: start + ent.csize - 1 });
  return ent.method === 0 ? raw : raw.pipe(zlib.createInflateRaw());
}
/** minimal RFC-4180 csv line splitter (quoted fields with commas / doubled quotes) */
export function csvSplit(line) {
  if (line.indexOf('"') < 0) return line.split(',');
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; }
  out.push(cur); return out;
}
