import type { IndicatorRow } from '@/lib/types';

export default function EquityGapPanel({ rows }: { rows: IndicatorRow[] }) {
  const blackRow = rows.find((r) => r.race_group === 'Black' && r.indicator_id === 'median_household_income');
  const whiteRow = rows.find((r) => r.race_group === 'White' && r.indicator_id === 'median_household_income');

  if (!blackRow || !whiteRow) return null;

  const gap = Math.round((whiteRow.value ?? 0) - (blackRow.value ?? 0));
  if (gap <= 0) return null;

  return (
    <div className="equity-gap-panel">
      <h3>⚠️ Income Equity Gap</h3>
      <p>
        White median household income exceeds Black median household income by{' '}
        <strong>${gap.toLocaleString()}</strong> in this geography.
        This gap represents a significant structural disparity that compounds across generations.
      </p>
    </div>
  );
}
