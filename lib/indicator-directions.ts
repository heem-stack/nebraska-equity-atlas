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
 * Unknown indicators default to 'neutral' (changed from 'lower_better' — a wrong directional
 * guess for an unmapped higher_better indicator silently inverts its equity-gap badge, which
 * is worse than reporting "direction unknown").
 *
 * Sources:
 *   - AHRQ NHDR 2023 Measure Definitions (Table A-1)
 *   - Healthy People 2030 Objectives — HHS ODPHP 2022
 *   - RWJF County Health Rankings 2024 Technical Notes
 *   - Annie E. Casey Foundation KIDS COUNT Data Center methodology
 *   - CDC WISQARS / NCHS mortality data standards
 */

export type IndicatorDirection = 'higher_better' | 'lower_better' | 'neutral';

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
  // Median age: demographic indicator with no equity direction. 2026-12-23 stat-disparity: was 'lower_better' (a younger
  // group is not "better off"); a directional label made every race gap on it a spurious disparity.
  'acs5_2024.median_age': 'neutral',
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
  // Population count: demographic baseline, no directional equity interpretation (2026-12-23: was 'lower_better')
  'acs5_2024.population': 'neutral',
  // Poverty: lower = better
  'acs5_2024.poverty_rate': 'lower_better',
  // Public transit commute: proxy for car-access inequality — lower = better (fewer forced to use transit)
  'acs5_2024.public_transit_commute': 'lower_better',
  // Food insecurity/poverty proxy: lower = better
  // SNAP receipt tracks need AND access, so a share of households receiving SNAP has no better/worse direction (stat-datawriter decision 2026-12-23)
  'acs5_2024.snap_households': 'neutral',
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

  // ── Legacy date-suffixed nea_* indicators (geo_indicators_other.json, workforce, etc.) ──
  // Employment rate: higher = better
  'nea_employment_20220725': 'higher_better',
  // Median wages: higher = better
  'nea_wages_median_20221021': 'higher_better',
  // Share earning above $15/hr: higher = better
  'nea_wages_15hr_20221122': 'higher_better',
  // Business ownership count/rate: higher = better
  'nea_business_ownership_20230111': 'higher_better',
  // Business revenue per firm: higher = better
  'nea_business_revenue_20230111_16ce93d': 'higher_better',
  // Occupational segregation index: lower = better (less segregation)
  'nea_occupation_segregation_20220718': 'lower_better',
  // Working poor rate: lower = better
  'nea_working_poor_20221207': 'lower_better',
  // Workforce participation rate: higher = better
  'nea_workforce_20220729': 'higher_better',
  // Air pollution index: lower = better
  'nea_air_pollution_20230309': 'lower_better',
  // Automation risk score: lower = better (less risk of job displacement)
  'nea_automation_risk_20230705': 'lower_better',
  // Vehicle access rate: higher = better (mobility)
  // Zero-vehicle household rate: lacking a vehicle is the adverse outcome (acs5_b25044_no_vehicle_pct is lower_better). 2026-12-23: was 'higher_better'.
  'nea_car_access_20230113': 'lower_better',
  // Disconnected youth (not in school or work): lower = better
  'nea_disconnected_youth_20230120': 'lower_better',
  // Diversity index: higher = better (more inclusive community)
  // Diversity index describes the population mix; no outcome is better (2026-12-23: was 'higher_better')
  'nea_diversity_index_20230109': 'neutral',
  // Rent burden rate: lower = better (less housing cost stress)
  'nea_eliminate_rent_burden_20221027': 'lower_better',
  // Future-ready jobs percentage: higher = better (high-wage, high-demand)
  'nea_future_ready_jobs_20230814': 'higher_better',
  // Income growth rate: higher = better
  'nea_income_growth_20230405': 'higher_better',
  // Income inequality (Gini-type): lower = better
  'nea_income_inequality_20221118': 'lower_better',
  // Job & GDP growth: higher = better
  'nea_job_and_gdp_growth_20230104': 'higher_better',
  // Job & wage growth: higher = better
  'nea_job_and_wage_growth_20230316': 'higher_better',
  // Lead exposure risk index: lower = better
  'nea_lead_exposure_20251209': 'lower_better',
  // Median age: demographic baseline
  'nea_median_age_20221117': 'neutral',
  // Neighborhood poverty rate: lower = better
  'nea_neighborhood_poverty_20230105': 'lower_better',
  // Share of people of color: demographic baseline
  'nea_people_of_color_20230621': 'lower_better',
  // Population growth rate: higher = better (community vitality)
  'nea_population_growth_20230523': 'higher_better',
  // Race/ethnicity share: demographic baseline
  'nea_race_ethnicity_20230308': 'lower_better',
  // Racial equity in income index: higher = better (closer parity)
  'nea_racial_equity_in_income_20230418': 'higher_better',
  // Racial generation gap index: lower = better (smaller gap)
  'nea_racial_generation_gap_20230302': 'lower_better',
  // Toxic/flood risk index: lower = better
  'nea_toxic_flood_risk': 'lower_better',
  // Tree canopy coverage: higher = better (environmental equity)
  'nea_tree_canopy_20250730': 'higher_better',
  // Unemployment rate: lower = better
  'nea_unemployment_20230110': 'lower_better',
  // Urban heat island index: lower = better
  'nea_urban_heating_20250925': 'lower_better',
  // Commute time (note: triple-m typo in source ID): lower = better
  'nea_commmute_time_20221117': 'lower_better',
  // Poverty rate (legacy): lower = better
  'nea_poverty_20230303': 'lower_better',
  // Housing cost burden rate: lower = better
  'nea_housing_burden_20230113': 'lower_better',
  // Housing precarity index: lower = better
  'nea_housing_precarity_20250606': 'lower_better',
  // Chronic absenteeism rate: lower = better
  'nea_chronic_absenteeism_20250806': 'lower_better',
  // Educational attainment level: higher = better
  'nea_educational_attainment_20230217': 'higher_better',
  // School discipline rate: lower = better
  'nea_school_discipline_20250206': 'lower_better',
  // School poverty share: lower = better
  'nea_school_poverty_20230103': 'lower_better',

  // ── Juvenile justice 2025 (nea_jj_*) ────────────────────────────────────
  // Adult court referral rate: lower = better (less system involvement)
  'nea_jj_adult_court_2025': 'lower_better',
  // Legal counsel access rate: higher = better (equity in representation)
  'nea_jj_counsel_2025': 'higher_better',
  // Petition filing rate: lower = better (less formal processing)
  'nea_jj_petitions_2025': 'lower_better',
  // Probation activity rate: lower = better
  'nea_jj_probation_activity_2025': 'lower_better',
  // Recidivism rate: lower = better
  'nea_jj_recidivism_2025': 'lower_better',

  // ── Health wonder (CDC WONDER mortality) ─────────────────────────────────
  // All-cause mortality rate: lower = better (HP2030 DH-01)
  'nea_health_wonder_mortality_allcause': 'lower_better',

  // ── Health expanded (County Health Rankings) ─────────────────────────────
  // Age-adjusted mortality rate: lower = better
  'nea_health_chr_age_adjusted_mortality': 'lower_better',
  // Average grade performance (academic): higher = better
  'nea_health_chr_average_grade_performance': 'higher_better',
  // Child mortality rate: lower = better (HP2030 MICH-01)
  'nea_health_chr_child_mortality_rate': 'lower_better',
  // Children in poverty: lower = better
  'nea_health_chr_children_in_poverty': 'lower_better',
  // Drive alone to work: lower = better (transit equity)
  'nea_health_chr_drive_alone': 'lower_better',
  // Drug overdose mortality rate: lower = better (HP2030 DH-05)
  'nea_health_chr_drug_overdose_mortality_rate': 'lower_better',
  // Firearm fatalities rate: lower = better
  'nea_health_chr_firearm_fatalities_rate': 'lower_better',
  // Homicide rate: lower = better
  'nea_health_chr_homicide_rate': 'lower_better',
  // Household income (CHR): higher = better
  'nea_health_chr_household_income': 'higher_better',
  // Infant mortality rate: lower = better (HP2030 MICH-04)
  'nea_health_chr_infant_mortality_rate': 'lower_better',
  // Injury death rate: lower = better
  'nea_health_chr_injury_death_rate': 'lower_better',
  // Low birth weight rate: lower = better
  'nea_health_chr_lbw': 'lower_better',
  // Life expectancy (CHR): higher = better
  'nea_health_chr_life_expectancy': 'higher_better',
  // Motor vehicle mortality rate: lower = better
  'nea_health_chr_mv_mortality_rate': 'lower_better',
  // Preventable hospitalization rate: lower = better (HP2030 AHS-11)
  'nea_health_chr_preventable_hosp_rate': 'lower_better',
  // Cancer screening rate: higher = better (HP2030 C-02)
  'nea_health_chr_screened': 'higher_better',
  // Suicide rate: lower = better (HP2030 MHMD-01)
  'nea_health_chr_suicide_rate': 'lower_better',
  // Teen birth rate: lower = better (HP2030 FP-08)
  'nea_health_chr_teen_birth_rate': 'lower_better',
  // Vaccination rate: higher = better (HP2030 IID-12)
  'nea_health_chr_vaccinated': 'higher_better',
  // Years of potential life lost rate: lower = better
  'nea_health_chr_ypll_rate': 'lower_better',
  // Cost barrier to care: lower = better
  'nea_health_cost_barrier_care': 'lower_better',
  // Current smoking rate: lower = better (HP2030 TU-01)
  'nea_health_current_smoking': 'lower_better',
  // Diabetes prevalence: lower = better (HP2030 D-01)
  'nea_health_diabetes': 'lower_better',
  // Fair/poor self-rated health: lower = better
  'nea_health_fair_poor_health': 'lower_better',
  // Homicide rate: lower = better
  'nea_health_homicide': 'lower_better',
  // Low birth weight prevalence: lower = better
  'nea_health_low_birth_weight': 'lower_better',
  // No personal doctor: lower = better (less care access gap)
  'nea_health_no_personal_doctor': 'lower_better',
  // Physical inactivity rate: lower = better (HP2030 PA-01)
  'nea_health_no_physical_activity': 'lower_better',
  // Obesity rate: lower = better (HP2030 NWS-03)
  'nea_health_obesity': 'lower_better',
  // Poor mental health days: lower = better
  'nea_health_poor_mental_health': 'lower_better',
  // Preterm birth rate: lower = better (HP2030 MICH-25)
  'nea_health_preterm_birth': 'lower_better',
  // Suicide rate: lower = better
  'nea_health_suicide': 'lower_better',
  // Uninsured rate: lower = better
  'nea_health_uninsured': 'lower_better',
  // Unintentional injury death rate: lower = better
  'nea_health_unintentional_injury': 'lower_better',

  // ── BRFSS nea_health_brfss_* indicators ──────────────────────────────────
  // Age: demographic baseline
  // 2026-12-23: BRFSS survey-question category shares (age band, education, employment, income, marital status, children,
  // general health, veteran status) are a composition of the answers, not an outcome rate: no direction.
  'nea_health_brfss_age': 'neutral',
  // Alcohol consumption: lower = better
  'nea_health_brfss_alcohol_consumption': 'lower_better',
  // Arthritis prevalence: lower = better
  'nea_health_brfss_arthritis': 'lower_better',
  // Asthma prevalence: lower = better (HP2030 RD-04)
  'nea_health_brfss_asthma': 'lower_better',
  // Binge drinking rate: lower = better
  'nea_health_brfss_binge_drinking': 'lower_better',
  // Overweight/obese share (BMI): lower = better
  'nea_health_brfss_bmi_categories': 'lower_better',
  // Cardiovascular disease prevalence: lower = better (HP2030 HDS-01)
  'nea_health_brfss_cardiovascular_disease': 'lower_better',
  // Cholesterol screening rate: higher = better (preventive care)
  'nea_health_brfss_cholesterol_checked': 'higher_better',
  // High cholesterol prevalence: lower = better
  'nea_health_brfss_cholesterol_high': 'lower_better',
  // COPD prevalence: lower = better (HP2030 RD-01)
  'nea_health_brfss_copd': 'lower_better',
  // Current smoking rate: lower = better
  'nea_health_brfss_current_smoker_status': 'lower_better',
  // Depression prevalence: lower = better (HP2030 MHMD-07)
  'nea_health_brfss_depression': 'lower_better',
  // Diabetes prevalence: lower = better
  'nea_health_brfss_diabetes': 'lower_better',
  // Disability prevalence: lower = better
  'nea_health_brfss_disability_status': 'lower_better',
  // E-cigarette use rate: lower = better
  'nea_health_brfss_e-cigarette_use': 'lower_better',
  // Education attainment (BRFSS): higher = better
  'nea_health_brfss_education': 'neutral',
  // Employment rate (BRFSS): higher = better
  'nea_health_brfss_employment': 'neutral',
  // Physical exercise rate: higher = better (HP2030 PA-01)
  'nea_health_brfss_exercise': 'higher_better',
  // Fair/poor health rate: lower = better
  'nea_health_brfss_fair_or_poor_health': 'lower_better',
  // Flu vaccination rate: higher = better (HP2030 IID-12)
  'nea_health_brfss_flu_shot': 'higher_better',
  // Fruit consumption rate: higher = better (HP2030 NWS-07)
  // "Consumed fruit LESS than one time per day": the adverse answer, so lower is better (2026-12-23: was 'higher_better')
  'nea_health_brfss_fruit_consumption': 'lower_better',
  // Health care cost barrier: lower = better
  'nea_health_brfss_health_care_cost': 'lower_better',
  // Health care coverage rate: higher = better
  'nea_health_brfss_health_care_coverage': 'higher_better',
  // Healthy days per month: higher = better
  'nea_health_brfss_healthy_days': 'higher_better',
  // Hearing difficulty prevalence: lower = better
  'nea_health_brfss_hearing': 'lower_better',
  // Heavy drinking rate: lower = better
  'nea_health_brfss_heavy_drinking': 'lower_better',
  // High blood pressure prevalence: lower = better (HP2030 HDS-05)
  'nea_health_brfss_high_blood_pressure': 'lower_better',
  // HIV testing rate: higher = better (HP2030 HIVAIDS-01)
  'nea_health_brfss_hiv_test': 'higher_better',
  // Income level (BRFSS): higher = better
  'nea_health_brfss_income': 'neutral',
  // Kidney disease prevalence: lower = better
  'nea_health_brfss_kidney': 'lower_better',
  // Had routine checkup: higher = better (preventive care access)
  'nea_health_brfss_last_checkup': 'higher_better',
  // Marital status: demographic baseline
  'nea_health_brfss_marital_status': 'neutral',
  // Number of children: demographic baseline
  'nea_health_brfss_number_of_children': 'neutral',
  // Other cancer prevalence: lower = better
  'nea_health_brfss_other_cancer': 'lower_better',
  // Overall/general health (% good or better): higher = better
  'nea_health_brfss_overall_health': 'neutral',
  // Has personal care provider: higher = better (HP2030 AHS-06)
  'nea_health_brfss_personal_care_provider': 'higher_better',
  // Pneumonia vaccination rate: higher = better (HP2030 IID-07)
  'nea_health_brfss_pneumonia_vaccination': 'higher_better',
  // Sex: demographic baseline
  'nea_health_brfss_sex': 'lower_better',
  // Skin cancer prevalence: lower = better
  'nea_health_brfss_skin_cancer': 'lower_better',
  // Smokeless tobacco use: lower = better
  'nea_health_brfss_smokeless_tobacco': 'lower_better',
  // Smoker status: lower = better
  'nea_health_brfss_smoker_status': 'lower_better',
  // Under-65 insurance coverage rate: higher = better
  'nea_health_brfss_under_65_coverage': 'higher_better',
  // Vegetable consumption rate: higher = better (HP2030 NWS-07)
  'nea_health_brfss_vegetable_consumption': 'higher_better',
  // Veteran status: demographic baseline
  'nea_health_brfss_veteran_status': 'neutral',

  // ── Housing expanded ─────────────────────────────────────────────────────
  // CHAS housing cost burden rate: lower = better
  'nea_housing_chas_cost_burden': 'lower_better',
  // Eviction filing rate: lower = better
  'nea_housing_eviction_filings': 'lower_better',
  // PIT homelessness count/rate: lower = better
  'nea_housing_homeless_pit': 'lower_better',
  // Omaha homeownership rate: higher = better (wealth-building)
  'nea_housing_omaha_homeownership': 'higher_better',
  // Permanent supportive housing occupancy rate: higher = better
  'nea_housing_psh_occupancy': 'higher_better',

  // ── Education expanded ───────────────────────────────────────────────────
  // College continuation rate: higher = better (HP2030 EMC-01)
  'nea_education_college_continuation': 'higher_better',
  // Discipline/suspension rate: lower = better
  'nea_education_discipline_rate': 'lower_better',
  // 4-year graduation rate: higher = better (HP2030 EMC-02)
  'nea_education_graduation_4yr': 'higher_better',
  // HS cohort graduation rate: higher = better
  'nea_education_hs_cohort_grad_rate': 'higher_better',
  // NAEP Black-White achievement gap: lower = better (smaller gap = more equity)
  'nea_education_naep_bw_gap': 'lower_better',
  // NAEP Grade 4 Reading mean score: higher = better
  'nea_education_naep_reading_g4_mean': 'higher_better',
  // NAEP Grade 4 Reading proficiency rate: higher = better
  'nea_education_naep_reading_g4_proficient': 'higher_better',
  // NAEP Grade 8 Reading mean score: higher = better
  'nea_education_naep_reading_g8_mean': 'higher_better',
  // NAEP Grade 8 Reading proficiency rate: higher = better
  'nea_education_naep_reading_g8_proficient': 'higher_better',
  // NSCAS proficiency rate: higher = better
  'nea_education_nscas_proficiency': 'higher_better',
  // Postsecondary graduation at 150% time: higher = better (HP2030 EMC-04)
  'nea_education_postsec_grad150': 'higher_better',

  // ── Economics nea_economics_* (full coverage pipeline) ───────────────────
  // Business ownership rate: higher = better (SBA/ABS methodology)
  'nea_economics_business_ownership': 'higher_better',
  // Disconnected youth rate: lower = better
  'nea_economics_disconnected_youth': 'lower_better',
  // Future-ready jobs percentage: higher = better
  'nea_economics_future_ready_jobs': 'higher_better',
  // Income growth rate: higher = better
  'nea_economics_income_growth': 'higher_better',
  // Income inequality index: lower = better
  'nea_economics_income_inequality': 'lower_better',
  // Job & GDP growth: higher = better
  'nea_economics_job_and_gdp_growth': 'higher_better',
  // Job & wage growth: higher = better
  'nea_economics_job_and_wage_growth': 'higher_better',
  // Neighborhood poverty rate: lower = better
  'nea_economics_neighborhood_poverty': 'lower_better',
  // Poverty rate: lower = better
  'nea_economics_poverty': 'lower_better',
  // Racial equity in income index: higher = better (closer parity)
  'nea_economics_racial_equity_in_income': 'higher_better',
  // School poverty share: lower = better
  'nea_economics_school_poverty': 'lower_better',
  // Unemployment rate: lower = better
  'nea_economics_unemployment': 'lower_better',
  // Workforce participation rate: higher = better
  'nea_economics_workforce': 'higher_better',
  // Working poor rate: lower = better
  'nea_economics_working_poor': 'lower_better',
  // Quarterly earnings (QWI): higher = better
  'nea_economics_quarterly_earnings_qwi': 'higher_better',
  // Unbanked households rate: lower = better (HP2030 STR-01)
  'nea_economics_unbanked_households': 'lower_better',
  // SNAP takeup rate: lower = better (reflects poverty/need)
  // take-up of the ELIGIBLE: more eligible households served is better
  'nea_economics_snap_takeup': 'higher_better',

  // ── Demographics ─────────────────────────────────────────────────────────
  // Disability/SPED enrollment share: lower = better
  'nea_demographics_disability_sped_2425': 'lower_better',
  // School enrollment: demographic baseline
  'nea_demographics_enrollment_2025': 'lower_better',
  // PEP population estimate: demographic baseline
  'nea_demographics_pep_population': 'lower_better',
  // Internet access rate: higher = better (digital equity, HP2030 HC-10)
  'nea_demographics_internet_access': 'higher_better',
  // SAHIE uninsured 2023: lower = better
  'nea_demographics_sahie_2023': 'lower_better',
  // School mobility rate: lower = better (stability = better outcomes)
  'nea_demographics_school_mobility_2024': 'lower_better',
  // Disability rate (ACS 2024): lower = better
  'nea_disability_pct_acs_2024': 'lower_better',

  // ── ZCTA ZIP-level indicators ─────────────────────────────────────────────
  // Bachelor's degree or higher rate (ZCTA): higher = better
  'acs_edu_bachelors_zcta': 'higher_better',
  // Homeownership rate (ZCTA): higher = better
  'acs_homeownership_zcta': 'higher_better',
  // Median household income (ZCTA): higher = better
  'acs_mhi_zcta': 'higher_better',
  // No internet access rate (ZCTA): lower = better
  'acs_no_internet_zcta': 'lower_better',
  // Poverty rate (ZCTA): lower = better
  'acs_poverty_zcta': 'lower_better',
  // Renter-occupied rate (ZCTA): lower = better (less forced renting)
  'acs_renter_rate_zcta': 'lower_better',
  // SNAP households share (ZCTA): lower = better
  'acs_snap_zcta': 'neutral',
  'acs_snap_receipt_rate': 'neutral',
  // Racial composition share (ZCTA): demographic baseline
  'acs_racial_composition_zcta': 'lower_better',
  // Black share of childcare users (ZCTA): demographic baseline
  'childcare_black_share_zcta': 'lower_better',
  // Childcare capacity per 100 children under 5: higher = better
  'childcare_capacity_per_100_under5_zcta': 'higher_better',
  // COI30 employment opportunity index: higher = better
  'coi30_employment_opp_zcta': 'higher_better',
  // COI30 employment rate: higher = better
  'coi30_employment_rate_zcta': 'higher_better',
  // COI30 health resources index: higher = better
  'coi30_health_resources_zcta': 'higher_better',
  // COI30 housing quality index: higher = better
  'coi30_housing_quality_zcta': 'higher_better',
  // COI30 housing quality quintile: higher = better
  'coi30_housing_quintile_zcta': 'higher_better',
  // COI30 income level index: higher = better
  'coi30_income_level_zcta': 'higher_better',
  // COI30 income quintile: higher = better
  'coi30_income_quintile_zcta': 'higher_better',
  // COI30 lead exposure index: lower = better (less exposure)
  'coi30_lead_exposure_zcta': 'lower_better',
  // COI30 school proficiency index: higher = better
  'coi30_school_proficiency_zcta': 'higher_better',
  // COI30 wealth level index: higher = better
  'coi30_wealth_level_zcta': 'higher_better',
  // FDIC bank offices per 10k (financial access): higher = better
  'fdic_bank_offices_per_10k_zcta': 'higher_better',
  // Omaha code violations per 10k: lower = better (neighborhood quality)
  'omaha_code_violations_per_10k_zcta': 'lower_better',

  // ── Social Justice nea_sj_* indicators ───────────────────────────────────
  // Poverty share indicators: lower = better
  'nea_sj_acs_pct_child_poverty': 'lower_better',
  'nea_sj_acs_pct_deep_poverty': 'lower_better',
  'nea_sj_acs_pct_elder_poverty': 'lower_better',
  'nea_sj_acs_pct_poverty': 'lower_better',
  'nea_sj_acs_pct_poverty_60plus': 'lower_better',
  // HUD AFFH tenant share in subsidized housing: lower = better (less overrepresentation)
  'nea_sj_affh_tenants_all_programs': 'neutral',
  'nea_sj_affh_tenants_other_multifamily': 'neutral',
  'nea_sj_affh_tenants_project_based_section_8': 'neutral',
  'nea_sj_affh_tenants_public_housing': 'neutral',
  // 2026-12-23 stat-disparity direction audit (values checked against the data, not just the label):
  // CDC BRFSS "Under 65 Coverage" holds the share WITH coverage (White Nebraska 90.5%, median across rows 80.8%), so higher is better.
  'cdc_brfss_under_65_coverage': 'higher_better',
  // "Adults 25+ ... household income under $25,000" is the low-income share: lower is better (its ACS twin is lower_better).
  'brfss.household_income_under_25000': 'lower_better',
  // ALICE threshold (asset limited, income constrained): lower = better
  'nea_sj_alice_pct_below_threshold': 'lower_better',
  // Incarceration rate per 100k: lower = better
  'nea_sj_bjs_incarceration_rate_per100k': 'lower_better',
  // Eviction filing rate: lower = better
  'nea_sj_eviction_filing_rate': 'lower_better',
  // Food access score: higher = better (more access = less food desert)
  'nea_sj_food_access': 'higher_better',
  // Jail population 2024: lower = better
  'nea_sj_jail_population_2024': 'lower_better',
  // Juvenile justice indicators: lower = better
  'nea_sj_jj_motions_revoke_per100': 'lower_better',
  'nea_sj_jj_placed_out_home_per100': 'lower_better',
  'nea_sj_jj_probation_length_months': 'lower_better',
  'nea_sj_jj_probation_revoked_per100': 'lower_better',
  'nea_sj_jj_recidivism_rate': 'lower_better',
  // Satisfactory/successful release rate: higher = better
  'nea_sj_jj_satisfactory_release_per100': 'higher_better',
  // Missing persons count: lower = better
  'nea_sj_missing_persons_count': 'lower_better',
  // NEOC discrimination charges: lower = better (fewer filed = less discrimination)
  'nea_sj_neoc_charges_color': 'lower_better',
  'nea_sj_neoc_charges_race': 'lower_better',
  'nea_sj_neoc_charges_total': 'lower_better',
  // Parole revocation rate: lower = better
  'nea_sj_parole_revocation_rate': 'lower_better',
  'nea_sj_parole_revocation_rate_pooled': 'lower_better',
  // PIT homelessness: lower = better
  'nea_sj_pit_homelessness_count': 'lower_better',
  'nea_sj_pit_homelessness_rate_per10k': 'lower_better',
  // SNAP takeup indicators: lower = better (reflects poverty context)
  'nea_sj_snap_takeup_proxy': 'neutral',
  'nea_sj_snap_takeup_rate': 'higher_better',
  // "ever tested for HIV": testing is the protective behaviour (all three spellings agree)
  'brfss_q.hivtst6': 'higher_better',
  'brfss_q.hivtst7': 'higher_better',
  // Traffic stop disparity index: lower = better (less racial disparity)
  'nea_sj_traffic_stop_disparity_index': 'lower_better',
  // ── Canonical WF/DEM/SS/justice indicators (race_data_* exports) 2026-12-12 ──
  'WF001': 'lower_better',
  'WF002': 'higher_better',
  'WF003': 'higher_better',
  'WF004': 'higher_better',
  'WF005': 'lower_better',
  'WF006': 'lower_better',
  'WF007': 'lower_better',
  'WF008': 'lower_better',
  'DEM001': 'neutral',
  'DEM002': 'higher_better',
  'DEM003': 'neutral',
  'DEM004': 'neutral',
  'DEM005': 'lower_better',
  'SS001': 'lower_better',
  'SS002': 'lower_better',
  'SS003': 'neutral',
  'SS005': 'neutral',
  'SS006': 'lower_better',
  'justice.arrests': 'lower_better',
  'justice.jail': 'lower_better',
  'justice.juvenile_placement_rate': 'lower_better',
  'justice.search_rate': 'lower_better',
  'justice.arrest_given_stop': 'lower_better',

  // ── ACS City/County bare indicator IDs (no domain prefix) ────────────────
  // These match the indicator_id values in geo_indicators_city.json and
  // geo_indicators_county_allrace.json.
  'poverty_rate': 'lower_better',
  'acs_poverty_rate': 'lower_better',
  'unemployment_rate': 'lower_better',
  'acs_unemployment_rate': 'lower_better',
  'median_household_income': 'higher_better',
  'acs_median_household_income': 'higher_better',
  'bachelor_degree_rate': 'higher_better',
  'hs_graduation_rate': 'higher_better',
  'graduation_rate': 'higher_better',
  'acs_bachelors_or_higher': 'higher_better',
  'owner_occupancy_rate': 'higher_better',
  'acs_homeownership_rate': 'higher_better',
  // geo_indicators_county_allrace.json's indicator_id is 'acs5_2022.homeownership_rate' —
  // metricKey() strips the vintage prefix down to 'homeownership_rate', which needs its own
  // entry here (distinct string from 'acs_homeownership_rate' above) for the compare page's
  // direction-aware coloring to resolve instead of falling through to 'neutral'.
  'homeownership_rate': 'higher_better',
  'median_gross_rent': 'lower_better',
  // CDC PLACES health measures (bare IDs from city data)
  'high_blood_pressure_prevalence': 'lower_better',
  'cancer_prevalence': 'lower_better',
  'asthma_prevalence': 'lower_better',
  'coronary_heart_disease_prevalence': 'lower_better',
  'diabetes_prevalence': 'lower_better',
  'obesity_prevalence': 'lower_better',
  'stroke_prevalence': 'lower_better',
  'physical_inactivity_prevalence': 'lower_better',
  'copd_prevalence': 'lower_better',
  'smoking_prevalence': 'lower_better',
  'sleep_insufficiency_prevalence': 'lower_better',
  // CDC PLACES measure_id aliases
  'bphigh': 'lower_better',
  'cancer': 'lower_better',
  'casthma': 'lower_better',
  'chd': 'lower_better',
  'diabetes': 'lower_better',
  'obesity': 'lower_better',
  'stroke': 'lower_better',
  'lpa': 'lower_better',
  'copd': 'lower_better',
  'csmoking': 'lower_better',
  'sleep': 'lower_better',
};

// Lazily-built secondary index: metric key -> direction. Lets a direction entry authored
// against one id spelling (e.g. 'acs5_2024.median_household_income') also resolve for other
// spellings of the same metric (e.g. 'acs5_2022.median_household_income', seen alongside bare
// 'median_household_income' in geo_indicators_county_allrace.json on this branch — confirmed
// both spellings carry identical values for every race group, just under two different ids).
import { metricKey } from './canonical/indicator-id';
import { GENERATED_DIRECTIONS } from './indicator-directions.generated';

let _metricDirectionMap: Record<string, IndicatorDirection> | null = null;

function getMetricDirectionMap(): Record<string, IndicatorDirection> {
  if (_metricDirectionMap) return _metricDirectionMap;
  const map: Record<string, IndicatorDirection> = {};
  for (const [id, direction] of Object.entries(INDICATOR_DIRECTION_MAP)) {
    const metric = metricKey(id);
    if (!(metric in map)) map[metric] = direction; // first writer wins
  }
  _metricDirectionMap = map;
  return map;
}

/**
 * Returns the equity direction for a given indicator_id.
 * Tries an exact id match first, then a metric-key match. Defaults to 'neutral' for
 * indicators with no match under either lookup — NOT 'lower_better': a wrong directional
 * assumption for an unmapped higher_better indicator (e.g. income) silently inverts its
 * equity-gap badge, confirmed on this branch's Douglas County median household income
 * (acs5_2022.median_household_income spelling specifically; the bare-id spelling of the same
 * metric was already correctly mapped 'higher_better' — this fix makes both spellings agree).
 */
export function getIndicatorDirection(indicatorId: string): IndicatorDirection {
  const direct = INDICATOR_DIRECTION_MAP[indicatorId];
  if (direct != null) return direct;
  const viaMetric = getMetricDirectionMap()[metricKey(indicatorId)];
  // registry-derived fallback (scripts/data-quality/build-registry.mjs): every registered id gets its direction without a hand-kept list
  return viaMetric ?? GENERATED_DIRECTIONS[indicatorId] ?? 'neutral';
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
