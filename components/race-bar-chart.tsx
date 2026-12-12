'use client';

import { useState, useEffect } from 'react';
import { RACE_COLORS } from '@/lib/types';

const DEFAULT_INDICATOR_ID = 'acs5_2022.poverty_rate';
const HOME_INDICATOR_ID = 'acs5_2022.homeownership_rate';

const RACE_ORDER = ['ne_state_avg', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];

const RACE_LABELS: Record<string, string> = {
  ne_state_avg: 'NE State Avg',
  white: 'White', black: 'Black', hispanic: 'Hispanic',
  asian: 'Asian', aian: 'AIAN', nhpi: 'NHPI', multiracial: 'Multiracial',
};

function toSlug(raceth: string): string {
  if (raceth === 'total' || raceth === '00') return 'ne_state_avg';
  if (raceth === 'multi') return 'multiracial';
  return raceth;
}

interface RawRow {
  indicator_id: string;
  domain: string;
  raceth_label: string;
  raceth: string;
  value: number | null;
}

interface AggRow {
  raceth_label: string;
  raceth: string;
  domain: string;
  value: number | null;
}

function aggregate(rows: RawRow[], indicatorId: string): AggRow[] {
  const filtered = rows.filter(r => r.indicator_id === indicatorId);
  const grouped = new Map<string, { label: string; raceth: string; domain: string; values: number[] }>();
  for (const row of filtered) {
    const slug = toSlug(row.raceth);
    if (!grouped.has(slug)) grouped.set(slug, { label: RACE_LABELS[slug] ?? row.raceth_label, raceth: slug, domain: row.domain, values: [] });
    if (row.value != null) grouped.get(slug)!.values.push(row.value);
  }
  const result = [...grouped.values()].map(g => ({
    raceth_label: g.label,
    raceth: g.raceth,
    domain: g.domain,
    value: g.values.length > 0 ? g.values.reduce((a, b) => a + b, 0) / g.values.length : null,
  }));
  return result.sort((a, b) => {
    const ia = RACE_ORDER.indexOf(a.raceth);
    const ib = RACE_ORDER.indexOf(b.raceth);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

function formatLabel(id: string): string {
  const part = id.includes('.') ? id.split('.').slice(1).join(' ') : id;
  return part.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function RaceBarChart({ indicatorId }: { indicatorId?: string }) {
  const [rows, setRows] = useState<RawRow[]>([]);

  useEffect(() => {
    fetch('/data/geo_indicators_county_allrace.json')
      .then(r => r.json())
      .then((data: RawRow[]) => setRows(data))
      .catch(() => null);
  }, []);

  if (rows.length === 0) return null;

  const id = indicatorId ?? DEFAULT_INDICATOR_ID;
  const povSlice = aggregate(rows, id);
  const homeSlice = aggregate(rows, HOME_INDICATOR_ID);

  if (!povSlice.length && !homeSlice.length) return null;

  return (
    <>
      {povSlice.length > 0 && <RaceBarContent slice={povSlice} id={id} />}
      {homeSlice.length > 0 && id !== HOME_INDICATOR_ID && (
        <RaceBarContent slice={homeSlice} id={HOME_INDICATOR_ID} />
      )}
    </>
  );
}

function RaceBarContent({ slice, id }: { slice: AggRow[]; id: string }) {
  const domain = slice[0]?.domain ?? '';
  const maxVal = Math.max(...slice.map((r) => r.value ?? 0));
  const W = 480, H = slice.length * 36 + 40;
  const barMaxW = 280;

  return (
    <div className="race-bar-chart">
      <p style={{ fontSize: '0.8rem', color: '#3d4551', marginBottom: '0.5rem' }}>
        {domain.charAt(0).toUpperCase() + domain.slice(1)} · {formatLabel(id)} · Nebraska (county avg)
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} aria-label={`Bar chart for ${id}`}>
        {slice.map((row, i) => {
          const barW = maxVal > 0 ? ((row.value ?? 0) / maxVal) * barMaxW : 0;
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
                {row.value != null ? row.value.toFixed(1) : ''}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
