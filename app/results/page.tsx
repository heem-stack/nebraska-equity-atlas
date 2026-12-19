import type { Metadata } from 'next';
import ResultsClient from '@/components/results-client';
import Breadcrumb from '@/components/breadcrumb';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';
import { resolveGeoName } from '@/lib/geo-name';
import ReiScoreBadge from '@/components/rei-score-badge';


interface Props {
  searchParams: Promise<{ geo?: string; geos?: string; races?: string; domains?: string; geoType?: string; fundingProgram?: string }>;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const searchParams = await props.searchParams;
  const geo = searchParams.geo ?? '';
  const geoName = resolveGeoName(geo, searchParams.geoType);
  const title = geoName
    ? `${geoName} — Racial Equity Indicators`
    : 'Nebraska Racial Equity Results';
  const description = geoName
    ? `Race-disaggregated equity indicators for ${geoName}. Health, economic, education, and housing disparities by race group.`
    : 'Race-disaggregated equity indicators for Nebraska geographies. Compare health, economic, education, and housing disparities by race group.';

  return {
    title,
    description,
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
      url: geo
        ? `https://neequityatlas.com/results?geo=${encodeURIComponent(geo)}` // keep raw geo in URL
        : 'https://neequityatlas.com/results',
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

export default async function ResultsPage(props: Props) {
  const searchParams = await props.searchParams;
  const { geo = '', geos = '', races = '', domains = '', geoType = '', fundingProgram = '' } = searchParams;
  const geosArray = geos ? geos.split(',').filter(Boolean) : undefined;
  const geoName = resolveGeoName(geo, geoType);

  return (
    <main>
      <JsonLd data={resultsDatasetLd} />
      <JsonLd data={resultsBreadcrumbLd} />
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Search', href: '/search' }, { label: geoName || 'Results' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>
            Nebraska Equity Data{geoName ? ` — ${geoName}` : ''}{' '}
            {geo && <ReiScoreBadge geo={geo} />}
          </h1>
          <p className="page-header__lead">
            Race-disaggregated indicators for {geoName || 'selected geography'}.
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
    </main>
  );
}
