#!/usr/bin/env node
/**
 * verify-county-parts-equality.mjs -- before/after row-count equality per county when county parts are enabled.
 *   node scripts/data-pull/wiring/verify-county-parts-equality.mjs --snapshot <dir>   copy the CURRENT county/<fips>.json (unsplit) of every county to <dir>
 *   node scripts/data-pull/wiring/verify-county-parts-equality.mjs --compare  <dir>   after the rebuild: core + parts of every county == the snapshot (multiset of cells), exit 1 on any difference
 * A cell = indicator id, race, year, value, suppression reason, measure, extras (moe, period, quality_flag ...); the part files re-index their lookup tables, so cells are compared decoded.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SH = path.join(ROOT, 'public', 'data', 'geo_shards');
const [mode, dir] = process.argv.slice(2);
if (!dir || !['--snapshot', '--compare'].includes(mode)) { console.error('usage: --snapshot|--compare <dir>'); process.exit(2); }
const cell = (s, r) => JSON.stringify([s.ind[r[0]][0], s.race[r[1]][0], r[2], r[3], r[4] > 1 ? s.why[r[4] - 2] : r[4], s.meas[r[5]], r[6] ?? null]);
const counties = fs.readdirSync(path.join(SH, 'county')).filter((f) => /^\d{5}\.json$/.test(f)).map((f) => f.replace('.json', ''));
if (mode === '--snapshot') { fs.mkdirSync(dir, { recursive: true }); for (const c of counties) fs.copyFileSync(path.join(SH, 'county', `${c}.json`), path.join(dir, `${c}.json`)); console.log(`snapshot of ${counties.length} counties -> ${dir}`); process.exit(0); }
let manifest = null; try { manifest = JSON.parse(fs.readFileSync(path.join(SH, 'county-parts.json'), 'utf8')); } catch { /* not split */ }
let bad = 0, split = 0;
for (const c of counties) {
  const before = JSON.parse(fs.readFileSync(path.join(dir, `${c}.json`), 'utf8'));
  const files = [`county/${c}.json`, ...(manifest?.parts ?? []).filter((p) => !p.ids || p.ids.includes(c)).map((p) => (p.file ? p.file.replace('{id}', c) : `county/${c}.${p.key}.json`))];
  if (files.length > 1) split++;
  const a = before.rows.map((r) => cell(before, r)).sort(); const b = [];
  for (const f of files) { const s = JSON.parse(fs.readFileSync(path.join(SH, f), 'utf8')); for (const r of s.rows) b.push(cell(s, r)); }
  b.sort();
  if (a.length !== b.length || a.some((x, i) => x !== b[i])) { bad++; console.error(`MISMATCH county ${c}: before ${a.length} cells, after ${b.length}`); }
}
console.log(`${counties.length} counties compared, ${split} split into parts, ${bad} mismatches`);
process.exit(bad ? 1 : 0);
