#!/usr/bin/env node
/**
 * census-verify / extract-legacy.mjs - extract served rows of a LEGACY row file (public/data/<file>.json, an array of
 * {indicator_id, geography_id, race_group, value, year, suppressed, suppression_reason, ...}) that the site loads directly (results-client, compare,
 * downloads) and that is therefore NOT covered by the shard tree extract. Output: the same per-(level, year) JSONL as lib/served.mjs, under its own
 * extract tag, so run.mjs can verify it with --extract-tag=<tag> --no-extract.
 *   node scripts/audits/census-verify/extract-legacy.mjs --file=geo_indicators_city.json --level=place --tag=legacy_city [--ids=unemployment_rate,...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/census-client.mjs';
import { dirFor } from './lib/served.mjs';
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const FILE = arg('file'); const LEVEL = arg('level', 'place'); const TAG = arg('tag', 'legacy'); const IDS = arg('ids') ? new Set(arg('ids').split(',')) : null;
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', FILE), 'utf8').replace(/^\uFEFF/, ''));
const rows = Array.isArray(raw) ? raw : raw.rows || raw.data;
const DIR = dirFor(TAG); fs.mkdirSync(DIR, { recursive: true });
for (const f of fs.readdirSync(DIR)) if (f.endsWith('.jsonl') && f.startsWith(LEVEL + '__')) fs.unlinkSync(path.join(DIR, f));
const by = new Map(); let kept = 0;
for (const r of rows) {
  if (IDS && !IDS.has(r.indicator_id)) continue;
  const yr = String(r.year); const k = `${LEVEL}__${yr}`;
  const sup = r.suppressed === true || r.value === null || r.value === undefined;
  const why = sup ? (r.suppression_reason || null) : null;
  (by.get(k) ?? by.set(k, []).get(k)).push(JSON.stringify([r.indicator_id, r.geography_id, r.race_group === 'total' ? 'all' : r.race_group, sup ? null : r.value, sup ? (why ? 2 : 1) : 0, why, null, FILE]));
  kept++;
}
for (const [k, lines] of by) fs.writeFileSync(path.join(DIR, `${k}.jsonl`), lines.join('\n') + '\n');
console.log(JSON.stringify({ file: FILE, rowsInFile: rows.length, kept, files: [...by.keys()] }));
