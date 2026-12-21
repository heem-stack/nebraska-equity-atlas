#!/usr/bin/env node
/**
 * value-twins.mjs -- find indicator ids that carry the SAME numbers under different ids/labels (twins that LABEL_DUP and the row-level
 * duplicate check cannot see: e.g. 'Neighborhood poverty' vs 'Residents in high-poverty neighborhoods').
 *   node scripts/data-quality/value-twins.mjs [--json out.json] [--min=0.9]
 * Method: for every served (non-null, non-suppressed, non-trivial) row of every geo_indicators_* file, hash `level|geo|year|race|value(3 dp)`;
 * keep a 1-in-8 sample of those hashes per id; two ids are twins when >= MIN (default 0.9) of the smaller id's sampled cells appear in the other
 * (and >= 20 shared). Read-only; ~1-2 min. validate.mjs runs it and reports each pair as VALUE_TWIN (warn) -- retire the redundant id via the
 * registry (`supersededBy`) after `supersession-pair.mjs` shows its cells are covered.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, rowsOf, normRow } from './lib.mjs';

function hash53(str) {
  let h1 = 0x811c9dc5 | 0, h2 = 0x01000193 ^ 0x9747b28c;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 0x01000193); h2 = Math.imul(h2 ^ c, 0x85ebca6b) ^ (h2 >>> 13); }
  return (h1 >>> 0) * 2097152 + ((h2 >>> 0) & 0x1fffff);
}
const MIN = Number((process.argv.find((a) => a.startsWith('--min=')) ?? '--min=0.9').split('=')[1]);
export function findTwins() {
  const perId = new Map(); // id -> Set(hash)
  for (const f of fs.readdirSync(DATA_DIR)) {
    if (!f.endsWith('.json') || !/^geo_indicators_/.test(f)) continue;
    let rows; try { rows = rowsOf(readJson(path.join(DATA_DIR, f)).json); } catch { continue; }
    if (!Array.isArray(rows)) continue;
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue;
      const n = normRow(raw);
      if (n.value === null || n.suppressedFlag || n.value === 0 || n.value === 1 || n.value === 100 || !n.race?.race || n.year == null) continue;
      const gid = n.geo.level === 'place' && raw.place_fips ? raw.place_fips : n.geo.id;
      const h = hash53(`${n.geo.level}|${gid}|${n.year}|${n.race.race}|${Math.round(n.value * 1000)}`);
      if (h % 8 !== 0) continue;
      let s = perId.get(n.ind); if (!s) perId.set(n.ind, (s = new Set())); s.add(h);
    }
  }
  const inv = new Map();
  for (const [id, s] of perId) { if (s.size < 20) continue; for (const h of s) { let a = inv.get(h); if (!a) inv.set(h, (a = [])); if (a.length < 12) a.push(id); } }
  const pair = new Map();
  for (const ids of inv.values()) for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { const k = ids[i] < ids[j] ? `${ids[i]}\u0001${ids[j]}` : `${ids[j]}\u0001${ids[i]}`; pair.set(k, (pair.get(k) ?? 0) + 1); }
  const out = [];
  for (const [k, shared] of pair) {
    const [a, b] = k.split('\u0001'); const na = perId.get(a).size, nb = perId.get(b).size; const frac = shared / Math.min(na, nb);
    if (shared >= 20 && frac >= MIN) out.push({ a, b, shared, fractionOfSmaller: +frac.toFixed(3), sampledA: na, sampledB: nb });
  }
  return out.sort((x, y) => y.shared - x.shared);
}
if (import.meta.url === new URL(process.argv[1], 'file://').href || process.argv[1]?.endsWith('value-twins.mjs')) {
  const t = findTwins();
  const j = process.argv.indexOf('--json'); if (j > 0) fs.writeFileSync(process.argv[j + 1], JSON.stringify(t, null, 1));
  console.log(JSON.stringify({ twinPairs: t.length, top: t.slice(0, 15) }, null, 1));
}
