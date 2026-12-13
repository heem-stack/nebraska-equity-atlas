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
  title: 'Nebraska Demographics by Race — Population & Community Profile Data',
  description:
    'Free demographic data for Nebraska by race: population size, age distribution, household composition, language spoken at home, and nativity. Compare Black, White, Hispanic, Asian, Native American, and other racial groups across Nebraska geographies.',
  keywords: [
    'Nebraska demographics by race',
    'Nebraska population by race',
    'Black Nebraska demographics data',
    'Nebraska age distribution by race',
    'Nebraska household composition by race',
    'demographic equity Nebraska',
    'Nebraska language spoken at home race',
    'demographics data Nebraska free',
    'Nebraska community profile by race',
    'Nebraska demographics by county',
    'Nebraska demographics by city',
    'Nebraska demographics by ZIP code',
    'population by race Douglas County Nebraska',
    'population by race Lancaster County Nebraska',
    'demographics Omaha Nebraska race',
    'demographics Lincoln Nebraska race',
    'Nebraska population data by geography',
    'Nebraska racial population profile county',
    'demographics Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Demographics by Race — Population & Community Profile Data',
    description:
      'Free data: Nebraska demographics by race — population, age distribution, household composition, and language by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/demographics',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Demographics by Race',
    description: 'Free demographic data for Nebraska: population, age, household composition, and language by race group.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/demographics',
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
  { name: 'Nebraska Demographics', url: 'https://neequityatlas.com/analyze/demographics' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Demographics by Race',
  description:
    'Race-disaggregated demographic indicators for Nebraska: population size, age distribution, household composition, language spoken at home, and nativity — sourced from ACS 5-Year Estimates.',
  url: 'https://neequityatlas.com/analyze/demographics',
  keywords: [
    'Nebraska demographics by race',
    'racial demographics Nebraska',
    'Nebraska population by race',
    'demographics equity Nebraska data',
  ],
  domain: 'Demographics',
});

export default function AnalyzeDemographicsPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Demographics' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Demographics Analysis</h1>
          <p className="page-header__lead">
            Explore population profiles, age distribution, household composition, and community characteristics by race across Nebraska geographies.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="demographics" />
    </main>
  );
}
