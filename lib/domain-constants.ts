/**
 * Domain list for pickers and labels. The CANONICAL list is public/data/domains_meta.json (14 subject
 * domains, one source for the registry, the shards and the catalog); this file only adds reader labels.
 * 'housing_infrastructure' and 'civic_engagement' are DISPLAY aliases (merged tabs / older names): they label
 * a row but are not options. Non-subject tags that older code still passes to DOMAIN_LABELS (urban, legal,
 * forecasting, ...) keep a label there so callers never print a raw slug, but are never offered as a domain.
 */
import { CANONICAL_DOMAINS as CANONICAL_SLUGS, domainLabel } from './data-guards';

export const CANONICAL_DOMAINS: { value: string; label: string }[] =
  CANONICAL_SLUGS.map(value => ({ value, label: domainLabel(value) }));

export const DOMAIN_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'All domains' },
  ...CANONICAL_DOMAINS,
];

export const DOMAIN_SLUGS: string[] = CANONICAL_DOMAINS.map(d => d.value);

/** Label-only entries: display aliases and the non-subject tags analyze tools and older data still carry. */
const LABEL_ONLY: Record<string, string> = {
  workforce: 'Workforce Development',
  housing_infrastructure: 'Housing & Infrastructure',
  civic_engagement: 'Civic Engagement',
  civic_expansion: 'Civic Expansion',
  urban: 'Housing & Urban Development',
  construction: 'Construction & Contracting',
  legal: 'Contract & Civil Rights Law',
  geographic_spatial: 'Geographic & Spatial',
  forecasting: 'Forecasting & Trends',
  grants: 'Grant Writing',
  zcta: 'ZIP Code (ZCTA)',
  population: 'Population',
  other: 'Other',
};

export const DOMAIN_LABELS: Record<string, string> = {
  ...LABEL_ONLY,
  ...Object.fromEntries(CANONICAL_DOMAINS.map(o => [o.value, o.label])),
};
