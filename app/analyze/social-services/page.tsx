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
  title: 'Nebraska Social Services Disparities by Race — Poverty & Safety Net Data',
  description:
    'Free data on racial social services disparities in Nebraska: poverty rates, SNAP enrollment, housing instability, food insecurity, and public assistance access by race. Compare all racial and ethnic group outcomes across Nebraska geographies.',
  keywords: [
    'Nebraska social services disparities by race',
    'Nebraska poverty rate by race',
    'Black Nebraska social services data',
    'Nebraska SNAP enrollment by race',
    'Nebraska food insecurity by race',
    'social services equity Nebraska',
    'Nebraska public assistance by race',
    'social services disparity data Nebraska free',
    'Nebraska housing instability by race',
    'Poverty Rate 2030 Target Gap Nebraska',
    'Needs Statement Generator Nebraska social services',
    'Target Population Data Pull Nebraska poverty',
    'Economic Mobility Predictor Nebraska',
    'Racial Equity Index Scorecard Nebraska social',
    'Nebraska social services data by county',
    'Nebraska social services data by city',
    'Nebraska social services data by ZIP code',
    'poverty rate Douglas County Nebraska',
    'SNAP enrollment Lancaster County Nebraska',
    'food insecurity Omaha Nebraska',
    'social services access Lincoln Nebraska',
    'Nebraska public assistance by county',
    'Nebraska food insecurity by geography',
    'social services equity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Social Services Disparities by Race — Poverty & Safety Net Data',
    description:
      'Free data: racial social services disparities in Nebraska — poverty rates, SNAP, food insecurity, and public assistance access by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/social-services',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Social Services Disparities by Race',
    description: 'Free social services data for Nebraska: poverty rates, SNAP, food insecurity, and public assistance by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/social-services',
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
  { name: 'Social Services Disparities', url: 'https://neequityatlas.com/analyze/social-services' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Social Services Disparities by Race',
  description:
    'Race-disaggregated social services indicators for Nebraska: poverty rates, SNAP enrollment, food insecurity, housing instability, and public assistance access — sourced from ACS, USDA, and HUD data.',
  url: 'https://neequityatlas.com/analyze/social-services',
  keywords: [
    'Nebraska social services disparities',
    'racial poverty disparity Nebraska',
    'Nebraska SNAP by race',
    'social services equity Nebraska data',
  ],
  domain: 'Social Services Disparities',
});

export default function AnalyzeSocialServicesPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Social Services' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Social Services Equity Analysis</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in poverty rates, food security, public assistance access, and housing stability across Nebraska communities.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="social_services" />
    </main>
  );
}
