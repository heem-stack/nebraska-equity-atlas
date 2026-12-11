import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import GovBanner from '@/components/gov-banner';
import GovNav from '@/components/gov-nav';

const publicSans = localFont({
  src: [
    {
      path: '../node_modules/@fontsource/public-sans/files/public-sans-latin-400-normal.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../node_modules/@fontsource/public-sans/files/public-sans-latin-600-normal.woff2',
      weight: '600',
      style: 'normal',
    },
    {
      path: '../node_modules/@fontsource/public-sans/files/public-sans-latin-700-normal.woff2',
      weight: '700',
      style: 'normal',
    },
    {
      path: '../node_modules/@fontsource/public-sans/files/public-sans-latin-800-normal.woff2',
      weight: '800',
      style: 'normal',
    },
  ],
  variable: '--font-public-sans',
  display: 'swap',
  preload: true,
});

export const metadata: Metadata = {
  metadataBase: new URL('https://neequityatlas.com'),
  title: {
    default: 'Nebraska Equity Atlas — Racial Equity Data for Nebraska',
    template: '%s | Nebraska Equity Atlas',
  },
  description:
    'Explore race and ethnicity equity data across Nebraska ZIP codes, cities, and counties. Free public data on 100+ indicators covering health, economics, education, housing, and social justice disparities by race.',
  keywords: [
    'Nebraska equity data',
    'Nebraska racial equity',
    'Black Nebraska data',
    'Nebraska health disparities by race',
    'Nebraska race statistics',
    'Nebraska equity atlas',
    'racial disparities Nebraska',
    'Nebraska equity indicators',
    'Nebraska race data by county',
    'equity data Nebraska ZIP code',
  ],
  authors: [{ name: 'PPRP Innovations' }],
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: 'https://neequityatlas.com',
    siteName: 'Nebraska Equity Atlas',
    title: 'Nebraska Equity Atlas — Racial Equity Data for Nebraska',
    description:
      'Free public race and equity data for Nebraska. Explore 100+ indicators across health, economics, education, housing, and social justice — by ZIP code, city, and county.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Equity Atlas — Racial Equity Data for Nebraska',
    description:
      'Free public race and equity data for Nebraska. Explore 100+ indicators across health, economics, education, housing, and social justice.',
  },
  manifest: '/manifest.json',
  themeColor: '#005EA2',
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
    },
  },
};

const websiteJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      '@id': 'https://neequityatlas.com/#website',
      name: 'Nebraska Equity Atlas',
      url: 'https://neequityatlas.com',
      description:
        'Race and ethnicity equity data for Nebraska ZIP codes, cities, and counties. Public data on health, economics, education, housing, and social justice disparities.',
      inLanguage: 'en-US',
      potentialAction: {
        '@type': 'SearchAction',
        target: {
          '@type': 'EntryPoint',
          urlTemplate: 'https://neequityatlas.com/results?geo={search_term_string}',
        },
        'query-input': 'required name=search_term_string',
      },
    },
    {
      '@type': 'Organization',
      '@id': 'https://neequityatlas.com/#organization',
      name: 'PPRP Innovations',
      url: 'https://neequityatlas.com',
      description:
        'Public policy research and practice organization specializing in racial equity data and analysis for Nebraska communities.',
      contactPoint: {
        '@type': 'ContactPoint',
        contactType: 'research',
        email: 'info@pprpinnovations.com',
        areaServed: 'Nebraska',
      },
    },
    {
      '@type': 'Dataset',
      '@id': 'https://neequityatlas.com/#dataset',
      name: 'Nebraska Equity Atlas Dataset',
      description:
        'Race-disaggregated equity indicators for Nebraska ZIP codes, cities, and counties covering health disparities, economic disparities, education outcomes, housing access, and social justice.',
      url: 'https://neequityatlas.com/downloads',
      keywords: [
        'Nebraska racial equity',
        'racial disparities Nebraska',
        'Black Nebraska health data',
        'Nebraska race statistics',
        'health disparities Nebraska',
        'economic disparities Nebraska',
        'Nebraska equity indicators',
      ],
      creator: { '@id': 'https://neequityatlas.com/#organization' },
      spatialCoverage: 'Nebraska, United States',
      temporalCoverage: '2015/2024',
      isAccessibleForFree: true,
      license: 'https://creativecommons.org/licenses/by/4.0/',
      distribution: [
        {
          '@type': 'DataDownload',
          encodingFormat: 'text/csv',
          contentUrl: 'https://neequityatlas.com/downloads',
        },
        {
          '@type': 'DataDownload',
          encodingFormat: 'application/json',
          contentUrl: 'https://neequityatlas.com/downloads',
        },
      ],
    },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={publicSans.variable}>
      <head>
        {/* Preconnect to R2 CDN that serves static data files */}
        <link rel="preconnect" href="https://pub-0127d4ad48f24685b22ebb63aa869484.r2.dev" crossOrigin="anonymous" />
      </head>
      <body>
        <GovBanner />
        <GovNav />
        {children}
        <footer>
          <div className="container">
            <span>Nebraska Equity Atlas · PPRP Innovations · Data: ACS, BLS, FBI UCR, HUD, CDC</span>
            <span>neequityatlas.com</span>
          </div>
        </footer>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }}
        />
      </body>
    </html>
  );
}
