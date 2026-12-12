import type { Metadata } from 'next';
import type { IndicatorRow } from '@/lib/types';
import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import Breadcrumb from '@/components/breadcrumb';
import EquityIndexBarChart from '@/components/equity-index-bar-chart';
import DomainRadarChart from '@/components/domain-radar-chart';
import { computeEquityIndex } from '@/lib/equity-index';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';

export const runtime = 'edge';

export const metadata: Metadata = {
  title: 'Nebraska Racial Equity Index — Black–White Parity Score by Domain',
  description:
    'Composite Black–White equity index for Nebraska: ranked disparity scores across health, economics, education, housing, and social justice. 100+ indicators scored for parity — see where Nebraska falls short on racial equity.',
  keywords: [
    'Nebraska racial equity index',
    'Black White disparity score Nebraska',
    'Nebraska equity parity score',
    'racial disparity ranking Nebraska',
    'Nebraska equity composite score',
    'Nebraska race equity by domain',
    'Nebraska equity benchmark',
  ],
  openGraph: {
    title: 'Nebraska Racial Equity Index — Black–White Parity Score by Domain',
    description:
      'Composite Black–White equity index for Nebraska: ranked disparity scores across health, economics, education, housing, and social justice.',
  },
};

const ALL_ROWS = canonicalAllrace as unknown as IndicatorRow[];

const equityIndexDatasetLd = datasetJsonLd({
  name: 'Nebraska Racial Equity Index — Black–White Parity Scores by Domain',
  description:
    'Composite Black–White equity index for Nebraska: ranked disparity scores across health, economics, education, housing, and social justice — 100+ indicators scored for racial parity.',
  url: 'https://neequityatlas.com/analyze/index',
  keywords: [
    'Nebraska racial equity index',
    'Black White disparity score Nebraska',
    'Nebraska equity parity score',
    'racial disparity ranking Nebraska',
    'Nebraska equity benchmark by domain',
  ],
});

const equityIndexBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Nebraska Racial Equity Index', url: 'https://neequityatlas.com/analyze/index' },
]);

export default function EquityIndexPage() {
  const result = computeEquityIndex(ALL_ROWS);

  return (
    <main>
      <JsonLd data={equityIndexDatasetLd} />
      <JsonLd data={equityIndexBreadcrumbLd} />
      <Breadcrumb
        crumbs={[
          { label: 'Home', href: '/' },
          { label: 'Analyze', href: '/analyze' },
          { label: 'Equity Index' },
        ]}
      />
      <header className="page-header">
        <div className="page-header__inner">
          <h1>Nebraska Racial Equity Index</h1>
          <p className="page-header__lead">
            Composite Black–White parity score across all domains. A score of 100 means full
            parity; lower scores indicate greater disparity.
          </p>
        </div>
      </header>

      <div className="container" style={{ padding: 'var(--space-6) var(--space-4)' }}>
        {/* Composite score hero */}
        <div
          style={{
            display: 'flex',
            gap: '2rem',
            flexWrap: 'wrap',
            alignItems: 'flex-start',
            marginBottom: '2rem',
          }}
        >
          <div
            style={{
              background: '#f0f4f8',
              borderRadius: 8,
              padding: '1.5rem 2rem',
              minWidth: 200,
            }}
          >
            <div style={{ fontSize: 12, color: '#71767a', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Composite Parity Score
            </div>
            <div
              style={{
                fontSize: 52,
                fontWeight: 900,
                color: result.compositeScore < 50 ? '#d54309' : result.compositeScore < 75 ? '#ffbe2e' : '#005ea2',
                lineHeight: 1,
                marginTop: '0.25rem',
              }}
            >
              {result.compositeScore.toFixed(1)}
            </div>
            <div style={{ fontSize: 12, color: '#71767a', marginTop: 4 }}>out of 100</div>
          </div>

          <div style={{ flex: 1, minWidth: 280 }}>
            <h2 style={{ marginTop: 0, marginBottom: '0.5rem', fontSize: '1.1rem' }}>Equity by Domain</h2>
            <DomainRadarChart domains={result.domainScores} size={300} />
          </div>
        </div>

        {/* Domain score table */}
        <h2 style={{ marginBottom: '0.75rem', fontSize: '1.1rem' }}>Domain Summary</h2>
        <div style={{ overflowX: 'auto', marginBottom: '2rem' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #dfe1e2' }}>
                {['Domain', 'Parity Score', 'Avg Rate Ratio', 'Indicators'].map((h) => (
                  <th key={h} style={{ textAlign: 'left', padding: '6px 10px', color: '#71767a', fontWeight: 600 }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.domainScores.map((d) => (
                <tr key={d.domain} style={{ borderBottom: '1px solid #f0f4f8' }}>
                  <td style={{ padding: '6px 10px', fontWeight: 600 }}>
                    {d.domain.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                  </td>
                  <td style={{ padding: '6px 10px' }}>
                    <span
                      style={{
                        fontWeight: 700,
                        color: d.parityScore < 50 ? '#d54309' : d.parityScore < 75 ? '#8b5e0a' : '#005ea2',
                      }}
                    >
                      {d.parityScore.toFixed(1)}
                    </span>
                  </td>
                  <td style={{ padding: '6px 10px' }}>{d.avgRateRatio.toFixed(3)}</td>
                  <td style={{ padding: '6px 10px', color: '#71767a' }}>{d.indicatorCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Top 20 worst indicators */}
        <h2 style={{ marginBottom: '0.75rem', fontSize: '1.1rem' }}>Worst Disparities — All Indicators</h2>
        <EquityIndexBarChart indicators={result.rankedIndicators} maxItems={30} />
      </div>
    </main>
  );
}
