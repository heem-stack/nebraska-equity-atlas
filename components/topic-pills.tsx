const CANONICAL_DOMAINS: Array<{ domain: string; label: string }> = [
  { domain: 'economics',       label: 'Economics' },
  { domain: 'education',       label: 'Education' },
  { domain: 'health',          label: 'Health' },
  { domain: 'housing',         label: 'Housing' },
  { domain: 'social_justice',  label: 'Social Justice' },
  { domain: 'civic',           label: 'Civic' },
  { domain: 'demographic',     label: 'Demographics' },
  { domain: 'workforce',       label: 'Workforce' },
  { domain: 'social_services', label: 'Social Services' },
  { domain: 'civic_expansion', label: 'Civic Expansion' },
  { domain: 'infrastructure',  label: 'Infrastructure' },
  { domain: 'forecasting',     label: 'Forecasting & Trends' },
  { domain: 'geographic',      label: 'Geographic & Spatial' },
  { domain: 'policy',          label: 'Policy & Legislation' },
];

export default function TopicPills() {
  return (
    <div>
      <p style={{ fontWeight: 600, marginBottom: '0.75rem' }}>Browse by topic</p>
      <div className="topic-pills">
        {CANONICAL_DOMAINS.map((d) => (
          <a
            key={d.domain}
            href={`/search?topic=${d.domain}`}
            className={`topic-pill topic-pill--${d.domain}`}
          >
            {d.label}
          </a>
        ))}
      </div>
    </div>
  );
}
