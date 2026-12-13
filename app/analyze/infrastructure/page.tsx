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
  title: 'Nebraska Construction & Infrastructure Equity by Race — DBE, Contracting & Workforce Data',
  description:
    'Free data on racial equity in Nebraska construction contracting: DBE participation goals, minority contractor representation, prevailing wages, Section 3 workforce requirements, and community benefit metrics by race.',
  keywords: [
    'Nebraska construction equity by race',
    'Nebraska DBE participation data',
    'Black contractor Nebraska',
    'Nebraska minority contractor data',
    'Section 3 workforce Nebraska',
    'construction equity Nebraska',
    'Nebraska prevailing wage disparity',
    'infrastructure equity Nebraska data free',
    'Nebraska DBE goal calculator',
  ],
  openGraph: {
    title: 'Nebraska Construction & Infrastructure Equity by Race — DBE, Contracting & Workforce Data',
    description:
      'Free data: racial equity in Nebraska construction contracting — DBE participation, minority contractor representation, and workforce requirements by race.',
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
    'Race-disaggregated infrastructure indicators for Nebraska: broadband access rates, internet subscriptions, and transportation equity — sourced from ACS and FCC data.',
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
            Analyze racial equity gaps in construction contracting, DBE participation, prevailing wages, Section 3 workforce requirements, and community benefit metrics across Nebraska.
          </p>
        </div>
      </header>
      <div className="page-notice" style={{background:'var(--color-bg-secondary,#F0F4F8)',border:'1px solid var(--color-border,#D0D7DE)',borderLeft:'4px solid var(--color-brand,#0071BC)',borderRadius:'4px',padding:'10px 16px',margin:'0 0 12px',fontSize:'0.875rem',lineHeight:'1.5'}}>
        <strong>These tools assess construction project equity</strong> — contractor participation, DBE goal-setting, prevailing wages, Section 3 workforce requirements, and community benefit tracking. Housing and physical infrastructure equity data (broadband access, transportation equity, stormwater) is in development and coming soon.
      </div>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="construction" />
    </main>
  );
}
