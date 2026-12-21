import { SITE_URL, ORG_NAME, ORG_URL, ORG_DESCRIPTION, TERMS_URL } from '@/lib/seo-site';

// Single site-wide graph. Pages reference these nodes by @id instead of redeclaring them.
// license/temporalCoverage were removed: the previous values (CC BY 4.0, 2015/2024) contradicted
// the Terms of Use at /help#policies (compilation copyright, non-commercial use, required
// attribution) and the indicator vintages actually served (some run to 2025).
export function buildSiteGraph() {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${SITE_URL}/#website`,
        name: 'Nebraska Equity Atlas',
        url: SITE_URL,
        description:
          'Race and ethnicity equity data for Nebraska ZIP codes, cities, and counties. Public data on health, economics, education, housing, and social justice disparities.',
        inLanguage: 'en-US',
        publisher: { '@id': `${SITE_URL}/#organization` },
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${SITE_URL}/results?geo={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@type': 'Organization',
        '@id': `${SITE_URL}/#organization`,
        name: ORG_NAME,
        url: ORG_URL,
        description: ORG_DESCRIPTION,
        areaServed: { '@type': 'AdministrativeArea', name: 'Nebraska' },
        contactPoint: {
          '@type': 'ContactPoint',
          contactType: 'research',
          email: 'info@pprpinnovations.com',
          areaServed: 'Nebraska',
        },
      },
      {
        '@type': 'DataCatalog',
        '@id': `${SITE_URL}/#datacatalog`,
        name: 'Nebraska Equity Atlas Data Catalog',
        description: `Catalog of race-disaggregated equity data for Nebraska, covering health, economics, education, housing, and social justice disparities across the state, counties, cities, and ZIP codes. Sources include the U.S. Census Bureau ACS, CDC BRFSS, BLS, HUD CHAS, and FBI UCR.`,
        url: SITE_URL,
        creator: { '@id': `${SITE_URL}/#organization` },
        publisher: { '@id': `${SITE_URL}/#organization` },
        spatialCoverage: 'Nebraska, United States',
        isAccessibleForFree: true,
        usageInfo: TERMS_URL,
        dataset: [{ '@id': `${SITE_URL}/#dataset` }],
      },
      {
        '@type': 'Dataset',
        '@id': `${SITE_URL}/#dataset`,
        name: 'Nebraska Equity Atlas Dataset',
        description:
          'Race-disaggregated equity indicators for Nebraska, its counties, cities, and ZIP codes, covering health, economic, education, housing, and social justice disparities.',
        url: `${SITE_URL}/downloads`,
        creator: { '@id': `${SITE_URL}/#organization` },
        publisher: { '@id': `${SITE_URL}/#organization` },
        includedInDataCatalog: { '@id': `${SITE_URL}/#datacatalog` },
        spatialCoverage: 'Nebraska, United States',
        isAccessibleForFree: true,
        usageInfo: TERMS_URL,
        measurementTechnique:
          'U.S. Census American Community Survey, CDC BRFSS, Bureau of Labor Statistics, HUD CHAS, FBI UCR',
        variableMeasured: [
          'Poverty rate by race',
          'Unemployment rate by race',
          'Uninsured rate by race',
          'Graduation rate by race',
          'Infant mortality by race',
          'Median household income by race',
          'Housing cost burden by race',
        ],
        distribution: [
          { '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: `${SITE_URL}/downloads` },
          { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${SITE_URL}/downloads` },
        ],
      },
    ],
  };
}
