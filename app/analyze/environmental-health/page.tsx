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
  title: 'Nebraska Environmental Health Disparities by Race — Food Access & Community Burden Data',
  description:
    'Free data on environmental health disparities in Nebraska by race: food access deserts, environmental hazards, and community health burdens. Compare racial and ethnic groups across Nebraska.',
  keywords: [
    'Nebraska environmental health by race',
    'Nebraska food access desert by race',
    'environmental health disparities Nebraska',
    'environmental burden Nebraska race',
    'Nebraska food insecurity by race',
    'community health burden Nebraska',
    'Environmental Burden Index Nebraska',
    'Health Disparity Screener Nebraska environmental',
    'Premature Death Gap Calculator Nebraska',
    'Mental Health Resource Gap Nebraska',
    'Uninsured Rate Access Panel Nebraska',
    'Nebraska environmental health data by county',
    'Nebraska environmental health data by city',
    'Nebraska environmental health data by ZIP code',
    'environmental burden Douglas County Nebraska',
    'food desert Lancaster County Nebraska',
    'environmental health Omaha Nebraska',
    'food access Lincoln Nebraska',
    'Nebraska food desert by county',
    'Nebraska environmental hazard by ZIP code',
    'environmental health equity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Environmental Health Disparities by Race',
    description: 'Free data on environmental health and food access disparities in Nebraska by race.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/environmental-health',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Environmental Health Disparities by Race',
    description: 'Environmental health and food access disparities in Nebraska by race group.',
  },
  alternates: { canonical: 'https://neequityatlas.com/analyze/environmental-health' },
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
  { name: 'Environmental Health', url: 'https://neequityatlas.com/analyze/environmental-health' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Environmental Health by Race',
  description: 'Environmental health indicators for Nebraska by race: food access, environmental burdens, and community health outcomes.',
  url: 'https://neequityatlas.com/analyze/environmental-health',
  keywords: ['Nebraska environmental health by race', 'food access Nebraska race', 'environmental health disparities Nebraska'],
  domain: 'Environmental Health',
});

export default function AnalyzeEnvironmentalHealthPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Environmental Health' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Environmental Health Analysis</h1>
          <p className="page-header__lead">
            Explore food access, environmental hazards, and community health burden disparities by race across Nebraska geographies.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="health" />
    </main>
  );
}
