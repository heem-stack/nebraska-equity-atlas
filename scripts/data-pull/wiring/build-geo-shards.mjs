#!/usr/bin/env node
/**
 * build-geo-shards.mjs -- partitions the large new geo_indicators_*.json files by geography so a
 * /results search fetches ONE small file instead of 40+ files of 7-16 MB each.
 *
 *   node scripts/data-pull/wiring/build-geo-shards.mjs [--files '<regex on file name>'] [--dry-run]
 *
 * INPUT  files whose entry in lib/data-registry.ts carries `shard: true`
 *        (or, with --files, any public/data file whose name matches the regex).
 * OUTPUT public/data/geo_shards/<level>/<id>.json   compact shard (format spec + encoder + decoder:
 *                                                   lib/geo-shard.ts, which this script bundles)
 *        public/data/geo_shards/index.json          { generatedAt, sources[], sourceHashes{file:sha256}, levels: { level: { id: {rows, sum, supp} } } }
 *   level/id:  state/31   county/31055   zcta/68104   tract/31055000100   place/city_omaha
 *
 * Reproducible + idempotent: geo_shards/ is generated output, rebuilt from scratch every run.
 * Self-verifying: after writing, every shard is re-read and decoded; its row count, value sum and
 * suppressed count must equal what was counted from the SOURCE rows while encoding (in = out).
 * Exit code 1 on any mismatch. `verify-shards.mjs` repeats the check from the source files later.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readJson, rowsOf } from '../lib/results-path.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const OUT = path.join(DATA, 'geo_shards');
// Atomic publish: shards are written into BUILD and swapped into OUT only after the self-verification passes, so a
// reader (jest, /results, shard-budget) never sees an empty or half-written geo_shards (E-005 type race), and a
// failed build leaves the previous shards untouched.
const BUILD = path.join(DATA, 'geo_shards.build');
const OLD = path.join(DATA, 'geo_shards.old');
const argv = process.argv.slice(2);
const val = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };

export async function loadCodec() {
  const esbuild = require('esbuild');
  const out = await esbuild.build({ entryPoints: [path.join(ROOT, 'lib', 'geo-shard.ts')], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' });
  const tmp = path.join(os.tmpdir(), `neatlas-geoshard-${process.pid}.mjs`);
  fs.writeFileSync(tmp, out.outputFiles[0].text);
  const mod = await import(pathToFileURL(tmp).href);
  fs.unlinkSync(tmp);
  return mod;
}

export function shardSources() {
  const rx = val('files');
  if (rx) { const re = new RegExp(rx); return fs.readdirSync(DATA).filter((f) => re.test(f) && f.endsWith('.json')).sort(); }
  const text = fs.readFileSync(path.join(ROOT, 'lib', 'data-registry.ts'), 'utf8');
  // entries are single-line object literals (gen-registry-entries.mjs); a block is accepted if the
  // `url` and `shard: true` sit in the same line
  const out = [];
  for (const line of text.split('\n')) {
    if (line.trim().startsWith('//') || line.trim().startsWith('*')) continue;
    const m = line.match(/url:\s*'\/data\/([^']+)'/);
    if (m && /shard:\s*true/.test(line)) out.push(m[1]);
  }
  return out.sort();
}

const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : null);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // 2026-12-28: this builder writes UNSPLIT shards (no state / county / place parts) and ignores carry-fields.json. Run over a tree that the incremental
  // builder split, it pushed shards past the 400 KB budget and dropped carried fields, and verify-shards / data:validate still passed. Refuse unless asked.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const partsConfigs = ['state-parts.json', 'county-parts.json', 'place-parts.json'].filter((f) => fs.existsSync(path.join(here, f)));
  if (partsConfigs.length && !argv.includes('--allow-unsplit') && !argv.includes('--dry-run')) {
    console.error(`build-geo-shards.mjs: refusing to run: ${partsConfigs.join(", ")} exist in ${here}, so the live layout is split into parts and this legacy builder would delete the part files and drop carried fields.`);
    console.error("Use: npm run data:shards (build-geo-shards-incremental.mjs --publish, then shard-layout-guard.mjs). Pass --allow-unsplit only to build a throw-away unsplit tree.");
    process.exit(3);
  }
  const codec = await loadCodec();
  const files = shardSources();
  if (!files.length) { console.error('No source files (add `shard: true` entries to lib/data-registry.ts or pass --files).'); process.exit(1); }
  console.log(`${files.length} source files`);
  if (argv.includes('--dry-run')) { console.log(files.join('\n')); process.exit(0); }

  const tmp = path.join(BUILD, '.tmp');
  fs.rmSync(BUILD, { recursive: true, force: true });
  fs.rmSync(OLD, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const stat = new Map(); // key -> {rows,sum,supp}
  const keyMeta = new Map();
  let inRows = 0, skipped = 0;
  const skippedSamples = new Set();
  const sourceHashes = {};
  for (const f of files) {
    const text = fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, '');
    // content fingerprint, line-ending-normalised so a Windows/CRLF checkout and a Linux checkout agree
    sourceHashes[f] = crypto.createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
    const rows = rowsOf(JSON.parse(text));
    const buckets = new Map();
    for (const r of rows) {
      inRows++;
      const k = codec.shardKeyOf(r);
      if (!k) { skipped++; if (skippedSamples.size < 5) skippedSamples.add(`${f}:${r.geography_level ?? r.geo_type}`); continue; }
      const name = `${k.level}__${k.id}`;
      const prev = keyMeta.get(name);
      if (prev && prev.gid !== k.gid) throw new Error(`shard id collision: ${prev.gid} and ${k.gid} both -> ${k.level}/${k.id}`);
      keyMeta.set(name, k);
      let b = buckets.get(name); if (!b) buckets.set(name, (b = []));
      b.push(JSON.stringify({ ...r, source_file: '/data/' + f }));
      const s = stat.get(name) ?? stat.set(name, { rows: 0, sum: 0, supp: 0 }).get(name);
      s.rows++; const v = num(r.value); if (v !== null) s.sum += v;
      if (r.suppressed === true || r.suppressed === 1 || r.suppression_reason) s.supp++;
    }
    for (const [name, lines] of buckets) fs.appendFileSync(path.join(tmp, name + '.ndjson'), lines.join('\n') + '\n');
    console.log(`  ${f}: ${rows.length} rows`);
  }
  const levels = {}; let outRows = 0, bytes = 0, bad = 0;
  for (const name of fs.readdirSync(tmp)) {
    const key = name.replace('.ndjson', '');
    const k = keyMeta.get(key);
    const rows = fs.readFileSync(path.join(tmp, name), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const shard = codec.encodeShard(k, rows);
    const body = JSON.stringify(shard);
    fs.mkdirSync(path.join(BUILD, k.level), { recursive: true });
    fs.writeFileSync(path.join(BUILD, k.level, `${k.id}.json`), body);
    // self-verification: decode what we just wrote and compare with the source-side counters
    const dec = codec.decodeShard(JSON.parse(body));
    const st = stat.get(key);
    let sum = 0, supp = 0; for (const d of dec) { if (typeof d.value === 'number') sum += d.value; if (d.suppressed) supp++; }
    if (dec.length !== st.rows || Math.abs(sum - st.sum) > 1e-6 * Math.max(1, Math.abs(st.sum)) || supp !== st.supp) { bad++; console.error(`MISMATCH ${key}: rows ${dec.length}/${st.rows} sum ${sum}/${st.sum} supp ${supp}/${st.supp}`); }
    (levels[k.level] ??= {})[k.id] = { rows: st.rows, sum: +st.sum.toFixed(4), supp: st.supp };
    outRows += st.rows; bytes += body.length;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  // index.json = { generatedAt, sources, levels: { level: { id: {rows,sum,supp} } } }: the loader's 404 guard reads
  // index.levels[level][id]; verify-shards.mjs reads the counts/sums.
  fs.writeFileSync(path.join(BUILD, 'index.json'), JSON.stringify({ generatedAt: new Date().toISOString(), sources: files, sourceHashes, levels }));
  console.log(`rows in ${inRows}, sharded ${outRows}, skipped (no usable geography) ${skipped} ${[...skippedSamples].join(' ')}`);
  console.log(`shards: ${Object.entries(levels).map(([l, v]) => `${l}=${Object.keys(v).length}`).join(' ')}; ${(bytes / 1e6).toFixed(0)} MB total`);
  if (bad || outRows + skipped !== inRows) { console.error('VERIFY FAILED'); process.exit(1); }
  console.log('verify OK: every shard decodes to the same row count, value sum and suppressed count as its source rows');
  // swap (two renames, milliseconds apart; EPERM/EBUSY retried because Windows locks a directory a reader has open)
  const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const renameRetry = (a, b) => { for (let i = 0; ; i++) { try { fs.renameSync(a, b); return; } catch (e) { if (i >= 40 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; sleep(500); } } };
  if (fs.existsSync(OUT)) renameRetry(OUT, OLD);
  renameRetry(BUILD, OUT);
  fs.rmSync(OLD, { recursive: true, force: true });
  console.log('published: geo_shards swapped atomically (previous shards kept until the swap)');
}
