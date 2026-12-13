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
  title: 'Nebraska Economic Disparities by Race — Income & Poverty Data',
  description:
    'Free data on racial economic disparities in Nebraska: household income, poverty rates, wealth gaps, unemployment, and financial hardship by race. Compare all racial and ethnic group economic outcomes across Nebraska geographies.',
  keywords: [
    'Nebraska economic disparities by race',
    'Nebraska income inequality by race',
    'Black Nebraska economic data',
    'Nebraska poverty rate by race',
    'Nebraska wealth gap racial',
    'economic equity Nebraska',
    'Nebraska unemployment by race',
    'economic disparity data Nebraska free',
    'Nebraska financial hardship race',
    'Income Inequality Decomposition Nebraska',
    'Labor Market Discrimination Index Nebraska',
    'Business Formation Gap Nebraska',
    'Credit Access Disparity HMDA Nebraska',
    'Economic Mobility Predictor Nebraska',
    'Nebraska economic data by county',
    'Nebraska economic data by city',
    'Nebraska economic data by ZIP code',
    'poverty rate Douglas County Nebraska',
    'poverty rate Lancaster County Nebraska',
    'income inequality Omaha Nebraska',
    'income inequality Lincoln Nebraska',
    'Nebraska poverty data by geography',
    'Nebraska unemployment rate by county',
    'economic disparity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Economic Disparities by Race — Income & Poverty Data',
    description:
      'Free data: racial economic disparities in Nebraska — household income, poverty rates, wealth gaps, and unemployment by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/economics',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Economic Disparities by Race',
    description: 'Free economic disparity data for Nebraska: income, poverty, and wealth gaps by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/economics',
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
  { name: 'Economic Disparities', url: 'https://neequityatlas.com/analyze/economics' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Economic Disparities by Race',
  description:
    'Race-disaggregated economic indicators for Nebraska: household income, poverty rates, wealth gaps, unemployment, and financial hardship — sourced from ACS, BLS, and federal economic data.',
  url: 'https://neequityatlas.com/analyze/economics',
  keywords: [
    'Nebraska economic disparities',
    'racial economic disparity Nebraska',
    'Nebraska income by race',
    'economic equity Nebraska data',
  ],
  domain: 'Economic Disparities',
});

export default function AnalyzeEconomicsPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Economics' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Economic Equity Analysis</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in income, poverty, wealth, and economic opportunity across Nebraska communities.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="economics" />
    </main>
  );
}
