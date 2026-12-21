/**
 * legislation-domains.ts -- domain, topic and ratio helpers for the /legislation page.
 * Pure functions, no I/O. Built on lib/data-guards.ts (CANONICAL_DOMAINS, canonicalDomain, domainLabel,
 * publishedValue) so the legislation page agrees with the rest of the atlas about what a "domain" is.
 *
 *  - FILTER_DOMAINS    the data domains a bill can be filtered by: exactly CANONICAL_DOMAINS (14).
 *  - POLICY_TOPICS     legislation-only tags that are NOT data domains (civil rights, other). Shown as a
 *                      separate, labelled chip group, never mixed into the domain count.
 *  - resolveBillDomain turns any spelling found in bill data or old URLs (display names such as
 *                      "Criminal Justice", 'workforce', 'justice', 'civic_engagement') into a filter slug.
 *  - parseDomainParam  ?domains=justice,workforce  ->  ['criminal_justice', 'workforce_development'].
 *  - gapRatio          the one place the precomputed "rate ratio" of an equity-gap card is validated.
 *  - gapCovers         which canonical domains an equity-gap entry scores (housing_infrastructure = two).
 */
import {
  CANONICAL_DOMAINS,
  canonicalDomain,
  domainLabel,
  publishedValue,
} from './data-guards';
import type { Registry } from './indicator-registry';

export interface PolicyTopic {
  slug: string;
  label: string;
}

/** Legislation-specific topic tags that are not data domains. */
export const POLICY_TOPICS: PolicyTopic[] = [
  { slug: 'civil_rights', label: 'Civil Rights' },
  { slug: 'other', label: 'Other' },
];

/** Every slug a bill can carry in `domains` and a filter chip can toggle. */
export const FILTER_DOMAINS: string[] = [...CANONICAL_DOMAINS];

const POLICY_SLUGS = new Set(POLICY_TOPICS.map(t => t.slug));
const DOMAIN_SLUGS = new Set(FILTER_DOMAINS);

export function isDataDomain(slug: string): boolean {
  return DOMAIN_SLUGS.has(slug);
}

export function isPolicyTopic(slug: string): boolean {
  return POLICY_SLUGS.has(slug);
}

/** Reader label for a bill domain tag or filter chip; never the raw slug. */
export function topicLabel(slug: string): string {
  const t = POLICY_TOPICS.find(p => p.slug === slug);
  return t ? t.label : domainLabel(slug);
}

/** 'Policy & Legislation' (a catch-all in the old tagger) is folded into 'other'. */
const TOPIC_ALIASES: Record<string, string> = {
  policy_legislation: 'other',
  policy_and_legislation: 'other',
  civil_right: 'civil_rights',
  child_and_family_welfare: 'child_family_welfare',
};

/**
 * Resolve any spelling of a bill domain / filter to a filter slug, or null when it is neither a canonical
 * domain nor a policy topic. Accepts slugs ('workforce', 'justice'), display names ('Criminal Justice',
 * 'Social Services', 'Child & Family Welfare') and mixed case.
 */
const RESOLVE_CACHE = new Map<string, string | null>();

export function resolveBillDomain(raw: string | null | undefined): string | null {
  const key = raw ?? '';
  const hit = RESOLVE_CACHE.get(key);
  if (hit !== undefined) return hit;
  const out = resolveBillDomainUncached(key);
  RESOLVE_CACHE.set(key, out);
  return out;
}

function resolveBillDomainUncached(raw: string): string | null {
  const norm = raw
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!norm) return null;
  const topic = TOPIC_ALIASES[norm] ?? norm;
  if (POLICY_SLUGS.has(topic)) return topic;
  const c = canonicalDomain(topic);
  return DOMAIN_SLUGS.has(c) ? c : null;
}

/** Resolve a list of raw tags, dropping unknowns and duplicates. */
export function resolveBillDomains(raw: Array<string | null | undefined>): string[] {
  const out: string[] = [];
  for (const r of raw) {
    const d = resolveBillDomain(r);
    if (d && !out.includes(d)) out.push(d);
  }
  return out;
}

/** `?domains=justice,workforce` / `?domain=health` -> filter slugs, aliases resolved, unknowns dropped. */
export function parseDomainParam(value: string | null | undefined): string[] {
  if (!value) return [];
  return resolveBillDomains(value.split(/[,;|]/));
}

/** Read the domain filter from a URL query string (`?domains=` wins over `?domain=`). */
export function domainsFromSearch(search: string): string[] {
  const p = new URLSearchParams(search);
  return parseDomainParam(p.get('domains') ?? p.get('domain'));
}

// ─── equity-gap cards ────────────────────────────────────────────────────────────

/** The equity-gap file scores housing and infrastructure together under one key. */
const GAP_MERGES: Record<string, string[]> = {
  housing_infrastructure: ['housing', 'infrastructure'],
};

/** Canonical domains an equity-gap entry covers (usually one; housing_infrastructure covers two). */
export function gapCovers(gapDomain: string): string[] {
  const raw = (gapDomain ?? '').trim().toLowerCase();
  if (GAP_MERGES[raw]) return GAP_MERGES[raw];
  const c = canonicalDomain(raw);
  return DOMAIN_SLUGS.has(c) ? [c] : [];
}

/** Does any of the active domain filters touch this equity-gap entry? */
export function gapMatchesFilter(gapDomain: string, filter: string[]): boolean {
  const covers = gapCovers(gapDomain);
  return covers.some(d => filter.includes(d));
}

export interface GapEntryLike {
  domain: string;
}

export interface GapCoverage {
  /** the 14 canonical domains (single source of truth for "N domains" copy) */
  domains: number;
  /** how many scored cards the equity-gap file has */
  scored: number;
  /** canonical domains with no score card */
  unscored: string[];
  /** reader names of the merged cards, e.g. ['Housing and Infrastructure'] */
  merged: string[];
}

export function gapCoverage(gaps: GapEntryLike[]): GapCoverage {
  const covered = new Set<string>();
  const merged: string[] = [];
  for (const g of gaps) {
    const c = gapCovers(g.domain);
    c.forEach(d => covered.add(d));
    if (c.length > 1) merged.push(c.map(domainLabel).join(' and '));
  }
  return {
    domains: CANONICAL_DOMAINS.length,
    scored: gaps.length,
    unscored: CANONICAL_DOMAINS.filter(d => !covered.has(d)),
    merged,
  };
}

/** "Nebraska statewide · 14 domains · 13 scores (Housing and Infrastructure scored together)" */
export function gapPanelSubtitle(gaps: GapEntryLike[]): string {
  const cov = gapCoverage(gaps);
  const parts = [`Nebraska statewide · ${cov.domains} domains`];
  if (cov.scored !== cov.domains && cov.merged.length > 0) {
    parts.push(`${cov.scored} scores (${cov.merged.join(', ')} scored together)`);
  }
  return parts.join(' · ');
}

/**
 * The precomputed "rate ratio" of an equity-gap card (highest race group, from legislation_equity_gaps.json) as
 * a displayable number, or null ("n/a"). The group and reference rows it was divided from are not shipped to
 * this page, so safeRateRatio (which divides two rows) cannot recompute it; the value is instead validated the
 * way safeRateRatio validates its result: routed through publishedValue (a suppression marker / non-numeric
 * string is null) and required to be finite and > 0, so a missing, zero, negative, Infinity or NaN value never
 * prints as 0.00x / Infinity / NaN. Pass a raw group/ref pair to safeRateRatio wherever the rows are available.
 */
export function gapRatio(maxRr: number | string | null | undefined): number | null {
  if (maxRr == null) return null;
  const r = publishedValue({ value: maxRr });
  return r != null && Number.isFinite(r) && r > 0 ? r : null;
}

/** "1.77x" or "n/a". */
export function formatGapRatio(maxRr: number | string | null | undefined): string {
  const r = gapRatio(maxRr);
  return r == null ? 'n/a' : `${r.toFixed(2)}×`;
}

// ─── race basis ─────────────────────────────────────────────────────────────────

/**
 * Registry ids to hand <RaceBasisNote> for the domains on screen: shown (not hidden, not superseded) indicators
 * that carry a race breakdown. Defensive: a registry that is not shaped as expected yields [].
 */
export function raceIndicatorIdsForDomains(
  registry: Pick<Registry, 'ids' | 'get'> | null | undefined,
  domains: string[],
): string[] {
  if (!registry) return [];
  const want = new Set(domains.map(d => canonicalDomain(d)));
  try {
    return registry.ids().filter(id => {
      const m = registry.get(id);
      if (!m || m.hidden || m.supersededBy || m.comparableAcrossRaces === false) return false;
      return want.has(canonicalDomain(m.domain));
    });
  } catch {
    return [];
  }
}

// ─── links ──────────────────────────────────────────────────────────────────────

/** /analyze/<route> directories that exist, by canonical domain. Domains without a page go to the analyze index. */
const ANALYZE_ROUTE: Record<string, string> = {
  economics: 'economics',
  education: 'education',
  health: 'health',
  housing: 'housing',
  infrastructure: 'infrastructure',
  demographics: 'demographics',
  civic: 'civic',
  criminal_justice: 'justice',
  social_services: 'social-services',
  child_family_welfare: 'child-family-welfare',
  health_insurance: 'health-insurance',
  environmental_health: 'environmental-health',
  workforce_development: 'workforce-development',
};

export function analyzeHref(domain: string): string {
  const route = ANALYZE_ROUTE[canonicalDomain(domain)];
  return route ? `/analyze/${route}` : '/analyze';
}

/** /results takes `domains=` (plural); only data domains are valid there. */
export function resultsHref(domain: string): string | null {
  const c = canonicalDomain(domain);
  return DOMAIN_SLUGS.has(c) ? `/results?domains=${encodeURIComponent(c)}` : null;
}
