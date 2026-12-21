import Breadcrumb from '@/components/breadcrumb';
import CompareDataLoader from './compare-data-loader';
import SeoIntro from '@/components/seo-intro';
import { getCities, getCounties } from '@/lib/seo-geo';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Compare Nebraska Geographies — Side-by-Side Equity Analysis',
  description:
    'Compare racial equity indicators side-by-side for two Nebraska geographies — the state, counties, cities, ZIP codes, or census tracts. See health, economic, education, housing, and other disparities by race.',
  keywords: [
    'Nebraska geography comparison equity',
    'Nebraska county equity comparison',
    'compare Nebraska race data',
    'Nebraska equity side-by-side',
    'racial disparities comparison Nebraska',
    'compare Douglas County Lancaster County Nebraska equity',
    'compare Omaha Lincoln Nebraska race data',
    'Nebraska city equity comparison',
    'Nebraska ZIP code equity comparison',
    'Nebraska county vs city equity data',
    'compare Nebraska geographies by ZIP code',
    'Nebraska equity comparison tool state county city ZIP',
  ],
  openGraph: {
    title: 'Compare Nebraska Geographies — Side-by-Side Equity Analysis',
    description:
      'Compare racial equity indicators for two Nebraska geographies side-by-side across health, economics, education, and housing.',
    type: 'website',
    url: 'https://neequityatlas.com/analyze/compare',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Compare Nebraska Geographies — Equity Analysis',
    description: 'Compare racial equity indicators for two Nebraska geographies side-by-side.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/analyze/compare',
  },
};

const compareDatasetLd = datasetJsonLd({
  name: 'Nebraska Geographic Equity Comparison — Side-by-Side Race Data',
  description:
    'Side-by-side racial equity comparison for Nebraska, its counties, cities, ZIP codes, and census tracts: health, economic, education, housing, and other disparities by race group.',
  url: 'https://neequityatlas.com/analyze/compare',
  keywords: [
    'Nebraska geography equity comparison',
    'Nebraska county equity comparison',
    'compare Nebraska race data',
    'racial disparities comparison Nebraska',
    'Nebraska equity side-by-side',
  ],
});

const compareBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Compare Geographies', url: 'https://neequityatlas.com/analyze/compare' },
]);

export default function ComparePage() {
  const counties = getCounties();
  const cities = getCities();
  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={compareDatasetLd} />
      <JsonLd data={compareBreadcrumbLd} />
      <Breadcrumb
        crumbs={[
          { label: 'Home', href: '/' },
          { label: 'Analyze', href: '/analyze' },
          { label: 'Compare' },
        ]}
      />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Compare Nebraska Geographies</h1>
          <p className="page-header__lead">
            Compare how race and ethnic groups fare in any two Nebraska places: the state, a county, a city or town, a ZIP code or a census tract. Pick an indicator and two places to see the gap side by side.
          </p>
        </div>
      </header>
      <CompareDataLoader />
      <SeoIntro heading="How the comparison works">
        <p>
          Choose a topic such as health, education, economics or housing, then an indicator, and two Nebraska places: the state, a county, a city or
          town, a ZIP code or a census tract. The tool shows each place&rsquo;s value for every race and ethnic group that has a published figure for
          the year you pick, on one shared scale, so you can see where gaps are larger or smaller. Race and ethnicity groups overlap, so they are never added together. Figures come from public sources including the American Community Survey (ACS), CDC, HUD, BLS and FBI UCR.
        </p>
      </SeoIntro>
      <SeoIntro
        heading={`${counties.length} Nebraska counties you can compare`}
        linksLabel="Nebraska county pages"
        links={counties.map((c) => ({ href: c.path, label: c.name }))}
      >
        <p>Open any county for its own page of race and equity data, or select it above to compare it with another place.</p>
      </SeoIntro>
      <SeoIntro
        heading={`${cities.length} Nebraska cities you can compare`}
        linksLabel="Nebraska city pages"
        links={cities.map((c) => ({ href: c.path, label: c.name }))}
      >
        <p>Cities and towns with published race and equity data are listed here.</p>
      </SeoIntro>
    </main>
  );
}
