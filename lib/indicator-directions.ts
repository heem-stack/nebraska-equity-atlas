/**
 * indicator-directions.ts — Per-indicator equity direction classification
 *
 * For each indicator in public/data/canonical_extended_allrace.json, this
 * module records whether a HIGHER or LOWER value represents a BETTER outcome
 * for the population.
 *
 * Classification rules applied:
 *   higher_better: income, wages, employment rate, education attainment,
 *                  business ownership, homeownership, test scores,
 *                  broadband access, graduation rates, representation in
 *                  leadership/employment
 *
 *   lower_better:  poverty rate, unemployment rate, uninsured rate,
 *                  mortality rate, disease prevalence, incarceration rate,
 *                  arrest rate, infant mortality, low birth weight,
 *                  housing cost burden, eviction rate, chronic absenteeism,
 *                  disconnected youth, homelessness, mortgage denial rates,
 *                  student discipline rates, demographic stress indicators
 *
 * Unknown indicators default to 'lower_better' (conservative assumption:
 * disparity implies worse outcome for Black population by default, consistent
 * with AHRQ NHDR 2023 analysis convention).
 *
 * Sources:
 *   - AHRQ NHDR 2023 Measure Definitions (Table A-1)
 *   - Healthy People 2030 Objectives — HHS ODPHP 2022
 *   - RWJF County Health Rankings 2024 Technical Notes
 *   - Annie E. Casey Foundation KIDS COUNT Data Center methodology
 *   - CDC WISQARS / NCHS mortality data standards
 */

export type IndicatorDirection = 'higher_better' | 'lower_better';

export const INDICATOR_DIRECTION_MAP: Record<string, IndicatorDirection> = {
  // ── ACS 5-Year Estimates ──────────────────────────────────────────────────
  // Educational attainment: higher = better
  'acs5_2024.bachelor_s_or_higher_25': 'higher_better',
  // Digital equity: broadband access — higher = better
  'acs5_2024.broadband_subscription': 'higher_better',
  // Female-headed households: proxy for household economic stress — lower = better
  'acs5_2024.female_householder_no_spouse_households': 'lower_better',
  // Homeownership: wealth-building indicator — higher = better
  'acs5_2024.homeownership': 'higher_better',
  // Median age: demographic indicator, no equity direction — default lower_better
  'acs5_2024.median_age': 'lower_better',
  // Wages: higher = better
  'acs5_2024.median_earnings_workers_16': 'higher_better',
  // Home equity/asset value: higher = better for owners
  'acs5_2024.median_home_value': 'higher_better',
  // Income: higher = better
  'acs5_2024.median_household_income': 'higher_better',
  // Residential mobility/instability: high turnover correlates with housing instability — lower = better
  'acs5_2024.moved_in_past_year': 'lower_better',
  // Income: higher = better
  'acs5_2024.per_capita_income': 'higher_better',
  // Population count: demographic baseline, no directional equity interpretation — default lower_better
  'acs5_2024.population': 'lower_better',
  // Poverty: lower = better
  'acs5_2024.poverty_rate': 'lower_better',
  // Public transit commute: proxy for car-access inequality — lower = better (fewer forced to use transit)
  'acs5_2024.public_transit_commute': 'lower_better',
  // Food insecurity/poverty proxy: lower = better
  'acs5_2024.snap_households': 'lower_better',
  // Uninsured rate: lower = better
  'acs5_2024.uninsured': 'lower_better',

  // ── Economics ────────────────────────────────────────────────────────────
  // Business ownership / employer firm share: higher = better (AECF, SBA data)
  'economics.abs_employer_firms_share_race': 'higher_better',
  // Share of all employees (EEO-1): higher representation = better
  'economics.eeo1_share_all_employees': 'higher_better',
  // Share of executives/managers: higher representation = better
  'economics.eeo1_share_executives': 'higher_better',
  // Mortgage denial rate: lower = better (less discriminatory lending)
  'economics.hmda_home_purchase_denial_race_2024': 'lower_better',
  // Mortgage denial rate: lower = better
  'economics.hmda_home_purchase_denial_race_2025': 'lower_better',
  // Unemployment rate (EPI methodology): lower = better
  'economics.unemployment_race_epi': 'lower_better',

  // ── Education ────────────────────────────────────────────────────────────
  // Chronic absenteeism: lower = better (CDC Healthy Schools standard)
  'education.absent_over_20_days_pct_race': 'lower_better',
  // Children in poverty: lower = better
  'education.children_poverty_race': 'lower_better',
  // 4-year graduation cohort rate: higher = better
  'education.graduation_4yr_cohort_race': 'higher_better',
  // College completion share (IPEDS): higher = better
  'education.ipeds_bachelors_share': 'higher_better',
  // NAEP Grade 4 Math scale score: higher = better (HP2030 EDU-07)
  'education.naep_grade4_math_race': 'higher_better',
  // NAEP Grade 4 Reading scale score: higher = better (HP2030 EDU-08)
  'education.naep_grade4_reading_race': 'higher_better',
  // NAEP Grade 8 Math scale score: higher = better (HP2030 EDU-07)
  'education.naep_grade8_math_race': 'higher_better',
  // NAEP Grade 8 Reading scale score: higher = better (HP2030 EDU-08)
  'education.naep_grade8_reading_race': 'higher_better',
  // NSCAS ELA proficiency rate: higher = better
  'education.nscas_ela_proficient_race': 'higher_better',
  // NSCAS Math proficiency rate: higher = better
  'education.nscas_math_proficient_race': 'higher_better',
  // NSCAS Science proficiency rate: higher = better
  'education.nscas_science_proficient_race': 'higher_better',
  // Students receiving disciplinary action: lower = better (overrepresentation is harm)
  'education.students_disciplined_pct_race': 'lower_better',
  // Disconnected youth (not in school, no diploma): lower = better
  'education.teens_not_in_school_not_grad_race': 'lower_better',

  // ── Health ───────────────────────────────────────────────────────────────
  // Low birth weight rate: lower = better (HP2030 MICH-25)
  'health.aecf_low_birthweight_race': 'lower_better',
  // Age-adjusted all-cause mortality rate: lower = better (HP2030 DH-01)
  'health.allcause_mortality_age_adjusted': 'lower_better',
  // Low birth weight prevalence: lower = better
  'health.low_birth_weight_allrace': 'lower_better',
  // Medicaid enrollment share: proxy for economic vulnerability — lower = better
  'health.medicaid_enrollee_race_share': 'lower_better',
  // Uninsured rate (SAHIE): lower = better (HP2030 AHS-01)
  'health.sahie_uninsured_allrace': 'lower_better',
  // Uninsured rate 2024: lower = better
  'health.sahie_uninsured_allrace_2024': 'lower_better',
  // Uninsured rate Region 7: lower = better
  'health.sahie_uninsured_allrace_r7': 'lower_better',

  // ── Housing ──────────────────────────────────────────────────────────────
  // Homelessness representation ratio (PIT): lower = better (less overrepresentation)
  'housing.pit_overall_homeless_representation_ratio': 'lower_better',
  // NEA homeownership rate (longitudinal): higher = better (wealth-building)
  'nea_homeownership_20230207': 'higher_better',
  // ACS 5-yr homeownership rate: higher = better
  'acs5_2023_b25003_homeownership_rate': 'higher_better',

  // ── Economics (new pipeline indicators) ─────────────────────────────────
  // NEA median hourly wages age 25–64: higher = better
  'nea.median_hourly_wages_25_64': 'higher_better',
  // NEA share of workers earning above $15/hr: higher = better
  'nea.workers_earning_above_15hr': 'higher_better',
  // NEA employer business ownership per 100 labor force: higher = better
  'nea.business_ownership_per_100lf': 'higher_better',
  // QWI average annual earnings: higher = better
  'qwi.avg_annual_earnings': 'higher_better',
  // QWI average employment count: higher = better
  'qwi.avg_employment': 'higher_better',
  // NEA QWI average quarterly earnings (EarnS from BLS QWI): higher = better
  'nea.qwi_avg_quarterly_earnings': 'higher_better',
  // NEA business revenue per firm in USD: higher = better (SBA/ABS methodology)
  'nea.business_revenue_per_firm': 'higher_better',
  // NEA future-ready jobs percentage: higher = better (high-wage, high-demand occupations)
  'nea.future_ready_jobs_pct': 'higher_better',
  // NEA occupational employment share (minority representation in occupations): higher = better
  'nea.occupational_employment_share': 'higher_better',

  // ── Poverty (new pipeline indicators) ───────────────────────────────────
  // NEA poverty rate at 100% FPL: lower = better (HP2030 EMC-01 convention)
  'nea.poverty_rate': 'lower_better',
  // NEA poverty rate at 200% FPL (deep poverty proxy): lower = better
  'nea.poverty_200pct': 'lower_better',
  // NEA poverty rate among young adults 18–24 at 150% FPL: lower = better
  'nea.poverty_young_adults': 'lower_better',
  // NEA poverty rate among working-age adults 25–64 at 150% FPL: lower = better
  'nea.poverty_working_age': 'lower_better',
  // NEA poverty rate among seniors 65+ at 150% FPL: lower = better
  'nea.poverty_seniors': 'lower_better',
  // NEA share of students in high-poverty schools (NCES): lower = better
  'nea.school_poverty_high': 'lower_better',

  // ── Health (new pipeline indicators) ────────────────────────────────────
  // Life expectancy: higher = better (HP2030 DH-01)
  'nea_life_expectancy_20221216': 'higher_better',
  // Flu vaccination rate: higher = better (HP2030 IID-12)
  'brfss.flu_shot_or_spray_past_12_months': 'higher_better',

  // ── Education (new pipeline indicators) ─────────────────────────────────
  // Preschool enrollment rate by race: higher = better (HP2030 EMC-01)
  'education.preschool_enrollment_race': 'higher_better',

  // ── BRFSS socioeconomic ──────────────────────────────────────────────────
  // Share with household income ≥$100k: higher = better
  'brfss.household_income_100000_or_more': 'higher_better',
  // College graduate rate: higher = better
  'brfss.college_graduate': 'higher_better',

  // ── Population (demographic baselines) ───────────────────────────────────
  // Total population count: demographic baseline, no directional equity interpretation
  'population.nebraska_total_2023': 'lower_better',
  // Race share: demographic baseline, no directional equity interpretation
  'population.race_share_2023': 'lower_better',

  // ── Social Justice / Criminal Justice ────────────────────────────────────
  // Jail booking share by race: lower = better (less overrepresentation)
  'social_justice.jail_booking_race_share': 'lower_better',
  // Juvenile placement share: lower = better (less overrepresentation)
  'social_justice.juvenile_placement_race_share': 'lower_better',
  // Arrest share by race (NIBRS): lower = better
  'social_justice.nibrs_arrestees_share_race': 'lower_better',
  // Offender share by race (NIBRS): lower = better
  'social_justice.nibrs_offenders_share_race': 'lower_better',
  // Victim share by race (NIBRS): lower = better (victimization is harm)
  'social_justice.nibrs_victims_share_race': 'lower_better',
};

/**
 * Returns the equity direction for a given indicator_id.
 * Defaults to 'lower_better' for unknown indicators (conservative assumption).
 */
export function getIndicatorDirection(indicatorId: string): IndicatorDirection {
  return INDICATOR_DIRECTION_MAP[indicatorId] ?? 'lower_better';
}

/**
 * Returns the count of indicators classified as higher_better.
 * Used for audit/reporting purposes.
 */
export function countByDirection(): { higher_better: number; lower_better: number } {
  const entries = Object.values(INDICATOR_DIRECTION_MAP);
  return {
    higher_better: entries.filter(d => d === 'higher_better').length,
    lower_better: entries.filter(d => d === 'lower_better').length,
  };
}
