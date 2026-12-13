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
  title: 'Nebraska Infrastructure Disparities by Race – Broadband & Transportation Data',
  description:
    'Free data on racial infrastructure disparities in Nebraska: broadband access, internet subscription rates, transportation equity, and digital divide gaps. Use the Transit Equity Analyzer, Green Space Access, and Infrastructure Investment Gap tools.',
  keywords: [
    'Nebraska infrastructure disparities by race',
    'Nebraska broadband access by race',
    'Black Nebraska digital divide data',
    'Nebraska internet subscription by race',
    'Nebraska transportation equity by race',
    'infrastructure equity Nebraska',
    'Nebraska digital divide race',
    'infrastructure disparity data Nebraska free',
    'Nebraska broadband equity',
    'Transit Equity Analyzer Nebraska',
    'Green Space Access Nebraska',
    'Infrastructure Investment Gap Nebraska',
    'Segregation Index Nebraska infrastructure',
    'Displacement Risk Score Nebraska',
  ],
  openGraph: {
    title: 'Nebraska Infrastructure Disparities by Race – Broadband & Transportation Data',
    description:
      'Free data: racial infrastructure disparities in Nebraska – broadband access, internet subscriptions, and transportation equity by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/infrastructure',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Infrastructure Disparities by Race',
    description: 'Free infrastructure disparity data for Nebraska: broadband access, internet, and transportation equity by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/infrastructure',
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
  { name: 'Infrastructure Disparities', url: 'https://neequityatlas.com/analyze/infrastructure' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Infrastructure Disparities by Race',
  description:
    'Race-disaggregated infrastructure indicators for Nebraska: broadband access rates, internet subscriptions, and transportation equity â€” sourced from ACS and FCC data.',
  url: 'https://neequityatlas.com/analyze/infrastructure',
  keywords: [
    'Nebraska infrastructure disparities',
    'racial infrastructure disparity Nebraska',
    'Nebraska broadband access by race',
    'infrastructure equity Nebraska data',
  ],
  domain: 'Infrastructure Disparities',
});

export default function AnalyzeInfrastructurePage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Infrastructure' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Infrastructure Equity Analysis</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in broadband access, internet connectivity, and transportation infrastructure across Nebraska communities.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="infrastructure" />
    </main>
  );
}
