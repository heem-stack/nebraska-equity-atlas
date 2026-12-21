import type { Metadata } from 'next';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeDataLoader from '@/components/analyze-data-loader';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


export const metadata: Metadata = {
  title: 'Nebraska Infrastructure Equity by Race — Broadband & Public Transit Access Data',
  description:
    'Free data on racial equity in Nebraska infrastructure access: broadband subscription and public transit commuting by race, with the construction-contracting tools (DBE goals, prevailing wage, Section 3) in the Construction & Contracting domain group.',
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
    title: 'Nebraska Infrastructure Equity by Race — Broadband & Public Transit Access Data',
    description:
      'Free data: racial equity in Nebraska infrastructure access — broadband subscription and public transit commuting by race.',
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
            Analyze racial equity gaps in infrastructure access across Nebraska: broadband subscription and public transit commuting by race. The construction-contracting tools (DBE goal calculator, prevailing wage checker, Section 3 workforce requirements) are in the <strong>Construction &amp; Contracting</strong> group of the Domains list below.
          </p>
        </div>
      </header>
      <AnalyzeDataLoader defaultDomain="infrastructure" />
    </main>
  );
}
