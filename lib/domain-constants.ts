export const DOMAIN_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'All domains' },
  { value: 'education', label: 'Education' },
  { value: 'health', label: 'Health' },
  { value: 'economics', label: 'Economics' },
  { value: 'social_justice', label: 'Social Justice' },
  { value: 'criminal_justice', label: 'Criminal Justice' },
  { value: 'civic_engagement', label: 'Civic Engagement' },
  { value: 'civic', label: 'Civic' },
  { value: 'civic_expansion', label: 'Civic Expansion' },
  { value: 'workforce_development', label: 'Workforce Development' },
  { value: 'demographics', label: 'Demographics' },
  { value: 'social_services', label: 'Social Services' },
  { value: 'housing', label: 'Housing' },
  { value: 'housing_infrastructure', label: 'Housing & Infrastructure' },
  { value: 'urban', label: 'Housing & Urban Development' },
  { value: 'construction', label: 'Construction & Contracting' },
  { value: 'infrastructure', label: 'Infrastructure' },
  { value: 'environmental_health', label: 'Environmental Health' },
  { value: 'health_insurance', label: 'Health Insurance' },
  { value: 'child_family_welfare', label: 'Child & Family Welfare' },
  { value: 'legal', label: 'Contract & Civil Rights Law' },
  { value: 'geographic_spatial', label: 'Geographic & Spatial' },
  { value: 'forecasting', label: 'Forecasting & Trends' },
  { value: 'grants', label: 'Grant Writing' },
  { value: 'zcta', label: 'ZIP Code (ZCTA)' },
  { value: 'population', label: 'Population' },
  { value: 'other', label: 'Other' },
];

export const DOMAIN_LABELS: Record<string, string> = Object.fromEntries(
  DOMAIN_OPTIONS.filter(o => o.value).map(o => [o.value, o.label])
);

export const CANONICAL_DOMAINS: { value: string; label: string }[] =
  DOMAIN_OPTIONS.filter(o => o.value);

export const DOMAIN_SLUGS: string[] = CANONICAL_DOMAINS.map(d => d.value);
