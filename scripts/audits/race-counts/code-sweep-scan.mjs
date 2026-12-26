#!/usr/bin/env node
/**
 * topic-race-counts / code-sweep-scan.mjs  (LIGHT: sampled windows per raw file, no JSON parse of whole files)
 * For every public/data/geo_indicators_*.json (+ canonical_*.json) tally the race fields the engine reads: raceth (legacy numeric code), race_group, raceth_label / race_name,
 * and keep up to MAXCELLS cells keyed by (indicator, geography, year, measure) -> {raceKey: value} so a code whose values equal another group's can be found.
 * Output: <scratch>/out/code-sweep-tuples.json
 */
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { OUT } from './lib/engine.mjs';
const DATA = 'public/data';
const WIN = 512 * 1024, NWIN = 8;
const files = fs.readdirSync(DATA).filter((f) => /^(geo_indicators_.*|canonical_.*)\.json$/.test(f)).sort();
const tuples = {}; // file -> { 'code|group|label': n }
const cells = {};  // file -> Map(cellKey -> {raceKey: value})
const fld = (s, k) => { const m = s.match(new RegExp('"' + k + '"\\s*:\\s*("([^"\\\\]*)"|-?[0-9.eE+-]+|null|true|false)')); return m ? (m[2] !== undefined ? m[2] : m[1]) : undefined; };
const t0 = Date.now(); let bytes = 0;
const fd0 = (p) => fs.openSync(p, 'r');
for (const f of files) {
  const p = path.join(DATA, f); const size = fs.statSync(p).size; if (size < 10) continue;
  const fd = fd0(p); const chunks = [];
  if (size <= WIN * NWIN) { chunks.push(fs.readFileSync(p, 'utf8')); bytes += size; }
  else for (let i = 0; i < NWIN; i++) { const pos = Math.floor((size - WIN) * i / (NWIN - 1)); const b = Buffer.alloc(WIN); fs.readSync(fd, b, 0, WIN, pos); chunks.push(b.toString('utf8')); bytes += WIN; }
  fs.closeSync(fd);
  const T = (tuples[f] = {}); const C = (cells[f] = new Map());
  for (const txt of chunks) for (const seg of txt.split('},{')) {
    const code = fld(seg, 'raceth'), grp = fld(seg, 'race_group'), lab = fld(seg, 'raceth_label') ?? fld(seg, 'race_name') ?? fld(seg, 'race');
    if (code === undefined && grp === undefined && lab === undefined) continue;
    const k = `${code ?? ''}|${grp ?? ''}|${lab ?? ''}`; T[k] = (T[k] || 0) + 1;
    if (C.size < 60000) { const v = fld(seg, 'value'); if (v === undefined || v === 'null') continue; const ck = [fld(seg, 'indicator_id') ?? fld(seg, 'indicator'), fld(seg, 'geography_id') ?? fld(seg, 'geo_code_long'), fld(seg, 'year'), fld(seg, 'measure'), fld(seg, 'sex') ?? ''].join('~'); let o = C.get(ck); if (!o) C.set(ck, (o = {})); o[k] = Number(v); }
  }
}
// pairwise duplicate-series detection
const dup = [];
for (const [f, C] of Object.entries(cells)) {
  const pair = {};
  for (const o of C.values()) { const ks = Object.keys(o); for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) { const key = ks[i] + ' || ' + ks[j]; const e = (pair[key] ??= { n: 0, same: 0, nonzero_same: 0 }); e.n++; if (o[ks[i]] === o[ks[j]]) { e.same++; if (o[ks[i]] !== 0) e.nonzero_same++; } } }
  for (const [k, e] of Object.entries(pair)) if (e.n >= 20 && e.nonzero_same / e.n >= 0.5) dup.push({ file: f, pair: k, ...e });
}
fs.writeFileSync(path.join(OUT, 'code-sweep-tuples.json'), JSON.stringify({ tuples, dup }, null, 1));
console.log(JSON.stringify({ files: files.length, MB_read: Math.round(bytes / 1048576), seconds: Math.round((Date.now() - t0) / 1000), files_with_race_fields: Object.values(tuples).filter((t) => Object.keys(t).length).length, duplicate_series_pairs: dup.length }));
