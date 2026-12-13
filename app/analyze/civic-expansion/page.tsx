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
  title: 'Nebraska Civic Expansion & Engagement Data by Race – Voting, Representation & Participation',
  description:
    'Racial equity data on civic expansion and engagement in Nebraska: voter registration gaps, political representation, civic participation index, and civic infrastructure assessment. Use the Voter Registration & Turnout Gap and Political Representation Gap tools.',
  keywords: [
    'Nebraska civic engagement by race',
    'civic expansion equity Nebraska',
    'Nebraska civic participation disparities',
    'civic equity data Nebraska',
    'Voter Registration Turnout Gap Nebraska civic expansion',
    'Political Representation Gap Nebraska',
    'Civic Participation Index Nebraska',
    'Civic Infrastructure Assessment Nebraska',
    'Civic Engagement Needs Statement Nebraska',
    'Nebraska voting rights equity data',
    'Nebraska political representation by race',
    'Nebraska civic expansion data by county',
    'Nebraska civic expansion data by city',
    'voter registration gap Douglas County Nebraska',
    'voter turnout Lancaster County Nebraska',
    'civic participation Omaha Nebraska',
    'civic expansion Lincoln Nebraska',
    'Nebraska civic data by ZIP code',
    'Nebraska voter turnout by geography',
    'civic expansion equity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Civic Expansion & Engagement Data by Race – Voting, Representation & Participation',
    description: 'Racial civic engagement disparities in Nebraska: voter registration gaps, political representation, civic participation index, and civic infrastructure assessment.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/civic-expansion',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Civic Expansion',
    description: 'Racial civic engagement disparities in Nebraska.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/civic-expansion',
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
  { name: 'Civic Expansion', url: 'https://neequityatlas.com/analyze/civic-expansion' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Civic Expansion by Race',
  description: 'Racial civic engagement and expansion data for Nebraska — voter registration, legislative representation, civic participation, and institutional infrastructure gaps by race.',
  url: 'https://neequityatlas.com/analyze/civic-expansion',
  keywords: ['Nebraska civic engagement', 'civic expansion Nebraska'],
  domain: 'Civic Expansion',
});

export default function AnalyzeCivicExpansionPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Civic Expansion' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Civic Expansion Analysis</h1>
          <p className="page-header__lead">
            Explore voter registration gaps, political representation, civic participation, and civic infrastructure data for Nebraska by race and ethnicity.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="civic" />
    </main>
  );
}
