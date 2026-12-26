#!/usr/bin/env node
/**
 * build-place-aliases.mjs -- stat-datawriter (stat-census-3, approved by main 2026-12-24): twin place ids -> sibling id.
 * 28 CDPs are spelled "City:<X> CDP" in some place files and "City:<X>" in others, and Boys Town is "City:Boys Town" vs the pipeline's truncated "City:Boys".
 * This writes public/data/place_aliases.json ({ "City:Archer CDP": "City:Archer", ..., "City:Boys Town": "City:Boys" }) -- read by lib/geo-shard.ts shardKeyOf (place branch, stat-ui)
 * and by the validator's geo resolution -- and the report scripts/data-quality/reports/place-aliases.json: EVERY (file, id) pair mapped, the rows under it, and a collision
 * check (a mapped row whose natural key {indicator, measure, race, year, period} already exists under the sibling in ANY file). Exit 1 on a collision.
 *   node scripts/data-pull/wiring/build-place-aliases.mjs [--check]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const cw = JSON.parse(fs.readFileSync(path.join(DATA, 'geo_crosswalk.json'), 'utf8')).filter((e) => e.geography_type === 'place');
const ids = new Set(cw.map((e) => e.geography_id)); const nameOf = Object.fromEntries(cw.map((e) => [e.geography_id, e.name.replace(/, NE$/, '')]));
const alias = {};
for (const e of cw) if (/_cdp$/.test(e.geography_id) && ids.has(e.geography_id.replace(/_cdp$/, ''))) alias[`City:${nameOf[e.geography_id]}`] = `City:${nameOf[e.geography_id.replace(/_cdp$/, '')]}`;
if (ids.has('city_boys') && ids.has('city_boys_town')) alias['City:Boys Town'] = 'City:Boys';
// twins already retired from the crosswalk (retire-twin-places.mjs log) keep their alias so old links and ids still resolve
try {
  const log = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', 'reports', 'twin-places-retired.json'), 'utf8'));
  for (const { entry } of log.removed) { const sib = entry.geography_id.replace(/_cdp$/, ''); if (/_cdp$/.test(entry.geography_id) && nameOf[sib]) alias[`City:${entry.name.replace(/, NE$/, '')}`] = `City:${nameOf[sib]}`; }
  if (log.removed.some((x) => x.entry.geography_id === 'city_boys_town')) alias['City:Boys Town'] = 'City:Boys';
} catch { /* nothing retired yet */ }
const aliasSet = new Set(Object.keys(alias)); const siblings = new Set(Object.values(alias));
const rd = (p) => { const t = fs.readFileSync(p, 'utf8'); try { const j = JSON.parse(t.charCodeAt(0) === 0xfeff ? t.slice(1) : t); return Array.isArray(j) ? j : null; } catch { return null; } };
const key = (r, gid) => [gid, r.indicator_id ?? r.indicator, r.measure ?? '', r.race_group ?? r.raceth ?? '', r.year, r.period ?? ''].join('|');
const mapped = []; const sibKeys = new Set(); const pending = [];
for (const f of fs.readdirSync(DATA).filter((n) => /^geo_(indicators_|city).*\.json$/.test(n) && !/_suppressed|_unpublished/.test(n))) {
  const rows = rd(path.join(DATA, f)); if (!rows) continue;
  const perId = {};
  for (const r of rows) {
    const gid = r.geography_id ?? r.geo_id; if (typeof gid !== 'string') continue;
    if (aliasSet.has(gid)) { perId[gid] = (perId[gid] ?? 0) + 1; pending.push(key(r, alias[gid])); }
    else if (siblings.has(gid)) sibKeys.add(key(r, gid));
  }
  for (const [gid, n] of Object.entries(perId)) mapped.push({ file: f, from: gid, to: alias[gid], rows: n });
}
const seen = new Set(); let collisions = 0; const samples = [];
for (const k of pending) { if (sibKeys.has(k) || seen.has(k)) { collisions++; if (samples.length < 8) samples.push(k); } seen.add(k); }
const report = { generatedAt: new Date().toISOString(), aliases: alias, mappedPairs: mapped.length, mappedRows: mapped.reduce((n, m) => n + m.rows, 0), collisions, collisionSamples: samples, mapped };
fs.mkdirSync(path.join(ROOT, 'scripts', 'data-quality', 'reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'scripts', 'data-quality', 'reports', 'place-aliases.json'), JSON.stringify(report, null, 1));
// lib/place-alias.ts (stat-ui) imports lib/place-aliases.json statically; public/data/place_aliases.json is the same object (a test compares them). The twin rows themselves were also re-keyed by fix rules F304-F316.
if (!process.argv.includes('--check')) for (const f of [path.join(ROOT, 'lib', 'place-aliases.json'), path.join(DATA, 'place_aliases.json')]) fs.writeFileSync(f, JSON.stringify(alias, null, 1) + '\n');
console.log(`aliases ${Object.keys(alias).length}; mapped (file,id) pairs ${report.mappedPairs}; rows ${report.mappedRows}; collisions ${collisions}`);
process.exit(collisions ? 1 : 0);
