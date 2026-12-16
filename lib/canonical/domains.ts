import domainsMeta from '@/public/data/domains_meta.json';
import downloadsMeta from '@/public/data/downloads_meta.json';

export type DomainSlug = string;

export type DomainCatalogEntry = {
  slug: DomainSlug;
  label: string;
  indicatorCount: number;
  raceGroups: number;
  earliestYear: string;
  latestYear: string;
  status: 'active' | 'partial' | 'inactive';
};

type RawDomainMeta = {
  domain: string;
  url_slug: string;
  display_label: string;
  indicator_count: number;
  race_groups: number;
  earliest_year: string;
  latest_year: string;
  status: string;
};

type RawDownloadsIndicator = {
  id: string;
  domain: string;
  [key: string]: unknown;
};

/**
 * Canonical domain taxonomy — single source of truth, per 2026-12-16 cross-session ruling.
 * `domains_meta.json` is the canonical list (not lib/domain-constants.ts, which was found to be
 * stale/unwired — broken on /analyze/compare, matches zero real data rows).
 *
 * KEYED ON `domain`, NOT `url_slug`: domains_meta.json's `domain` field has zero duplicates
 * across all 14 rows and matches canonical_extended_allrace.json's real row-level domain values
 * exactly (civic, workforce, housing, criminal_justice, social_justice, population,
 * demographics, infrastructure, ...). `url_slug` is the unreliable field — every apparent
 * collision/mismatch (population vs demographics, health vs health_insurance, workforce vs
 * employment, criminal_justice vs justice) is an artifact of url_slug, not of the real data, and
 * url_slug has zero code references anywhere in the app.
 *
 * KNOWN GAP: 'infrastructure' and 'other' have real row data elsewhere (canonical_extended_
 * allrace.json / downloads_meta.json) but no row in domains_meta.json at all — added explicitly
 * via EXTRA_CATALOG_ENTRIES rather than silently dropped.
 */

// Legacy LONG-FORM slugs (lib/domain-constants.ts's style, confirmed to match zero real data
// rows) that still appear as per-file domain tags in results-client.tsx's ALL_DATA_FILES.
// Confirmed live occurrences: civic_engagement (2 files), housing_infrastructure (1 file),
// workforce_development (0 current occurrences, kept defensively).
const ALIAS_MAP: Record<string, DomainSlug> = {
  civic_engagement: 'civic',
  housing_infrastructure: 'housing',
  workforce_development: 'workforce',
};

const EXTRA_CATALOG_ENTRIES: Omit<DomainCatalogEntry, 'indicatorCount'>[] = [
  {
    slug: 'infrastructure', label: 'Infrastructure', raceGroups: 0,
    earliestYear: '', latestYear: '', status: 'partial',
  },
  {
    slug: 'other', label: 'Other / Unclassified', raceGroups: 0,
    earliestYear: '', latestYear: '', status: 'partial',
  },
];

let _catalog: DomainCatalogEntry[] | null = null;

/**
 * Per-domain indicator counts, computed live from downloads_meta.json's indicators[] array
 * (summed by each indicator's own `domain` field, resolved through resolveDomainAlias), NOT from
 * domains_meta.json's own stale `indicator_count` field (confirmed to undercount health/
 * criminal_justice by 10-20x and to have no entry at all for infrastructure).
 *
 * ORDERING NOTE: this reads downloads_meta.json live at call time, so it automatically reflects
 * whatever state that file is in. As of 2026-12-16 downloads_meta.json still has known defects
 * (ghost ratio entries, ~99 mistagged social_justice entries) that a separate, not-yet-landed fix
 * corrects — this function will report the corrected totals automatically once that fix lands,
 * with no change needed here. No caching across module reloads beyond the in-memory catalog
 * cache below, which a page load naturally clears.
 */
function computeIndicatorCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  const { indicators } = downloadsMeta as unknown as { indicators: RawDownloadsIndicator[] };
  for (const ind of indicators) {
    const slug = resolveDomainAlias(ind.domain);
    counts[slug] = (counts[slug] ?? 0) + 1;
  }
  return counts;
}

function buildCatalog(): DomainCatalogEntry[] {
  const indicatorCounts = computeIndicatorCounts();
  const seen = new Set<string>();
  const out: DomainCatalogEntry[] = [];
  for (const raw of domainsMeta as unknown as RawDomainMeta[]) {
    const slug = raw.domain; // keyed on `domain`, not `url_slug` — confirmed unique, no dedup needed
    seen.add(slug);
    out.push({
      slug,
      label: raw.display_label,
      indicatorCount: indicatorCounts[slug] ?? 0,
      raceGroups: raw.race_groups,
      earliestYear: raw.earliest_year,
      latestYear: raw.latest_year,
      status: (raw.status as DomainCatalogEntry['status']) ?? 'active',
    });
  }
  for (const extra of EXTRA_CATALOG_ENTRIES) {
    if (!seen.has(extra.slug)) {
      out.push({ ...extra, indicatorCount: indicatorCounts[extra.slug] ?? 0 });
    }
  }
  return out;
}

/** Full domain catalog, canonical slugs only. Memoized — safe to call repeatedly. */
export function getDomainCatalog(): DomainCatalogEntry[] {
  if (!_catalog) _catalog = buildCatalog();
  return _catalog;
}

/** Resolves a legacy long-form slug (civic_engagement, housing_infrastructure,
 *  workforce_development) to the real short-form slug used in domains_meta.json's `domain`
 *  field and in canonical_extended_allrace.json's row data. Idempotent: resolving an
 *  already-canonical slug returns it unchanged. */
export function resolveDomainAlias(raw: string): DomainSlug {
  const normalized = raw.trim().toLowerCase();
  return ALIAS_MAP[normalized] ?? normalized;
}

export function getDomainLabel(slug: string): string {
  const resolved = resolveDomainAlias(slug);
  return getDomainCatalog().find((d) => d.slug === resolved)?.label ?? resolved;
}

export function isValidDomain(slug: string): boolean {
  const resolved = resolveDomainAlias(slug);
  return getDomainCatalog().some((d) => d.slug === resolved);
}
