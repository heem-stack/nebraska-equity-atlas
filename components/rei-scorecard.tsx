'use client';

import type { FC } from 'react';

export interface ReiIndicator {
  indicator_id: string;
  iod: number;
  race_rrs: Record<string, number>;
  n_races: number;
}

export interface ReiDomainDetail {
  iod: number;
  n_indicators: number;
  indicators: ReiIndicator[];
}

export interface ReiRow {
  geo_id: string;
  geo_type: string;
  rei: number;
  n_domains: number;
  domain_scores: Record<string, number>;
  race_disparity: Record<string, number>;
  domains: Record<string, ReiDomainDetail>;
}

const REI_DOMAIN_LABELS: Record<string, string> = {
  civic: 'Civic Engagement',
  economics: 'Economics',
  education: 'Education',
  health: 'Health',
  social_justice: 'Social Justice',
};

const REI_RACE_LABELS: Record<string, string> = {
  white: 'White',
  black: 'Black',
  hispanic: 'Hispanic',
  asian: 'Asian',
  aian: 'AIAN',
  nhpi: 'NHPI',
  multiracial: 'Multiracial',
};

const REI_RACE_COLORS: Record<string, string> = {
  black: '#1a3a5c',
  white: '#6b7280',
  hispanic: '#c2410c',
  asian: '#7c3aed',
  aian: '#b45309',
  nhpi: '#0f766e',
  multiracial: '#be185d',
};

function scoreColor(score: number): string {
  if (score >= 70) return '#16a34a';
  if (score >= 40) return '#d97706';
  return '#dc2626';
}

function ScoreBar({ score }: { score: number }) {
  const pct = Math.min(100, score);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <div style={{ flex: 1, height: '8px', background: '#e5e7eb', borderRadius: '4px', overflow: 'hidden' }}>
        <div
          style={{
            width: `${pct}%`,
            height: '100%',
            background: scoreColor(score),
            borderRadius: '4px',
          }}
        />
      </div>
      <span style={{ minWidth: '36px', textAlign: 'right', fontSize: '0.8rem', fontWeight: 600, color: scoreColor(score) }}>
        {score.toFixed(1)}
      </span>
    </div>
  );
}

interface Props {
  data: ReiRow;
  geoName?: string;
}

const ReiScorecard: FC<Props> = ({ data, geoName }) => {
  const domainEntries = Object.entries(data.domain_scores).sort((a, b) => b[1] - a[1]);
  const raceEntries = Object.entries(data.race_disparity).sort((a, b) => b[1] - a[1]);
  const totalIndicators = Object.values(data.domains).reduce((s, d) => s + d.n_indicators, 0);

  return (
    <div style={{ fontFamily: 'var(--font-sans, system-ui, sans-serif)', fontSize: '0.875rem', color: 'var(--g-ink, #111827)' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            background: scoreColor(data.rei),
            color: '#fff',
            borderRadius: '8px',
            padding: '8px 16px',
            minWidth: '80px',
          }}
        >
          <span style={{ fontSize: '1.75rem', fontWeight: 800, lineHeight: 1 }}>{data.rei.toFixed(1)}</span>
          <span style={{ fontSize: '0.65rem', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: '2px' }}>REI Score</span>
        </div>
        <div>
          <div style={{ fontWeight: 700, fontSize: '1rem' }}>{geoName ?? 'Nebraska (Statewide)'}</div>
          <div style={{ color: '#6b7280', fontSize: '0.8rem', marginTop: '2px' }}>
            Racial Equity Index — higher scores indicate greater equity (0–100 scale)
          </div>
          <div style={{ color: '#6b7280', fontSize: '0.75rem', marginTop: '2px' }}>
            Covers {data.n_domains} domains · {totalIndicators} indicators
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '12px' }}>
        {/* Domain Scores */}
        <div>
          <div
            style={{
              fontWeight: 700,
              marginBottom: '8px',
              fontSize: '0.75rem',
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              color: '#374151',
            }}
          >
            Domain Scores
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {domainEntries.map(([domain, score]) => (
                <tr key={domain}>
                  <td style={{ padding: '3px 8px 3px 0', fontSize: '0.8rem', whiteSpace: 'nowrap', color: '#374151' }}>
                    {REI_DOMAIN_LABELS[domain] ?? domain}
                  </td>
                  <td style={{ padding: '3px 0', width: '100%' }}>
                    <ScoreBar score={score} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Race Equity Scores */}
        <div>
          <div
            style={{
              fontWeight: 700,
              marginBottom: '8px',
              fontSize: '0.75rem',
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              color: '#374151',
            }}
          >
            Equity by Race
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {raceEntries.map(([race, score]) => (
                <tr key={race}>
                  <td style={{ padding: '3px 8px 3px 0', fontSize: '0.8rem', whiteSpace: 'nowrap' }}>
                    <span
                      style={{
                        display: 'inline-block',
                        width: '10px',
                        height: '10px',
                        borderRadius: '50%',
                        background: REI_RACE_COLORS[race] ?? '#6b7280',
                        marginRight: '4px',
                        verticalAlign: 'middle',
                      }}
                    />
                    {REI_RACE_LABELS[race] ?? race}
                  </td>
                  <td style={{ padding: '3px 0', width: '100%' }}>
                    <ScoreBar score={score} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Indicator Detail */}
      <details style={{ marginTop: '8px' }}>
        <summary
          style={{
            cursor: 'pointer',
            fontWeight: 600,
            fontSize: '0.8rem',
            color: '#374151',
            userSelect: 'none',
            padding: '4px 0',
          }}
        >
          Indicator-Level Detail ({totalIndicators} indicators)
        </summary>
        <div style={{ marginTop: '8px' }}>
          {Object.entries(data.domains).map(([domain, detail]) => (
            <div key={domain} style={{ marginBottom: '10px' }}>
              <div
                style={{
                  fontWeight: 700,
                  fontSize: '0.72rem',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  color: '#6b7280',
                  marginBottom: '3px',
                }}
              >
                {REI_DOMAIN_LABELS[domain] ?? domain}
                {' '}— IOD: {detail.iod.toFixed(1)}
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #e5e7eb' }}>
                    <th style={{ textAlign: 'left', padding: '2px 8px 2px 0', fontWeight: 600, color: '#374151' }}>Indicator</th>
                    <th style={{ textAlign: 'right', padding: '2px 0', fontWeight: 600, color: '#374151', width: '55px' }}>IOD</th>
                    <th style={{ textAlign: 'right', padding: '2px 0 2px 8px', fontWeight: 600, color: '#374151', width: '55px' }}>Races</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.indicators.map(ind => (
                    <tr key={ind.indicator_id} style={{ borderBottom: '1px solid #f3f4f6' }}>
                      <td style={{ padding: '2px 8px 2px 0', color: '#374151' }}>
                        {ind.indicator_id.replace(/_/g, ' ')}
                      </td>
                      <td
                        style={{
                          textAlign: 'right',
                          padding: '2px 0',
                          color: ind.iod > 50 ? '#dc2626' : ind.iod > 25 ? '#d97706' : '#16a34a',
                          fontWeight: 600,
                        }}
                      >
                        {ind.iod.toFixed(1)}
                      </td>
                      <td style={{ textAlign: 'right', padding: '2px 0 2px 8px', color: '#6b7280' }}>
                        {ind.n_races}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </details>

      <div
        style={{
          marginTop: '8px',
          fontSize: '0.7rem',
          color: '#9ca3af',
          borderTop: '1px solid #f3f4f6',
          paddingTop: '6px',
        }}
      >
        Source: Nebraska Equity Atlas REI methodology. Scores 0–100; 100 = perfect equity.
        IOD = Index of Disparity (lower = less disparity between racial groups).
        {data.geo_type === 'county' ? ' County-level data.' : ' Statewide data.'}
      </div>
    </div>
  );
};

export default ReiScorecard;
