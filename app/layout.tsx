import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import Link from 'next/link';
import './globals.css';
import GovBanner from '@/components/gov-banner';
import GovNav from '@/components/gov-nav';
import { indicatorCountApprox } from '@/lib/seo-site';
import { buildSiteGraph } from '@/lib/seo-schema';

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
    default: 'Nebraska Equity Atlas: Race & Equity Data for Nebraska',
    template: '%s | Nebraska Equity Atlas',
  },
  description:
    `Nebraska Equity Atlas: free public race and disparity data for Nebraska ZIP codes, cities, and counties from ACS, CDC, BLS, HUD, and FBI UCR.`,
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
      `Free public race and disparity data for Nebraska. About ${indicatorCountApprox} indicators across health, economics, education, housing, and social justice — by ZIP code, city, and county. ACS, CDC, BLS, HUD sources.`,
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
      `Free public race and disparity data for Nebraska. About ${indicatorCountApprox} indicators across health, economics, education, housing, and social justice.`,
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
  // Owner action: set these in Cloudflare Pages build env vars with the tokens from Google Search
  // Console and Bing Webmaster Tools. No tag is emitted while they are unset.
  verification: {
    ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
      ? { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION }
      : {}),
    ...(process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION
      ? { other: { 'msvalidate.01': process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION } }
      : {}),
  },
};

export const viewport: Viewport = {
  themeColor: '#005EA2',
};

const websiteJsonLd = buildSiteGraph();

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={publicSans.variable}>
      <head>
        {/* Preconnect to R2 CDN that serves static data files */}
        <link rel="preconnect" href="https://pub-0127d4ad48f24685b22ebb63aa869484.r2.dev" crossOrigin="anonymous" />
      </head>
      <body>
        <a className="skip-link" href="#main-content">Skip to main content</a>
        <GovBanner />
        <GovNav />
        {children}
        <footer>
          <div className="container">
            <span>Nebraska Equity Atlas · <a href="https://www.pprpinnovations.com/" target="_blank" rel="noopener noreferrer">PPRP Innovations</a> · Data: ACS, BLS, FBI UCR, HUD, CDC · <Link href="/nebraska">Browse by place</Link> · <Link href="/methodology">Methodology</Link></span>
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
