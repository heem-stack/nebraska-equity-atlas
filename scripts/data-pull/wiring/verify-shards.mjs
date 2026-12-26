#!/usr/bin/env node
/**
 * verify-shards.mjs -- shard gate: public/data/geo_shards must be a faithful, complete, current
 * image of the registered source files.
 *
 *   node scripts/data-pull/wiring/verify-shards.mjs           full: re-counts every source row
 *   node scripts/data-pull/wiring/verify-shards.mjs --quick   structure + staleness only (no source re-read)
 *
 * Checks
 *  1. sources in geo_shards/index.json == every `shard: true` entry in lib/data-registry.ts
 *  2. every source's content hash (sha256, CRLF-normalised) equals the one recorded at build time (both modes)
 *  3. every geography present in the sources has a shard file, and no shard lacks a source
 *  4. full mode: per shard, rows / value sum / suppressed count recomputed from the SOURCE rows
 *     equal the index (in = out), and each shard file decodes to the same numbers
 * Exit 1 on any failure. Wired into `npm run data:shards` (see package.json) and run by the release gate.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, rowsOf } from '../lib/results-path.mjs';
import { loadCodec, shardSources } from './build-geo-shards.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const OUT = path.join(DATA, 'geo_shards');
const quick = process.argv.includes('--quick');
const fail = []; const note = (m) => { fail.push(m); console.error('FAIL ' + m); };

const indexPath = path.join(OUT, 'index.json');
if (!fs.existsSync(indexPath)) { console.error('FAIL geo_shards/index.json missing: run node scripts/data-pull/wiring/build-geo-shards.mjs'); process.exit(1); }
const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
const registered = shardSources();
if (registered.length === 0) { console.log('no shard-flagged registry entries: nothing to verify'); process.exit(0); }

const a = new Set(index.sources), b = new Set(registered);
for (const f of registered) if (!a.has(f)) note(`registry source not in shard index: ${f}`);
for (const f of index.sources) if (!b.has(f)) note(`shard index source no longer registered: ${f}`);
import crypto from 'node:crypto';
// Shards-only checkout (no raw source on disk at all, e.g. a deploy checkout that ships only geo_shards): there is
// nothing to hash, so the freshness check is skipped with a logged reason and the shard set is judged on the index
// and its shard files alone. A PARTIAL absence is still a failure: it means a source went missing, not that the
// checkout is shards-only.
const sourcesOnDisk = registered.filter((f) => fs.existsSync(path.join(DATA, f))).length;
const shardsOnly = registered.length > 0 && sourcesOnDisk === 0;
if (shardsOnly) console.log(`note: shards-only checkout (0 of ${registered.length} registered sources on disk): content-hash freshness not checked${quick ? '' : ', row re-count skipped'}`);
for (const f of shardsOnly ? [] : registered) {
  const p = path.join(DATA, f);
  if (!fs.existsSync(p)) { note(`source missing: ${f}`); continue; }
  // Staleness is judged by CONTENT (sha256 of the CRLF-normalised text), never by mtime/size: a git
  // checkout rewrites mtimes and, on Windows, line endings. Done in BOTH modes so `--quick` (used
  // inside the Pages build and `npm run data:validate`) and the full gate can never disagree about
  // freshness; --quick only skips the slower per-shard row re-count below.
  const want = index.sourceHashes?.[f];
  const text = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const got = crypto.createHash('sha256').update(text).digest('hex');
  if (!want) note(`no content hash recorded for ${f}: rebuild shards`);
  else if (want !== got) note(`shards are STALE: ${f} changed since the shard build (${index.generatedAt}); rebuild`);
}
// state split: geo_shards/state-parts.json lists the parts that, with state/31.json, make up Nebraska's state geography
let stateParts = null; try { stateParts = JSON.parse(fs.readFileSync(path.join(OUT, 'state-parts.json'), 'utf8')); } catch { /* no split */ }
// county and place splits: geo_shards/<level>-parts.json lists, per part, the geographies that have it
const levelParts = {}; for (const lv of ['county', 'place']) { try { levelParts[lv] = JSON.parse(fs.readFileSync(path.join(OUT, `${lv}-parts.json`), 'utf8')); } catch { /* no split at this level */ } }
const levelPartFiles = (lv, id) => (levelParts[lv]?.parts ?? []).filter((p) => (p.ids ?? []).includes(id)).map((p) => `${lv}/${id}.${p.key}.json`);
for (const lv of Object.keys(levelParts)) for (const p of levelParts[lv]?.parts ?? []) for (const id of p.ids ?? []) if (!fs.existsSync(path.join(OUT, `${lv}/${id}.${p.key}.json`))) note(`${lv} part file missing: ${lv}/${id}.${p.key}.json`);
for (const pt of stateParts?.parts ?? []) if (!fs.existsSync(path.join(OUT, pt.file))) note(`state part file missing: ${pt.file}`);
let shardFiles = 0, expectedRows = 0;
for (const [level, ids] of Object.entries(index.levels)) for (const [id, st] of Object.entries(ids)) {
  shardFiles++; expectedRows += st.rows;
  if (!fs.existsSync(path.join(OUT, level, `${id}.json`))) note(`shard file missing: ${level}/${id}`);
}
console.log(`index: ${registered.length} sources, ${shardFiles} shards, ${expectedRows} rows`);

if (!quick && !shardsOnly && fail.length === 0) {
  const codec = await loadCodec();
  const seen = new Map();
  for (const f of registered) {
    for (const r of rowsOf(readJson(path.join(DATA, f)))) {
      const k = codec.shardKeyOf(r);
      if (!k) { note(`source row without usable geography: ${f}`); continue; }
      const key = `${k.level}/${k.id}`;
      const s = seen.get(key) ?? seen.set(key, { rows: 0, sum: 0, supp: 0 }).get(key);
      s.rows++; const v = typeof r.value === 'number' ? r.value : (typeof r.value === 'string' && r.value !== '' && !Number.isNaN(Number(r.value)) ? Number(r.value) : null);
      if (v !== null) s.sum += v;
      if (r.suppressed === true || r.suppressed === 1 || r.suppression_reason) s.supp++;
    }
  }
  const inIndex = new Set();
  for (const [level, ids] of Object.entries(index.levels)) for (const [id, st] of Object.entries(ids)) {
    const key = `${level}/${id}`; inIndex.add(key);
    const s = seen.get(key);
    if (!s) { note(`shard without source rows: ${key}`); continue; }
    if (s.rows !== st.rows || s.supp !== st.supp || Math.abs(s.sum - st.sum) > 1e-3 * Math.max(1, Math.abs(s.sum))) note(`count mismatch ${key}: source ${s.rows}/${s.sum.toFixed(2)}/${s.supp} vs index ${st.rows}/${st.sum}/${st.supp}`);
    let dec = codec.decodeShard(JSON.parse(fs.readFileSync(path.join(OUT, level, `${id}.json`), 'utf8')));
    if (level === 'county' || level === 'place') for (const pf of levelPartFiles(level, id)) { try { dec = dec.concat(codec.decodeShard(JSON.parse(fs.readFileSync(path.join(OUT, pf), 'utf8')))); } catch (e) { note(`${level} part ${pf} unreadable: ${e.message}`); } }
    if (level === 'state' && id === '31') for (const pt of stateParts?.parts ?? []) { try { dec = dec.concat(codec.decodeShard(JSON.parse(fs.readFileSync(path.join(OUT, pt.file), 'utf8')))); } catch (e) { note(`state part ${pt.key} unreadable: ${e.message}`); } }
    if (dec.length !== st.rows) note(`shard file ${key} decodes to ${dec.length} rows, index says ${st.rows}`);
  }
  for (const key of seen.keys()) if (!inIndex.has(key)) note(`geography in sources has no shard: ${key}`);
  console.log(`re-counted ${[...seen.values()].reduce((x, s) => x + s.rows, 0)} source rows over ${seen.size} geographies`);
}
if (fail.length) { console.error(`${fail.length} problem(s)`); process.exit(1); }
console.log(`shards OK${quick ? ' (quick)' : (shardsOnly ? ' (shards-only: structure and index only; no sources to re-count)' : ' (full: in = out for every shard)')}`);
