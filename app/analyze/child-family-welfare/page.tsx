import type { Metadata } from 'next';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeDataLoader from '@/components/analyze-data-loader';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';

export const metadata: Metadata = {
  title: 'Nebraska Child & Family Welfare Disparities by Race — Family Poverty, Coverage & Housing Data',
  description:
    'Free data on family welfare disparities in Nebraska by race: family poverty, health-insurance coverage, housing stability, and household structure. Compare racial and ethnic groups across Nebraska using ACS 5-year estimates.',
  keywords: [
    'Nebraska child welfare by race',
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
    'child poverty rate Lancaster County Nebraska',
    'child welfare disparities Omaha Nebraska',
    'family welfare Lincoln Nebraska',
    'Nebraska child poverty by county',
    'child welfare equity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Child & Family Welfare Disparities by Race',
    description: 'Free data on family poverty, coverage, housing stability, and household structure disparities in Nebraska by race.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/child-family-welfare',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Child & Family Welfare Disparities by Race',
    description: 'Family poverty, coverage, and housing stability disparities in Nebraska by race.',
  },
  alternates: { canonical: 'https://neequityatlas.com/analyze/child-family-welfare' },
};

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Child & Family Welfare', url: 'https://neequityatlas.com/analyze/child-family-welfare' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Child & Family Welfare by Race',
  description: 'Family welfare indicators for Nebraska by race — family poverty, coverage, housing stability and household structure, sourced from ACS 5-year estimates.',
  url: 'https://neequityatlas.com/analyze/child-family-welfare',
  keywords: ['Nebraska child welfare by race', 'Nebraska family welfare race gap', 'child wellbeing disparities Nebraska'],
  domain: 'Child & Family Welfare',
});

export default function AnalyzeChildFamilyWelfarePage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Child & Family Welfare' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Child & Family Welfare Analysis</h1>
          <p className="page-header__lead">
            Explore family poverty, health-insurance coverage, housing stability, and household structure by race across Nebraska — sourced from ACS 5-Year Estimates. Under-18 and foster-care figures by race are not yet in the atlas.
          </p>
        </div>
      </header>
      <AnalyzeDataLoader defaultDomain="child_family_welfare" />
    </main>
  );
}
