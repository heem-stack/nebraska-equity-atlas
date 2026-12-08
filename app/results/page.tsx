import { getAllRaceRows } from '@/lib/data';
import ResultsClient from '@/components/results-client';
import type { IndicatorRow } from '@/lib/types';
import Breadcrumb from '@/components/breadcrumb';

export const runtime = 'edge';

export const metadata = {
  title: 'Results · Nebraska Equity Atlas',
  description: 'Race-disaggregated equity data for Nebraska geographies.',
};

interface Props {
  searchParams: { geo?: string; races?: string; domains?: string; geoType?: string };
}

export default function ResultsPage({ searchParams }: Props) {
  const { geo = '', races = 'black,white', domains = '', geoType = '' } = searchParams;
  const raceList = races.split(',').filter(Boolean);
  const domainList = domains ? domains.split(',').filter(Boolean) : [];

  const allRows = getAllRaceRows();

  // Filter by geography (geography_id matches the geo param — bare 5-digit ZIP or county FIPS)
  const geoRows = geo
    ? allRows.filter(r => r.geography_id === geo)
    : [];

  // Further filter by race, domain, and geography level if specified
  const rows: IndicatorRow[] = geoRows.filter(r => {
    const raceOk = raceList.length === 0 || raceList.includes(r.race_group);
    const domainOk = domainList.length === 0 || domainList.includes(r.domain);
    const geoTypeOk = !geoType || r.geography_level === geoType;
    return raceOk && domainOk && geoTypeOk;
  });

  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Search', href: '/search' }, { label: geo || 'Results' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Equity Data{geo ? ` — ${geo}` : ''}</h1>
          <p className="page-header__lead">
            Race-disaggregated indicators for {geo || 'selected geography'}.
            Showing {rows.length} data points across {new Set(rows.map(r => r.domain)).size} domains.
          </p>
        </div>
      </header>
      <ResultsClient rows={rows} geo={geo} races={raceList} domains={domainList} allRows={geoRows} />
    </main>
  );
}
