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

// 2026-12-18: this used to attempt `fetch(`${BASE}/years`)` first and fall back to the hardcoded
// array below on failure. BASE (data.pprpinnovations.com/api) is not a real backend for this
// static-JSON site (confirmed: it's also not in the CSP connect-src allowlist, so every call
// threw a blocked-by-CSP console error, on every page load of /analyze) -- the fallback was
// already effectively the only value ever returned, so the fetch attempt served no purpose
// except guaranteeing that console error. Returns the fallback directly now; still async so
// analyze-client.tsx's existing `.then(setAvailableYears)` call site needs no change. 2025
// doesn't belong here: no ACS5 2025 release exists yet (confirmed 404) and no analyze-client
// indicator has 2025 data, so including it just offers a selectable year that always resolves
// to "not available".
export async function fetchAvailableYears(): Promise<number[]> {
  return [2018, 2019, 2020, 2021, 2022, 2023, 2024];
}
