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
  title: 'Nebraska Policy & Legislation Equity Data by Race',
  description:
    'Policy and legislation equity data for Nebraska by race. Data coming soon — explore current equity indicators while policy-legislation data is being prepared.',
  keywords: [
    'Nebraska policy equity data',
    'legislation equity Nebraska by race',
    'Nebraska policy disparities',
    'policy legislation equity Nebraska',
  ],
  openGraph: {
    title: 'Nebraska Policy & Legislation Equity Data by Race',
    description: 'Policy and legislation equity data for Nebraska by race — data coming soon.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/policy-legislation',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Policy & Legislation Equity',
    description: 'Policy and legislation equity disparities in Nebraska by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/policy-legislation',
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
  { name: 'Policy & Legislation', url: 'https://neequityatlas.com/analyze/policy-legislation' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Policy & Legislation Equity by Race',
  description: 'Policy and legislation equity data for Nebraska — data coming soon.',
  url: 'https://neequityatlas.com/analyze/policy-legislation',
  keywords: ['Nebraska policy equity', 'legislation equity Nebraska'],
  domain: 'Policy & Legislation',
});

export default function AnalyzePolicyLegislationPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Policy & Legislation' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Policy & Legislation Equity Analysis</h1>
          <p className="page-header__lead">
            Policy and legislation equity data for Nebraska are being prepared. Use the indicators below to explore current equity data.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="policy_legislation" />
    </main>
  );
}
