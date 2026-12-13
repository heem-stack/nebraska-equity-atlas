import type { Metadata } from 'next';
import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import analyzeToolsRaw from '@/public/data/analyze_tools_data.json';
import zctagapsRaw from '@/public/data/equity_gap_by_zcta.json';
import countyAllraceRaw from '@/public/data/geo_indicators_acs_allrace_county.json';
import countyEducationRaw from '@/public/data/geo_indicators_education_allrace_county.json';
import countyHealthRaw from '@/public/data/geo_indicators_health_allrace_county.json';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeClient from '@/components/analyze-client';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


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

type AllraceItem = { indicator_id: string; race_code: string; value: number };
type CanonicalItem = { indicator_id: string; domain?: string; label?: string; black?: number | null; white?: number | null; rate_ratio?: number | null };
type ToolDataMap = Record<string, { allrace: AllraceItem[]; canonical?: CanonicalItem[] }>;

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];
const TOOL_DATA = analyzeToolsRaw as unknown as ToolDataMap;
const ZCTA_GAPS = zctagapsRaw as Record<string, number>;
const COUNTY_DATA = [
  ...(countyAllraceRaw as unknown as IndicatorRow[]),
  ...(countyEducationRaw as unknown as IndicatorRow[]),
  ...(countyHealthRaw as unknown as IndicatorRow[]),
].filter((r) => r.geography_id !== 'NE');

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

export default function AnalyzeForecastingPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Forecasting' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Equity Forecasting</h1>
          <p className="page-header__lead">
            Explore trend projections and equity forecasting data for Nebraska. Analyze historical patterns and current indicators across all racial and ethnic groups.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="economics" />
    </main>
  );
}
