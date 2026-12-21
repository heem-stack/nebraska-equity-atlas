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
 *     level: 'state'|'county'|'place'|'zcta'|'tract',   canonical level (valid geography_level)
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
 *   extra = optional object with any of {period, quality_flag, tract_boundaries, moe} (justice/civic files)
 *
 * decodeShard() returns rows in the row schema results-client.tsx's mapRaw() already reads:
 *   indicator_id, indicator, domain, geography_id, geography_level, [geography_name],
 *   race_group, raceth_label, value, [unit], year, [suppressed], [suppression_reason],
 *   [measure], [period], [quality_flag], [source_file]
 */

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
  /** '2010' (legacy tracts, vintages 2010-2019) or '2020' (tracts, vintages 2020+) */
  tract_boundaries?: string;
};

/** Place ids -> shard id: the rule results-client's shardCandidates() applies to a place search
 *  (runs of whitespace/':' -> '_', lowercased), so "City:Omaha" -> city_omaha, "City:St. Paul" -> city_st._paul. */
export function placeSlug(raw: string): string {
  return raw.replace(/[\s:]+/g, '_').toLowerCase();
}

/** Canonical catalog domain for a row's domain value: one spelling per domain so /results, the Downloads
 *  catalog and the registry all agree (the justice pulls emit 'justice'; the catalog domain is criminal_justice). */
const DOMAIN_CANON: Record<string, string> = { justice: 'criminal_justice', demographic: 'demographics', civic_engagement: 'civic', housing_infrastructure: 'housing' };
export function canonicalDomain(d: string | null | undefined): string | null {
  if (!d) return null;
  return DOMAIN_CANON[d] ?? d;
}

const LEVELS: Record<string, string> = { state: 'state', county: 'county', place: 'place', city: 'place', zcta: 'zcta', tract: 'tract' };

/** Shard key (level, id, gid) for a source row, or null when the row has no usable geography. */
export function shardKeyOf(r: ShardRowIn): { level: string; id: string; gid: string; gn?: string } | null {
  const level = LEVELS[String(r.geography_level ?? r.geo_type ?? '').toLowerCase()];
  if (!level) return null;
  const raw = String(r.geography_id ?? r.geo_code_long ?? '');
  if (level === 'state') return { level, id: '31', gid: '31' };
  if (level === 'county' || level === 'zcta') { const id = raw.slice(-5); return id ? { level, id, gid: id } : null; }
  if (level === 'tract') { const id = raw.length > 11 ? raw.slice(-11) : raw; return id ? { level, id, gid: id } : null; }
  // place: gid stays `City:<Name>` (the id legacy files use, so dedupe keys match); the shard id is the
  // normalisation results-client applies to a place search (see placeSlug).
  if (!raw) return null;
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
    if (Object.keys(extra).length) row.push(extra);
    out.push(row);
  }
  const shard: GeoShard = { v: 1, level: key.level, id: key.id, gid: key.gid, ind, src, race, meas, why, rows: out };
  if (key.gn) shard.gn = key.gn;
  return shard;
}

/** Expand a shard back into row objects for results-client's mapRaw(). */
export function decodeShard(shard: GeoShard): DecodedRow[] {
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

/** Shard URL for a (level, id) pair; ids with non-URL-safe characters are encoded. */
export function shardUrl(level: string, id: string): string {
  return `/data/geo_shards/${level}/${encodeURIComponent(id)}.json`;
}
