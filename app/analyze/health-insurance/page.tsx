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
  title: 'Nebraska Health Insurance Disparities by Race — Uninsured Rate & Coverage Data',
  description:
    'Free data on health insurance disparities in Nebraska by race: uninsured rates, Medicaid enrollment, and healthcare access gaps. Compare all racial and ethnic groups using SAHIE and ACS data.',
  keywords: [
    'Nebraska uninsured rate by race',
    'Nebraska health insurance disparities',
    'Black Nebraska uninsured data',
    'Nebraska Medicaid enrollment by race',
    'health coverage gap Nebraska race',
    'health insurance access disparities Nebraska',
    'Uninsured Rate Access Panel Nebraska',
    'Health Disparity Screener Nebraska insurance',
    'Uninsured Rate Progress Nebraska HP2030',
    'HP2030 Multi-Metric Scorecard Nebraska health coverage',
    'Nebraska health insurance data by county',
    'Nebraska health insurance data by city',
    'Nebraska health insurance data by ZIP code',
    'uninsured rate Douglas County Nebraska',
    'Medicaid enrollment Lancaster County Nebraska',
    'health coverage gap Omaha Nebraska',
    'health insurance access Lincoln Nebraska',
    'Nebraska uninsured rate by county',
    'Nebraska health coverage by ZIP code',
    'health insurance equity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Health Insurance Disparities by Race',
    description: 'Free data on health insurance coverage and uninsured rate disparities in Nebraska by race.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/health-insurance',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Health Insurance Disparities by Race',
    description: 'Health insurance coverage and uninsured rate disparities in Nebraska by race.',
  },
  alternates: { canonical: 'https://neequityatlas.com/analyze/health-insurance' },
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
  { name: 'Health Insurance', url: 'https://neequityatlas.com/analyze/health-insurance' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Health Insurance Coverage by Race',
  description: 'Health insurance and uninsured rate indicators for Nebraska by race — sourced from SAHIE and ACS.',
  url: 'https://neequityatlas.com/analyze/health-insurance',
  keywords: ['Nebraska uninsured rate by race', 'Nebraska health insurance disparities', 'health coverage gap Nebraska'],
  domain: 'Health Insurance',
});

export default function AnalyzeHealthInsurancePage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Health Insurance' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Health Insurance Analysis</h1>
          <p className="page-header__lead">
            Explore uninsured rates, Medicaid enrollment, and healthcare access disparities by race across Nebraska — sourced from SAHIE and ACS 5-Year Estimates.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="health_insurance" />
    </main>
  );
}
