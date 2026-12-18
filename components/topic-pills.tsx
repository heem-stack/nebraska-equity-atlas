import { getDomainCatalog, resolveDomainAlias, resolveUiFilterSlug } from '@/lib/canonical/domains';

// Routing slugs — these must match components/search-sidebar.tsx's CATEGORIES list,
// the actual vocabulary /search reads from ?domains= and checks against (not
// domains_meta.json's own `domain`/`url_slug` fields, which disagree with this list
// and with each other). Labels are this component's own copy, independent of the
// catalog. Counts are no longer hardcoded here — resolveDomainAlias() maps each slug
// to its lib/canonical/domains.ts catalog key (only 'workforce' needs it, to
// 'workforce_development') and getDomainCatalog() supplies the live count.
//
// 'policy_legislation' removed 2026-12-17: search-sidebar.tsx dropped its own
// checkbox for this on 2026-12-16 ("matches zero ALL_DATA_FILES entries — not an
// indicator domain at all... checking this box always returned an empty results
// table"). This pill's count was already 0 (getDomainCatalog() has no such slug
// either, so it was always filtered out below), but keeping the dead entry here
// after the matching filter was removed elsewhere is exactly the kind of stale
// reference this round's audit was asked to look for.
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
  // 'other' has 19 real indicators (Business Ownership, Diversity Index, Income
  // Inequality, Unemployment, Workforce, etc. — see public/data/downloads_meta.json)
  // wired into results-client.tsx's ALL_DATA_FILES with domain: 'other', but no
  // search-sidebar.tsx checkbox and, until now, no Home pill either — they were
  // completely unreachable through site navigation. 'other' has no alias mapping
  // anything into it, so adding it here doesn't touch or duplicate any other
  // pill's count.
  { domain: 'other',                label: 'Other' },
  // 2026-12-17 (home-audit finding): 'geographic' (1 indicator — USDA food-access/LILA share,
  // labeled "Food Access" the same way results-client.tsx/downloads-client.tsx already label it)
  // was the one domain of 17 with no pill at all -- confirmed by the math (the other 14 pills'
  // counts summed to 717; +1 geographic = 718, the live catalog total). search-sidebar.tsx
  // already has a matching "Geographic" checkbox (added alongside 'other's), so this just closes
  // the last gap in Home -> Search navigation rather than folding a real, distinct domain into
  // an unrelated pill's count.
  { domain: 'geographic',           label: 'Food Access' },
];

export default function TopicPills() {
  const catalog = getDomainCatalog();
  // 2026-12-17: this comment used to claim 'population' and 'infrastructure' were
  // "intentionally folded into the 'demographics' and 'housing' pills via
  // lib/canonical/domains.ts's UI_FILTER_ALIASES" -- confirmed by live Chrome testing
  // that claim was aspirational, not true: the count below only ever called
  // resolveDomainAlias() (which merely renames workforce/demographic spellings), never
  // resolveUiFilterSlug() (the table that actually does that folding, and that
  // results-client.tsx's own search filter applies). So clicking "Housing &
  // Infrastructure (28)" on live production returned a Results page with a second
  // domain pill literally labeled "Housing & Infrastructure" (results-client.tsx's
  // raw-domain label for 'housing_infrastructure') holding 5 more indicators the
  // Home pill's own count never included -- same for "Demographics", silently missing
  // the 4 'population'-tagged indicators search also folds in. Summing every catalog
  // slug that resolves to the same UI-filter target as this pill's own domain makes
  // the displayed count always equal what clicking through to Search for that pill
  // actually returns, for every pill, not just these two.
  const pills = TOPIC_SLUGS
    .map((t) => {
      // Both sides must go through resolveDomainAlias before resolveUiFilterSlug, not just
      // the catalog side -- caught in this round's own verification script: comparing
      // resolveUiFilterSlug(t.domain) ('workforce') against
      // resolveUiFilterSlug(resolveDomainAlias(d.slug)) ('workforce_development') zeroed out
      // the Workforce Development pill, since 'workforce' only resolves to
      // 'workforce_development' through resolveDomainAlias, which the left side skipped.
      const uiSlug = resolveUiFilterSlug(resolveDomainAlias(t.domain));
      const count = catalog
        .filter((d) => resolveUiFilterSlug(resolveDomainAlias(d.slug)) === uiSlug)
        .reduce((sum, d) => sum + d.indicatorCount, 0);
      return { ...t, count };
    })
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
