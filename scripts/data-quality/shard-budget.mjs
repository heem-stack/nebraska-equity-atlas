#!/usr/bin/env node
/** Shard size budget (coordinator 2026-12-20): one page must never load more than ~400 KB gzipped for its geography.
 *  node scripts/data-quality/shard-budget.mjs [--json] [--limit-kb=400]   -> p50/p95/max gzipped KB per level + the shards over the limit
 *  Exit 1 when any tract/place/zcta/county shard exceeds the limit (state is held to the same limit: it is fetched with every search). */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DATA_DIR } from './lib.mjs';
const limit = Number((process.argv.find((a) => a.startsWith('--limit-kb=')) ?? '--limit-kb=400').split('=')[1]) * 1024;
const root = path.join(DATA_DIR, 'geo_shards');
if (!fs.existsSync(root)) { console.error('geo_shards missing'); process.exit(2); }
const q = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : 0;
const out = {}; const over = [];
for (const level of fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
  const sizes = [];
  for (const f of fs.readdirSync(path.join(root, level))) {
    if (!f.endsWith('.json')) continue;
    const gz = zlib.gzipSync(fs.readFileSync(path.join(root, level, f)), { level: 6 }).length;
    sizes.push(gz); if (gz > limit) over.push({ level, file: f, gzKB: Math.round(gz / 1024) });
  }
  sizes.sort((a, b) => a - b);
  out[level] = { shards: sizes.length, p50KB: Math.round(q(sizes, 0.5) / 1024), p95KB: Math.round(q(sizes, 0.95) / 1024), maxKB: Math.round((sizes[sizes.length - 1] ?? 0) / 1024) };
}
if (process.argv.includes('--json')) console.log(JSON.stringify({ limitKB: limit / 1024, levels: out, over }, null, 1));
else { console.table(out); console.log(over.length ? `OVER ${limit / 1024} KB gz: ${over.length} shard(s): ${over.slice(0, 10).map((o) => `${o.level}/${o.file} ${o.gzKB}KB`).join(', ')}` : `all shards within ${limit / 1024} KB gzipped`); }
process.exit(over.length ? 1 : 0);
