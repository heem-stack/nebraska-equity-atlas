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
  title: 'Nebraska Workforce Development Disparities by Race — Jobs, Training & Employment Data',
  description:
    'Free data on workforce development disparities in Nebraska by race: job training participation, employment programs, and economic mobility gaps. Compare all racial and ethnic groups using NSWERS and BLS data.',
  keywords: [
    'Nebraska workforce development by race',
    'Nebraska job training disparities',
    'Black Nebraska employment programs',
    'Nebraska vocational training race gap',
    'workforce development disparities Nebraska',
    'economic mobility Nebraska race',
    'Income Inequality Decomposition Nebraska workforce',
    'Labor Market Discrimination Index Nebraska',
    'Business Formation Gap Nebraska',
    'Economic Mobility Predictor Nebraska workforce',
    'Needs Statement Generator Nebraska workforce',
    'Target Population Data Pull Nebraska employment',
    'Nebraska workforce data by county',
    'Nebraska workforce data by city',
    'Nebraska workforce data by ZIP code',
    'job training Douglas County Nebraska',
    'workforce development Lancaster County Nebraska',
    'employment programs Omaha Nebraska',
    'workforce training Lincoln Nebraska',
    'Nebraska job training by county',
    'workforce development Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Workforce Development Disparities by Race',
    description: 'Free data on job training, workforce programs, and employment disparities in Nebraska by race.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/workforce-development',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Workforce Development Disparities by Race',
    description: 'Job training, workforce programs, and employment disparities in Nebraska by race.',
  },
  alternates: { canonical: 'https://neequityatlas.com/analyze/workforce-development' },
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
  { name: 'Workforce Development', url: 'https://neequityatlas.com/analyze/workforce-development' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Workforce Development by Race',
  description: 'Workforce development and job training indicators for Nebraska by race — sourced from NSWERS and BLS.',
  url: 'https://neequityatlas.com/analyze/workforce-development',
  keywords: ['Nebraska workforce development by race', 'Nebraska job training disparities', 'workforce development Nebraska race'],
  domain: 'Workforce Development',
});

export default function AnalyzeWorkforceDevelopmentPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Workforce Development' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Workforce Development Analysis</h1>
          <p className="page-header__lead">
            Explore job training participation, workforce program outcomes, and employment disparities by race across Nebraska — sourced from NSWERS and BLS data.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="workforce_development" />
    </main>
  );
}
