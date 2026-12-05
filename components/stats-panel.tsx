import type { IndicatorRow } from '@/lib/types';

const HIGHLIGHTS = ['median_household_income', 'unemployment_rate', 'homeownership_rate', 'poverty_rate'];

export default function StatsPanel({ rows }: { rows: IndicatorRow[] }) {
  const cells = HIGHLIGHTS.map((id) => {
    const row = rows.find((r) => r.indicator_id === id && r.race_group === 'Black');
    return { id, value: row?.value ?? null };
  }).filter((c) => c.value !== null);

  if (!cells.length) return null;

  const labels: Record<string, string> = {
    median_household_income: 'Median Income',
    unemployment_rate: 'Unemployment',
    homeownership_rate: 'Homeownership',
    poverty_rate: 'Poverty Rate',
  };

  return (
    <div className="stats-panel">
      {cells.map((c) => (
        <div key={c.id} className="stat-cell">
          <div className="stat-cell__value">
            {c.id.includes('income')
              ? `$${(c.value as number).toLocaleString()}`
              : `${c.value}%`}
          </div>
          <div className="stat-cell__label">{labels[c.id] ?? c.id} · Black</div>
        </div>
      ))}
    </div>
  );
}
