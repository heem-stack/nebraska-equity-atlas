#!/usr/bin/env node
/**
 * geo-coverage.mjs -- per indicator x geography level coverage, computed from the SHARDS (what the
 * site can actually serve): share of geographies at that level having >=1 published (non-suppressed)
 * value, and share having a published Black value.
 *
 *   node scripts/data-pull/wiring/geo-coverage.mjs [--out scripts/data-pull/reports/geo-coverage.json]
 *
 * Universe per level: county 93, zcta 586 current, place 593 (Census places in geo_place_bridge.json),
 * tract = every tract id present in geo_crosswalk.json. Reports the indicators whose coverage at a level
 * they publish at is below 100% so the domain sessions can close or document each gap.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const SH = path.join(DATA, 'geo_shards');
const argv = process.argv.slice(2);
const outPath = path.resolve(ROOT, argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : 'scripts/data-pull/reports/geo-coverage.json');
const rd = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));

const universe = {
  county: 93,
  zcta: rd('geo_zip_crosswalk.json').zips.filter((z) => z.status === 'zcta_current').length,
  place: rd('geo_place_bridge.json').length,
  tract: rd('geo_crosswalk.json').filter((r) => r.geography_type === 'tract').length,
};
const cov = {}; // level -> id -> {geos:Set, black:Set, label, domain, unit}
for (const level of ['county', 'zcta', 'place', 'tract']) {
  const c = (cov[level] = {});
  for (const f of fs.readdirSync(path.join(SH, level))) {
    const s = JSON.parse(fs.readFileSync(path.join(SH, level, f), 'utf8'));
    const geo = f.replace(/\.json$/, '').replace(/^(\d{5}|\d{11})\.[a-z_]+$/, '$1'); // a part file (county/31055.economy.json) belongs to its geography
    for (const [i, ri, , v, sp] of s.rows) {
      if (v === null || sp) continue;
      const [id, label, domain, unit] = s.ind[i];
      const e = (c[id] ??= { geos: new Set(), black: new Set(), label, domain, unit });
      e.geos.add(geo);
      if (s.race[ri][0] === 'black') e.black.add(geo);
    }
  }
}
const report = { generatedAt: new Date().toISOString(), universe, levels: {} };
for (const [level, ids] of Object.entries(cov)) {
  const N = universe[level];
  const rows = Object.entries(ids).map(([id, e]) => ({ id, label: e.label, domain: e.domain, unit: e.unit, geos: e.geos.size, share: +(Math.min(1, e.geos.size / N)).toFixed(3), blackGeos: e.black.size, blackShare: +(Math.min(1, e.black.size / N)).toFixed(3) }));
  rows.sort((a, b) => a.share - b.share);
  report.levels[level] = { universe: N, indicators: rows.length, medianShare: rows[Math.floor(rows.length / 2)]?.share, below50: rows.filter((r) => r.share < 0.5).length, full: rows.filter((r) => r.share >= 0.999).length, lowest: rows.slice(0, 25) };
}
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 1));
for (const [l, v] of Object.entries(report.levels)) console.log(`${l.padEnd(7)} universe ${String(v.universe).padStart(4)}  indicators ${String(v.indicators).padStart(4)}  median coverage ${v.medianShare}  <50%: ${v.below50}  ~100%: ${v.full}`);
console.log('wrote ' + path.relative(ROOT, outPath));
