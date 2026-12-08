import type { IndicatorRow } from '@/lib/types';

function computeScore(rows: IndicatorRow[]): number {
  if (!rows.length) return 0;
  const vals = rows.map((r) => r.value).filter((v): v is number => v != null && v > 0);
  if (!vals.length) return 0;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

export default function ReiScoreCard({ geo, rows }: { geo: string; rows: IndicatorRow[] }) {
  const score = computeScore(rows);
  return (
    <div className="rei-score-card">
      <div>
        <div className="rei-score-card__score">{score}</div>
        <div className="rei-score-card__label">Equity Index Score</div>
      </div>
      <div className="rei-score-card__info">
        <h2>{geo || 'Nebraska'}</h2>
        <p>
          Composite equity index based on {rows.length} indicator{rows.length !== 1 ? 's' : ''} across
          economics, health, education, housing, and social justice domains.
          Higher scores indicate greater equity relative to the state average.
        </p>
      </div>
    </div>
  );
}
