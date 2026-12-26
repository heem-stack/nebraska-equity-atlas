/**
 * stat-grant-cna: read ONE geography's shard as the Atlas serves it: the core plus every part of geo_shards/<level>-parts.json that applies to the id
 * (no manifest = the core alone). The result is a single v1-shaped shard ({ ind, race, meas, rows, ... }) whose lookup tables are the union of the files',
 * with each row's indicator / race / measure index remapped, so the generators and the verifier can keep scanning one `rows` array.
 * A part that the manifest lists but whose file is missing THROWS: a generator must never read a split shard as if the missing topics had no data.
 */
import fs from 'node:fs';
import path from 'node:path';

export function readMergedShard(dataDir, level, id) {
  const base = path.join(dataDir, 'geo_shards');
  const corePath = path.join(base, level, `${id}.json`);
  const core = JSON.parse(fs.readFileSync(corePath, 'utf8'));
  const mp = path.join(base, `${level}-parts.json`);
  const parts = fs.existsSync(mp) ? (JSON.parse(fs.readFileSync(mp, 'utf8')).parts ?? []) : [];
  const files = [core];
  for (const part of parts) {
    if (Array.isArray(part.ids) && !part.ids.includes(id)) continue;
    const file = String(part.file ?? `${level}/{id}.${part.key}.json`).replace(/^\/+/, '').replace(/\{id\}/g, id);
    const pp = path.join(base, file);
    if (!fs.existsSync(pp)) throw new Error(`${level}/${id}: part "${part.key}" is listed in ${level}-parts.json but ${file} is missing`);
    files.push(JSON.parse(fs.readFileSync(pp, 'utf8')));
  }
  if (files.length === 1) return core;
  const out = { ...core, ind: [], race: [], meas: [], rows: [], partsMerged: files.length - 1 };
  const index = { ind: new Map(), race: new Map(), meas: new Map() };
  const slot = (table, entry) => {
    const k = JSON.stringify(entry);
    let i = index[table].get(k);
    if (i === undefined) { i = out[table].length; out[table].push(entry); index[table].set(k, i); }
    return i;
  };
  for (const f of files) {
    const im = f.ind.map((e) => slot('ind', e));
    const rm = f.race.map((e) => slot('race', e));
    const mm = (f.meas ?? []).map((e) => slot('meas', e));
    for (const r of f.rows) {
      const n = r.slice();
      n[0] = im[r[0]];
      n[1] = rm[r[1]];
      if (n[5] != null && n[5] >= 0) n[5] = mm[n[5]];
      out.rows.push(n);
    }
  }
  return out;
}
