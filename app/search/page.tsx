import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import Breadcrumb from '@/components/breadcrumb';
import SearchSidebar from '@/components/search-sidebar';
import ZipSearch from '@/components/zip-search';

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

export default function SearchPage() {
  return (
    <main>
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
          <section>
            <h2 style={{ marginTop: '2rem' }}>Find a geography</h2>
            <Suspense fallback={null}>
              <ZipSearch />
            </Suspense>
            <p style={{ color: '#3d4551', marginTop: '1.5rem', fontSize: '0.95rem' }}>
              Enter a ZIP code or select filters to explore equity indicators across Nebraska.
              Results show race-disaggregated data for economics, education, health, housing, and social justice.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}

