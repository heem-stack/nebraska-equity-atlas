import { getDomainCatalog, resolveDomainAlias } from '@/lib/canonical/domains';

// Routing slugs — these must match components/search-sidebar.tsx's CATEGORIES list,
// the actual vocabulary /search reads from ?domains= and checks against (not
// domains_meta.json's own `domain`/`url_slug` fields, which disagree with this list
// and with each other). Labels are this component's own copy, independent of the
// catalog. Counts are no longer hardcoded here — resolveDomainAlias() maps each slug
// to its lib/canonical/domains.ts catalog key (only 'workforce' needs it, to
// 'workforce_development') and getDomainCatalog() supplies the live count.
const TOPIC_SLUGS: Array<{ domain: string; label: string }> = [
  { domain: 'education',            label: 'Education' },
  { domain: 'health',               label: 'Health' },
  { domain: 'economics',            label: 'Economics' },
  { domain: 'social_justice',       label: 'Social Justice' },
  { domain: 'civic',                label: 'Civic Engagement' },
  { domain: 'workforce',            label: 'Workforce Development' },
  { domain: 'demographics',         label: 'Demographics' },
  { domain: 'social_services',      label: 'Social Services' },
  { domain: 'housing',              label: 'Housing & Infrastructure' },
  { domain: 'criminal_justice',     label: 'Criminal Justice' },
  { domain: 'environmental_health', label: 'Environmental Health' },
  { domain: 'health_insurance',     label: 'Health Insurance' },
  { domain: 'child_family_welfare', label: 'Child & Family Welfare' },
  { domain: 'policy_legislation',   label: 'Policy & Legislation' },
  // 'other' has 19 real indicators (Business Ownership, Diversity Index, Income
  // Inequality, Unemployment, Workforce, etc. — see public/data/downloads_meta.json)
  // wired into results-client.tsx's ALL_DATA_FILES with domain: 'other', but no
  // search-sidebar.tsx checkbox and, until now, no Home pill either — they were
  // completely unreachable through site navigation. Unlike 'population' and
  // 'infrastructure' (intentionally folded into the 'demographics' and 'housing'
  // pills via lib/canonical/domains.ts's UI_FILTER_ALIASES — not orphaned, just
  // not separately browsable), 'other' has no alias mapping anything into it, so
  // adding it here doesn't touch or duplicate any other pill's count.
  { domain: 'other',                label: 'Other' },
];

export default function TopicPills() {
  const catalog = getDomainCatalog();
  const pills = TOPIC_SLUGS
    .map((t) => ({
      ...t,
      count: catalog.find((d) => d.slug === resolveDomainAlias(t.domain))?.indicatorCount ?? 0,
    }))
    .filter((t) => t.count > 0);

  return (
    <div>
      <p style={{ fontWeight: 600, marginBottom: '0.75rem' }}>Browse by topic</p>
      <div className="topic-pills">
        {pills.map((d) => (
          <a
            key={d.domain}
            href={`/search?domains=${d.domain}`}
            className={`topic-pill topic-pill--${d.domain}`}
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
