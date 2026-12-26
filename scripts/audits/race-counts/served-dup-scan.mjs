#!/usr/bin/env node
/**
 * topic-race-counts / served-dup-scan.mjs (LIGHT, one pass, stream per shard, split-aware reader)
 * Over EVERY served shard (all levels, all source files): for each source file and each pair of race_groups, over the cells (indicator, year, measure) of one geography,
 * how often are the two groups' values IDENTICAL and non-trivial (not 0, 1, 50, 100)? A group that duplicates another group's series is a wrong race code.
 * Output: <scratch>/out/served-dup.json  (pairs with >= 30 comparable cells and >= 50% identical)
 */
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { OUT } from './lib/engine.mjs';
import { SHARDS_ROOT, readRows } from './lib/shard-rows.mjs';
const stats = new Map(); // `${src}||${a}||${b}` -> {n, same}
const srcN = {};
let shards = 0, rows = 0;
for (const level of ['state', 'county', 'place', 'zcta', 'tract']) {
  const dir = path.join(SHARDS_ROOT, level);
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json') || /\.[a-z][a-z0-9_]*\.json$/.test(f)) continue;
    const rs = readRows(SHARDS_ROOT, level, f.slice(0, -5)); shards++; rows += rs.length;
    const cells = new Map();
    for (const r of rs) {
      if (typeof r.value !== 'number' || r.suppressed) continue;
      const k = `${r.source_file}\u0001${r.indicator_id}\u0001${r.year}\u0001${r.measure ?? ''}`; let o = cells.get(k); if (!o) cells.set(k, (o = {}));
      (o[r.race_group] ??= []).push(r.value);
    }
    for (const [k, o] of cells) {
      const src = k.split('\u0001')[0]; const gs = Object.keys(o);
      for (let i = 0; i < gs.length; i++) for (let j = i + 1; j < gs.length; j++) {
        const a = gs[i] < gs[j] ? gs[i] : gs[j], b = gs[i] < gs[j] ? gs[j] : gs[i];
        const va = o[a], vb = o[b]; if (va.length !== 1 || vb.length !== 1) continue; // ambiguous keys (several rows per group) are skipped
        const x = va[0], y = vb[0]; if ([0, 1, 50, 100].includes(x) && x === y) continue;
        const key = `${src}||${a}||${b}`; let e = stats.get(key); if (!e) stats.set(key, (e = { n: 0, same: 0 })); e.n++; if (x === y) e.same++;
      }
    }
  }
}
const out = [];
for (const [k, e] of stats) { if (e.n >= 30 && e.same / e.n >= 0.5) { const [src, a, b] = k.split('||'); out.push({ source_file: src, group_a: a, group_b: b, cells: e.n, identical: e.same, share: +(e.same / e.n).toFixed(3) }); } }
out.sort((x, y) => y.identical - x.identical);
fs.writeFileSync(path.join(OUT, 'served-dup.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ shards, rows, pairs_flagged: out.length }));
for (const r of out.slice(0, 40)) console.log(r.source_file, r.group_a, r.group_b, r.identical + '/' + r.cells);
