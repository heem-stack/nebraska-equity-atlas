#!/usr/bin/env node
/**
 * census-verify / extract-ids.mjs - small targeted extract of the served rows of a few indicator ids (one level or more) into its own extract tag, so a
 * targeted check (race-letter fixes, re-keyed twins) does not need the full 5-minute shard extract.
 *   node scripts/audits/census-verify/extract-ids.mjs --tag=race5 --levels=place --ids=unemployment_rate,bachelor_degree_rate,owner_occupancy_rate
 */
import { extract } from './lib/served.mjs';
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const ids = new Set(arg('ids', '').split(',').filter(Boolean));
if (!ids.size) { console.error('--ids required'); process.exit(1); }
const t0 = Date.now();
const r = extract(ids, { levels: arg('levels', 'place').split(','), tag: arg('tag', 'targeted'), force: process.argv.includes('--force') });
console.log(JSON.stringify({ ...r, seconds: Math.round((Date.now() - t0) / 100) / 10 }));
