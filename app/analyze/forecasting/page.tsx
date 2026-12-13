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
  title: 'Nebraska Equity Forecasting — Trend Projections by Race',
  description:
    'Racial equity trend projections and forecasting for Nebraska. Data coming soon — explore current equity indicators while forecasting data is being prepared.',
  keywords: [
    'Nebraska equity forecasting',
    'racial equity trends Nebraska',
    'Nebraska equity projections',
    'forecasting equity data Nebraska',
  ],
  openGraph: {
    title: 'Nebraska Equity Forecasting — Trend Projections by Race',
    description: 'Racial equity trend projections for Nebraska — data coming soon.',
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
  description: 'Racial equity trend projections for Nebraska — data coming soon.',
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
            Trend projections and equity forecasting data for Nebraska are being prepared. Use the indicators below to explore current equity data.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="forecasting" />
    </main>
  );
}
