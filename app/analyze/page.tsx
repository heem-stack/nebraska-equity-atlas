export const runtime = 'edge';

import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import Breadcrumb from '@/components/breadcrumb';
import AnalyzeClient from '@/components/analyze-client';

export const metadata = {
  title: 'Analyze · Nebraska Equity Atlas',
  description:
    'Explore race and ethnicity equity gaps across economics, education, health, housing, and more for Nebraska.',
};

const ALL_ROWS = canonicalAllrace as IndicatorRow[];

export default function AnalyzePage() {
  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Analyze' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Analyze</h1>
          <p className="page-header__lead">
            Compare race and ethnicity outcomes across domains. Select an indicator to view a
            side-by-side comparison for all racial and ethnic groups in Nebraska.
          </p>
        </div>
      </header>
      <AnalyzeClient data={ALL_ROWS} />
    </main>
  );
}
