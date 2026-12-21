import type { Metadata } from 'next';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeDataLoader from '@/components/analyze-data-loader';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';

export const metadata: Metadata = {
  title: 'Nebraska Health Insurance Disparities by Race — Uninsured Rate & Coverage Data',
  description:
    'Free data on health insurance disparities in Nebraska by race: uninsured rates, Medicaid enrollment, and healthcare access gaps. Compare all racial and ethnic groups using SAHIE and ACS data.',
  keywords: [
    'Nebraska uninsured rate by race',
    'Nebraska health insurance disparities',
    'Black Nebraska uninsured data',
    'Nebraska Medicaid enrollment by race',
    'health coverage gap Nebraska race',
    'health insurance access disparities Nebraska',
    'Uninsured Rate Access Panel Nebraska',
    'Health Disparity Screener Nebraska insurance',
    'Uninsured Rate Progress Nebraska HP2030',
    'HP2030 Multi-Metric Scorecard Nebraska health coverage',
    'Nebraska health insurance data by county',
    'Nebraska health insurance data by city',
    'Nebraska health insurance data by ZIP code',
    'uninsured rate Douglas County Nebraska',
    'Medicaid enrollment Lancaster County Nebraska',
    'health coverage gap Omaha Nebraska',
    'health insurance access Lincoln Nebraska',
    'Nebraska uninsured rate by county',
    'Nebraska health coverage by ZIP code',
    'health insurance equity Nebraska state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Health Insurance Disparities by Race',
    description: 'Free data on health insurance coverage and uninsured rate disparities in Nebraska by race.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/health-insurance',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Health Insurance Disparities by Race',
    description: 'Health insurance coverage and uninsured rate disparities in Nebraska by race.',
  },
  alternates: { canonical: 'https://neequityatlas.com/analyze/health-insurance' },
};

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Health Insurance', url: 'https://neequityatlas.com/analyze/health-insurance' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Health Insurance Coverage by Race',
  description: 'Health insurance and uninsured rate indicators for Nebraska by race — sourced from SAHIE and ACS.',
  url: 'https://neequityatlas.com/analyze/health-insurance',
  keywords: ['Nebraska uninsured rate by race', 'Nebraska health insurance disparities', 'health coverage gap Nebraska'],
  domain: 'Health Insurance',
});

export default function AnalyzeHealthInsurancePage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze', href: '/analyze' }, { label: 'Health Insurance' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Health Insurance Analysis</h1>
          <p className="page-header__lead">
            Explore uninsured rates, Medicaid enrollment, and healthcare access disparities by race across Nebraska — sourced from SAHIE and ACS 5-Year Estimates.
          </p>
        </div>
      </header>
      <AnalyzeDataLoader defaultDomain="health_insurance" />
    </main>
  );
}
