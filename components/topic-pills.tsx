import { domainChips } from '@/lib/domain-chips';

// The topic chips link to /search?domains=<slug>, the vocabulary the Results filter already reads. Labels and counts come from
// lib/domain-chips.ts: the 14 canonical domains with registry-derived indicator counts (housing and infrastructure are one chip
// because the Results filter treats them as one group). The older chips for "Other" and "Food Access" are gone: no canonical
// domain by those names exists, and the legacy tags behind them inflated the counts.
export default function TopicPills() {
  const pills = domainChips();
  return (
    <div>
      <p style={{ fontWeight: 600, marginBottom: '0.75rem' }}>Browse by topic</p>
      <div className="topic-pills">
        {pills.map((d) => (
          <a
            key={d.slug}
            href={`/search?domains=${d.slug}`}
            className={`topic-pill topic-pill--${d.slug}`}
          >
            {d.label}
            <span style={{ marginLeft: '0.35em', fontSize: '0.85em' }}>
              ({d.count})
            </span>
          </a>
        ))}
      </div>
    </div>
  );
}
