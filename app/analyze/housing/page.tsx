import type { Metadata } from 'next';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeDataLoader from '@/components/analyze-data-loader';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


export const metadata: Metadata = {
  title: 'Nebraska Housing Disparities by Race — Homeownership & Affordability Data',
  description:
    'Free data on racial housing disparities in Nebraska: homeownership rates, housing cost burden, eviction rates, mortgage denial rates, and displacement risk. Compare Black, White, Hispanic, and Native American housing outcomes across Nebraska geographies.',
  keywords: [
    'Nebraska housing disparities by race',
    'Nebraska homeownership rate by race',
    'Black Nebraska housing data',
    'Nebraska housing cost burden by race',
    'Nebraska eviction rate by race',
    'housing equity Nebraska',
    'Nebraska mortgage denial race',
    'housing disparity data Nebraska free',
    'Nebraska displacement risk by race',
    'Nebraska housing data by county',
    'Nebraska housing data by city',
    'Nebraska housing data by ZIP code',
    'housing disparity Douglas County Nebraska',
    'housing disparity Lancaster County Nebraska',
    'homeownership rate Omaha Nebraska',
    'homeownership rate Lincoln Nebraska',
    'Nebraska eviction rate by county',
    'housing cost burden by ZIP code Nebraska',
    'housing equity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Housing Disparities by Race — Homeownership & Affordability Data',
    description:
      'Free data: racial housing disparities in Nebraska — homeownership, cost burden, eviction, and displacement risk by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/housing',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Housing Disparities by Race',
    description: 'Free housing disparity data for Nebraska: homeownership, cost burden, eviction, and displacement risk by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/housing',
  },
};

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Housing Disparities', url: 'https://neequityatlas.com/analyze/housing' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Housing Disparities by Race',
  description:
    'Race-disaggregated housing indicators for Nebraska: homeownership rates, housing cost burden, eviction rates, mortgage denial rates, and displacement risk — sourced from ACS, HMDA, and HUD data.',
  url: 'https://neequityatlas.com/analyze/housing',
  keywords: [
    'Nebraska housing disparities',
    'racial housing disparity Nebraska',
    'Nebraska homeownership by race',
    'housing equity Nebraska data',
  ],
  domain: 'Housing Disparities',
});

export default function AnalyzeHousingPage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Housing' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Housing Equity Analysis</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in homeownership, housing affordability, eviction rates, and displacement risk across Nebraska.
          </p>
        </div>
      </header>
      <AnalyzeDataLoader defaultDomain="urban" />
    </main>
  );
}
