import type { IndicatorRow, HomeStats, Bill } from './types';

// Raw JSON type from export_portal_data_v2.py
type RawIndicatorRow = {
  indicator: string;
  indicator_id: string;
  year: number;
  raceth: string;
  raceth_label: string;
  geo_type: string;
  GEO_NAME: string;
  geo_code_long: string;
  measure: string;
  value: number | null;
};

export type GeoCrosswalkEntry = {
  geography_id: string;
  geography_type: string;
  name: string;
  parent_county: string;
  parent_cbsa: string;
};

function mapRaw(raw: RawIndicatorRow, domain: string): IndicatorRow {
  const yrRaw = typeof raw.year === 'string' ? parseInt(raw.year as unknown as string, 10) : raw.year;
  const yr = Number.isNaN(yrRaw) ? null : yrRaw;
  const val = typeof raw.value === 'string' ? parseFloat(raw.value as unknown as string) : raw.value;
  return {
    indicator_id: raw.indicator_id ?? raw.indicator,
    domain,
    geography_id: raw.geo_code_long,
    race_group: raw.raceth,
    value: Number.isNaN(val) ? null : val,
    year: yr ?? 0,
    moe: null,
    rse: null,
    rse_flag: false,
    suppressed: raw.value === null,
    suppression_reason: raw.value === null ? 'suppressed' : null,
    quality_tier: 'T3',
    z_score: null,
    p_value: null,
    fdr_significant: false,
    geography_level: raw.geo_type,
    vintage_year: yr,
    cohens_d: null,
    index_of_disparity: null,
    hp2030_benchmark: null,
  };
}

// Lazy-loaded domain files — imported statically for edge-compat
import healthRaw from '../public/data/geo_indicators_health.json';
import housingRaw from '../public/data/geo_indicators_housing.json';
import educationRaw from '../public/data/geo_indicators_education.json';
// geo_indicators_workforce.json is excluded: its rows are fully duplicated by the
// 5 economics sub-files (Employment, Job Growth, Occupational Segregation, Wages Median,
// Wages $15/hr) + Working Poor which appears in health.json. Including it inflates by 16,035.
import otherRaw from '../public/data/geo_indicators_other.json';
import econEmploymentRaw from '../public/data/geo_indicators_economics__employment.json';
import econWagesRaw from '../public/data/geo_indicators_economics__wages_median.json';
import econBusinessRaw from '../public/data/geo_indicators_economics__business_revenue.json';
import econJobGrowthRaw from '../public/data/geo_indicators_economics__job_growth.json';
import econOccupationalRaw from '../public/data/geo_indicators_economics__occupational_segregation.json';
import econWages15Raw from '../public/data/geo_indicators_economics__wages_15_hr_min.json';
import socialJusticeRaw from '../public/data/geo_indicators_social_justice.json';
import healthExpandedRaw from '../public/data/geo_indicators_health_expanded.json';
import educationKidscountRaw from '../public/data/geo_indicators_education_kidscount.json';
import criminalJusticeRaw from '../public/data/geo_indicators_criminal_justice.json';
import econFullCoverageRaw from '../public/data/geo_indicators_economics__full_coverage.json';
import housingExpandedRaw from '../public/data/geo_indicators_housing_expanded.json';
import educationExpandedRaw from '../public/data/geo_indicators_education_expanded.json';
import econUnbankedRaw from '../public/data/geo_indicators_economics__unbanked_households.json';
import econSnapRaw from '../public/data/geo_indicators_economics__snap_takeup.json';
import econQwiRaw from '../public/data/geo_indicators_economics__quarterly_earnings_qwi.json';
import demographicsRaw1 from '../public/data/geo_indicators_demographics_part1.json';
import demographicsRaw2 from '../public/data/geo_indicators_demographics_part2.json';
import demographicsRaw3 from '../public/data/geo_indicators_demographics_part3.json';
import socialJusticeJj2025Raw from '../public/data/geo_indicators_social_justice_jj2025.json';
import healthWonderMortalityRaw from '../public/data/geo_indicators_health_wonder_mortality.json';
import healthBrfssRaw from '../public/data/geo_indicators_health_brfss.json';
import econCommuteDisabilityRaw from '../public/data/geo_indicators_economics_commute_disability.json';
import geoCrosswalkRaw from '../public/data/geo_crosswalk.json';
import zctaRaw from '../public/data/geo_indicators_zcta.json';
import homeStatsRaw from '../public/data/home_stats.json';
import legislationRaw from '../public/data/legislation_bills.json';

let _allRows: IndicatorRow[] | null = null;

export function getAllRaceRows(): IndicatorRow[] {
  if (_allRows) return _allRows;
  _allRows = [
    ...(healthRaw as unknown as RawIndicatorRow[]).map(r => {
      const d = r.indicator_id.startsWith('nea_housing_precarity') ? 'housing'
        : r.indicator_id.startsWith('nea_poverty') ? 'social_justice'
        : r.indicator_id.startsWith('nea_working_poor') ? 'economics'
        : 'health';
      return mapRaw(r, d);
    }),
    ...(housingRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'housing')),
    ...(educationRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'education')),
    ...(otherRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'other')),
    ...(econEmploymentRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'economics')),
    ...(econWagesRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'economics')),
    ...(econBusinessRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'economics')),
    ...(econJobGrowthRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'economics')),
    ...(econOccupationalRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'economics')),
    ...(econWages15Raw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'economics')),
    ...(zctaRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'zcta')),
    ...(socialJusticeRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'social_justice')),
    ...(healthExpandedRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'health')),
    ...(educationKidscountRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'education')),
    ...(criminalJusticeRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'criminal_justice')),
    ...(econFullCoverageRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'economics')),
    ...(housingExpandedRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'housing')),
    ...(educationExpandedRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'education')),
    ...(econUnbankedRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'economics')),
    ...(econSnapRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'economics')),
    ...(econQwiRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'economics')),
    ...(demographicsRaw1 as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'demographics')),
    ...(demographicsRaw2 as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'demographics')),
    ...(demographicsRaw3 as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'demographics')),
    ...(socialJusticeJj2025Raw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'social_justice')),
    ...(healthWonderMortalityRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'health')),
    ...(healthBrfssRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'health')),
    ...(econCommuteDisabilityRaw as unknown as RawIndicatorRow[]).map(r => mapRaw(r, 'economics')),
  ];
  return _allRows;
}

export function getGeoCrosswalk(): GeoCrosswalkEntry[] {
  return geoCrosswalkRaw as unknown as GeoCrosswalkEntry[];
}

export function getHomeStats(): HomeStats {
  return homeStatsRaw as unknown as HomeStats;
}

export function getLegislationBills(): Bill[] {
  return legislationRaw as unknown as Bill[];
}
