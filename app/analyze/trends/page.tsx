import Breadcrumb from '@/components/breadcrumb';
import TrendsDataLoader from './trends-data-loader';
import SeoIntro from '@/components/seo-intro';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Nebraska Equity Trends Over Time — Race Indicator Time Series',
  description:
    'Explore how racial equity indicators have changed over time in Nebraska. Time-series data on health, economic, education, and housing disparities by race group from ACS, BLS, and CDC.',
  keywords: [
    'Nebraska equity trends over time',
    'Nebraska race statistics time series',
    'racial disparity trends Nebraska',
    'Nebraska equity indicators historical',
    'Nebraska health disparity trends',
    'Nebraska economic equity trends',
    'Nebraska education equity trends by race',
    'Nebraska housing disparity trends',
    'Nebraska racial equity indicators ACS BLS CDC',
    'HP2030 Multi-Metric Scorecard Nebraska trends',
    'Nebraska racial disparity time series 2019 2023',
    'Nebraska equity trends by county',
    'Nebraska equity trends by city',
    'Nebraska equity trends by ZIP code',
    'equity indicator trends Douglas County Nebraska',
    'racial disparity trends Lancaster County Nebraska',
    'equity trends Omaha Nebraska',
    'equity trends Lincoln Nebraska',
    'Nebraska county level equity trends',
    'equity trends Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Equity Trends Over Time',
    description:
      'Explore time-series data on racial equity indicators in Nebraska across health, economics, education, and housing.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/trends',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Equity Trends Over Time',
    description: 'Time-series data on racial equity indicators in Nebraska.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/trends',
  },
};

const trendsDatasetLd = datasetJsonLd({
  name: 'Nebraska Racial Equity Trends — Historical Race Indicator Data',
  description:
    'Time-series data on how racial equity indicators have changed over time in Nebraska: health, economic, education, and housing disparities by race group from ACS, BLS, and CDC.',
  url: 'https://neequityatlas.com/analyze/trends',
  keywords: [
    'Nebraska equity trends over time',
    'Nebraska racial disparity trends',
    'racial equity time series Nebraska',
    'Nebraska health disparity trends',
    'Nebraska race statistics historical',
  ],
});

const trendsBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Nebraska Racial Equity Trends', url: 'https://neequityatlas.com/analyze/trends' },
]);

export default function TrendsPage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={trendsDatasetLd} />
      <JsonLd data={trendsBreadcrumbLd} />
      <Breadcrumb
        crumbs={[
          { label: 'Home', href: '/' },
          { label: 'Analyze', href: '/analyze' },
          { label: 'Trends' },
        ]}
      />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Racial Equity Trends</h1>
          <p className="page-header__lead">
            See whether racial equity gaps in Nebraska are growing or shrinking. Pick an indicator to chart how each race and ethnic group has changed over time.
          </p>
        </div>
      </header>
      <TrendsDataLoader />
      <SeoIntro
        heading="About these trends"
        linksLabel="Analyze Nebraska equity by topic"
        links={[
          { href: '/analyze/health', label: 'Health disparities' },
          { href: '/analyze/education', label: 'Education equity' },
          { href: '/analyze/economics', label: 'Economic disparities' },
          { href: '/analyze/housing', label: 'Housing disparities' },
          { href: '/analyze/compare', label: 'Compare two places' },
        ]}
      >
        <p>
          Each chart follows one Nebraska indicator across the years that have published data, with a line for every race and ethnic group and
          the state average for reference. Topics include health, economics, education and housing, drawn from public sources such as the
          American Community Survey (ACS), BLS, CDC and HUD. Where a year is missing, no data was published for that group.
        </p>
      </SeoIntro>
    </main>
  );
}
