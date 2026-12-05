export const runtime = 'edge';

import Breadcrumb from '@/components/breadcrumb';
import SearchSidebar from '@/components/search-sidebar';
import ZipSearch from '@/components/zip-search';

export const metadata = {
  title: 'Search Â· Nebraska Equity Atlas',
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
        <div className="search-layout">
          <SearchSidebar />
          <section>
            <h2 style={{ marginTop: '2rem' }}>Find a geography</h2>
            <ZipSearch />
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

