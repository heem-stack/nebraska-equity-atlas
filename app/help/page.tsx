import { getHomeStats } from '@/lib/data';
import Breadcrumb from '@/components/breadcrumb';
import HelpClient from '@/components/help-client';

export const metadata = {
  title: 'Help · Nebraska Equity Atlas',
  description:
    'Help center for Nebraska Equity Atlas. Learn how to search, filter, download data, analyze equity gaps, and use the Grant Builder.',
};

const stats = getHomeStats();

export default function HelpPage() {
  return (
    <main>
      <Breadcrumb crumbs={[{ label: 'Home', href: '/' }, { label: 'Help' }]} />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Help Center</h1>
          <p className="page-header__lead">
            Learn how to use Nebraska Equity Atlas tools, understand the data, and get answers
            to common questions about methodology and sources.
          </p>
        </div>
      </header>

      {/* Live dataset stats */}
      <div className="container" style={{ padding: 'var(--space-6, 1.5rem) var(--space-4, 1rem) 0' }}>
        <div className="stat-tiles">
          <div className="stat-tile">
            <div className="stat-tile__value">{stats.total_indicators}</div>
            <div className="stat-tile__label">Equity indicators</div>
          </div>
          <div className="stat-tile">
            <div className="stat-tile__value">{stats.domains}</div>
            <div className="stat-tile__label">Domains</div>
          </div>
          <div className="stat-tile">
            <div className="stat-tile__value">{stats.race_groups}</div>
            <div className="stat-tile__label">Race / ethnicity groups</div>
          </div>
          <div className="stat-tile">
            <div className="stat-tile__value">{stats.geo_units}</div>
            <div className="stat-tile__label">Geographic units</div>
          </div>
        </div>
        <p style={{ marginTop: '0.5rem', fontSize: '0.8rem', color: 'var(--g-ink-light, #555)' }}>
          Data freshness: ACS 2019–2023 5-year estimates (published 2024). Updated annually.
        </p>
      </div>

      <HelpClient stats={stats} />
    </main>
  );
}
