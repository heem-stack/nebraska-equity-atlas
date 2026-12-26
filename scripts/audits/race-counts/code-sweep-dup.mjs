#!/usr/bin/env node
// Full (not sampled) duplicate-series check for the files that carry a flagged race code/label: for every pair of race tuples (code|group|label) inside one file, over ALL cells
// keyed by (indicator, geography, year, measure, sex), how many cells have the SAME non-zero value? A "group" whose values equal another group's is a wrong code.
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { OUT } from './lib/engine.mjs';
const A = JSON.parse(fs.readFileSync(path.join(OUT, 'code-sweep-analysis.json'), 'utf8'));
const idx = JSON.parse(fs.readFileSync('public/data/geo_shards/index.json', 'utf8')); const served = new Set(idx.sources);
const files = [...new Set(A.rows.filter((r) => r.flags.some((f) => !/merges|race_group=(Black|White|Asian|AIAN|NHPI|Multiracial|Hispanic|Total|total)/.test(f))).map((r) => r.file))];
const res = [];
for (const f of files) {
  const p = path.join('public/data', f); if (fs.statSync(p).size > 120e6) continue;
  let rows; try { rows = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { continue; } if (!Array.isArray(rows)) continue;
  const cells = new Map();
  for (const r of rows) { if (typeof r.value !== 'number' || r.suppressed === true) continue; const tup = `${r.raceth ?? ''}|${r.race_group ?? ''}|${r.raceth_label ?? r.race_name ?? ''}`; const ck = [r.indicator_id ?? r.indicator, r.geography_id ?? r.geo_code_long, r.year, r.measure ?? '', r.sex ?? ''].join('~'); let o = cells.get(ck); if (!o) cells.set(ck, (o = {})); o[tup] = r.value; }
  const pair = {};
  for (const o of cells.values()) { const ks = Object.keys(o); for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) { const key = [ks[i], ks[j]].sort().join(' || '); const e = (pair[key] ??= { n: 0, same: 0, nz: 0 }); e.n++; if (o[ks[i]] === o[ks[j]]) { e.same++; if (o[ks[i]] !== 0) e.nz++; } } }
  for (const [k, e] of Object.entries(pair)) if (e.n >= 2 && e.nz / e.n >= 0.6) res.push({ file: f, served: served.has(f), pair: k, cells_compared: e.n, identical_nonzero: e.nz });
}
fs.writeFileSync(path.join(OUT, 'code-sweep-dup.json'), JSON.stringify(res, null, 1));
for (const r of res) console.log((r.served ? 'SERVED ' : 'not-in-shards ') + r.file + ' :: ' + r.pair + ' :: ' + r.identical_nonzero + '/' + r.cells_compared);
console.log('files checked', files.length);
