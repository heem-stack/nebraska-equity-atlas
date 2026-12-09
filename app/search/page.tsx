import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import Breadcrumb from '@/components/breadcrumb';
import SearchSidebar from '@/components/search-sidebar';
import ZipSearch from '@/components/zip-search';
import SearchFilters from '@/components/search-filters';

const NebraskaMap = dynamic(() => import('@/components/nebraska-map'), { ssr: false });

export const runtime = 'edge';

export const metadata = {
  title: 'Search · Nebraska Equity Atlas',
};

interface SearchPageProps {
  searchParams: { topic?: string };
}

export default function SearchPage({ searchParams }: SearchPageProps) {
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
            <hr style={{ margin: '2rem 0', border: 'none', borderTop: '1px solid #dfe1e2' }} />
            <h3 style={{ marginBottom: '1rem' }}>Search with Filters</h3>
            <SearchFilters initialTopic={searchParams.topic} />
          </section>
        </div>
      </div>
    </main>
  );
}

