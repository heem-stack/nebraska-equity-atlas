import type { Metadata } from 'next';
import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import TopicPills from '@/components/topic-pills';

const ZipSearch = dynamic(() => import('@/components/zip-search'), { ssr: false });
const HomeStats = dynamic(() => import('@/components/home-stats'), { ssr: false });
const NebraskaMap = dynamic(() => import('@/components/nebraska-map'), { ssr: false });
const RaceBarChart = dynamic(() => import('@/components/race-bar-chart'), { ssr: false });

export const runtime = 'edge';

export const metadata: Metadata = {
  title: { absolute: 'Nebraska Equity Atlas — Race & Equity Data for Nebraska' },
  description:
    'Free public race and equity data for Nebraska. Explore 100+ indicators across health, economics, education, housing, and social justice — by ZIP code, city, and county. Data sourced from ACS, BLS, CDC, HUD, and FBI UCR.',
  keywords: [
    'Nebraska equity data',
    'Nebraska racial equity',
    'Black Nebraska',
    'Nebraska race statistics by county',
    'Nebraska equity atlas',
    'racial disparities Nebraska',
    'Nebraska health disparities by race',
    'Nebraska economic disparities',
    'Nebraska equity indicators',
    'race data Nebraska ZIP code',
  ],
  openGraph: {
    title: 'Nebraska Equity Atlas — Race & Equity Data for Nebraska',
    description:
      'Explore 100+ race and equity indicators across Nebraska ZIP codes, cities, and counties. Free public data on health, economics, education, housing, and social justice.',
    type: 'website',
    url: 'https://neequityatlas.com',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Equity Atlas — Race & Equity Data for Nebraska',
    description: 'Explore 100+ race and equity indicators across Nebraska ZIP codes, cities, and counties.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com',
  },
};

const homeDatasetJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Dataset',
  name: 'Nebraska Equity Atlas — Public Racial Equity Dataset',
  description:
    'Race-disaggregated equity indicators for Nebraska covering health disparities, economic disparities, education outcomes, housing access, and social justice. Data sourced from ACS, BLS, CDC, HUD, and FBI UCR.',
  url: 'https://neequityatlas.com',
  keywords: [
    'Nebraska racial equity',
    'racial disparities Nebraska',
    'Black Nebraska data',
    'Nebraska health disparities',
    'Nebraska economic disparities',
    'Nebraska race statistics',
    'equity indicators Nebraska',
  ],
  creator: {
    '@type': 'Organization',
    name: 'PPRP Innovations',
    url: 'https://neequityatlas.com',
  },
  spatialCoverage: 'Nebraska, United States',
  temporalCoverage: '2015/2024',
  isAccessibleForFree: true,
  license: 'https://creativecommons.org/licenses/by/4.0/',
};

export default function Home() {
  return (
    <main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(homeDatasetJsonLd) }}
      />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Equity Atlas</h1>
          <p className="page-header__lead">
            Explore race and ethnicity equity data across Nebraska ZIP codes, cities, and counties.
            All data is publicly sourced from ACS, BLS, FBI UCR, HUD, and CDC.
          </p>
        </div>
      </header>

      <div className="container" style={{ paddingTop: '2rem', paddingBottom: '4rem' }}>
        <section>
          <h2>Find equity data for your community</h2>
          <Suspense fallback={null}>
            <ZipSearch />
          </Suspense>
        </section>

        <section style={{ marginTop: '2.5rem' }}>
          <h2>Nebraska Equity Map</h2>
          <p style={{ color: '#3d4551', fontSize: '0.95rem', marginBottom: '1rem' }}>
            County-level equity data. Click a county or ZIP code to explore indicators.
          </p>
          <Suspense fallback={<div style={{ height: '420px', background: '#f0f4f8', borderRadius: '4px' }} aria-label="Loading map…" />}>
            <NebraskaMap />
          </Suspense>
        </section>

        <Suspense fallback={null}>
          <HomeStats />
        </Suspense>

        <section style={{ marginTop: '2.5rem' }}>
          <h2>Statewide Snapshot</h2>
          <p style={{ color: '#3d4551', fontSize: '0.95rem', marginBottom: '1rem' }}>
            Poverty Rate by race group — Nebraska statewide.
          </p>
          <Suspense fallback={null}>
            <RaceBarChart />
          </Suspense>
        </section>

        <section style={{ marginTop: '3rem' }}>
          <h2>Explore by topic</h2>
          <p style={{ color: '#3d4551', fontSize: '0.95rem' }}>
            Select a domain to filter indicators in the Search view.
          </p>
          <TopicPills />
        </section>
      </div>
    </main>
  );
}
