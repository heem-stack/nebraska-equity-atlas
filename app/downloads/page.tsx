import type { IndicatorRow } from '@/lib/types';
import { getAllRaceRows } from '@/lib/data';
import Breadcrumb from '@/components/breadcrumb';
import DownloadsClient from '@/components/downloads-client';

export const runtime = 'edge';

export const metadata = {
  title: 'Downloads · Nebraska Equity Atlas',
  description:
    'Download Nebraska equity indicators in CSV or JSON format across economics, education, health, housing, and more.',
};

const ALL_ROWS = getAllRaceRows();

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
      <section style={{ marginTop: '2rem', padding: '1rem', background: '#F0F4F8', borderRadius: '4px' }}>
        <h3>Staging Data (cx__dl_)</h3>
        <p>4,319 staging tables from the iter.duckdb pipeline are available for advanced research. Contact the data team for access.</p>
      </section>
    </main>
  );
}
