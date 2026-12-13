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
  title: 'Nebraska Housing Disparities by Race – Homeownership & Affordability Data',
  description:
    'Free data on racial housing disparities in Nebraska: homeownership rates, housing cost burden, eviction rates, mortgage denial rates, and displacement risk. Use the Segregation Index, Displacement Risk Score, and Fair Housing Violation Screener tools.',
  keywords: [
    'Nebraska housing disparities by race',
    'Nebraska homeownership rate by race',
    'Black Nebraska housing data',
    'Nebraska housing cost burden by race',
    'Nebraska eviction rate by race',
    'housing equity Nebraska',
    'Nebraska mortgage denial race',
    'housing disparity data Nebraska free',
    'Nebraska displacement risk by race',
    'Segregation Index Nebraska',
    'Displacement Risk Score Nebraska',
    'Fair Housing Violation Screener Nebraska',
    'Disparate Impact Calculator Nebraska housing',
    'Title VI Compliance Checker Nebraska',
  ],
  openGraph: {
    title: 'Nebraska Housing Disparities by Race – Homeownership & Affordability Data',
    description:
      'Free data: racial housing disparities in Nebraska – homeownership, cost burden, eviction, and displacement risk by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/housing',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Housing Disparities by Race',
    description: 'Free housing disparity data for Nebraska: homeownership, cost burden, eviction, and displacement risk by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/housing',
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
  { name: 'Housing Disparities', url: 'https://neequityatlas.com/analyze/housing' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Housing Disparities by Race',
  description:
    'Race-disaggregated housing indicators for Nebraska: homeownership rates, housing cost burden, eviction rates, mortgage denial rates, and displacement risk â€” sourced from ACS, HMDA, and HUD data.',
  url: 'https://neequityatlas.com/analyze/housing',
  keywords: [
    'Nebraska housing disparities',
    'racial housing disparity Nebraska',
    'Nebraska homeownership by race',
    'housing equity Nebraska data',
  ],
  domain: 'Housing Disparities',
});

export default function AnalyzeHousingPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Housing' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Housing Equity Analysis</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in homeownership, housing affordability, eviction rates, and displacement risk across Nebraska.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="housing" />
    </main>
  );
}
