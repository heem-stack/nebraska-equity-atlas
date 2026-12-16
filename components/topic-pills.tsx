import { getDomainCatalog } from '@/lib/canonical/domains';

export default function TopicPills() {
  const domains = getDomainCatalog().filter((d) => d.indicatorCount > 0);

  return (
    <div>
      <p style={{ fontWeight: 600, marginBottom: '0.75rem' }}>Browse by topic</p>
      <div className="topic-pills">
        {domains.map((d) => (
          <a
            key={d.slug}
            href={`/search?domains=${d.slug}`}
            className={`topic-pill topic-pill--${d.slug}`}
          >
            {d.label}
            <span style={{ marginLeft: '0.35em', opacity: 0.7, fontSize: '0.85em' }}>
              ({d.indicatorCount})
            </span>
          </a>
        ))}
      </div>
    </div>
  );
}
