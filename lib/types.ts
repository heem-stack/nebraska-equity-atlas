export interface DomainSummaryEntry {
  domain: string;
  indicator_count: number;
  avg_rate_ratio: number;
}

export interface EquityGapEntry {
  indicator_id: string;
  label: string;
  domain: string;
  black: number;
  white: number;
  rate_ratio: number;
  unit: string;
}

export interface HeadlineIndicator extends EquityGapEntry {
  vintage: string;
}

export interface HomeStats {
  total_indicators: number;
  domains: number;
  race_groups: number;
  geo_units: number;
  equity_gaps?: EquityGapEntry[];
  domain_summary?: DomainSummaryEntry[];
  headline_indicators?: HeadlineIndicator[];
}

export interface IndicatorRow {
  indicator_id: string;
  domain: string;
  geography_id: string;
  race_group: string;
  value: number | null;
  year: number;
  label?: string;
  race_code?: string;
  race_label?: string;
  unit?: string;
  vintage?: string;
  vintage_year?: number | null;
  source_file?: string;
  moe?: number | null;
  rse?: number | null;
  rse_flag?: boolean;
  suppressed?: boolean;
  suppression_reason?: string | null;
  quality_tier?: string;
  z_score?: number | null;
  p_value?: number | null;
  fdr_significant?: boolean;
  geography_level?: string;
  cohens_d?: number | null;
  index_of_disparity?: number | null;
  hp2030_benchmark?: number | null;
  rate_ratio?: number;
  equity_gap_score?: number;
  /** Sample count — used for 95% CI of ln(RR) via Poisson SE approximation */
  n?: number | null;
}

export interface EquityGapRow {
  indicator_id: string;
  gap_score: number;
  white_value: number | null;
  black_value: number | null;
}

export interface Bill {
  id: string;
  number: string;
  title: string;
  description?: string;
  session: string;
  status: string;
  domains: string[];
  summary: string;
  introduced: string;
  sponsor: string;
  chamber: string;
  lastAction: string;
  equity_domain?: string;
  equity_flagged?: boolean;
  equity_keyword?: boolean;
  url?: string;
}

export interface GeoRow {
  geography_id: string;
  geography_type?: string;
  name?: string;
  parent_county?: string;
  parent_cbsa?: string;
}

export const RACE_COLORS: { [key: string]: string } = {
  black: '#1a4480',
  white: '#71767a',
  hispanic: '#d54309',
  asian: '#00a398',
  aian: '#8b5e0a',
  nhpi: '#5c5c8a',
  multiracial: '#54278f',
  people_of_color: '#2e6da4',
  other: '#9e9e9e',
  ne_state_avg: '#6B7280',
};
