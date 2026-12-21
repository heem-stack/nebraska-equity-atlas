#!/usr/bin/env node
/** Generic supersession check for ANY (old id, new id) using the registry's file lists (place rows keyed by place_fips).
 *  node scripts/data-quality/supersession-pair.mjs <oldId> <newId> [--abs=1.5 | --rel=0.02]
 *  Prints per-level: oldCells, overlap, agree (within tolerance), oldOnly (cells the old id has that the new id lacks), samples of disagreement. */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, rowsOf, normRow } from './lib.mjs';
import { filesByIndicator } from './coverage-lib.mjs';
const [oldId, newId] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const arg = (n) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? Number(a.split('=')[1]) : null; };
const tol = arg('rel') != null ? { rel: arg('rel') } : { abs: arg('abs') ?? 1.5 };
const reg = readJson(path.join(DATA_DIR, 'indicator_registry.json')).json.indicators;
if (!reg[oldId] || !reg[newId]) { console.error('both ids must be registered'); process.exit(2); }
const key = (n, raw) => `${n.geo.level}:${n.geo.level === 'place' && raw.place_fips ? raw.place_fips : n.geo.id}|${n.year}|${n.race.race}`;
// registry `files` is empty for shard-served ids (their files are not in ALL_DATA_FILES): use the same discovery as the coverage matrix (registry + data_manifest + provider manifests)
const FILES = filesByIndicator().filesOf;
function cells(id) {
  const m = new Map();
  for (const f of new Set([...(reg[id].files ?? []), ...(FILES.get(id) ?? [])])) {
    const p = path.join(DATA_DIR, f); if (!fs.existsSync(p)) continue;
    for (const raw of rowsOf(readJson(p).json) ?? []) {
      if ((raw.indicator_id ?? raw.indicator) !== id) continue;
      const n = normRow(raw); if (n.value == null || n.suppressedFlag || !n.race?.race || n.year == null) continue;
      m.set(key(n, raw), n.value);
    }
  }
  return m;
}
const o = cells(oldId), nw = cells(newId);
const by = {};
for (const [k, v] of o) {
  const lvl = k.split(':')[0]; const e = (by[lvl] ??= { oldCells: 0, overlap: 0, agree: 0, oldOnly: 0, samples: [] });
  e.oldCells++;
  const nv = nw.get(k);
  if (nv === undefined) { e.oldOnly++; continue; }
  e.overlap++;
  const d = tol.rel ? Math.abs(v - nv) / Math.max(Math.abs(nv), 1) : Math.abs(v - nv);
  if (d <= (tol.rel ?? tol.abs)) e.agree++; else if (e.samples.length < 4) e.samples.push(`${k} old ${v} new ${nv}`);
}
console.log(JSON.stringify({ oldId, newId, oldCells: o.size, newCells: nw.size, tol, byLevel: by }, null, 1));
