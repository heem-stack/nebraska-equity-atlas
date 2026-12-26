'use client';

/**
 * EquityIndexBarChart
 * Horizontal bar chart ranking indicators by their worst-race parity score (0-100).
 * Lower scores = greater disparity (shown left of center).
 *
 * Form choice: horizontal bar — the job is MAGNITUDE comparison across many
 * categorical items. Horizontal layout accommodates long indicator labels.
 * Color: single sequential hue (blue, light→dark for high→low parity).
 * Marks: 4px-radius data-end corners, recessive grid, hover tooltip.
 */

import { useState, useId } from 'react';
import type { RankedIndicator } from '@/lib/equity-index';
import { NON_REF_RACES, RACE_DISPLAY_NAMES } from '@/lib/equity-index';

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
  // cut points are the site's rate-ratio bands as parity (100 / RR): RR 2.0 = 50, RR 1.5 = 67, RR 1.1 = 91 (lib/rei-tier.ts)
  if (score < 50) return '#d54309'; // RR above 2.0 → severe
  if (score < 67) return '#ffbe2e'; // RR 1.5-2.0 → large
  if (score < 91) return '#73b3e7'; // RR 1.1-1.5 → moderate
  return '#1a4480';                 // within RR 1.1 → near parity
}

// Verified against each indicator's own `indicator`/`indicator_label` field in
// geo_indicators_demographics_canonical.json (not a per-race guess -- every DEM-code row
// already breaks out by all 7 races, so a race-specific label like "Black Population Share"
// can't be correct for a single DEM-code regardless of which code it's attached to).
const DEM_LABELS: Record<string, string> = {
  DEM001: 'Population Share by Race',
  DEM002: 'Population Growth, 2010-2020',
  DEM003: 'Median Age by Race',
  DEM004: 'Foreign-Born Rate by Race',
  DEM005: 'Linguistic Isolation by Race',
};

function cleanIndicatorId(id: string): string {
  if (DEM_LABELS[id]) return DEM_LABELS[id];
  // acs5_2024.poverty_rate → "Poverty Rate (ACS5 2024)"
  const acsMatch = id.match(/^(acs5?_?\d{4})\.(.*)/);
  if (acsMatch) {
    const source = acsMatch[1].replace(/_/g, ' ').toUpperCase();
    const metric = acsMatch[2]
      .replace(/_s_/g, "'s ")
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
    return `${metric} (${source})`;
  }
  // economics.hmda_home_purchase_denial → "HMDA Home Purchase Denial"
  const domainDotMatch = id.match(/^[a-z_]+\.(.*)/);
  if (domainDotMatch) {
    return domainDotMatch[1].replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function humanLabel(raw: string): string {
  if (!raw || raw === raw.match(/^[A-Z]{2,}\d+$/)?.input) {
    return cleanIndicatorId(raw);
  }
  return raw;
}

function shortenLabel(label: string, indicatorId: string, max = 28): string {
  const readable = humanLabel(label) || cleanIndicatorId(indicatorId);
  const s = readable.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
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
          Parity vs White (0 = no outcome · 100 = at parity or better) — worst group shown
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
                {shortenLabel(item.label, item.indicator_id)}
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
            maxWidth: 260,
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 4 }}>{humanLabel(tooltip.item.label) || cleanIndicatorId(tooltip.item.indicator_id)}</div>
          <div style={{ color: '#005ea2', marginBottom: 4 }}>Domain: {tooltip.item.domain}</div>
          <div style={{ marginBottom: 4 }}>White (reference): {tooltip.item.refValue?.toFixed(2)}</div>
          <div style={{ borderTop: '1px solid #dfe1e2', paddingTop: 4, marginBottom: 4 }}>
            {NON_REF_RACES.map(race => {
              const rr = tooltip.item.raceRatios[race];
              const ps = tooltip.item.raceParityScores[race];
              if (rr == null) return null;
              const isWorst = race === tooltip.item.worstRace;
              return (
                <div key={race} style={{ fontWeight: isWorst ? 700 : 400, color: isWorst ? '#d54309' : undefined }}>
                  {RACE_DISPLAY_NAMES[race]}: RR {rr.toFixed(3)} vs White (score {ps?.toFixed(0) ?? '—'}){isWorst ? ' ← worst' : ''}
                </div>
              );
            })}
          </div>
          <div style={{ fontWeight: 700 }}>Worst parity score: {tooltip.item.parityScore.toFixed(1)}</div>
        </div>
      )}

      {/* Legend */}
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.5rem', fontSize: 11, color: '#3d4551' }}>
        {[
          { color: '#d54309', label: '< 50 — Severe (RR above 2.0)' },
          { color: '#ffbe2e', label: '50–66 — Large (RR 1.5–2.0)' },
          { color: '#73b3e7', label: '67–90 — Moderate (RR 1.1–1.5)' },
          { color: '#1a4480', label: '≥ 91 — Near parity (RR within 1.1)' },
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
        <div style={{ overflowX: 'auto' }}>
          <table style={{ fontSize: 11, width: '100%', borderCollapse: 'collapse', marginTop: 4 }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: '2px 6px', borderBottom: '1px solid #dfe1e2' }}>Indicator</th>
                <th style={{ textAlign: 'left', padding: '2px 6px', borderBottom: '1px solid #dfe1e2' }}>Domain</th>
                <th style={{ textAlign: 'left', padding: '2px 6px', borderBottom: '1px solid #dfe1e2' }}>White</th>
                {NON_REF_RACES.map(r => (
                  <th key={r} style={{ textAlign: 'left', padding: '2px 6px', borderBottom: '1px solid #dfe1e2' }}>
                    {RACE_DISPLAY_NAMES[r]} RR (&gt;1 worse)
                  </th>
                ))}
                <th style={{ textAlign: 'left', padding: '2px 6px', borderBottom: '1px solid #dfe1e2' }}>Worst Race</th>
                <th style={{ textAlign: 'left', padding: '2px 6px', borderBottom: '1px solid #dfe1e2' }}>Parity Score</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.indicator_id}>
                  <td style={{ padding: '2px 6px' }}>{humanLabel(item.label) || cleanIndicatorId(item.indicator_id)}</td>
                  <td style={{ padding: '2px 6px' }}>{item.domain}</td>
                  <td style={{ padding: '2px 6px' }}>{item.refValue?.toFixed(2)}</td>
                  {NON_REF_RACES.map(r => (
                    <td key={r} style={{ padding: '2px 6px' }}>
                      {item.raceRatios[r]?.toFixed(3) ?? '—'}
                    </td>
                  ))}
                  <td style={{ padding: '2px 6px' }}>{RACE_DISPLAY_NAMES[item.worstRace]}</td>
                  <td style={{ padding: '2px 6px' }}>{item.parityScore.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
