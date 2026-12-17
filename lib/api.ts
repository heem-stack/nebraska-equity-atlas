const BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'https://data.pprpinnovations.com/api';

export interface HeadlineIndicator {
  indicator_id: string;
  label: string;
  domain: string;
  black: number | null;
  white: number | null;
  rate_ratio: number | null;
  unit: string;
  vintage?: string;
}

export interface DomainSummary {
  domain: string;
  indicator_count: number;
  avg_rate_ratio: number;
}

export interface SummaryResponse {
  total_indicators: number;
  domains: number;
  race_groups: number;
  geo_units: number;
  headline_indicators?: HeadlineIndicator[];
  domain_summary?: DomainSummary[];
}

export interface ApiIndicatorRow {
  indicator_id: string;
  label: string;
  domain: string;
  geography_id: string;
  raceth: string;
  value: number | null;
  unit?: string;
  vintage?: string;
}

export interface DomainCount {
  domain: string;
  indicator_count: number;
}

export interface GeoLookup {
  geo_id: string;
  geo_type: string;
  name: string;
}

export interface DisparityRow {
  geo_code: string;
  geo_name: string;
  domain: string;
  iod_score: number | null;
  quintile: number | null;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${BASE}${path}`;
  const res = await fetch(url, { next: { revalidate: 3600 }, ...init });
  if (!res.ok) throw new Error(`API ${res.status}: ${path}`);
  return res.json() as Promise<T>;
}

export function fetchSummary(geo = 'state', raceth = 'all') {
  return apiFetch<SummaryResponse>(`/summary?geo=${encodeURIComponent(geo)}&raceth=${encodeURIComponent(raceth)}`);
}

export function fetchIndicators(id: string, params?: Record<string, string>) {
  const qs = params ? '&' + new URLSearchParams(params).toString() : '';
  return apiFetch<{ rows: ApiIndicatorRow[] }>(`/indicators/${encodeURIComponent(id)}?${qs}`);
}

export function fetchDomainCounts() {
  return apiFetch<DomainCount[]>('/domains/counts');
}

export function fetchGeoLookup(query: string) {
  return apiFetch<GeoLookup[]>(`/geo/lookup?q=${encodeURIComponent(query)}`);
}

export function fetchDisparity(geo = 'county', domain = 'all') {
  return apiFetch<DisparityRow[]>(`/index/disparity?geo=${encodeURIComponent(geo)}&domain=${encodeURIComponent(domain)}`);
}

export async function fetchAvailableYears(): Promise<number[]> {
  try {
    const res = await fetch(`${BASE}/years`, { next: { revalidate: 3600 } });
    if (!res.ok) throw new Error('failed');
    return res.json();
  } catch {
    // BASE (data.pprpinnovations.com/api) is not a real backend for this static-JSON site --
    // this fallback is effectively the only value ever returned. 2025 doesn't belong here: no
    // ACS5 2025 release exists yet (confirmed 404) and no analyze-client indicator has 2025 data,
    // so including it just offers a selectable year that always resolves to "not available".
    return [2018, 2019, 2020, 2021, 2022, 2023, 2024];
  }
}
