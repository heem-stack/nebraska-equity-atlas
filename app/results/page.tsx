import type { IndicatorRow } from '@/lib/types';
import { getAllRaceRows, getGeoCrosswalk } from '@/lib/data';
import Breadcrumb from '@/components/breadcrumb';
import ReiScoreCard from '@/components/rei-score-card';
import StatsPanel from '@/components/stats-panel';
import DomainBreakdown from '@/components/domain-breakdown';
import GovTable from '@/components/gov-table';
import ResultsToolbar from '@/components/results-toolbar';
import EquityGapPanel from '@/components/equity-gap-panel';
import Link from 'next/link';

interface Props {
  searchParams: { geo?: string; zip?: string; county?: string };
}

export function generateMetadata({ searchParams }: Props) {
  const geo = searchParams.geo ?? searchParams.zip ?? searchParams.county ?? 'Nebraska';
  return { title: `${geo} · Nebraska Equity Atlas` };
}

export default function ResultsPage({ searchParams }: Props) {
  const geoParam = (searchParams.geo ?? searchParams.zip ?? searchParams.county ?? '').trim();
  const allRows = getAllRaceRows();
  const crosswalk = getGeoCrosswalk();

  // Resolve geography: exact geography_id match, or fuzzy name match via crosswalk
  let geoLabel = geoParam || 'Nebraska';
  let rows: IndicatorRow[];

  if (!geoParam) {
    rows = allRows;
  } else {
    // Try direct geography_id match first
    const directMatch = allRows.filter((r) => r.geography_id === geoParam);
    if (directMatch.length > 0) {
      rows = directMatch;
      const entry = crosswalk.find((c) => c.geography_id === geoParam);
      if (entry) geoLabel = entry.name;
    } else {
      // Fall back to crosswalk name/id lookup (case-insensitive)
      const lc = geoParam.toLowerCase();
      const matched = crosswalk.filter(
        (c) =>
          c.name.toLowerCase().includes(lc) ||
          c.geography_id.toLowerCase() === lc
      );
      const matchedIds = new Set(matched.map((c) => c.geography_id));
      rows = allRows.filter((r) => matchedIds.has(r.geography_id));
      if (matched.length === 1) geoLabel = matched[0].name;
    }
  }

  const hasData = rows.length > 0;

  return (
    <main>
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Equity Data Results</h1>
          <p className="page-header__lead">
            Race-disaggregated indicators for {geoLabel}.
          </p>
        </div>
      </header>
      <Breadcrumb
        crumbs={[
          { label: 'Home', href: '/' },
          { label: 'Search', href: '/search' },
          { label: geoLabel },
        ]}
      />
      <div className="container" style={{ paddingTop: '2rem', paddingBottom: '4rem' }}>
        <ResultsToolbar geo={geoParam} />

        {!hasData ? (
          <div className="usa-alert usa-alert--info" role="status" style={{ marginTop: '2rem' }}>
            <div className="usa-alert__body">
              <p className="usa-alert__text">
                No data available for &ldquo;{geoParam}&rdquo;.{' '}
                <Link href="/" className="usa-link">Back to Search</Link>
              </p>
            </div>
          </div>
        ) : (
          <>
            <ReiScoreCard geo={geoLabel} rows={rows} />
            <EquityGapPanel rows={rows} />
            <StatsPanel rows={rows} />
            <DomainBreakdown rows={rows} />
            <h3 style={{ marginBottom: '1rem' }}>All indicators</h3>
            <GovTable rows={rows} />
          </>
        )}
      </div>
    </main>
  );
}
