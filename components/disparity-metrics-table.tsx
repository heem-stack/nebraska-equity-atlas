'use client';

import { useMemo, type CSSProperties } from 'react';
import { getIndicatorDirection } from '@/lib/indicator-directions';
import { computeGroupDisparities } from '@/lib/disparity-metrics';
import { formatValue, formatRateRatio, formatRateDiff, formatPAR, formatCI, unitLabel } from '@/lib/canonical/units';
import { GlossaryTerm } from '@/components/glossary-term';

/** Minimal subset of PivotRow fields needed here — avoids a cross-file type export. */
export interface DisparityRowInput {
  indicator_id: string;
  displayLabel: string;
  groupValues: Record<string, number | null>;
  groupSuppressed?: Record<string, boolean>;
  /** Unit dimension (see lib/canonical/units.ts); when absent, values render unitless. */
  unit?: string;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const CANONICAL_RACE_ORDER = [
  'all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial',
] as const;

const RACE_LABELS: Record<string, string> = {
  all: 'NE State Avg (Ref)',
  white: 'White',
  black: 'Black/African American',
  hispanic: 'Hispanic/Latino',
  asian: 'Asian',
  aian: 'American Indian/Alaska Native',
  nhpi: 'Native Hawaiian/Pacific Islander',
  multiracial: 'Multiracial',
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
// Rate/RR/RD/PAR%/CI formatting now comes from lib/canonical/units.ts (shared with
// results-client.tsx and downloads-client.tsx) rather than this file's own copy.

function fmtRate(v: number | null, suppressed?: boolean, unit?: string): string {
  if (suppressed) return '—';
  return formatValue(v, unit);
}

/** Returns tier-based background/text color for RR */
function rrStyle(rr: number | null, isRef: boolean): CSSProperties {
  if (isRef) return { backgroundColor: '#F0F0F0', color: '#1b1b1b' };
  if (rr == null) return {};
  if (rr > 2.0) return { backgroundColor: '#D54309', color: '#FFFFFF' };
  if (rr >= 1.5) return { backgroundColor: '#FDB81E', color: '#1b1b1b' };
  if (rr >= 0.9) return { backgroundColor: '#E8F5E9', color: '#1b4332' };
  return { backgroundColor: '#E3F2FD', color: '#0d2b4e' };
}

// ─── Component ────────────────────────────────────────────────────────────────

interface DisparityMetricsTableProps {
  row: DisparityRowInput;
  onClose?: () => void;
}

export default function DisparityMetricsTable({ row, onClose }: DisparityMetricsTableProps) {
  const direction = getIndicatorDirection(row.indicator_id);

  const { rows: disparityRows, referenceRate } = useMemo(
    () => computeGroupDisparities(row.groupValues, direction, CANONICAL_RACE_ORDER),
    [row.groupValues, direction],
  );

  const hasAnyData = referenceRate != null || disparityRows.some(r => r.rate != null);

  if (!hasAnyData) {
    return (
      <div style={{ padding: '1rem', color: '#71767a', fontSize: '0.875rem' }}>
        No multi-race data available for this indicator.
      </div>
    );
  }

  const refSuppressed = row.groupSuppressed?.['all'] ?? false;

  return (
    <section
      aria-label={`Disparity metrics for ${row.displayLabel}`}
      style={{ marginTop: '1rem' }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          marginBottom: '0.5rem',
        }}
      >
        <h3
          style={{
            margin: 0,
            fontSize: '0.9375rem',
            fontWeight: 700,
            fontFamily: "'Merriweather Web', Georgia, serif",
            color: '#1b1b1b',
          }}
        >
          Race/Ethnicity Disparity Breakdown
        </h3>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close disparity panel"
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              fontSize: '1.25rem',
              color: '#71767a',
              lineHeight: 1,
              padding: '0 0.25rem',
            }}
          >
            ×
          </button>
        )}
      </div>

      <p
        style={{
          margin: '0 0 0.75rem',
          fontSize: '0.8125rem',
          color: '#71767a',
        }}
      >
        Reference: NE State Average ({fmtRate(referenceRate, refSuppressed, row.unit)}
        {unitLabel(row.unit) ? ` ${unitLabel(row.unit)}` : ''}).
        RR &gt; 1 = worse outcome relative to state avg.
        {disparityRows.some(r => r.lnRRci95 != null)
          ? ' 95% CI and BH-FDR significance shown when sample sizes available.'
          : ' 95% CI unavailable (sample sizes not in data).'}
      </p>

      {/* Table */}
      <div style={{ overflowX: 'auto' }}>
        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: '0.8125rem',
            fontFamily: "'Source Sans Pro Web', 'Helvetica Neue', Helvetica, Arial, sans-serif",
          }}
        >
          <thead>
            <tr style={{ backgroundColor: '#1b2a4a', color: '#FFFFFF' }}>
              {(
                [
                  { col: 'Race Group', glossaryKey: null },
                  { col: 'Rate', glossaryKey: null },
                  { col: 'NE Avg', glossaryKey: null },
                  { col: 'RR', glossaryKey: 'rate-ratio' },
                  { col: 'RD', glossaryKey: 'rate-diff' },
                  { col: 'PAR%', glossaryKey: 'par' },
                  { col: '95% CI', glossaryKey: 'ln-rr' },
                  { col: 'Sig', glossaryKey: 'bh-fdr' },
                ] as const
              ).map(
                ({ col, glossaryKey }) => (
                  <th
                    key={col}
                    style={{
                      padding: '0.5rem 0.75rem',
                      textAlign: col === 'Race Group' ? 'left' : 'right',
                      fontWeight: 700,
                      whiteSpace: 'nowrap',
                      fontSize: '0.75rem',
                      letterSpacing: '0.02em',
                    }}
                  >
                    {glossaryKey ? (
                      <GlossaryTerm glossaryKey={glossaryKey} style={{ color: 'inherit' }}>{col}</GlossaryTerm>
                    ) : (
                      col
                    )}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {/* Reference row */}
            <tr style={{ backgroundColor: '#F0F0F0' }}>
              <td style={{ padding: '0.4375rem 0.75rem', fontWeight: 600, color: '#565c65' }}>
                {RACE_LABELS['all']}
              </td>
              <td
                style={{
                  padding: '0.4375rem 0.75rem',
                  textAlign: 'right',
                  fontWeight: 600,
                  color: '#565c65',
                }}
              >
                {fmtRate(referenceRate, refSuppressed, row.unit)}
              </td>
              <td colSpan={6} style={{ padding: '0.4375rem 0.75rem', color: '#71767a', fontSize: '0.75rem' }}>
                (reference)
              </td>
            </tr>

            {/* Per-group rows */}
            {disparityRows.map((dr, idx) => {
              const suppressed = row.groupSuppressed?.[dr.race] ?? false;
              const isEven = idx % 2 === 0;

              return (
                <tr
                  key={dr.race}
                  style={{ backgroundColor: isEven ? '#FFFFFF' : '#F9F9F9' }}
                >
                  <td
                    style={{
                      padding: '0.4375rem 0.75rem',
                      fontWeight: dr.race === 'black' ? 700 : 400,
                    }}
                  >
                    {RACE_LABELS[dr.race] ?? dr.race}
                  </td>
                  <td style={{ padding: '0.4375rem 0.75rem', textAlign: 'right' }}>
                    {fmtRate(dr.rate, suppressed, row.unit)}
                  </td>
                  <td style={{ padding: '0.4375rem 0.75rem', textAlign: 'right', color: '#71767a' }}>
                    {fmtRate(referenceRate, refSuppressed, row.unit)}
                  </td>
                  <td
                    style={{
                      padding: '0.4375rem 0.75rem',
                      textAlign: 'right',
                      fontWeight: 600,
                      ...rrStyle(dr.rr, false),
                    }}
                  >
                    {suppressed ? '—' : formatRateRatio(dr.rr)}
                  </td>
                  <td style={{ padding: '0.4375rem 0.75rem', textAlign: 'right' }}>
                    {suppressed ? '—' : formatRateDiff(dr.rd, row.unit)}
                  </td>
                  <td style={{ padding: '0.4375rem 0.75rem', textAlign: 'right' }}>
                    {suppressed ? '—' : formatPAR(dr.parPct)}
                  </td>
                  <td
                    style={{
                      padding: '0.4375rem 0.75rem',
                      textAlign: 'right',
                      fontSize: '0.75rem',
                      color: '#71767a',
                    }}
                  >
                    {suppressed ? '—' : formatCI(dr.lnRRci95)}
                  </td>
                  <td
                    style={{
                      padding: '0.4375rem 0.75rem',
                      textAlign: 'right',
                      fontSize: '1rem',
                    }}
                  >
                    {suppressed
                      ? '—'
                      : dr.significant === true
                      ? '★'
                      : dr.significant === false
                      ? ''
                      : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Legend */}
      <div
        style={{
          display: 'flex',
          gap: '1rem',
          flexWrap: 'wrap',
          marginTop: '0.625rem',
          fontSize: '0.75rem',
          color: '#71767a',
        }}
      >
        {[
          { bg: '#D54309', fg: '#fff', label: 'RR > 2.0×  Critical' },
          { bg: '#FDB81E', fg: '#1b1b1b', label: 'RR 1.5–2.0×  Moderate' },
          { bg: '#E8F5E9', fg: '#1b4332', label: 'RR 0.9–1.5×  Low' },
          { bg: '#E3F2FD', fg: '#0d2b4e', label: 'RR < 0.9  Inverse' },
        ].map(({ bg, fg, label }) => (
          <span key={label} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
            <span
              style={{
                display: 'inline-block',
                width: 12,
                height: 12,
                backgroundColor: bg,
                border: '1px solid rgba(0,0,0,.12)',
                borderRadius: 2,
              }}
            />
            <span style={{ color: '#1b1b1b' }}>{label}</span>
          </span>
        ))}
        <span>
          ★ = significant after{' '}
          <GlossaryTerm glossaryKey="bh-fdr" style={{ color: 'inherit' }}>BH-FDR</GlossaryTerm>
          {' '}(q=0.05, requires SE/n data)
        </span>
      </div>
    </section>
  );
}
