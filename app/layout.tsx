import type { Metadata, Viewport } from 'next';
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
    default: 'Nebraska Equity Atlas — Racial Equity & Disparity Data for Nebraska',
    template: '%s | Nebraska Equity Atlas',
  },
  description:
    'Nebraska Equity Atlas: free public race and disparity data for Nebraska ZIP codes, cities, and counties. 100+ equity indicators on health, economics, education, housing, and social justice — sourced from ACS, CDC, BLS, HUD, and FBI UCR.',
  keywords: [
    'Nebraska equity atlas',
    'Nebraska equity data',
    'Nebraska racial equity',
    'Nebraska disparity data',
    'Nebraska racial disparities',
    'racial disparities Nebraska',
    'Nebraska racial gap data',
    'Nebraska race statistics',
    'Nebraska race data',
    'Black Nebraska data',
    'Black Nebraska statistics',
    'state of Black Nebraska',
    'Nebraska health disparities by race',
    'Nebraska health equity data',
    'Nebraska infant mortality by race',
    'Nebraska uninsured rate by race',
    'Nebraska life expectancy by race',
    'Nebraska poverty by race',
    'Nebraska income by race',
    'Nebraska unemployment by race',
    'Nebraska economic disparities race',
    'Nebraska education gap race',
    'Nebraska graduation rate by race',
    'Nebraska equity data by county',
    'Nebraska equity data by city',
    'Nebraska equity data by ZIP code',
    'Nebraska race data state level',
    'Nebraska race data county level',
    'Nebraska race data city level',
    'Nebraska race data ZIP code level',
    'Nebraska equity data state county city ZIP',
    'Omaha racial equity data',
    'Lincoln Nebraska race statistics',
    'Douglas County equity data',
    'Lancaster County equity data',
    'Sarpy County equity data',
    'Hall County equity data',
    'equity data Nebraska ZIP code',
    'Nebraska equity indicators',
    'Nebraska public data race',
    'Nebraska ACS race data',
    'free Nebraska equity data',
    'Nebraska equity dataset',
    'Nebraska data 68001 68002 68003 ZIP code',
    'Nebraska race data by geography',
    'Nebraska racial equity by county',
    'Nebraska racial equity by city',
  ],
  other: {
    'geo.region': 'US-NE',
    'geo.placename': 'Nebraska',
  },
  authors: [{ name: 'PPRP Innovations' }],
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: 'https://neequityatlas.com',
    siteName: 'Nebraska Equity Atlas',
    title: 'Nebraska Equity Atlas — Racial Equity & Disparity Data for Nebraska',
    description:
      'Free public race and disparity data for Nebraska. 100+ indicators across health, economics, education, housing, and social justice — by ZIP code, city, and county. ACS, CDC, BLS, HUD sources.',
    images: [
      {
        url: 'https://neequityatlas.com/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Nebraska Equity Atlas — Racial Equity & Disparity Data for Nebraska',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Nebraska Equity Atlas — Racial Equity & Disparity Data for Nebraska',
    description:
      'Free public race and disparity data for Nebraska. 100+ indicators across health, economics, education, housing, and social justice.',
  },
  manifest: '/manifest.json',
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    },
  },
};

export const viewport: Viewport = {
  themeColor: '#005EA2',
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
      '@type': 'DataCatalog',
      '@id': 'https://neequityatlas.com/#datacatalog',
      name: 'Nebraska Equity Atlas Data Catalog',
      description:
        'Comprehensive catalog of race-disaggregated equity data for Nebraska — covering health, economics, education, housing, and social justice disparities across ZIP codes, cities, and counties. Sources include U.S. Census ACS, CDC BRFSS, BLS, HUD CHAS, and FBI UCR.',
      url: 'https://neequityatlas.com',
      creator: { '@id': 'https://neequityatlas.com/#organization' },
      spatialCoverage: 'Nebraska, United States',
      temporalCoverage: '2015/2024',
      isAccessibleForFree: true,
      license: 'https://creativecommons.org/licenses/by/4.0/',
      keywords: [
        'Nebraska racial equity',
        'racial disparities Nebraska',
        'Nebraska disparity data',
        'Nebraska race statistics',
        'health disparities Nebraska',
        'economic disparities Nebraska',
        'Nebraska equity indicators',
        'Black Nebraska data',
        'Nebraska poverty by race',
        'Nebraska health equity',
      ],
      dataset: [{ '@id': 'https://neequityatlas.com/#dataset' }],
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
        'Nebraska poverty by race',
        'Nebraska graduation rate by race',
        'Nebraska unemployment by race',
      ],
      creator: { '@id': 'https://neequityatlas.com/#organization' },
      includedInDataCatalog: { '@id': 'https://neequityatlas.com/#datacatalog' },
      spatialCoverage: 'Nebraska, United States',
      temporalCoverage: '2015/2024',
      isAccessibleForFree: true,
      license: 'https://creativecommons.org/licenses/by/4.0/',
      measurementTechnique: 'U.S. Census American Community Survey, CDC BRFSS, Bureau of Labor Statistics, HUD CHAS, FBI UCR',
      variableMeasured: [
        'Poverty rate by race',
        'Unemployment rate by race',
        'Uninsured rate by race',
        'Graduation rate by race',
        'Infant mortality by race',
        'Median household income by race',
        'Housing cost burden by race',
      ],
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
            <span>Nebraska Equity Atlas · <a href="https://www.pprpinnovations.com/" target="_blank" rel="noopener noreferrer">PPRP Innovations</a> · Data: ACS, BLS, FBI UCR, HUD, CDC</span>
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
