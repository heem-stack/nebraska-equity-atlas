import type { Metadata } from 'next';
import reiScores from '@/public/data/rei_scores.json';
import reiInputs from '@/public/data/rei_inputs.json';
import Breadcrumb from '@/components/breadcrumb';
import EquityIndexBarChart from '@/components/equity-index-bar-chart';
import DomainRadarChart from '@/components/domain-radar-chart';
import { GlossaryTerm } from '@/components/glossary-term';
import { equityIndexFromRei, NON_REF_RACES, RACE_DISPLAY_NAMES, type ReiScoreLite, type ReiInputsLite } from '@/lib/equity-index';
import { reiTier, reiColor, parityColor } from '@/lib/rei-tier';
import JsonLd, { breadcrumbJsonLd, datasetJsonLd } from '@/components/json-ld';


// One index for the whole site: the statewide row of rei_scores.json (the same number as the Results badge and the Analyze REI card)
const STATE_ROW = (reiScores as unknown as ReiScoreLite[]).find((r) => r.geo_id === '31');
const EQUITY_INDEX = equityIndexFromRei(STATE_ROW, reiInputs as unknown as ReiInputsLite) ?? { compositeScore: 0, domainScores: [], rankedIndicators: [] };
const STATE_DOMAINS = Object.fromEntries(EQUITY_INDEX.domainScores.map((d) => [d.domain, d.parityScore]));
// the number of indicators that actually contribute to the index, counted from the data (not a claim)
const SCORED_INDICATORS = EQUITY_INDEX.domainScores.reduce((n, d) => n + d.indicatorCount, 0);

export const metadata: Metadata = {
  alternates: { canonical: 'https://neequityatlas.com/analyze/index' },
  title: 'Nebraska Racial Equity Index — Multi-Race Parity Scores by Domain',
  description:
    `Composite multi-race equity index for Nebraska: ranked disparity scores across health, economics, education, housing, and social justice. ${SCORED_INDICATORS} indicators compared with White residents — see where each racial group falls short on equity.`,
  keywords: [
    'Nebraska racial equity index',
    'Black disparity score Nebraska',
    'Nebraska equity parity score',
    'racial disparity ranking Nebraska',
    'Nebraska equity composite score',
    'Nebraska race equity by domain',
    'Nebraska equity benchmark',
    'Nebraska Hispanic equity',
    'Nebraska AIAN equity',
    'Nebraska multiracial equity',
    'Nebraska racial equity index by county',
    'Nebraska racial equity index by city',
    'equity index Douglas County Nebraska',
    'equity index Lancaster County Nebraska',
    'racial equity score Omaha Nebraska',
    'racial equity score Lincoln Nebraska',
    'Nebraska equity parity by geography',
    'Nebraska equity index state county city ZIP',
  ],
  openGraph: {
    title: 'Nebraska Racial Equity Index — Multi-Race Parity Scores by Domain',
    description:
      'Composite multi-race equity index for Nebraska: ranked disparity scores across health, economics, education, housing, and social justice.',
  },
};


const equityIndexDatasetLd = datasetJsonLd({
  name: 'Nebraska Racial Equity Index — Multi-Race Parity Scores by Domain',
  description:
    `Composite multi-race equity index for Nebraska: ranked disparity scores across health, economics, education, housing, and social justice — ${SCORED_INDICATORS} indicators compared with White residents.`,
  url: 'https://neequityatlas.com/analyze/index',
  keywords: [
    'Nebraska racial equity index',
    'racial disparity ranking Nebraska',
    'Nebraska equity parity score',
    'Nebraska equity benchmark by domain',
  ],
});

const equityIndexBreadcrumbLd = breadcrumbJsonLd([
  { name: 'Home', url: 'https://neequityatlas.com' },
  { name: 'Analyze', url: 'https://neequityatlas.com/analyze' },
  { name: 'Nebraska Racial Equity Index', url: 'https://neequityatlas.com/analyze/index' },
]);

export default function EquityIndexPage() {
  const result = EQUITY_INDEX;

  return (
    <main id="main-content" tabIndex={-1}>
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
            Racial Equity Index for Nebraska: how each racial and ethnic group fares compared with White
            residents, averaged over {SCORED_INDICATORS} indicators in {EQUITY_INDEX.domainScores.length} domains. A score of 100 means every group is at parity with, or
            better than, White residents; lower scores mean larger gaps. Only race-specific values that are not suppressed and rest on
            at least 100 people are used.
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
              <GlossaryTerm glossaryKey="analyze-parity-score">Racial Equity Index (Nebraska)</GlossaryTerm>
            </div>
            <div
              style={{
                fontSize: 52,
                fontWeight: 900,
                color: reiColor(result.compositeScore, STATE_DOMAINS),
                lineHeight: 1,
                marginTop: '0.25rem',
              }}
            >
              {Math.round(result.compositeScore)}
            </div>
            <div style={{ fontSize: 12, color: '#71767a', marginTop: 4 }}>out of 100 · {reiTier(result.compositeScore, STATE_DOMAINS)} (mean over domains of the mean over indicators and groups, relative to White)</div>
          </div>

          <div style={{ flex: 1, minWidth: 280 }}>
            <h2 style={{ marginTop: 0, marginBottom: '0.5rem', fontSize: '1.1rem' }}>Equity by Domain</h2>
            <DomainRadarChart domains={result.domainScores} size={300} />
          </div>
        </div>

        {/* Domain score table */}
        <h2 style={{ marginBottom: '0.75rem', fontSize: '1.1rem' }}>
          Domain Summary — <GlossaryTerm glossaryKey="analyze-parity-score">Parity Score</GlossaryTerm> by Race
        </h2>
        <div style={{ overflowX: 'auto', marginBottom: '2rem' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #dfe1e2' }}>
                <th style={{ textAlign: 'left', padding: '6px 10px', color: '#71767a', fontWeight: 600 }}>Domain</th>
                <th style={{ textAlign: 'left', padding: '6px 10px', color: '#71767a', fontWeight: 600 }}>
                  <GlossaryTerm glossaryKey="analyze-parity-score">Overall</GlossaryTerm>
                </th>
                {NON_REF_RACES.map((race) => (
                  <th key={race} style={{ textAlign: 'left', padding: '6px 10px', color: '#71767a', fontWeight: 600 }}>
                    {race === 'aian' || race === 'nhpi' ? (
                      <GlossaryTerm glossaryKey={race}>{RACE_DISPLAY_NAMES[race]}</GlossaryTerm>
                    ) : (
                      RACE_DISPLAY_NAMES[race]
                    )}
                  </th>
                ))}
                <th style={{ textAlign: 'left', padding: '6px 10px', color: '#71767a', fontWeight: 600 }}># Ind.</th>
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
                        color: parityColor(d.parityScore),
                      }}
                    >
                      {d.parityScore.toFixed(1)}
                    </span>
                  </td>
                  {NON_REF_RACES.map((race) => {
                    const ps = d.raceParityScores[race];
                    return (
                      <td key={race} style={{ padding: '6px 10px' }}>
                        {ps != null ? (
                          <span
                            style={{
                              color: parityColor(ps),
                            }}
                          >
                            {ps.toFixed(1)}
                          </span>
                        ) : (
                          <span
                            style={{ color: '#71767a', cursor: 'help', textDecoration: 'underline dotted' }}
                            title="No indicators available for this race group in this domain"
                          >
                            —
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td style={{ padding: '6px 10px', color: '#71767a' }}>{d.indicatorCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Top 30 worst indicators */}
        <h2 style={{ marginBottom: '0.75rem', fontSize: '1.1rem' }}>
          Worst Disparities — All Indicators (by <GlossaryTerm glossaryKey="analyze-parity-score">Parity Score</GlossaryTerm>)
        </h2>
        <EquityIndexBarChart indicators={result.rankedIndicators} maxItems={30} />
      </div>
    </main>
  );
}
