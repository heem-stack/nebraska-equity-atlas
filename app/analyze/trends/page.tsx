import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import trendsData from '@/public/data/canonical_trends_allrace.json';
import Breadcrumb from '@/components/breadcrumb';
import TrendsClient from './trends-client';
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

// Merge base data with dedicated multi-year trends data (2019-2023)
const TRENDS_ROWS: IndicatorRow[] = [
  ...(canonicalAllrace as unknown as IndicatorRow[]),
  ...(trendsData as unknown as IndicatorRow[]),
];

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
    <main>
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
            Explore how race equity indicators have changed over time for Nebraska.
          </p>
        </div>
      </header>
      <TrendsClient data={TRENDS_ROWS} />
    </main>
  );
}
