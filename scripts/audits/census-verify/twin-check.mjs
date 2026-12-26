#!/usr/bin/env node
/**
 * census-verify / twin-check.mjs - verify the re-keying of twin place ids (stat-census-3; stat-datawriter fixes F304-F316 + retire-twin-places.mjs).
 *
 * 29 place ids existed twice (e.g. city_archer_cdp "Archer CDP" next to city_archer "Archer"; Boys Town as city_boys_town next to the truncated city_boys).
 * The legacy rows of the twin id were re-keyed onto the sibling. This check proves that NO VALUE CHANGED by the re-keying and that the sibling still
 * reconciles with api.census.gov:
 *   A. twin -> sibling: every row of the twin's PRE-FIX shard (git HEAD) must be present in the sibling's CURRENT shard with the same value / suppression;
 *      rows whose key already existed on the sibling are COLLISIONS and are compared to the sibling's pre-fix value as well.
 *   B. sibling -> sibling: rows that the sibling already had at HEAD must be unchanged now (differences are listed by indicator: they are either other
 *      fixes of the same release or a re-key side effect and are reported, never hidden).
 *   C. the twin ids are gone from the shard tree and from geo_crosswalk.json; each sibling is in the crosswalk and in geo_place_bridge.json.
 *   D. (with --api) every ACS-verifiable value on the sibling (ids with a spec) is re-checked against api.census.gov by the normal harness run
 *      (run.mjs --levels=place) - this script prints the ids list to pass as --ids.
 *   node scripts/audits/census-verify/twin-check.mjs [--base=HEAD]
 * Output: <scratch>/out/twin-check/twin-check.json (+ csv of every difference).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, SCRATCH } from './lib/census-client.mjs';
import { readShard, decodeShardRows } from './lib/served.mjs';
const BASE = (process.argv.find((a) => a.startsWith('--base=')) || '--base=HEAD').slice(7);
const OUT = path.join(SCRATCH, 'out', 'twin-check'); fs.mkdirSync(OUT, { recursive: true });
const retired = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'data-quality', 'reports', 'twin-places-retired.json'), 'utf8'));
const twins = retired.removed.map((x) => x.entry.geography_id);
const sibOf = (t) => (t === 'city_boys_town' ? 'city_boys' : t.replace(/_cdp$/, ''));

function toMap(gid, decoded) {
  const m = new Map();
  for (const r of decoded) m.set(`${r.id}|${r.race}|${r.year}|${r.meas}`, { value: r.value, s: r.s, why: r.why, moe: r.moe, ind: r.id, src: r.src, gid });
  return { gid, rows: m };
}
// PRE-FIX side: git HEAD has unsplit shards (no parts)
function decodeShard(txt) { const sh = JSON.parse(txt); return toMap(sh.gid, decodeShardRows(sh)); }
const headShard = (id) => { try { return decodeShard(execFileSync('git', ['show', `${BASE}:public/data/geo_shards/place/${id}.json`], { cwd: ROOT, maxBuffer: 1 << 28 }).toString('utf8')); } catch { return null; } };
const nowShard = (id) => { if (!fs.existsSync(path.join(ROOT, 'public', 'data', 'geo_shards', 'place', `${id}.json`))) return null; const sh = readShard('place', id); return toMap(sh.gid, sh.rows); };   // core + parts
const same = (a, b) => a.value === b.value && (a.s === 0) === (b.s === 0) && (a.why || null) === (b.why || null);

const crosswalk = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8'));
const cwIds = new Set(crosswalk.map((e) => e.geography_id));
const bridge = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
const bridgeIds = new Set(bridge.map((b) => b.crosswalk_id));

const res = { base: BASE, pairs: [], totals: { pairs: 0, twinRows: 0, carriedSame: 0, carriedChanged: 0, collisionSame: 0, collisionConflict: 0, missingOnSibling: 0, siblingRowsHead: 0, siblingUnchanged: 0, siblingChanged: 0, siblingRemoved: 0, twinStillInTree: 0, twinStillInCrosswalk: 0, siblingNotInCrosswalk: 0, siblingNotInBridge: 0 } };
const diffs = [];
const T = res.totals;
const siblingIds = new Set();
for (const twin of twins) {
  const sib = sibOf(twin); siblingIds.add(sib);
  const tHead = headShard(twin), sHead = headShard(sib), sNow = nowShard(sib), tNow = nowShard(twin);
  const p = { twin, sibling: sib, twinRowsHead: tHead ? tHead.rows.size : 0, siblingRowsHead: sHead ? sHead.rows.size : 0, siblingRowsNow: sNow ? sNow.rows.size : 0, twinShardNow: !!tNow, carried: 0, carriedChanged: 0, collisions: 0, collisionConflict: 0, missing: 0, siblingChanged: 0, siblingRemoved: 0, changedIds: {} };
  T.pairs++;
  if (tNow) T.twinStillInTree++;
  if (cwIds.has(twin)) T.twinStillInCrosswalk++;
  if (!cwIds.has(sib)) T.siblingNotInCrosswalk++;
  if (!bridgeIds.has(sib)) T.siblingNotInBridge++;
  if (tHead && sNow) {
    for (const [k, v] of tHead.rows) {
      T.twinRows++;
      const now = sNow.rows.get(k);
      const was = sHead && sHead.rows.get(k);
      if (!now) { p.missing++; T.missingOnSibling++; diffs.push({ pair: `${twin}->${sib}`, kind: 'twin_row_missing_on_sibling', key: k, twinValue: v.value, siblingValue: '' }); continue; }
      if (was) {   // collision: the sibling already had the key
        p.collisions++;
        if (same(now, was)) T.collisionSame++; else { T.collisionConflict++; p.collisionConflict++; diffs.push({ pair: `${twin}->${sib}`, kind: 'collision_sibling_value_changed', key: k, twinValue: v.value, siblingValue: now.value, siblingHeadValue: was.value }); }
        if (!same(v, was)) diffs.push({ pair: `${twin}->${sib}`, kind: 'collision_twin_value_differs_from_sibling', key: k, twinValue: v.value, siblingValue: was.value, kept: now.value });
        continue;
      }
      if (same(v, now)) { p.carried++; T.carriedSame++; } else { p.carriedChanged++; T.carriedChanged++; diffs.push({ pair: `${twin}->${sib}`, kind: 'carried_value_changed', key: k, twinValue: v.value, siblingValue: now.value }); }
    }
  }
  if (sHead && sNow) {
    for (const [k, v] of sHead.rows) {
      T.siblingRowsHead++;
      const now = sNow.rows.get(k);
      if (!now) { p.siblingRemoved++; T.siblingRemoved++; p.changedIds[v.ind] = (p.changedIds[v.ind] || 0) + 1; continue; }
      if (same(v, now)) T.siblingUnchanged++; else { p.siblingChanged++; T.siblingChanged++; p.changedIds[v.ind] = (p.changedIds[v.ind] || 0) + 1; diffs.push({ pair: `${twin}->${sib}`, kind: 'sibling_value_changed_since_head', key: k, twinValue: '', siblingValue: now.value, siblingHeadValue: v.value }); }
    }
  }
  res.pairs.push(p);
}
res.siblings = [...siblingIds];
fs.writeFileSync(path.join(OUT, 'twin-check.json'), JSON.stringify(res, null, 1));
fs.writeFileSync(path.join(OUT, 'twin-check-diffs.csv'), ['pair,kind,key,twinValue,siblingValue,siblingHeadValue', ...diffs.map((d) => [d.pair, d.kind, `"${d.key}"`, d.twinValue, d.siblingValue, d.siblingHeadValue ?? ''].join(','))].join('\n') + '\n');
console.log(JSON.stringify(T));
const byKind = {}; for (const d of diffs) byKind[d.kind] = (byKind[d.kind] || 0) + 1; console.log('diff kinds', JSON.stringify(byKind));
const ids = {}; for (const p of res.pairs) for (const [i, n] of Object.entries(p.changedIds)) ids[i] = (ids[i] || 0) + n; console.log('sibling changed/removed by indicator (top 15)', JSON.stringify(Object.entries(ids).sort((a, b) => b[1] - a[1]).slice(0, 15)));
