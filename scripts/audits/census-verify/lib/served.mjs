/**
 * census-verify / lib / served.mjs
 * Reads what the site SERVES (public/data/geo_shards/<level>/<id>.json, the v1 shard tree /results loads) and extracts, for a set of indicator ids,
 * compact per-(level, year) JSONL files under the scratch dir:  [indicator_id, gid, race_group, value|null, s, why|null, moe|null, source_file]
 * where s: 0 not suppressed, 1 suppressed (no reason), >=2 suppressed with reason why[s-2] (see lib/geo-shard.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { ROOT, SCRATCH } from './census-client.mjs';
import { readGeoShardRows } from '../../../data-pull/wiring/lib/state-parts.mjs';   // core + parts reader (stat-datawriter): county/place/state shards may be split into <id>.json + <id>.<part>.json

export const SHARD_DIR = path.join(ROOT, 'public', 'data', 'geo_shards');
export const EXTRACT_DIR = path.join(SCRATCH, 'extract');
export const LEVELS = ['state', 'county', 'place', 'zcta', 'tract'];

export const dirFor = (tag = 'all_specs') => (tag === 'all_specs' ? EXTRACT_DIR : path.join(EXTRACT_DIR, tag));

const sigOf = (f) => { const st = fs.statSync(f); return `${Math.round(st.mtimeMs)}:${st.size}`; };

/** parts manifest of a level (geo_shards/<level>-parts.json) or null when the level is not split */
const partsManifest = (level) => { try { return JSON.parse(fs.readFileSync(path.join(SHARD_DIR, `${level}-parts.json`), 'utf8')); } catch { return null; } };
/** every file (relative to geo_shards) that holds rows of shard id `id`: the core file + the parts the manifest names for it */
export function shardFilesOf(level, id) {
  const files = [`${level}/${id}.json`];
  for (const p of partsManifest(level)?.parts ?? []) {
    if (p.ids && !p.ids.includes(id)) continue;
    const f = p.file ? p.file.replace('{id}', id) : `${level}/${id}.${p.key}.json`;
    if (fs.existsSync(path.join(SHARD_DIR, f))) files.push(f);
  }
  return files;
}
/** shard ids of a level = the core files (part files <id>.<key>.json are NOT geographies) */
export function shardIds(level) {
  const m = partsManifest(level);
  const keys = (m?.parts ?? []).map((p) => p.key).filter(Boolean);
  const partRe = keys.length ? new RegExp('\\.(' + keys.join('|') + ')\\.json$') : null;
  return fs.readdirSync(path.join(SHARD_DIR, level)).filter((f) => f.endsWith('.json') && !(partRe && partRe.test(f))).map((f) => f.slice(0, -5));
}
/** decoded rows of one shard file: { id, race, year, value, s, why, meas, moe, src, gid, ex } */
export function decodeShardRows(sh) {
  return sh.rows.map((r) => {
    const ind = sh.ind[r[0]]; const raw = r[4]; const s = raw === 0 ? 0 : raw >= 2 ? 2 : 1; const ex = r[6] || null;   // s normalised to 0 / 1 (suppressed, no reason) / 2 (suppressed with reason): the raw code indexes the shard's `why` table, which changes when a shard is split into parts
    return { id: ind[0], domain: ind[2], race: sh.race[r[1]][0], year: r[2], value: r[3], s, why: raw >= 2 ? sh.why[raw - 2] : null, meas: sh.meas ? (sh.meas[r[5]] ?? '') : '', moe: ex && typeof ex.moe === 'number' ? ex.moe : null, src: path.basename(sh.src[ind[4]] || ''), gid: sh.gid };
  });
}
/** { gid, rows } of ONE geography, core + parts (readGeoShardRows). Every verifier script reads shards through this. */
export function readShard(level, id) {
  let gid = null;
  const rows = readGeoShardRows(SHARD_DIR, level, id, (sh) => { gid ??= sh.gid; return decodeShardRows(sh); });
  return { gid, rows };
}
/** change signature of a geography: core + parts */
export const shardSig = (level, id) => shardFilesOf(level, id).map((f) => sigOf(path.join(SHARD_DIR, f))).join('+');
const lineGid = (line) => { const a = line.indexOf('","'); if (a < 0) return null; const b = line.indexOf('"', a + 3); return line.slice(a + 3, b); };

/**
 * Extract the served rows of `idSet` from the shard tree into <dir>/<level>__<year>.jsonl. INCREMENTAL (protocol rule 4): a manifest of per-shard signatures
 * (mtime:size) lets a rerun re-read only the shards that changed (and drop the rows of changed geographies from the level files); a full rebuild happens
 * only when the id set changed, the manifest is missing, or more than 40% of the shards changed. Peak memory: one shard at a time + line streams.
 */
export function extract(idSet, { levels = LEVELS, force = false, tag = 'all_specs' } = {}) {
  const DIR = dirFor(tag);
  fs.mkdirSync(DIR, { recursive: true });
  const idsSig = [...idSet].sort().join(',');
  const manifestFile = path.join(DIR, 'manifest.json');
  const files = {};   // `${level}/${file}` -> sig
  for (const level of levels) for (const id of shardIds(level)) files[`${level}/${id}.json`] = shardSig(level, id);
  let old = null;
  try { old = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); } catch { /* none */ }
  const sameIds = old && old.idsSig === idsSig && JSON.stringify(old.levels) === JSON.stringify(levels);
  const changed = [], removed = [];
  if (sameIds && !force) {
    for (const [k, sg] of Object.entries(files)) if (!old.shards[k] || old.shards[k].sig !== sg) changed.push(k);
    for (const k of Object.keys(old.shards)) if (!(k in files)) removed.push(k);
    if (!changed.length && !removed.length) return { reused: true };
  }
  const incremental = !!(sameIds && !force && changed.length + removed.length <= 0.4 * Object.keys(files).length);
  const toRead = incremental ? changed : Object.keys(files);
  const dropGids = new Map();   // level -> Set(gid) whose rows must be removed from the level files
  if (incremental) {
    for (const k of [...changed, ...removed]) { const [lv] = k.split('/'); const g = old.shards[k]?.gid; if (g) (dropGids.get(lv) ?? dropGids.set(lv, new Set()).get(lv)).add(g); }
    for (const [lv, set] of dropGids) for (const f of fs.readdirSync(DIR)) {
      if (!f.startsWith(lv + '__') || !f.endsWith('.jsonl')) continue;
      const src = path.join(DIR, f), tmp = src + '.tmp';
      const out = fs.openSync(tmp, 'w');
      let buf = '';
      for (const line of fs.readFileSync(src, 'utf8').split('\n')) { if (!line) continue; if (set.has(lineGid(line))) continue; buf += line + '\n'; if (buf.length > 1 << 20) { fs.writeSync(out, buf); buf = ''; } }
      if (buf) fs.writeSync(out, buf);
      fs.closeSync(out); fs.renameSync(tmp, src);
    }
  } else {
    for (const f of fs.readdirSync(DIR)) if (f.endsWith('.jsonl') && levels.some((l) => f.startsWith(l + '__'))) fs.unlinkSync(path.join(DIR, f));
  }
  const streams = new Map();
  const bucket = (level, year) => { const k = `${level}__${year}`; let a = streams.get(k); if (!a) { a = []; streams.set(k, a); } return a; };
  const flush = () => { for (const [k, lines] of streams) if (lines.length) { fs.appendFileSync(path.join(DIR, `${k}.jsonl`), lines.join('\n') + '\n'); lines.length = 0; } };
  let nRows = 0, nKept = 0, n = 0;
  const shardsOut = incremental ? { ...old.shards } : {};
  for (const k of removed) delete shardsOut[k];
  for (const k of toRead) {
    const [level, f] = k.split('/');
    const sh = readShard(level, f.slice(0, -5));   // core + parts
    n++;
    shardsOut[k] = { sig: files[k], gid: sh.gid };
    for (const r of sh.rows) {
      nRows++;
      if (!idSet.has(r.id)) continue;
      bucket(level, r.year).push(JSON.stringify([r.id, r.gid, r.race, r.value, r.s, r.why, r.moe, r.src]));
      nKept++;
    }
    if (n % 25 === 0) flush();
  }
  flush();
  fs.writeFileSync(manifestFile + '.tmp', JSON.stringify({ idsSig, levels, generatedAt: new Date().toISOString(), shards: shardsOut }));
  fs.renameSync(manifestFile + '.tmp', manifestFile);
  return { reused: false, incremental, shardsRead: n, shardsTotal: Object.keys(files).length, changed: changed.length, removed: removed.length, rows: nRows, kept: nKept };
}

/** Mark the current shard manifest of an extract as the last GREEN run (called by run-all.sh after a clean report). */
export function markGreen(tag = 'all_specs') {
  const DIR = dirFor(tag);
  fs.copyFileSync(path.join(DIR, 'manifest.json'), path.join(DIR, 'last-green.json'));
}

/** Geographies whose shard changed since the last green run: { level: Set(gid) } or null when there is no green mark (then run everything). */
export function changedSinceGreen(tag = 'all_specs') {
  const DIR = dirFor(tag);
  let cur, green;
  try { cur = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8')); green = JSON.parse(fs.readFileSync(path.join(DIR, 'last-green.json'), 'utf8')); } catch { return null; }
  const out = {};
  for (const [k, v] of Object.entries(cur.shards)) if (!green.shards[k] || green.shards[k].sig !== v.sig) { const lv = k.split('/')[0]; (out[lv] ??= new Set()).add(v.gid); }
  return out;
}

/** Load an extract file into Map(indicator_id -> array of {gid, race, value, s, why, moe, src}). */
export async function loadExtract(level, year, tag = 'all_specs') {
  const f = path.join(dirFor(tag), `${level}__${year}.jsonl`);
  const byInd = new Map();
  if (!fs.existsSync(f)) return byInd;
  const rl = readline.createInterface({ input: fs.createReadStream(f, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const [id, gid, race, value, s, why, moe, src, extra] = JSON.parse(line);
    let a = byInd.get(id);
    if (!a) { a = []; byInd.set(id, a); }
    a.push(extra ? { gid, race, value, s, why, moe, src, extra } : { gid, race, value, s, why, moe, src });
  }
  return byInd;
}

export function extractedYears(level, tag = 'all_specs') {
  const DIR = dirFor(tag);
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR).filter((f) => f.startsWith(level + '__') && f.endsWith('.jsonl')).map((f) => f.slice(level.length + 2, -6)).sort();
}
