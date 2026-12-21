import type { Metadata } from 'next';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeDataLoader from '@/components/analyze-data-loader';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


export const metadata: Metadata = {
  title: 'Nebraska Civic Engagement Disparities by Race — Voter Registration & Participation Data',
  description:
    'Free data on racial civic engagement disparities in Nebraska: voter registration rates, voter turnout, political representation, and civic participation gaps. Compare Black, White, Hispanic, and Native American civic outcomes across Nebraska geographies.',
  keywords: [
    'Nebraska civic engagement by race',
    'Nebraska voter registration by race',
    'Black Nebraska voter data',
    'Nebraska voter turnout by race',
    'civic equity Nebraska',
    'Nebraska political representation by race',
    'civic participation disparities Nebraska',
    'civic engagement data Nebraska free',
    'Nebraska voting rights data',
    'Nebraska civic data by county',
    'Nebraska civic data by city',
    'voter registration rate Douglas County Nebraska',
    'voter turnout Lancaster County Nebraska',
    'civic engagement Omaha Nebraska',
    'civic engagement Lincoln Nebraska',
    'Nebraska civic participation by geography',
    'Nebraska voting data by county',
    'civic equity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Civic Engagement Disparities by Race — Voter Registration & Participation Data',
    description:
      'Free data: racial civic engagement disparities in Nebraska — voter registration, voter turnout, and political representation by race group.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/civic',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Civic Engagement Disparities by Race',
    description: 'Free civic engagement data for Nebraska: voter registration, voter turnout, and political representation by race.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/civic',
  },
};

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Civic Engagement Disparities', url: 'https://neequityatlas.com/analyze/civic' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Civic Engagement Disparities by Race',
  description:
    'Race-disaggregated civic engagement indicators for Nebraska: voter registration rates, voter turnout, political representation, and civic participation gaps — sourced from election data and community surveys.',
  url: 'https://neequityatlas.com/analyze/civic',
  keywords: [
    'Nebraska civic disparities',
    'racial civic engagement Nebraska',
    'Nebraska voter registration by race',
    'civic equity Nebraska data',
  ],
  domain: 'Civic Engagement Disparities',
});

export default function AnalyzeCivicPage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Civic Engagement' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Civic Engagement Equity Analysis</h1>
          <p className="page-header__lead">
            Explore racial equity gaps in voter registration, voter turnout, and political representation across Nebraska communities.
          </p>
        </div>
      </header>
      <AnalyzeDataLoader defaultDomain="civic" />
    </main>
  );
}
