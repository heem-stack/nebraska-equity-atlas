export const runtime = 'edge';

import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import Breadcrumb from '@/components/breadcrumb';
import DownloadsClient from '@/components/downloads-client';

export const metadata = {
  title: 'Downloads · Nebraska Equity Atlas',
  description:
    'Download Nebraska equity indicators in CSV or JSON format across economics, education, health, housing, and more.',
};

const ALL_ROWS = canonicalAllrace as IndicatorRow[];

export default function DownloadsPage() {
  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Downloads' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Downloads</h1>
          <p className="page-header__lead">
            Export Nebraska equity data in CSV or JSON format. Filter by domain and download the full
            dataset or a targeted subset for research, policy analysis, or community use.
          </p>
        </div>
      </header>
      <DownloadsClient data={ALL_ROWS} />
    </main>
  );
}
