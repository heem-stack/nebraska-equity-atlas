'use client';

/**
 * RaceComparisonChart
 * Grouped bar chart comparing all 7 race groups for a single indicator.
 *
 * Form: grouped vertical bars — job is MAGNITUDE × IDENTITY (compare values
 * across categories). Vertical because all 7 groups have short labels.
 * Color: categorical, fixed order from RACE_COLORS (never cycled).
 * Marks: 4px-radius data-end corners, 2px gap between adjacent bars,
 *        hover tooltip with exact values.
 */

import { useState, useId } from 'react';
import { RACE_COLORS } from '@/lib/types';
import { TWO_OR_MORE_RACES_LABEL } from '@/lib/race-label-constants';

const RACE_LABELS: Record<string, string> = {
  ne_state_avg: 'NE State Avg',
  black: 'Black',
  white: 'White',
  hispanic: 'Hispanic',
  asian: 'Asian',
  aian: 'AIAN',
  nhpi: 'NHPI',
  multiracial: TWO_OR_MORE_RACES_LABEL,
};

const RACE_ORDER = ['ne_state_avg', 'black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];

export interface RaceValue {
  race: string;
  value: number | null;
  moe?: number | null;
}

interface Props {
  values: RaceValue[];
  indicatorLabel: string;
  unit?: string;
  /** SVG width (default 560) */
  width?: number;
  /** SVG height (default 300) */
  height?: number;
}

const SVG_W = 560;
const SVG_H = 300;
const PAD_LEFT = 50;
const PAD_RIGHT = 16;
const PAD_TOP = 36;
const PAD_BOT = 60;

export default function RaceComparisonChart({
  values,
  indicatorLabel,
  unit = '',
  width = SVG_W,
  height = SVG_H,
}: Props) {
  const [tooltip, setTooltip] = useState<{ x: number; y: number; race: string; value: number } | null>(null);
  const clipId = useId();

  const ordered = RACE_ORDER
    .map((r) => values.find((v) => v.race === r) ?? { race: r, value: null })
    .filter((v) => v.value != null) as Array<{ race: string; value: number; moe?: number | null }>;

  if (!ordered.length) {
    return <div style={{ color: '#71767a', fontSize: 13 }}>No race-disaggregated data available.</div>;
  }

  const maxVal = Math.max(...ordered.map((v) => v.value)) * 1.1 || 1;
  const plotW = width - PAD_LEFT - PAD_RIGHT;
  const plotH = height - PAD_TOP - PAD_BOT;
  const barW = Math.min(44, (plotW / ordered.length) - 4);
  const spacing = plotW / ordered.length;

  const yTicks = 5;
  const tickStep = maxVal / yTicks;

  return (
    <div
      style={{ position: 'relative', width: '100%', maxWidth: width, fontFamily: 'inherit' }}
      role="img"
      aria-label={`Bar chart: ${indicatorLabel} by race group`}
    >
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ display: 'block', overflow: 'visible' }}>
        <defs>
          <clipPath id={clipId}>
            <rect x={PAD_LEFT} y={PAD_TOP} width={plotW} height={plotH} />
          </clipPath>
        </defs>

        {/* Title */}
        <text x={width / 2} y={16} textAnchor="middle" fontSize={12} fontWeight={700} fill="#1b1b1b">
          {indicatorLabel}
        </text>

        {/* Y-axis grid + ticks */}
        {Array.from({ length: yTicks + 1 }, (_, i) => {
          const val = i * tickStep;
          const y = PAD_TOP + plotH - (val / maxVal) * plotH;
          return (
            <g key={i}>
              <line x1={PAD_LEFT} y1={y} x2={PAD_LEFT + plotW} y2={y} stroke="#dfe1e2" strokeWidth={1} />
              <text x={PAD_LEFT - 4} y={y + 4} textAnchor="end" fontSize={9} fill="#71767a">
                {val.toFixed(val < 1 ? 2 : 0)}
              </text>
            </g>
          );
        })}

        {/* Baseline */}
        <line x1={PAD_LEFT} y1={PAD_TOP + plotH} x2={PAD_LEFT + plotW} y2={PAD_TOP + plotH} stroke="#71767a" strokeWidth={1} />

        {/* Bars */}
        {ordered.map((item, i) => {
          const cx = PAD_LEFT + i * spacing + spacing / 2;
          const barH = Math.max(2, (item.value / maxVal) * plotH);
          const x = cx - barW / 2;
          const y = PAD_TOP + plotH - barH;
          const color = RACE_COLORS[item.race] ?? '#71767a';

          return (
            <g key={item.race}
               onMouseEnter={(e) => setTooltip({ x: e.clientX, y: e.clientY, race: item.race, value: item.value })}
               onMouseLeave={() => setTooltip(null)}
               style={{ cursor: 'default' }}>
              <rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx={4}
                ry={0}
                fill={color}
                opacity={item.race === 'ne_state_avg' ? 0.55 : 0.88}
                clipPath={`url(#${clipId})`}
                style={{ borderTopLeftRadius: 4, borderTopRightRadius: 4 }}
              />
              {item.race === 'ne_state_avg' && (
                <rect
                  x={x} y={y} width={barW} height={barH}
                  rx={4} ry={0}
                  fill="none" stroke={color} strokeWidth={1.5} strokeDasharray="4 2"
                  clipPath={`url(#${clipId})`}
                />
              )}
              {/* MOE whisker */}
              {item.moe != null && item.moe > 0 && (() => {
                const whiskerH = (item.moe / maxVal) * plotH;
                return (
                  <line
                    x1={cx} y1={y - whiskerH}
                    x2={cx} y2={y + whiskerH}
                    stroke={color} strokeWidth={2} opacity={0.5}
                  />
                );
              })()}
              {/* X label */}
              <text x={cx} y={PAD_TOP + plotH + 14} textAnchor="middle" fontSize={9} fill="#1b1b1b">
                {RACE_LABELS[item.race] ?? item.race}
              </text>
              {/* Hit target */}
              <rect x={x - 4} y={PAD_TOP} width={barW + 8} height={plotH} fill="transparent" />
            </g>
          );
        })}

        {/* Y-axis unit label */}
        {unit && (
          <text
            x={PAD_LEFT - 36}
            y={PAD_TOP + plotH / 2}
            textAnchor="middle"
            fontSize={9}
            fill="#71767a"
            transform={`rotate(-90, ${PAD_LEFT - 36}, ${PAD_TOP + plotH / 2})`}
          >
            {unit}
          </text>
        )}
      </svg>

      {/* Tooltip */}
      {tooltip && (
        <div
          role="tooltip"
          style={{
            position: 'fixed',
            left: tooltip.x + 12,
            top: tooltip.y - 8,
            background: 'white',
            border: '1px solid #c9d2dc',
            borderRadius: 4,
            padding: '6px 10px',
            fontSize: 12,
            pointerEvents: 'none',
            zIndex: 999,
            boxShadow: '0 2px 8px rgba(0,0,0,.12)',
          }}
        >
          <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: RACE_COLORS[tooltip.race] ?? '#71767a', marginRight: 5 }} />
          <strong>{RACE_LABELS[tooltip.race] ?? tooltip.race}</strong>
          <div>{tooltip.value.toFixed(2)}{unit ? ` ${unit}` : ''}</div>
        </div>
      )}

      {/* Legend */}
      <div
        role="list"
        aria-label="Race group legend"
        style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.25rem', fontSize: 11 }}
      >
        {ordered.map((item) => (
          <span key={item.race} role="listitem" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span
              aria-hidden="true"
              style={{
                display: 'inline-block',
                width: 10,
                height: 10,
                borderRadius: 2,
                background: RACE_COLORS[item.race] ?? '#71767a',
              }}
            />
            {RACE_LABELS[item.race] ?? item.race}
          </span>
        ))}
      </div>
    </div>
  );
}
