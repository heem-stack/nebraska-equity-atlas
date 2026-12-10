'use client';

/**
 * EquityIndexBarChart
 * Horizontal bar chart ranking indicators by their parity score (0-100).
 * Lower scores = greater disparity (shown left of center).
 *
 * Form choice: horizontal bar — the job is MAGNITUDE comparison across many
 * categorical items. Horizontal layout accommodates long indicator labels.
 * Color: single sequential hue (blue, light→dark for high→low parity).
 * Marks: 4px-radius data-end corners, recessive grid, hover tooltip.
 */

import { useState, useId } from 'react';
import type { RankedIndicator } from '@/lib/equity-index';

interface Props {
  indicators: RankedIndicator[];
  /** Maximum number of bars to show (default 20) */
  maxItems?: number;
  /** Chart height in px (default 500) */
  height?: number;
}

const W = 640;
const LEFT_LABEL = 180;  // px reserved for indicator labels
const RIGHT_AXIS = 40;   // px for axis labels
const BAR_H = 18;        // bar height
const BAR_GAP = 8;       // gap between bars

/** Sequential blue: low parity → dark, high parity → light */
function barColor(score: number): string {
  if (score < 40) return '#d54309'; // high disparity → red-orange
  if (score < 60) return '#ffbe2e'; // moderate → gold
  if (score < 80) return '#73b3e7'; // slight → light blue
  return '#1a4480';                 // near parity → navy
}

function shortenLabel(label: string, max = 28): string {
  const s = label.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

export default function EquityIndexBarChart({ indicators, maxItems = 20, height }: Props) {
  const [tooltip, setTooltip] = useState<{ x: number; y: number; item: RankedIndicator } | null>(null);
  const clipId = useId();

  const items = indicators.slice(0, maxItems);
  const chartH = items.length * (BAR_H + BAR_GAP) + 20;
  const svgH = height ?? chartH + 60;
  const plotW = W - LEFT_LABEL - RIGHT_AXIS;

  return (
    <div style={{ position: 'relative', width: '100%', maxWidth: W, fontFamily: 'inherit' }}
         role="img"
         aria-label="Equity parity score bar chart — lower score means greater disparity">
      <svg
        viewBox={`0 0 ${W} ${svgH}`}
        width="100%"
        style={{ overflow: 'visible', display: 'block' }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={LEFT_LABEL} y={0} width={plotW} height={svgH} />
          </clipPath>
        </defs>

        {/* Y-axis label */}
        <text x={W / 2} y={16} textAnchor="middle" fontSize={11} fill="#71767a">
          Parity Score (0 = maximum disparity · 100 = full parity)
        </text>

        {/* Grid lines */}
        {[0, 25, 50, 75, 100].map((tick) => {
          const x = LEFT_LABEL + (tick / 100) * plotW;
          return (
            <g key={tick}>
              <line x1={x} y1={28} x2={x} y2={svgH - 20} stroke="#dfe1e2" strokeWidth={1} />
              <text x={x} y={svgH - 6} textAnchor="middle" fontSize={9} fill="#71767a">{tick}</text>
            </g>
          );
        })}

        {/* Bars */}
        {items.map((item, i) => {
          const y = 28 + i * (BAR_H + BAR_GAP);
          const barW = Math.max(2, (item.parityScore / 100) * plotW);
          const color = barColor(item.parityScore);
          return (
            <g key={item.indicator_id}
               onMouseEnter={(e) => setTooltip({ x: e.clientX, y: e.clientY, item })}
               onMouseLeave={() => setTooltip(null)}
               style={{ cursor: 'default' }}>
              {/* Label */}
              <text
                x={LEFT_LABEL - 6}
                y={y + BAR_H / 2 + 4}
                textAnchor="end"
                fontSize={10}
                fill="#1b1b1b"
              >
                {shortenLabel(item.label)}
              </text>
              {/* Bar */}
              <rect
                x={LEFT_LABEL}
                y={y}
                width={barW}
                height={BAR_H}
                rx={item.parityScore > 2 ? 4 : 1}
                fill={color}
                opacity={0.9}
                clipPath={`url(#${clipId})`}
              />
              {/* Score label on bar if wide enough */}
              {barW > 28 && (
                <text
                  x={LEFT_LABEL + barW - 4}
                  y={y + BAR_H / 2 + 4}
                  textAnchor="end"
                  fontSize={9}
                  fill="white"
                  fontWeight={700}
                >
                  {item.parityScore.toFixed(0)}
                </text>
              )}
              {/* Hit target */}
              <rect
                x={LEFT_LABEL}
                y={y - 2}
                width={plotW}
                height={BAR_H + 4}
                fill="transparent"
              />
            </g>
          );
        })}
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
            maxWidth: 240,
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 2 }}>{tooltip.item.label}</div>
          <div style={{ color: '#005ea2' }}>Domain: {tooltip.item.domain}</div>
          <div>Black: {tooltip.item.black_value?.toFixed(2)}</div>
          <div>White: {tooltip.item.white_value?.toFixed(2)}</div>
          <div>Rate ratio: {tooltip.item.rate_ratio?.toFixed(3)}</div>
          <div style={{ fontWeight: 700 }}>Parity score: {tooltip.item.parityScore.toFixed(1)}</div>
        </div>
      )}

      {/* Legend */}
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.5rem', fontSize: 11, color: '#3d4551' }}>
        {[
          { color: '#d54309', label: '< 40 — High disparity' },
          { color: '#ffbe2e', label: '40–60 — Moderate' },
          { color: '#73b3e7', label: '60–80 — Slight' },
          { color: '#1a4480', label: '≥ 80 — Near parity' },
        ].map(({ color, label }) => (
          <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ display: 'inline-block', width: 12, height: 12, borderRadius: 2, background: color }} />
            {label}
          </span>
        ))}
      </div>

      {/* Screen-reader table */}
      <details style={{ marginTop: '0.75rem' }}>
        <summary style={{ fontSize: 12, color: '#005ea2', cursor: 'pointer' }}>View data table</summary>
        <table style={{ fontSize: 11, width: '100%', borderCollapse: 'collapse', marginTop: 4 }}>
          <thead>
            <tr>
              {['Indicator', 'Domain', 'Black', 'White', 'Rate Ratio', 'Parity Score'].map((h) => (
                <th key={h} style={{ textAlign: 'left', padding: '2px 6px', borderBottom: '1px solid #dfe1e2' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.indicator_id}>
                <td style={{ padding: '2px 6px' }}>{item.label}</td>
                <td style={{ padding: '2px 6px' }}>{item.domain}</td>
                <td style={{ padding: '2px 6px' }}>{item.black_value?.toFixed(2)}</td>
                <td style={{ padding: '2px 6px' }}>{item.white_value?.toFixed(2)}</td>
                <td style={{ padding: '2px 6px' }}>{item.rate_ratio?.toFixed(3)}</td>
                <td style={{ padding: '2px 6px' }}>{item.parityScore.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
