import type { Metadata } from 'next';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeDataLoader from '@/components/analyze-data-loader';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


export const metadata: Metadata = {
  title: 'Nebraska Construction & Infrastructure Equity by Race — DBE, Contracting & Workforce Data',
  description:
    'Free data on racial equity in Nebraska construction contracting: DBE participation goals, minority contractor representation, prevailing wages, Section 3 workforce requirements, and community benefit metrics by race.',
  keywords: [
    'Nebraska construction equity by race',
    'Nebraska DBE participation data',
    'Black contractor Nebraska',
    'Nebraska minority contractor data',
    'Section 3 workforce Nebraska',
    'construction equity Nebraska',
    'Nebraska prevailing wage disparity',
    'infrastructure equity Nebraska data free',
    'Nebraska DBE goal calculator',
    'Nebraska infrastructure data by county',
    'Nebraska infrastructure data by city',
    'Nebraska construction equity by county',
    'infrastructure equity Douglas County Nebraska',
    'infrastructure equity Lancaster County Nebraska',
    'construction equity Omaha Nebraska',
    'infrastructure disparity Lincoln Nebraska',
    'Nebraska broadband access by ZIP code',
    'Nebraska infrastructure equity state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Construction & Infrastructure Equity by Race — DBE, Contracting & Workforce Data',
    description:
      'Free data: racial equity in Nebraska construction contracting — DBE participation, minority contractor representation, and workforce requirements by race.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/infrastructure',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Infrastructure Disparities by Race',
    description: 'Free infrastructure disparity data for Nebraska: broadband access, internet, and transportation equity by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/infrastructure',
  },
};

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Infrastructure Disparities', url: 'https://neequityatlas.com/analyze/infrastructure' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Infrastructure Disparities by Race',
  description:
    'Race-disaggregated infrastructure indicators for Nebraska: broadband access rates, internet subscriptions, and transportation equity — sourced from ACS and FCC data.',
  url: 'https://neequityatlas.com/analyze/infrastructure',
  keywords: [
    'Nebraska infrastructure disparities',
    'racial infrastructure disparity Nebraska',
    'Nebraska broadband access by race',
    'infrastructure equity Nebraska data',
  ],
  domain: 'Infrastructure Disparities',
});

export default function AnalyzeInfrastructurePage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Infrastructure' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Infrastructure Equity Analysis</h1>
          <p className="page-header__lead">
            Analyze racial equity gaps in construction contracting, DBE participation, prevailing wages, Section 3 workforce requirements, and community benefit metrics across Nebraska.
          </p>
        </div>
      </header>
      <AnalyzeDataLoader defaultDomain="infrastructure" />
    </main>
  );
}
