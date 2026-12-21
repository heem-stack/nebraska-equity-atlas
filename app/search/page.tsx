import { Suspense } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import Breadcrumb from '@/components/breadcrumb';
import SearchSidebar from '@/components/search-sidebar';
import JsonLd, { breadcrumbJsonLd } from '@/components/json-ld';
import SeoIntro from '@/components/seo-intro';
import { indicatorCountApprox, subjectDomains, totalIndicators, domainCount } from '@/lib/seo-site';
import { domainChips } from '@/lib/domain-chips';

const NebraskaMap = dynamic(() => import('@/components/nebraska-map'), { ssr: false });

import type { Metadata } from 'next';

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Search Nebraska Equity Data by Place',
  description:
    `Search about ${indicatorCountApprox} racial equity indicators for any Nebraska ZIP code, city, or county. Filter by race and subject area to compare gaps across places.`,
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
      `Search about ${indicatorCountApprox} racial equity indicators for any Nebraska ZIP code, city, or county. Filter by race and domain.`,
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

// Counts come from lib/seo-site.ts: the 14 canonical domains with registry-derived indicator counts (the same
// numbers as Home's tiles and chips), never the legacy downloads_meta tags that counted non-subject buckets as domains.
const domainBrowseList = subjectDomains;
const domainFilterChips = domainChips();

const searchBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Search Equity Data', url: 'https://neequityatlas.com/search' },
]);

export default function SearchPage() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={searchBreadcrumbLd} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Search Equity Data</h1>
          <p className="page-header__lead">
            Search Nebraska Equity Atlas by place, race, and subject area to find the indicators you need.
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
                {totalIndicators.toLocaleString()} indicators across {domainCount} domains. Select a geography on the left to explore data.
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
                    <span>{d.label}</span>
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

      <SeoIntro
        heading="How to search Nebraska equity data"
        links={domainFilterChips.map((d) => ({
          href: `/search?domains=${encodeURIComponent(d.slug)}`,
          label: `${d.label} indicators`,
        }))}
        linksLabel="Browse indicators by subject area"
      >
        <p>
          Use Search to find race and ethnicity equity indicators for Nebraska as a whole, any of its 93 counties,
          cities and towns, or a ZIP code. Pick a place on the map or in the filters, choose one or more race and
          ethnicity groups and subject areas, and open the results to compare each group with the place&rsquo;s overall
          rate (for Nebraska as a whole, the Nebraska state average).
        </p>
        <p style={{ marginTop: '0.75rem' }}>
          The catalog holds {totalIndicators.toLocaleString()} indicators across{' '}
          {domainCount} domains (an indicator is one distinct statistic, such as the poverty rate; housing and
          infrastructure share one filter), from public sources including the U.S. Census Bureau, the CDC,
          the Bureau of Labor Statistics, HUD, and the FBI. See the <Link href="/methodology">methodology</Link> for how each
          comparison is calculated.
        </p>
      </SeoIntro>
    </main>
  );
}

