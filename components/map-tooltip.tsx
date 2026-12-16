import type { CSSProperties } from 'react';
import { formatValue, type UnitKind } from '@/lib/canonical/units';

interface MapTooltipProps {
  /** Geography name, e.g. county or ZCTA label. */
  name: string;
  value: number | null;
  unit?: UnitKind | string;
  /** Shown when value is null — defaults to "no data". */
  noDataLabel?: string;
  style?: CSSProperties;
}

/**
 * Shared hover tooltip for a choropleth map: always renders the value with its unit attached
 * (so a hover never shows a bare number with no indication of what it measures), and a
 * consistent no-data phrasing when the hovered feature has none.
 */
export default function MapTooltip({ name, value, unit, noDataLabel = 'no data', style }: MapTooltipProps) {
  return (
    <div
      style={{
        position: 'absolute',
        bottom: '0.75rem',
        left: '0.75rem',
        background: 'rgba(255,255,255,0.95)',
        padding: '0.35rem 0.65rem',
        borderRadius: '3px',
        fontSize: '0.8125rem',
        fontWeight: 600,
        border: '1px solid #c9d2dc',
        pointerEvents: 'none',
        ...style,
      }}
    >
      {name}
      {value != null ? (
        <span style={{ fontWeight: 400, marginLeft: '0.4rem' }}>{formatValue(value, unit)}</span>
      ) : (
        <span style={{ fontWeight: 400, marginLeft: '0.4rem', color: '#71767A' }}>— {noDataLabel}</span>
      )}
    </div>
  );
}
