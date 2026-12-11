'use client';

import { useState, useEffect } from 'react';

interface HomeStats {
  totalIndicators?: number;
  total_indicators?: number;
  totalDomains?: number;
  domains?: number;
  totalRaceGroups?: number;
  race_groups?: number;
  totalGeoUnits?: number;
  geo_units?: number;
  headline_indicators?: Array<{
    indicator_id: string;
    label: string;
    domain: string;
    black: number | null;
    white: number | null;
    rate_ratio: number | null;
    unit: string;
    vintage?: string;
  }>;
}

function formatValue(value: number | null, unit: string): string {
  if (value == null) return '—';
  if (unit === 'usd' || unit === 'usd_per_year') return `$${Math.round(value).toLocaleString()}`;
  if (unit === 'percent_0_100') return `${value.toFixed(1)}%`;
  if (unit === 'percent_of_AMI') return `${value.toFixed(1)}%`;
  if (unit === 'rate_per_100k') return value.toFixed(1);
  return Math.round(value).toLocaleString();
}

export default function HomeStats() {
  const [stats, setStats] = useState<HomeStats | null>(null);

  useEffect(() => {
    fetch('/data/home_stats.json')
      .then(r => r.json())
      .then(setStats)
      .catch(() => null);
  }, []);

  if (!stats) return null;

  const totalIndicators = stats.totalIndicators ?? stats.total_indicators ?? 0;
  const totalDomains = stats.totalDomains ?? stats.domains ?? 0;
  const totalRaceGroups = stats.totalRaceGroups ?? stats.race_groups ?? 0;
  const totalGeoUnits = stats.totalGeoUnits ?? stats.geo_units ?? 0;

  const statTiles = [
    { label: 'Indicators', value: totalIndicators.toLocaleString() },
    { label: 'Domains', value: totalDomains.toString() },
    { label: 'Race / Ethnicity Groups', value: totalRaceGroups.toString() },
    { label: 'Geographic Units', value: totalGeoUnits.toLocaleString() },
  ];

  const headlines = (stats.headline_indicators ?? [])
    .filter(h => h.rate_ratio != null && h.black != null && h.white != null)
    .slice(0, 4);

  return (
    <section style={{ marginTop: '3rem' }}>
      <h2 style={{ marginBottom: '1rem' }}>Nebraska Racial Equity at a Glance</h2>

      {/* Coverage tiles */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '1rem',
          marginBottom: '2rem',
        }}
      >
        {statTiles.map(t => (
          <div
            key={t.label}
            style={{
              background: '#f0f4f8',
              border: '1px solid #d9e2ec',
              borderRadius: '6px',
              padding: '1rem',
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: '1.75rem', fontWeight: 700, color: '#1b1b1b' }}>{t.value}</div>
            <div style={{ fontSize: '0.8rem', color: '#565c65', marginTop: '0.25rem' }}>{t.label}</div>
          </div>
        ))}
      </div>

      {/* Headline equity gaps */}
      {headlines.length > 0 && (
        <>
          <h3 style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '0.75rem', color: '#3d4551' }}>
            Key Equity Gaps — Black vs. White Nebraskans
          </h3>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: '1rem',
            }}
          >
            {headlines.map(h => (
              <div
                key={h.indicator_id}
                style={{
                  border: '1px solid #dfe1e2',
                  borderLeft: '4px solid #d54309',
                  borderRadius: '4px',
                  padding: '0.875rem 1rem',
                  background: '#fff',
                }}
              >
                <div style={{ fontSize: '0.78rem', color: '#565c65', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  {h.domain}
                </div>
                <div style={{ display: 'flex', gap: '1.5rem', marginBottom: '0.4rem' }}>
                  <span>
                    <span style={{ display: 'block', fontSize: '1.1rem', fontWeight: 700, color: '#1b1b1b' }}>
                      {formatValue(h.black, h.unit)}
                    </span>
                    <span style={{ fontSize: '0.75rem', color: '#565c65' }}>Black</span>
                  </span>
                  <span>
                    <span style={{ display: 'block', fontSize: '1.1rem', fontWeight: 700, color: '#1b1b1b' }}>
                      {formatValue(h.white, h.unit)}
                    </span>
                    <span style={{ fontSize: '0.75rem', color: '#565c65' }}>White</span>
                  </span>
                  {h.rate_ratio != null && (
                    <span style={{ marginLeft: 'auto', textAlign: 'right' }}>
                      <span style={{ display: 'block', fontSize: '1.1rem', fontWeight: 700, color: h.rate_ratio < 1 ? '#d54309' : '#00a91c' }}>
                        {h.rate_ratio.toFixed(2)}×
                      </span>
                      <span style={{ fontSize: '0.75rem', color: '#565c65' }}>ratio</span>
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '0.8rem', color: '#3d4551', lineHeight: 1.3 }}>
                  {h.label.length > 80 ? h.label.slice(0, 77) + '…' : h.label}
                </div>
                {h.vintage && (
                  <div style={{ fontSize: '0.72rem', color: '#71767a', marginTop: '0.3rem' }}>{h.vintage}</div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
