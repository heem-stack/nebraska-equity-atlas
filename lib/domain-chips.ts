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

/**
 * One short caption explaining why the chip row has fewer chips than the "N domains" figure: the chips that stand for more
 * than one canonical domain (today Housing + Infrastructure). Derived from the same grouping the chips use, so it can never
 * disagree with them; null when no chip merges anything.
 */
export function mergedChipNote(): string | null {
  const groups = new Map<string, string[]>();
  for (const { slug: domain, label } of subjectDomains) {
    const slug = CHIP_SLUG[domain] ?? domain;
    groups.set(slug, [...(groups.get(slug) ?? []), label]);
  }
  const merged = [...groups.values()].filter((labels) => labels.length > 1);
  if (!merged.length) return null;
  const join = (labels: string[]) =>
    labels.length === 2 ? `${labels[0]} and ${labels[1]}` : `${labels.slice(0, -1).join(', ')}, and ${labels[labels.length - 1]}`;
  return `${merged.map(join).join('; ')} are shown together.`;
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
