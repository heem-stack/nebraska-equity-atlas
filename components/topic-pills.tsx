const CANONICAL_DOMAINS: Array<{ domain: string; label: string }> = [
  { domain: 'education',             label: 'Education' },
  { domain: 'health',                label: 'Health' },
  { domain: 'economics',             label: 'Economics' },
  { domain: 'social_justice',        label: 'Social Justice' },
  { domain: 'civic_engagement',      label: 'Civic Engagement' },
  { domain: 'workforce_development', label: 'Workforce Development' },
  { domain: 'demographics',          label: 'Demographics' },
  { domain: 'social_services',       label: 'Social Services' },
  { domain: 'housing_infrastructure',label: 'Housing & Infrastructure' },
  { domain: 'criminal_justice',      label: 'Criminal Justice' },
  { domain: 'environmental_health',  label: 'Environmental Health' },
  { domain: 'health_insurance',      label: 'Health Insurance' },
  { domain: 'child_family_welfare',  label: 'Child & Family Welfare' },
  { domain: 'policy',                label: 'Policy & Legislation' },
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
