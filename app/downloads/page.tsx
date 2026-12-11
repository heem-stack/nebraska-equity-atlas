import Breadcrumb from '@/components/breadcrumb';
import DownloadsClient from '@/components/downloads-client';
import downloadsMeta from '@/public/data/downloads_meta.json';

import type { Metadata } from 'next';

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Download Nebraska Race & Equity Data — CSV & JSON Datasets',
  description:
    'Download free Nebraska racial equity datasets in CSV or JSON format. 100+ indicators across economics, education, health, housing, and social justice. Data sourced from ACS, BLS, CDC, HUD, and FBI UCR.',
  keywords: [
    'download Nebraska equity data',
    'Nebraska race data CSV download',
    'Nebraska racial equity dataset',
    'Nebraska health disparity data download',
    'Nebraska equity indicators CSV',
    'free Nebraska race statistics',
    'Nebraska public data download',
  ],
  openGraph: {
    title: 'Download Nebraska Race & Equity Data — CSV & JSON',
    description:
      'Free Nebraska racial equity datasets in CSV or JSON format. 100+ indicators across economics, education, health, housing, and social justice.',
    type: 'website',
    url: 'https://neequityatlas.com/downloads',
    siteName: 'Nebraska Equity Atlas',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Download Nebraska Race & Equity Data — CSV & JSON',
    description: 'Free Nebraska racial equity datasets. 100+ indicators across health, economics, education, and housing.',
  },
  alternates: {
    canonical: 'https://neequityatlas.com/downloads',
  },
};

const DOMAIN_LABELS: Record<string, string> = {
  economics: 'Economics',
  education: 'Education',
  health: 'Health',
  housing: 'Housing',
  social_justice: 'Social Justice',
  demographics: 'Demographics',
  other: 'Other',
  zcta: 'ZCTA / ZIP',
  criminal_justice: 'Criminal Justice',
};

// Aggregate indicator + row counts by domain at build time
const domainStats: Record<string, { count: number; rows: number }> = {};
for (const ind of downloadsMeta.indicators) {
  if (!domainStats[ind.domain]) domainStats[ind.domain] = { count: 0, rows: 0 };
  domainStats[ind.domain].count += 1;
  domainStats[ind.domain].rows += ind.rowCount;
}
const domainEntries = Object.entries(domainStats).sort((a, b) => b[1].rows - a[1].rows);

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
      <DownloadsClient />

      {/* Deep Data — Staging Pipeline */}
      <section style={{ marginTop: '3rem', padding: '0 var(--space-4, 1rem) var(--space-8, 2rem)' }}>
        <div style={{ maxWidth: '900px', margin: '0 auto' }}>
          <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>
            Deep Data — Staging Pipeline (cx__dl_)
          </h2>
          <p style={{ color: 'var(--g-ink-light, #555)', marginBottom: '1.5rem', lineHeight: 1.6 }}>
            Behind the downloadable indicators sits the full <code>iter.duckdb</code> archival
            pipeline. These staging tables are not available for direct bulk download but are
            preserved in R2 object storage for qualified research requests.
          </p>

          {/* Pipeline-scale stats */}
          <div className="stat-tiles" style={{ marginBottom: '1.5rem' }}>
            <div className="stat-tile">
              <div className="stat-tile__value">4,319</div>
              <div className="stat-tile__label">cx__dl_ staging tables</div>
            </div>
            <div className="stat-tile">
              <div className="stat-tile__value">30,738</div>
              <div className="stat-tile__label">Total iter.duckdb tables</div>
            </div>
            <div className="stat-tile">
              <div className="stat-tile__value">5</div>
              <div className="stat-tile__label">Taxonomy layers</div>
            </div>
            <div className="stat-tile">
              <div className="stat-tile__value">{downloadsMeta.totalDomains}</div>
              <div className="stat-tile__label">Public domains</div>
            </div>
          </div>

          {/* Domain breakdown */}
          <h3 style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '0.75rem' }}>
            Indicators by domain (public dataset)
          </h3>
          <div className="gov-table-wrap">
            <table className="gov-table">
              <thead>
                <tr>
                  <th>Domain</th>
                  <th style={{ textAlign: 'right' }}>Indicators</th>
                  <th style={{ textAlign: 'right' }}>Data rows</th>
                </tr>
              </thead>
              <tbody>
                {domainEntries.map(([domain, s]) => (
                  <tr key={domain}>
                    <td>
                      <span
                        className={`topic-pill topic-pill--${domain}`}
                        style={{ display: 'inline-block', fontSize: '0.75rem', padding: '2px 8px' }}
                      >
                        {DOMAIN_LABELS[domain] ?? domain}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>{s.count}</td>
                    <td style={{ textAlign: 'right' }}>{s.rows.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* R2 archival note */}
          <div
            style={{
              marginTop: '1.5rem',
              padding: '1rem 1.25rem',
              background: 'var(--g-bg-light, #F0F4F8)',
              borderRadius: '4px',
              borderLeft: '4px solid var(--g-primary, #1a4480)',
              fontSize: '0.875rem',
              lineHeight: 1.6,
            }}
          >
            <strong>R2 Archival Database:</strong> The complete <code>iter.duckdb</code> pipeline
            — including all cx__dl_ staging tables, intermediate outputs, and 5-layer source
            taxonomy — is archived in Cloudflare R2 object storage. Access is available to
            qualified researchers and grantmakers.{' '}
            <a href="mailto:info@pprpinnovations.com">Contact PPRP Innovations</a> to request access.
          </div>
        </div>
      </section>
    </main>
  );
}
