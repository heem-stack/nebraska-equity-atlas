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
  title: 'Nebraska Education Equity by Race — Achievement & Graduation Disparities',
  description:
    'Free data on education equity gaps in Nebraska by race: graduation rates, educational attainment, achievement disparities, and school enrollment. Compare Black, White, Hispanic, and Native American education outcomes across Nebraska geographies.',
  keywords: [
    'Nebraska education equity by race',
    'Nebraska graduation rate by race',
    'Black Nebraska education data',
    'Nebraska educational attainment disparities',
    'education equity Nebraska',
    'Nebraska achievement gap by race',
    'Nebraska school enrollment by race',
    'education disparity data Nebraska free',
    'Nebraska education grant writing data',
    'Nebraska education data by county',
    'Nebraska education data by city',
    'Nebraska education data by ZIP code',
    'graduation rate Douglas County Nebraska',
    'graduation rate Lancaster County Nebraska',
    'education equity Omaha Nebraska',
    'education equity Lincoln Nebraska',
    'Nebraska graduation rate by geography',
    'Nebraska achievement gap by county',
    'education disparity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Education Equity by Race — Achievement & Graduation Disparities',
    description:
      'Free data: education equity gaps in Nebraska — graduation rates, attainment, achievement disparities by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/education',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Education Equity by Race',
    description: 'Free education disparity data for Nebraska: graduation rates, attainment, and achievement gaps by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/education',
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
  { name: 'Education Equity', url: 'https://neequityatlas.com/analyze/education' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Education Equity by Race',
  description:
    'Race-disaggregated education indicators for Nebraska: graduation rates, educational attainment, achievement gaps, and school enrollment — sourced from ACS, NCES, and state education data.',
  url: 'https://neequityatlas.com/analyze/education',
  keywords: [
    'Nebraska education disparities',
    'racial education disparity Nebraska',
    'Nebraska graduation rate by race',
    'education equity Nebraska data',
  ],
  domain: 'Education Disparities',
});

export default function AnalyzeEducationPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Education' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Education Equity Analysis</h1>
          <p className="page-header__lead">
            Generate data-driven needs statements, target population profiles, and outcome benchmarks for education and community programs in Nebraska.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="education" />
    </main>
  );
}
