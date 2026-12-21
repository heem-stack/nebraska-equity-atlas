#!/usr/bin/env node
/**
 * build-geo-shards-v2.mjs -- builds the v2 shard tree (R3 / ADR-006, ADR-007): format v2 (moe + reliability columns), the 81 former
 * legacy files sharded into the SAME geography shards, content-hashed immutable shard URLs, per-level id -> hash maps, one-generation
 * retention. Additive: build-geo-shards.mjs, build-geo-shards-incremental.mjs and lib/geo-shard.ts are untouched; the v1 tree
 * (public/data/geo_shards) is never read or written here. Usage and contract: README-geo-shards-v2.md.
 *
 *   node scripts/data-pull/wiring/build-geo-shards-v2.mjs [options]
 *     --data-dir <dir>       source folder                                   (default public/data)
 *     --out <dir>            v2 tree root (written IN PLACE, see publish)    (default <data-dir>/geo_shards_v2)
 *     --cache <dir>          piece cache                                     (default scripts/data-pull/.cache/pieces-v2, git-ignored)
 *     --registry <file>      registry for `shard: true` sources              (default lib/data-registry.ts)
 *     --results <file>       results-client.tsx (ALL_DATA_FILES block)       (default components/results-client.tsx)
 *     --shard-files <regex>  select shard sources by file name instead of the registry (as build-geo-shards-incremental --files)
 *     --legacy-files <regex> only these ALL_DATA_FILES entries                (default all)
 *     --no-legacy            do not shard the legacy files (format v2 + hashed URLs for the 360 sources only)
 *     --carry-numden         also carry numerator + denominator columns      (default off; see the R3 report)
 *     --no-retain            do not keep the previous generation's files (default: keep them for one generation)
 *     --measure-gzip         record gzip bytes of every shard in the RESULT (adds CPU)
 *     --lock <file>          wave lock checked before the maps/index are written   (default scripts/data-pull/.wave.lock)
 *     --wave-pid <pid>       pid of the wave runner that owns the lock (it may publish)
 *     --dry-run              hash sources, report what would be built; write nothing
 *     --verify-only          do not build: check the published tree in --out (every mapped hash exists and matches its name, shards decode, retained files exist)
 *
 * Publish order inside --out (so a reader never sees a map naming a file that is not there):
 *   1. s/<level>/<id>.<hash8>.json   (new files only, temp + rename; an existing name already holds identical bytes)
 *   2. map.<level>.json              (temp + rename)
 *   3. index.json                    (LAST; generation, retained list, counts)
 *   4. files of the generation before the previous one are deleted; the previous generation's files stay (`retained`).
 * Exit codes as the R1 builder: 0 ok | 10 data rejected | 20 stale inputs / wave lock held | 30 crash or usage error. Last stdout line: RESULT {...}.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DataRejected, StaleInputs, PieceCorrupt, PieceReader, atomicWrite, codecIdFor, dropPiece, loadMeta, pieceKey, rowsOf, sha256, sourceHashOfBuffer,
} from './lib/pieces.mjs';
import { buildPieceV2, iterLevelShardsV2 } from './lib/pieces-v2.mjs';
import { loadLegacyRules, prepRow } from './lib/legacy-rules.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');

class UsageError extends Error { constructor(m) { super(m); this.name = 'UsageError'; this.exitCode = 30; } }

const VALUE = new Set(['data-dir', 'out', 'cache', 'registry', 'results', 'shard-files', 'legacy-files', 'lock', 'wave-pid', 'root']);
const FLAG = new Set(['no-legacy', 'carry-numden', 'no-retain', 'measure-gzip', 'dry-run', 'verify-only']);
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

const R = {
  ok: false, exit: null, error: null, dryRun: false, generation: null, noop: false, codecHash: null, rulesHash: null, carryNumDen: false,
  sources: { shard: 0, legacy: 0 }, piecesBuilt: 0, piecesReused: 0, piecesToBuild: 0, piecesRebuiltCorrupt: 0,
  rowsIn: 0, rowsExcluded: 0, rowsSkipped: 0, rowsSharded: 0, shardCount: 0, filesWritten: 0, filesExisting: 0, filesRetained: 0, filesDeleted: 0,
  excludedById: 0, excludedByRow: 0, levels: {}, skippedSamples: [], out: null, timingsMs: {}, peakRssMB: 0,
};
const stageMs = {};
const timed = (stage, fn) => { const t = performance.now(); try { return fn(); } finally { stageMs[stage] = (stageMs[stage] ?? 0) + performance.now() - t; } };
const maxRssMB = () => Math.round(process.resourceUsage().maxRSS / 1024);
const log = (m) => console.log(m);
const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
const readJsonSafe = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

async function loadCodec(rootDir) {
  const esbuild = require(path.join(rootDir, 'node_modules', 'esbuild'));
  const lib = path.join(rootDir, 'lib').replace(/\\/g, '/');
  const out = await esbuild.build({
    stdin: { contents: `export * from '${lib}/geo-shard-v2.ts'; export { resolveGeo, classifyGeoLevel } from '${lib}/canonical/geography.ts';`, resolveDir: rootDir, loader: 'ts' },
    bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
  });
  const tmp = path.join(os.tmpdir(), `neatlas-geoshard-v2-${process.pid}-${crypto.randomBytes(3).toString('hex')}.mjs`);
  fs.writeFileSync(tmp, out.outputFiles[0].text);
  try { return await import(pathToFileURL(tmp).href); } finally { fs.unlinkSync(tmp); }
}

function shardSourcesFromRegistry(registryFile) {
  const out = [];
  for (const line of fs.readFileSync(registryFile, 'utf8').split('\n')) {
    if (line.trim().startsWith('//') || line.trim().startsWith('*')) continue;
    const m = line.match(/url:\s*'\/data\/([^']+)'/);
    if (m && /shard:\s*true/.test(line)) out.push(m[1]);
  }
  return out.sort();
}

function checkWaveLock(lockFile, wavePid) {
  let text;
  try { text = fs.readFileSync(lockFile, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  let lock; try { lock = JSON.parse(text); } catch { throw new StaleInputs(`wave lock ${lockFile} exists but is not readable; not publishing`); }
  const pid = Number(lock?.pid);
  if (!pid) throw new StaleInputs(`wave lock ${lockFile} has no pid; not publishing`);
  if (wavePid && pid === Number(wavePid)) return;
  let alive = true;
  try { process.kill(pid, 0); } catch (e) { alive = e.code === 'EPERM'; }
  if (alive) throw new StaleInputs(`wave lock held by pid ${pid} (${lock.wave ?? 'unnamed wave'}); not publishing`);
}

const hash8Of = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
const shardRel = (level, id, h) => `s/${level}/${id}.${h}.json`;
// ids are file-name safe by construction (digits, city_<slug>); the URL encodes them, the file name keeps the id as is
const safeId = (id) => id.replace(/[\\/:*?"<>|]/g, '_');

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const rootDir = path.resolve(opts.root ?? ROOT);
  const dataDir = path.resolve(opts['data-dir'] ?? path.join(rootDir, 'public', 'data'));
  const outDir = path.resolve(opts.out ?? path.join(dataDir, 'geo_shards_v2'));
  const cache = path.resolve(opts.cache ?? path.join(rootDir, 'scripts', 'data-pull', '.cache', 'pieces-v2'));
  const registryFile = path.resolve(opts.registry ?? path.join(rootDir, 'lib', 'data-registry.ts'));
  const resultsFile = path.resolve(opts.results ?? path.join(rootDir, 'components', 'results-client.tsx'));
  const lockFile = path.resolve(opts.lock ?? path.join(rootDir, 'scripts', 'data-pull', '.wave.lock'));
  const dry = !!opts['dry-run'];
  const carryNumDen = !!opts['carry-numden'];
  R.dryRun = dry; R.out = outDir; R.carryNumDen = carryNumDen;
  if (path.basename(outDir) === 'geo_shards') throw new UsageError('--out must not be the v1 tree (geo_shards): v2 lives in its own folder');
  if (path.resolve(cache) === outDir) throw new UsageError('--cache must not be the output folder');

  if (opts['verify-only']) {
    const problems = await verifyTree(outDir, rootDir);
    R.problems = problems; log(problems.length ? `${problems.length} problem(s)` : 'tree verified');
    if (problems.length) throw new DataRejected(`published tree failed verification:\n${problems.slice(0, 8).join('\n')}`);
    R.ok = true; return;
  }
  const codec = await loadCodec(rootDir);
  const codecSrc = ['lib/geo-shard-v2.ts', 'lib/geo-shard.ts', 'lib/canonical/geography.ts', 'scripts/data-pull/wiring/lib/pieces-v2.mjs', 'scripts/data-pull/wiring/lib/legacy-rules.mjs']
    .map((f) => fs.readFileSync(path.join(rootDir, f))).map((b) => sha256(b)).join('|');
  const codecHash = sha256(codecSrc).slice(0, 16);
  R.codecHash = codecHash;

  // ---------------------------------------------------------------------------------------- sources, in the order the page concatenates them
  let legacy = { entries: [], helpers: null, rulesHash: '' };
  if (!opts['no-legacy']) {
    legacy = await loadLegacyRules({ resultsFile, rootDir });
    if (opts['legacy-files']) { const re = new RegExp(opts['legacy-files']); legacy.entries = legacy.entries.filter((e) => re.test(e.file)); }
  }
  R.rulesHash = legacy.rulesHash;
  const shardFiles = opts['shard-files']
    ? fs.readdirSync(dataDir).filter((f) => new RegExp(opts['shard-files']).test(f) && f.endsWith('.json')).sort()
    : shardSourcesFromRegistry(registryFile);
  const legacySet = new Set(legacy.entries.map((e) => e.file));
  const sources = [
    ...legacy.entries.map((e) => ({ file: e.file, entry: e })),                       // ALL_DATA_FILES order: the page fetches them first, in this order
    ...shardFiles.filter((f) => !legacySet.has(f)).map((f) => ({ file: f, entry: null })), // then the shard rows
  ];
  R.sources = { shard: sources.filter((s) => !s.entry).length, legacy: sources.filter((s) => s.entry).length };
  if (!sources.length) throw new DataRejected('no source files');
  const missing = sources.filter((s) => !exists(path.join(dataDir, s.file))).map((s) => s.file);
  if (missing.length) throw new StaleInputs(`source file(s) listed but missing from ${dataDir}: ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ` (+${missing.length - 8})` : ''}`);
  log(`${sources.length} source files (${R.sources.legacy} legacy + ${R.sources.shard} shard)`);

  const snapshot = {};
  const readSource = (f) => {
    const p = path.join(dataDir, f);
    const s0 = fs.statSync(p); const buf = timed('read', () => fs.readFileSync(p)); const s1 = fs.statSync(p);
    if (s1.size !== s0.size || s1.mtimeMs !== s0.mtimeMs) throw new StaleInputs(`source changed while it was being read: ${f}`);
    return { buf, st: { size: s0.size, mtimeMs: s0.mtimeMs } };
  };
  const codecIdOf = (s) => codecIdFor(sha256(`${codecHash}|numden-${carryNumDen}|${s.entry ? 'legacy:' + s.entry.variant : 'shard'}`).slice(0, 16));

  const ensurePieces = () => {
    const metas = {}, keys = {}, hashes = {};
    for (const s of sources) {
      const f = s.file;
      let { buf, st } = readSource(f);
      const hash = timed('sha256', () => sourceHashOfBuffer(buf));
      const codecId = codecIdOf(s);
      const key = pieceKey(hash, codecId, f);
      const lm = timed('check_piece', () => loadMeta(cache, key));
      hashes[f] = hash; keys[f] = key; snapshot[f] = st;
      if (lm.meta) { metas[f] = lm.meta; R.piecesReused++; buf = null; continue; }
      if (dry) { R.piecesToBuild++; continue; }
      if (lm.reason === 'corrupt') { R.piecesRebuiltCorrupt++; log(`  piece for ${f} is corrupt (${lm.why}); rebuilding`); dropPiece(cache, key); }
      let rows;
      try { rows = timed('json_parse', () => rowsOf(JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')))); } catch (e) { throw new DataRejected(`invalid JSON in ${f}: ${e.message}`); }
      buf = null;
      const counters = { excludedById: 0, excludedByRow: 0 };
      let prep = null;
      if (s.entry) {
        try { prep = (row) => prepRow(s.entry, row, codec, legacy.helpers, counters); }
        catch (e) { throw new DataRejected(`${f}: ${e.message}`); }
      }
      try {
        metas[f] = buildPieceV2({ cache, key, file: f, sourceHash: hash, codecId, rows, codec, prep, faithful: !!s.entry, carryNumDen, counters: s.entry ? counters : null, timer: timed });
      } catch (e) {
        if (e instanceof DataRejected) throw e;
        throw new DataRejected(`${f}: ${e.message}`); // a legacy rule that throws on a row is bad data/rules, not a tool crash
      }
      R.piecesBuilt++;
      log(`  built piece ${f}: ${metas[f].rowsIn} rows${metas[f].excluded ? `, ${metas[f].excluded} excluded by page rules` : ''}`);
    }
    return { metas, keys, hashes };
  };

  if (dry) { ensurePieces(); R.ok = true; log(`dry run: ${R.piecesToBuild} piece(s) would be built, ${R.piecesReused} reusable`); return; }
  fs.mkdirSync(cache, { recursive: true });

  let pieces;
  for (let attempt = 0; ; attempt++) {
    try { pieces = ensurePieces(); break; } catch (e) {
      if (e instanceof PieceCorrupt && attempt === 0) { dropPiece(cache, e.key); R.piecesRebuiltCorrupt++; continue; }
      throw e;
    }
  }
  const { metas, keys, hashes } = pieces;

  // ---------------------------------------------------------------------------------------- assemble levels -> hashed shard files
  const levelPieces = {};
  for (const s of sources) for (const level of Object.keys(metas[s.file].levels)) (levelPieces[level] ??= []).push({ key: keys[s.file], meta: metas[s.file], file: s.file });
  const curLevels = Object.keys(levelPieces).sort();
  const rowsIn = sources.reduce((n, s) => n + metas[s.file].rowsIn, 0);
  const excluded = sources.reduce((n, s) => n + (metas[s.file].excluded ?? 0), 0);
  const skipped = sources.reduce((n, s) => n + metas[s.file].skipped, 0);
  R.rowsIn = rowsIn; R.rowsExcluded = excluded; R.rowsSkipped = skipped;
  R.excludedById = sources.reduce((n, s) => n + (metas[s.file].counters?.excludedById ?? 0), 0);
  R.excludedByRow = sources.reduce((n, s) => n + (metas[s.file].counters?.excludedByRow ?? 0), 0);
  R.skippedSamples = [...new Set(sources.flatMap((s) => metas[s.file].skippedSamples))].slice(0, 8);

  fs.mkdirSync(path.join(outDir, 's'), { recursive: true });
  const reader = new PieceReader(cache);
  const maps = {};            // level -> { id: hash8 }
  const current = new Set();  // rel paths of this generation
  let rowsSharded = 0;
  const bad = [];
  for (const L of curLevels) {
    const dir = path.join(outDir, 's', L); fs.mkdirSync(dir, { recursive: true });
    const map = {}; let n = 0, rows = 0, bytesTotal = 0, gzTotal = 0, maxBytes = 0; const sizes = [];
    for (const { id, shard, stats } of iterLevelShardsV2(reader, L, levelPieces[L], codec, timed)) {
      timed('decode_verify', () => {
        const dec = codec.decodeShardAny(shard);
        let sum = 0, supp = 0, moeN = 0, relN = 0, numN = 0, denN = 0;
        for (const d of dec) {
          if (typeof d.value === 'number') sum += d.value; if (d.suppressed) supp++;
          if (typeof d.moe === 'number') moeN++;
          if (d.reliability !== undefined || d.low_reliability) relN++;
          if (typeof d.numerator === 'number') numN++; if (typeof d.denominator === 'number') denN++;
        }
        if (dec.length !== stats.rows || Math.abs(sum - stats.sum) > 1e-6 * Math.max(1, Math.abs(stats.sum)) + 1e-9 || supp !== stats.supp || moeN !== stats.moeN || relN !== stats.relN || numN !== stats.numN || denN !== stats.denN) {
          bad.push(`MISMATCH ${L}/${id}: rows ${dec.length}/${stats.rows} sum ${sum}/${stats.sum} supp ${supp}/${stats.supp} moe ${moeN}/${stats.moeN} rel ${relN}/${stats.relN} num ${numN}/${stats.numN} den ${denN}/${stats.denN}`);
        }
      });
      const buf = timed('stringify', () => Buffer.from(JSON.stringify(shard), 'utf8'));
      const h = hash8Of(buf);
      const rel = shardRel(L, safeId(id), h);
      const file = path.join(outDir, rel);
      if (exists(file)) R.filesExisting++; else { timed('write_shards', () => atomicWrite(file, buf)); R.filesWritten++; }
      current.add(rel); map[id] = h; n++; rows += stats.rows; bytesTotal += buf.length; maxBytes = Math.max(maxBytes, buf.length); sizes.push(buf.length);
      if (opts['measure-gzip']) gzTotal += timed('gzip', () => zlib.gzipSync(buf, { level: 6 }).length);
    }
    if (bad.length) throw new DataRejected(`${bad.length} shard(s) failed in = out:\n${bad.slice(0, 5).join('\n')}`);
    const fromPieces = levelPieces[L].reduce((a, p) => a + p.meta.levels[L].rows, 0);
    if (fromPieces !== rows) throw new DataRejected(`level ${L}: pieces hold ${fromPieces} rows, assembled shards ${rows}`);
    maps[L] = map; rowsSharded += rows; R.shardCount += n;
    sizes.sort((a, b) => a - b);
    R.levels[L] = { shards: n, rows, rawBytes: bytesTotal, gzipBytes: opts['measure-gzip'] ? gzTotal : null, p50Bytes: sizes[Math.floor(sizes.length / 2)] ?? 0, maxBytes };
  }
  R.rowsSharded = rowsSharded;
  log(`rows in ${rowsIn}, excluded by page rules ${excluded}, skipped (no usable geography) ${skipped}, sharded ${rowsSharded}`);
  if (rowsSharded + skipped + excluded !== rowsIn) throw new DataRejected(`in != out: ${rowsIn} rows in, ${rowsSharded} sharded + ${skipped} skipped + ${excluded} excluded`);

  // ---------------------------------------------------------------------------------------- publish: shards are on disk; maps, then index, then cleanup
  for (const f of sources) {
    let s; try { s = fs.statSync(path.join(dataDir, f.file)); } catch { throw new StaleInputs(`source ${f.file} disappeared after it was read; not publishing`); }
    if (s.size !== snapshot[f.file].size || s.mtimeMs !== snapshot[f.file].mtimeMs) throw new StaleInputs(`source ${f.file} changed after it was read; not publishing (rebuild)`);
  }
  checkWaveLock(lockFile, opts['wave-pid']);
  const prevIndex = readJsonSafe(path.join(outDir, 'index.json'));
  const generation = sha256(curLevels.map((L) => L + ':' + Object.keys(maps[L]).sort().map((id) => `${id}=${maps[L][id]}`).join(',')).join(';')).slice(0, 12);
  R.generation = generation;
  if (prevIndex?.generation === generation && !carryDiff(prevIndex, opts)) {
    R.noop = true; log(`generation ${generation} is already published; nothing to change`);
  } else {
    const prevCurrent = new Set(prevIndex?.currentFiles ?? []);
    const retained = opts['no-retain'] ? [] : [...prevCurrent].filter((f) => !current.has(f)).sort();
    R.filesRetained = retained.length;
    for (const f of retained) if (!exists(path.join(outDir, f))) throw new DataRejected(`retained file ${f} of the previous generation is missing from ${outDir}; rebuild with --no-retain or restore it`);
    for (const L of curLevels) atomicWrite(path.join(outDir, `map.${L}.json`), JSON.stringify({ v: 2, level: L, generation, shards: Object.fromEntries(Object.keys(maps[L]).sort().map((id) => [id, maps[L][id]])) }));
    const index = {
      v: 2, generation, generatedAt: new Date().toISOString(), codecHash, rulesHash: legacy.rulesHash, carryNumDen,
      levels: Object.fromEntries(curLevels.map((L) => [L, { shards: R.levels[L].shards, rows: R.levels[L].rows, map: `map.${L}.json` }])),
      sources: sources.map((s) => s.file), sourceHashes: hashes, currentFiles: [...current].sort(), retained,
    };
    atomicWrite(path.join(outDir, 'index.json'), JSON.stringify(index));   // LAST
    // cleanup: only after the index is in place; keeps this generation and the previous one
    const keep = new Set([...current, ...retained]);
    for (const L of fs.readdirSync(path.join(outDir, 's'))) {
      const dir = path.join(outDir, 's', L);
      for (const n of fs.readdirSync(dir)) if (!keep.has(`s/${L}/${n}`)) { try { fs.unlinkSync(path.join(dir, n)); R.filesDeleted++; } catch { /* best effort */ } }
      if (!curLevels.includes(L) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    }
    for (const n of fs.readdirSync(outDir)) { const m = n.match(/^map\.(.+)\.json$/); if (m && !curLevels.includes(m[1])) fs.unlinkSync(path.join(outDir, n)); }
  }
  R.ok = true;
}
const carryDiff = (prev, opts) => !!prev.carryNumDen !== !!opts['carry-numden'];

/** Independent check of a published tree: every mapped hash exists, bytes hash to the name, every shard decodes. Used by the tests and --verify callers. */
export async function verifyTree(outDir, rootDir = ROOT) {
  const codec = await loadCodec(rootDir);
  const problems = [];
  const index = readJsonSafe(path.join(outDir, 'index.json'));
  if (!index) return ['index.json missing'];
  const named = new Set();
  for (const L of Object.keys(index.levels)) {
    const map = readJsonSafe(path.join(outDir, index.levels[L].map));
    if (!map || map.generation !== index.generation) { problems.push(`map ${L}: missing or other generation`); continue; }
    for (const [id, h] of Object.entries(map.shards)) {
      const rel = shardRel(L, safeId(id), h); named.add(rel);
      let buf; try { buf = fs.readFileSync(path.join(outDir, rel)); } catch { problems.push(`${rel}: missing`); continue; }
      if (hash8Of(buf) !== h) problems.push(`${rel}: content hash differs from its name`);
      try { codec.decodeShardAny(JSON.parse(buf.toString('utf8'))); } catch (e) { problems.push(`${rel}: does not decode (${e.message})`); }
    }
  }
  for (const f of index.retained ?? []) if (!exists(path.join(outDir, f))) problems.push(`retained ${f}: missing`);
  for (const L of fs.existsSync(path.join(outDir, 's')) ? fs.readdirSync(path.join(outDir, 's')) : []) for (const n of fs.readdirSync(path.join(outDir, 's', L))) {
    const rel = `s/${L}/${n}`; if (!named.has(rel) && !(index.retained ?? []).includes(rel)) problems.push(`${rel}: not named by any map and not retained`);
  }
  return problems;
}

// ------------------------------------------------------------------------------------------------ entry
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const t0 = performance.now();
  try { await main(); R.exit = 0; } catch (e) {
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
}
