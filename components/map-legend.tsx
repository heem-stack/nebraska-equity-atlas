import type { CSSProperties } from 'react';
import { formatValue, type UnitKind } from '@/lib/canonical/units';

export interface MapLegendStop {
  color: string;
  min?: number;
  max?: number;
  /** Set for a non-numeric bucket such as "No data" — overrides the min/max range text. */
  label?: string;
}

/** Renders a map legend with the real numeric range for each color bucket, instead of
 *  bare bucket labels ("Q1"–"Q5") or color-only swatches. */
export default function MapLegend({
  title,
  stops,
  unit,
  note,
  style,
}: {
  title: string;
  stops: MapLegendStop[];
  unit?: UnitKind | string;
  note?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      style={{
        position: 'absolute',
        bottom: '1rem',
        right: '1rem',
        background: 'rgba(255,255,255,0.95)',
        border: '1px solid #c9c9c9',
        borderRadius: '6px',
        padding: '0.6rem 0.75rem',
        fontSize: '0.75rem',
        lineHeight: 1.4,
        boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
        ...style,
      }}
    >
      <div style={{ fontWeight: 700, marginBottom: '0.35rem' }}>{title}</div>
      {stops.map((stop, i) => {
        const rangeText =
          stop.label ??
          (stop.min != null && stop.max != null
            ? `${formatValue(stop.min, unit)}–${formatValue(stop.max, unit)}`
            : stop.max != null
              ? `< ${formatValue(stop.max, unit)}`
              : stop.min != null
                ? `≥ ${formatValue(stop.min, unit)}`
                : '');
        return (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.15rem' }}>
            <span
              style={{
                display: 'inline-block',
                width: '0.85rem',
                height: '0.85rem',
                background: stop.color,
                borderRadius: '2px',
                flexShrink: 0,
              }}
            />
            <span>{rangeText}</span>
          </div>
        );
      })}
      {note && <div style={{ marginTop: '0.35rem', color: '#71767a', fontSize: '0.68rem' }}>{note}</div>}
    </div>
  );
}
