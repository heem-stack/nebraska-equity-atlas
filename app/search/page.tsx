import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import Breadcrumb from '@/components/breadcrumb';
import SearchSidebar from '@/components/search-sidebar';
import JsonLd, { breadcrumbJsonLd } from '@/components/json-ld';
import { getDomainCatalog } from '@/lib/canonical/domains';

const NebraskaMap = dynamic(() => import('@/components/nebraska-map'), { ssr: false });

import type { Metadata } from 'next';

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Search Nebraska Equity Data — County, City, ZIP Code & State Level',
  description:
    'Search 100+ racial equity indicators for any Nebraska ZIP code, city, or county. Find state, county, city, and ZIP code level data for all 93 Nebraska counties and 35+ cities. Filter by race, domain, and geography.',
  keywords: [
    'Nebraska equity data search',
    'Nebraska ZIP code race data',
    'Nebraska racial equity indicators',
    'search Nebraska race statistics',
    'Nebraska health disparities search',
    'Nebraska county race data',
    'Nebraska city equity data',
    'Nebraska race data by ZIP code',
    'Nebraska equity data by state',
    'Nebraska equity data by county',
    'Nebraska equity data by city',
    'Nebraska equity data by ZIP code',
    'Douglas County Nebraska racial equity data',
    'Lancaster County Nebraska equity data',
    'Sarpy County Nebraska equity data',
    'Hall County Nebraska equity data',
    'Buffalo County Nebraska equity data',
    'Dodge County Nebraska equity data',
    'Madison County Nebraska equity data',
    'Scotts Bluff County Nebraska equity data',
    'Adams County Nebraska equity data',
    'Dakota County Nebraska equity data',
    'Platte County Nebraska equity data',
    'Cass County Nebraska equity data',
    'Gage County Nebraska equity data',
    'Washington County Nebraska equity data',
    'Thurston County Nebraska equity data',
    'Dawson County Nebraska equity data',
    'Omaha Nebraska racial equity data',
    'Lincoln Nebraska race data',
    'Bellevue Nebraska equity data',
    'Grand Island Nebraska equity data',
    'Kearney Nebraska race data',
    'Fremont Nebraska equity data',
    'Hastings Nebraska race data',
    'Norfolk Nebraska equity data',
    'North Platte Nebraska equity data',
    'Columbus Nebraska race data',
    'South Sioux City Nebraska equity data',
    'Scottsbluff Nebraska race data',
    'Beatrice Nebraska equity data',
    'Lexington Nebraska race data',
    'Schuyler Nebraska equity data',
    'Nebraska race data ZIP 68001 68102 68501 68601 69001',
    'Nebraska data 68000 to 69399 ZIP codes',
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

// 'zcta' excluded: its indicators are the same bachelors/homeownership/MHI rows already
// counted under their real subject domain, just mistagged by geography level — same
// exclusion home-stats.tsx's live-derived totals already apply, kept consistent here.
const NON_SUBJECT_DOMAIN_SLUGS = ['zcta'];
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
// 2026-12-17: this used to read domains_meta.json's own indicator_count fields directly —
// a separately-maintained snapshot that drifted badly out of sync with the real wired
// catalog (128 vs. 613+ real indicators at last check). getDomainCatalog() derives live
// from downloads_meta.json's actual indicators[], the same source home-stats.tsx's
// coverage tiles already use — same live-derive treatment, applied here too.
const domainBrowseList = getDomainCatalog().filter(
  d => d.indicatorCount > 0 && !NON_SUBJECT_DOMAIN_SLUGS.includes(d.slug),
);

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
                {domainBrowseList.reduce((s, d) => s + d.indicatorCount, 0)} indicators across {domainBrowseList.length} domains. Select a geography on the left to explore data.
              </p>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {domainBrowseList.map(d => (
                  <li
                    key={d.slug}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '0.375rem 0',
                      borderBottom: '1px solid #dfe1e2',
                      fontSize: '0.875rem',
                    }}
                  >
                    <span>{DOMAIN_DISPLAY[d.slug] ?? d.label}</span>
                    <span style={{
                      color: '#005ea2',
                      fontWeight: 600,
                      fontSize: '0.8125rem',
                      background: '#e8f1f9',
                      borderRadius: '99px',
                      padding: '0.0625rem 0.5rem',
                    }}>
                      {d.indicatorCount}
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

