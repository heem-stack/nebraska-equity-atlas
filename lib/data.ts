import homeStatsData from '@/public/data/home_stats.json';
import canonicalAllraceData from '@/public/data/canonical_extended_allrace.json';
import geoCrosswalkData from '@/public/data/geo_crosswalk.json';
import legislationData from '@/public/data/legislation_bills.json';
import type { HomeStats, IndicatorRow, Bill } from '@/lib/types';

export type GeoCrosswalkEntry = {
  geography_id: string;
  geography_type: string;
  name: string;
  parent_county: string;
  parent_cbsa: string;
};

export function getHomeStats(): HomeStats {
  return homeStatsData as HomeStats;
}

export function getAllRaceRows(): IndicatorRow[] {
  return canonicalAllraceData as unknown as IndicatorRow[];
}

export function getGeoCrosswalk(): GeoCrosswalkEntry[] {
  return geoCrosswalkData as unknown as GeoCrosswalkEntry[];
}

export function getLegislationBills(): Bill[] {
  return legislationData as unknown as Bill[];
}
