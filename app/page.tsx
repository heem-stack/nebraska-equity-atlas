import type { Metadata } from 'next';
import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import TopicPills from '@/components/topic-pills';

const ZipSearch = dynamic(() => import('@/components/zip-search'), { ssr: false });
const HomeStats = dynamic(() => import('@/components/home-stats'), { ssr: false });
const NebraskaMap = dynamic(() => import('@/components/nebraska-map'), { ssr: false });
const RaceBarChart = dynamic(() => import('@/components/race-bar-chart'), { ssr: false });

export const runtime = 'edge';

export const metadata: Metadata = {
  title: { absolute: 'Nebraska Equity Atlas — Race, Equity & Disparity Data for Nebraska' },
  description:
    'Nebraska Equity Atlas: free public race and disparity data for Nebraska. 100+ indicators across health, economics, education, housing, and social justice — searchable by ZIP code, city, and county. Sourced from ACS, BLS, CDC, HUD, and FBI UCR.',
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
    'Omaha racial equity data',
    'Lincoln Nebraska race statistics',
    'Douglas County equity data',
    'Nebraska poverty by race',
    'Nebraska income disparity',
    'Nebraska race data free',
    'state of Black Nebraska data',
    'Nebraska race statistics 2024',
  ],
  openGraph: {
    title: 'Nebraska Equity Atlas — Race & Equity Data for Nebraska',
    description:
      'Explore 100+ race and equity indicators across Nebraska ZIP codes, cities, and counties. Free public data on health, economics, education, housing, and social justice.',
    type: 'website',
    url: 'https://neequityatlas.com',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Equity Atlas — Race & Equity Data for Nebraska',
    description: 'Explore 100+ race and equity indicators across Nebraska ZIP codes, cities, and counties.',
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
    'Free public race and disparity data for Nebraska. 100+ equity indicators across health, economics, education, housing, and social justice — searchable by ZIP code, city, and county. Sourced from U.S. Census ACS, BLS, CDC BRFSS, HUD CHAS, and FBI UCR.',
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
  spatialCoverage: 'Nebraska, United States',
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

        <section style={{ marginTop: '2.5rem' }}>
          <h2>Statewide Snapshot</h2>
          <p style={{ color: '#3d4551', fontSize: '0.95rem', marginBottom: '1rem' }}>
            Poverty Rate by race group — Nebraska statewide.
          </p>
          <Suspense fallback={null}>
            <RaceBarChart />
          </Suspense>
        </section>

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
