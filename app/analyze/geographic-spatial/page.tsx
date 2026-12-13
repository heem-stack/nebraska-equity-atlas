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
  title: 'Nebraska Geographic & Spatial Equity Data by Race – County & ZIP Analysis',
  description:
    'Spatial and geographic equity analysis for Nebraska by race: geographic equity profiles, housing and economic spatial analysis, education access by location, and regional health access gaps. Use the Geographic Equity Profile, Housing & Economic Spatial Analysis, and Education Access by Location tools.',
  keywords: [
    'Nebraska geographic equity data',
    'spatial equity Nebraska by race',
    'Nebraska geographic disparities',
    'spatial data equity Nebraska',
    'Geographic Equity Profile Nebraska',
    'Housing Economic Spatial Analysis Nebraska',
    'Education Access by Location Nebraska',
    'Regional Health Access Nebraska',
    'Geographic Needs Statement Nebraska',
    'Nebraska equity by county by race',
    'Nebraska equity by ZIP code race',
    'Nebraska spatial disparity analysis',
    'Nebraska geographic equity by county',
    'Nebraska geographic equity by city',
    'Nebraska equity geographic profile Douglas County',
    'Nebraska geographic equity Lancaster County',
    'geographic equity analysis Omaha Nebraska',
    'spatial equity Lincoln Nebraska',
    'Nebraska county level geographic equity',
    'geographic equity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Geographic & Spatial Equity Data by Race – County & ZIP Analysis',
    description: 'Geographic equity analysis for Nebraska by race: county and ZIP-level profiles, housing spatial analysis, education access by location, and regional health access gaps.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/geographic-spatial',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Geographic & Spatial Equity',
    description: 'Geographic and spatial equity disparities in Nebraska by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/geographic-spatial',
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
  { name: 'Geographic & Spatial', url: 'https://neequityatlas.com/analyze/geographic-spatial' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Geographic & Spatial Equity by Race',
  description: 'Geographic and spatial equity analysis for Nebraska by race: county and ZIP-level profiles, housing spatial analysis, education access by location, and regional health access gaps.',
  url: 'https://neequityatlas.com/analyze/geographic-spatial',
  keywords: ['Nebraska geographic equity', 'spatial equity Nebraska'],
  domain: 'Geographic & Spatial',
});

export default function AnalyzeGeographicSpatialPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Geographic & Spatial' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Geographic & Spatial Equity Analysis</h1>
          <p className="page-header__lead">
            Explore geographic and spatial equity patterns across Nebraska counties, ZIP codes, and census tracts. Map indicators by race and ethnicity.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} countyData={COUNTY_DATA} toolData={TOOL_DATA} zctaGaps={ZCTA_GAPS} defaultDomain="urban" />
    </main>
  );
}
