import type { Metadata } from 'next';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeDataLoader from '@/components/analyze-data-loader';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


export const metadata: Metadata = {
  title: 'Nebraska Health Disparities by Race — Public Health Equity Data',
  description:
    'Free data on racial health disparities in Nebraska: mortality rates, uninsured rates, life expectancy, mental health outcomes, and environmental burden by race. Compare Black, White, Hispanic, and Native American health outcomes across Nebraska geographies.',
  keywords: [
    'Nebraska health disparities by race',
    'Black Nebraska health data',
    'Nebraska public health equity',
    'racial health disparities Nebraska',
    'Nebraska mortality rate by race',
    'Nebraska uninsured rate by race',
    'health equity Nebraska',
    'Nebraska mental health disparities',
    'Nebraska life expectancy by race',
    'health disparity data Nebraska free',
    'Nebraska health data by county',
    'Nebraska health data by city',
    'Nebraska health data by ZIP code',
    'health disparity Douglas County Nebraska',
    'health disparity Lancaster County Nebraska',
    'health disparity Omaha Nebraska',
    'health disparity Lincoln Nebraska',
    'Nebraska mortality rate Douglas County',
    'Nebraska infant mortality by county',
    'Nebraska uninsured rate by county',
    'Nebraska mental health disparity by geography',
    'health equity data Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Health Disparities by Race — Public Health Equity Data',
    description:
      'Free data: racial health disparities in Nebraska — mortality, uninsurance, mental health, life expectancy, and environmental burden by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/health',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Health Disparities by Race',
    description: 'Free racial health disparity data for Nebraska: mortality, uninsurance, mental health, and more.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/health',
  },
};

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Public Health Disparities', url: 'https://neequityatlas.com/analyze/health' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Public Health Disparities by Race',
  description:
    'Race-disaggregated public health indicators for Nebraska: mortality rates, life expectancy, uninsured rates, mental health outcomes, and environmental burden — sourced from CDC, ACS, and state health data.',
  url: 'https://neequityatlas.com/analyze/health',
  keywords: [
    'Nebraska health disparities',
    'racial health disparity Nebraska',
    'Nebraska mortality by race',
    'health equity Nebraska data',
  ],
  domain: 'Public Health Disparities',
});

export default function AnalyzeHealthPage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Public Health' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Public Health Disparities</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in health outcomes across Nebraska — mortality, uninsurance, mental health, and environmental burden.
          </p>
        </div>
      </header>
      <AnalyzeDataLoader defaultDomain="health" />
    </main>
  );
}
