/**
 * Pooled rural / urban areas as a /results geography (shard level 'region').
 *
 * A pooled area is NOT a place: its figures sum the numerators and denominators of several counties (or census tracts) chosen in advance, so it has no
 * rank, no REI score and no rate ratio against a county or city. It is offered on /results only, never on Compare or in rankings.
 *
 * URL contract: `?geo=rural_pool_frontier` (the shard id) or `?geo=rural_pool:frontier` (the id the rows carry), with or without `&geoType=region`.
 * Anything with that prefix whose key is not a pool of lib/known-pooled-areas.ts is not a place.
 */
import { KNOWN_POOLED_AREAS, type KnownPooledArea } from './known-pooled-areas';

/** Reader-facing name of the whole group, used for the picker and the page heading of the group. */
export const POOLED_AREA_GROUP_LABEL = 'Rural and urban area groups (pooled)';

/** The geography level these areas carry in a shard row (`geography_level`). */
export const POOLED_AREA_LEVEL = 'region';

/** Shown on /results next to every pooled area's figures. */
export const POOLED_AREA_CAVEAT_TITLE = 'Pooled area: several counties combined, not a single place';
export const POOLED_AREA_CAVEAT =
  'These values pool several counties (or census tracts) into one area. Counts are summed, and each rate is the pooled numerator divided by the pooled denominator; ' +
  'percentages are never averaged across counties. A pooled area is not ranked, has no REI score, and has no rate ratio against a county, city or the state, ' +
  'so no gap tier is shown for it. Margins of error are combined from the members and are larger for smaller groups.';

/** One line for the table footnote and the page summary. */
export const POOLED_AREA_NOT_RANKED = 'Pooled area: not ranked, not scored in the REI, no rate ratio against places.';

const BY_KEY = new Map<string, KnownPooledArea>(KNOWN_POOLED_AREAS.map((a) => [a.key, a]));

/**
 * The pool key of a /results geo value ('rural_pool_frontier' or 'rural_pool:frontier', any case, surrounding spaces ignored), or null when the value
 * names no pooled area. A geoType other than region (or none) never matches a different level: `geoType=county` with a pool id is not a pool.
 */
export function pooledAreaKey(geo: string | null | undefined, geoType?: string | null): string | null {
  const t = (geoType ?? '').trim().toLowerCase();
  if (t && t !== 'region') return null;
  const m = /^rural_pool[_:]([a-z0-9_]+)$/i.exec((geo ?? '').trim());
  if (!m) return null;
  const key = m[1].toLowerCase();
  return BY_KEY.has(key) ? key : null;
}

/** True for a geo value that names a pooled area. */
export const isPooledAreaGeo = (geo: string | null | undefined, geoType?: string | null): boolean => pooledAreaKey(geo, geoType) !== null;

/** The shard id (file name) of a pool key: 'rural_pool_frontier'. A ':' is not a legal file name character on Windows. */
export const pooledAreaShardId = (key: string): string => `rural_pool_${key}`;

/** The id the pool's rows carry (`geography_id`): 'rural_pool:frontier'. */
export const pooledAreaRowId = (key: string): string => `rural_pool:${key}`;

/** The reader-facing name of a pool, or null for an unknown key. */
export const pooledAreaLabel = (key: string): string | null => BY_KEY.get(key)?.label ?? null;

/** Every pooled area, in the order the classification file lists them. */
export const POOLED_AREAS: readonly KnownPooledArea[] = KNOWN_POOLED_AREAS;

/** The /results address of a pooled area. */
export const pooledAreaHref = (key: string): string => `/results?geo=${encodeURIComponent(pooledAreaShardId(key))}&geoType=region`;
