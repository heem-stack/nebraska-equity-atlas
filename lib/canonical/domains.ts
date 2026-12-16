/**
 * Canonical domain taxonomy — rebuilt against `fix/main-canonical-reconciliation`.
 *
 * Rebuilt from scratch, not ported verbatim from phase-1-foundation-canonical.
 * domains_meta.json's `domain` field is still the right catalog key (zero
 * duplicates, verified again on this branch), but the data shape around it
 * changed:
 *  - No `population` entry exists here at all (not even a mislabeled one),
 *    even though canonical_extended_allrace.json has real population-domain
 *    rows (confirmed non-empty).
 *  - The `workforce` domain's canonical `domain` field value is now the
 *    long form `workforce_development` (not the short form `workforce`
 *    found on phase-1-foundation-canonical) — but canonical_extended.json
 *    and downloads_meta.json's raw indicator rows still use the short form
 *    `workforce`. The alias direction is therefore the OPPOSITE of what it
 *    was on the prior branch.
 *  - canonical_extended.json uses `demographic` (singular) as a raw domain
 *    value; domains_meta.json and canonical_extended_allrace.json both use
 *    `demographics` (plural).
 *  - canonical_extended.json also has a `geographic` domain (5 food-access
 *    disparity rows) with no domains_meta.json entry at all.
 *  - downloads_meta.json's indicators[] include a `zcta` domain bucket
 *    (~16 rows) that is NOT a subject-matter domain — it is literally the
 *    same bachelors/homeownership/MHI indicators that exist at other
 *    geography levels, mistagged by geography level instead of subject.
 *    Flagged for downloads-audit; not reclassified here since there is no
 *    single correct subject domain to reassign it to.
 */
import domainsMeta from '@/public/data/domains_meta.json';
import downloadsMeta from '@/public/data/downloads_meta.json';

type RawDomainMeta = {
  domain: string;
  url_slug: string;
  [key: string]: unknown;
};

export type DomainCatalogEntry = {
  slug: string;
  label: string;
  urlSlug?: string;
  indicatorCount: number;
};

// Raw/legacy domain-field spellings seen in live data -> the canonical
// domains_meta.json `domain` key they should resolve to.
const ALIAS_MAP: Record<string, string> = {
  workforce: 'workforce_development',
  demographic: 'demographics',
};

// domains_meta.json has no entry at all for these, but real indicator rows
// use them as their `domain` value.
const EXTRA_CATALOG_ENTRIES: DomainCatalogEntry[] = [
  { slug: 'population', label: 'Population', indicatorCount: 0 },
  { slug: 'geographic', label: 'Geographic', indicatorCount: 0 },
  { slug: 'other', label: 'Other', indicatorCount: 0 },
  { slug: 'zcta', label: 'ZIP Code (ZCTA)', indicatorCount: 0 },
];

function titleCase(slug: string): string {
  return slug
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function buildCatalog(): Map<string, DomainCatalogEntry> {
  const catalog = new Map<string, DomainCatalogEntry>();
  for (const raw of domainsMeta as RawDomainMeta[]) {
    catalog.set(raw.domain, {
      slug: raw.domain,
      label: titleCase(raw.domain),
      urlSlug: raw.url_slug,
      indicatorCount: 0,
    });
  }
  for (const extra of EXTRA_CATALOG_ENTRIES) {
    if (!catalog.has(extra.slug)) catalog.set(extra.slug, { ...extra });
  }
  return catalog;
}

/** Resolves a raw/legacy domain-field spelling to the canonical catalog slug. */
export function resolveDomainAlias(slug: string): string {
  return ALIAS_MAP[slug] ?? slug;
}

/** True if `slug`, after alias resolution, names a known domain. */
export function isValidDomain(slug: string): boolean {
  return buildCatalog().has(resolveDomainAlias(slug));
}

/** Human-readable label for a domain slug (alias-resolved). */
export function getDomainLabel(slug: string): string {
  const resolved = resolveDomainAlias(slug);
  return buildCatalog().get(resolved)?.label ?? titleCase(resolved);
}

type DownloadsMetaIndicator = { domain: string; [key: string]: unknown };

/**
 * Sums downloads_meta.json's indicators[] by alias-resolved domain. Reads
 * downloads_meta live on every call, so a future correction to that file's
 * `domain` field (e.g. downloads-audit's own fixes) is picked up automatically
 * without any change here.
 */
function computeIndicatorCounts(): Map<string, number> {
  const counts = new Map<string, number>();
  const indicators = (downloadsMeta as { indicators: DownloadsMetaIndicator[] }).indicators ?? [];
  for (const ind of indicators) {
    const slug = resolveDomainAlias(ind.domain);
    counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  return counts;
}

/** Full domain catalog, with indicatorCount populated from downloads_meta.json. */
export function getDomainCatalog(): DomainCatalogEntry[] {
  const catalog = buildCatalog();
  const counts = computeIndicatorCounts();
  for (const [slug, count] of counts) {
    const entry = catalog.get(slug);
    if (entry) entry.indicatorCount = count;
    else catalog.set(slug, { slug, label: titleCase(slug), indicatorCount: count });
  }
  return [...catalog.values()];
}
