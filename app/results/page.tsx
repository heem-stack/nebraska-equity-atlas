import ResultsClient from '@/components/results-client';
import Breadcrumb from '@/components/breadcrumb';

export const runtime = 'edge';

export const metadata = {
  title: 'Results · Nebraska Equity Atlas',
  description: 'Race-disaggregated equity data for Nebraska geographies.',
};

interface Props {
  searchParams: { geo?: string; geos?: string; races?: string; domains?: string; geoType?: string };
}

export default function ResultsPage({ searchParams }: Props) {
  const { geo = '', geos = '', races = 'black,white', domains = '', geoType = '' } = searchParams;
  const geosArray = geos ? geos.split(',').filter(Boolean) : undefined;

  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Search', href: '/search' }, { label: geo || 'Results' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Equity Data{geo ? ` — ${geo}` : ''}</h1>
          <p className="page-header__lead">
            Race-disaggregated indicators for {geo || 'selected geography'}.
          </p>
        </div>
      </header>
      <ResultsClient
        geo={geo}
        geos={geosArray}
        races={races.split(',').filter(Boolean)}
        domains={domains ? domains.split(',').filter(Boolean) : []}
        geoType={geoType}
      />
    </main>
  );
}
