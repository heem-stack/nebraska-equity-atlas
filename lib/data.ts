import type { IndicatorRow } from './types';
import canonicalAllrace from '../public/data/canonical_extended_allrace.json';
import geoCrosswalk from '../public/data/geo_crosswalk.json';

export type GeoCrosswalkEntry = {
  geography_id: string;
  geography_type: string;
  name: string;
  parent_county: string;
  parent_cbsa: string;
};

export function getAllRaceRows(): IndicatorRow[] {
  return canonicalAllrace as IndicatorRow[];
}

export function getGeoCrosswalk(): GeoCrosswalkEntry[] {
  return geoCrosswalk as GeoCrosswalkEntry[];
}
