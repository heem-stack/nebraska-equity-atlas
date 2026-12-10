import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import Breadcrumb from '@/components/breadcrumb';
import TrendsClient from './trends-client';

export const runtime = 'edge';

export const metadata = {
  title: 'Trends · Nebraska Equity Atlas',
  description: 'Time-series view of race equity indicators over vintage years in Nebraska.',
};

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];

export default function TrendsPage() {
  return (
    <main>
      <Breadcrumb
        crumbs={[
          { label: 'Home', href: '/' },
          { label: 'Analyze', href: '/analyze' },
          { label: 'Trends' },
        ]}
      />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Trends</h1>
          <p className="page-header__lead">
            Explore how race equity indicators have changed over time for Nebraska.
          </p>
        </div>
      </header>
      <TrendsClient data={ALL_ROWS} />
    </main>
  );
}
