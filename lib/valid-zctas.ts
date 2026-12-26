/**
 * valid-zctas.ts — Set of Nebraska ZCTAs that have a data shard (611).
 *
 * Read from public/data/zcta_ids.json, written by scripts/zcta-gap/build-zcta-gap.py from public/data/geo_shards/zcta. (It used to be
 * derived from equity_gap_by_zcta.json, a 582-key file that was not an equity gap and has no generator.)
 * Used in search-sidebar.tsx for instant ZIP validation to prevent
 * the 20-second results-page load for unknown ZIP codes (BUG-M1).
 */
import zctaIds from '@/public/data/zcta_ids.json';

export const VALID_NE_ZCTAS: ReadonlySet<string> = new Set(zctaIds as string[]);
