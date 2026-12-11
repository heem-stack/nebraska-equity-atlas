// Edge-safe data access — uses fetch() against /public/data/ assets instead of
// bundling 70 MiB of JSON via static ES module imports (lib/data.ts).
// Safe to import from pages/components with `export const runtime = 'edge'`.

type DownloadsMeta = {
  totalRows: number;
  totalIndicators: number;
  totalDomains: number;
  indicators: Array<{ id: string; domain: string; rowCount: number }>;
  domainFiles: Record<string, string[]>;
};

type GeoCrosswalkEntry = {
  geography_id: string;
  geography_type: string;
  name: string;
  parent_county?: string;
  parent_cbsa?: string;
};

// Fetches the downloads meta manifest; pass baseUrl in edge environments where
// relative URLs are not resolved (e.g. Worker fetch requires an origin).
async function fetchDownloadsMeta(baseUrl = ''): Promise<DownloadsMeta> {
  const res = await fetch(`${baseUrl}/data/downloads_meta.json`);
  if (!res.ok) throw new Error(`Failed to fetch downloads_meta.json: ${res.status}`);
  return res.json() as Promise<DownloadsMeta>;
}

/** Distinct domain names derived from the downloads manifest. */
export async function getDistinctDomainsEdge(baseUrl = ''): Promise<string[]> {
  const meta = await fetchDownloadsMeta(baseUrl);
  return Object.keys(meta.domainFiles).sort();
}

/** Distinct geography IDs from geo_crosswalk.json (1 139 entries). */
export async function getDistinctGeographiesEdge(baseUrl = ''): Promise<string[]> {
  const res = await fetch(`${baseUrl}/data/geo_crosswalk.json`);
  if (!res.ok) throw new Error(`Failed to fetch geo_crosswalk.json: ${res.status}`);
  const rows = (await res.json()) as GeoCrosswalkEntry[];
  return rows.map(r => r.geography_id).filter(Boolean).sort();
}

/** Geography entries (id + name + type) from geo_crosswalk.json. */
export async function getGeoCrosswalkEdge(baseUrl = ''): Promise<GeoCrosswalkEntry[]> {
  const res = await fetch(`${baseUrl}/data/geo_crosswalk.json`);
  if (!res.ok) throw new Error(`Failed to fetch geo_crosswalk.json: ${res.status}`);
  return res.json() as Promise<GeoCrosswalkEntry[]>;
}

/**
 * Race groups are a fixed vocabulary in this dataset.
 * Avoids loading any indicator file just to discover them.
 */
export function getDistinctRaceGroupsEdge(): string[] {
  return ['Asian', 'Black', 'Hispanic', 'Native American', 'Two or More Races', 'White'];
}

/**
 * Fetch all indicator rows for a single domain by loading only that domain's
 * shard file(s) listed in downloads_meta.json.
 * Returns raw parsed JSON rows; shape matches the geo_indicators_*.json files.
 */
export async function getRowsByDomainEdge(
  domain: string,
  baseUrl = '',
): Promise<unknown[]> {
  const meta = await fetchDownloadsMeta(baseUrl);
  const files = meta.domainFiles[domain];
  if (!files?.length) return [];

  const results = await Promise.all(
    files.map(async path => {
      const res = await fetch(`${baseUrl}${path}`);
      if (!res.ok) return [];
      return res.json() as Promise<unknown[]>;
    }),
  );
  return results.flat();
}

/**
 * Returns the domains available for a given geography_type.
 * Lightweight — only downloads_meta.json is fetched.
 */
export async function getAvailableDomainsEdge(baseUrl = ''): Promise<string[]> {
  return getDistinctDomainsEdge(baseUrl);
}
