/**
 * state-parts.mjs -- stat-datawriter: splits Nebraska's state shard (state/31.json) into a core + domain "parts" so one page never
 * has to load more than the 400 KB gzip shard budget (integration-runbook.md section 7).
 *
 *   scripts/data-pull/wiring/state-parts.json  { "v": 1, "parts": [ { "key": "health", "domains": ["health"] }, ... ] }   (absent = no split)
 *   geo_shards/state/31.json                   core: every domain no part claims
 *   geo_shards/state/31.<key>.json             part (shard.id '31.<key>', gid '31', level 'state'); same v1 codec, pruned lookup tables
 *   geo_shards/state-parts.json                { v: 1, core: '31', parts: [{ key, file: 'state/31.<key>.json', domains, rows, gzKB }] }
 *
 * The index (geo_shards/index.json levels.state['31']) keeps the TOTAL rows / sum / suppressed over core + parts: parts are not geographies.
 * Script consumers read core + parts through readStateShardRows() below (or lib/geo-shard.ts loadStateRows in the app).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const STATE_PARTS_CONFIG = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'state-parts.json');

/** { cfg, hash } or null when no config / no parts (no split) */
export function loadStatePartsConfig(file = STATE_PARTS_CONFIG) {
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const cfg = JSON.parse(text);
  if (!Array.isArray(cfg.parts) || !cfg.parts.length) return null;
  const seen = new Set();
  for (const p of cfg.parts) {
    if (!/^[a-z][a-z0-9_]*$/.test(p.key ?? '')) throw new Error(`state-parts: bad part key '${p.key}'`);
    if (!Array.isArray(p.domains) || !p.domains.length) throw new Error(`state-parts: part '${p.key}' has no domains`);
    if (p.idRegex) { try { new RegExp(p.idRegex); } catch { throw new Error(`state-parts: part '${p.key}' has a bad idRegex`); } continue; } // an idRegex part takes the matching ids of its domains out of the domain's part
    for (const d of p.domains) { if (seen.has(d)) throw new Error(`state-parts: domain '${d}' assigned twice`); seen.add(d); }
  }
  return { cfg, hash: crypto.createHash('sha256').update(JSON.stringify(cfg.parts)).digest('hex').slice(0, 16) };
}

/** a shard holding only `rows` (indices into shard.rows) with its lookup tables pruned and re-indexed */
function subShard(shard, pick, id) {
  const ind = [], im = new Map(), race = [], rm = new Map(), meas = [''], mm = new Map(), src = [], sm = new Map(), why = [], wm = new Map();
  const rows = pick.map((row) => {
    const [i, ri, year, value, s, mi, extra] = row;
    let ni = im.get(i);
    if (ni === undefined) { const e = shard.ind[i].slice(); let si = sm.get(e[4]); if (si === undefined) { si = src.length; src.push(shard.src[e[4]]); sm.set(e[4], si); } e[4] = si; ni = ind.length; ind.push(e); im.set(i, ni); }
    let nr = rm.get(ri); if (nr === undefined) { nr = race.length; race.push(shard.race[ri]); rm.set(ri, nr); }
    let nm = 0; if (mi > 0) { nm = mm.get(mi); if (nm === undefined) { nm = meas.length; meas.push(shard.meas[mi]); mm.set(mi, nm); } }
    let ns = s; if (s > 1) { const w = s - 2; let nw = wm.get(w); if (nw === undefined) { nw = why.length; why.push(shard.why[w]); wm.set(w, nw); } ns = 2 + nw; }
    const o = [ni, nr, year, value, ns, nm]; if (extra) o.push(extra); return o;
  });
  const out = { ...shard, id, ind, src, race, meas, why, rows };
  return out;
}

/** [{ key: null|'health', id: '31'|'31.health', shard }] -- core first; empty parts are omitted; every input row lands in exactly one output */
export function splitStateShard(shard, cfg) {
  const partOf = new Map(); for (const p of cfg.parts) if (!p.idRegex) for (const d of p.domains) partOf.set(d, p.key);
  const byId = cfg.parts.filter((p) => p.idRegex).map((p) => ({ key: p.key, domains: new Set(p.domains), re: new RegExp(p.idRegex, 'i') })); // checked first: a part by indicator id inside a domain
  const buckets = new Map(); // key|null -> rows
  for (const row of shard.rows) {
    const ind = shard.ind[row[0]];
    const key = byId.find((q) => q.domains.has(ind[2]) && q.re.test(ind[0]))?.key ?? partOf.get(ind[2]) ?? null;
    let b = buckets.get(key); if (!b) buckets.set(key, (b = [])); b.push(row);
  }
  const outs = [{ key: null, id: shard.id, shard: subShard(shard, buckets.get(null) ?? [], shard.id) }];
  for (const p of cfg.parts) { const b = buckets.get(p.key); if (b?.length) outs.push({ key: p.key, id: `${shard.id}.${p.key}`, shard: subShard(shard, b, `${shard.id}.${p.key}`) }); }
  const total = outs.reduce((n, o) => n + o.shard.rows.length, 0);
  if (total !== shard.rows.length) throw new Error(`state split lost rows: ${shard.rows.length} in, ${total} out`);
  return outs;
}

/** geo_shards/state-parts.json content from the state level's build entries ({ '31': {...}, '31.health': { part, gz, rows } }) */
export function stateManifest(cfg, entries) {
  const parts = [];
  for (const p of cfg.parts) {
    const e = entries[`31.${p.key}`]; if (!e) continue;
    parts.push({ key: p.key, file: `state/31.${p.key}.json`, domains: p.domains, rows: e.rows, gzKB: e.gzKB });
  }
  return { v: 1, core: '31', parts };
}

/** rows of Nebraska's state shard = core + every part, decoded with the v1 codec's decodeShard (for scripts; the app uses lib/geo-shard.ts loadStateRows) */
export function readStateShardRows(shardsRoot, decodeShard) {
  const core = JSON.parse(fs.readFileSync(path.join(shardsRoot, 'state', '31.json'), 'utf8'));
  let rows = decodeShard(core);
  let m = null; try { m = JSON.parse(fs.readFileSync(path.join(shardsRoot, 'state-parts.json'), 'utf8')); } catch { /* no split */ }
  for (const p of m?.parts ?? []) rows = rows.concat(decodeShard(JSON.parse(fs.readFileSync(path.join(shardsRoot, p.file), 'utf8'))));
  return rows;
}

/**
 * rows of ONE geography at any level = core file + the parts the manifests name (state: geo_shards/state-parts.json; county/place/...: geo_shards/<level>-parts.json,
 * `ids` = the shard ids that have the part, part file county/<id>.<key>.json unless the part names `file` with {id}). For scripts that read geo_shards directly
 * (REI rei-acs-shards, audits, coverage tools); the app uses lib/geo-shard.ts loadGeoRows.
 */
export function readGeoShardRows(shardsRoot, level, id, decodeShard) {
  if (level === 'state') return readStateShardRows(shardsRoot, decodeShard);
  let rows = decodeShard(JSON.parse(fs.readFileSync(path.join(shardsRoot, level, `${id}.json`), 'utf8')));
  let m = null; try { m = JSON.parse(fs.readFileSync(path.join(shardsRoot, `${level}-parts.json`), 'utf8')); } catch { /* not split */ }
  for (const p of m?.parts ?? []) {
    if (p.ids && !p.ids.includes(id)) continue;
    const file = p.file ? p.file.replace('{id}', id) : `${level}/${id}.${p.key}.json`;
    rows = rows.concat(decodeShard(JSON.parse(fs.readFileSync(path.join(shardsRoot, file), 'utf8'))));
  }
  return rows;
}
