'use client';

/**
 * DomainRadarChart (Spider chart)
 * Shows equity parity score (0–100) per domain on a radar/spider chart.
 *
 * Form: radar — job is PROFILE comparison across domains (each domain is a
 * spoke). The filled area makes the overall shape of disparity readable at a glance.
 * Color: single categorical fill (#1a4480 / navy) with opacity; spokes are recessive.
 * Marks: 2px path stroke, 6px circle markers on each spoke, hover tooltip.
 */

import { useState } from 'react';
import type { DomainScore } from '@/lib/equity-index';

const DOMAIN_LABELS: Record<string, string> = {
  economics: 'Economics',
  education: 'Education',
  health: 'Health',
  housing: 'Housing',
  social_justice: 'Social Justice',
  criminal_justice: 'Criminal Justice',
  civic: 'Civic',
};

interface Props {
  domains: DomainScore[];
  /** SVG size (chart is square, default 340) */
  size?: number;
}

function polarToCart(angle: number, r: number, cx: number, cy: number) {
  return {
    x: cx + r * Math.cos(angle - Math.PI / 2),
    y: cy + r * Math.sin(angle - Math.PI / 2),
  };
}

export default function DomainRadarChart({ domains, size = 340 }: Props) {
  const [tooltip, setTooltip] = useState<{ x: number; y: number; domain: DomainScore } | null>(null);

  if (!domains.length) {
    return <div style={{ color: '#71767a', fontSize: 13 }}>No domain data available.</div>;
  }

  const cx = size / 2;
  const cy = size / 2;
  const R = size / 2 - 50; // max radius — leaving room for labels
  const n = domains.length;

  const spokeAngles = domains.map((_, i) => (2 * Math.PI * i) / n);

  // Build the polygon path for the data
  const dataPoints = domains.map((d, i) => {
    const r = (d.parityScore / 100) * R;
    return polarToCart(spokeAngles[i], r, cx, cy);
  });

  const polyPath = dataPoints
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ') + ' Z';

  // Concentric grid circles at 25/50/75/100
  const gridLevels = [25, 50, 75, 100];

  return (
    <div
      style={{ position: 'relative', display: 'inline-block', fontFamily: 'inherit' }}
      role="img"
      aria-label="Domain equity radar chart"
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: 'block', overflow: 'visible' }}>
        {/* Grid circles */}
        {gridLevels.map((level) => (
          <circle
            key={level}
            cx={cx}
            cy={cy}
            r={(level / 100) * R}
            fill="none"
            stroke="#dfe1e2"
            strokeWidth={1}
          />
        ))}

        {/* Grid labels (at 3 o'clock position) */}
        {gridLevels.map((level) => (
          <text
            key={level}
            x={cx + (level / 100) * R + 3}
            y={cy + 3}
            fontSize={8}
            fill="#71767a"
          >
            {level}
          </text>
        ))}

        {/* Spokes */}
        {domains.map((_, i) => {
          const outer = polarToCart(spokeAngles[i], R, cx, cy);
          return (
            <line
              key={i}
              x1={cx}
              y1={cy}
              x2={outer.x}
              y2={outer.y}
              stroke="#dfe1e2"
              strokeWidth={1}
            />
          );
        })}

        {/* Data polygon fill */}
        <path d={polyPath} fill="#1a4480" fillOpacity={0.18} stroke="none" />

        {/* Data polygon stroke */}
        <path d={polyPath} fill="none" stroke="#1a4480" strokeWidth={2} strokeLinejoin="round" />

        {/* Parity line (100%) for reference */}
        <polygon
          points={domains.map((_, i) => {
            const pt = polarToCart(spokeAngles[i], R, cx, cy);
            return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
          }).join(' ')}
          fill="none"
          stroke="#73b3e7"
          strokeWidth={1}
          strokeDasharray="4 2"
          opacity={0.5}
        />

        {/* Spoke labels + markers */}
        {domains.map((d, i) => {
          const pt = dataPoints[i];
          const outerLabel = polarToCart(spokeAngles[i], R + 24, cx, cy);
          const isLeft = outerLabel.x < cx - 10;
          const isRight = outerLabel.x > cx + 10;

          return (
            <g key={d.domain}
               onMouseEnter={(e) => setTooltip({ x: e.clientX, y: e.clientY, domain: d })}
               onMouseLeave={() => setTooltip(null)}
               style={{ cursor: 'default' }}>
              {/* Marker dot */}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={5}
                fill="white"
                stroke="#1a4480"
                strokeWidth={2}
              />
              {/* Hit target */}
              <circle cx={pt.x} cy={pt.y} r={12} fill="transparent" />
              {/* Label */}
              <text
                x={outerLabel.x}
                y={outerLabel.y + 4}
                textAnchor={isLeft ? 'end' : isRight ? 'start' : 'middle'}
                fontSize={10}
                fill="#1b1b1b"
                fontWeight={500}
              >
                {DOMAIN_LABELS[d.domain] ?? d.domain}
              </text>
              <text
                x={outerLabel.x}
                y={outerLabel.y + 15}
                textAnchor={isLeft ? 'end' : isRight ? 'start' : 'middle'}
                fontSize={9}
                fill="#005ea2"
              >
                {d.parityScore.toFixed(0)}
              </text>
            </g>
          );
        })}

        {/* Center dot */}
        <circle cx={cx} cy={cy} r={3} fill="#71767a" />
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
          <strong>{DOMAIN_LABELS[tooltip.domain.domain] ?? tooltip.domain.domain}</strong>
          <div>Parity score: <strong>{tooltip.domain.parityScore.toFixed(1)}</strong></div>
          <div>Avg rate ratio: {tooltip.domain.avgRateRatio.toFixed(3)}</div>
          <div style={{ color: '#71767a' }}>{tooltip.domain.indicatorCount} indicator{tooltip.domain.indicatorCount !== 1 ? 's' : ''}</div>
        </div>
      )}
    </div>
  );
}
