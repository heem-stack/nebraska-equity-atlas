/**
 * The ONE source of indicator labels for the /analyze tools (Round 9, F1).
 *
 * A tool, a table row and a geography note name an indicator through indicatorLabel(id, preferred): the label the data itself carries
 * (preferred), else the labels file below (the wording the statewide cards use), else the registry label of a county / city series
 * (LOCAL_SERIES.label, copied from indicator_registry.json, which is too large to load in the browser; __tests__/analyze-labels.test.ts
 * checks the copy against the registry). It returns null for an id nobody labelled: the caller then leaves the line out instead of
 * printing a humanised id such as "Acs5 2024.unemployment rate".
 */
import { LOCAL_SERIES } from '@/lib/analyze-geo-shard';
import INDICATOR_OPTIONS from '@/public/data/analyze_indicator_options.json';

export const INDICATOR_LABELS: Record<string, string> = {
  // Legacy keys
  'PH_2': 'Health Outcomes Score',
  'HMDA_DENY_B': 'Mortgage Denial Rate (Black)',
  'EMP_UNEMP': 'Unemployment Rate',
  // Health
  'acs5_2024.uninsured': 'Uninsured Rate (%)',
  'health.allcause_mortality_age_adjusted': 'All-Cause Mortality (Age-Adjusted, per 100K)',
  'health.sahie_uninsured_allrace': 'Uninsured Rate — SAHIE (%)',
  'health.sahie_uninsured_allrace_r7': 'Uninsured Rate — SAHIE Region 7 (%)',
  'health.sahie_uninsured_allrace_2024': 'Uninsured Rate — SAHIE 2024 (%)',
  'health.low_birth_weight_allrace': 'Low Birth Weight Rate (%)',
  'health.aecf_low_birthweight_race': 'Low Birth Weight — AECF (%)',
  'health.medicaid_enrollee_race_share': 'Medicaid Enrollment Share by Race (%)',
  'health.usda_lila_black_share': 'Food Access Limited Areas — Black Share (%)',
  'health.hud_pit_ne_black_homelessness_rate': 'Homelessness Rate — Black Share (%)',
  // Education
  'acs5_2024.bachelor_s_or_higher_25': "Bachelor's Degree or Higher, Age 25+ (%)",
  'acs5_2024.bachelors_or_higher': "Bachelor's Degree or Higher (%)",
  'education.naep_grade4_math_race': 'NAEP Grade 4 Math Proficiency (%)',
  'education.naep_grade4_reading_race': 'NAEP Grade 4 Reading Proficiency (%)',
  'education.naep_grade8_math_race': 'NAEP Grade 8 Math Proficiency (%)',
  'education.naep_grade8_reading_race': 'NAEP Grade 8 Reading Proficiency (%)',
  'education.children_poverty_race': 'Children in Poverty (%)',
  'education.teens_not_in_school_not_grad_race': 'Teens Not in School & Not Graduated (%)',
  'education.nscas_ela_proficient_race': 'NSCAS ELA Proficiency (%)',
  'education.nscas_math_proficient_race': 'NSCAS Math Proficiency (%)',
  'education.nscas_science_proficient_race': 'NSCAS Science Proficiency (%)',
  'education.graduation_4yr_cohort_race': '4-Year Graduation Rate (%)',
  'education.students_disciplined_pct_race': 'Students Disciplined (%)',
  'education.absent_over_20_days_pct_race': 'Chronically Absent (>20 days, %)',
  'education.ipeds_bachelors_share': "Bachelor's Degree Completions — IPEDS (%)",
  // Economics
  'acs5_2024.poverty_rate': 'Poverty Rate (%)',
  'acs5_2024.unemployment_rate': 'Unemployment Rate (%)',
  'acs5_2024.poverty': 'Poverty Rate (%)',
  'acs5_2024.homeownership': 'Homeownership Rate (%)',
  'acs5_2024.median_household_income': 'Median Household Income ($)',
  'acs5_2024.per_capita_income': 'Per Capita Income ($)',
  'acs5_2024.median_earnings_workers_16': 'Median Earnings, Workers 16+ ($)',
  'acs5_2024.snap_households': 'SNAP Recipient Households (%)',
  'acs5_2024.median_home_value': 'Median Home Value ($)',
  'acs5_2024.broadband_subscription': 'Broadband Subscription Rate (%)',
  'acs5_2024.female_householder_no_spouse_households': 'Female-Headed Households, No Spouse (%)',
  'acs5_2024.moved_in_past_year': 'Moved in Past Year — Residential Mobility (%)',
  'acs5_2024.public_transit_commute': 'Public Transit Commute (%)',
  'economics.unemployment_race_epi': 'Unemployment Rate — EPI (%)',
  'economics.abs_employer_firms_share_race': 'Employer-Owned Firms Share by Race (%)',
  'economics.hmda_home_purchase_denial_race_2024': 'Mortgage Denial Rate 2024 (%)',
  'economics.hmda_home_purchase_denial_race_2025': 'Mortgage Denial Rate 2025 (%)',
  'economics.eeo1_share_all_employees': 'Share of All Employees — EEO-1 (%)',
  'economics.eeo1_share_executives': 'Share of Executive/Manager Roles — EEO-1 (%)',
  'acs_poverty_rate': 'Poverty Rate (%)',
  // Social Justice & Criminal Justice
  'social_justice.jail_booking_race_share': 'Jail Booking Share by Race (%)',
  'social_justice.juvenile_placement_race_share': 'Juvenile Placement Share by Race (%)',
  'social_justice.nibrs_victims_share_race': 'Crime Victims Share by Race (NIBRS, %)',
  'social_justice.nibrs_offenders_share_race': 'Known Offenders Share by Race (NIBRS, %)',
  'social_justice.nibrs_arrestees_share_race': 'Arrestees Share by Race (NIBRS, %)',
  'social_justice.vera_ne_jail_population_black_vs_white': 'Jail Incarceration Rate Ratio (Racial)',
  // Housing
  'housing.pit_overall_homeless_representation_ratio': 'Homelessness Representation Ratio',
  // Population / Demographics
  'acs5_2024.population': 'Total Population',
  'acs5_2024.median_age': 'Median Age (years)',
  'population.nebraska_total_2023': 'Nebraska Total Population 2023',
  'population.race_share_2023': 'Population Share by Race 2023 (%)',
  // Civic
  'civic.voter_registration': 'Voter Registration Rate (%)',
  'civic.voter_turnout': 'Voter Turnout Rate (%)',
  // Health (additional)
  'health.uninsured_rate': 'Uninsured Rate (%)',
  // Economics (shortcodes / legacy)
  'homeownership_rate': 'Homeownership Rate (%)',
  'median_household_income': 'Median Household Income ($)',
  'per_capita_income': 'Per Capita Income ($)',
  'poverty_rate': 'Poverty Rate (%)',
  'unemployment_rate': 'Unemployment Rate (%)',
  'occupational_representation': 'Occupational Representation (%)',
  'internet_access': 'Internet Access Rate (%)',
  'foreign_born': 'Foreign-Born Population (%)',
  // ACS shortcodes with labels from data
  'acs_bachelors_or_higher': "Bachelor's Degree or Higher (%)",
  'acs_homeownership_rate': 'Homeownership Rate (%)',
  'acs_median_household_income': 'Median Household Income ($)',
  'acs_total_population': 'Total Population',
  'acs_unemployment_rate': 'Unemployment Rate (%)',
  // Education ? CRDC discipline indicators
  'iss_suspension': 'In-School Suspension Rate (%)',
  'oos_suspension_1': 'Out-of-School Suspension — 1 Instance (%)',
  'oos_suspension_multiple': 'Out-of-School Suspension — Multiple Instances (%)',
  'expulsion_rate': 'Expulsion Rate (%)',
  'expulsion_no_ed': 'Expulsion Without Educational Services (%)',
  'law_referral': 'Law Enforcement Referral Rate (%)',
  'school_arrest': 'School-Based Arrest Rate (%)',
  'restraint_seclusion': 'Restraint & Seclusion Rate (%)',
  'grade_retention': 'Grade Retention Rate (%)',
  'specialed_oos_suspension': 'Special Ed Out-of-School Suspension (%)',
  'specialed_removal_events': 'Special Ed Removal Events (%)',
  // Education ? course enrollment (CRDC)
  'ap_enrollment': 'AP Course Enrollment Rate (%)',
  'algebra1_enrollment': 'Algebra I Enrollment Rate (%)',
  'algebra2_enrollment': 'Algebra II Enrollment Rate (%)',
  'biology_enrollment': 'Biology Enrollment Rate (%)',
  'chemistry_enrollment': 'Chemistry Enrollment Rate (%)',
  'physics_enrollment': 'Physics Enrollment Rate (%)',
  'calculus_enrollment': 'Calculus Enrollment Rate (%)',
  'computer_science_enrollment': 'Computer Science Enrollment Rate (%)',
  'geometry_enrollment': 'Geometry Enrollment Rate (%)',
  'gifted_talented': 'Gifted & Talented Program Enrollment Rate (%)',
  'dual_enrollment': 'Dual Enrollment Rate (%)',
  'sat_act': 'SAT/ACT Participation Rate (%)',
  // Demographics shortcodes -- real names confirmed against each code's own `indicator`
  // field in geo_indicators_demographics_canonical.json (not a guess; cv('DEM002') etc.
  // below are already used as popGrowth/foreignBorn/lingIso, confirming these meanings).
  'DEM001': 'Population Share by Race',
  'DEM002': 'Population Growth, 2010–2020',
  'DEM003': 'Median Age by Race',
  'DEM004': 'Foreign-Born Rate by Race',
  'DEM005': 'Linguistic Isolation by Race',
  // Social Services shortcodes -- real names from downloads_meta.json's catalog, confirmed
  // against each code's own `indicator` field in geo_indicators_social_services_allrace.json.
  'SS001': 'Poverty Rate by Race',
  'SS002': 'Child Poverty Rate by Race',
  'SS003': 'SNAP Participation Rate by Race',
  'SS005': 'Housing Instability (Renter Share) by Race',
  'SS006': 'Disability Rate by Race',
  // Workforce shortcodes -- real names from downloads_meta.json's catalog, confirmed against
  // each code's own `indicator` field in geo_indicators_workforce_allrace.json.
  'WF001': 'Unemployment Rate',
  'WF002': 'Employment-Population Ratio',
  'WF003': 'Labor Force Participation Rate',
  'WF004': 'Median Earnings (Full-Time Workers)',
  'WF005': 'Poverty Rate',
  'WF006': 'Occupation Segregation Index',
  'WF007': 'Blue-Collar Occupation Concentration',
  'WF008': 'Wage Gap (Relative to White Median)',
};

/** registry label of every tool-side id that has a county / city series */
export const LOCAL_ID_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  LOCAL_SERIES.flatMap((s) => s.analyzeIds.map((id) => [id, s.label] as const)),
);

const OPTION_LABELS: ReadonlyMap<string, string> = new Map(INDICATOR_OPTIONS.indicators.map((i) => [i.id, i.label]));

/** reader label of an indicator id, or null when no source names it */
export function indicatorLabel(id: string, preferred?: string | null): string | null {
  const p = preferred?.trim();
  if (p) return p;
  return INDICATOR_LABELS[id] ?? OPTION_LABELS.get(id) ?? LOCAL_ID_LABELS[id] ?? null;
}
