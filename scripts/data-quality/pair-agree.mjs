#!/usr/bin/env node
/** pair-agree.mjs -- measure-aware comparison of (old:keeper) indicator pairs, to decide supersession from evidence. Read-only.
 *    node scripts/data-quality/pair-agree.mjs old:keeper [old:keeper ...] [--out=json]
 *  Key = level:geo|year|race|measure (place rows by place_fips when present; legacy name-keyed place rows mapped through names learned from pairs that carry both).
 *  Prints: oldCells, keeperCells, overlap, agree (|d|<=0.5 or 2%), scaled (x100), disagree, oldOnly, and by-level oldOnly counts. */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, rowsOf, normRow } from './lib.mjs';
import { filesByIndicator } from './coverage-lib.mjs';
const reg = readJson(path.join(DATA_DIR, 'indicator_registry.json')).json.indicators;
const FILES = filesByIndicator().filesOf;
const pairs = process.argv.slice(2).filter((a) => a.includes(':') && !a.startsWith('--')).map((a) => a.split(':'));
const noMeasure = process.argv.includes('--nomeasure'); // compare ignoring the measure name (the two ids spell the same measure differently)
const out = (process.argv.find((a) => a.startsWith('--out=')) ?? '').slice(6);
const names = new Map();
function cells(id) {
  const m = new Map();
  for (const f of new Set([...(reg[id].files ?? []), ...(FILES.get(id) ?? [])])) {
    const p = path.join(DATA_DIR, f); if (!fs.existsSync(p)) continue;
    for (const raw of rowsOf(readJson(p).json) ?? []) {
      if ((raw.indicator_id ?? raw.indicator) !== id) continue;
      const n = normRow(raw); if (n.value == null || n.suppressedFlag || !n.race?.race || n.year == null) continue;
      if (n.geo.level === 'place' && raw.place_fips) names.set(n.geo.id, raw.place_fips);
      m.set(`${n.geo.level}:${n.geo.level === 'place' && raw.place_fips ? raw.place_fips : n.geo.id}|${n.year}|${n.race.race}|${noMeasure ? '' : (n.measure ?? '')}`, { v: n.value, name: n.geo.level === 'place' ? n.geo.id : null });
    }
  }
  return m;
}
let ORIG = new Map();
const rekey = (m) => { const o = new Map(); ORIG = new Map(); for (const [k, c] of m) { let kk = k; if (c.name && k.split('|')[0] === `place:${c.name}` && names.has(c.name)) kk = `place:${names.get(c.name)}|${k.split('|').slice(1).join('|')}`; o.set(kk, c.v); ORIG.set(kk, k); } return o; };
const res = [];
for (const [oldId, newId] of pairs) {
  if (!reg[oldId] || !reg[newId]) { console.log(oldId, newId, 'NOT IN REGISTRY'); continue; }
  let A = cells(oldId), B = cells(newId); A = rekey(A); const ORIG_A = ORIG; B = rekey(B);
  const ok = (x, y) => Math.abs(x - y) <= 0.5 || Math.abs(x - y) <= 0.02 * Math.max(Math.abs(y), 1e-9);
  let overlap = 0, agree = 0, scaled = 0, bad = 0, oldOnly = 0; const lv = {}; const ex = []; const badKeys = [];
  for (const [k, v] of A) { const w = B.get(k); if (w === undefined) { oldOnly++; const l = k.split(':')[0]; lv[l] = (lv[l] ?? 0) + 1; continue; } overlap++; if (ok(v, w)) agree++; else if (ok(v * 100, w) || ok(v, w * 100)) scaled++; else { bad++; if (ex.length < 3) ex.push(`${k} ${v} vs ${w}`); badKeys.push(ORIG_A.get(k) ?? k); } }
  const r = { oldId, newId, oldCells: A.size, keeperCells: B.size, overlap, agree, scaled, disagree: bad, oldOnly, oldOnlyByLevel: lv, ex, ...(process.argv.includes('--dump-bad') ? { badKeys } : {}) };
  res.push(r); console.log(JSON.stringify(r));
}
if (out) fs.writeFileSync(out, JSON.stringify(res, null, 1));
