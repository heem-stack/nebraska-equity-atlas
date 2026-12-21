#!/usr/bin/env node
/**
 * f97-scan.mjs -- read-only census of rule F97 / ZERO_PCT_HIGH_MOE over EVERY row file in public/data (legacy and registered).
 *   node scripts/data-quality/f97-scan.mjs [--json out.json]
 * Counts rows that fix F97 would flag (percent-type exactly 0, MOE > STATS.ZERO_PCT_MAX_MOE_PTS points, not already suppressed),
 * by indicator id x geography level, plus the touched-file list and a few examples. Writes nothing in public/data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, rowsOf, normRow } from './lib.mjs';
import { zeroPctHighMoe, STATS } from './standard.mjs';

const REG = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators;
const unitOf = (id, measure) => { const e = REG[id]; return e ? (e.measures?.[measure]?.unit ?? e.unit) : undefined; };
const byIdLevel = {}, byFile = {}, examples = [];
let total = 0, filesScanned = 0, zeros = 0, pctRowsWithMoe = 0;
for (const f of fs.readdirSync(DATA_DIR)) {
  if (!f.endsWith('.json') || !/^geo_indicators_/.test(f)) continue;
  let rows; try { rows = rowsOf(readJson(path.join(DATA_DIR, f)).json); } catch { continue; }
  if (!Array.isArray(rows)) continue;
  filesScanned++;
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object' || raw.suppressed === true || raw.suppressed === 1) continue;
    const n = normRow(raw);
    if (n.value === null) continue;
    const unit = unitOf(n.ind, n.measure);
    if (n.moe !== undefined && (unit === 'percent_0_100' || unit === 'proportion')) pctRowsWithMoe++;
    if (n.value === 0 && n.moe !== undefined && (unit === 'percent_0_100' || unit === 'proportion')) zeros++;
    if (!zeroPctHighMoe(n.value, n.moe, unit)) continue;
    total++;
    const k = `${n.ind}|${n.geo.level}`; byIdLevel[k] = (byIdLevel[k] ?? 0) + 1; byFile[f] = (byFile[f] ?? 0) + 1;
    if (examples.length < 400 && ((n.geo.level === 'zcta' && String(n.geo.id) === '68801') || examples.length < 5)) examples.push({ file: f, ind: n.ind, geo: n.geo.id, level: n.geo.level, race: n.race.race, year: n.year, moe: n.moe, value: n.value });
  }
}
const out = { threshold: STATS.ZERO_PCT_MAX_MOE_PTS, filesScanned, pctRowsWithMoe, zerosWithMoe: zeros, flips: total, filesTouched: Object.keys(byFile).length, byIdLevel, byFile, examples: examples.slice(0, 40) };
const j = process.argv.indexOf('--json'); if (j > 0) fs.writeFileSync(process.argv[j + 1], JSON.stringify(out, null, 1));
console.log(JSON.stringify({ threshold: out.threshold, filesScanned, pctRowsWithMoe, zerosWithMoe: zeros, flips: total, filesTouched: out.filesTouched }));
