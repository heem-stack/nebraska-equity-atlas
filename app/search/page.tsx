import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import Breadcrumb from '@/components/breadcrumb';
import SearchSidebar from '@/components/search-sidebar';
import JsonLd, { breadcrumbJsonLd } from '@/components/json-ld';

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
            Filter by geography, race, category, or topic to find the indicators you need.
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

        </div>
      </div>
    </main>
  );
}

