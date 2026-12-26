#!/usr/bin/env node
/**
 * census-verify / extract-gids.mjs - extract the served rows of a handful of geographies (shard files) for ALL spec ids (or --ids) into its own extract tag.
 * Used to re-verify specific places (e.g. the 29 siblings of the retired twin place ids) without the full 5-minute extract.
 *   node scripts/audits/census-verify/extract-gids.mjs --tag=twins29 --level=place --files=city_archer,city_aten,...   (shard file ids)  | --from-twins
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/census-client.mjs';
import { loadAllSpecs } from './lib/specs.mjs';
import { dirFor, readShard } from './lib/served.mjs';
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const LEVEL = arg('level', 'place'); const TAG = arg('tag', 'gids');
let files = arg('files', '') ? arg('files').split(',') : [];
if (process.argv.includes('--from-twins')) {
  const ret = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', 'reports', 'twin-places-retired.json'), 'utf8'));
  files = [...new Set(ret.removed.map((x) => (x.entry.geography_id === 'city_boys_town' ? 'city_boys' : x.entry.geography_id.replace(/_cdp$/, ''))))];
}
const ids = arg('ids', '') ? new Set(arg('ids').split(',')) : new Set((await loadAllSpecs()).map((s) => s.id));
const DIR = dirFor(TAG); fs.mkdirSync(DIR, { recursive: true });
for (const f of fs.readdirSync(DIR)) if (f.endsWith('.jsonl') && f.startsWith(LEVEL + '__')) fs.unlinkSync(path.join(DIR, f));
const by = new Map(); let n = 0, kept = 0;
for (const f of files) {
  if (!fs.existsSync(path.join(ROOT, 'public', 'data', 'geo_shards', LEVEL, f + '.json'))) { console.log('missing shard', f); continue; }
  const sh = readShard(LEVEL, f); n++;   // core + parts
  for (const r of sh.rows) {
    if (!ids.has(r.id)) continue;
    const k = `${LEVEL}__${r.year}`;
    (by.get(k) ?? by.set(k, []).get(k)).push(JSON.stringify([r.id, r.gid, r.race, r.value, r.s, r.why, r.moe, r.src]));
    kept++;
  }
}
for (const [k, lines] of by) fs.writeFileSync(path.join(DIR, `${k}.jsonl`), lines.join('\n') + '\n');
console.log(JSON.stringify({ tag: TAG, level: LEVEL, shards: n, rows: kept, years: [...by.keys()].map((k) => k.split('__')[1]).sort() }));
