'use client';

import {
  useState,
  useMemo,
  useCallback,
  useEffect,
  type CSSProperties,
} from 'react';
import type { IndicatorRow } from '@/lib/types';
import { RACE_COLORS } from '@/lib/types';
import { computeEquityGapScoreFromRows } from '@/lib/equity-gap';

// ─── Constants ──────────────────────────────────────────────────────────────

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

/** Map URL race slugs → data race_group values (lowercase) */
const RACE_ALIASES: Record<string, string> = {
  hispanic: 'latino',
  asian: 'asian american',
  aian: 'american indian',
  nhpi: 'native hawaiian',
  native: 'american indian',
};

/** Map URL geoType slugs → data geography_level string values */
const GEO_TYPE_MAP: Record<string, string> = {
  county: '4',
  state: '2',
  us: '1',
  national: '1',
  zcta: 'zcta',
  zip: 'zcta',
  census_tract: 'tract',
};

// ─── Types ───────────────────────────────────────────────────────────────────

type RawRow = {
  indicator: string;
  indicator_id: string;
  year: number | string;
  raceth: string;
  raceth_label: string;
  geo_type: string;
  GEO_NAME: string;
  geo_code_long: string;
  measure: string;
  value: number | string | null;
};

/** IndicatorRow extended with fields we capture from RawRow */
type ExtIndicatorRow = IndicatorRow & {
  indicator_label?: string; // raw.indicator — human-readable label (UI-BUG-4)
  measure?: string;         // raw.measure — sub-type key for correct pivot pairing (BUG-R19)
};

/** One row in the pivoted comparison table */
export interface PivotRow {
  key: string;
  indicator_id: string;
  displayLabel: string;
  domain: string;
  year: number;
  measure: string;
  blackValue: number | null;
  whiteValue: number | null;
  blackSuppressed: boolean;
  whiteSuppressed: boolean;
  /** Black ÷ White; null if either value unavailable */
  rateRatio: number | null;
  /** UI-BUG-1: color-coded gap tier */
  gapTier: 'critical' | 'moderate' | 'low' | 'inverse' | null;
}

type SortKey = 'displayLabel' | 'domain' | 'blackValue' | 'whiteValue' | 'rateRatio';
type SortDir = 'asc' | 'desc';
type ViewMode = 'table' | 'forest';

// ─── Data files ───────────────────────────────────────────────────────────────

type FileEntry = { url: string; domain: string; domainFn?: (r: RawRow) => string };

const ALL_DATA_FILES: FileEntry[] = [
  {
    url: '/data/geo_indicators_health.json',
    domain: 'health',
    domainFn: r =>
      r.indicator_id?.startsWith('nea_housing_precarity') ? 'housing'
      : r.indicator_id?.startsWith('nea_poverty') ? 'social_justice'
      : r.indicator_id?.startsWith('nea_working_poor') ? 'economics'
      : 'health',
  },
  { url: '/data/geo_indicators_housing.json', domain: 'housing' },
  { url: '/data/geo_indicators_education.json', domain: 'education' },
  { url: '/data/geo_indicators_other.json', domain: 'other' },
  { url: '/data/geo_indicators_economics__employment.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__wages_median.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__business_revenue.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__job_growth.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__occupational_segregation.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__wages_15_hr_min.json', domain: 'economics' },
  { url: '/data/geo_indicators_zcta.json', domain: 'zcta' },
  { url: '/data/geo_indicators_zcta_indicators.json', domain: 'zcta' },
  { url: '/data/geo_indicators_social_justice.json', domain: 'social_justice' },
  { url: '/data/geo_indicators_health_expanded.json', domain: 'health' },
  { url: '/data/geo_indicators_education_kidscount.json', domain: 'education' },
  { url: '/data/geo_indicators_criminal_justice.json', domain: 'criminal_justice' },
  { url: '/data/geo_indicators_economics__full_coverage.json', domain: 'economics' },
  { url: '/data/geo_indicators_housing_expanded.json', domain: 'housing' },
  { url: '/data/geo_indicators_education_expanded.json', domain: 'education' },
  { url: '/data/geo_indicators_economics__unbanked_households.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__snap_takeup.json', domain: 'economics' },
  { url: '/data/geo_indicators_economics__quarterly_earnings_qwi.json', domain: 'economics' },
  { url: '/data/geo_indicators_social_justice_jj2025.json', domain: 'social_justice' },
  { url: '/data/geo_indicators_health_wonder_mortality.json', domain: 'health' },
  { url: '/data/geo_indicators_health_brfss.json', domain: 'health' },
  { url: '/data/geo_indicators_economics_commute_disability.json', domain: 'economics' },
  // Demographics large; fetched only when explicitly requested via domain filter
  { url: '/data/geo_indicators_demographics_part1.json', domain: 'demographics' },
  { url: '/data/geo_indicators_demographics_part2.json', domain: 'demographics' },
  { url: '/data/geo_indicators_demographics_part3.json', domain: 'demographics' },
];

// ─── Utilities ────────────────────────────────────────────────────────────────

function normalizeRace(raw: string): string {
  const lower = raw.toLowerCase().trim();
  return RACE_ALIASES[lower] ?? lower;
}

/** UI-BUG-4: Strip nea_ prefix and _YYYYMMDD suffix; prefer raw indicator label */
export function cleanLabel(id: string, rawLabel?: string): string {
  if (rawLabel && rawLabel.trim()) {
    return rawLabel.trim().replace(/^\w/, c => c.toUpperCase());
  }
  let s = id;
  s = s.replace(/^nea_/, '');
  s = s.replace(/_\d{8}$/, '');
  return s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function fmt(n: number | null | undefined): string {
  if (n == null) return 'N/A';
  if (Math.abs(n) >= 10_000)
    return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (Math.abs(n) >= 100) return n.toFixed(1);
  return n.toFixed(2);
}

function mapRaw(raw: RawRow, domain: string): ExtIndicatorRow {
  const yrRaw = typeof raw.year === 'string' ? parseInt(raw.year, 10) : raw.year;
  const yr = Number.isNaN(yrRaw) ? null : yrRaw;
  const rawVal = raw.value;
  const val = typeof rawVal === 'string' ? parseFloat(rawVal) : rawVal;
  return {
    indicator_id: raw.indicator_id ?? raw.indicator,
    indicator_label: raw.indicator || undefined,
    measure: raw.measure || undefined,
    domain,
    geography_id: raw.geo_code_long,
    race_group: raw.raceth_label
      ? normalizeRace(raw.raceth_label)
      : normalizeRace(raw.raceth),
    value:
      val == null || (typeof val === 'number' && Number.isNaN(val)) ? null : val,
    year: yr ?? 0,
    moe: null,
    rse: null,
    rse_flag: false,
    suppressed: raw.value === null,
    suppression_reason: raw.value === null ? 'suppressed' : null,
    quality_tier: 'T3',
    z_score: null,
    p_value: null,
    fdr_significant: false,
    geography_level: raw.geo_type,
    vintage_year: yr,
    cohens_d: null,
    index_of_disparity: null,
    hp2030_benchmark: null,
  };
}

/** UI-BUG-1: Pivot flat rows into Black vs White comparison rows.
 *  Groups by indicator_id + measure + year to fix BUG-R19 (per-measure pairing). */
export function pivotRows(rows: ExtIndicatorRow[]): PivotRow[] {
  // Build an index map — react-best-practices: js-index-map rule
  const groups = new Map<string, ExtIndicatorRow[]>();
  for (const row of rows) {
    const key = `${row.indicator_id}|||${row.measure ?? ''}|||${row.year}`;
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = [];
      groups.set(key, bucket);
    }
    bucket.push(row);
  }

  const result: PivotRow[] = [];
  for (const [, group] of groups) {
    const black = group.find(r => r.race_group === 'black');
    const white = group.find(r => r.race_group === 'white');
    if (!black && !white) continue;

    const ref = (black ?? white)!;
    const bVal = black?.suppressed ? null : (black?.value ?? null);
    const wVal = white?.suppressed ? null : (white?.value ?? null);

    let rateRatio: number | null = null;
    if (bVal != null && wVal != null && wVal !== 0) {
      rateRatio = bVal / wVal;
    }

    let gapTier: PivotRow['gapTier'] = null;
    if (rateRatio != null) {
      if (rateRatio > 2.0) gapTier = 'critical';
      else if (rateRatio >= 1.5) gapTier = 'moderate';
      else if (rateRatio >= 0.9) gapTier = 'low';
      else gapTier = 'inverse';
    }

    result.push({
      key: `${ref.indicator_id}|||${ref.measure ?? ''}|||${ref.year}`,
      indicator_id: ref.indicator_id,
      displayLabel: cleanLabel(ref.indicator_id, ref.indicator_label),
      domain: ref.domain,
      year: ref.year,
      measure: ref.measure ?? '',
      blackValue: bVal,
      whiteValue: wVal,
      blackSuppressed: black?.suppressed ?? false,
      whiteSuppressed: white?.suppressed ?? false,
      rateRatio,
      gapTier,
    });
  }
  return result;
}

/** UI-BUG-6: Export pivot rows to CSV and trigger browser download */
export function exportToCSV(rows: PivotRow[], geo: string): void {
  const headers = [
    'Indicator',
    'Domain',
    'Black Value',
    'White Value',
    'Rate Ratio',
    'Equity Gap Tier',
    'Year',
  ];
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = [
    headers.join(','),
    ...rows.map(r => [
      esc(r.displayLabel),
      esc(DOMAIN_LABELS[r.domain] ?? r.domain),
      r.blackSuppressed ? '"—"' : (r.blackValue ?? ''),
      r.whiteSuppressed ? '"—"' : (r.whiteValue ?? ''),
      r.rateRatio != null ? r.rateRatio.toFixed(3) : '',
      r.gapTier ?? '',
      r.year > 0 ? r.year : '',
    ].join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `equity-data-${geo || 'nebraska'}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ─── Sub-components ───────────────────────────────────────────────────────────

/** Color-coded badge: red >2.0×, yellow 1.5–2.0×, green <1.5× */
function EquityBadge({
  ratio,
  suppressed,
}: {
  ratio: number | null;
  suppressed?: boolean;
}) {
  if (suppressed) {
    return (
      <span
        style={{
          display: 'inline-block',
          padding: '0.125rem 0.5rem',
          borderRadius: '2px',
          backgroundColor: '#DFE1E2',
          color: '#565C65',
          fontSize: '0.75rem',
          fontWeight: 600,
        }}
      >
        —
      </span>
    );
  }
  if (ratio == null)
    return <span style={{ color: '#71767a', fontSize: '0.75rem' }}>N/A</span>;

  const { bg, fg, label } =
    ratio > 2.0
      ? { bg: '#D54309', fg: '#FFFFFF', label: `${ratio.toFixed(2)}× Critical` }
      : ratio >= 1.5
      ? { bg: '#FDB81E', fg: '#1b1b1b', label: `${ratio.toFixed(2)}× Moderate` }
      : ratio >= 0.9
      ? { bg: '#00A91C', fg: '#FFFFFF', label: `${ratio.toFixed(2)}× Low` }
      : { bg: '#1a4480', fg: '#FFFFFF', label: `${ratio.toFixed(2)}× Inverse` };

  return (
    <span
      style={{
        display: 'inline-block',
        padding: '0.125rem 0.5rem',
        borderRadius: '2px',
        backgroundColor: bg,
        color: fg,
        fontSize: '0.75rem',
        fontWeight: 600,
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </span>
  );
}

/** UI-BUG-5: USWDS shimmer skeleton for the results layout */
function ResultsSkeleton() {
  return (
    <>
      <style>{`
        @keyframes nea-skel-pulse {
          0%, 100% { opacity: 1 }
          50% { opacity: 0.4 }
        }
        .nea-skel {
          background: #DFE1E2;
          border-radius: 2px;
          animation: nea-skel-pulse 1.5s ease-in-out infinite;
        }
      `}</style>
      <section
        style={{ padding: '1.5rem', maxWidth: '1100px', margin: '0 auto' }}
        aria-label="Loading equity data"
        aria-busy="true"
      >
        <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem' }}>
          {[180, 160, 190].map((w, i) => (
            <div
              key={i}
              style={{
                border: '1px solid #DFE1E2',
                borderRadius: '4px',
                padding: '1rem 1.5rem',
                width: w,
              }}
            >
              <div className="nea-skel" style={{ height: 12, width: '60%', marginBottom: 8 }} />
              <div className="nea-skel" style={{ height: 32, width: '40%', marginBottom: 6 }} />
              <div className="nea-skel" style={{ height: 10, width: '70%' }} />
            </div>
          ))}
        </div>
        <div style={{ border: '1px solid #DFE1E2', borderRadius: '4px', overflow: 'hidden' }}>
          <div
            style={{
              backgroundColor: '#DFE1E2',
              padding: '0.625rem 1rem',
              display: 'grid',
              gridTemplateColumns: '3fr 1.5fr 1fr 1fr 1.2fr 1.5fr',
              gap: '1rem',
            }}
          >
            {[0.7, 0.5, 0.6, 0.6, 0.65, 0.7].map((w, i) => (
              <div key={i} className="nea-skel" style={{ height: 12, width: `${w * 100}%` }} />
            ))}
          </div>
          {[1, 2, 3, 4, 5].map(i => (
            <div
              key={i}
              style={{
                padding: '0.75rem 1rem',
                display: 'grid',
                gridTemplateColumns: '3fr 1.5fr 1fr 1fr 1.2fr 1.5fr',
                gap: '1rem',
                backgroundColor: i % 2 === 0 ? '#F9F9F9' : '#FFFFFF',
                borderBottom: '1px solid #DFE1E2',
              }}
            >
              {[0.8, 0.6, 0.55, 0.55, 0.6, 0.65].map((w, j) => (
                <div
                  key={j}
                  className="nea-skel"
                  style={{ height: 12, width: `${w * 100}%` }}
                />
              ))}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

/** UI-BUG-2: Interactive race group toggle tabs (USWDS button-group pattern) */
function RaceGroupSelector({
  available,
  active,
  onChange,
}: {
  available: string[];
  active: string[];
  onChange: (races: string[]) => void;
}) {
  const toggle = (race: string) => {
    if (active.includes(race)) {
      if (active.length > 1) onChange(active.filter(r => r !== race));
    } else {
      onChange([...active, race]);
    }
  };

  return (
    <div
      role="group"
      aria-label="Race group filter"
      style={{ display: 'flex', gap: '0.375rem', flexWrap: 'wrap', alignItems: 'center' }}
    >
      <span
        style={{
          fontSize: '0.8125rem',
          color: '#565C65',
          fontWeight: 600,
          paddingRight: '0.25rem',
        }}
      >
        Race groups:
      </span>
      {available.map(race => {
        const isActive = active.includes(race);
        const color = RACE_COLORS[race] ?? '#565C65';
        return (
          <button
            key={race}
            type="button"
            onClick={() => toggle(race)}
            aria-pressed={isActive}
            style={{
              padding: '0.25rem 0.75rem',
              border: `2px solid ${color}`,
              borderRadius: '2px',
              backgroundColor: isActive ? color : '#FFFFFF',
              color: isActive ? '#FFFFFF' : color,
              cursor: 'pointer',
              fontSize: '0.8125rem',
              fontWeight: 600,
              textTransform: 'capitalize',
              lineHeight: 1.4,
            }}
          >
            {race}
          </button>
        );
      })}
    </div>
  );
}

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  return (
    <span
      aria-hidden="true"
      style={{
        marginLeft: '0.25rem',
        color: active ? '#162E51' : '#A9AEB1',
        fontSize: '0.7rem',
      }}
    >
      {active ? (dir === 'asc' ? '▲' : '▼') : '⇅'}
    </span>
  );
}

/** UI-BUG-1: Pivot table — Black vs White side-by-side, sortable columns */
function ResultsTable({
  rows,
  sortKey,
  sortDir,
  onSort,
  searchText,
}: {
  rows: PivotRow[];
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (key: SortKey) => void;
  searchText: string;
}) {
  const thBase: CSSProperties = {
    padding: '0.625rem 1rem',
    textAlign: 'left',
    fontWeight: 600,
    fontSize: '0.8125rem',
    color: '#162E51',
    borderBottom: '2px solid #A9AEB1',
    backgroundColor: '#DFE1E2',
    cursor: 'pointer',
    userSelect: 'none',
    whiteSpace: 'nowrap',
  };
  const td: CSSProperties = { padding: '0.5rem 1rem', fontSize: '0.875rem' };
  const tdNum: CSSProperties = {
    ...td,
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
  };

  const visible = useMemo(() => {
    if (!searchText.trim()) return rows;
    const q = searchText.toLowerCase();
    return rows.filter(
      r =>
        r.displayLabel.toLowerCase().includes(q) ||
        (DOMAIN_LABELS[r.domain] ?? r.domain).toLowerCase().includes(q),
    );
  }, [rows, searchText]);

  const sorted = useMemo(() => {
    return [...visible].sort((a, b) => {
      let va: string | number | null, vb: string | number | null;
      switch (sortKey) {
        case 'displayLabel':
          va = a.displayLabel; vb = b.displayLabel; break;
        case 'domain':
          va = DOMAIN_LABELS[a.domain] ?? a.domain;
          vb = DOMAIN_LABELS[b.domain] ?? b.domain;
          break;
        case 'blackValue':
          va = a.blackValue; vb = b.blackValue; break;
        case 'whiteValue':
          va = a.whiteValue; vb = b.whiteValue; break;
        case 'rateRatio':
        default:
          va = a.rateRatio; vb = b.rateRatio; break;
      }
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      const cmp = va < vb ? -1 : va > vb ? 1 : 0;
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [visible, sortKey, sortDir]);

  const Th = ({
    k,
    label,
    align = 'left',
  }: {
    k: SortKey;
    label: string;
    align?: 'left' | 'right';
  }) => (
    <th
      style={{ ...thBase, textAlign: align }}
      onClick={() => onSort(k)}
      aria-sort={
        sortKey === k ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
      }
    >
      {label}
      <SortIcon active={sortKey === k} dir={sortDir} />
    </th>
  );

  if (sorted.length === 0) {
    return (
      <div
        style={{
          padding: '2rem',
          textAlign: 'center',
          color: '#565C65',
          border: '1px solid #DFE1E2',
          borderRadius: '4px',
        }}
      >
        No indicators match the current filter.
      </div>
    );
  }

  return (
    <div style={{ overflowX: 'auto', border: '1px solid #DFE1E2', borderRadius: '4px' }}>
      <table
        style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}
        aria-label="Equity indicators — Black vs White comparison"
      >
        <thead>
          <tr>
            <Th k="displayLabel" label="Indicator" />
            <Th k="domain" label="Domain" />
            <th style={{ ...thBase, textAlign: 'right' }}>
              <span style={{ color: '#1a4480' }}>Black</span> Value
            </th>
            <th style={{ ...thBase, textAlign: 'right' }}>
              <span style={{ color: '#71767a' }}>White</span> Value
            </th>
            <Th k="rateRatio" label="Rate Ratio" align="right" />
            <th style={thBase}>Equity Gap</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((row, i) => (
            <tr
              key={row.key}
              style={{
                backgroundColor: i % 2 === 0 ? '#FFFFFF' : '#F9F9F9',
                borderBottom: '1px solid #DFE1E2',
              }}
            >
              <td style={td}>
                <span style={{ fontWeight: 500 }}>{row.displayLabel}</span>
                {row.year > 0 && (
                  <span
                    style={{ display: 'block', fontSize: '0.75rem', color: '#71767A' }}
                  >
                    {row.year}
                  </span>
                )}
              </td>
              <td style={td}>
                <span
                  style={{
                    padding: '0.125rem 0.4rem',
                    borderRadius: '2px',
                    backgroundColor: '#E1F3F8',
                    color: '#005EA2',
                    fontSize: '0.75rem',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {DOMAIN_LABELS[row.domain] ?? row.domain}
                </span>
              </td>
              <td style={{ ...tdNum, color: '#1a4480', fontWeight: 600 }}>
                {row.blackSuppressed ? '—' : row.blackValue != null ? fmt(row.blackValue) : '—'}
              </td>
              <td style={{ ...tdNum, color: '#71767a' }}>
                {row.whiteSuppressed ? '—' : row.whiteValue != null ? fmt(row.whiteValue) : '—'}
              </td>
              <td style={tdNum}>
                {row.rateRatio != null ? row.rateRatio.toFixed(2) : '—'}
              </td>
              <td style={td}>
                <EquityBadge
                  ratio={row.rateRatio}
                  suppressed={row.blackSuppressed && row.whiteSuppressed}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div
        style={{
          padding: '0.375rem 1rem',
          fontSize: '0.75rem',
          color: '#565C65',
          backgroundColor: '#F0F0F0',
          borderTop: '1px solid #DFE1E2',
        }}
      >
        {sorted.length} of {rows.length} indicator{rows.length !== 1 ? 's' : ''}
      </div>
    </div>
  );
}

/** UI-BUG-7: Forest plot — rate ratios on log₂ scale with diamond markers */
function ForestPlot({ rows }: { rows: PivotRow[] }) {
  const plotRows = rows.filter(r => r.rateRatio != null).slice(0, 30);

  if (plotRows.length === 0) {
    return (
      <div
        style={{
          padding: '2rem',
          textAlign: 'center',
          color: '#565C65',
          border: '1px solid #DFE1E2',
          borderRadius: '4px',
        }}
      >
        Not enough data for forest plot (requires paired Black/White values).
      </div>
    );
  }

  const rowH = 34;
  const labelW = 220;
  const plotW = 360;
  const valueW = 70;
  const marginTop = 36;
  const marginBottom = 44;
  const svgW = labelW + plotW + valueW;
  const svgH = marginTop + plotRows.length * rowH + marginBottom;

  // Log₂ scale: 0.25 → 4.0
  const logMin = Math.log2(0.25);
  const logMax = Math.log2(4.0);
  const xScale = (ratio: number) => {
    const clamped = Math.max(0.25, Math.min(4.0, ratio));
    return labelW + ((Math.log2(clamped) - logMin) / (logMax - logMin)) * plotW;
  };
  const parityX = xScale(1.0);
  const ticks = [0.25, 0.5, 1.0, 2.0, 4.0];

  const tierColor = (tier: PivotRow['gapTier']) => {
    switch (tier) {
      case 'critical': return '#D54309';
      case 'moderate': return '#C05600';
      case 'low': return '#00A91C';
      case 'inverse': return '#1a4480';
      default: return '#565C65';
    }
  };

  return (
    <div
      style={{ overflowX: 'auto', border: '1px solid #DFE1E2', borderRadius: '4px', padding: '1rem' }}
    >
      <p style={{ fontSize: '0.8125rem', color: '#565C65', marginBottom: '0.5rem', marginTop: 0 }}>
        Rate ratio (Black ÷ White) on log₂ scale — dashed line = parity (1.0×).
        Right of line = Black worse outcome.
      </p>
      <svg
        width={svgW}
        height={svgH}
        style={{ fontFamily: "'Public Sans', sans-serif", display: 'block' }}
        aria-label="Forest plot of equity rate ratios"
        role="img"
      >
        {/* Grid tick lines */}
        {ticks.map(t => (
          <line
            key={t}
            x1={xScale(t)}
            y1={marginTop - 12}
            x2={xScale(t)}
            y2={marginTop + plotRows.length * rowH}
            stroke={t === 1.0 ? '#005EA2' : '#DFE1E2'}
            strokeWidth={t === 1.0 ? 1.5 : 1}
            strokeDasharray={t === 1.0 ? '4 2' : undefined}
          />
        ))}
        {/* Tick labels */}
        {ticks.map(t => (
          <text
            key={t}
            x={xScale(t)}
            y={marginTop + plotRows.length * rowH + 20}
            textAnchor="middle"
            fill="#565C65"
            fontSize={11}
          >
            {t}×
          </text>
        ))}
        {/* Axis title */}
        <text
          x={labelW + plotW / 2}
          y={svgH - 6}
          textAnchor="middle"
          fill="#565C65"
          fontSize={11}
        >
          Rate Ratio (Black ÷ White)
        </text>
        {/* Column headers */}
        <text
          x={labelW - 6}
          y={marginTop - 14}
          textAnchor="end"
          fill="#162E51"
          fontSize={11}
          fontWeight="600"
        >
          Indicator
        </text>
        <text
          x={svgW - 4}
          y={marginTop - 14}
          textAnchor="end"
          fill="#162E51"
          fontSize={11}
          fontWeight="600"
        >
          Ratio
        </text>

        {/* Data rows */}
        {plotRows.map((row, i) => {
          const y = marginTop + i * rowH + rowH / 2;
          const rx = xScale(row.rateRatio!);
          const color = tierColor(row.gapTier);
          const label =
            row.displayLabel.length > 28
              ? row.displayLabel.slice(0, 26) + '…'
              : row.displayLabel;

          return (
            <g key={row.key}>
              {/* Alternating row background */}
              <rect
                x={0}
                y={marginTop + i * rowH}
                width={svgW}
                height={rowH}
                fill={i % 2 === 0 ? '#FFFFFF' : '#F9F9F9'}
              />
              {/* Indicator label */}
              <text
                x={labelW - 8}
                y={y + 4}
                textAnchor="end"
                fill="#162E51"
                fontSize={11}
              >
                {label}
              </text>
              {/* Line from diamond to parity — 2px mark spec */}
              <line
                x1={Math.min(rx, parityX)}
                y1={y}
                x2={Math.max(rx, parityX)}
                y2={y}
                stroke={color}
                strokeWidth={2}
                opacity={0.4}
              />
              {/* Diamond marker — 14px wide (≥8px mark spec) */}
              <path
                d={`M ${rx} ${y - 7} L ${rx + 7} ${y} L ${rx} ${y + 7} L ${rx - 7} ${y} Z`}
                fill={color}
              />
              {/* Value label */}
              <text
                x={svgW - 4}
                y={y + 4}
                textAnchor="end"
                fill={color}
                fontSize={11}
                fontWeight="600"
              >
                {row.rateRatio!.toFixed(2)}×
              </text>
            </g>
          );
        })}
      </svg>
      {rows.filter(r => r.rateRatio != null).length > 30 && (
        <p style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.5rem', marginBottom: 0 }}>
          Showing top 30. Use domain filter to narrow results.
        </p>
      )}
    </div>
  );
}

/** UI-BUG-3: Right-panel top 5 worst gaps, dynamically ranked by rate_ratio */
function TopGapsPanel({ pivotRows: pRows }: { pivotRows: PivotRow[] }) {
  const top5 = useMemo(
    () =>
      [...pRows]
        .filter(r => r.rateRatio != null && r.rateRatio > 1.0)
        .sort((a, b) => (b.rateRatio ?? 0) - (a.rateRatio ?? 0))
        .slice(0, 5),
    [pRows],
  );

  if (top5.length === 0) return null;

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
          <div
            style={{ fontWeight: 600, fontSize: '0.8125rem', color: '#162E51', marginBottom: '0.25rem' }}
          >
            {i + 1}. {row.displayLabel}
          </div>
          <div
            style={{ display: 'flex', gap: '0.5rem', fontSize: '0.75rem', flexWrap: 'wrap', marginBottom: '0.25rem' }}
          >
            <span style={{ color: '#1a4480', fontWeight: 600 }}>
              Black:{' '}
              {row.blackSuppressed
                ? '—'
                : row.blackValue != null
                ? fmt(row.blackValue)
                : '—'}
            </span>
            <span style={{ color: '#71767a' }}>
              White:{' '}
              {row.whiteSuppressed
                ? '—'
                : row.whiteValue != null
                ? fmt(row.whiteValue)
                : '—'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <EquityBadge ratio={row.rateRatio} />
            <span style={{ fontSize: '0.75rem', color: '#565C65' }}>
              {DOMAIN_LABELS[row.domain] ?? row.domain}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────

interface Props {
  geo: string;
  /** Multiple geography IDs for city-level searches (e.g. all Omaha ZCTAs) */
  geos?: string[];
  races: string[];
  domains: string[];
  geoType: string;
}

export default function ResultsClient({
  geo,
  geos,
  races,
  domains: domainFilter,
  geoType,
}: Props) {
  const domainKey = domainFilter.join(',');

  const [allGeoRows, setAllGeoRows] = useState<ExtIndicatorRow[]>([]);
  const [loading, setLoading] = useState(!!geo);
  const [activeDomain, setActiveDomain] = useState<string>(
    domainFilter.length === 1 ? domainFilter[0] : 'all',
  );

  // UI-BUG-2: interactive race selector — initialized from URL param, toggleable
  const [activeRaces, setActiveRaces] = useState<string[]>(() =>
    races.map(r => RACE_ALIASES[r] ?? r),
  );

  const [sortKey, setSortKey] = useState<SortKey>('rateRatio');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [searchText, setSearchText] = useState('');

  useEffect(() => {
    if (!geo) {
      setAllGeoRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const filesToFetch =
      domainFilter.length > 0
        ? ALL_DATA_FILES.filter(f => domainFilter.includes(f.domain))
        : ALL_DATA_FILES.filter(f => f.domain !== 'demographics');

    // react-best-practices: Promise.all — no sequential waterfall
    // Support city searches: geos = set of ZCTA/county IDs for one city
    const geoSet = geos && geos.length > 0 ? new Set(geos) : null;
    Promise.all(
      filesToFetch.map(entry =>
        fetch(entry.url)
          .then(r => r.json() as Promise<RawRow[]>)
          .then(data =>
            data
              .filter(r => geoSet ? geoSet.has(r.geo_code_long) : r.geo_code_long === geo)
              .map(r =>
                mapRaw(r, entry.domainFn ? entry.domainFn(r) : entry.domain),
              ),
          )
          .catch(() => [] as ExtIndicatorRow[]),
      ),
    ).then(results => {
      setAllGeoRows(results.flat());
      setLoading(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo, geos?.join(','), domainKey]);

  // BUG-R2: translate URL geoType slugs to data geography_level values
  const normalizedGeoType = geoType ? (GEO_TYPE_MAP[geoType] ?? geoType) : '';

  const rows = useMemo(
    () =>
      allGeoRows.filter(r => {
        const domainOk =
          domainFilter.length === 0 || domainFilter.includes(r.domain);
        const geoTypeOk =
          !normalizedGeoType || r.geography_level === normalizedGeoType;
        return domainOk && geoTypeOk;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allGeoRows, domainKey, normalizedGeoType],
  );

  const gapScore = useMemo(() => computeEquityGapScoreFromRows(allGeoRows), [allGeoRows]);

  const availableRaces = useMemo(() => {
    const seen = new Set<string>();
    for (const r of rows) seen.add(r.race_group);
    return [...seen].sort();
  }, [rows]);

  // Pivot all rows into Black vs White comparison
  const pivotedAll = useMemo(() => pivotRows(rows), [rows]);

  const availableDomains = useMemo(() => {
    const seen = new Set<string>();
    for (const r of pivotedAll) seen.add(r.domain);
    return [...seen].sort();
  }, [pivotedAll]);

  // Domain tab filter applied to pivoted rows
  const pivotFiltered = useMemo(
    () =>
      activeDomain === 'all'
        ? pivotedAll
        : pivotedAll.filter(r => r.domain === activeDomain),
    [pivotedAll, activeDomain],
  );

  const handleSort = useCallback(
    (key: SortKey) => {
      if (key === sortKey) {
        setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortKey(key);
        setSortDir('desc');
      }
    },
    [sortKey],
  );

  if (loading) return <ResultsSkeleton />;

  if (rows.length === 0) {
    return (
      <section style={{ padding: '2rem 1.5rem', maxWidth: '900px', margin: '0 auto' }}>
        <div
          style={{
            border: '1px solid #DFE1E2',
            borderRadius: '4px',
            padding: '2rem',
            textAlign: 'center',
            backgroundColor: '#F0F0F0',
          }}
        >
          <p style={{ fontSize: '1.125rem', marginBottom: '0.5rem', fontWeight: 600 }}>
            No data found{geo ? ` for ${geo}` : ''}.
          </p>
          <p style={{ color: '#565C65', marginBottom: '1rem' }}>
            No data found for this location. Return to search and try a different
            county or city.
          </p>
          <a
            href="/search"
            style={{
              color: '#005EA2',
              textDecoration: 'underline',
              display: 'inline-block',
            }}
          >
            Return to search
          </a>
        </div>
      </section>
    );
  }

  // ── Summary card computed values ──
  const gapAbs = Math.abs(gapScore);
  const gapColor =
    gapAbs > 25 ? (gapScore > 0 ? '#00A91C' : '#D54309') : '#FDB81E';
  const gapLabel =
    gapScore > 25
      ? 'Black outcomes exceed White'
      : gapScore < -25
      ? 'Significant disparity detected'
      : 'Near parity';
  const criticalCount = pivotedAll.filter(r => r.gapTier === 'critical').length;

  const cardSt: CSSProperties = {
    border: '1px solid #DFE1E2',
    borderRadius: '4px',
    padding: '1rem 1.5rem',
    backgroundColor: '#FFFFFF',
    minWidth: '150px',
  };
  const cardLblSt: CSSProperties = {
    fontSize: '0.75rem',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    color: '#565C65',
    marginBottom: '0.25rem',
  };
  const bigNum: CSSProperties = { fontSize: '2rem', fontWeight: 700, lineHeight: 1.1 };
  const tabBtn = (active: boolean): CSSProperties => ({
    padding: '0.375rem 0.875rem',
    border: '1px solid #005EA2',
    borderRadius: '2px',
    backgroundColor: active ? '#005EA2' : '#FFFFFF',
    color: active ? '#FFFFFF' : '#005EA2',
    cursor: 'pointer',
    fontSize: '0.875rem',
    fontWeight: active ? 700 : 400,
  });

  return (
    <section style={{ padding: '1.5rem', maxWidth: '1100px', margin: '0 auto' }}>
      {/* ── Summary cards ── */}
      <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
        <div style={cardSt}>
          <div style={cardLblSt}>Equity Gap Score</div>
          <div style={{ ...bigNum, color: gapColor }}>{gapScore}</div>
          <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
            {gapLabel}
          </div>
        </div>
        <div style={cardSt}>
          <div style={cardLblSt}>Indicators</div>
          <div style={{ ...bigNum, color: '#162E51' }}>
            {pivotedAll.length.toLocaleString()}
          </div>
          <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
            {availableDomains.length} domain{availableDomains.length !== 1 ? 's' : ''}
          </div>
        </div>
        <div style={cardSt}>
          <div style={cardLblSt}>Critical Gaps</div>
          <div style={{ ...bigNum, color: '#D54309' }}>{criticalCount}</div>
          <div style={{ fontSize: '0.75rem', color: '#565C65', marginTop: '0.25rem' }}>
            Rate ratio &gt; 2.0×
          </div>
        </div>
      </div>

      {/* ── Race group selector + toolbar ── */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '0.75rem',
          marginBottom: '1rem',
        }}
      >
        <RaceGroupSelector
          available={availableRaces}
          active={activeRaces}
          onChange={setActiveRaces}
        />
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {/* UI-BUG-7: Forest plot toggle */}
          <button
            type="button"
            onClick={() => setViewMode(v => (v === 'table' ? 'forest' : 'table'))}
            aria-pressed={viewMode === 'forest'}
            style={{
              padding: '0.375rem 0.875rem',
              border: '1px solid #005EA2',
              borderRadius: '2px',
              backgroundColor: viewMode === 'forest' ? '#005EA2' : '#FFFFFF',
              color: viewMode === 'forest' ? '#FFFFFF' : '#005EA2',
              cursor: 'pointer',
              fontSize: '0.8125rem',
              fontWeight: 600,
            }}
          >
            {viewMode === 'table' ? 'Forest Plot' : 'Table View'}
          </button>
          {/* UI-BUG-6: Download CSV */}
          <button
            type="button"
            onClick={() => exportToCSV(pivotFiltered, geo)}
            style={{
              padding: '0.375rem 0.875rem',
              border: '1px solid #005EA2',
              borderRadius: '2px',
              backgroundColor: '#FFFFFF',
              color: '#005EA2',
              cursor: 'pointer',
              fontSize: '0.8125rem',
              fontWeight: 600,
            }}
          >
            Download CSV
          </button>
        </div>
      </div>

      {/* ── Domain filter tabs ── */}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <button type="button" onClick={() => setActiveDomain('all')} style={tabBtn(activeDomain === 'all')}>
          All Domains
        </button>
        {availableDomains.map(d => (
          <button
            key={d}
            type="button"
            onClick={() => setActiveDomain(d)}
            style={tabBtn(activeDomain === d)}
          >
            {DOMAIN_LABELS[d] ?? d}
          </button>
        ))}
      </div>

      {/* ── Indicator text search ── */}
      <div style={{ marginBottom: '1rem' }}>
        <input
          type="search"
          placeholder="Search indicators…"
          value={searchText}
          onChange={e => setSearchText(e.target.value)}
          aria-label="Search indicators by name or domain"
          style={{
            width: '100%',
            maxWidth: '360px',
            padding: '0.375rem 0.75rem',
            border: '1px solid #A9AEB1',
            borderRadius: '2px',
            fontSize: '0.875rem',
          }}
        />
      </div>

      {/* ── Main content: table/forest + right panel ── */}
      <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {/* Left: table or forest plot */}
        <div style={{ flex: '1 1 580px', minWidth: 0 }}>
          {viewMode === 'table' ? (
            <ResultsTable
              rows={pivotFiltered}
              sortKey={sortKey}
              sortDir={sortDir}
              onSort={handleSort}
              searchText={searchText}
            />
          ) : (
            <ForestPlot rows={pivotFiltered} />
          )}
        </div>

        {/* Right: Top 5 worst gaps */}
        <div style={{ flex: '0 0 260px', minWidth: '220px' }}>
          <TopGapsPanel pivotRows={pivotedAll} />
        </div>
      </div>
    </section>
  );
}
