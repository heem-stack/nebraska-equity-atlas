export type IndicatorRow = {
  indicator_id: string; domain: string;
  geography_id: string; race_group: string;
  value: number | null; year: number;
  moe: number | null; rse: number | null; rse_flag: boolean;
  suppressed: boolean; suppression_reason: string | null;
  quality_tier: 'T1' | 'T2' | 'T3' | 'T4';
  z_score: number | null; p_value: number | null; fdr_significant: boolean;
  geography_level: string; vintage_year: number | null;
  cohens_d: number | null; index_of_disparity: number | null;
  hp2030_benchmark: number | null;
};

export type EquityGapRow = {
  indicator_id: string; domain: string;
  gap_score: number;
  white_value: number | null; black_value: number | null;
  rate_ratio: number | null;
  ci_lower: number | null; ci_upper: number | null;
};

export type GeoRow = {
  geoid: string;
  geo_type: 'ZCTA' | 'tract' | 'county' | 'place';
  geo_name: string; label: string;
};

export type AnalyzeToolData = {
  tool_id: string;
  tool_name: string;
  domain: string;
  rows: Record<string, unknown>[];
  generated_at: string;
};

export type EquityGapEntry = {
  indicator_id: string; label: string; domain: string;
  black: number | null; white: number | null;
  rate_ratio: number | null; unit: string;
};

export type DomainSummary = {
  domain: string; indicator_count: number; avg_rate_ratio: number;
};

export type HeadlineIndicator = {
  indicator_id: string; label: string; domain: string;
  black: number | null; white: number | null;
  rate_ratio: number | null; unit: string; vintage: string;
};

export type HomeStats = {
  total_indicators: number;
  domains: number;
  race_groups: number;
  geo_units: number;
  equity_gaps: EquityGapEntry[];
  domain_summary: DomainSummary[];
  headline_indicators: HeadlineIndicator[];
};

export type Bill = {
  bill_id: number; bill_number: string;
  title: string; description: string | null;
  status: string;
  url: string;
  last_action: string; last_action_date: string;
  keywords: string[];
  bill_type?: string; body?: string; equity_keyword?: string;
};

export const RACE_COLORS: Record<string, string> = {
  black: '#1E3A5F',
  white: '#6B7280',
  hispanic: '#92400E',
  asian: '#065F46',
  aian: '#7C3D12',
  nhpi: '#1E40AF',
  multiracial: '#5B21B6',
};
