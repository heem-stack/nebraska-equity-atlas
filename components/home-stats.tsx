'use client';

import { useState, useEffect } from 'react';
import { getDomainCatalog } from '@/lib/canonical/domains';

interface RaceEntry {
  label: string;
  rate: number | null;
  rr: number | null;
}

interface HeadlineIndicator {
  indicator_id: string;
  domain: string;
  label: string;
  unit: string;
  black: number | null;
  white: number | null;
  rate_ratio: number | null;
  vintage?: string;
  rates_by_race?: Record<string, RaceEntry>;
}

interface TopEquityGap {
  indicator_id: string;
  indicator_label: string;
  domain: string;
  black_rate: number;
  white_rate: number;
  rate_ratio: number;
  unit: string;
}

interface HomeStats {
  totalIndicators: number;
  totalDomains: number;
  totalRaceGroups: number;
  totalGeoUnits: number;
  headline_indicators?: HeadlineIndicator[];
  topEquityGaps?: TopEquityGap[];
}

function formatValue(value: number | null, unit: string): string {
  if (value == null) return '—';
  if (unit === 'usd' || unit === 'usd_per_year') return `$${Math.round(value).toLocaleString()}`;
  if (unit === 'percent_0_100') return `${value.toFixed(1)}%`;
  if (unit === 'percent_of_AMI') return `${value.toFixed(1)}%`;
  if (unit === 'rate_per_100k') return value.toFixed(1);
  return Math.round(value).toLocaleString();
}

/**
 * Color a bar/ratio by its disparity magnitude and direction. Direction is keyed off
 * indicator_id, not unit — unit alone (e.g. percent_0_100) is shared by both inverted
 * metrics (homeownership, income: a ratio below 1 is the disparity) and non-inverted
 * rate metrics (poverty, unemployment, uninsured: a ratio above 1 is the disparity).
 */
const INVERTED_INDICATORS = ['acs_homeownership_rate', 'acs_median_household_income'];

function rrColor(rr: number | null, unit: string, indicatorId?: string): string {
  if (rr == null) return '#ccc';
  const isInverted = indicatorId != null && INVERTED_INDICATORS.includes(indicatorId);
  if (isInverted) {
    // lower ratio = worse for the disadvantaged group
    if (rr <= 0.5) return '#b50909';
    if (rr <= 0.75) return '#d54309';
    if (rr <= 0.9) return '#e5a000';
    if (rr >= 1.1) return '#00a91c';
    return '#6b7280';
  }
  // higher ratio = worse (poverty, unemployment, uninsured, ...)
  if (rr >= 2.0) return '#b50909';
  if (rr >= 1.5) return '#d54309';
  if (rr >= 1.1) return '#e5a000';
  if (rr <= 0.5) return '#1b4f72';
  return '#6b7280';
}

const RACE_DISPLAY_ORDER = [
  'ne_state_avg',
  'white',
  'black',
  'hispanic',
  'asian',
  'aian',
  'nhpi',
  'multiracial',
] as const;

function RaceBarChart({ indicator }: { indicator: HeadlineIndicator }) {
  const { rates_by_race, unit } = indicator;
  if (!rates_by_race) return null;

  const entries = RACE_DISPLAY_ORDER.map(k => ({
    key: k,
    ...(rates_by_race[k] ?? { label: k, rate: null, rr: null }),
  })).filter(e => e.rate != null);

  const isInverted = unit === 'usd';
  const values = entries.map(e => e.rate!).filter(v => v != null) as number[];
  const maxVal = values.length ? Math.max(...values) : 1;

  const refRate = rates_by_race['ne_state_avg']?.rate ?? null;

  return (
    <div style={{ marginTop: '0.5rem' }}>
      {entries.map(e => {
        const pct = maxVal > 0 ? Math.min(100, ((e.rate ?? 0) / maxVal) * 100) : 0;
        const isRef = e.key === 'ne_state_avg';
        const barColor = isRef ? '#5c616b' : rrColor(e.rr, unit, indicator.indicator_id);

        return (
          <div
            key={e.key}
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.22rem', fontSize: '0.74rem' }}
          >
            <span style={{ width: '5.5rem', flexShrink: 0, color: isRef ? '#3d4551' : '#1b1b1b', fontWeight: isRef ? 600 : 400 }}>
              {e.label}
            </span>
            <div style={{ flex: 1, background: '#eef0f3', borderRadius: '2px', height: '10px', position: 'relative' }}>
              <div
                style={{
                  width: `${pct}%`,
                  background: barColor,
                  height: '100%',
                  borderRadius: '2px',
                  opacity: isRef ? 0.6 : 0.85,
                }}
              />
            </div>
            <span style={{ width: '3.6rem', flexShrink: 0, textAlign: 'right', color: '#3d4551', fontVariantNumeric: 'tabular-nums' }}>
              {formatValue(e.rate, unit)}
            </span>
            {!isRef && e.rr != null && (
              <span
                style={{
                  width: '3rem',
                  flexShrink: 0,
                  textAlign: 'right',
                  color: barColor,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {e.rr.toFixed(2)}×
              </span>
            )}
          </div>
        );
      })}
      <div style={{ fontSize: '0.68rem', color: '#71767a', marginTop: '0.3rem' }}>
        × = ratio vs NE State Avg{indicator.vintage ? ` · ${indicator.vintage}` : ''}
      </div>
    </div>
  );
}

export default function HomeStats() {
  const [stats, setStats] = useState<HomeStats | null>(null);

  useEffect(() => {
    fetch('/data/home_stats.json?v=20261212')
      .then(r => r.json())
      .then((data: HomeStats) => setStats(data))
      .catch(() => null);
  }, []);

  if (!stats) return null;

  // Indicators/Domains come from the canonical domain catalog, not the static
  // home_stats.json totals (which had drifted ~46% from the real catalog).
  const domainCatalog = getDomainCatalog().filter((d) => d.indicatorCount > 0);
  const totalIndicators = domainCatalog.reduce((sum, d) => sum + d.indicatorCount, 0);

  const statTiles = [
    { label: 'Indicators', value: totalIndicators.toLocaleString() },
    { label: 'Domains', value: String(domainCatalog.length) },
    { label: 'Race / Ethnicity Groups', value: String(stats.totalRaceGroups ?? 0) },
    { label: 'Geographic Units', value: (stats.totalGeoUnits ?? 0).toLocaleString() },
  ];

  const headlines = (stats.headline_indicators ?? []).slice(0, 5);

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

      {/* Headline equity gaps — all race groups */}
      {headlines.length > 0 && (
        <>
          <h3 style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '0.75rem', color: '#3d4551' }}>
            Key Equity Gaps — All Race &amp; Ethnicity Groups
          </h3>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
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
                <div style={{ fontSize: '0.78rem', color: '#565c65', marginBottom: '0.25rem', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  {h.domain}
                </div>
                <div style={{ fontSize: '0.95rem', fontWeight: 600, color: '#1b1b1b', lineHeight: 1.3, marginBottom: '0.1rem' }}>
                  {h.label}
                </div>
                {h.rates_by_race ? (
                  <RaceBarChart indicator={h} />
                ) : (
                  /* Fallback: Black vs White only */
                  <div style={{ display: 'flex', gap: '1.5rem', marginTop: '0.5rem' }}>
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
                        <span style={{ display: 'block', fontSize: '1.1rem', fontWeight: 700, color: rrColor(h.rate_ratio, h.unit, h.indicator_id) }}>
                          {h.rate_ratio.toFixed(2)}×
                        </span>
                        <span style={{ fontSize: '0.75rem', color: '#565c65' }}>Black/White ratio</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {/* Top Equity Gaps statewide — Black vs White */}
      {(stats.topEquityGaps ?? []).length > 0 && (
        <>
          <h3 style={{ fontSize: '1rem', fontWeight: 600, marginTop: '2rem', marginBottom: '0.75rem', color: '#3d4551' }}>
            Top Equity Gaps — Black vs. White (Statewide)
          </h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
              <thead>
                <tr style={{ background: '#f0f4f8', borderBottom: '2px solid #d9e2ec' }}>
                  <th style={{ textAlign: 'left', padding: '0.5rem 0.75rem', fontWeight: 600 }}>Indicator</th>
                  <th style={{ textAlign: 'right', padding: '0.5rem 0.75rem', fontWeight: 600 }}>Black</th>
                  <th style={{ textAlign: 'right', padding: '0.5rem 0.75rem', fontWeight: 600 }}>White</th>
                  <th style={{ textAlign: 'right', padding: '0.5rem 0.75rem', fontWeight: 600 }}>Black ÷ White Ratio</th>
                </tr>
              </thead>
              <tbody>
                {(stats.topEquityGaps ?? []).map((gap, i) => (
                  <tr key={gap.indicator_id} style={{ borderBottom: '1px solid #dfe1e2', background: i % 2 === 0 ? '#fff' : '#f9fafb' }}>
                    <td style={{ padding: '0.5rem 0.75rem' }}>
                      <div style={{ fontWeight: 500 }}>{gap.indicator_label}</div>
                      <div style={{ fontSize: '0.75rem', color: '#565c65', textTransform: 'capitalize' }}>{gap.domain}</div>
                    </td>
                    <td style={{ textAlign: 'right', padding: '0.5rem 0.75rem', fontVariantNumeric: 'tabular-nums' }}>
                      {formatValue(gap.black_rate, gap.unit)}
                    </td>
                    <td style={{ textAlign: 'right', padding: '0.5rem 0.75rem', fontVariantNumeric: 'tabular-nums' }}>
                      {formatValue(gap.white_rate, gap.unit)}
                    </td>
                    <td style={{
                      textAlign: 'right',
                      padding: '0.5rem 0.75rem',
                      fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                      color: rrColor(gap.rate_ratio, gap.unit, gap.indicator_id),
                    }}>
                      {gap.rate_ratio.toFixed(2)}×
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p style={{ fontSize: '0.68rem', color: '#71767a', marginTop: '0.3rem' }}>
            Ratio = Black rate ÷ White rate for the same indicator (not vs. the state average shown above).
          </p>
        </>
      )}
    </section>
  );
}
