#!/usr/bin/env node
/**
 * source-verify / inventory-served.mjs
 * One streaming pass over the SERVED shard tree (public/data/geo_shards, core + parts) that counts, per registry id and level:
 * rows, rows with a numeric value, suppressed rows, years, race groups and measures. This is the DENOMINATOR of every
 * "verified cells / total cells" number the verifier reports. Read-only. Heavy job (about 24M rows): run under the machine lock.
 *   node scripts/audits/source-verify/inventory-served.mjs [--out=<file>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { readShard, shardIds, LEVELS } from '../census-verify/lib/served.mjs';
import { SCRATCH_DIR, atomicWrite } from './lib/paths.mjs';

const out = (process.argv.find((a) => a.startsWith('--out=')) || '').slice(6) || path.join(SCRATCH_DIR, 'served-inventory.json');
const t0 = Date.now();
const inv = {};   // id -> { levels: { level: { rows, values, suppressed, years:{}, races:{}, geos } } , files:{} }
let rows = 0;
for (const level of LEVELS) {
  let n = 0;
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
    if (++n % 200 === 0) console.log(level, n, rows, Math.round((Date.now() - t0) / 1000) + 's');
  }
  console.log('done', level, rows);
}
atomicWrite(out, JSON.stringify({ generated_at: new Date().toISOString(), total_rows: rows, seconds: Math.round((Date.now() - t0) / 1000), series: inv }));
console.log('wrote', out, 'series', Object.keys(inv).length, 'rows', rows);
