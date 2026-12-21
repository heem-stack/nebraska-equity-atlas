/**
 * geo-shard-v2.ts -- shard format v2 (R3 / ADR-006 + ADR-007). NEW module: lib/geo-shard.ts (v1) is untouched, and
 * decodeShardAny() reads BOTH versions, so rolling back is "flag off" and nothing else.
 *
 * What v2 adds over v1 (same dictionaries, same row layout, same shard keys):
 *   v: 2
 *   moe?:  (number|null)[]   parallel to rows. 90% margin of error as published (v1 kept it inside each row's `extra` object).
 *   rel?:  number[]          parallel to rows. 0 = none, k > 0 = reld[k-1] (reliability class, dictionary coded).
 *   reld?: object[]          dictionary of { reliability?: string|number|boolean, low_reliability?: true }.
 *   num?, den?: (number|null)[]  parallel to rows; ONLY written when the builder is run with carry-numden (see the R3 report: off by default).
 *   Columns are omitted when no row of the shard has a value for them, so a shard from a source without MOE is a v1 shard + `v: 2`.
 *   `extra` (period, quality_flag, tract_boundaries) is unchanged.
 *
 * Two encode modes. DEFAULT = v1 behaviour for the 360 sharded sources (canonicalDomain() on encode, normalizeDomainSlug() in the page,
 * race pair [race_group ?? raceth, raceth_label]). FAITHFUL (`faithful: true`) is for the 81 former "legacy" files: the page feeds those
 * rows to mapRaw() straight from the file, so the shard must hand mapRaw the same inputs it saw before:
 *   - domain: the one the page's entry gave mapRaw (entry.domainFn(row) or entry.domain, evaluated by the builder), stored verbatim
 *     (canonicalDomain() would rewrite e.g. civic_engagement -> civic);
 *   - race: [race_group ?? '', label, { raceth?, race_code? }]: mapRaw tries label, race_group, race_code, then the numeric raceth code
 *     in that order, so none of them may be folded into another;
 *   - value: a numeric string becomes a number; any other string ('' , 'n/a', '--') is kept as is, because mapRaw treats '' as
 *     "no number, not suppressed" and null as "suppressed";
 *   - geography: the page recomputes id and level from the decoded row (resolveGeo / classifyGeoLevel). A row for which that would give a
 *     different answer than for the raw file row (a state row spelled 'NE' with no geo_type, a county row tagged county_subdivision with
 *     the 17-char id) carries the RAW tokens in its `extra` object as g (id) and gl (level) and decodes back to them.
 *
 * The merge helpers (newAccV2 / mergeMiniV2 / finishShardV2) are here, next to the encoder, so the one-source-per-piece incremental
 * build and a single encodeShardV2() over all rows produce the same shard (tested).
 */
import { canonicalDomain, decodeShard as decodeShardV1, shardKeyOf, placeSlug, type DecodedRow, type GeoShard, type ShardRowIn } from './geo-shard';

export { shardKeyOf, placeSlug, canonicalDomain };
export type { DecodedRow, ShardRowIn };

export const SHARD_FORMAT_V2 = 2;

type Row6 = [number, number, number | string, number | null, number, number, Record<string, any>?];
export type Reliability = { reliability?: string | number | boolean; low_reliability?: true };

export type GeoShardV2 = {
  v: 2;
  level: string;
  id: string;
  gid: string;
  gn?: string;
  ind: GeoShard['ind'];
  src: string[];
  race: Array<[string, string | null, Record<string, any>?]>;
  meas: string[];
  why: string[];
  rows: Row6[];
  moe?: Array<number | null>;
  rel?: number[];
  reld?: Reliability[];
  num?: Array<number | null>;
  den?: Array<number | null>;
};

export type EncodeOptions = {
  /** Legacy files: keep every input mapRaw reads exactly as the page saw it (see the header). Default false = v1 behaviour. */
  faithful?: boolean;
  /** Also carry numerator and denominator as columns (default false: see the R3 report for the measured cost). */
  carryNumDen?: boolean;
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const NUMERIC_STRING = /^\s*-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/;

/** The value as stored in a shard row. Default: v1 rule. Faithful: numeric strings -> numbers, other strings kept verbatim. */
export function encodedValue(r: ShardRowIn, faithful = false): number | string | null {
  const v = r.value;
  if (v === undefined) return null;
  if (faithful) {
    if (typeof v === 'string') return NUMERIC_STRING.test(v) ? Number(v) : v;
    return typeof v === 'number' && !Number.isFinite(v) ? null : (v as number | null);
  }
  if (v === '') return null;
  const n = typeof v === 'string' ? Number(v) : v;
  return Number.isNaN(n) ? null : n;
}

/** Reliability class of a source row, or null. Accepts the two spellings the sources use. */
export function reliabilityOf(r: ShardRowIn): Reliability | null {
  const o: Reliability = {};
  const rv = r.reliability;
  if ((typeof rv === 'string' && rv !== '') || finite(rv) || typeof rv === 'boolean') o.reliability = rv;
  if (r.low_reliability === true || r.low_reliability === 1) o.low_reliability = true;
  return o.reliability !== undefined || o.low_reliability ? o : null;
}

/** Encode all source rows of ONE geography (already grouped by shardKeyOf) into a v2 shard. */
export function encodeShardV2(key: { level: string; id: string; gid: string; gn?: string }, rows: ShardRowIn[], opts: EncodeOptions = {}): GeoShardV2 {
  const ind: GeoShard['ind'] = []; const indIdx = new Map<string, number>();
  const src: string[] = []; const srcIdx = new Map<string, number>();
  const race: GeoShardV2['race'] = []; const raceIdx = new Map<string, number>();
  const meas: string[] = ['']; const measIdx = new Map<string, number>([['', 0]]);
  const why: string[] = []; const whyIdx = new Map<string, number>();
  const reld: Reliability[] = []; const relIdx = new Map<string, number>();
  const out: Row6[] = [];
  const moe: Array<number | null> = []; let anyMoe = false;
  const rel: number[] = []; let anyRel = false;
  const num: Array<number | null> = []; let anyNum = false;
  const den: Array<number | null> = []; let anyDen = false;
  for (const r of rows) {
    const id = String(r.indicator_id ?? r.indicator ?? '');
    const label = r.indicator || r.indicator_label || r.indicator_name || r.label || null;
    const sf = String(r.source_file ?? '');
    let si = srcIdx.get(sf); if (si === undefined) { si = src.length; src.push(sf); srcIdx.set(sf, si); }
    const F = !!opts.faithful;
    const dom = F ? (r.domain || null) : canonicalDomain(r.domain);
    const ik = JSON.stringify([id, label, dom, r.unit ?? null, si]);
    let i = indIdx.get(ik); if (i === undefined) { i = ind.length; ind.push([id, label, dom, r.unit ?? null, si]); indIdx.set(ik, i); }
    const rl = r.raceth_label ?? null;
    let racePair: [string, string | null, Record<string, any>?];
    if (F) {
      const rx: Record<string, any> = {};
      if (r.raceth !== undefined && r.raceth !== null && r.raceth !== '') rx.raceth = r.raceth;
      if (r.race_code !== undefined && r.race_code !== null && r.race_code !== '') rx.race_code = r.race_code;
      racePair = [String(r.race_group ?? ''), rl];
      if (Object.keys(rx).length) racePair.push(rx);
    } else racePair = [String(r.race_group ?? r.raceth ?? ''), rl];
    const rk = JSON.stringify(racePair);
    let ri = raceIdx.get(rk); if (ri === undefined) { ri = race.length; race.push(racePair); raceIdx.set(rk, ri); }
    const m = r.measure ? String(r.measure) : '';
    let mi = measIdx.get(m); if (mi === undefined) { mi = meas.length; meas.push(m); measIdx.set(m, mi); }
    let s = 0;
    if (r.suppressed === true || r.suppressed === 1 || r.suppression_reason) {
      s = 1;
      if (r.suppression_reason) {
        let wi = whyIdx.get(r.suppression_reason); if (wi === undefined) { wi = why.length; why.push(r.suppression_reason); whyIdx.set(r.suppression_reason, wi); }
        s = 2 + wi;
      }
    }
    const row: Row6 = [i, ri, r.year, encodedValue(r, F) as number | null, s, mi];
    const extra: Record<string, any> = {};
    if (F && r.__ov === true) { extra.g = r.__g; extra.gl = r.__gl; }          // raw id / level tokens, only for rows the page would compute differently from the shard's defaults
    if (r.period !== undefined && r.period !== null) extra.period = r.period;
    if (r.quality_flag) extra.quality_flag = r.quality_flag;
    if (r.tract_boundaries) extra.tract_boundaries = String(r.tract_boundaries);
    if (Object.keys(extra).length) row.push(extra);
    out.push(row);
    const mv = finite(r.moe) ? r.moe : null; moe.push(mv); if (mv !== null) anyMoe = true;
    const rc = reliabilityOf(r);
    if (rc) { const k = JSON.stringify(rc); let ci = relIdx.get(k); if (ci === undefined) { ci = reld.length; reld.push(rc); relIdx.set(k, ci); } rel.push(ci + 1); anyRel = true; } else rel.push(0);
    if (opts.carryNumDen) {
      const nv = finite(r.numerator) ? r.numerator : null; num.push(nv); if (nv !== null) anyNum = true;
      const dv = finite(r.denominator) ? r.denominator : null; den.push(dv); if (dv !== null) anyDen = true;
    }
  }
  const shard: GeoShardV2 = { v: 2, level: key.level, id: key.id, gid: key.gid, ind, src, race, meas, why, rows: out };
  if (key.gn) shard.gn = key.gn;
  if (anyMoe) shard.moe = moe;
  if (anyRel) { shard.rel = rel; shard.reld = reld; }
  if (anyNum) shard.num = num;
  if (anyDen) shard.den = den;
  return shard;
}

/** Rows of a v1 or v2 shard in the row schema results-client.tsx's mapRaw() reads (v2 adds moe, reliability, [numerator, denominator]). */
export function decodeShardAny(shard: GeoShard | GeoShardV2): DecodedRow[] & Array<{ low_reliability?: true; reliability?: string | number | boolean; numerator?: number; denominator?: number }> {
  const v = (shard as { v?: unknown }).v;
  if (v === 1) return decodeShardV1(shard as GeoShard) as any;
  if (v !== 2) throw new Error(`unsupported shard version: ${String(v)}`);
  const s = shard as GeoShardV2;
  const out: any[] = new Array(s.rows.length);
  for (let n = 0; n < s.rows.length; n++) {
    const [i, ri, year, value, sp, mi, extra] = s.rows[n];
    const [indicator_id, indicator, domain, unit, si] = s.ind[i];
    const [race_group, raceth_label, rx] = s.race[ri];
    const row: any = { indicator_id, geography_id: s.gid, geography_level: s.level, race_group, value, year };
    if (rx) Object.assign(row, rx);
    if (s.src[si]) row.source_file = s.src[si];
    if (indicator) row.indicator = indicator;
    if (domain) row.domain = domain;
    if (unit) row.unit = unit;
    if (raceth_label) row.raceth_label = raceth_label;
    if (s.gn) row.geography_name = s.gn;
    if (sp > 0) { row.suppressed = true; if (sp > 1) row.suppression_reason = s.why[sp - 2]; }
    if (mi > 0) row.measure = s.meas[mi];
    if (extra) { const { g, gl, ...rest } = extra; Object.assign(row, rest); if (g !== undefined) row.geography_id = g; if (gl !== undefined) row.geography_level = gl; }
    const mv = s.moe?.[n]; if (mv !== undefined && mv !== null) row.moe = mv;
    const rc = s.rel?.[n]; if (rc) Object.assign(row, s.reld![rc - 1]);
    const nv = s.num?.[n]; if (nv !== undefined && nv !== null) row.numerator = nv;
    const dv = s.den?.[n]; if (dv !== undefined && dv !== null) row.denominator = dv;
    out[n] = row;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ incremental merge (one mini shard per source)
export type AccV2 = {
  src: string[]; srcIdx: Map<string, number>; ind: GeoShard['ind']; indIdx: Map<string, number>; race: GeoShardV2['race']; raceIdx: Map<string, number>;
  meas: string[]; measIdx: Map<string, number>; why: string[]; whyIdx: Map<string, number>; reld: Reliability[]; relIdx: Map<string, number>;
  rows: Row6[]; moe: Array<number | null>; rel: number[]; num: Array<number | null>; den: Array<number | null>;
  anyMoe: boolean; anyRel: boolean; anyNum: boolean; anyDen: boolean;
  gid?: string; gn?: string; level?: string; id?: string;
};
export const newAccV2 = (): AccV2 => ({
  src: [], srcIdx: new Map(), ind: [], indIdx: new Map(), race: [], raceIdx: new Map(), meas: [''], measIdx: new Map([['', 0]]), why: [], whyIdx: new Map(),
  reld: [], relIdx: new Map(), rows: [], moe: [], rel: [], num: [], den: [], anyMoe: false, anyRel: false, anyNum: false, anyDen: false,
});
const idxOf = <T,>(list: T[], map: Map<string, number>, key: string, value: T): number => { let i = map.get(key); if (i === undefined) { i = list.length; list.push(value); map.set(key, i); } return i; };

/** Append one mini shard (one source's rows for one geography) to the accumulator, remapping its dictionaries. */
export function mergeMiniV2(acc: AccV2, mini: GeoShardV2): void {
  if (acc.gid !== undefined && acc.gid !== mini.gid) throw new Error(`shard id collision: ${acc.gid} and ${mini.gid} both -> ${mini.level}/${mini.id}`);
  const sm = mini.src.map((s) => idxOf(acc.src, acc.srcIdx, s, s));
  const im = mini.ind.map(([id, lab, dom, unit, si]) => { const t: GeoShard['ind'][number] = [id, lab, dom, unit, sm[si]]; return idxOf(acc.ind, acc.indIdx, JSON.stringify(t), t); });
  const rm = mini.race.map((t) => idxOf(acc.race, acc.raceIdx, JSON.stringify(t), t));
  const mm = mini.meas.map((s) => idxOf(acc.meas, acc.measIdx, s, s));
  const wm = mini.why.map((s) => idxOf(acc.why, acc.whyIdx, s, s));
  const cm = (mini.reld ?? []).map((t) => idxOf(acc.reld, acc.relIdx, JSON.stringify(t), t) + 1);
  for (let n = 0; n < mini.rows.length; n++) {
    const r = mini.rows[n]; const s = r[4];
    const row: Row6 = [im[r[0]], rm[r[1]], r[2], r[3], s >= 2 ? 2 + wm[s - 2] : s, mm[r[5]]];
    if (r.length > 6) row.push(r[6]);
    acc.rows.push(row);
    const mv = mini.moe ? mini.moe[n] : null; acc.moe.push(mv); if (mv !== null) acc.anyMoe = true;
    const rc = mini.rel ? mini.rel[n] : 0; if (rc) { acc.rel.push(cm[rc - 1]); acc.anyRel = true; } else acc.rel.push(0);
    const nv = mini.num ? mini.num[n] : null; acc.num.push(nv); if (nv !== null) acc.anyNum = true;
    const dv = mini.den ? mini.den[n] : null; acc.den.push(dv); if (dv !== null) acc.anyDen = true;
  }
  acc.gn = mini.gn; acc.level = mini.level; acc.id = mini.id; acc.gid = mini.gid; // last piece wins, like the last row in a single encode
}

export function finishShardV2(a: AccV2): GeoShardV2 {
  const shard: GeoShardV2 = { v: 2, level: a.level!, id: a.id!, gid: a.gid!, ind: a.ind, src: a.src, race: a.race, meas: a.meas, why: a.why, rows: a.rows };
  if (a.gn) shard.gn = a.gn;
  if (a.anyMoe) shard.moe = a.moe;
  if (a.anyRel) { shard.rel = a.rel; shard.reld = a.reld; }
  if (a.anyNum) shard.num = a.num;
  if (a.anyDen) shard.den = a.den;
  return shard;
}

// ------------------------------------------------------------------------------------------------ URLs and the per-level map
/** Root of the v2 tree under public/. A SEPARATE folder from geo_shards/ on purpose: the R1 publish swaps and prunes geo_shards/ wholesale. */
export const SHARD_V2_ROOT = '/data/geo_shards_v2';
export type ShardMapV2 = { v: 2; level: string; generation: string; shards: Record<string, string> };

/** Content-hashed, immutable: /data/geo_shards_v2/s/<level>/<id>.<hash8>.json (hash8 = first 8 hex of SHA-256 of the file bytes). */
export function hashedShardUrl(level: string, id: string, hash8: string): string {
  return `${SHARD_V2_ROOT}/s/${level}/${encodeURIComponent(id)}.${hash8}.json`;
}
/** Small, mutable (short TTL) id -> hash8 map for one level. Published AFTER the shards it names. */
export function shardMapUrl(level: string): string {
  return `${SHARD_V2_ROOT}/map.${level}.json`;
}
