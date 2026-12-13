const CANONICAL_DOMAINS: Array<{ domain: string; label: string; count?: number }> = [
  { domain: 'education',             label: 'Education',                count: 13 },
  { domain: 'health',                label: 'Health',                   count: 8  },
  { domain: 'economics',             label: 'Economics',                count: 12 },
  { domain: 'social_justice',        label: 'Social Justice',           count: 5  },
  { domain: 'civic_engagement',      label: 'Civic Engagement',         count: 3  },
  { domain: 'workforce_development', label: 'Workforce Development',    count: 8  },
  { domain: 'demographics',          label: 'Demographics',             count: 5  },
  { domain: 'social_services',       label: 'Social Services',          count: 5  },
  { domain: 'housing_infrastructure',label: 'Housing & Infrastructure', count: 6  },
  { domain: 'criminal_justice',      label: 'Criminal Justice',         count: 4  },
  { domain: 'environmental_health',  label: 'Environmental Health' },
  { domain: 'health_insurance',      label: 'Health Insurance',         count: 1  },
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
            {d.count != null && (
              <span style={{ marginLeft: '0.35em', opacity: 0.7, fontSize: '0.85em' }}>
                ({d.count})
              </span>
            )}
          </a>
        ))}
      </div>
    </div>
  );
}
