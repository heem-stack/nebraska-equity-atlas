#!/usr/bin/env node
/**
 * Builds public/data/data_manifest.json: for every WIRED row file -> {url, domain, bytes, rows, geoLevels (+row counts),
 * years, indicators[], races[]}. Lets a loader fetch only the files a geography/domain needs instead of all ~94
 * (~185 MB today). Pure derivation from the profile; regenerate with `npm run data:manifest`.
 *   node scripts/data-quality/build-manifest.mjs [--cached]
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, __dirname } from './lib.mjs';
import { analyze } from './analyze.mjs';

const cache = path.join(__dirname, 'reports', 'profile.json');
const report = process.argv.includes('--cached') && fs.existsSync(cache) ? JSON.parse(fs.readFileSync(cache, 'utf8')) : analyze();
const byFile = new Map();
for (const g of report.groups) {
  if (!g.wired || !g.nServed) continue;
  let e = byFile.get(g.file);
  if (!e) { e = { indicators: new Set(), geoLevels: {}, races: new Set(), yMin: 9999, yMax: 0 }; byFile.set(g.file, e); }
  e.indicators.add(g.ind);
  for (const [k, v] of Object.entries(g.geoLevels ?? {})) e.geoLevels[k] = (e.geoLevels[k] ?? 0) + v;
  for (const r of Object.keys(g.races ?? {})) e.races.add(r);
  if (Number.isFinite(g.yearMin)) e.yMin = Math.min(e.yMin, g.yearMin);
  if (Number.isFinite(g.yearMax)) e.yMax = Math.max(e.yMax, g.yearMax);
}
const files = [];
for (const f of report.files) {
  if (!f.rowFile || !f.wired) continue;
  if (!fs.existsSync(path.join(DATA_DIR, f.file))) continue; // a cached profile can name a file another session has since replaced or removed
  const e = byFile.get(f.file);
  files.push({
    url: f.url, domain: f.wiredDomain, bytes: fs.existsSync(path.join(DATA_DIR, f.file)) ? fs.statSync(path.join(DATA_DIR, f.file)).size : f.bytes,
    rows: f.stat?.served ?? f.rows, geoLevels: e?.geoLevels ?? {}, years: e && e.yMax ? [e.yMin, e.yMax] : null,
    races: e ? [...e.races].sort() : [], indicators: e ? [...e.indicators].sort() : [],
  });
}
files.sort((a, b) => a.url.localeCompare(b.url));
const doc = { schemaVersion: 1, generatedBy: 'scripts/data-quality/build-manifest.mjs', totalBytes: files.reduce((a, f) => a + f.bytes, 0), files };
// temp file + rename, retrying while Windows has the target locked (a truncating write fails with UNKNOWN there)
{
  const target = path.join(DATA_DIR, 'data_manifest.json'); const tmp = `${target}.${process.pid}.tmp`;
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(tmp, JSON.stringify(doc) + '\n'); fs.renameSync(tmp, target); break; }
    catch (e) { if (i >= 30 || !['EPERM', 'EBUSY', 'EACCES', 'UNKNOWN'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); }
  }
}
console.log(`data_manifest.json: ${files.length} wired files, ${(doc.totalBytes / 1e6).toFixed(1)} MB total, ${new Set(files.flatMap((f) => f.indicators)).size} indicators`);
