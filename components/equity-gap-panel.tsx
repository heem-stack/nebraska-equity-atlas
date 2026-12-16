'use client';

import { useMemo } from 'react';
import type { PivotRow } from './results-client';
import { cleanLabel } from './results-client';

interface Props {
  pivotRows: PivotRow[];
}

const RACE_LABELS: Record<string, string> = {
  all: 'NE State Avg',
  white: 'White',
  black: 'Black/African American',
  hispanic: 'Hispanic/Latino',
  asian: 'Asian',
  aian: 'AI/AN',
  nhpi: 'NH/PI',
  multiracial: 'Multiracial',
};

/** UI-BUG-3: Dynamic top-5 worst equity gaps panel, ranked by worst group rate ratio. */
export default function EquityGapPanel({ pivotRows }: Props) {
  const top5 = useMemo(
    () =>
      [...pivotRows]
        .filter(r => (r.worstGroupRR ?? r.rateRatio ?? 0) > 1.0)
        .sort((a, b) => (b.worstGroupRR ?? b.rateRatio ?? 0) - (a.worstGroupRR ?? a.rateRatio ?? 0))
        .slice(0, 5),
    [pivotRows],
  );

  if (top5.length === 0) return null;

  const tierColor = (tier: PivotRow['gapTier']) => {
    switch (tier) {
      case 'critical': return '#D54309';
      case 'moderate': return '#C05600';
      case 'low': return '#00A91C';
      default: return '#1a4480';
    }
  };

  return (
    <div style={{ border: '1px solid #DFE1E2', borderRadius: '4px', overflow: 'hidden' }}>
      <div
        style={{
          padding: '0.75rem 1rem',
          backgroundColor: '#162E51',
          color: '#FFFFFF',
          fontWeight: 700,
          fontSize: '0.875rem',
        }}
      >
        Top 5 Worst Equity Gaps
      </div>
      {top5.map((row, i) => (
        <div
          key={row.key}
          style={{
            padding: '0.75rem 1rem',
            borderBottom: i < top5.length - 1 ? '1px solid #DFE1E2' : 'none',
            backgroundColor: i % 2 === 0 ? '#FFFFFF' : '#F9F9F9',
          }}
        >
          <div style={{ fontWeight: 600, fontSize: '0.8125rem', color: '#162E51', marginBottom: '0.25rem' }}>
            {i + 1}. {row.displayLabel}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span
              style={{
                display: 'inline-block',
                padding: '0.125rem 0.5rem',
                borderRadius: '2px',
                backgroundColor: tierColor(row.gapTier),
                color: '#FFFFFF',
                fontSize: '0.75rem',
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
            >
              {(() => {
                const r = (row.worstGroupRR ?? row.rateRatio)!;
                return isFinite(r) ? r.toFixed(2) : '∞';
              })()}×
            </span>
            <span style={{ fontSize: '0.75rem', color: '#1a4480', fontWeight: 600 }}>
              {RACE_LABELS[row.worstGroup ?? ''] ?? row.worstGroup ?? 'N/A'}:{' '}
              {row.worstGroup && !row.groupSuppressed[row.worstGroup] && row.groupValues[row.worstGroup] != null
                ? (row.groupValues[row.worstGroup] as number).toLocaleString(undefined, { maximumFractionDigits: 1 })
                : '—'}
            </span>
            <span style={{ fontSize: '0.75rem', color: '#71767a' }}>
              NE Avg:{' '}
              {row.groupSuppressed['all']
                ? '—'
                : row.groupValues['all'] != null
                  ? (row.groupValues['all'] as number).toLocaleString(undefined, { maximumFractionDigits: 1 })
                  : '—'}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
