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
  title: 'Nebraska Child & Family Welfare Disparities by Race — Foster Care, Child Poverty & Family Data',
  description:
    'Free data on child and family welfare disparities in Nebraska by race: foster care rates, child poverty, family support, and child wellbeing gaps. Compare racial and ethnic groups across Nebraska using AECF and ACS data.',
  keywords: [
    'Nebraska child welfare by race',
    'Nebraska foster care disparities',
    'Black Nebraska child poverty data',
    'Nebraska family welfare race gap',
    'child wellbeing disparities Nebraska',
    'Nebraska family support by race',
    'Racial Population Profile Nebraska children',
    'Age Household Structure Nebraska',
    'Needs Statement Generator Nebraska child welfare',
    'Target Population Data Pull Nebraska families',
    'Logic Model Validator Nebraska family programs',
    'Racial Equity Index Scorecard Nebraska children',
    'Nebraska child welfare data by county',
    'Nebraska child welfare data by city',
    'Nebraska child welfare data by ZIP code',
    'foster care rate Douglas County Nebraska',
    'child poverty rate Lancaster County Nebraska',
    'child welfare disparities Omaha Nebraska',
    'family welfare Lincoln Nebraska',
    'Nebraska child poverty by county',
    'child welfare equity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Child & Family Welfare Disparities by Race',
    description: 'Free data on foster care, child poverty, and family welfare disparities in Nebraska by race.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/child-family-welfare',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Child & Family Welfare Disparities by Race',
    description: 'Foster care, child poverty, and family welfare disparities in Nebraska by race.',
  },
  alternates: { canonical: 'https://neequityatlas.com/analyze/child-family-welfare' },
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
  { name: 'Child & Family Welfare', url: 'https://neequityatlas.com/analyze/child-family-welfare' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Child & Family Welfare by Race',
  description: 'Child and family welfare indicators for Nebraska by race — sourced from AECF Kids Count and ACS.',
  url: 'https://neequityatlas.com/analyze/child-family-welfare',
  keywords: ['Nebraska child welfare by race', 'Nebraska foster care disparities', 'child wellbeing disparities Nebraska'],
  domain: 'Child & Family Welfare',
});

export default function AnalyzeChildFamilyWelfarePage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Child & Family Welfare' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Child & Family Welfare Analysis</h1>
          <p className="page-header__lead">
            Explore foster care rates, child poverty, family support, and child wellbeing disparities by race across Nebraska — sourced from AECF Kids Count Data Center and ACS 5-Year Estimates.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="child_family_welfare" />
    </main>
  );
}
