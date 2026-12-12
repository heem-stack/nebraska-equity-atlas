import type { IndicatorRow } from '@/lib/types';

const DOMAINS = ['economics', 'education', 'health', 'housing', 'social_justice', 'civic', 'workforce', 'demographics', 'social_services'];

function domainScore(rows: IndicatorRow[], domain: string): number {
  const sub = rows.filter((r) => r.domain === domain && r.value != null);
  if (!sub.length) return 0;
  return Math.round(sub.reduce((a, b) => a + (b.value ?? 0), 0) / sub.length);
}

export default function DomainBreakdown({ rows }: { rows: IndicatorRow[] }) {
  const scores = DOMAINS.map((d) => ({ domain: d, score: domainScore(rows, d) }));
  const max = Math.max(...scores.map((s) => s.score), 1);

  return (
    <div className="domain-breakdown">
      <h3>Domain breakdown</h3>
      {scores.map(({ domain, score }) => (
        <div key={domain} className="domain-row">
          <span className="domain-row__label">{domain.replace('_', ' ')}</span>
          <div className="domain-row__bar-bg">
            <div className="domain-row__bar" style={{ width: `${(score / max) * 100}%` }} />
          </div>
          <span className="domain-row__pct">{score > 0 ? score : '—'}</span>
        </div>
      ))}
    </div>
  );
}
