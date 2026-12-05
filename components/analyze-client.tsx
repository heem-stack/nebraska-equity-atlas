'use client'

import { useState, useMemo } from 'react';
import type { IndicatorRow } from '@/lib/types';

const DOMAIN_LABELS: Record<string, string> = {
  economics: 'Economics',
  education: 'Education',
  health: 'Health',
  housing: 'Housing',
  social_justice: 'Social Justice',
  population: 'Population',
  civic: 'Civic',
};

const DOMAIN_ORDER = ['economics', 'education', 'health', 'housing', 'social_justice', 'population', 'civic'];

function formatLabel(id: string): string {
  const part = id.includes('.') ? id.split('.').slice(1).join(' ') : id;
  return part.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

interface Props {
  data: IndicatorRow[];
}

export default function AnalyzeClient({ data }: Props) {
  const domains = useMemo(() => {
    const d = new Set<string>();
    data.forEach((r) => d.add(r.domain));
    return DOMAIN_ORDER.filter((dom) => d.has(dom));
  }, [data]);

  const [activeTab, setActiveTab] = useState<string>(domains[0] ?? 'economics');
  const [selectedIndicator, setSelectedIndicator] = useState<string>('');

  const indicatorsForTab = useMemo(() => {
    const seen = new Set<string>();
    data.forEach((r) => {
      if (r.domain === activeTab) seen.add(r.indicator_id);
    });
    return [...seen].sort();
  }, [data, activeTab]);

  const currentIndicator =
    selectedIndicator && indicatorsForTab.includes(selectedIndicator)
      ? selectedIndicator
      : indicatorsForTab[0] ?? '';

  const chartRows = useMemo(
    () => data.filter((r) => r.indicator_id === currentIndicator && r.value !== null),
    [data, currentIndicator],
  );

  const sortedRows = useMemo(
    () => [...chartRows].sort((a, b) => (b.value ?? 0) - (a.value ?? 0)),
    [chartRows],
  );

  const maxVal = useMemo(() => Math.max(0, ...chartRows.map((r) => Math.abs(r.value ?? 0))), [chartRows]);

  const sourceYear = chartRows[0]?.year ?? null;

  function handleTabClick(d: string) {
    setActiveTab(d);
    setSelectedIndicator('');
  }

  return (
    <div className="container" style={{ padding: 'var(--space-8) var(--space-4)' }}>
      {/* Domain tabs */}
      <div className="analyze-tabs" role="tablist" aria-label="Select domain">
        {domains.map((d) => (
          <button
            key={d}
            role="tab"
            aria-selected={activeTab === d}
            className={`analyze-tab${activeTab === d ? ' analyze-tab--active' : ''}`}
            onClick={() => handleTabClick(d)}
          >
            {DOMAIN_LABELS[d] ?? d}
          </button>
        ))}
      </div>

      {/* Indicator selector */}
      <div style={{ marginBottom: 'var(--space-6)' }}>
        <label
          htmlFor="indicator-select"
          style={{
            display: 'block',
            fontWeight: 700,
            marginBottom: 'var(--space-2)',
            color: 'var(--color-navy)',
            fontSize: '0.9rem',
          }}
        >
          Select Indicator
        </label>
        <select
          id="indicator-select"
          value={currentIndicator}
          onChange={(e) => setSelectedIndicator(e.target.value)}
          style={{
            padding: 'var(--space-3) var(--space-4)',
            borderRadius: 'var(--radius-sm)',
            border: '2px solid var(--color-border)',
            fontFamily: 'var(--font-body)',
            fontSize: '0.9rem',
            width: '100%',
            maxWidth: '560px',
            background: '#fff',
          }}
        >
          {indicatorsForTab.map((id) => (
            <option key={id} value={id}>
              {formatLabel(id)}
            </option>
          ))}
        </select>
      </div>

      {/* Chart + table */}
      {sortedRows.length > 0 ? (
        <>
          <div className="analyze-chart-card">
            <div style={{ marginBottom: 'var(--space-4)' }}>
              <h3 style={{ marginBottom: 'var(--space-1)', color: 'var(--color-navy)' }}>
                {formatLabel(currentIndicator)}
              </h3>
              <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--color-ink-light)' }}>
                Nebraska statewide · {sourceYear ? `Data year: ${sourceYear}` : ''} ·{' '}
                {sortedRows.length} race/ethnicity group{sortedRows.length !== 1 ? 's' : ''}
              </p>
            </div>

            {sortedRows.map((row, i) => (
              <div key={i} className="analyze-bar-row">
                <div className="analyze-bar-label">{row.race_group}</div>
                <div className="analyze-bar-track">
                  <div
                    className="analyze-bar-fill"
                    style={{
                      width: maxVal > 0 ? `${((row.value ?? 0) / maxVal) * 100}%` : '0%',
                    }}
                  />
                </div>
                <div className="analyze-bar-value">
                  {typeof row.value === 'number'
                    ? row.value.toLocaleString('en-US', { maximumFractionDigits: 2 })
                    : '—'}
                </div>
              </div>
            ))}
          </div>

          {/* Data table */}
          <div className="gov-table-wrap" style={{ marginTop: 'var(--space-6)' }}>
            <table className="gov-table">
              <caption
                style={{
                  captionSide: 'top',
                  textAlign: 'left',
                  padding: 'var(--space-3) var(--space-4)',
                  fontWeight: 700,
                  fontSize: '0.875rem',
                  color: 'var(--color-navy)',
                  background: 'var(--color-bg-secondary)',
                  borderBottom: '1px solid var(--color-border)',
                }}
              >
                {formatLabel(currentIndicator)} — Nebraska ({sourceYear})
              </caption>
              <thead>
                <tr>
                  <th>Race / Ethnicity</th>
                  <th>Value</th>
                  <th>Year</th>
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((row, i) => (
                  <tr key={i}>
                    <td>{row.race_group}</td>
                    <td>
                      {typeof row.value === 'number'
                        ? row.value.toLocaleString('en-US', { maximumFractionDigits: 4 })
                        : '—'}
                    </td>
                    <td>{row.year}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div
          style={{
            padding: 'var(--space-16) var(--space-4)',
            textAlign: 'center',
            color: 'var(--color-ink-light)',
          }}
        >
          No data available for this indicator.
        </div>
      )}
    </div>
  );
}
