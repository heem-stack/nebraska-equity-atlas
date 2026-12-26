#!/usr/bin/env node
/**
 * build-geo-shards-incremental.mjs -- incremental, content-addressed geo shard builder with atomic publish (ADR-001 / R1).
 * Additive: build-geo-shards.mjs (legacy) is unchanged and stays the reference. Usage and contract: README-incremental.md.
 *
 *   node scripts/data-pull/wiring/build-geo-shards-incremental.mjs [options]
 *     --data-dir <dir>     source folder                          (default public/data)
 *     --out <dir>          where shards are written               (default <data-dir>/geo_shards.next, NEVER the live folder)
 *     --cache <dir>        piece cache + manifests                (default scripts/data-pull/.cache/pieces, git-ignored)
 *     --files <regex>      select sources by file name, as the legacy builder (default: `shard: true` entries of the registry)
 *     --registry <file>    registry to read `shard: true` entries from (default lib/data-registry.ts)
 *     --codec <file>       codec source whose hash keys the pieces  (default lib/geo-shard.ts)
 *     --seed-from <dir>    seed a NEW --out by hard link from here  (default <data-dir>/geo_shards); --no-seed disables
 *     --publish            verify --out, then swap it in as the live folder (--live, default <data-dir>/geo_shards)
 *     --lock <file>        wave lock checked before publishing      (default scripts/data-pull/.wave.lock)
 *     --wave-pid <pid>     pid of the wave runner that owns the lock (it may publish)
 *     --dry-run            read and hash sources, report what would be built; write nothing
 *     --trust-stat         reuse the stored hash of a source whose size and mtime are unchanged (default: always hash)
 *     --verify-cache       also re-hash every cached piece file (slow; detects same-size corruption up front)
 *     --gc                 delete cached pieces no retained manifest refers to
 *     --allow-live-out     permit --out to be the live folder (not recommended: no atomic swap)
 *
 * Exit codes: 0 ok | 10 data rejected (bad JSON, shard id collision, in != out, publish verification failed)
 *             20 stale/changed inputs (source missing or changed while building, wave lock held) | 30 tool crash / usage error.
 * The last stdout line starting with `RESULT ` is a JSON summary (also on failure).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  BUCKETS, DataRejected, StaleInputs, PieceCorrupt, PieceReader, atomicWrite, buildPiece, codecIdFor, dropPiece, iterLevelShards,
  loadMeta, pieceKey, renameRetry, rowsOf, sha256, sourceHashOfBuffer,
} from './lib/pieces.mjs';
import { loadStatePartsConfig, splitStateShard, stateManifest } from './lib/state-parts.mjs';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

class UsageError extends Error { constructor(m) { super(m); this.name = 'UsageError'; this.exitCode = 30; } }

// ------------------------------------------------------------------------------------------------ options
const VALUE = new Set(['data-dir', 'out', 'cache', 'files', 'registry', 'codec', 'seed-from', 'live', 'lock', 'wave-pid', 'state-parts', 'county-parts', 'place-parts']);
const FLAG = new Set(['publish', 'dry-run', 'no-seed', 'trust-stat', 'verify-cache', 'gc', 'allow-live-out']);
function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new UsageError(`unexpected argument: ${a}`);
    const n = a.slice(2);
    if (FLAG.has(n)) o[n] = true;
    else if (VALUE.has(n)) { const v = argv[++i]; if (v === undefined || v.startsWith('--')) throw new UsageError(`--${n} needs a value`); o[n] = v; }
    else throw new UsageError(`unknown option: ${a}`);
  }
  return o;
}

// ------------------------------------------------------------------------------------------------ small helpers
const R = { // the RESULT summary, filled in as the run progresses so a failure still reports what is known
  ok: false, exit: null, error: null, dryRun: false, runId: null, codecHash: null, sources: [],
  piecesBuilt: 0, piecesReused: 0, piecesRebuiltCorrupt: 0, piecesToBuild: 0, hashed: 0, statReused: 0,
  dirtyLevels: [], removedLevels: [], shardsWritten: 0, shardsUnchanged: 0, shardsReused: 0, shardsRemoved: 0, indexWritten: false,
  rowsIn: 0, rowsSharded: 0, rowsSkipped: 0, shardCount: 0, seeded: false, seedMode: null, published: false, publishSkipped: null,
  out: null, timingsMs: {}, peakRssMB: 0, phaseRssMB: {},
};
const stageMs = {};
const timed = (stage, fn) => { const t = performance.now(); try { return fn(); } finally { stageMs[stage] = (stageMs[stage] ?? 0) + performance.now() - t; } };
const maxRssMB = () => Math.round(process.resourceUsage().maxRSS / 1024);
const markPhase = (name) => { R.phaseRssMB[name] = maxRssMB(); R.peakRssMB = maxRssMB(); };
const log = (m) => console.log(m);
const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
const readJsonSafe = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

async function loadCodec(codecFile) {
  const esbuild = require('esbuild');
  const out = await esbuild.build({ entryPoints: [codecFile], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' });
  const tmp = path.join(os.tmpdir(), `neatlas-geoshard-inc-${process.pid}-${crypto.randomBytes(3).toString('hex')}.mjs`);
  fs.writeFileSync(tmp, out.outputFiles[0].text);
  try { return await import(pathToFileURL(tmp).href); } finally { fs.unlinkSync(tmp); }
}

/** Same selection rules as build-geo-shards.mjs shardSources(): --files regex over the data folder, else `shard: true` registry lines. */
function listSources(opts, dataDir, registryFile) {
  if (opts.files) { const re = new RegExp(opts.files); return fs.readdirSync(dataDir).filter((f) => re.test(f) && f.endsWith('.json')).sort(); }
  const text = fs.readFileSync(registryFile, 'utf8');
  const out = [];
  for (const line of text.split('\n')) {
    if (line.trim().startsWith('//') || line.trim().startsWith('*')) continue;
    const m = line.match(/url:\s*'\/data\/([^']+)'/);
    if (m && /shard:\s*true/.test(line)) out.push(m[1]);
  }
  return out.sort();
}

// ------------------------------------------------------------------------------------------------ wave lock
function checkWaveLock(lockFile, wavePid) {
  let text;
  try { text = fs.readFileSync(lockFile, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  let lock; try { lock = JSON.parse(text); } catch { throw new StaleInputs(`wave lock ${lockFile} exists but is not readable (a wave is probably writing it); not publishing`); }
  const pid = Number(lock?.pid);
  if (!pid) throw new StaleInputs(`wave lock ${lockFile} has no pid; not publishing`);
  if (wavePid && pid === Number(wavePid)) return; // the wave runner that owns the lock may publish
  let alive = true;
  try { process.kill(pid, 0); } catch (e) { alive = e.code === 'EPERM'; }
  if (alive) throw new StaleInputs(`wave lock held by pid ${pid} (${lock.wave ?? 'unnamed wave'}, since ${lock.since ?? '?'}); not publishing`);
}

// ------------------------------------------------------------------------------------------------ seeding (hard links)
/** Create `out` as a set of hard links to `seed`'s shard files + index.json, so a publish only rewrites what changed.
 *  All later writes go temp + rename, which replaces the link and leaves the seed's file untouched. */
function seedByLink(seed, out) {
  fs.mkdirSync(out, { recursive: true });
  let mode = 'link';
  const put = (from, to) => {
    try { fs.linkSync(from, to); } catch (e) { if (['EXDEV', 'EPERM', 'ENOTSUP', 'EMLINK', 'EEXIST'].includes(e.code)) { if (e.code === 'EEXIST') fs.unlinkSync(to); fs.copyFileSync(from, to); mode = 'copy'; } else throw e; }
  };
  for (const d of fs.readdirSync(seed, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue;
    fs.mkdirSync(path.join(out, d.name), { recursive: true });
    for (const f of fs.readdirSync(path.join(seed, d.name))) if (f.endsWith('.json')) put(path.join(seed, d.name, f), path.join(out, d.name, f));
  }
  if (exists(path.join(seed, 'index.json'))) put(path.join(seed, 'index.json'), path.join(out, 'index.json'));
  return mode;
}

// ------------------------------------------------------------------------------------------------ main
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dataDir = path.resolve(opts['data-dir'] ?? path.join(ROOT, 'public', 'data'));
  const liveDir = path.resolve(opts.live ?? path.join(dataDir, 'geo_shards'));
  const outDir = path.resolve(opts.out ?? path.join(dataDir, 'geo_shards.next'));
  const cache = path.resolve(opts.cache ?? path.join(ROOT, 'scripts', 'data-pull', '.cache', 'pieces'));
  const registryFile = path.resolve(opts.registry ?? path.join(ROOT, 'lib', 'data-registry.ts'));
  const codecFile = path.resolve(opts.codec ?? path.join(ROOT, 'lib', 'geo-shard.ts'));
  const lockFile = path.resolve(opts.lock ?? path.join(ROOT, 'scripts', 'data-pull', '.wave.lock'));
  const seedDir = path.resolve(opts['seed-from'] ?? liveDir);
  const dry = !!opts['dry-run'];
  R.dryRun = dry; R.out = outDir;

  if (samePath(outDir, liveDir) && !opts['allow-live-out']) throw new UsageError(`--out is the live folder (${liveDir}); build into ${path.join(dataDir, 'geo_shards.next')} and use --publish, or pass --allow-live-out`);
  if (opts.publish && samePath(outDir, liveDir)) throw new UsageError('--publish needs --out to differ from the live folder');
  if (opts.publish && dry) throw new UsageError('--publish and --dry-run cannot be combined');
  if (samePath(cache, outDir) || samePath(cache, liveDir)) throw new UsageError('--cache must not be an output folder');
  if (opts.publish) checkWaveLock(lockFile, opts['wave-pid']); // refuse early, before any work

  // carry list (topic-reliability precision_basis pass): series whose rows keep numerator / denominator / se in the shard extras; the file is part of the cache key below
  const carryFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'carry-fields.json');
  const carryText = fs.existsSync(carryFile) ? fs.readFileSync(carryFile, 'utf8') : '';
  globalThis.__GEO_SHARD_CARRY = carryText ? new Set(JSON.parse(carryText).ids ?? []) : undefined;
  if (globalThis.__GEO_SHARD_CARRY) log(`carry list: ${globalThis.__GEO_SHARD_CARRY.size} series keep numerator/denominator/se`);
  const codec = await loadCodec(codecFile);
  const SP = loadStatePartsConfig(opts['state-parts'] ? path.resolve(opts['state-parts']) : undefined); // null = no state split
  if (SP) log(`state split enabled: ${SP.cfg.parts.map((p) => p.key).join(', ')}`);
  // county parts: only counties whose assembled shard exceeds cfg.minGzKB are split (config file absent = off); same manifest shape as state-parts.json, per stat-ui's loader (geo_shards/county-parts.json, `ids` = counties that have the part)
  const CP = loadStatePartsConfig(opts['county-parts'] ? path.resolve(opts['county-parts']) : path.join(path.dirname(fileURLToPath(import.meta.url)), 'county-parts.json'));
  if (CP) log(`county split enabled above ${CP.cfg.minGzKB ?? 0} KB gz: ${CP.cfg.parts.map((p) => p.key).join(', ')}`);
  // place parts: same contract for the few places whose shard outgrows the budget (a city the size of Omaha); geo_shards/place-parts.json, ids = place shard names; config absent = off
  const PP = loadStatePartsConfig(opts['place-parts'] ? path.resolve(opts['place-parts']) : path.join(path.dirname(fileURLToPath(import.meta.url)), 'place-parts.json'));
  if (PP) log(`place split enabled above ${PP.cfg.minGzKB ?? 0} KB gz: ${PP.cfg.parts.map((p) => p.key).join(', ')}`);
  const PARTS_BY_LEVEL = { county: CP, place: PP };
  const gzKBOf = (shard) => zlib.gzipSync(Buffer.from(JSON.stringify(shard)), { level: 6 }).length / 1024;
  const codecHash = sha256(Buffer.concat([fs.readFileSync(codecFile), Buffer.from(carryText)])).slice(0, 16);
  const codecId = codecIdFor(codecHash);
  R.codecHash = codecHash;

  const files = listSources(opts, dataDir, registryFile);
  R.sources = files;
  if (!files.length) throw new DataRejected('no source files (no `shard: true` registry entries, or --files matched nothing)');
  const missing = files.filter((f) => !exists(path.join(dataDir, f)));
  if (missing.length) throw new StaleInputs(`source file(s) listed but missing from ${dataDir}: ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ` (+${missing.length - 8})` : ''}`);
  log(`${files.length} source files`);

  // ---------------------------------------------------------------------------------------- stat cache (only used with --trust-stat)
  const statCachePath = path.join(cache, 'stat-cache.json');
  const statCache = opts['trust-stat'] ? (readJsonSafe(statCachePath) ?? {}) : {};
  const snapshot = {}; // file -> { size, mtimeMs } as read: publish refuses if a source changed afterwards

  const readSource = (f) => {
    const p = path.join(dataDir, f);
    const s0 = fs.statSync(p);
    const buf = timed('read', () => fs.readFileSync(p));
    const s1 = fs.statSync(p);
    if (s1.size !== s0.size || s1.mtimeMs !== s0.mtimeMs) throw new StaleInputs(`source changed while it was being read: ${f}`);
    return { buf, st: { size: s0.size, mtimeMs: s0.mtimeMs } };
  };

  /** Make sure a valid piece exists for every source; returns metas by file. */
  const ensurePieces = () => {
    const metas = {}, keys = {}, hashes = {};
    let reusedNow = 0; // piecesBuilt / hashed / statReused accumulate over retries; piecesReused is derived
    for (const f of files) {
      const p = path.join(dataDir, f);
      let buf = null, st = null, hash = null;
      const cached = statCache[f];
      if (cached) { const s = fs.statSync(p); if (s.size === cached.size && s.mtimeMs === cached.mtimeMs) { hash = cached.hash; st = { size: s.size, mtimeMs: s.mtimeMs }; } }
      let trusted = hash !== null;
      let key, lm;
      for (;;) {
        if (hash === null) { ({ buf, st } = readSource(f)); hash = timed('sha256', () => sourceHashOfBuffer(buf)); R.hashed++; }
        key = pieceKey(hash, codecId, f);
        lm = timed('check_piece', () => loadMeta(cache, key, { deep: !!opts['verify-cache'] }));
        if (!lm.meta && trusted) { hash = null; buf = null; trusted = false; continue; } // stored hash gave no piece: re-read to be sure
        break;
      }
      if (trusted) R.statReused++;
      hashes[f] = hash; keys[f] = key; snapshot[f] = st;
      if (lm.meta) { metas[f] = lm.meta; reusedNow++; continue; }
      if (dry) { R.piecesToBuild++; continue; }
      if (lm.reason === 'corrupt') { R.piecesRebuiltCorrupt++; log(`  piece for ${f} is corrupt (${lm.why}); rebuilding`); dropPiece(cache, key); }
      if (buf === null) ({ buf } = readSource(f));
      let rows;
      try { rows = timed('json_parse', () => rowsOf(JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')))); } catch (e) { throw new DataRejected(`invalid JSON in ${f}: ${e.message}`); }
      buf = null;
      metas[f] = buildPiece({ cache, key, file: f, sourceHash: hash, codecId, rows, codec, timer: timed });
      R.piecesBuilt++;
      log(`  built piece ${f}: ${metas[f].rowsIn} rows`);
    }
    if (dry) R.piecesReused = reusedNow;
    return { metas, keys, hashes };
  };

  if (dry) {
    ensurePieces();
    R.ok = true; markPhase('hash');
    log(`dry run: ${R.piecesToBuild} piece(s) would be built, ${R.piecesReused} reusable`);
    return;
  }

  fs.mkdirSync(path.join(cache, 'manifests'), { recursive: true });

  // ---------------------------------------------------------------------------------------- seed a new out folder from the live one
  if (!opts['no-seed'] && !samePath(seedDir, outDir) && exists(seedDir) && (!exists(outDir) || fs.readdirSync(outDir).length === 0)) {
    try { R.seedMode = timed('seed', () => seedByLink(seedDir, outDir)); R.seeded = true; log(`seeded ${outDir} from ${seedDir} (${R.seedMode})`); }
    catch (e) { fs.rmSync(outDir, { recursive: true, force: true }); R.seeded = false; log(`seeding skipped: ${e.message}`); }
  }

  // ---------------------------------------------------------------------------------------- pieces, then assembly (one retry if a piece proves corrupt)
  let out, pieceSet;
  for (let attempt = 0; ; attempt++) {
    try {
      const pieces = ensurePieces(); pieceSet = pieces;
      if (opts['trust-stat']) atomicWrite(statCachePath, JSON.stringify(Object.fromEntries(files.map((f) => [f, { ...snapshot[f], hash: pieces.hashes[f] }]))));
      markPhase('pieces');
      R.piecesReused = files.length - R.piecesBuilt;
      out = assemble(pieces);
      break;
    } catch (e) {
      if (e instanceof PieceCorrupt && attempt === 0) { log(`  ${e.message}; dropping it and retrying once`); dropPiece(cache, e.key); R.piecesRebuiltCorrupt++; continue; }
      throw e;
    }
  }
  markPhase('assemble');

  // ---------------------------------------------------------------------------------------- assembly
  function assemble({ metas, keys, hashes }) {
    const levelPieces = {}; // level -> [{ key, meta }] in sorted source order
    for (const f of files) for (const level of Object.keys(metas[f].levels)) (levelPieces[level] ??= []).push({ key: keys[f], meta: metas[f], file: f });
    const curLevels = Object.keys(levelPieces).sort();

    // what the out folder currently holds (trusted only through the cache manifest named by its own index.json)
    const idxPath = path.join(outDir, 'index.json');
    const prevIndex = readJsonSafe(idxPath);
    const prevManifest = prevIndex?.runId ? readJsonSafe(path.join(cache, 'manifests', `${prevIndex.runId}.json`)) : null;
    const prev = prevManifest && prevManifest.codecId === codecId && prevManifest.runId === prevIndex.runId ? prevManifest : null;

    // a level's identity = the content hashes of the piece files that feed it (not the source hashes): a source edit that does not
    // change what it contributes to a level leaves that level clean
    const partsOf = (L) => levelPieces[L].map((p) => p.meta.levels[L].sha256);
    const isClean = (L) => {
      const pl = prev?.levels?.[L]; if (!pl || !sameList(pl.parts, partsOf(L))) return false;
      if (L === 'state' && (pl.cfg ?? null) !== (SP?.hash ?? null)) return false; // the state split changed
      if ((L === 'county' || L === 'place') && (pl.cfg ?? null) !== (PARTS_BY_LEVEL[L]?.hash ?? null)) return false; // the county / place split changed
      const dir = path.join(outDir, L); let names;
      try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return false; }
      const ids = Object.keys(pl.shards);
      if (names.length !== ids.length) return false;
      for (const id of ids) { try { if (fs.statSync(path.join(dir, `${id}.json`)).size !== pl.shards[id].bytes) return false; } catch { return false; } }
      return true;
    };
    const dirty = curLevels.filter((L) => !isClean(L));
    const onDiskLevels = exists(outDir) ? fs.readdirSync(outDir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name) : [];
    const removed = onDiskLevels.filter((L) => !levelPieces[L]);
    const sameSourcesAsPrev = !!prevIndex && sameList(prevIndex.sources ?? [], files) && files.every((f) => prevIndex.sourceHashes?.[f] === hashes[f]) && prevIndex.codecHash === codecHash;
    const noop = !!prev && dirty.length === 0 && removed.length === 0 && sameSourcesAsPrev;
    R.dirtyLevels = dirty; R.removedLevels = removed;

    const rowsIn = files.reduce((n, f) => n + metas[f].rowsIn, 0);
    const skipped = files.reduce((n, f) => n + metas[f].skipped, 0);
    const skippedSamples = [...new Set(files.flatMap((f) => metas[f].skippedSamples))].slice(0, 5);
    R.rowsIn = rowsIn; R.rowsSkipped = skipped;

    const entriesByLevel = {}; // level -> { id: { rows, sum, supp, bytes, sha } }
    if (!noop) {
      fs.mkdirSync(outDir, { recursive: true });
      try { fs.unlinkSync(idxPath); } catch { /* none yet */ }          // out is "in progress" until index.json is written last
      for (const L of removed) { fs.rmSync(path.join(outDir, L), { recursive: true, force: true }); log(`  removed level ${L}`); }
    }
    function writeStateParts() {
      const f = path.join(outDir, 'state-parts.json');
      if (SP && entriesByLevel.state) atomicWrite(f, JSON.stringify(stateManifest(SP.cfg, entriesByLevel.state)));
      else { try { fs.unlinkSync(f); } catch { /* none */ } }
      // <level>-parts.json (county, place): { v:1, level, parts:[{ key, domains, ids:[geographies that have the part], rows, gzKB }] }
      const withParts = [];
      for (const lv of ['county', 'place']) {
        const PL = PARTS_BY_LEVEL[lv]; const ent = entriesByLevel[lv]; const cf = path.join(outDir, `${lv}-parts.json`); const parts = [];
        if (PL && ent) for (const p of PL.cfg.parts) {
          const ids = Object.keys(ent).filter((k) => ent[k].part === p.key).map((k) => k.replace(/\.[^.]+$/, '')).sort();
          if (ids.length) parts.push({ key: p.key, domains: p.domains, ...(p.idRegex ? { idRegex: p.idRegex } : {}), ids, rows: ids.reduce((n, i) => n + ent[`${i}.${p.key}`].rows, 0), gzKB: Math.max(...ids.map((i) => ent[`${i}.${p.key}`].gzKB)) });
        }
        if (parts.length) { atomicWrite(cf, JSON.stringify({ v: 1, level: lv, parts })); withParts.push(lv); } else { try { fs.unlinkSync(cf); } catch { /* none */ } }
      }
      R.partsLevels = [SP && entriesByLevel.state ? 'state' : null, ...withParts].filter(Boolean);
    }
    const reader = new PieceReader(cache);
    for (const L of curLevels) {
      if (noop || !dirty.includes(L)) { entriesByLevel[L] = prev.levels[L].shards; R.shardsReused += Object.keys(prev.levels[L].shards).length; continue; }
      const dir = path.join(outDir, L); fs.mkdirSync(dir, { recursive: true });
      const entries = {}; const bad = [];
      for (const { id, shard: whole, stats } of iterLevelShards(reader, L, levelPieces[L], timed)) {
        const split = L === 'state' && SP ? SP : ((L === 'county' || L === 'place') && PARTS_BY_LEVEL[L] && gzKBOf(whole) > (PARTS_BY_LEVEL[L].cfg.minGzKB ?? 0) ? PARTS_BY_LEVEL[L] : null);
        const outs = split ? splitStateShard(whole, split.cfg) : [{ key: null, id, shard: whole }];
        let tRows = 0, tSum = 0, tSupp = 0;
        for (const o of outs) {
          const shard = o.shard;
          // in = out: decode what we are about to write; the parts of a split state shard are compared with the source counters as a whole
          timed('decode_verify', () => {
            const dec = codec.decodeShard(shard); let sum = 0, supp = 0;
            for (const d of dec) { if (typeof d.value === 'number') sum += d.value; if (d.suppressed) supp++; }
            tRows += dec.length; tSum += sum; tSupp += supp;
            entries[o.id] = { rows: dec.length, sum: +sum.toFixed(4), supp };   // decode-order sum == the legacy source-order sum
          });
          const body = timed('stringify', () => JSON.stringify(shard));
          const buf = Buffer.from(body, 'utf8'); const bytes = buf.length; const h = sha256(buf); const file = path.join(dir, `${o.id}.json`);
          Object.assign(entries[o.id], { bytes, sha: h });
          if (o.key) Object.assign(entries[o.id], { part: o.key, gzKB: Math.round(zlib.gzipSync(buf, { level: 6 }).length / 1024) });
          // leave a shard alone (and keep its hard link to the live folder) when the file already holds exactly these bytes;
          // decided by comparing the actual bytes, never by trusting a manifest
          let same = false;
          try { same = fs.statSync(file).size === bytes && buf.equals(fs.readFileSync(file)); } catch { same = false; }
          if (same) R.shardsUnchanged++; else { timed('write_shards', () => atomicWrite(file, body)); R.shardsWritten++; }
        }
        if (tRows !== stats.rows || Math.abs(tSum - stats.sum) > 1e-6 * Math.max(1, Math.abs(stats.sum)) || tSupp !== stats.supp) bad.push(`MISMATCH ${L}/${id}: rows ${tRows}/${stats.rows} sum ${tSum}/${stats.sum} supp ${tSupp}/${stats.supp}`);
        if (outs.length > 1) { if (outs[0].id !== id) log(`  note: yielded shard id '${id}' differs from the shard's own id '${outs[0].id}' (${L})`); entries[outs[0].id].parts = outs.filter((o) => o.key).map((o) => o.id); }
      }
      if (bad.length) throw new DataRejected(`${bad.length} shard(s) failed in = out:\n${bad.slice(0, 5).join('\n')}`);
      const want = new Set(Object.keys(entries).map((id) => `${id}.json`));
      for (const n of fs.readdirSync(dir)) if (!want.has(n)) { try { fs.unlinkSync(path.join(dir, n)); if (n.endsWith('.json')) R.shardsRemoved++; } catch { /* best effort */ } }
      entriesByLevel[L] = entries;
      // per-level cross-check against the piece statistics
      const fromPieces = levelPieces[L].reduce((n, p) => n + p.meta.levels[L].rows, 0);
      const fromShards = Object.values(entries).reduce((n, e) => n + e.rows, 0);
      if (fromPieces !== fromShards) throw new DataRejected(`level ${L}: pieces hold ${fromPieces} rows, assembled shards ${fromShards}`);
    }

    // global in = out
    let rowsSharded = 0, shardCount = 0;
    for (const L of curLevels) for (const e of Object.values(entriesByLevel[L])) { rowsSharded += e.rows; shardCount++; }
    R.rowsSharded = rowsSharded; R.shardCount = shardCount;
    log(`rows in ${rowsIn}, sharded ${rowsSharded}, skipped (no usable geography) ${skipped} ${skippedSamples.join(' ')}`);
    if (rowsSharded + skipped !== rowsIn) throw new DataRejected(`in != out: ${rowsIn} rows in, ${rowsSharded} sharded + ${skipped} skipped`);

    if (noop) { writeStateParts(); R.runId = prevIndex.runId; R.indexWritten = false; return { entriesByLevel, curLevels, hashes, runId: R.runId }; }
    const runId = `${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;
    const levelsIndex = {};
    for (const L of curLevels) {
      levelsIndex[L] = {};
      for (const id of Object.keys(entriesByLevel[L]).sort()) {
        const e = entriesByLevel[L][id]; if (e.part) continue; // a state part is not a geography
        let { rows, sum, supp } = e;
        for (const pid of e.parts ?? []) { const pe = entriesByLevel[L][pid]; rows += pe.rows; sum += pe.sum; supp += pe.supp; } // core + parts = the geography
        levelsIndex[L][id] = { rows, sum: +sum.toFixed(4), supp };
      }
    }
    const index = { generatedAt: new Date().toISOString(), sources: files, sourceHashes: hashes, levels: levelsIndex, codecHash, runId, ...(R.partsLevels?.length ? { partsLevels: R.partsLevels } : {}) };
    const manifest = {
      fmt: 1, runId, codecId, codecHash, generatedAt: index.generatedAt, sources: files, pieceKeys: keys,
      levels: Object.fromEntries(curLevels.map((L) => [L, { parts: partsOf(L), shards: entriesByLevel[L], ...(L === 'state' ? { cfg: SP?.hash ?? null } : L === 'county' || L === 'place' ? { cfg: PARTS_BY_LEVEL[L]?.hash ?? null } : {}) }])),
    };
    writeStateParts();
    atomicWrite(path.join(cache, 'manifests', `${runId}.json`), JSON.stringify(manifest));   // cache side first ...
    atomicWrite(idxPath, JSON.stringify(index));                                              // ... index.json LAST
    R.runId = runId; R.indexWritten = true;
    return { entriesByLevel, curLevels, hashes, runId };
  }

  // ---------------------------------------------------------------------------------------- publish
  if (opts.publish) {
    const outIdx = readJsonSafe(path.join(outDir, 'index.json'));
    if (!outIdx) throw new DataRejected('publish: out folder has no index.json');
    const liveIdx = readJsonSafe(path.join(liveDir, 'index.json'));
    if (liveIdx?.runId && liveIdx.runId === outIdx.runId) {
      R.publishSkipped = 'identical-to-live'; log('publish: out folder is identical to the live folder; nothing to swap');
      fs.rmSync(outDir, { recursive: true, force: true });
    } else {
      if (process.env.NEA_SHARD_TEST_TOUCH_SOURCE_BEFORE_PUBLISH) fs.appendFileSync(process.env.NEA_SHARD_TEST_TOUCH_SOURCE_BEFORE_PUBLISH, ' '); // test hook: a concurrent writer
      if (process.env.NEA_SHARD_TEST_CORRUPT_OUT_BEFORE_VERIFY) atomicWrite(path.join(outDir, process.env.NEA_SHARD_TEST_CORRUPT_OUT_BEFORE_VERIFY), '{"corrupted":true}'); // test hook: damaged output
      for (const f of files) { // sources must be exactly what was read (R10: a concurrent writer invalidates the build)
        let s; try { s = fs.statSync(path.join(dataDir, f)); } catch { throw new StaleInputs(`source ${f} disappeared after it was read; not publishing`); }
        if (s.size !== snapshot[f].size || s.mtimeMs !== snapshot[f].mtimeMs) throw new StaleInputs(`source ${f} changed after it was read; not publishing (rebuild)`);
      }
      timed('publish_verify', () => verifyOut(outDir, out, codec, R));
      markPhase('publish_verify');
      checkWaveLock(lockFile, opts['wave-pid']);
      swapIn(outDir, liveDir);
      R.published = true; log(`published ${outDir} -> ${liveDir}`);
    }
  }

  if (opts.gc) gcCache(cache, new Set(Object.values(pieceSet.keys)));
  pruneManifests(cache, new Set([R.runId, readJsonSafe(path.join(liveDir, 'index.json'))?.runId].filter(Boolean)));
  R.ok = true;
}

// ------------------------------------------------------------------------------------------------ publish helpers
/** Independent re-check of the whole out folder: file bytes vs recorded hashes, decode vs recorded counts, no strays. */
function verifyOut(outDir, out, codec) {
  const index = readJsonSafe(path.join(outDir, 'index.json'));
  if (!index) throw new DataRejected('publish verify failed: index.json missing or unreadable');
  const bad = [];
  const levelDirs = fs.readdirSync(outDir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name).sort();
  if (!sameList(levelDirs, Object.keys(index.levels).sort())) bad.push(`level folders ${levelDirs.join(',')} differ from index levels ${Object.keys(index.levels).join(',')}`);
  for (const L of Object.keys(index.levels)) {
    const dir = path.join(outDir, L);
    const names = new Set(fs.existsSync(dir) ? fs.readdirSync(dir) : []);
    for (const [id, e] of Object.entries(index.levels[L])) {
      const file = path.join(dir, `${id}.json`); names.delete(`${id}.json`);
      let buf; try { buf = fs.readFileSync(file); } catch { bad.push(`${L}/${id}: file missing`); continue; }
      const want = out.entriesByLevel[L]?.[id];
      if (!want || sha256(buf) !== want.sha) { bad.push(`${L}/${id}: bytes differ from what was assembled`); continue; }
      let dec; try { dec = codec.decodeShard(JSON.parse(buf.toString('utf8'))); } catch (err) { bad.push(`${L}/${id}: does not decode (${err.message})`); continue; }
      for (const pid of want.parts ?? []) { // the parts of a split state shard belong to this geography
        names.delete(`${pid}.json`);
        let pbuf; try { pbuf = fs.readFileSync(path.join(dir, `${pid}.json`)); } catch { bad.push(`${L}/${pid}: part file missing`); continue; }
        if (sha256(pbuf) !== out.entriesByLevel[L][pid]?.sha) { bad.push(`${L}/${pid}: bytes differ from what was assembled`); continue; }
        try { dec = dec.concat(codec.decodeShard(JSON.parse(pbuf.toString('utf8')))); } catch (err) { bad.push(`${L}/${pid}: does not decode (${err.message})`); }
      }
      let sum = 0, supp = 0; for (const d of dec) { if (typeof d.value === 'number') sum += d.value; if (d.suppressed) supp++; }
      if (dec.length !== e.rows || supp !== e.supp || Math.abs(sum - e.sum) > 1e-6 * Math.max(1, Math.abs(e.sum)) + 1e-4) bad.push(`${L}/${id}: decodes to ${dec.length}/${sum}/${supp}, index says ${e.rows}/${e.sum}/${e.supp}`);
    }
    for (const n of names) bad.push(`${L}/${n}: not in the index`);
  }
  if (bad.length) throw new DataRejected(`publish verify failed (${bad.length} problem(s)):\n${bad.slice(0, 8).join('\n')}`);
}

/** live -> live.prev, out -> live, drop prev. Rolls back if the second rename fails. */
function swapIn(outDir, liveDir) {
  const prev = `${liveDir}.prev`;
  if (exists(prev)) { if (!exists(liveDir)) renameRetry(prev, liveDir); else fs.rmSync(prev, { recursive: true, force: true }); } // leftovers of an interrupted publish
  const hadLive = exists(liveDir);
  if (hadLive) renameRetry(liveDir, prev);
  try { renameRetry(outDir, liveDir); } catch (e) { if (hadLive && !exists(liveDir)) renameRetry(prev, liveDir); throw e; }
  if (hadLive) { try { fs.rmSync(prev, { recursive: true, force: true }); } catch (e) { log(`warning: could not remove ${prev}: ${e.message}`); } }
}

function pruneManifests(cache, keep) {
  const dir = path.join(cache, 'manifests');
  let names; try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return; }
  const withTime = names.map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const { n } of withTime.slice(8)) if (!keep.has(n.replace('.json', ''))) { try { fs.unlinkSync(path.join(dir, n)); } catch { /* best effort */ } }
}

function gcCache(cache, currentKeys) {
  const live = new Set(currentKeys);
  const dir = path.join(cache, 'manifests');
  for (const n of fs.readdirSync(dir)) { const m = readJsonSafe(path.join(dir, n)); for (const k of Object.values(m?.pieceKeys ?? {})) live.add(k); }
  let removed = 0;
  for (const f of fs.readdirSync(cache)) { const m = f.match(/^([0-9a-f]{32})\./); if (m && !live.has(m[1])) { try { fs.unlinkSync(path.join(cache, f)); removed++; } catch { /* best effort */ } } }
  log(`gc: removed ${removed} cached piece file(s)`);
}

// ------------------------------------------------------------------------------------------------ entry
const t0 = performance.now();
try {
  await main();
  R.exit = 0;
} catch (e) {
  R.exit = e?.exitCode ?? 30; R.error = e?.message ?? String(e);
  console.error(`ERROR [${R.exit}] ${e?.name ?? 'Error'}: ${R.error}`);
  if (R.exit === 30 && !(e instanceof UsageError) && e?.stack) console.error(e.stack);
}
R.ok = R.exit === 0;
R.timingsMs = Object.fromEntries(Object.entries(stageMs).map(([k, v]) => [k, Math.round(v)]));
R.timingsMs.total = Math.round(performance.now() - t0);
R.peakRssMB = maxRssMB();
console.log('RESULT ' + JSON.stringify(R));
process.exitCode = R.exit;
