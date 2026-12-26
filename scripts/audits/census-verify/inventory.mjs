#!/usr/bin/env node
/**
 * census-verify / inventory.mjs
 * Scans every public/data/geo_indicators_*.json raw source file and builds, per (file, indicator_id), a
 * provenance inventory: geography levels, years, race codes, source strings, whether numerator/denominator/moe
 * are carried, value ranges and sentinel leaks. Output is written under the scratch dir (never into public/data).
 *
 *   node scripts/audits/census-verify/inventory.mjs [--out=<file>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const SCRATCH = process.env.CENSUS_VERIFY_SCRATCH || 'C:/Users/meeha/gate-scratch/stat-verify/stat-census';
const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const OUT = arg('out', path.join(SCRATCH, 'inventory.json'));

export const SENTINELS = new Set([-666666666, -555555555, -333333333, -222222222, -999999999, -888888888, -777777777]);

const pick = (r, ...ks) => { for (const k of ks) if (r[k] !== undefined && r[k] !== null) return r[k]; return undefined; };

function rowsOf(j) {
  if (Array.isArray(j)) return j;
  if (j && typeof j === 'object') for (const k of Object.keys(j)) if (Array.isArray(j[k])) return j[k];
  return [];
}

const inv = {};
const files = fs.readdirSync(DATA).filter((f) => /^geo_indicators_.*\.json$/.test(f)).sort();
let nRows = 0;
for (const f of files) {
  let txt = fs.readFileSync(path.join(DATA, f), 'utf8');
  if (txt.charCodeAt(0) === 0xfeff) txt = txt.slice(1);
  let rows;
  try { rows = rowsOf(JSON.parse(txt)); } catch (e) { inv[`${f}::PARSE_ERROR`] = { file: f, error: String(e.message).slice(0, 100) }; continue; }
  for (const r of rows) {
    nRows++;
    const id = pick(r, 'indicator_id', 'measure', 'indicator') ?? '?';
    const key = `${f}::${id}`;
    const e = (inv[key] ??= { file: f, indicator_id: id, n: 0, levels: {}, years: {}, races: {}, sources: {}, withNum: 0, withDen: 0, withMoe: 0, suppressed: 0, nullVal: 0, sentinel: 0, min: Infinity, max: -Infinity, units: {}, vintages: {}, pulledBy: {} });
    e.n++;
    const lvl = pick(r, 'geography_level', 'geo_type', 'geo_level', 'level') ?? '?';
    e.levels[lvl] = (e.levels[lvl] || 0) + 1;
    const y = pick(r, 'year', 'period_end', 'vintage_year');
    if (y !== undefined) e.years[y] = (e.years[y] || 0) + 1;
    const race = pick(r, 'race_group', 'raceth', 'race', 'raceth_label') ?? '?';
    e.races[race] = (e.races[race] || 0) + 1;
    const src = pick(r, 'source', 'dataset', 'table');
    if (src !== undefined) { const s = String(src).slice(0, 80); e.sources[s] = (e.sources[s] || 0) + 1; }
    const u = pick(r, 'unit', 'measure_unit'); if (u !== undefined) e.units[u] = (e.units[u] || 0) + 1;
    const vg = pick(r, 'vintage', 'period'); if (vg !== undefined) { const s = String(vg); e.vintages[s] = (e.vintages[s] || 0) + 1; }
    if (r.pulled_by) e.pulledBy[r.pulled_by] = (e.pulledBy[r.pulled_by] || 0) + 1;
    if (r.numerator !== undefined && r.numerator !== null) e.withNum++;
    if (r.denominator !== undefined && r.denominator !== null) e.withDen++;
    if (r.moe !== undefined && r.moe !== null) e.withMoe++;
    if (r.suppressed) e.suppressed++;
    const v = r.value;
    if (v === null || v === undefined) e.nullVal++;
    else if (typeof v === 'number') {
      if (SENTINELS.has(v) || v <= -100000000) e.sentinel++;
      else { if (v < e.min) e.min = v; if (v > e.max) e.max = v; }
    }
  }
}
for (const e of Object.values(inv)) { if (e.min === Infinity) { e.min = null; e.max = null; } }
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), files: files.length, rows: nRows, series: Object.values(inv) }));
console.log(`inventoried ${files.length} files, ${nRows} rows, ${Object.keys(inv).length} (file,indicator) series -> ${OUT}`);
