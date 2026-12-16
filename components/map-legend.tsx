import type { CSSProperties } from 'react';
import { formatValue, type UnitKind } from '@/lib/canonical/units';

export interface MapLegendStop {
  color: string;
  /** Lower bound of this bucket, in the map's own data units. Omit for a "no data" swatch. */
  min?: number;
  /** Upper bound of this bucket; omit for the open-ended top bucket. */
  max?: number;
}

interface MapLegendProps {
  title: string;
  stops: MapLegendStop[];
  unit?: UnitKind | string;
  /** Extra plain-language note shown under the swatches, e.g. direction-of-color guidance. */
  note?: string;
  style?: CSSProperties;
}

/**
 * Shared choropleth legend: every stop shows its actual numeric range in the indicator's own
 * unit, not a bare "Q1"–"Q5" bucket label. Used by both nebraska-map.tsx and
 * results-choropleth-map.tsx so a legend with real numbers is never a per-map one-off.
 */
export default function MapLegend({ title, stops, unit, note, style }: MapLegendProps) {
  return (
    <div
      style={{
        position: 'absolute',
        bottom: '0.75rem',
        right: '0.75rem',
        background: 'rgba(255,255,255,0.93)',
        padding: '0.5rem 0.65rem',
        borderRadius: '3px',
        fontSize: '0.7rem',
        border: '1px solid #c9d2dc',
        pointerEvents: 'none',
        lineHeight: 1.55,
        ...style,
      }}
    >
      <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>{title}</div>
      {stops.map((s, i) => {
        const label =
          s.min == null && s.max == null
            ? 'No data'
            : s.min == null
              ? `< ${formatValue(s.max, unit)}`
              : s.max == null
                ? `≥ ${formatValue(s.min, unit)}`
                : `${formatValue(s.min, unit)}–${formatValue(s.max, unit)}`;
        return (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <span
              style={{
                display: 'inline-block',
                width: 14,
                height: 14,
                background: s.color,
                border: '1px solid #aaa',
                borderRadius: 2,
                flexShrink: 0,
              }}
            />
            <span>{label}</span>
          </div>
        );
      })}
      {note && (
        <div style={{ marginTop: '0.35rem', color: '#565C65', maxWidth: '180px' }}>{note}</div>
      )}
    </div>
  );
}
