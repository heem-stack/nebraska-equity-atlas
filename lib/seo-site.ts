import homeStatsJson from '@/public/data/home_stats.json';

export const SITE_URL = 'https://neequityatlas.com';
export const SITE_NAME = 'Nebraska Equity Atlas';
export const ORG_NAME = 'PPRP Innovations';
export const ORG_URL = 'https://www.pprpinnovations.com/';
export const TERMS_URL = `${SITE_URL}/help#policies`;

// Site-wide totals. public/data/home_stats.json is refreshed from the data on every build by
// scripts/data-pull/wiring/build-home-stats.mjs (indicators = registry ids not superseded and not hidden,
// domains = the canonical domains of domains_meta.json, geographic units = geographies with a shard,
// rows = what Downloads serves, domains[] = per-domain indicator counts summing to totalIndicators), so these can never drift from the pages that show the same numbers.
export const totalIndicators: number = homeStatsJson.totalIndicators;
export const domainCount: number = homeStatsJson.totalDomains;
export const geoUnitCount: number = homeStatsJson.totalGeoUnits;
export const raceGroupCount: number = homeStatsJson.totalRaceGroups;
export const dataRowCount: number = homeStatsJson.totalDataRows;

/** "1,270": the count rounded to the nearest ten, for prose after the word "about". Never hardcode a count in copy. */
export function approxCount(n: number): string {
  const r = n >= 100 ? Math.round(n / 10) * 10 : n;
  return r.toLocaleString('en-US');
}

export const indicatorCountApprox: string = approxCount(totalIndicators);
export const geoUnitCountApprox: string = approxCount(geoUnitCount);
/** "14.7 million", from the row count Downloads serves. */
export const dataRowsApprox: string = `${(dataRowCount / 1e6).toFixed(1)} million`;

export interface SubjectDomain {
  /** Canonical domain id (home_stats.json domains[].domain), e.g. 'workforce_development'. */
  slug: string;
  label: string;
  indicatorCount: number;
}

/** The canonical domains, in canonical order, with the indicator counts build-home-stats.mjs derives from the registry. */
export const subjectDomains: SubjectDomain[] = homeStatsJson.domains
  .filter((d) => d.indicator_count > 0)
  .map((d) => ({ slug: d.domain, label: d.display_label, indicatorCount: d.indicator_count }));

export const SOURCE_LIST = 'the U.S. Census Bureau American Community Survey (ACS), the Bureau of Labor Statistics (BLS), FBI UCR, HUD, and the CDC';

export const ORG_DESCRIPTION = `${ORG_NAME} is a public policy research and practice organization based in Omaha, Nebraska.`;
