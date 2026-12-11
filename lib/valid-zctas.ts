/**
 * valid-zctas.ts — Set of Nebraska ZCTAs that have equity data.
 *
 * Derived from public/data/equity_gap_by_zcta.json (582 ZCTAs).
 * Used in search-sidebar.tsx for instant ZIP validation to prevent
 * the 20-second results-page load for unknown ZIP codes (BUG-M1).
 */
import equityGapByZcta from '@/public/data/equity_gap_by_zcta.json';

export const VALID_NE_ZCTAS: ReadonlySet<string> = new Set(Object.keys(equityGapByZcta));
