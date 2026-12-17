import Breadcrumb from '@/components/breadcrumb';
import BudgetClient from '@/components/budget-client';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';

import type { Metadata } from 'next';

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Nebraska Budget & Spending — Federal & State Equity Analysis',
  description:
    'Explore Nebraska federal and state budget spending by domain (health, education, housing, workforce) with racial equity overlays, county maps, and year-over-year trend analysis. FY2008–FY2024.',
  keywords: [
    'Nebraska budget spending',
    'Nebraska federal spending by county',
    'Nebraska state appropriations',
    'Nebraska equity budget analysis',
    'Nebraska Medicaid spending race',
    'Nebraska education funding equity',
    'Nebraska housing spending',
    'federal grants Nebraska counties',
    'Nebraska budget vs actual spending',
    'Nebraska fiscal year spending data',
    'Nebraska federal spending Douglas County',
    'Nebraska federal spending Lancaster County',
    'Nebraska federal spending by city',
    'Nebraska federal spending by ZIP code',
    'Nebraska equity spending Omaha',
    'Nebraska equity spending Lincoln',
    'Nebraska county federal grants spending',
    'Nebraska state budget by region',
  ],
  openGraph: {
    title: 'Nebraska Budget & Spending — Federal & State Equity Analysis',
    description:
      'Nebraska federal and state spending by domain with racial equity rate ratios, county choropleth maps, and trend analysis. FY2008–FY2024.',
    type: 'website',
    url: 'https://neequityatlas.com/budget',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Budget & Spending — Federal & State Equity Analysis',
    description:
      'Nebraska federal and state spending by domain with racial equity overlays, county maps, and trend analysis.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/budget',
  },
};

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Budget & Spending', url: 'https://neequityatlas.com/budget' },
]);

const datasetLd = datasetJsonLd({
  name: 'Nebraska Budget & Spending — Federal and State Fiscal Data',
  description:
    'Nebraska federal grants and contracts by county (USASpending.gov) FY2008–FY2024 and state appropriations (Nebraska Legislature) FY2015–FY2024, with racial equity per-capita estimates across health, education, housing, criminal justice, workforce, infrastructure, and social services domains.',
  url: 'https://neequityatlas.com/budget',
  keywords: [
    'Nebraska federal spending',
    'Nebraska state budget',
    'Nebraska fiscal equity',
    'county spending data',
  ],
  domain: 'Budget & Spending',
});

export default function BudgetPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={datasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Budget & Spending' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Budget &amp; Spending</h1>
          <p className="page-header__lead">
            Analyze federal and state spending in Nebraska by domain, county, and fiscal year.
            Explore racial equity gaps across health, education, housing, and more — with
            budgeted vs. actual comparisons and per-capita rate ratios.
          </p>
        </div>
      </header>
      <BudgetClient />
    </main>
  );
}
