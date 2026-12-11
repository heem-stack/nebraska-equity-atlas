// WARNING: This file calls getAllRaceRows() which bundles ~70 MiB of JSON data via static
// ES module imports in lib/data.ts. Never import from edge-runtime pages
// (export const runtime = 'edge'). Use lib/data-server-edge.ts for edge routes.
import type { IndicatorRow, HomeStats, Bill, GeoRow } from './types';
import { getAllRaceRows, getHomeStats, getLegislationBills, getGeoCrosswalk } from './data';

export function getRowsByGeo(geo: string): IndicatorRow[] {
  return getAllRaceRows().filter(r => r.geography_id === geo);
}

export function getRowsByDomain(domain: string): IndicatorRow[] {
  return getAllRaceRows().filter(r => r.domain === domain);
}

export function getDistinctGeographies(): string[] {
  return [...new Set(getAllRaceRows().map(r => r.geography_id))].filter(Boolean).sort();
}

export function getDistinctDomains(): string[] {
  return [...new Set(getAllRaceRows().map(r => r.domain))].filter(Boolean).sort();
}

export function getDistinctRaceGroups(): string[] {
  return [...new Set(getAllRaceRows().map(r => r.race_group))].filter(Boolean).sort();
}

export { getHomeStats, getLegislationBills, getGeoCrosswalk };
export type { IndicatorRow, HomeStats, Bill, GeoRow };
