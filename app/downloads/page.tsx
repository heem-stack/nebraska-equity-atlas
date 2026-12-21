import Breadcrumb from '@/components/breadcrumb';
import DownloadsClient from '@/components/downloads-client';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';
import SeoIntro from '@/components/seo-intro';
import { subjectDomains, indicatorCountApprox, domainCount } from '@/lib/seo-site';

import type { Metadata } from 'next';

// The indicator count in copy comes from lib/seo-site.ts (home_stats.json, refreshed from the registry on every build) so it
// matches Home, Search and Methodology. The legacy downloads_meta.json tally this file used to count disagrees with them.

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Download Nebraska Equity Data',
  description:
    `Download free Nebraska racial equity data as CSV or JSON: about ${indicatorCountApprox} indicators on health, economics, education, housing, and justice, with sources.`,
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
    title: 'Download Nebraska Equity Data (CSV & JSON)',
    description:
      `Free Nebraska racial equity datasets in CSV or JSON format. About ${indicatorCountApprox} indicators across economics, education, health, housing, and social justice.`,
    type: 'website',
    url: 'https://neequityatlas.com/downloads',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Download Nebraska Equity Data (CSV & JSON)',
    description: `Free Nebraska racial equity datasets. About ${indicatorCountApprox} indicators across health, economics, education, and housing.`,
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
    `Free downloadable racial equity datasets for Nebraska: about ${indicatorCountApprox} indicators in CSV and JSON format covering health, economics, education, housing, and social justice disparities. Sourced from ACS, BLS, CDC BRFSS, HUD CHAS, and FBI UCR.`,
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
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={breadcrumbLd} />
      <JsonLd data={downloadsDatasetLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Downloads' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Equity Data Downloads</h1>
          <p className="page-header__lead">
            Export Nebraska Equity Atlas data in CSV or JSON format. Filter by domain and download the full
            dataset or a targeted subset for research, policy analysis, or community use.
          </p>
        </div>
      </header>
      <DownloadsClient />
      <SeoIntro
        heading="About these downloads"
        links={[
          { href: '/methodology', label: 'Methodology and sources' },
          { href: '/help#policies', label: 'Terms of use and required attribution' },
          { href: '/search', label: 'Search before you download' },
        ]}
      >
        <p>
          Nebraska Equity Atlas publishes its race and ethnicity equity indicators as free CSV and JSON downloads.
          The catalog holds about {indicatorCountApprox} indicators in {domainCount} domains:{' '}
          {subjectDomains.map((d) => d.label).join(', ')}.
        </p>
        <p style={{ marginTop: '0.75rem' }}>
          Data come from public sources, including the U.S. Census Bureau American Community Survey, the CDC,
          the Bureau of Labor Statistics, HUD, and the FBI. Each indicator lists its source and data vintage. Use of the
          data is governed by the terms of use, which allow non-commercial public-interest use with attribution to
          Nebraska Equity Atlas, PPRP Innovations.
        </p>
      </SeoIntro>
    </main>
  );
}
