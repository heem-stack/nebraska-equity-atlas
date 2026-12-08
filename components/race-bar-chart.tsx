import canonicalAllrace from '@/public/data/canonical_extended_allrace.json';
import type { IndicatorRow } from '@/lib/types';

const rows = canonicalAllrace as unknown as IndicatorRow[];

const RACES = ['Black', 'Hispanic', 'White', 'Asian', 'Native American', 'Overall'];
const COLORS: Record<string, string> = {
  Black: '#005EA2',
  Hispanic: '#FDB81E',
  White: '#71767a',
  Asian: '#00a91c',
  'Native American': '#d54309',
  Overall: '#162E51',
};

export default function RaceBarChart({ indicatorId }: { indicatorId?: string }) {
  const id = indicatorId ?? rows[0]?.indicator_id ?? '';
  const slice = rows.filter((r) => r.indicator_id === id);
  if (!slice.length) return null;

  const domain = slice[0]?.domain ?? '';
  const maxVal = Math.max(...slice.map((r) => r.value ?? 0));

  const W = 480, H = slice.length * 36 + 40;
  const barMaxW = 280;

  return (
    <div className="race-bar-chart">
      <p style={{ fontSize: '0.8rem', color: '#3d4551', marginBottom: '0.5rem' }}>
        {domain.charAt(0).toUpperCase() + domain.slice(1)} Â· {id.replace(/_/g, ' ')} Â· Nebraska
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} aria-label={`Bar chart for ${id}`}>
        {slice.map((row, i) => {
          const barW = maxVal > 0 ? ((row.value ?? 0) / maxVal) * barMaxW : 0;
          const y = 20 + i * 36;
          const color = COLORS[row.race_group] ?? '#005EA2';
          return (
            <g key={row.race_group}>
              <text x={0} y={y + 14} fontSize={12} fill="#1b1b1b" fontFamily="Public Sans, sans-serif">
                {row.race_group}
              </text>
              <rect x={130} y={y} width={barW} height={22} rx={3} fill={color} opacity={0.85} />
              <text x={130 + barW + 6} y={y + 14} fontSize={11} fill="#3d4551" fontFamily="Public Sans, sans-serif">
                {row.value != null ? row.value.toLocaleString() : ''}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

