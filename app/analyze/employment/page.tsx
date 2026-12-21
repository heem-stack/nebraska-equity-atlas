import type { Metadata } from 'next';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeDataLoader from '@/components/analyze-data-loader';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


export const metadata: Metadata = {
  title: 'Nebraska Economic & Employment Disparities by Race — Free Data',
  description:
    'Free data on racial economic disparities in Nebraska: median household income, unemployment rates, poverty rates, business formation, and credit access gaps. Compare Black, White, Hispanic, and other racial groups across Nebraska geographies.',
  keywords: [
    'Nebraska economic disparities by race',
    'Nebraska income disparity by race',
    'Nebraska unemployment rate by race',
    'Black Nebraska economic data',
    'Nebraska poverty rate by race',
    'Nebraska employment equity',
    'Nebraska business formation by race',
    'economic disparity data Nebraska free',
    'Nebraska income inequality by race',
    'Nebraska employment data by county',
    'Nebraska employment data by city',
    'Nebraska employment data by ZIP code',
    'unemployment rate Douglas County Nebraska',
    'unemployment rate Lancaster County Nebraska',
    'employment equity Omaha Nebraska',
    'employment equity Lincoln Nebraska',
    'Nebraska poverty rate by county',
    'Nebraska income by geography',
    'employment disparity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Economic & Employment Disparities by Race — Free Data',
    description:
      'Free data: racial economic disparities in Nebraska — income, unemployment, poverty, and business formation by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/employment',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Economic & Employment Disparities by Race',
    description: 'Free economic disparity data for Nebraska: income, unemployment, poverty, and business formation by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/employment',
  },
};

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Economic Disparities', url: 'https://neequityatlas.com/analyze/employment' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Economic & Employment Disparities by Race',
  description:
    'Race-disaggregated economic indicators for Nebraska: median household income, unemployment rates, poverty rates, business formation, and credit access — sourced from ACS, BLS, and HMDA.',
  url: 'https://neequityatlas.com/analyze/employment',
  keywords: [
    'Nebraska economic disparities',
    'racial economic disparity Nebraska',
    'Nebraska unemployment by race',
    'economic equity Nebraska data',
  ],
  domain: 'Economic Disparities',
});

export default function AnalyzeEmploymentPage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Employment' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Employment & Economic Analysis</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in income, unemployment, business formation, and credit access across Nebraska.
          </p>
        </div>
      </header>
      <AnalyzeDataLoader defaultDomain="economics" />
    </main>
  );
}
