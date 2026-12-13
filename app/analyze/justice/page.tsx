import type { Metadata } from 'next';
import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import criminalJusticeAllrace from '@/public/data/geo_indicators_criminal_justice_allrace.json';
import socialJusticeR1Raw from '@/public/data/geo_indicators_social_justice_r1_allrace.json';
import analyzeToolsRaw from '@/public/data/analyze_tools_data.json';
import zctagapsRaw from '@/public/data/equity_gap_by_zcta.json';
import countyAllraceRaw from '@/public/data/geo_indicators_acs_allrace_county.json';
import countyEducationRaw from '@/public/data/geo_indicators_education_allrace_county.json';
import countyHealthRaw from '@/public/data/geo_indicators_health_allrace_county.json';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeClient from '@/components/analyze-client';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


export const metadata: Metadata = {
  title: 'Nebraska Criminal Justice Disparities by Race — Incarceration & Policing Data',
  description:
    'Free data on racial criminal justice disparities in Nebraska: incarceration rates, jail population by race, arrest rates, pretrial detention, and probation/parole disparities. Compare Black, White, Hispanic, and other racial groups across Nebraska geographies.',
  keywords: [
    'Nebraska criminal justice disparities by race',
    'Nebraska incarceration rate by race',
    'Black Nebraska justice data',
    'Nebraska jail population by race',
    'Nebraska arrest rate by race',
    'criminal justice equity Nebraska',
    'Nebraska pretrial detention race',
    'justice disparity data Nebraska free',
    'Nebraska racial profiling data',
    'Nebraska criminal justice data by county',
    'Nebraska criminal justice data by city',
    'Nebraska incarceration rate by county',
    'incarceration rate Douglas County Nebraska',
    'arrest rate Lancaster County Nebraska',
    'criminal justice disparities Omaha Nebraska',
    'criminal justice disparities Lincoln Nebraska',
    'Nebraska traffic stop disparities by geography',
    'justice equity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Criminal Justice Disparities by Race — Incarceration & Policing Data',
    description:
      'Free data: racial criminal justice disparities in Nebraska — incarceration, jail population, arrest rates, and pretrial detention by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/justice',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Criminal Justice Disparities by Race',
    description: 'Free criminal justice disparity data for Nebraska: incarceration, arrest rates, and jail population by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/justice',
  },
};

type AllraceItem = { indicator_id: string; race_code: string; value: number };
type CanonicalItem = { indicator_id: string; domain?: string; label?: string; black?: number | null; white?: number | null; rate_ratio?: number | null };
type ToolDataMap = Record<string, { allrace: AllraceItem[]; canonical?: CanonicalItem[] }>;

type SJR1Item = { indicator_id: string; domain: string; geography_id: string; value: number; raceth_label?: string; year?: string | number };
const socialJusticeR1 = (socialJusticeR1Raw as unknown as SJR1Item[]).map(r => ({
  ...r,
  race_code: r.raceth_label ?? '',
  race_group: r.raceth_label ?? '',
  year: typeof r.year === 'string' ? (parseInt(r.year) || 2023) : (r.year ?? 2023),
})) as unknown as IndicatorRow[];

const ALL_ROWS = [
  ...(canonicalAllrace as unknown as IndicatorRow[]),
  ...(criminalJusticeAllrace as unknown as IndicatorRow[]),
  ...socialJusticeR1,
];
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
  { name: 'Criminal Justice Disparities', url: 'https://neequityatlas.com/analyze/justice' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Criminal Justice Disparities by Race',
  description:
    'Race-disaggregated criminal justice indicators for Nebraska: incarceration rates, jail population by race, arrest rates, pretrial detention, and probation/parole disparities — sourced from BJS, Vera Institute, and FBI UCR data.',
  url: 'https://neequityatlas.com/analyze/justice',
  keywords: [
    'Nebraska criminal justice disparities',
    'racial justice disparity Nebraska',
    'Nebraska incarceration by race',
    'criminal justice equity Nebraska data',
  ],
  domain: 'Criminal Justice Disparities',
});

export default function AnalyzeJusticePage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Criminal Justice' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Criminal Justice Equity Analysis</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in incarceration rates, arrest patterns, pretrial detention, and community supervision across Nebraska.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="criminal_justice" />
    </main>
  );
}
