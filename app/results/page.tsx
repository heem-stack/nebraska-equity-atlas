export const runtime = 'edge';

import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import type { IndicatorRow } from '@/lib/types';
import Breadcrumb from '@/components/breadcrumb';
import ReiScoreCard from '@/components/rei-score-card';
import StatsPanel from '@/components/stats-panel';
import DomainBreakdown from '@/components/domain-breakdown';
import GovTable from '@/components/gov-table';
import ResultsToolbar from '@/components/results-toolbar';
import EquityGapPanel from '@/components/equity-gap-panel';

const ALL_ROWS = canonicalAllrace as IndicatorRow[];

interface Props {
  searchParams: { geo?: string };
}

export function generateMetadata({ searchParams }: Props) {
  const geo = searchParams.geo ?? 'Nebraska';
  return { title: `${geo} Â· Nebraska Equity Atlas` };
}

export default function ResultsPage({ searchParams }: Props) {
  const geo = searchParams.geo ?? '';
  const rows = ALL_ROWS;

  return (
    <main>
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Equity Data Results</h1>
          <p className="page-header__lead">
            Race-disaggregated indicators for {geo || 'Nebraska (statewide)'}.
          </p>
        </div>
      </header>
      <Breadcrumb
        crumbs={[
          { label: 'Home', href: '/' },
          { label: 'Search', href: '/search' },
          { label: geo || 'Nebraska' },
        ]}
      />
      <div className="container" style={{ paddingTop: '2rem', paddingBottom: '4rem' }}>
        <ResultsToolbar geo={geo} />
        <ReiScoreCard geo={geo || 'Nebraska'} rows={rows} />
        <EquityGapPanel rows={rows} />
        <StatsPanel rows={rows} />
        <DomainBreakdown rows={rows} />
        <h3 style={{ marginBottom: '1rem' }}>All indicators</h3>
        <GovTable rows={rows} />
      </div>
    </main>
  );
}

