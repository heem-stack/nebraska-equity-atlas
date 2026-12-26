#!/usr/bin/env node
/**
 * retire-twin-places.mjs -- stat-datawriter (stat-census-3): 28 CDPs exist twice in geo_crosswalk.json ("Archer, NE" = city_archer with the ACS data and
 * "Archer CDP, NE" = city_archer_cdp with a handful of legacy fold rows) and Boys Town exists as city_boys (the Census name truncated by the pipeline,
 * 5,627 rows) and city_boys_town (9 rows). The legacy fold rows are re-keyed onto the sibling by fix rules F304-F311 (map_field on geography_id /
 * geography_name), so the twin ids no longer carry data: this script removes the 29 twin entries. (city_boys keeps its name: see the comment in the code.)
 *   node scripts/data-pull/wiring/retire-twin-places.mjs            apply (idempotent)
 *   node scripts/data-pull/wiring/retire-twin-places.mjs --revert   restore the removed entries and the old name from the saved log
 * Log (the exact removed entries, for --revert): scripts/data-quality/reports/twin-places-retired.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const XW = path.join(ROOT, 'public', 'data', 'geo_crosswalk.json');
const LOG = path.join(ROOT, 'scripts', 'data-quality', 'reports', 'twin-places-retired.json');
const cw = JSON.parse(fs.readFileSync(XW, 'utf8'));
// the file is compact JSON except for a few appended entries that were pretty-printed: it is re-written compact (same content)
if (process.argv.includes('--revert')) {
  const log = JSON.parse(fs.readFileSync(LOG, 'utf8'));
  const have = new Set(cw.map((e) => e.geography_id));
  const out = cw.map((e) => (e.geography_id === 'city_boys' ? { ...e, name: log.boysNameBefore } : e));
  for (const { index, entry } of log.removed.slice().sort((a, b) => a.index - b.index)) if (!have.has(entry.geography_id)) out.splice(index, 0, entry);
  fs.writeFileSync(XW, JSON.stringify(out)); console.log(`restored ${log.removed.length} entries`); process.exit(0);
}
const ids = new Set(cw.map((e) => e.geography_id));
const twinIds = new Set(cw.filter((e) => e.geography_type === 'place' && /_cdp$/.test(e.geography_id) && ids.has(e.geography_id.replace(/_cdp$/, ''))).map((e) => e.geography_id));
if (ids.has('city_boys') && ids.has('city_boys_town')) twinIds.add('city_boys_town');
if (!twinIds.size) { console.log('nothing to retire'); process.exit(0); }
const boys = cw.find((e) => e.geography_id === 'city_boys');
const removed = []; const out = [];
cw.forEach((e, index) => { if (twinIds.has(e.geography_id)) removed.push({ index, entry: e }); else out.push(e); }); // city_boys keeps the name 'Boys, NE': the validator and the shard ids resolve a place by that name (renaming it orphans every row of the pipeline's 'City:Boys')
fs.mkdirSync(path.dirname(LOG), { recursive: true });
fs.writeFileSync(LOG, JSON.stringify({ retiredAt: new Date().toISOString(), boysNameBefore: boys?.name ?? null, removed }, null, 1));
fs.writeFileSync(XW, JSON.stringify(out));
console.log(`retired ${removed.length} twin place entries; crosswalk ${cw.length} -> ${out.length}`);
