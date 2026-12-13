import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import Breadcrumb from '@/components/breadcrumb';
import SearchSidebar from '@/components/search-sidebar';
import JsonLd, { breadcrumbJsonLd } from '@/components/json-ld';
import domainsMetaJson from '@/public/data/domains_meta.json';

const NebraskaMap = dynamic(() => import('@/components/nebraska-map'), { ssr: false });

import type { Metadata } from 'next';

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Search Nebraska Equity Data by ZIP Code, City & County',
  description:
    'Search 100+ racial equity indicators for any Nebraska ZIP code, city, or county. Filter by race, domain (health, economics, education, housing), and geography to explore disparities.',
  keywords: [
    'Nebraska equity data search',
    'Nebraska ZIP code race data',
    'Nebraska racial equity indicators',
    'search Nebraska race statistics',
    'Nebraska health disparities search',
    'Nebraska county race data',
    'Nebraska city equity data',
    'Nebraska race data by ZIP code',
    'Omaha equity data',
    'Lincoln Nebraska race data',
    'Douglas County disparity data',
    'Nebraska disparity by geography',
    'find Nebraska racial equity data',
    'Nebraska equity data filter by race',
  ],
  openGraph: {
    title: 'Search Nebraska Equity Data by ZIP, City & County',
    description:
      'Search 100+ racial equity indicators for any Nebraska ZIP code, city, or county. Filter by race and domain.',
    type: 'website',
    url: 'https://neequityatlas.com/search',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Search Nebraska Equity Data by ZIP, City & County',
    description: 'Find racial equity indicators for any Nebraska ZIP code, city, or county.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/search',
  },
};

type DomainMeta = { domain: string; indicator_count: number };
const DOMAIN_DISPLAY: Record<string, string> = {
  civic: 'Civic Engagement',
  economics: 'Economics',
  education: 'Education',
  health: 'Health',
  housing: 'Housing',
  population: 'Population',
  social_justice: 'Social Justice',
  workforce: 'Workforce',
  demographics: 'Demographics',
  social_services: 'Social Services',
  criminal_justice: 'Criminal Justice',
  child_family_welfare: 'Child & Family Welfare',
  health_insurance: 'Health Insurance',
  policy_legislation: 'Policy & Legislation',
  infrastructure: 'Infrastructure',
  environmental_health: 'Environmental Health',
  workforce_development: 'Workforce Development',
  housing_infrastructure: 'Housing & Infrastructure',
};
const domainBrowseList = (domainsMetaJson as DomainMeta[]).filter(d => d.indicator_count > 0);

const searchBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Search Equity Data', url: 'https://neequityatlas.com/search' },
]);

export default function SearchPage() {
  return (
    <main>
      <JsonLd data={searchBreadcrumbLd} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Search Equity Data</h1>
          <p className="page-header__lead">
            Filter by geography, race, and category to find the indicators you need.
          </p>
        </div>
      </header>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Search' }]} />
      <div className="container">
        <NebraskaMap />
        <div className="search-layout" style={{ marginTop: '2rem' }}>
          <Suspense fallback={null}>
            <SearchSidebar />
          </Suspense>
          <section className="search-main" aria-label="Browse indicators by domain">
            <div style={{ padding: '1.5rem', background: '#f0f0f0', borderRadius: '4px' }}>
              <h2 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '0.5rem', color: '#1b1b1b' }}>
                Browse by Domain
              </h2>
              <p style={{ fontSize: '0.875rem', color: '#565c65', marginBottom: '1rem' }}>
                {domainBrowseList.reduce((s, d) => s + d.indicator_count, 0)} indicators across {domainBrowseList.length} domains. Select a geography on the left to explore data.
              </p>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {domainBrowseList.map(d => (
                  <li
                    key={d.domain}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '0.375rem 0',
                      borderBottom: '1px solid #dfe1e2',
                      fontSize: '0.875rem',
                    }}
                  >
                    <span>{DOMAIN_DISPLAY[d.domain] ?? d.domain}</span>
                    <span style={{
                      color: '#005ea2',
                      fontWeight: 600,
                      fontSize: '0.8125rem',
                      background: '#e8f1f9',
                      borderRadius: '99px',
                      padding: '0.0625rem 0.5rem',
                    }}>
                      {d.indicator_count}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

