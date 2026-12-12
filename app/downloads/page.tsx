import Breadcrumb from '@/components/breadcrumb';
import DownloadsClient from '@/components/downloads-client';

import type { Metadata } from 'next';

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Download Nebraska Race & Equity Data — CSV & JSON Datasets',
  description:
    'Download free Nebraska racial equity datasets in CSV or JSON format. 100+ indicators across economics, education, health, housing, and social justice. Data sourced from ACS, BLS, CDC, HUD, and FBI UCR.',
  keywords: [
    'download Nebraska equity data',
    'Nebraska race data CSV download',
    'Nebraska racial equity dataset',
    'Nebraska health disparity data download',
    'Nebraska equity indicators CSV',
    'free Nebraska race statistics',
    'Nebraska public data download',
  ],
  openGraph: {
    title: 'Download Nebraska Race & Equity Data — CSV & JSON',
    description:
      'Free Nebraska racial equity datasets in CSV or JSON format. 100+ indicators across economics, education, health, housing, and social justice.',
    type: 'website',
    url: 'https://neequityatlas.com/downloads',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Download Nebraska Race & Equity Data — CSV & JSON',
    description: 'Free Nebraska racial equity datasets. 100+ indicators across health, economics, education, and housing.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/downloads',
  },
};

export default function DownloadsPage() {
  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Downloads' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Downloads</h1>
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
