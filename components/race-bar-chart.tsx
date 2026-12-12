'use client';

import { useState, useEffect } from 'react';
import { RACE_COLORS } from '@/lib/types';

const DEFAULT_INDICATOR_ID = 'acs5_2022.poverty_rate';

interface RawRow {
  indicator_id: string;
  domain: string;
  race_group: string;
  value: number | null;
}

function formatLabel(id: string): string {
  const part = id.includes('.') ? id.split('.').slice(1).join(' ') : id;
  return part.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function RaceBarChart({ indicatorId }: { indicatorId?: string }) {
  const [rows, setRows] = useState<RawRow[]>([]);

  useEffect(() => {
    fetch('/data/canonical_extended_allrace.json')
      .then(r => r.json())
      .then((data: RawRow[]) => setRows(data))
      .catch(() => null);
  }, []);

  const id = indicatorId ?? DEFAULT_INDICATOR_ID;
  const slice = rows.filter((r) => r.indicator_id === id);

  if (!slice.length) {
    if (rows.length === 0) return null;
    const fallback = rows[0]?.indicator_id ?? '';
    const fallbackSlice = rows.filter(r => r.indicator_id === fallback);
    if (!fallbackSlice.length) return null;
    return <RaceBarContent slice={fallbackSlice} id={fallback} />;
  }

  return <RaceBarContent slice={slice} id={id} />;
}

function RaceBarContent({ slice, id }: { slice: RawRow[]; id: string }) {
  const domain = slice[0]?.domain ?? '';
  const maxVal = Math.max(...slice.map((r) => r.value ?? 0));
  const W = 480, H = slice.length * 36 + 40;
  const barMaxW = 280;

  return (
    <div className="race-bar-chart">
      <p style={{ fontSize: '0.8rem', color: '#3d4551', marginBottom: '0.5rem' }}>
        {domain.charAt(0).toUpperCase() + domain.slice(1)} · {formatLabel(id)} · Nebraska
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} aria-label={`Bar chart for ${id}`}>
        {slice.map((row, i) => {
          const barW = maxVal > 0 ? ((row.value ?? 0) / maxVal) * barMaxW : 0;
          const y = 20 + i * 36;
          const color = RACE_COLORS[row.race_group] ?? '#005EA2';
          return (
            <g key={row.race_group}>
              <text x={0} y={y + 14} fontSize={12} fill="#1b1b1b" fontFamily="Public Sans, sans-serif">
                {row.race_group}
              </text>
              <rect x={130} y={y} width={barW} height={22} rx={3} fill={color} opacity={0.85} />
              <text x={130 + barW + 6} y={y + 14} fontSize={11} fill="#3d4551" fontFamily="Public Sans, sans-serif">
                {row.value != null ? row.value.toLocaleString() : ''}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
