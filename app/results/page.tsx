export const runtime = 'edge';

import type { Metadata } from 'next';
import Link from 'next/link';
import ResultsClient from '@/components/results-client';
import Breadcrumb from '@/components/breadcrumb';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';
import { isKnownGeo, resolveGeoName } from '@/lib/geo-name';
import { normalizeResultsParams, type ResultsSearchParams } from '@/lib/results-params';
import ReiScoreBadge from '@/components/rei-score-badge';
import SeoIntro from '@/components/seo-intro';
import { subjectDomains } from '@/lib/seo-site';
import { isPooledAreaGeo, POOLED_AREA_CAVEAT } from '@/lib/pooled-areas';


interface Props {
  // a repeated query parameter arrives as string[]: normalizeResultsParams (lib/results-params.ts) turns every one into a string
  searchParams: ResultsSearchParams;
}

// A geo value that is not a real place (zzz, 99999, markup, a very long string) must not be dressed up as one: resolveGeoName would name
// a plain word "<Word>, Nebraska" and five digits "ZIP Code <digits>, Nebraska". An unresolvable value gets no name here, so the title, the
// h1, the breadcrumb and the SEO block fall back to the same generic text as an empty value (the client then shows "We could not find that place").
function namedGeo(geo: string, geoType: string | undefined): string {
  return isKnownGeo(geo, geoType) ? resolveGeoName(geo, geoType) : '';
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { geo, geoType } = normalizeResultsParams(searchParams);
  const geoName = namedGeo(geo, geoType);
  // a value that names no place is a not-found page: keep it out of the index (an empty value is the plain /results page and stays indexable)
  const unresolved = geo.trim() !== '' && !geoName;
  const title = geoName
    ? `${geoName} Equity Data`
    : 'Nebraska Equity Data by Place';
  const description = geoName
    ? `Race and ethnicity equity indicators for ${geoName}: health, economic, education, and housing gaps by race group, with sources and data years.`
    : 'Race and ethnicity equity indicators for Nebraska places: compare health, economic, education, and housing gaps by group, with sources and data years.';

  return {
    title,
    description,
    ...(unresolved ? { robots: { index: false, follow: true } } : {}),
    keywords: [
      'Nebraska equity data',
      'racial equity indicators Nebraska',
      ...(geoName ? [`${geoName} race data`, `${geoName} racial disparities`, `${geoName} equity indicators`, `${geoName} Nebraska data`] : ['Nebraska race data', 'Nebraska equity data by county', 'Nebraska equity data by city', 'Nebraska equity data by ZIP code']),
      'Nebraska health disparities',
      'Nebraska economic disparities',
      'racial disparities Nebraska',
      'Nebraska race data county level',
      'Nebraska race data city level',
      'Nebraska race data ZIP code level',
      'Nebraska race data state level',
    ],
    openGraph: {
      title,
      description,
      type: 'website',
      // Same as the canonical: every /results query variant consolidates to /results. The indexable
      // per-place pages are /nebraska/[slug], which link into /results?geo=...
      url: 'https://neequityatlas.com/results',
      siteName: 'Nebraska Equity Atlas',
      locale: 'en_US',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
    },
    alternates: {
      canonical: 'https://neequityatlas.com/results',
    },
  };
}

const resultsDatasetLd = datasetJsonLd({
  name: 'Nebraska Racial Equity Indicators — Results Data',
  description:
    'Race-disaggregated equity indicators for Nebraska geographies: health disparities, economic disparities, education outcomes, housing access, and social justice — by ZIP code, city, and county.',
  url: 'https://neequityatlas.com/results',
  keywords: [
    'Nebraska equity data',
    'racial equity indicators Nebraska',
    'Nebraska health disparities',
    'Nebraska economic disparities',
    'racial disparities Nebraska',
    'Nebraska race statistics',
  ],
});

const resultsBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Search', url: 'https://neequityatlas.com/search' },
  { name: 'Results', url: 'https://neequityatlas.com/results' },
]);

// SEO CONTRACT (do not remove when restructuring the results UX):
// The <SeoIntro id="results-seo-summary"> block at the bottom of this page is the only crawlable,
// server-rendered text for /results. ResultsClient renders its tables and charts after client JS runs,
// so crawlers and AI tools never see them. Keep, in the server HTML and outside ResultsClient:
//   1. exactly one <h1> (the header above) that names the geography,
//   2. the #results-seo-summary section: the full name "Nebraska Equity Atlas", the selected place,
//      how groups are compared (with the place's overall rate; on the statewide page the Nebraska state average,
//      the "NE State Avg" row), the shared definitions of indicator and measure, and links to /search,
//      /downloads and /methodology.
// Moving it inside ResultsClient, or making it conditional on client state, blanks the page for search.
// __tests__/seo-pages.test.ts checks the markup contract.
export default function ResultsPage({ searchParams }: Props) {
  const { geo, geos, races, domains, geoType, fundingProgram } = normalizeResultsParams(searchParams);
  const geosArray = geos ? geos.split(',').filter(Boolean) : undefined;
  const geoName = namedGeo(geo, geoType);
  const isStatewide = geoType === 'state' || geo.toUpperCase() === 'NE';
  // a pooled rural / urban area has no REI score and is not a place: no badge, and the page says what it is
  const isPooledArea = isPooledAreaGeo(geo, geoType);

  return (
    <main id="main-content" tabIndex={-1}>
      <JsonLd data={resultsDatasetLd} />
      <JsonLd data={resultsBreadcrumbLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Search', href: '/search' }, { label: geoName || 'Results' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>
            Nebraska Equity Data{geoName ? ` — ${geoName}` : ''}{' '}
            {geoName && !isPooledArea && <ReiScoreBadge geo={geo} />}
          </h1>
          <p className="page-header__lead">
            Nebraska Equity Atlas race and ethnicity indicators for {geoName || 'the selected place'}.
          </p>
        </div>
      </header>
      <ResultsClient
        geo={geo}
        geos={geosArray}
        races={races.split(',').filter(Boolean)}
        domains={domains ? domains.split(',').filter(Boolean) : []}
        geoType={geoType}
        fundingProgram={fundingProgram || undefined}
      />
      <SeoIntro
        id="results-seo-summary"
        heading={geoName ? `About these results for ${geoName}` : 'About these results'}
        links={
          geoName
            ? [
                { href: '/search', label: 'Search another place' },
                { href: '/analyze', label: 'Analyze racial equity gaps' },
                { href: '/downloads', label: 'Download the data' },
                { href: '/methodology', label: 'How gaps are calculated' },
              ]
            : [
                { href: '/search', label: 'Choose a place to see results' },
                { href: '/downloads', label: 'Download the data' },
                { href: '/methodology', label: 'How gaps are calculated' },
              ]
        }
      >
        <p>
          {geoName
            ? `This page lists race and ethnicity equity indicators for ${geoName}.`
            : 'This page lists race and ethnicity equity indicators for the Nebraska place you choose in Search.'}{' '}
          Each indicator compares every race and ethnicity group with{' '}
          {isStatewide
            ? 'the Nebraska state average (the "NE State Avg" row)'
            : geoName
              ? `the overall rate for ${geoName} (on the statewide page, the Nebraska state average)`
              : 'the overall rate for that place (for Nebraska as a whole, the Nebraska state average)'}
          , using a rate ratio and a rate difference, and shows the source and data year. A value that fails the
          reliability rules, such as a very small group, is suppressed and never shown. Race and ethnicity categories
          differ by source; the <Link href="/methodology#race-basis">methodology page</Link> explains each.
        </p>
        {isPooledArea && <p style={{ marginTop: '0.75rem' }}>{POOLED_AREA_CAVEAT}</p>}
        <p style={{ marginTop: '0.75rem' }}>
          Domains include {subjectDomains.map((d) => d.label).join(', ')}. Not every indicator is available for every
          place; smaller geographies have fewer indicators than the state as a whole. In the counts on this site, an
          indicator is one distinct statistic, such as the poverty rate. A measure is one row in a results table: an
          indicator can be reported in more than one way, so a table can have more rows than there are indicators.
        </p>
      </SeoIntro>
    </main>
  );
}
