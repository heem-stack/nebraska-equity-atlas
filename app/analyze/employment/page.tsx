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
  title: 'Nebraska Economic & Employment Disparities by Race — Free Data',
  description:
    'Free data on racial economic disparities in Nebraska: median household income, unemployment rates, poverty rates, business formation, and credit access gaps. Compare Black, White, Hispanic, and other racial groups across Nebraska geographies.',
  keywords: [
    'Nebraska economic disparities by race',
    'Nebraska income disparity by race',
    'Nebraska unemployment rate by race',
    'Black Nebraska economic data',
    'Nebraska poverty rate by race',
    'Nebraska employment equity',
    'Nebraska business formation by race',
    'economic disparity data Nebraska free',
    'Nebraska income inequality by race',
    'Nebraska employment data by county',
    'Nebraska employment data by city',
    'Nebraska employment data by ZIP code',
    'unemployment rate Douglas County Nebraska',
    'unemployment rate Lancaster County Nebraska',
    'employment equity Omaha Nebraska',
    'employment equity Lincoln Nebraska',
    'Nebraska poverty rate by county',
    'Nebraska income by geography',
    'employment disparity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Economic & Employment Disparities by Race — Free Data',
    description:
      'Free data: racial economic disparities in Nebraska — income, unemployment, poverty, and business formation by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/employment',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Economic & Employment Disparities by Race',
    description: 'Free economic disparity data for Nebraska: income, unemployment, poverty, and business formation by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/employment',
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
  { name: 'Economic Disparities', url: 'https://neequityatlas.com/analyze/employment' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Economic & Employment Disparities by Race',
  description:
    'Race-disaggregated economic indicators for Nebraska: median household income, unemployment rates, poverty rates, business formation, and credit access — sourced from ACS, BLS, and HMDA.',
  url: 'https://neequityatlas.com/analyze/employment',
  keywords: [
    'Nebraska economic disparities',
    'racial economic disparity Nebraska',
    'Nebraska unemployment by race',
    'economic equity Nebraska data',
  ],
  domain: 'Economic Disparities',
});

export default function AnalyzeEmploymentPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Employment' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Employment & Economic Analysis</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in income, unemployment, business formation, and credit access across Nebraska.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="economics" />
    </main>
  );
}
