import type { Metadata } from 'next';
import trendsRaw from '@/public/data/canonical_trends_allrace.json';
import hp2030Raw from '@/public/data/hp2030_benchmarks.json';
import Breadcrumb from '@/components/breadcrumb';
import ForecastingClient from '@/components/forecasting-client';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';
import { trendYearRange, formatYearRange } from './year-range';


export const metadata: Metadata = {
  title: 'Nebraska Racial Equity Forecasting – 2030 Target Gap & Progress Tracking',
  description:
    'Racial equity trend projections for Nebraska: poverty rate 2030 targets, uninsured rate progress, graduation rate goals, and incarceration parity benchmarks. Use the HP2030 Multi-Metric Scorecard, Poverty Rate 2030 Target Gap, and Graduation Rate Progress tools.',
  keywords: [
    'Nebraska equity forecasting',
    'racial equity trends Nebraska',
    'Nebraska equity projections',
    'forecasting equity data Nebraska',
    'Poverty Rate 2030 Target Gap Nebraska',
    'Uninsured Rate Progress Nebraska',
    'Graduation Rate Progress Nebraska',
    'Incarceration Parity Goal Nebraska',
    'HP2030 Multi-Metric Scorecard Nebraska',
    'Nebraska Healthy People 2030 equity',
    'Nebraska equity goal tracking by race',
    'Nebraska racial disparity 2030 benchmarks',
    'Nebraska equity forecasting by county',
    'Nebraska equity forecasting by city',
    'equity projections Douglas County Nebraska',
    'racial equity goals Lancaster County Nebraska',
    'equity forecasting Omaha Nebraska',
    'equity projections Lincoln Nebraska',
    'Nebraska 2030 targets by county',
    'equity forecasting Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Racial Equity Forecasting – 2030 Target Gap & Progress Tracking',
    description: 'Track Nebraska racial equity progress toward 2030 goals: poverty, uninsured rates, graduation, and incarceration parity benchmarks by race.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/forecasting',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Equity Forecasting',
    description: 'Racial equity trend projections for Nebraska.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/forecasting',
  },
};

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Forecasting', url: 'https://neequityatlas.com/analyze/forecasting' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Equity Forecasting',
  description: 'Racial equity trend projections for Nebraska: 2030 target gaps, HP2030 scorecard, poverty rate progress, and graduation rate benchmarks by race.',
  url: 'https://neequityatlas.com/analyze/forecasting',
  keywords: ['Nebraska equity forecasting', 'racial equity trends Nebraska'],
  domain: 'Forecasting',
});

// The subtitle's year range is whatever the trend file holds, so it cannot go stale when the data is refreshed.
const trendRange = formatYearRange(trendYearRange(trendsRaw as unknown as { year: number }[]));

export default function AnalyzeForecastingPage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Forecasting' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Equity Forecasting</h1>
          <p className="page-header__lead">
            Racial equity trends ({trendRange}) and Healthy People 2030 target progress for Nebraska across all racial and ethnic groups.
          </p>
        </div>
      </header>
      <ForecastingClient
        trendsData={trendsRaw as Parameters<typeof ForecastingClient>[0]['trendsData']}
        hp2030Data={hp2030Raw as Parameters<typeof ForecastingClient>[0]['hp2030Data']}
      />
    </main>
  );
}
