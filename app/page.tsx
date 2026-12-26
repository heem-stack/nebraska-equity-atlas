import type { Metadata } from 'next';
import { Suspense } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import TopicPills from '@/components/topic-pills';
import SeoIntro from '@/components/seo-intro';
import { FAQ } from '@/lib/seo-faq';
import NebraskaGeoLinks from '@/components/nebraska-geo-links';
import JsonLd from '@/components/json-ld';
import {
  SITE_URL,
  indicatorCountApprox,
  domainCount,
  raceGroupCount,
  geoUnitCount,
  SOURCE_LIST,
} from '@/lib/seo-site';
import RaceBasisNote from '@/components/race-basis-note';
import homeStatsJson from '@/public/data/home_stats.json';

const ZipSearch = dynamic(() => import('@/components/zip-search'), { ssr: false });
const HomeStats = dynamic(() => import('@/components/home-stats'), { ssr: false });
const NebraskaMap = dynamic(() => import('@/components/nebraska-map'), { ssr: false });

export const runtime = 'edge';

// indicatorCountApprox, domainCount and geoUnitCount (lib/seo-site.ts) come from public/data/home_stats.json,
// which the build refreshes from the registry, so this copy always matches the stat tiles below.
const HEADLINE_IDS = [
  ...homeStatsJson.headline_indicators.map((h) => h.indicator_id),
  ...homeStatsJson.topEquityGaps.map((g) => g.indicator_id),
];

export const metadata: Metadata = {
  title: { absolute: 'Nebraska Equity Atlas: Race & Equity Data for Nebraska' },
  description:
    `Free public data on racial and ethnic equity in Nebraska: about ${indicatorCountApprox} indicators by ZIP code, city, and county from ACS, BLS, CDC, HUD, and FBI UCR.`,
  keywords: [
    'Nebraska equity data',
    'Nebraska racial equity',
    'Nebraska disparity data',
    'Black Nebraska',
    'Black Nebraska data',
    'Nebraska race statistics by county',
    'Nebraska equity atlas',
    'racial disparities Nebraska',
    'Nebraska racial disparities 2024',
    'Nebraska health disparities by race',
    'Nebraska economic disparities',
    'Nebraska equity indicators',
    'race data Nebraska ZIP code',
    'Nebraska ACS race data',
    'Nebraska equity data by county',
    'Nebraska equity data by city',
    'Nebraska equity data by ZIP code',
    'Nebraska race data state level',
    'Nebraska race data county level',
    'Nebraska race data city level',
    'Nebraska race data ZIP code level',
    'Nebraska data Douglas County',
    'Nebraska data Lancaster County',
    'Nebraska data Sarpy County',
    'Nebraska data Hall County',
    'Nebraska data Buffalo County',
    'Nebraska data Madison County',
    'Nebraska data Scotts Bluff County',
    'Nebraska data Adams County',
    'Nebraska data Dakota County',
    'Nebraska data Dodge County',
    'Omaha racial equity data',
    'Lincoln Nebraska race statistics',
    'Grand Island Nebraska data',
    'Kearney Nebraska equity data',
    'Fremont Nebraska race data',
    'Norfolk Nebraska equity data',
    'North Platte Nebraska data',
    'Columbus Nebraska race data',
    'Bellevue Nebraska equity data',
    'South Sioux City Nebraska data',
    'Nebraska data ZIP code 68001 68102 68501',
    'Nebraska equity data by ZIP 68000 69000',
    'Nebraska race data by geography',
    'Douglas County equity data',
    'Lancaster County equity data',
    'Nebraska poverty by race county',
    'Nebraska income disparity county level',
    'Nebraska race data free',
    'state of Black Nebraska data',
    'Nebraska race statistics 2024',
  ],
  openGraph: {
    title: 'Nebraska Equity Atlas — Race & Equity Data for Nebraska',
    description:
      `Explore about ${indicatorCountApprox} race and equity indicators across Nebraska ZIP codes, cities, and counties. Free public data on health, economics, education, housing, and social justice.`,
    type: 'website',
    url: 'https://neequityatlas.com',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Equity Atlas — Race & Equity Data for Nebraska',
    description: `Explore about ${indicatorCountApprox} race and equity indicators across Nebraska ZIP codes, cities, and counties.`,
  },
  alternates: {
    canonical: 'https://neequityatlas.com',
  },
};

// One WebPage node that points at the site-wide WebSite / Organization / DataCatalog / Dataset
// nodes defined once in app/layout.tsx (same @ids), instead of re-declaring a second DataCatalog
// and Organization with colliding @ids on this page.
const homeWebPageJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  '@id': `${SITE_URL}/#webpage`,
  url: SITE_URL,
  name: 'Nebraska Equity Atlas — Race, Equity & Disparity Data for Nebraska',
  description: `Free public race and disparity data for Nebraska. About ${indicatorCountApprox} equity indicators in ${domainCount} domains, searchable by ZIP code, city, and county.`,
  inLanguage: 'en-US',
  isPartOf: { '@id': `${SITE_URL}/#website` },
  publisher: { '@id': `${SITE_URL}/#organization` },
  about: { '@id': `${SITE_URL}/#dataset` },
  mainEntity: { '@id': `${SITE_URL}/#datacatalog` },
};

const HOME_ABOUT_LINKS = [
  { href: '/search', label: 'Search by ZIP code, city, or county' },
  { href: '/analyze', label: 'Analyze racial equity gaps' },
  { href: '/downloads', label: 'Download CSV and JSON data' },
  { href: '/legislation', label: 'Legislation tracker' },
  { href: '/grant-builder', label: 'Grant needs statement builder' },
  { href: '/methodology', label: 'Methodology, sources, and FAQ' },
];

export default function Home() {
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={homeWebPageJsonLd} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Equity Atlas</h1>
          <p className="page-header__lead">
            Nebraska Equity Atlas is a free public data tool from PPRP Innovations in Omaha that compares
            outcomes by race and ethnicity across Nebraska ZIP codes, cities, and counties, using public data
            from ACS, BLS, FBI UCR, HUD, and CDC.
          </p>
        </div>
      </header>

      <div className="container home-root" style={{ paddingTop: '2rem', paddingBottom: '4rem' }}>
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
        <div style={{ marginTop: '1rem' }}>
          <RaceBasisNote ids={HEADLINE_IDS} />
        </div>

        {/* 2026-12-17 (home-audit): removed the "Statewide Snapshot" section (race-bar-chart.tsx)
            -- it duplicated HomeStats' own "Key Equity Gaps" section immediately above with less
            information (2 of the same 5 indicators, fewer race groups visible at once, no rate
            ratios), confirmed live. Keeping both showed every shared indicator twice on the page
            for no benefit; removed the redundant, lower-fidelity copy rather than the richer one. */}

        <section style={{ marginTop: '3rem' }}>
          <h2>Explore by topic</h2>
          <p style={{ color: '#3d4551', fontSize: '0.95rem' }}>
            Select a domain to filter indicators in the Search view.
          </p>
          <TopicPills />
        </section>
      </div>

      <NebraskaGeoLinks />

      <SeoIntro heading="About Nebraska Equity Atlas" links={HOME_ABOUT_LINKS} linksLabel="Explore the Nebraska Equity Atlas">
        <p>
          Nebraska Equity Atlas is a free, public data tool from PPRP Innovations in Omaha, Nebraska. It shows how
          outcomes differ by race and ethnicity across the state, with about {indicatorCountApprox} indicators in{' '}
          {domainCount} domains, covering {raceGroupCount} race and ethnicity groups and{' '}
          {geoUnitCount.toLocaleString()} geographic units: Nebraska as a whole, all 93 counties, cities and towns, ZIP codes and census tracts.
        </p>
        <p style={{ marginTop: '0.75rem' }}>
          Every indicator comes from public sources: {SOURCE_LIST}, along with state and federal education,
          health, and justice data. Each number is shown with its source and data year, and each race and ethnicity
          group is compared with the Nebraska state average. Read the{' '}
          <Link href="/methodology">methodology and FAQ</Link> for the full list of sources, how gaps are calculated, and the
          limits of the data.
        </p>
      </SeoIntro>

      <section className="container" aria-label="Quick answers" style={{ paddingBottom: '3rem' }}>
        <h2>Quick answers</h2>
        {FAQ.slice(0, 4).map((item) => (
          <div key={item.q} style={{ marginTop: '1rem', maxWidth: '60rem' }}>
            <h3>{item.q}</h3>
            <p style={{ color: '#3d4551', fontSize: '0.95rem', lineHeight: 1.6 }}>{item.a}</p>
          </div>
        ))}
        <p className="tap-links" style={{ marginTop: '1rem' }}>
          <Link href="/methodology">More answers on the methodology page</Link>
        </p>
      </section>
    </main>
  );
}
