#!/usr/bin/env node
/**
 * value-sanity-scan.mjs -- read-only: ids whose VALUES contradict their registered concept (the class of defect behind DEM002/DEM004/INF003).
 *   node scripts/data-quality/value-sanity-scan.mjs [--json out.json]
 * Checks over every served (non-suppressed, non-null) row of every geo_indicators_* file and canonical/legacy row file named by the registry:
 *   RANGE      a share-type id (percent_0_100 / proportion) with values below 0 or above 100 (1 for proportion); documented change measures (percent_change) excluded
 *   ALL_SHARE  a composition/share id whose all-groups row is not ~100 (race all-rows of share-of-total ids)
 *   FLAT       the same value for (almost) every race group in a geography-year (spread < 2% of the mean over >= 4 groups) in > 50% of >= 20 cells: the value does not depend on race
 * Output: counts by id and file with samples. validate.mjs does not run this (it is slow); owners/data-integrity run it before a release.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, rowsOf, normRow } from './lib.mjs';

const reg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators;
const out = { RANGE: {}, ALL_SHARE: {}, FLAT: {} };
const cells = new Map(); // id -> Map(cellKey -> values[])
for (const f of fs.readdirSync(DATA_DIR)) {
  if (!f.endsWith('.json') || !(/^geo_indicators_/.test(f) || /^canonical_/.test(f))) continue;
  let rows; try { rows = rowsOf(readJson(path.join(DATA_DIR, f)).json); } catch { continue; }
  if (!Array.isArray(rows)) continue;
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const n = normRow(raw);
    if (n.value === null || n.suppressedFlag) continue;
    const e = reg[n.ind]; if (!e) continue;
    const unit = e.measures?.[n.measure]?.unit ?? e.unit;
    const mt = e.measures?.[n.measure]?.measureType ?? e.measureType;
    const v = n.value;
    if (unit === 'percent_0_100' || unit === 'proportion') {
      const hi = unit === 'proportion' ? 1.0001 : 100.0001;
      if (v < 0 || v > hi) { const k = `${n.ind}|${f}`; const o = out.RANGE[k] ?? (out.RANGE[k] = { n: 0, sample: null }); o.n++; if (!o.sample) o.sample = `${n.race.race} ${n.year} ${n.geo.id} = ${v}`; }
      if (mt === 'composition' && n.race.race === 'all' && Math.abs(v - (unit === 'proportion' ? 1 : 100)) > 1.5) { const k = `${n.ind}|${f}`; const o = out.ALL_SHARE[k] ?? (out.ALL_SHARE[k] = { n: 0, sample: null }); o.n++; if (!o.sample) o.sample = `${n.geo.id} ${n.year} = ${v}`; }
      if (n.race.race && n.race.race !== 'all') {
        let m = cells.get(n.ind); if (!m) cells.set(n.ind, (m = new Map()));
        const ck = `${n.geo.level}:${n.geo.id}|${n.year}|${n.measure}`; let a = m.get(ck); if (!a) m.set(ck, (a = new Set())); a.add(`${n.race.race}=${v}`);
      }
    }
  }
}
for (const [id, m] of cells) {
  let total = 0, flat = 0, ex = null;
  for (const [ck, set] of m) {
    const vals = [...set].map((s) => Number(s.split('=')[1]));
    if (vals.length < 4) continue; total++;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length; if (!mean) continue;
    if ((Math.max(...vals) - Math.min(...vals)) / Math.abs(mean) < 0.02) { flat++; if (!ex) ex = `${ck} = ${mean.toFixed(4)}`; }
  }
  if (total >= 20 && flat / total > 0.5) out.FLAT[id] = { cells: total, flatCells: flat, example: ex };
}
const j = process.argv.indexOf('--json'); if (j > 0) fs.writeFileSync(process.argv[j + 1], JSON.stringify(out, null, 1));
console.log(JSON.stringify({ RANGE: Object.keys(out.RANGE).length, ALL_SHARE: Object.keys(out.ALL_SHARE).length, FLAT: Object.keys(out.FLAT).length }));
