// topic-race-counts shared engine: served-row streaming, ledger writer, counters. No network here.
import './boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { dirFor } from '../../census-verify/lib/served.mjs';
import { SCRATCH } from './boot.mjs';

export const OUT = path.join(SCRATCH, 'out');
fs.mkdirSync(OUT, { recursive: true });
const EXTRACT = dirFor('race_counts');

export function servedYears(level) {
  return fs.existsSync(EXTRACT) ? fs.readdirSync(EXTRACT).filter((f) => f.startsWith(level + '__') && f.endsWith('.jsonl')).map((f) => f.slice(level.length + 2, -6)).sort() : [];
}
/** stream served rows of one level/year as {id,gid,race,value,s,why,moe,src}; optional id filter (Set). */
export async function* servedRows(level, year, ids) {
  const f = path.join(EXTRACT, `${level}__${year}.jsonl`);
  if (!fs.existsSync(f)) return;
  const rl = readline.createInterface({ input: fs.createReadStream(f, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const [id, gid, race, value, s, why, moe, src] = JSON.parse(line);
    if (ids && !ids.has(id)) continue;
    yield { id, gid, race, value, s, why, moe, src };
  }
}

/** Ledger: one JSON line per non-agreeing cell, plus per-key counters of every compared cell. */
export class Ledger {
  constructor(name) {
    this.file = path.join(OUT, `${name}.ledger.jsonl`);
    this.countsFile = path.join(OUT, `${name}.counts.json`);
    fs.writeFileSync(this.file, '');
    this.counts = {};
    this.buf = [];
  }
  count(key, status) {
    const c = (this.counts[key] ??= { n: 0 });
    c.n++; c[status] = (c[status] || 0) + 1;
  }
  row(r) { this.buf.push(JSON.stringify(r)); if (this.buf.length > 2000) this.flush(); }
  flush() { if (this.buf.length) { fs.appendFileSync(this.file, this.buf.join('\n') + '\n'); this.buf = []; } }
  close() { this.flush(); fs.writeFileSync(this.countsFile, JSON.stringify(this.counts, null, 1)); }
}

export const near = (a, b, tol) => Math.abs(a - b) <= tol;
export const r1 = (x) => Math.round(x * 10) / 10;
export const r2 = (x) => Math.round(x * 100) / 100;

// ---- place id resolution (served ids are 'City:<name>'; the Census recodes some place FIPS between vintages) ----
import { ROOT } from '../../census-verify/lib/census-client.mjs';
const _bridge = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
export const BRIDGE_FIPS = new Map(_bridge.map((p) => [p.city_id, p.place_fips]));
export const BRIDGE_NAME = new Map(_bridge.map((p) => [p.city_id, p.name]));
export const shortPlace = (n) => String(n).replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');
/** Build a resolver gid('City:x') -> API gid for ONE pulled group result (rows Map gid -> {name}). */
export function placeResolver(res) {
  const names = new Map();
  if (res?.status === 'ok') for (const [gid, r] of res.rows) { const k = shortPlace(r.name || ''); (names.get(k) ?? names.set(k, []).get(k)).push(gid); }
  return (cityId) => {
    const f = BRIDGE_FIPS.get(cityId); if (!f) return null;
    if (res?.status === 'ok' && res.rows.has(f)) return f;
    const alt = names.get(BRIDGE_NAME.get(cityId));
    return alt && alt.length === 1 ? alt[0] : f;
  };
}
