import type { Metadata } from 'next';
import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import TopicPills from '@/components/topic-pills';
import { getDomainCatalog } from '@/lib/canonical/domains';

const ZipSearch = dynamic(() => import('@/components/zip-search'), { ssr: false });
const HomeStats = dynamic(() => import('@/components/home-stats'), { ssr: false });
const NebraskaMap = dynamic(() => import('@/components/nebraska-map'), { ssr: false });

export const runtime = 'edge';

// Was a hand-typed "100+" in every description/OG/Twitter/JSON-LD string below -- confirmed
// stale by a direct breadth audit: the live catalog (home-stats.tsx's own on-page tile, derived
// the same way) currently totals 597 real indicators, so the SEO copy understated the site's
// actual breadth by nearly 6x to every search engine and social-share preview. Rounded down to
// the nearest 100 (same exclusion of the non-subject 'zcta' bucket home-stats.tsx already
// applies) instead of hardcoding the exact live number, so normal single-digit catalog changes
// don't require touching this file again, while staying always-true and self-correcting as the
// catalog grows the same way the on-page stat tile already does.
const NON_SUBJECT_DOMAIN_SLUGS = ['zcta'];
const totalIndicators = getDomainCatalog()
  .filter((d) => d.indicatorCount > 0 && !NON_SUBJECT_DOMAIN_SLUGS.includes(d.slug))
  .reduce((sum, d) => sum + d.indicatorCount, 0);
const indicatorCountClaim = `${Math.floor(totalIndicators / 100) * 100}+`;

export const metadata: Metadata = {
  title: { absolute: 'Nebraska Equity Atlas — Race, Equity & Disparity Data for Nebraska' },
  description:
    `Nebraska Equity Atlas: free public race and disparity data for Nebraska at state, county, city, and ZIP code level. ${indicatorCountClaim} indicators across health, economics, education, housing, and social justice — searchable by ZIP code, city, and county. All 93 Nebraska counties covered. Sourced from ACS, BLS, CDC, HUD, and FBI UCR.`,
  keywords: [
    'Nebraska equity data',
    'Nebraska racial equity',
    'Nebraska disparity data',
    'Black Nebraska',
    'Black Nebraska data',
    'Nebraska race statistics by county',
    'Nebraska equity atlas',
    'racial disparities Nebraska',
    'Nebraska racial disparities 2024',
    'Nebraska health disparities by race',
    'Nebraska economic disparities',
    'Nebraska equity indicators',
    'race data Nebraska ZIP code',
    'Nebraska ACS race data',
    'Nebraska equity data by county',
    'Nebraska equity data by city',
    'Nebraska equity data by ZIP code',
    'Nebraska race data state level',
    'Nebraska race data county level',
    'Nebraska race data city level',
    'Nebraska race data ZIP code level',
    'Nebraska data Douglas County',
    'Nebraska data Lancaster County',
    'Nebraska data Sarpy County',
    'Nebraska data Hall County',
    'Nebraska data Buffalo County',
    'Nebraska data Madison County',
    'Nebraska data Scotts Bluff County',
    'Nebraska data Adams County',
    'Nebraska data Dakota County',
    'Nebraska data Dodge County',
    'Omaha racial equity data',
    'Lincoln Nebraska race statistics',
    'Grand Island Nebraska data',
    'Kearney Nebraska equity data',
    'Fremont Nebraska race data',
    'Norfolk Nebraska equity data',
    'North Platte Nebraska data',
    'Columbus Nebraska race data',
    'Bellevue Nebraska equity data',
    'South Sioux City Nebraska data',
    'Nebraska data ZIP code 68001 68102 68501',
    'Nebraska equity data by ZIP 68000 69000',
    'Nebraska race data by geography',
    'Douglas County equity data',
    'Lancaster County equity data',
    'Nebraska poverty by race county',
    'Nebraska income disparity county level',
    'Nebraska race data free',
    'state of Black Nebraska data',
    'Nebraska race statistics 2024',
  ],
  openGraph: {
    title: 'Nebraska Equity Atlas — Race & Equity Data for Nebraska',
    description:
      `Explore ${indicatorCountClaim} race and equity indicators across Nebraska ZIP codes, cities, and counties. Free public data on health, economics, education, housing, and social justice.`,
    type: 'website',
    url: 'https://neequityatlas.com',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Equity Atlas — Race & Equity Data for Nebraska',
    description: `Explore ${indicatorCountClaim} race and equity indicators across Nebraska ZIP codes, cities, and counties.`,
  },
  alternates: {
    canonical: 'https://neequityatlas.com',
  },
};

const homeDatasetJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'DataCatalog',
  '@id': 'https://neequityatlas.com/#datacatalog',
  name: 'Nebraska Equity Atlas — Race & Disparity Data Catalog',
  description:
    `Free public race and disparity data for Nebraska. ${indicatorCountClaim} equity indicators across health, economics, education, housing, and social justice — searchable by ZIP code, city, and county. Sourced from U.S. Census ACS, BLS, CDC BRFSS, HUD CHAS, and FBI UCR.`,
  url: 'https://neequityatlas.com',
  keywords: [
    'Nebraska racial equity',
    'racial disparities Nebraska',
    'Nebraska disparity data',
    'Black Nebraska data',
    'Nebraska health disparities',
    'Nebraska economic disparities',
    'Nebraska race statistics',
    'equity indicators Nebraska',
    'Nebraska poverty by race',
    'Nebraska income by race',
    'Nebraska graduation rate by race',
    'Nebraska infant mortality by race',
    'Nebraska equity data free',
    'Omaha racial equity data',
    'Premature Death Gap Calculator Nebraska',
    'Health Disparity Screener Nebraska',
    'Uninsured Rate Access Panel Nebraska',
    'Mental Health Resource Gap Nebraska',
    'Environmental Burden Index Nebraska',
    'Segregation Index Nebraska',
    'Transit Equity Analyzer Nebraska',
    'Green Space Access Nebraska',
    'Displacement Risk Score Nebraska',
    'Infrastructure Investment Gap Nebraska',
    'Income Inequality Decomposition Nebraska',
    'Labor Market Discrimination Index Nebraska',
    'Business Formation Gap Nebraska',
    'Credit Access Disparity HMDA Nebraska',
    'Economic Mobility Predictor Nebraska',
    'Needs Statement Generator Nebraska',
    'Target Population Data Pull Nebraska',
    'Comparable Outcomes Database Nebraska',
    'Budget Justification Builder Nebraska',
    'Logic Model Validator Nebraska',
    'Disparate Impact Calculator Nebraska',
    'Discrimination Evidence Compiler Nebraska',
    'Fair Housing Violation Screener Nebraska',
    'Title VI Compliance Checker Nebraska',
    'Pattern Practice Documenter Nebraska',
    'Juvenile Justice Disparity Calculator Nebraska',
    'Incarceration Rate Gap Nebraska',
    'Crime Victim Arrest Profile Nebraska',
    'Traffic Stop Disparity Index Nebraska',
    'Criminal Justice Needs Statement Nebraska',
    'Poverty Rate 2030 Target Gap Nebraska',
    'Uninsured Rate Progress Nebraska',
    'Graduation Rate Progress Nebraska',
    'Incarceration Parity Goal Nebraska',
    'HP2030 Multi-Metric Scorecard Nebraska',
    'Geographic Equity Profile Nebraska',
    'Housing Economic Spatial Analysis Nebraska',
    'Education Access by Location Nebraska',
    'Regional Health Access Nebraska',
    'Geographic Needs Statement Nebraska',
    'Racial Population Profile Nebraska',
    'Age Household Structure Nebraska',
    'Educational Attainment by Race Nebraska',
    'Nativity Immigration Profile Nebraska',
    'Racial Equity Index Scorecard Nebraska',
    'Demographics Needs Statement Nebraska',
    'Voter Registration Turnout Gap Nebraska',
    'Political Representation Gap Nebraska',
    'Civic Participation Index Nebraska',
    'Civic Infrastructure Assessment Nebraska',
    'Civic Engagement Needs Statement Nebraska',
  ],
  creator: {
    '@type': 'Organization',
    '@id': 'https://neequityatlas.com/#organization',
    name: 'PPRP Innovations',
    url: 'https://neequityatlas.com',
  },
  spatialCoverage: [
    { '@type': 'Place', name: 'Nebraska', containedInPlace: { '@type': 'Country', name: 'United States' } },
    { '@type': 'AdministrativeArea', name: 'Douglas County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Lancaster County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Sarpy County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Hall County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Buffalo County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Dodge County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Madison County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Scotts Bluff County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Adams County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Dakota County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Platte County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Cass County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Gage County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'York County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Seward County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Dawson County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Lincoln County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Thurston County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Cherry County, Nebraska' },
    { '@type': 'AdministrativeArea', name: 'Custer County, Nebraska' },
    { '@type': 'City', name: 'Omaha, Nebraska' },
    { '@type': 'City', name: 'Lincoln, Nebraska' },
    { '@type': 'City', name: 'Bellevue, Nebraska' },
    { '@type': 'City', name: 'Grand Island, Nebraska' },
    { '@type': 'City', name: 'Kearney, Nebraska' },
    { '@type': 'City', name: 'Fremont, Nebraska' },
    { '@type': 'City', name: 'Hastings, Nebraska' },
    { '@type': 'City', name: 'Norfolk, Nebraska' },
    { '@type': 'City', name: 'North Platte, Nebraska' },
    { '@type': 'City', name: 'Columbus, Nebraska' },
    { '@type': 'City', name: 'South Sioux City, Nebraska' },
    { '@type': 'City', name: 'Scottsbluff, Nebraska' },
    { '@type': 'City', name: 'Beatrice, Nebraska' },
    { '@type': 'City', name: 'Lexington, Nebraska' },
    { '@type': 'City', name: 'Schuyler, Nebraska' },
  ],
  variableMeasured: [
    { '@type': 'PropertyValue', name: 'State-level', description: 'Nebraska statewide racial equity indicators' },
    { '@type': 'PropertyValue', name: 'County-level', description: 'County-level racial equity data for all 93 Nebraska counties' },
    { '@type': 'PropertyValue', name: 'City/Place-level', description: 'City and place-level racial equity data for 35+ Nebraska cities' },
    { '@type': 'PropertyValue', name: 'ZIP Code (ZCTA)', description: 'ZIP code tabulation area racial equity data for Nebraska ZCTAs 68001–69399' },
  ],
  temporalCoverage: '2015/2024',
  isAccessibleForFree: true,
  license: 'https://creativecommons.org/licenses/by/4.0/',
  measurementTechnique: 'U.S. Census ACS, CDC BRFSS, Bureau of Labor Statistics, HUD CHAS, FBI UCR',
  about: [
    'Racial equity in Nebraska',
    'Health disparities by race',
    'Economic disparities by race',
    'Education outcomes by race',
    'Housing disparities by race',
  ],
};

export default function Home() {
  return (
    <main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(homeDatasetJsonLd) }}
      />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Equity Atlas</h1>
          <p className="page-header__lead">
            Explore race and ethnicity equity data across Nebraska ZIP codes, cities, and counties.
            All data is publicly sourced from ACS, BLS, FBI UCR, HUD, and CDC.
          </p>
        </div>
      </header>

      <div className="container" style={{ paddingTop: '2rem', paddingBottom: '4rem' }}>
        <section>
          <h2>Find equity data for your community</h2>
          <Suspense fallback={null}>
            <ZipSearch />
          </Suspense>
        </section>

        <section style={{ marginTop: '2.5rem' }}>
          <h2>Nebraska Equity Map</h2>
          <p style={{ color: '#3d4551', fontSize: '0.95rem', marginBottom: '1rem' }}>
            County-level equity data. Click a county or ZIP code to explore indicators.
          </p>
          <Suspense fallback={<div style={{ height: '420px', background: '#f0f4f8', borderRadius: '4px' }} aria-label="Loading map…" />}>
            <NebraskaMap />
          </Suspense>
        </section>

        <Suspense fallback={null}>
          <HomeStats />
        </Suspense>

        {/* 2026-12-17 (home-audit): removed the "Statewide Snapshot" section (race-bar-chart.tsx)
            -- it duplicated HomeStats' own "Key Equity Gaps" section immediately above with less
            information (2 of the same 5 indicators, fewer race groups visible at once, no rate
            ratios), confirmed live. Keeping both showed every shared indicator twice on the page
            for no benefit; removed the redundant, lower-fidelity copy rather than the richer one. */}

        <section style={{ marginTop: '3rem' }}>
          <h2>Explore by topic</h2>
          <p style={{ color: '#3d4551', fontSize: '0.95rem' }}>
            Select a domain to filter indicators in the Search view.
          </p>
          <TopicPills />
        </section>
      </div>
    </main>
  );
}
