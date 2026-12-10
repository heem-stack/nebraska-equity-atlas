import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import Breadcrumb from '@/components/breadcrumb';
import CompareClient from './compare-client';

export const runtime = 'edge';

export const metadata = {
  title: 'Compare Geographies · Nebraska Equity Atlas',
  description: 'Side-by-side equity comparison for two Nebraska geographies.',
};

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];

export default function ComparePage() {
  return (
    <main>
      <Breadcrumb
        crumbs={[
          { label: 'Home', href: '/' },
          { label: 'Analyze', href: '/analyze' },
          { label: 'Compare' },
        ]}
      />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Compare Geographies</h1>
          <p className="page-header__lead">
            Select two geographies to view their equity indicator profiles side-by-side.
          </p>
        </div>
      </header>
      <CompareClient data={ALL_ROWS} />
    </main>
  );
}
