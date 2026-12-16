'use client';

import { useState, useEffect } from 'react';
import { RACE_COLORS } from '@/lib/types';
import { unitSymbol } from '@/lib/canonical/units';
import SuppressedNote from '@/components/suppressed-note';

const RACE_ORDER = ['ne_state_avg', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];

const RACE_LABELS: Record<string, string> = {
  ne_state_avg: 'NE State Avg',
  white: 'White', black: 'Black', hispanic: 'Hispanic',
  asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: 'Multiracial',
};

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
  rates_by_race?: Record<string, RaceEntry>;
  vintage?: string;
}

interface HomeStatsData {
  headline_indicators?: HeadlineIndicator[];
}

export default function RaceBarChart({ indicatorId }: { indicatorId?: string }) {
  const [indicators, setIndicators] = useState<HeadlineIndicator[]>([]);

  useEffect(() => {
    fetch('/data/home_stats.json?v=20261212')
      .then(r => r.json())
      .then((data: HomeStatsData) => setIndicators(data.headline_indicators ?? []))
      .catch(() => null);
  }, []);

  if (indicators.length === 0) return null;

  // Show poverty rate and homeownership rate by default
  const toShow = indicators.filter(ind =>
    ind.label.toLowerCase().includes('poverty') ||
    ind.label.toLowerCase().includes('homeownership')
  ).slice(0, 2);

  if (toShow.length === 0) return null;

  return (
    <>
      {toShow.map(ind => (
        <RaceBarContent key={ind.indicator_id} indicator={ind} />
      ))}
    </>
  );
}

function RaceBarContent({ indicator }: { indicator: HeadlineIndicator }) {
  const { rates_by_race, label, domain, unit } = indicator;
  if (!rates_by_race) return null;

  const allEntries = RACE_ORDER.map(k => ({
    raceth: k,
    raceth_label: rates_by_race[k]?.label ?? RACE_LABELS[k] ?? k,
    value: rates_by_race[k]?.rate ?? null,
    // A race group present in the data but with a null rate is suppressed (small sample),
    // distinct from a group absent from rates_by_race entirely (not collected for this
    // indicator) — only the latter is silently omitted from the chart.
    present: k in rates_by_race,
  }));
  const entries = allEntries.filter(e => e.value != null);
  const suppressedCount = allEntries.filter(e => e.present && e.value == null).length;

  if (!entries.length) return null;

  const { suffix } = unitSymbol(unit);
  const maxVal = Math.max(...entries.map(e => e.value!));
  const W = 480, H = entries.length * 36 + 40;
  const barMaxW = 280;

  return (
    <div className="race-bar-chart">
      <p style={{ fontSize: '0.8rem', color: '#3d4551', marginBottom: '0.5rem' }}>
        {domain.charAt(0).toUpperCase() + domain.slice(1)} · {label} · Nebraska (statewide)
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} aria-label={`Bar chart for ${label}`}>
        {entries.map((row, i) => {
          const barW = maxVal > 0 ? (row.value! / maxVal) * barMaxW : 0;
          const y = 20 + i * 36;
          const color = RACE_COLORS[row.raceth] ?? '#005EA2';
          const isRef = row.raceth === 'ne_state_avg';
          return (
            <g key={row.raceth}>
              <text x={0} y={y + 14} fontSize={12} fill="#1b1b1b" fontFamily="Public Sans, sans-serif">
                {row.raceth_label}
              </text>
              <rect x={130} y={y} width={barW} height={22} rx={3} fill={color} opacity={isRef ? 0.55 : 0.85} />
              {isRef && <rect x={130} y={y} width={barW} height={22} rx={3} fill="none" stroke={color} strokeWidth={1.5} strokeDasharray="4 2" />}
              <text x={130 + barW + 6} y={y + 14} fontSize={11} fill="#3d4551" fontFamily="Public Sans, sans-serif">
                {row.value != null ? `${row.value.toFixed(1)}${suffix}` : ''}
              </text>
            </g>
          );
        })}
      </svg>
      {suppressedCount > 0 && (
        <p style={{ marginTop: '0.25rem' }}>
          <SuppressedNote />
          {' '}— {suppressedCount} group{suppressedCount !== 1 ? 's' : ''} not shown.
        </p>
      )}
    </div>
  );
}
