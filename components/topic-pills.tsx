// NOTE: slugs here are routing slugs — they must match components/search-sidebar.tsx's
// CATEGORIES list, the actual param /search reads (?domains=), not domains_meta.json's
// `domain`/`url_slug` fields (which disagree with each other and with this list in several
// places). Counts are still read from the static catalog below pending the shared
// lib/canonical/domains.ts module (in progress on this branch); do not hardcode new counts
// here — when that module lands, derive both the slug list and the counts from it instead.
const CANONICAL_DOMAINS: Array<{ domain: string; label: string; count?: number }> = [
  { domain: 'education',             label: 'Education',                count: 13 },
  { domain: 'health',                label: 'Health',                   count: 8  },
  { domain: 'economics',             label: 'Economics',                count: 12 },
  { domain: 'social_justice',        label: 'Social Justice',           count: 5  },
  { domain: 'civic',                 label: 'Civic Engagement',         count: 3  },
  { domain: 'workforce',             label: 'Workforce Development',    count: 8  },
  { domain: 'demographics',          label: 'Demographics',             count: 5  },
  { domain: 'social_services',       label: 'Social Services',          count: 5  },
  { domain: 'housing',               label: 'Housing & Infrastructure', count: 6  },
  { domain: 'criminal_justice',      label: 'Criminal Justice',         count: 4  },
  { domain: 'environmental_health',  label: 'Environmental Health' },
  { domain: 'health_insurance',      label: 'Health Insurance',         count: 1  },
  { domain: 'child_family_welfare',  label: 'Child & Family Welfare' },
  { domain: 'policy_legislation',    label: 'Policy & Legislation' },
];

export default function TopicPills() {
  return (
    <div>
      <p style={{ fontWeight: 600, marginBottom: '0.75rem' }}>Browse by topic</p>
      <div className="topic-pills">
        {CANONICAL_DOMAINS.map((d) => (
          <a
            key={d.domain}
            href={`/search?domains=${d.domain}`}
            className={`topic-pill topic-pill--${d.domain}`}
          >
            {d.label}
            {d.count != null && (
              <span style={{ marginLeft: '0.35em', fontSize: '0.85em' }}>
                ({d.count})
              </span>
            )}
          </a>
        ))}
      </div>
    </div>
  );
}
