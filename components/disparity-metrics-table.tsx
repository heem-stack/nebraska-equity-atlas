'use client';

import { useMemo, type CSSProperties } from 'react';
import { getIndicatorDirection } from '@/lib/indicator-directions';
import { computeGroupDisparities } from '@/lib/disparity-metrics';
import { inferSourceFamily } from '@/lib/reliability';
import { NOT_ENOUGH_RELIABLE } from '@/lib/disparity-reliability';
import { getRaceLabel } from '@/lib/canonical/race';
import { GlossaryTerm } from '@/components/glossary-term';
import { Star } from 'lucide-react';

const COLUMN_GLOSSARY_KEYS: Partial<Record<string, string>> = {
  RR: 'rr',
  RD: 'rate-diff',
  'PAR%': 'par',
  '95% CI': 'ln-rr',
  Sig: 'bh-fdr',
};

/** Minimal subset of PivotRow fields needed here — avoids a cross-file type export. */
export interface DisparityRowInput {
  indicator_id: string;
  displayLabel: string;
  groupValues: Record<string, number | null>;
  groupSuppressed?: Record<string, boolean>;
  /** unit of the indicator (PivotRow.unit): PAR% is only defined for rate units */
  unit?: string | null;
  /** geography level of the figures (state, county, place, zcta, tract): the reliability standard allows unreported-precision values only at state level */
  geographyLevel?: string | null;
  /** published 90% margins of error per race (PivotRow.groupMoe) */
  groupMoe?: Record<string, number | null>;
  /** registry metadata; its source decides the reliability rules */
  meta?: { source?: string } | null;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const CANONICAL_RACE_ORDER = [
  'all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial',
] as const;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtRate(v: number | null, suppressed?: boolean): string {
  if (suppressed) return '—';
  if (v == null) return '—';
  if (Math.abs(v) >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (Math.abs(v) >= 100) return v.toFixed(1);
  return v.toFixed(2);
}

function fmtRR(v: number | null, note?: 'group_rate_zero' | 'reference_not_a_total' | 'not_enough_reliable_data' | null): string {
  if (note === 'not_enough_reliable_data') return NOT_ENOUGH_RELIABLE;
  if (note === 'group_rate_zero') return 'undefined (rate is 0)';
  if (note === 'reference_not_a_total') return 'not shown';
  if (v == null) return '—';
  return v.toFixed(2) + '×';
}

function fmtRD(v: number | null): string {
  if (v == null) return '—';
  const sign = v > 0 ? '+' : '';
  if (Math.abs(v) >= 100) return sign + v.toFixed(1);
  return sign + v.toFixed(2);
}

function fmtPAR(v: number | null): string {
  if (v == null) return '—';
  return v.toFixed(1) + '%';
}

function fmtCI(ci: [number, number] | null): string {
  if (ci == null) return '—';
  return `[${ci[0].toFixed(2)}, ${ci[1].toFixed(2)}]`;
}

/** Returns tier-based background/text color for RR */
function rrStyle(rr: number | null, isRef: boolean, neutral = false): CSSProperties {
  if (isRef) return { backgroundColor: '#F0F0F0', color: '#1b1b1b' };
  if (rr == null) return {};
  // no better/worse is defined for a neutral indicator, so no severity colour either
  if (neutral) return {};
  if (rr > 2.0) return { backgroundColor: '#D54309', color: '#FFFFFF' };
  if (rr >= 1.5) return { backgroundColor: '#FDB81E', color: '#1b1b1b' };
  if (rr >= 0.9) return { backgroundColor: '#E8F5E9', color: '#1b4332' };
  return { backgroundColor: '#E3F2FD', color: '#0d2b4e' };
}

// ─── Component ────────────────────────────────────────────────────────────────

interface DisparityMetricsTableProps {
  row: DisparityRowInput;
  onClose?: () => void;
  /** Optional EVENT counts (numerators) per race slug — Poisson 95% CI of ln(RR) when no margin of error is on file */
  nByRace?: Record<string, number | null>;
  /** Optional published 90% margins of error per race slug (same unit as the rates) — enables the 95% CI and BH-FDR test */
  moeByRace?: Record<string, number | null>;
  /** The currently selected focal race (raceA) — bolded in the table */
  focalRace?: string;
  /** Each race's share of the total population (0-1), for genuine Levin's PAR%; omitted
   *  (not guessed via a different formula) for any race with no share on file. */
  populationShareByRace?: Record<string, number | null> | null;
}

export default function DisparityMetricsTable({ row, onClose, nByRace, moeByRace, focalRace = 'black', populationShareByRace }: DisparityMetricsTableProps) {
  const direction = getIndicatorDirection(row.indicator_id);

  const nByRaceFiltered = useMemo(() => {
    if (!nByRace) return undefined;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(nByRace)) {
      if (v != null && v > 0) out[k] = v;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }, [nByRace]);

  const { rows: disparityRows, referenceRate } = useMemo(
    () => computeGroupDisparities(row.groupValues, direction, CANONICAL_RACE_ORDER, undefined, nByRaceFiltered, populationShareByRace ?? undefined, 0.05, {
      unit: row.unit, moeByRace: moeByRace ?? row.groupMoe ?? undefined,
      reliability: { level: row.geographyLevel ?? null, sourceFamily: inferSourceFamily(row.meta?.source) },
    }),
    [row.groupValues, row.unit, row.groupMoe, row.geographyLevel, row.meta?.source, direction, nByRaceFiltered, moeByRace, populationShareByRace],
  );

  const hasAnyData = referenceRate != null || disparityRows.some(r => r.rate != null);

  if (!hasAnyData) {
    return (
      <div style={{ padding: '1rem', color: '#5c636b', fontSize: '0.875rem' }}>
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
              color: '#5c636b',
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
          color: '#5c636b',
        }}
      >
        Reference: NE State Average ({fmtRate(referenceRate, refSuppressed)}).
        {direction === 'neutral'
          ? ' No better or worse is defined for this indicator, so the ratio is descriptive only.'
          : ' RR > 1 = worse outcome relative to the state average.'}
        {disparityRows.some(r => r.lnRRci95 != null)
          ? ' The 95% CI and the star (Benjamini-Hochberg false-discovery rate 5% across the groups in this table) use the published margins of error; each interval treats the group and the state average as independent, so it is somewhat wide for a group that is a large share of the state.'
          : ' 95% CI and significance unavailable: no margin of error is published for these figures.'}
        {' PAR% is shown only for rate indicators with a known population share.'}
        {disparityRows.some(r => r.rrNote === 'not_enough_reliable_data') && ' "Not enough reliable data to compare" means the group value or the reference value is too imprecise, unreported at this geography, or has no residents behind it.'}
        {disparityRows.some(r => r.rrNote === 'reference_not_a_total') && ' Ratios are not shown for this indicator: the value labelled state average is only the plain average of the group values, not a true statewide total.'}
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
              {(['Race Group', 'Rate', 'NE Avg', 'RR', 'RD', 'PAR%', '95% CI', 'Sig'] as const).map(
                col => {
                  const glossaryKey = COLUMN_GLOSSARY_KEYS[col];
                  return (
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
                        <GlossaryTerm glossaryKey={glossaryKey} style={{ color: 'inherit' }}>
                          <span style={{ color: '#fff' }}>{col}</span>
                        </GlossaryTerm>
                      ) : (
                        col
                      )}
                    </th>
                  );
                },
              )}
            </tr>
          </thead>
          <tbody>
            {/* Reference row */}
            <tr style={{ backgroundColor: '#F0F0F0' }}>
              <td style={{ padding: '0.4375rem 0.75rem', fontWeight: 600, color: '#565c65' }}>
                {getRaceLabel('all')} (Ref)
              </td>
              <td
                style={{
                  padding: '0.4375rem 0.75rem',
                  textAlign: 'right',
                  fontWeight: 600,
                  color: '#565c65',
                }}
              >
                {fmtRate(referenceRate, refSuppressed)}
              </td>
              <td colSpan={6} style={{ padding: '0.4375rem 0.75rem', color: '#5c636b', fontSize: '0.75rem' }}>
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
                      fontWeight: dr.race === focalRace ? 700 : 400,
                    }}
                  >
                    {getRaceLabel(dr.race)}
                  </td>
                  <td style={{ padding: '0.4375rem 0.75rem', textAlign: 'right' }}>
                    {fmtRate(dr.rate, suppressed)}
                  </td>
                  <td style={{ padding: '0.4375rem 0.75rem', textAlign: 'right', color: '#5c636b' }}>
                    {fmtRate(referenceRate, refSuppressed)}
                  </td>
                  <td
                    style={{
                      padding: '0.4375rem 0.75rem',
                      textAlign: 'right',
                      fontWeight: 600,
                      ...rrStyle(dr.rr, false, direction === 'neutral'),
                    }}
                  >
                    {suppressed ? '—' : fmtRR(dr.rr, dr.rrNote)}
                  </td>
                  <td style={{ padding: '0.4375rem 0.75rem', textAlign: 'right' }}>
                    {suppressed ? '—' : fmtRD(dr.rd)}
                  </td>
                  <td style={{ padding: '0.4375rem 0.75rem', textAlign: 'right' }}>
                    {suppressed ? '—' : fmtPAR(dr.parPct)}
                  </td>
                  <td
                    style={{
                      padding: '0.4375rem 0.75rem',
                      textAlign: 'right',
                      fontSize: '0.75rem',
                      color: '#5c636b',
                    }}
                  >
                    {suppressed ? '—' : fmtCI(dr.lnRRci95)}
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
                      ? <Star size={11} fill="#1b1b1b" color="#1b1b1b" />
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
          color: '#5c636b',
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
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}><Star size={11} fill="#1b1b1b" color="#1b1b1b" /> = significant after BH-FDR (q=0.05, requires SE/n data)</span>
      </div>
    </section>
  );
}
