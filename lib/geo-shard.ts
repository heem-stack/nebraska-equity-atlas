/**
 * geo-shard.ts -- compact per-geography shard format for the large new data files, plus the
 * encoder (used by scripts/data-pull/wiring/build-geo-shards.mjs) and the decoder (used by the
 * /results loader). One module = one source of truth for the format.
 *
 * Why: the new housing/demographics/education/economics files are ~1.2 GB of row-per-cell JSON.
 * A search needs ONE geography, so rows are partitioned by geography (public/data/geo_shards/
 * <level>/<id>.json) and, inside a shard, everything that is constant per geography or per
 * indicator is stored once in dictionaries instead of on every row.
 *
 * Shard JSON (v1):
 *   { v: 1,
 *     level: 'state'|'county'|'place'|'zcta'|'tract'|'region',   canonical level (valid geography_level; 'region' = pooled rural/urban areas, ids 'rural_pool:<key>')
 *     id:    '31055' | '68104' | 'city_omaha' ...         shard key
 *     gid:   '31055' | 'City:Omaha'                       geography_id exactly as the page matches it
 *     gn?:   'Omaha'                                      geography_name (place shards)
 *     ind:   [[indicator_id, indicator(label), domain, unit, srcIdx], ...]
 *     src:   ['/data/<source file>.json', ...]            original file of each indicator's rows
 *     race:  [[race_group, raceth_label], ...]
 *     meas:  [measure, ...]                               meas[0] is always '' (no measure)
 *     why:   [suppression_reason, ...]
 *     rows:  [[indIdx, raceIdx, year, value|null, s, measIdx, extra?], ...] }
 *   s = 0 not suppressed, 1 suppressed (no reason), 2+k suppressed with reason why[k]
 *   extra = optional object with any of {period, quality_flag, tract_boundaries, moe} (justice/civic files) and, for the carry-list series only, {numerator, denominator, se}
 *
 * decodeShard() returns rows in the row schema results-client.tsx's mapRaw() already reads:
 *   indicator_id, indicator, domain, geography_id, geography_level, [geography_name],
 *   race_group, raceth_label, value, [unit], year, [suppressed], [suppression_reason],
 *   [measure], [period], [quality_flag], [source_file]
 */

import { placeSlug, resolvePlaceGid, resolvePlaceSlug } from './place-alias';
export { placeSlug } from './place-alias';

export type ShardRowIn = Record<string, any>;

export type GeoShard = {
  v: 1;
  level: string;
  id: string;
  gid: string;
  gn?: string;
  ind: Array<[string, string | null, string | null, string | null, number]>;
  src: string[];
  race: Array<[string, string | null]>;
  meas: string[];
  why: string[];
  rows: Array<[number, number, number | string, number | null, number, number, Record<string, any>?]>;
};

export type DecodedRow = {
  indicator_id: string;
  source_file?: string;
  indicator?: string;
  domain?: string;
  geography_id: string;
  geography_level: string;
  geography_name?: string;
  race_group: string;
  raceth_label?: string;
  value: number | null;
  unit?: string;
  year: number | string;
  suppressed?: true;
  suppression_reason?: string;
  measure?: string;
  period?: string | number;
  quality_flag?: string;
  /** 90% margin of error as published (same unit as value); drives the CV > 0.40 display rule */
  moe?: number;
  /** carried only for the series on the carry list (scripts/data-pull/wiring/carry-fields.json): the counts behind a percent / rate, and a published standard error */
  numerator?: number;
  denominator?: number;
  se?: number;
  /** how the margin of error was obtained: 'quadrature_approx' = pooled from several race tables (approximate), 'published' = the Census margin as published; lets the display label approximate margins */
  moe_basis?: string;
  /** '2010' (legacy tracts, vintages 2010-2019) or '2020' (tracts, vintages 2020+) */
  tract_boundaries?: string;
};

/** Canonical catalog domain for a row's domain value: one spelling per domain so /results, the Downloads
 *  catalog and the registry all agree (the justice pulls emit 'justice'; the catalog domain is criminal_justice). */
const DOMAIN_CANON: Record<string, string> = { justice: 'criminal_justice', demographic: 'demographics', civic_engagement: 'civic', housing_infrastructure: 'housing' };
export function canonicalDomain(d: string | null | undefined): string | null {
  if (!d) return null;
  return DOMAIN_CANON[d] ?? d;
}

const LEVELS: Record<string, string> = { state: 'state', county: 'county', place: 'place', city: 'place', zcta: 'zcta', tract: 'tract', region: 'region' };

/** Shard key (level, id, gid) for a source row, or null when the row has no usable geography. */
export function shardKeyOf(r: ShardRowIn): { level: string; id: string; gid: string; gn?: string } | null {
  const level = LEVELS[String(r.geography_level ?? r.geo_type ?? '').toLowerCase()];
  if (!level) return null;
  const raw = String(r.geography_id ?? r.geo_code_long ?? '');
  if (level === 'state') return { level, id: '31', gid: '31' };
  if (level === 'county' || level === 'zcta') { const id = raw.slice(-5); return id ? { level, id, gid: id } : null; }
  if (level === 'tract') { const id = raw.length > 11 ? raw.slice(-11) : raw; return id ? { level, id, gid: id } : null; }
  if (!raw) return null;
  // region (pooled rural/urban areas): the id is 'rural_pool:<key>' and is never sliced; the shard file name is its placeSlug
  // ('rural_pool_<key>': a ':' is not a legal file name character on Windows), the gid keeps the id exactly as the rows carry it.
  if (level === 'region') return { level, id: placeSlug(raw), gid: raw, gn: r.geography_name };
  // place: gid stays `City:<Name>` (the id legacy files use, so dedupe keys match); the shard id is the
  // normalisation results-client applies to a place search (see placeSlug).
  // A twin id ("City:Archer CDP", "City:Boys Town") is the SAME place as its sibling ("City:Archer", "City:Boys"): its rows go to the
  // sibling's shard under the sibling's gid (lib/place-aliases.json). The twin's own name is not the sibling's, so gn is left out.
  const gid = resolvePlaceGid(raw);
  if (gid !== raw) return { level, id: placeSlug(gid), gid };
  return { level, id: placeSlug(raw), gid: raw, gn: r.geography_name };
}

/** Encode all source rows of ONE geography (already grouped by shardKeyOf) into a shard. */
export function encodeShard(key: { level: string; id: string; gid: string; gn?: string }, rows: ShardRowIn[]): GeoShard {
  const ind: GeoShard['ind'] = []; const indIdx = new Map<string, number>();
  const src: string[] = []; const srcIdx = new Map<string, number>();
  const race: GeoShard['race'] = []; const raceIdx = new Map<string, number>();
  const meas: string[] = ['']; const measIdx = new Map<string, number>([['', 0]]);
  const why: string[] = []; const whyIdx = new Map<string, number>();
  const out: GeoShard['rows'] = [];
  for (const r of rows) {
    const id = String(r.indicator_id ?? r.indicator ?? '');
    const label = r.indicator || r.indicator_label || r.indicator_name || r.label || null;
    const sf = String(r.source_file ?? '');
    let si = srcIdx.get(sf); if (si === undefined) { si = src.length; src.push(sf); srcIdx.set(sf, si); }
    const dom = canonicalDomain(r.domain);
    const ik = JSON.stringify([id, label, dom, r.unit ?? null, si]);
    let i = indIdx.get(ik); if (i === undefined) { i = ind.length; ind.push([id, label, dom, r.unit ?? null, si]); indIdx.set(ik, i); }
    const rl = r.raceth_label ?? null;
    const rg = String(r.race_group ?? r.raceth ?? '');
    const rk = JSON.stringify([rg, rl]);
    let ri = raceIdx.get(rk); if (ri === undefined) { ri = race.length; race.push([rg, rl]); raceIdx.set(rk, ri); }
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
    const value = r.value === undefined || r.value === '' ? null : (typeof r.value === 'string' ? Number(r.value) : r.value);
    const row: GeoShard['rows'][number] = [i, ri, r.year, Number.isNaN(value) ? null : value, s, mi];
    const extra: Record<string, any> = {};
    if (r.period !== undefined && r.period !== null) extra.period = r.period;
    if (r.quality_flag) extra.quality_flag = r.quality_flag;
    if (typeof r.moe === 'number' && Number.isFinite(r.moe)) extra.moe = r.moe; // 90% margin of error: /results applies the CV > 0.40 display rule from it
    if (r.tract_boundaries) extra.tract_boundaries = String(r.tract_boundaries); // '2010' legacy tracts vs '2020' (HDE tract files)
    if (typeof r.moe_basis === 'string' && r.moe_basis && typeof r.moe === 'number') extra.moe_basis = r.moe_basis;
    // precision fields the reliability classifier needs (build time only: the builder sets globalThis.__GEO_SHARD_CARRY from carry-fields.json; absent = nothing extra, so every other series stays as small as before)
    const carry = (globalThis as any).__GEO_SHARD_CARRY as Set<string> | undefined;
    if (carry && carry.has(id)) {
      if (typeof r.numerator === 'number' && Number.isFinite(r.numerator)) extra.numerator = r.numerator;
      if (typeof r.denominator === 'number' && Number.isFinite(r.denominator)) extra.denominator = r.denominator;
      if (typeof r.se === 'number' && Number.isFinite(r.se)) extra.se = r.se;
    }
    if (Object.keys(extra).length) row.push(extra);
    out.push(row);
  }
  const shard: GeoShard = { v: 1, level: key.level, id: key.id, gid: key.gid, ind, src, race, meas, why, rows: out };
  if (key.gn) shard.gn = key.gn;
  return shard;
}

/** Expand a shard back into row objects for results-client's mapRaw(). */
export function decodeShard(shard: GeoShard): DecodedRow[] {
  // a v2 shard keeps margin-of-error / reliability columns this v1 decoder would drop or misread: say so instead of returning wrong rows
  // (lib/geo-shard-v2.ts decodeShardAny reads both versions)
  const ver = (shard as { v?: number }).v;
  if (ver !== undefined && ver !== 1) throw new Error(`decodeShard reads shard v1, got v${ver}: use decodeShardAny from lib/geo-shard-v2`);
  const out: DecodedRow[] = new Array(shard.rows.length);
  for (let n = 0; n < shard.rows.length; n++) {
    const [i, ri, year, value, s, mi, extra] = shard.rows[n];
    const [indicator_id, indicator, domain, unit, si] = shard.ind[i];
    const [race_group, raceth_label] = shard.race[ri];
    const row: DecodedRow = { indicator_id, geography_id: shard.gid, geography_level: shard.level, race_group, value, year };
    if (shard.src[si]) row.source_file = shard.src[si];
    if (indicator) row.indicator = indicator;
    if (domain) row.domain = domain;
    if (unit) row.unit = unit;
    if (raceth_label) row.raceth_label = raceth_label;
    if (shard.gn) row.geography_name = shard.gn;
    if (s > 0) { row.suppressed = true; if (s > 1) row.suppression_reason = shard.why[s - 2]; }
    if (mi > 0) row.measure = shard.meas[mi];
    if (extra) Object.assign(row, extra);
    out[n] = row;
  }
  return out;
}

/** Shard URL for a (level, id) pair; ids with non-URL-safe characters are encoded. A twin place's id resolves to its sibling's shard
 *  (lib/place-alias.ts), so a reader that still holds the twin id (search index, crosswalk, a saved link) loads the sibling's rows. */
export function shardUrl(level: string, id: string): string {
  const sid = level === 'place' ? resolvePlaceSlug(id) : id;
  return `/data/geo_shards/${level}/${encodeURIComponent(sid)}.json`;
}

// ── Core shard + overflow parts, any level (stat-ui; contract: integration-runbook.md section 7, generalised for main-split-4) ──────
//   <level>/<id>.json            core: every domain not assigned to a part
//   geo_shards/<level>-parts.json  { v: 1, level?: '<level>', parts: [{ key, domains: [canonical domains], ids?: [shard ids], file?, rows?, gzKB? }] }
//     file   path under geo_shards/ of the part. May hold `{id}` (replaced by the shard id): 'county/{id}.health.json'. Absent = '<level>/{id}.<key>.json'.
//            The state manifest names its files outright ('state/31.health.json'); those have no `{id}` and are used as written.
//     ids    the shard ids that HAVE this part (a county manifest lists the counties whose shard was split). Absent = every id of the level.
//   state: geo_shards/state-parts.json, core '31' (also loadStateRows / loadStateRowsDetailed).
// A page loads the core and only the parts whose domains it needs. No manifest (404) = no split: the core holds everything, behaviour unchanged.
// A needed part that fails to load is UNAVAILABLE, never an empty success.

export interface PartInfo { key: string; file?: string; domains: string[]; ids?: string[]; rows?: number; gzKB?: number }
export interface PartsManifest { v: number; level?: string; core?: string; parts: PartInfo[] }
/** @deprecated the state manifest is a PartsManifest; kept so existing imports compile */
export type StatePartInfo = PartInfo;
export type StatePartsManifest = PartsManifest;
export type ShardFetcher = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface GeoRowsResult {
  rows: DecodedRow[];
  /** keys of the parts that were needed but could not be loaded: their domains are UNAVAILABLE, which is not the same as having no rows */
  unavailable: string[];
}
export type StateRowsResult = GeoRowsResult;

/** a needed part failed to load: `partial` holds what did load, `unavailable` names the parts (callers show "data could not be loaded", never an empty success) */
export class GeoPartUnavailableError extends Error {
  constructor(public unavailable: string[], public partial: DecodedRow[], public level = 'state', public id = '31') {
    super(`${level} shard part(s) unavailable for ${id}: ${unavailable.join(', ')}`);
    this.name = 'GeoPartUnavailableError';
  }
}
/** the state-level spelling of GeoPartUnavailableError (an `instanceof` of either matches a state failure) */
export class StatePartUnavailableError extends GeoPartUnavailableError {
  constructor(unavailable: string[], partial: DecodedRow[]) {
    super(unavailable, partial, 'state', '31');
    this.name = 'StatePartUnavailableError';
  }
}

let manifestCache = new WeakMap<object, Map<string, Promise<PartsManifest | null>>>();

/** test hook: forget the manifests fetched so far (they are cached per fetcher for the life of the page) */
export function resetPartsManifestCache(): void { manifestCache = new WeakMap(); }

/** URL of a level's parts manifest */
export function partsManifestUrl(level: string): string {
  return `/data/geo_shards/${level}-parts.json`;
}

/** the level's manifest, or null when there is none (404: split not enabled) or it is not a manifest; any other failure rejects so a transient error is not read as "no parts" */
export function loadPartsManifest(fetcher: ShardFetcher, level: string): Promise<PartsManifest | null> {
  let byLevel = manifestCache.get(fetcher);
  if (!byLevel) { byLevel = new Map(); manifestCache.set(fetcher, byLevel); }
  let p = byLevel.get(level);
  if (!p) {
    p = fetcher(partsManifestUrl(level)).then(async (r) => {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`${level}-parts.json: HTTP ${r.status}`);
      const m = (await r.json()) as PartsManifest;
      if (!m || !Array.isArray(m.parts)) return null;
      if (m.level !== undefined && m.level !== level) return null; // a manifest of another level is not this level's
      return m;
    });
    const mine = byLevel;
    p.catch(() => mine.delete(level));
    byLevel.set(level, p);
  }
  return p;
}

export function loadStatePartsManifest(fetcher: ShardFetcher): Promise<PartsManifest | null> {
  return loadPartsManifest(fetcher, 'state');
}

async function loadShardFile(fetcher: ShardFetcher, url: string): Promise<DecodedRow[]> {
  const r = await fetcher(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const shard = (await r.json()) as GeoShard;
  if (!shard || !Array.isArray(shard.rows) || !Array.isArray(shard.ind)) throw new Error(`${url}: not a shard`);
  // a v2 file keeps its margin-of-error and reliability columns: decoded by the v2 codec (loaded lazily; geo-shard-v2 imports this module)
  if ((shard as { v?: number }).v === 2) { const { decodeShardAny } = await import('./geo-shard-v2'); return decodeShardAny(shard as never) as DecodedRow[]; }
  return decodeShard(shard);
}

/** the URL of one part of (level, id) */
export function partUrl(level: string, id: string, part: PartInfo): string {
  const sid = level === 'place' ? resolvePlaceSlug(id) : id;
  const file = (part.file ?? `${level}/{id}.${part.key}.json`).replace(/^\/+/, '').replace(/\{id\}/g, encodeURIComponent(sid));
  return `/data/geo_shards/${file}`;
}

export interface LoadGeoRowsOptions {
  /** any spelling; folded to the canonical domain. Limits the parts that are fetched; omit for all parts. */
  domains?: string[];
  /** a 404 on the core (the geography has no shard) returns no rows instead of rejecting; any other failure still rejects */
  allowMissingCore?: boolean;
  /** the caller already knows this level has no parts manifest (geo_shards/index.json `partsLevels` lists the levels that do): do not ask for it */
  skipManifest?: boolean;
}

/**
 * Rows of ONE geography (level, id): the core plus the parts the caller needs (see the manifest contract above).
 * The core failing rejects (unless allowMissingCore and it is a 404). A part failing is reported in `unavailable`, with every other part still loaded.
 */
export async function loadGeoRowsDetailed(fetcher: ShardFetcher, level: string, id: string, opts: LoadGeoRowsOptions = {}): Promise<GeoRowsResult> {
  const coreUrl = shardUrl(level, id);
  const [coreSettled, manifest] = await Promise.all([
    loadShardFile(fetcher, coreUrl).then((rows) => ({ rows }), (error: Error) => ({ error })),
    opts.skipManifest ? Promise.resolve(null) : loadPartsManifest(fetcher, level),
  ]);
  if ('error' in coreSettled) {
    if (opts.allowMissingCore && /HTTP 404$/.test(coreSettled.error.message)) return { rows: [], unavailable: [] };
    throw coreSettled.error;
  }
  const sid = level === 'place' ? resolvePlaceSlug(id) : id;
  const want = opts.domains ? new Set(opts.domains.map((d) => canonicalDomain(d) ?? d)) : null;
  const parts = (manifest?.parts ?? [])
    .filter((p) => !Array.isArray(p.ids) || p.ids.includes(sid))
    .filter((p) => !want || p.domains.some((d) => want.has(canonicalDomain(d) ?? d)));
  const settled = await Promise.allSettled(parts.map((p) => loadShardFile(fetcher, partUrl(level, id, p))));
  const rows = [...coreSettled.rows];
  const unavailable: string[] = [];
  settled.forEach((s, i) => { if (s.status === 'fulfilled') rows.push(...s.value); else unavailable.push(parts[i].key); });
  return { rows, unavailable };
}

/** like loadGeoRowsDetailed, but a missing part rejects with GeoPartUnavailableError (carrying the partial rows) so no caller mistakes it for "no data" */
export async function loadGeoRows(fetcher: ShardFetcher, level: string, id: string, opts: LoadGeoRowsOptions = {}): Promise<DecodedRow[]> {
  const res = await loadGeoRowsDetailed(fetcher, level, id, opts);
  if (res.unavailable.length) throw level === 'state' && id === '31' ? new StatePartUnavailableError(res.unavailable, res.rows) : new GeoPartUnavailableError(res.unavailable, res.rows, level, id);
  return res.rows;
}

/** Nebraska's rows: the core plus the parts the caller needs (loadGeoRowsDetailed for state/31). */
export function loadStateRowsDetailed(fetcher: ShardFetcher, opts: { domains?: string[] } = {}): Promise<StateRowsResult> {
  return loadGeoRowsDetailed(fetcher, 'state', '31', opts);
}

/** like loadStateRowsDetailed, but a missing part rejects with StatePartUnavailableError (carrying the partial rows) so no caller mistakes it for "no data" */
export function loadStateRows(fetcher: ShardFetcher, opts: { domains?: string[] } = {}): Promise<DecodedRow[]> {
  return loadGeoRows(fetcher, 'state', '31', opts);
}
