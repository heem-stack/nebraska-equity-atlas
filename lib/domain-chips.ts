import { subjectDomains } from '@/lib/seo-site';
import { domainLabel } from '@/lib/data-guards';

/**
 * The topic chips shown on Home and in the Search filter. Counts come from public/data/home_stats.json domains[] (registry-derived at build time),
 * never the legacy downloads_meta tags. Chip slugs are the values the Results filter already understands
 * (?domains=...): 'workforce' for workforce_development, and 'housing' for housing + infrastructure, which the filter
 * treats as one group (lib/canonical/domains.ts UI_FILTER_ALIASES), so the chip count is the sum of both domains.
 */
const CHIP_SLUG: Record<string, string> = {
  workforce_development: 'workforce',
  infrastructure: 'housing',
};

const CHIP_LABEL: Record<string, string> = {
  housing: domainLabel('housing_infrastructure'),
};

export interface DomainChip {
  slug: string;
  label: string;
  count: number;
}

export function domainChips(): DomainChip[] {
  const totals = new Map<string, number>();
  for (const { slug: domain, indicatorCount: n } of subjectDomains) {
    const slug = CHIP_SLUG[domain] ?? domain;
    totals.set(slug, (totals.get(slug) ?? 0) + n);
  }
  return [...totals.entries()]
    .map(([slug, count]) => ({ slug, label: CHIP_LABEL[slug] ?? domainLabel(slug), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
