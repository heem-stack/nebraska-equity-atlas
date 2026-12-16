import type { CSSProperties } from 'react';
import { formatValue, type UnitKind } from '@/lib/canonical/units';

/** Hover tooltip that always renders the value with its unit attached, instead of a
 *  bare number that could be misread as a different unit (%, $, ratio, count). */
export default function MapTooltip({
  name,
  value,
  unit,
  noDataLabel = 'No data',
  style,
}: {
  name: string;
  value: number | null | undefined;
  unit?: UnitKind | string;
  noDataLabel?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      style={{
        position: 'absolute',
        pointerEvents: 'none',
        background: 'rgba(27,27,27,0.92)',
        color: '#fff',
        borderRadius: '4px',
        padding: '0.4rem 0.6rem',
        fontSize: '0.78rem',
        lineHeight: 1.35,
        zIndex: 60,
        ...style,
      }}
    >
      <div style={{ fontWeight: 700 }}>{name}</div>
      <div>{value == null ? noDataLabel : formatValue(value, unit)}</div>
    </div>
  );
}
