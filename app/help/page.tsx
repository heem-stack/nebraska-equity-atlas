import { getHomeStats } from '@/lib/data';
import homeStatsJson from '@/public/data/home_stats.json';
import { getDomainCatalog } from '@/lib/canonical/domains';
import Breadcrumb from '@/components/breadcrumb';
import HelpClient from '@/components/help-client';
import JsonLd, { breadcrumbJsonLd } from '@/components/json-ld';

import type { Metadata } from 'next';

// This page's "Live dataset stats" tiles were reading home_stats.json's totalIndicators (112)
// and totalDomains (13) -- dead fields home-stats.tsx stopped using when it switched to the
// live catalog, confirmed stale by the same breadth audit that caught app/page.tsx's "100+"
// claim. The indicators/domains tiles below now use the identical computation as Home's own
// stat tiles, so this page can't silently drift back out of sync with what Home and Search
// actually show (totalRaceGroups/totalGeoUnits are unaffected -- home-stats.tsx still reads
// those two from this same static file, so they already match Home).
const NON_SUBJECT_DOMAIN_SLUGS = ['zcta'];
const subjectDomains = getDomainCatalog().filter(
  (d) => d.indicatorCount > 0 && !NON_SUBJECT_DOMAIN_SLUGS.includes(d.slug)
);
const totalIndicators = subjectDomains.reduce((sum, d) => sum + d.indicatorCount, 0);
const totalDomains = subjectDomains.length;

export const metadata: Metadata = {
  title: 'Help Center — How to Use Nebraska Equity Atlas',
  description:
    'Help center for Nebraska Equity Atlas. Learn how to search equity data, filter by race and geography, download datasets, analyze racial disparities, and build grant needs statements.',
  keywords: [
    'Nebraska equity atlas help',
    'how to use Nebraska equity data',
    'Nebraska equity atlas guide',
    'Nebraska race data tutorial',
    'equity atlas methodology',
    'Nebraska equity data sources',
    'Nebraska racial equity data methodology',
    'Nebraska ACS data methodology',
    'equity indicator data sources Nebraska',
    'Nebraska disparity data FAQ',
    'Nebraska equity data county level guide',
    'Nebraska equity data city level help',
    'Nebraska equity data ZIP code tutorial',
    'how to find Nebraska race data by county',
    'Nebraska equity atlas data methodology county',
    'Nebraska racial equity atlas user guide',
  ],
  openGraph: {
    title: 'Help Center — Nebraska Equity Atlas',
    description:
      'Learn how to search, filter, download, and analyze racial equity data for Nebraska using the Nebraska Equity Atlas.',
    type: 'website',
    url: 'https://neequityatlas.com/help',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Help Center — Nebraska Equity Atlas',
    description: 'Learn how to use Nebraska Equity Atlas to explore racial equity data.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/help',
  },
};

const stats = getHomeStats();

const helpBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Help Center', url: 'https://neequityatlas.com/help' },
]);

export default function HelpPage() {
  return (
    <main>
      <JsonLd data={helpBreadcrumbLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Help Center' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Help &amp; Documentation</h1>
          <p className="page-header__lead">
            Learn how to use Nebraska Equity Atlas tools, understand the data, and get answers
            to common questions about methodology and sources.
          </p>
        </div>
      </header>

      {/* Live dataset stats */}
      <div className="container" style={{ padding: 'var(--space-6, 1.5rem) var(--space-4, 1rem) 0' }}>
        <div className="stat-tiles">
          <div className="stat-tile">
            <div className="stat-tile__value">{totalIndicators.toLocaleString()}</div>
            <div className="stat-tile__label">Equity indicators</div>
          </div>
          <div className="stat-tile">
            <div className="stat-tile__value">{totalDomains}</div>
            <div className="stat-tile__label">Domains</div>
          </div>
          <div className="stat-tile">
            <div className="stat-tile__value">{homeStatsJson.totalRaceGroups}</div>
            <div className="stat-tile__label">Race / ethnicity groups</div>
          </div>
          <div className="stat-tile">
            <div className="stat-tile__value">{homeStatsJson.totalGeoUnits.toLocaleString()}</div>
            <div className="stat-tile__label">Geographic units</div>
          </div>
        </div>
        <p style={{ marginTop: '0.5rem', fontSize: '0.8rem', color: 'var(--g-ink-light, #555)' }}>
          Data freshness: ACS 2019–2023 5-year estimates (published 2024). Updated annually.
        </p>
      </div>

      <HelpClient stats={stats} />
    </main>
  );
}
