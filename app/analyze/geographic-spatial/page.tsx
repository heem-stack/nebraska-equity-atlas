import type { Metadata } from 'next';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeDataLoader from '@/components/analyze-data-loader';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


export const metadata: Metadata = {
  title: 'Nebraska Geographic & Spatial Equity Data by Race – County & City Analysis',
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
    title: 'Nebraska Geographic & Spatial Equity Data by Race – County & City Analysis',
    description: 'Geographic equity analysis for Nebraska by race: county and city profiles, housing spatial analysis, education access by location, and regional health access gaps.',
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

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Geographic & Spatial', url: 'https://neequityatlas.com/analyze/geographic-spatial' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Geographic & Spatial Equity by Race',
  description: 'Geographic and spatial equity analysis for Nebraska by race: county and city profiles, housing spatial analysis, education access by location, and regional health access gaps.',
  url: 'https://neequityatlas.com/analyze/geographic-spatial',
  keywords: ['Nebraska geographic equity', 'spatial equity Nebraska'],
  domain: 'Geographic & Spatial',
});

export default function AnalyzeGeographicSpatialPage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Geographic & Spatial' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Geographic & Spatial Equity Analysis</h1>
          <p className="page-header__lead">
            Place-based equity profiles for a Nebraska county or city: poverty, income, housing, education, and health by race and ethnicity, with an auto-generated needs statement. For ZIP-level displacement risk, use the Housing tools.
          </p>
        </div>
      </header>
      <AnalyzeDataLoader defaultDomain="geographic_spatial" />
    </main>
  );
}
