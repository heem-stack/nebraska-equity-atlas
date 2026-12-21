#!/usr/bin/env node
/** Same-label duplicate groups (visible, non-superseded registry ids that share domain + label): for every ordered pair, how many cells
 *  one carries that the other lacks and how often the shared cells agree. Read-only. Used to decide per group: supersede the narrower
 *  twin, or give the variants distinct labels.
 *    node scripts/data-quality/label-dup-groups.mjs [--out=<json>] [--only=<substring of label>]
 *  Cell key = level:geo|year|race (place rows keyed by place_fips when present, as supersession-pair.mjs). Tolerance: |d| <= 0.5 (percent points) or 2% relative. */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, rowsOf, normRow } from './lib.mjs';
import { filesByIndicator } from './coverage-lib.mjs';

const reg = readJson(path.join(DATA_DIR, 'indicator_registry.json')).json.indicators;
const FILES = filesByIndicator().filesOf;
const dumpBad = process.argv.includes('--dump-bad');
const out = (process.argv.find((a) => a.startsWith('--out=')) ?? '').slice(6);
const onlyList = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7).toLowerCase().split(',').filter(Boolean);
const key = (n, raw) => `${n.geo.level}:${n.geo.level === 'place' && raw.place_fips ? raw.place_fips : n.geo.id}|${n.year}|${n.race.race}`;

const groups = {};
for (const [id, e] of Object.entries(reg)) {
  if (e.hidden || e.supersededBy) continue;
  const k = `${e.domain}|${(e.label ?? '').toLowerCase().trim()}`;
  (groups[k] ??= []).push(id);
}
const dup = Object.entries(groups).filter(([k, v]) => v.length > 1 && (!onlyList.length || onlyList.some((o) => k.includes(o))));

const nameToFips = new Map(); // place 'City:Name' -> place_fips, learned from any row that carries both (pipeline rows do), so legacy name-keyed rows line up with them
function cells(id) {
  const m = new Map();
  let files = 0;
  for (const f of new Set([...(reg[id].files ?? []), ...(FILES.get(id) ?? [])])) {
    const p = path.join(DATA_DIR, f); if (!fs.existsSync(p)) continue; files++;
    for (const raw of rowsOf(readJson(p).json) ?? []) {
      if ((raw.indicator_id ?? raw.indicator) !== id) continue;
      const n = normRow(raw); if (n.value == null || n.suppressedFlag || !n.race?.race || n.year == null) continue;
      if (n.geo.level === 'place' && raw.place_fips) nameToFips.set(n.geo.id, raw.place_fips);
      m.set(key(n, raw), { v: n.value, name: n.geo.level === 'place' ? n.geo.id : null });
    }
  }
  // re-key name-only place cells once the names are known
  const out = new Map(); const orig = new Map();
  for (const [k, c] of m) {
    let kk = k;
    if (c.name && k.startsWith('place:') && k.split('|')[0].slice(6) === c.name && nameToFips.has(c.name)) kk = `place:${nameToFips.get(c.name)}|${k.split('|').slice(1).join('|')}`;
    out.set(kk, c.v); orig.set(kk, k);
  }
  return { m: out, files, orig };
}
const result = [];
for (const [k, ids] of dup) {
  const C = {}; for (const id of ids) C[id] = cells(id);
  for (const id of ids) C[id] = cells(id); // second pass: name->fips map is now complete for the group
  const pairs = [];
  for (const a of ids) for (const b of ids) {
    if (a === b) continue;
    let overlap = 0, agree = 0, scaled = 0, aOnly = 0; const samples = []; const bad = [];
    for (const [kk, v] of C[a].m) {
      const w = C[b].m.get(kk);
      if (w === undefined) { aOnly++; continue; }
      overlap++;
      const ok = (x, y) => Math.abs(x - y) <= 0.5 || Math.abs(x - y) <= 0.02 * Math.max(Math.abs(y), 1e-9);
      if (ok(v, w)) agree++; else if (ok(v * 100, w) || ok(v, w * 100)) { scaled++; } else { if (samples.length < 2) samples.push(`${kk} ${v} vs ${w}`); bad.push([C[a].orig.get(kk) ?? kk, v, w, kk]); }
    }
    pairs.push({ a, b, aCells: C[a].m.size, overlap, agree, scaled, aOnly, samples, ...(dumpBad ? { bad } : {}) });
  }
  const info = ids.map((id) => ({ id, cells: C[id].m.size, vintage: reg[id].vintage ?? '', source: (reg[id].source ?? '').slice(0, 40), unit: reg[id].unit }));
  result.push({ group: k, info, pairs });
  console.log(`${k}: ${ids.map((i) => `${i}(${C[i].m.size})`).join(', ')}`);
  for (const p of pairs) if (p.aCells && p.a < p.b) console.log(`   ${p.a} vs ${p.b}: a=${p.aCells} overlap=${p.overlap} agree=${p.agree} scaled=${p.scaled} aOnly=${p.aOnly}${p.samples.length ? '  e.g. ' + p.samples[0] : ''}`);
}
if (out) fs.writeFileSync(out, JSON.stringify(result, null, 1));
