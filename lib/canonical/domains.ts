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

// ─── UI-filter alias table (results-client.tsx vs search-sidebar.tsx) ───────
//
// A DIFFERENT concern from ALIAS_MAP/resolveDomainAlias() above, kept as a
// separate table rather than merged into it. ALIAS_MAP resolves to
// domains_meta.json's catalog key; this one resolves ALL_DATA_FILES' file
// tags and search-sidebar.tsx's filter checkbox values to the same slug in
// their OWN shared vocabulary, which is not always domains_meta.json's
// vocabulary (e.g. 'population' here, which has no domains_meta.json entry
// at all — see EXTRA_CATALOG_ENTRIES above).
//
// Critically, 'workforce' needs the OPPOSITE resolution in the two tables:
// ALL_DATA_FILES tags one file literally 'workforce' (short form), and
// search-sidebar.tsx's filter checkbox for it also sends 'workforce' — they
// already match with no alias needed. resolveDomainAlias('workforce')
// intentionally resolves UP to 'workforce_development' for the catalog use
// case; doing the same here would break the one case that already works.
// Verified directly against results-client.tsx's own local
// DOMAIN_SLUG_ALIASES/DOMAIN_ALIAS_REVERSE tables (commit 434f3d9) rather
// than guessed — this mirrors that table's structure and values exactly,
// keyed the same way (canonical slug -> old/data-layer slugs it covers).
// criminal_justice/social_justice deliberately excluded: domains_meta.json
// lists them as two distinct rows with distinct url_slugs, not an alias
// pair.
const UI_FILTER_ALIASES: Record<string, string[]> = {
  civic_engagement: ['civic'],
  housing_infrastructure: ['housing', 'infrastructure'],
  demographics: ['population'],
  environmental_health: ['environment'],
  economics: ['qwi', 'employment', 'labor'],
  health: ['chr', 'county_health', 'chr_health', 'acs_health'],
  // the registry emits workforce_development; ALL_DATA_FILES tags and the search checkbox still say 'workforce'
  workforce_development: ['workforce'],
};

const UI_FILTER_ALIAS_REVERSE: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  for (const [canonical, legacySlugs] of Object.entries(UI_FILTER_ALIASES)) {
    for (const legacy of legacySlugs) out[legacy] = canonical;
  }
  return out;
})();

/**
 * Normalizes a results-client.tsx file tag or a search-sidebar.tsx filter
 * value to the UI-filter vocabulary's own canonical slug, so either side's
 * spelling compares equal regardless of which form it started in. Not the
 * same vocabulary as resolveDomainAlias() — see the comment above.
 */
export function resolveUiFilterSlug(slug: string): string {
  return UI_FILTER_ALIAS_REVERSE[slug] ?? slug;
}
