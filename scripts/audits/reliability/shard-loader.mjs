/**
 * shard-loader.mjs -- reads ONE geography the way the app does: core shard + the parts stat-datawriter splits big shards into
 * (geo_shards/<level>-parts.json, state-parts.json). Which files make up a geography is decided by readGeoShardRows() in
 * scripts/data-pull/wiring/lib/state-parts.mjs (the single source of truth); this module never re-implements the manifest rules for LOADING.
 *
 *   listGeographies(root, level)   ids of the real geographies (part files are not geographies; state is only '31')
 *   shardFiles(root, level, id)    absolute paths of core + parts, for hashing (cache key); loadMergedShard() throws if it drifts from readGeoShardRows
 *   loadMergedShard(root, level,id) ONE raw v1/v2-shaped shard: core rows + part rows with the lookup tables (ind, race, meas, why, src) re-indexed
 *
 * Why merged and not row-by-row: the audit needs the group population (ACS B01001) and the 2020 Census cell of the SAME geography, and they may sit in a different part
 * than the rows they qualify; auditing parts one at a time would classify those rows without their population.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readGeoShardRows } from '../../data-pull/wiring/lib/state-parts.mjs';

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const manifestFile = (root, level) => path.join(root, level === 'state' ? 'state-parts.json' : `${level}-parts.json`);
function readManifest(root, level) { try { return readJson(manifestFile(root, level)); } catch { return null; } }
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** a part file's name pattern -> RegExp with the core id as group 1 */
function partPattern(level, p) {
  if (level === 'state') return null;
  const rel = p.file ? p.file.replace(/^.*\//, '') : null;
  if (rel) return new RegExp(`^${esc(rel).replace('\\{id\\}', '(.+)')}$`);
  return new RegExp(`^(.+)\\.${esc(p.key)}\\.json$`);
}

export function listGeographies(root, level) {
  if (level === 'state') return ['31'];
  const dir = path.join(root, level);
  const all = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  const names = new Set(all);
  const pats = (readManifest(root, level)?.parts ?? []).map((p) => partPattern(level, p)).filter(Boolean);
  const out = [];
  for (const f of all) {
    const isPart = pats.some((re) => { const m = re.exec(f); return !!m && names.has(`${m[1]}.json`); }); // a part needs its core next to it ("city_st._paul.json" is a geography)
    if (!isPart) out.push(f.slice(0, -5));
  }
  return out.sort();
}

export function shardFiles(root, level, id) {
  if (level === 'state') {
    const m = readManifest(root, 'state');
    return [path.join(root, 'state', '31.json'), ...(m?.parts ?? []).map((p) => path.join(root, p.file))];
  }
  const m = readManifest(root, level);
  const files = [path.join(root, level, `${id}.json`)];
  for (const p of m?.parts ?? []) {
    if (p.ids && !p.ids.includes(id)) continue;
    files.push(path.join(root, p.file ? p.file.replace('{id}', id) : `${level}/${id}.${p.key}.json`));
  }
  return files;
}

export function loadMergedShard(root, level, id) {
  const got = [];
  readGeoShardRows(root, level, id, (shard) => { got.push(shard); return []; }); // collector: readGeoShardRows decides WHICH shards belong to the geography
  const want = shardFiles(root, level, id);
  if (got.length !== want.length) throw new Error(`shard-loader: ${level}/${id} read ${got.length} shard(s) through readGeoShardRows but ${want.length} file(s) were hashed; update shardFiles() to match lib/state-parts.mjs`);
  return mergeShards(got);
}

/** core first, then parts in order; each part's lookup indices are remapped onto the merged tables; v2 per-row columns (moe, num, den) stay aligned with rows */
export function mergeShards(shards) {
  const core = shards[0];
  if (shards.length === 1) return core;
  const ind = [], indIdx = new Map(), race = [], raceIdx = new Map(), meas = [''], measIdx = new Map(), why = [], whyIdx = new Map(), src = [], srcIdx = new Map();
  const cols = ['moe', 'num', 'den'].filter((c) => shards.some((s) => Array.isArray(s[c])));
  const colOut = Object.fromEntries(cols.map((c) => [c, []]));
  const rows = [];
  for (const s of shards) {
    for (const c of cols) { if (Array.isArray(s[c]) && s[c].length !== s.rows.length) throw new Error(`shard-loader: ${s.level}/${s.id} column '${c}' has ${s[c].length} entries for ${s.rows.length} rows (a split must keep per-row columns aligned)`); }
    const mapInd = s.ind.map((e) => {
      // one indicator id can have several entries (one per source file / period): they stay separate entries, equal entries of different parts become one
      const sv = s.src?.[e[4]]; const sk = JSON.stringify(sv ?? null); const ek = JSON.stringify([e[0], e[1], e[2], e[3], sk]);
      let k = indIdx.get(ek);
      if (k === undefined) {
        const entry = e.slice();
        let si = srcIdx.get(sk); if (si === undefined) { si = src.length; src.push(sv); srcIdx.set(sk, si); }
        entry[4] = si; k = ind.length; ind.push(entry); indIdx.set(ek, k);
      }
      return k;
    });
    const mapRace = s.race.map((r) => { let k = raceIdx.get(r[0]); if (k === undefined) { k = race.length; race.push(r); raceIdx.set(r[0], k); } return k; });
    const mapMeas = s.meas.map((m, i) => { if (i === 0) return 0; let k = measIdx.get(m); if (k === undefined) { k = meas.length; meas.push(m); measIdx.set(m, k); } return k; });
    const mapWhy = (s.why ?? []).map((w) => { let k = whyIdx.get(w); if (k === undefined) { k = why.length; why.push(w); whyIdx.set(w, k); } return k; });
    for (let n = 0; n < s.rows.length; n++) {
      const [i, ri, year, value, sup, mi, extra] = s.rows[n];
      const o = [mapInd[i], mapRace[ri], year, value, sup > 1 ? 2 + mapWhy[sup - 2] : sup, mi > 0 ? mapMeas[mi] : 0];
      if (extra) o.push(extra);
      rows.push(o);
    }
    for (const c of cols) { if (Array.isArray(s[c])) colOut[c].push(...s[c]); else for (let n = 0; n < s.rows.length; n++) colOut[c].push(null); }
  }
  return { ...core, ind, src, race, meas, why, rows, ...colOut };
}
