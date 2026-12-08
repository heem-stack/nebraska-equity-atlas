'use client';

import { useState, useMemo, type CSSProperties } from 'react';
import type { IndicatorRow } from '@/lib/types';
import { RACE_COLORS } from '@/lib/types';
import { computeEquityGapScore } from '@/lib/equity-gap';

const DOMAIN_LABELS: Record<string, string> = {
  health: 'Health',
  economics: 'Economics',
  education: 'Education',
  housing: 'Housing',
  social_justice: 'Social Justice',
  criminal_justice: 'Criminal Justice',
  demographics: 'Demographics',
  zcta: 'ZIP Code',
  other: 'Other',
};

function formatLabel(id: string): string {
  const part = id.includes('.') ? id.split('.').slice(1).join(' ') : id;
  return part.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function fmt(n: number | null | undefined): string {
  if (n == null) return 'N/A';
  if (Math.abs(n) > 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  return n.toFixed(1);
}

interface Props {
  rows: IndicatorRow[];
  geo: string;
  races: string[];
  domains: string[];
  allRows: IndicatorRow[];
}

// Style constants
const cardStyle: CSSProperties = {
  border: '1px solid #DFE1E2',
  borderRadius: '4px',
  padding: '1rem 1.5rem',
  minWidth: '180px',
  backgroundColor: '#FFFFFF',
};

const cardLabelStyle: CSSProperties = {
  fontSize: '0.75rem',
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
  color: '#565C65',
  marginBottom: '0.25rem',
};

const cardSubStyle: CSSProperties = {
  fontSize: '0.75rem',
  color: '#565C65',
  marginTop: '0.25rem',
};

const thStyle: CSSProperties = {
  padding: '0.625rem 1rem',
  textAlign: 'left',
  fontWeight: 600,
  fontSize: '0.8125rem',
  color: '#162E51',
  borderBottom: '2px solid #A9AEB1',
  backgroundColor: '#DFE1E2',
};

const tdStyle: CSSProperties = {
  padding: '0.5rem 1rem',
};

function tabStyle(active: boolean): CSSProperties {
  return {
    padding: '0.375rem 0.875rem',
    border: '1px solid #005EA2',
    borderRadius: '2px',
    backgroundColor: active ? '#005EA2' : '#FFFFFF',
    color: active ? '#FFFFFF' : '#005EA2',
    cursor: 'pointer',
    fontSize: '0.875rem',
    fontWeight: active ? 700 : 400,
  };
}

export default function ResultsClient({ rows, geo, races, domains: domainFilter, allRows }: Props) {
  const [activeDomain, setActiveDomain] = useState<string>(
    domainFilter.length === 1 ? domainFilter[0] : 'all'
  );

  const gapScore = useMemo(() => computeEquityGapScore(allRows), [allRows]);

  const availableDomains = useMemo(() => {
    const d = new Set<string>();
    rows.forEach(r => d.add(r.domain));
    return [...d].sort();
  }, [rows]);

  const filtered = useMemo(() => {
    if (activeDomain === 'all') return rows;
    return rows.filter(r => r.domain === activeDomain);
  }, [rows, activeDomain]);

  const grouped = useMemo(() => {
    const map = new Map<string, IndicatorRow[]>();
    for (const row of filtered) {
      if (!map.has(row.domain)) map.set(row.domain, []);
      map.get(row.domain)!.push(row);
    }
    return map;
  }, [filtered]);

  if (rows.length === 0) {
    return (
      <section style={{ padding: '2rem 1.5rem', maxWidth: '900px', margin: '0 auto' }}>
        <div style={{
          border: '1px solid #DFE1E2',
          borderRadius: '4px',
          padding: '2rem',
          textAlign: 'center',
          backgroundColor: '#F0F0F0',
        }}>
          <p style={{ fontSize: '1.125rem', marginBottom: '0.5rem', fontWeight: 600 }}>
            No data found{geo ? ` for ${geo}` : ''}.
          </p>
          <p style={{ color: '#565C65' }}>
            Try a different ZIP code or county FIPS code.
          </p>
          <a
            href="/search"
            style={{ color: '#005EA2', textDecoration: 'underline', marginTop: '1rem', display: 'inline-block' }}
          >
            Return to search
          </a>
        </div>
      </section>
    );
  }

  const gapAbs = Math.abs(gapScore);
  const gapColor = gapAbs > 25
    ? (gapScore > 0 ? '#00A91C' : '#D54309')
    : '#FDB81E';
  const gapLabel = gapScore > 25
    ? 'Black outcomes exceed White'
    : gapScore < -25
    ? 'Significant disparity detected'
    : 'Near parity';

  return (
    <section style={{ padding: '1.5rem', maxWidth: '1100px', margin: '0 auto' }}>
      {/* Summary cards */}
      <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
        <div style={cardStyle}>
          <div style={cardLabelStyle}>Equity Gap Score</div>
          <div style={{ fontSize: '2rem', fontWeight: 700, color: gapColor }}>
            {gapScore}
          </div>
          <div style={cardSubStyle}>{gapLabel}</div>
        </div>

        <div style={cardStyle}>
          <div style={cardLabelStyle}>Data Points</div>
          <div style={{ fontSize: '2rem', fontWeight: 700, color: '#162E51' }}>
            {rows.length.toLocaleString()}
          </div>
          <div style={cardSubStyle}>
            {new Set(rows.map(r => r.domain)).size} domain{new Set(rows.map(r => r.domain)).size === 1 ? '' : 's'}
          </div>
        </div>

        <div style={cardStyle}>
          <div style={cardLabelStyle}>Race Groups</div>
          <div style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
            {races.map(r => (
              <span key={r} style={{
                padding: '0.125rem 0.5rem',
                borderRadius: '2px',
                backgroundColor: RACE_COLORS[r] ?? '#565C65',
                color: '#FFFFFF',
                fontSize: '0.75rem',
                fontWeight: 600,
              }}>
                {r}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Domain filter tabs */}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1.25rem' }}>
        <button onClick={() => setActiveDomain('all')} style={tabStyle(activeDomain === 'all')}>
          All Domains
        </button>
        {availableDomains.map(d => (
          <button key={d} onClick={() => setActiveDomain(d)} style={tabStyle(activeDomain === d)}>
            {DOMAIN_LABELS[d] ?? d}
          </button>
        ))}
      </div>

      {/* Results grouped by domain */}
      {[...grouped.entries()].map(([domain, domainRows]) => (
        <div key={domain} style={{ marginBottom: '2rem' }}>
          <h2 style={{
            fontSize: '1rem',
            fontWeight: 700,
            color: '#162E51',
            padding: '0.5rem 1rem',
            backgroundColor: '#E1F3F8',
            borderLeft: '4px solid #005EA2',
            margin: '0 0 0 0',
          }}>
            {DOMAIN_LABELS[domain] ?? domain} ({domainRows.length})
          </h2>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
              <thead>
                <tr>
                  <th style={thStyle}>Indicator</th>
                  <th style={thStyle}>Race Group</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Value</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Year</th>
                  <th style={thStyle}>Tier</th>
                </tr>
              </thead>
              <tbody>
                {domainRows.map((row, i) => (
                  <tr
                    key={`${row.indicator_id}-${row.race_group}-${row.year}-${i}`}
                    style={{
                      backgroundColor: i % 2 === 0 ? '#FFFFFF' : '#F9F9F9',
                      borderBottom: '1px solid #DFE1E2',
                    }}
                  >
                    <td style={tdStyle}>{formatLabel(row.indicator_id)}</td>
                    <td style={tdStyle}>
                      <span style={{
                        padding: '0.125rem 0.4rem',
                        borderRadius: '2px',
                        backgroundColor: RACE_COLORS[row.race_group] ?? '#565C65',
                        color: '#FFFFFF',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                      }}>
                        {row.race_group}
                      </span>
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {row.suppressed ? 'Suppressed' : fmt(row.value)}
                    </td>
                    <td style={{ ...tdStyle, textAlign: 'right', color: '#565C65' }}>
                      {row.year || '—'}
                    </td>
                    <td style={{ ...tdStyle, color: '#565C65', fontSize: '0.75rem' }}>
                      {row.quality_tier}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      {filtered.length === 0 && (
        <p style={{ textAlign: 'center', padding: '2rem', color: '#565C65' }}>
          No indicators match the selected filter.
        </p>
      )}
    </section>
  );
}
