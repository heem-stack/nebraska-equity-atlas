import Breadcrumb from '@/components/breadcrumb';
import DownloadsClient from '@/components/downloads-client';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';
import downloadsMeta from '@/public/data/downloads_meta.json';

import type { Metadata } from 'next';

// Was a hand-typed read of home_stats.json's dead `totalIndicators` field (112) -- confirmed
// stale by the same breadth audit that caught app/page.tsx's "100+" claim: this page's own
// on-page stat tile (downloads-client.tsx) already shows the live downloads_meta.json count
// (619+), so the SEO description/OG/Twitter/JSON-LD text was telling search engines and
// social-share previews a number ~5.5x smaller than what a visitor actually finds on the page.
// Filters test/placeholder ids the same way downloads-client.tsx does, so this always matches
// what the live page renders rather than drifting from it.
const indicatorCount = downloadsMeta.indicators.filter(
  (i) => !/^(nea_test|testing)/i.test(i.id)
).length;

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Download Nebraska Race & Equity Data — Datasets & Data Downloads',
  description:
    `Download free Nebraska racial equity datasets in CSV or JSON format. ${indicatorCount} indicators across economics, education, health, housing, and social justice. Data sourced from ACS, BLS, CDC, HUD, and FBI UCR.`,
  keywords: [
    'download Nebraska equity data',
    'Nebraska race data CSV download',
    'Nebraska racial equity dataset',
    'Nebraska health disparity data download',
    'Nebraska equity indicators CSV',
    'free Nebraska race statistics',
    'Nebraska public data download',
    'Nebraska ACS race data download',
    'Nebraska equity data open data',
    'Nebraska race data by county download',
    'Nebraska disparity dataset free',
    'Black Nebraska data download',
    'Nebraska CDC data by race',
    'Nebraska BLS data by race',
    'Nebraska equity data by county download',
    'Nebraska equity data by city download',
    'Nebraska equity data by ZIP code download',
    'Douglas County Nebraska data download',
    'Lancaster County Nebraska data download',
    'Omaha Nebraska race data download',
    'Lincoln Nebraska equity data download',
    'Nebraska equity data state level download',
    'Nebraska race data open dataset CSV',
  ],
  openGraph: {
    title: 'Download Nebraska Race & Equity Data — Datasets & Data Downloads',
    description:
      `Free Nebraska racial equity datasets in CSV or JSON format. ${indicatorCount} indicators across economics, education, health, housing, and social justice.`,
    type: 'website',
    url: 'https://neequityatlas.com/downloads',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Download Nebraska Race & Equity Data — Datasets & Data Downloads',
    description: `Free Nebraska racial equity datasets. ${indicatorCount} indicators across health, economics, education, and housing.`,
  },
  alternates: {
    canonical: 'https://neequityatlas.com/downloads',
  },
};

const breadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Downloads', url: 'https://neequityatlas.com/downloads' },
]);

const downloadsDatasetLd = datasetJsonLd({
  name: 'Nebraska Equity Atlas — Downloadable Race & Disparity Datasets',
  description:
    `Free downloadable racial equity datasets for Nebraska: ${indicatorCount} indicators in CSV and JSON format covering health, economics, education, housing, and social justice disparities. Sourced from ACS, BLS, CDC BRFSS, HUD CHAS, and FBI UCR.`,
  url: 'https://neequityatlas.com/downloads',
  keywords: [
    'Nebraska equity dataset download',
    'Nebraska race data CSV',
    'Nebraska disparity data free',
    'Nebraska ACS race statistics',
    'health disparities Nebraska data',
    'economic disparities Nebraska data',
  ],
  domain: 'Race & Equity Data Downloads',
});

export default function DownloadsPage() {
  return (
    <main>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={downloadsDatasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Downloads' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Equity Data Downloads</h1>
          <p className="page-header__lead">
            Export Nebraska equity data in CSV or JSON format. Filter by domain and download the full
            dataset or a targeted subset for research, policy analysis, or community use.
          </p>
        </div>
      </header>
      <DownloadsClient />
    </main>
  );
}
