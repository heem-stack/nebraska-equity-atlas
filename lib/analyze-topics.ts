/**
 * The topics of the 7 Phase 2 and 4 Phase 3 data releases, as Analyze shows them (R-2 a10).
 *
 * Analyze's 83 curated cards read a fixed list of series. The Phase 2 and 3 topics (births, deaths, cancer, providers and EMS, disability and
 * developmental disabilities, Medicaid, environment, education, demographics, workforce, economic development) hold several thousand more series that
 * Results, Compare, Downloads and Search already serve from the registry. Each Analyze page therefore lists, for its own topics, every registry
 * series of the topic and one or two headline measures read from the selected geography's shard. Nothing here is a figure: membership and headlines are
 * ids, and __tests__/p2-wiring-analyze-topics.test.ts checks them against the registry, the manifests and the Nebraska shard.
 *
 * Membership is by series id (the registry has no topic field): the Phase 2 topics and economic development by id prefix, education, demographics and
 * workforce by the registry domain of whatever the earlier topics do not own. A series belongs to the first topic that claims it.
 */

export interface AnalyzeTopic {
  id: string;
  /** reader name of the topic */
  label: string;
  /** one sentence: what the topic holds */
  blurb: string;
  /** the Analyze domain pages that show the topic ('all' shows every topic) */
  analyzeDomains: readonly string[];
  /** one or two series of the topic, comparable across race groups, with a published Black and White figure for Nebraska */
  headline: readonly string[];
}

export const ANALYZE_TOPICS: readonly AnalyzeTopic[] = [
  { id: 'births', label: 'Births and infant health', blurb: 'Birth outcomes, prenatal care, infant deaths and maternal health, by race where the source publishes it.', analyzeDomains: ['health'], headline: ['nea_births_chr_lbw_pct', 'nea_births_chr_infant_death_rate'] },
  { id: 'deaths', label: 'Deaths and life expectancy', blurb: 'Death rates by cause, overdose, injury and life expectancy, by race where the source publishes it.', analyzeDomains: ['health'], headline: ['nea_vital_cdi_heart_disease_death_rate', 'nea_vital_chr_drug_overdose_death_rate'] },
  { id: 'cancer', label: 'Cancer', blurb: 'Cancer cases, deaths, stage at diagnosis and screening.', analyzeDomains: ['health'], headline: ['cancer.incidence_rate_5yr.all_sites', 'cancer.mortality_rate_5yr.all_sites'] },
  { id: 'providers-ems', label: 'Health care providers and emergency medical services', blurb: 'Provider supply, shortage areas, facilities, and distance to hospitals, clinics and ambulance bases.', analyzeDomains: ['health'], headline: ['nea_prov_access_primary_care_site_beyond_10mi_share', 'nea_prov_access_hospital_beyond_30mi_share'] },
  { id: 'disability-dd', label: 'Disability and developmental disabilities', blurb: 'Disability by type and age, benefits, special education, and services for people with developmental disabilities.', analyzeDomains: ['health'], headline: ['acs5_b18101_disability_pct', 'acs5_b18102_hearing_pct'] },
  { id: 'medicaid', label: 'Medicaid, Medicare and health insurance', blurb: 'Coverage, enrollment, managed care, quality and spending in public and private health insurance.', analyzeDomains: ['health_insurance'], headline: ['nea_hi_acs1_c27001_uninsured_pct', 'nea_hi_acs_c27001_uninsured_under18_pct'] },
  { id: 'environment', label: 'Environment and environmental health', blurb: 'Air, water, hazards, facilities and environmental justice indexes.', analyzeDomains: ['health', 'urban'], headline: ['nea_env_pm25_exposure_by_race', 'nea_env_nri_high_heat_risk_share_by_race'] },
  { id: 'education', label: 'Education', blurb: 'Enrollment, attendance, test results, graduation, school finance, discipline and higher education.', analyzeDomains: ['education'], headline: ['nea_edu_nde_chronic_absent_pct', 'nea_edu_edfacts_acgr_pct_pooled3yr'] },
  { id: 'demographics', label: 'Demographics', blurb: 'Population, age, households, language, nativity and ancestry. These are counts and shares of who lives where, not gaps between groups.', analyzeDomains: ['demographics'], headline: [] },
  { id: 'workforce', label: 'Workforce and jobs', blurb: 'Employment, earnings, hiring, industries and job flows.', analyzeDomains: ['workforce_development'], headline: ['wf_acs_ftyr_worker_share', 'wf_acs_ftyr_low_earnings_share'] },
  { id: 'econ-dev', label: 'Economic development', blurb: 'Businesses and their owners, business formation, federal awards, designated areas and broadband.', analyzeDomains: ['economics'], headline: ['econdev_acs1_b28009_persons_computer_broadband_pct', 'econdev_acs1_b28009_persons_no_computer_pct'] },
];

/** the Phase 2 topics and economic development, by id */
const BY_ID: ReadonlyArray<[string, RegExp]> = [
  ['births', /^nea_births_/],
  ['deaths', /^nea_vital_|^health\.(?:heart_disease|stroke)_mortality/],
  ['cancer', /^cancer\.|^places_(?:cancer|colon_screen|mammouse|paptest)|^brfss\.ever_told_cancer|^brfss_q\.(?:mam502y|rfblds2|rfmam2y|rfpap32|rfpsa2y|rfsigm2)$/],
  ['providers-ems', /^nea_prov_/],
  ['disability-dd', /^dd\.|^acs5_[bc]18\d|^places_(?:disability|hearing|vision|cognition|mobility|selfcare|indeplive)/],
  ['medicaid', /^nea_mcd_|^nea_hi_|^nea_medicare_/],
  ['environment', /^nea_env_/],
  ['econ-dev', /^(?:econdev_|abs_|cbp_|eidl_|ppp_|sba504_|sba7a_|nonemployer_|fcc477_)/],
  ['workforce', /^(?:wf_|bls_|qcew_|dol_|qwi_|lodes_|j2j_)/],
];
/** education, demographics and workforce: the registry domain of what no earlier topic claimed */
const BY_DOMAIN: Readonly<Record<string, string>> = { education: 'education', demographics: 'demographics', workforce: 'workforce' };

/** the topic a registry series belongs to, or null (the registry domain is the series' own, e.g. 'education', 'workforce_development') */
export function topicOf(id: string, domain?: string | null): string | null {
  for (const [topic, re] of BY_ID) if (re.test(id)) return topic;
  const d = (domain ?? '').toLowerCase();
  return BY_DOMAIN[d === 'workforce_development' ? 'workforce' : d] ?? null;
}

/** the topics an Analyze domain page shows: its own, or every topic on "all" */
export function topicsForDomain(analyzeDomain: string): AnalyzeTopic[] {
  return analyzeDomain === 'all' ? [...ANALYZE_TOPICS] : ANALYZE_TOPICS.filter((t) => t.analyzeDomains.includes(analyzeDomain));
}

type RegistryDoc = Record<string, { domain: string; hidden?: boolean; supersededBy?: string }>;

/** every visible series of a topic in a registry document (hidden and superseded series are never listed), in id order */
export function topicSeriesIds(topicId: string, indicators: RegistryDoc): string[] {
  const out: string[] = [];
  for (const id of Object.keys(indicators)) {
    const m = indicators[id];
    if (m.hidden || m.supersededBy) continue;
    if (topicOf(id, m.domain) === topicId) out.push(id);
  }
  return out.sort();
}

/** the same list from a loaded registry object (ids() and get()) */
export function topicSeriesOf(topicId: string, registry: { ids(): string[]; get(id: string): { domain: string; hidden?: boolean; supersededBy?: string } | undefined }): string[] {
  const out: string[] = [];
  for (const id of registry.ids()) {
    const m = registry.get(id);
    if (!m || m.hidden || m.supersededBy) continue;
    if (topicOf(id, m.domain) === topicId) out.push(id);
  }
  return out;
}
