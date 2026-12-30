// source-verify / lib / served.mjs
// What the site SERVES: the shard tree public/data/geo_shards (core + parts). Thin layer over census-verify/lib/served.mjs (the shard reader that
// already handles split county / place / state shards), adding (1) a cached INVENTORY of every served row per series, level, year (the denominator of
// every coverage number) and (2) an incremental extract of the rows a backend needs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readShard, shardIds, shardSig, extract, loadExtract, extractedYears, LEVELS } from '../../census-verify/lib/served.mjs';
import { SCRATCH_DIR, atomicWrite } from './paths.mjs';

export { LEVELS, extract, loadExtract, extractedYears };
export const INVENTORY_FILE = path.join(SCRATCH_DIR, 'served-inventory.json');

/** signature of the whole shard tree (every core + part file: mtime:size) */
export function treeSignature(levels = LEVELS) {
  const h = crypto.createHash('sha1');
  for (const level of levels) for (const id of shardIds(level).sort()) h.update(`${level}/${id}:${shardSig(level, id)}\n`);
  return h.digest('hex');
}

/** inventory { total_rows, series: { id: { domain, levels: { level: { rows, values, suppressed, years, races, geos, measures } }, files } } }; rescanned only when the tree changed */
export function loadInventory({ log = () => {}, force = false } = {}) {
  const sig = treeSignature();
  if (!force && fs.existsSync(INVENTORY_FILE)) {
    const j = JSON.parse(fs.readFileSync(INVENTORY_FILE, 'utf8'));
    if (j.tree_signature === sig) { log(`inventory reused (${j.total_rows} rows)`); return j; }
  }
  const t0 = Date.now();
  const inv = {};
  let rows = 0;
  for (const level of LEVELS) {
    for (const id of shardIds(level)) {
      const { gid, rows: rs } = readShard(level, id);
      const seen = new Set();
      for (const r of rs) {
        rows++;
        const e = (inv[r.id] ??= { domain: r.domain, levels: {}, files: {} });
        const l = (e.levels[level] ??= { rows: 0, values: 0, suppressed: 0, years: {}, races: {}, geos: 0, measures: {} });
        l.rows++;
        if (typeof r.value === 'number') l.values++;
        if (r.s) l.suppressed++;
        l.years[r.year] = (l.years[r.year] || 0) + 1;
        l.races[r.race] = (l.races[r.race] || 0) + 1;
        if (r.meas) l.measures[r.meas] = (l.measures[r.meas] || 0) + 1;
        if (r.src) e.files[r.src] = (e.files[r.src] || 0) + 1;
        const k = r.id + '|' + gid;
        if (!seen.has(k)) { seen.add(k); l.geos++; }
      }
    }
    log(`inventory ${level} done: ${rows} rows`);
  }
  const out = { generated_at: new Date().toISOString(), tree_signature: sig, total_rows: rows, seconds: Math.round((Date.now() - t0) / 1000), series: inv };
  atomicWrite(INVENTORY_FILE, JSON.stringify(out));
  return out;
}
