export type IndicatorRow = {
  indicator_id: string;
  domain: string;
  geography_id: string;
  race_group: string;
  value: number | null;
  year: number;
};

export type EquityGapRow = {
  indicator_id: string;
  gap_score: number;
  white_value: number | null;
  black_value: number | null;
};
