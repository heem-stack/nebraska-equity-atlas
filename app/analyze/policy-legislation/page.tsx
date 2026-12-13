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
  title: 'Nebraska Policy & Legislation Equity Data by Race – Civil Rights & Compliance Tools',
  description:
    'Policy and legislation equity data for Nebraska by race: disparate impact analysis, fair housing violations, Title VI compliance, and pattern and practice documentation. Use the Disparate Impact Calculator, Discrimination Evidence Compiler, and Fair Housing Violation Screener tools.',
  keywords: [
    'Nebraska policy equity data',
    'legislation equity Nebraska by race',
    'Nebraska policy disparities',
    'policy legislation equity Nebraska',
    'Disparate Impact Calculator Nebraska',
    'Discrimination Evidence Compiler Nebraska',
    'Fair Housing Violation Screener Nebraska',
    'Title VI Compliance Checker Nebraska',
    'Pattern Practice Documenter Nebraska',
    'Nebraska civil rights compliance data',
    'Nebraska fair housing policy race',
    'Nebraska disparate impact analysis by race',
    'Nebraska policy equity data by county',
    'Nebraska policy equity data by city',
    'Nebraska disparate impact by county',
    'fair housing violations Douglas County Nebraska',
    'Title VI compliance Lancaster County Nebraska',
    'civil rights equity Omaha Nebraska',
    'policy equity Lincoln Nebraska',
    'Nebraska policy equity state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Policy & Legislation Equity Data by Race – Civil Rights & Compliance Tools',
    description: 'Policy and legislation equity tools for Nebraska: disparate impact analysis, fair housing violations, Title VI compliance, and civil rights documentation by race.',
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
  description: 'Policy and legislation equity tools for Nebraska by race: disparate impact analysis, fair housing violations, Title VI compliance, and civil rights documentation.',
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
            Explore policy and legislation equity data for Nebraska. Analyze disparate impact, fair housing compliance, and civil rights indicators across racial and ethnic groups.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="all" />
    </main>
  );
}
