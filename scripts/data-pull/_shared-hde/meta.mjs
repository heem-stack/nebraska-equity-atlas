// Display metadata for every indicator_id emitted by the housing / demographics / education pulls.
// name      -> per-row `indicator` field (plain-language, what the Results table shows)
// unit      -> registry unit from scripts/data-quality/standard.mjs UNITS (percent_0_100 | usd | count | years | ratio)
// kind      -> share | count | amount | duration | ratio ; direction -> higher_better | lower_better | neutral
// rowUnit   -> value of the per-row `unit` field (same family as the existing files: percent | dollars | count | ...)
const P = 'percent_0_100';
const share = (name, direction = 'neutral') => ({ name, unit: P, kind: 'share', direction, rowUnit: 'percent', comparable: true });
const count = (name) => ({ name, unit: 'count', kind: 'count', direction: 'neutral', rowUnit: 'count', comparable: false });

export const META = {
  // NCES Common Core of Data (via the Urban Institute Education Data API), school-level counts aggregated to the unit the schools are located in
  ccd_enrollment_students: count('Public school students enrolled, by race (schools located here, NCES CCD)'),
  ccd_enrollment_share: share('Share of public school students, by race (schools located here, NCES CCD) (%)'),
  // CFPB / FFIEC HMDA (administrative complete counts; applicant race, any ethnicity)
  hmda_loan_decisions: count('Mortgage loan decisions (originated, approved not accepted, denied), HMDA'),
  hmda_originations: count('Mortgage loans originated, HMDA'),
  hmda_denial_rate: share('Mortgage denial rate, HMDA (% of decided applications)', 'lower_better'),
  hmda_avg_loan_amount: { name: 'Average originated mortgage amount, HMDA ($)', unit: 'usd', kind: 'amount', direction: 'neutral', rowUnit: 'dollars', comparable: true },
  acs5_b25008_population_owner_occupied_rate: share('Residents living in owner-occupied housing (%)', 'higher_better'),
  acs5_b25008_population_renter_occupied_rate: share('Residents living in renter-occupied housing (%)'),
  acs5_b25008_population_in_households: count('Residents of occupied housing units'),
  acs5_c15010_stem_major_rate: share("Bachelor's holders whose first major is science or engineering (%)"),
  acs5_c15010_business_major_rate: share("Bachelor's holders whose first major is business (%)"),
  acs5_c15010_education_major_rate: share("Bachelor's holders whose first major is education (%)"),
  acs5_c15010_bachelors_holders: count("Adults 25+ with a bachelor's degree (field-of-degree universe)"),
  // 2020 Decennial DHC tenure by race of householder (non-Hispanic race alone; hispanic any race)
  dec_dhc2020_households: count('Occupied housing units by race of householder, 2020 Census'),
  dec_dhc2020_homeownership_rate: share('Homeownership rate by race of householder, 2020 Census (%)', 'higher_better'),
  // ACS 1-year Selected Population Profile (S0201): race-split housing + education measures the detailed tables do not carry by race
  acs1spp_s0201_homeownership_rate: share('Homeownership rate, ACS 1-year profile (%)', 'higher_better'),
  acs1spp_s0201_median_home_value: { name: 'Median home value, ACS 1-year profile ($)', unit: 'usd', kind: 'amount', direction: 'higher_better', rowUnit: 'dollars', comparable: true },
  acs1spp_s0201_median_gross_rent: { name: 'Median gross rent, ACS 1-year profile ($/month)', unit: 'usd', kind: 'amount', direction: 'neutral', rowUnit: 'dollars', comparable: true },
  acs1spp_s0201_rent_burdened_rate: share('Rent burden, renters paying 30%+ of income, ACS 1-year profile (%)', 'lower_better'),
  acs1spp_s0201_owner_cost_burdened_rate: share('Owner cost burden, owners with a mortgage paying 30%+ of income, ACS 1-year profile (%)', 'lower_better'),
  acs1spp_s0201_bachelors_or_higher_rate: share("Adults 25+ with a bachelor's degree or higher, ACS 1-year profile (%)", 'higher_better'),
  acs1spp_s0201_hs_or_higher_rate: share('Adults 25+ with a high school diploma or higher, ACS 1-year profile (%)', 'higher_better'),
  acs1spp_s0201_graduate_degree_rate: share('Adults 25+ with a graduate or professional degree, ACS 1-year profile (%)', 'higher_better'),
  acs1spp_s0201_less_than_hs_rate: share('Adults 25+ with less than a high school diploma, ACS 1-year profile (%)', 'lower_better'),
  // housing
  acs5_b25003_homeownership_rate: share('Homeownership rate (%)', 'higher_better'),
  acs5_b25003_renter_rate: share('Renter-occupied households (%)'),
  acs5_b25003_households: count('Occupied housing units (households)'),
  acs5_b25014_overcrowded_rate: share('Overcrowded housing, over 1 person per room (%)', 'lower_better'),
  acs5_b25140_cost_burdened_rate: share('Housing cost burden, over 30% of income (%)', 'lower_better'),
  acs5_b25140_severe_cost_burdened_rate: share('Severe housing cost burden, over 50% of income (%)', 'lower_better'),
  acs5_b25140_renter_cost_burdened_rate: share('Rent burden, renters paying over 30% of income (%)', 'lower_better'),
  acs5_b25140_renter_severe_cost_burdened_rate: share('Severe rent burden, renters paying over 50% of income (%)', 'lower_better'),
  acs5_b25140_owner_cost_burdened_rate: share('Owner cost burden, over 30% of income (%)', 'lower_better'),
  acs5_b25140_owner_severe_cost_burdened_rate: share('Severe owner cost burden, over 50% of income (%)', 'lower_better'),
  acs5_b25032_single_family_rate: share('Households in single-family homes (%)'),
  acs5_b25032_multifamily_5plus_rate: share('Households in buildings with 5+ units (%)'),
  acs5_b25032_mobile_home_rate: share('Households in mobile homes (%)'),
  acs5_b25010_avg_household_size: { name: 'Average household size (persons)', unit: 'ratio', kind: 'ratio', direction: 'neutral', rowUnit: 'persons_per_household', comparable: false },
  acs5_b25077_median_home_value: { name: 'Median home value ($)', unit: 'usd', kind: 'amount', direction: 'higher_better', rowUnit: 'dollars', comparable: true },
  acs5_b25064_median_gross_rent: { name: 'Median gross rent ($/month)', unit: 'usd', kind: 'amount', direction: 'neutral', rowUnit: 'dollars', comparable: true },
  acs5_b25071_median_rent_burden: { name: 'Median gross rent as % of household income', unit: P, kind: 'share', direction: 'lower_better', rowUnit: 'percent', comparable: true },
  acs5_b25002_vacancy_rate: share('Vacant housing units (%)'),
  acs5_b25034_built_before_1980_rate: share('Housing built before 1980 (%)'),
  acs5_b25034_built_before_1960_rate: share('Housing built before 1960 (%)'),
  acs5_b25024_single_family_rate: share('All housing units that are single-family (%)'),
  acs5_b25024_multifamily_5plus_rate: share('All housing units in buildings with 5+ units (%)'),
  acs5_b25024_mobile_home_rate: share('All housing units that are mobile homes (%)'),
  acs5_b25070_rent_burdened_rate: share('Rent burden, all renters paying 30%+ of income (%)', 'lower_better'),
  acs5_b25070_severe_rent_burdened_rate: share('Severe rent burden, all renters paying 50%+ of income (%)', 'lower_better'),
  hud_qct_designated: { name: 'HUD Qualified Census Tract (1 = designated)', unit: 'count', kind: 'count', direction: 'neutral', rowUnit: 'flag', comparable: false },
  hud_qct_tract_count: count('HUD Qualified Census Tracts in county'),
  // demographics
  acs5_b01001_population: count('Population'),
  acs5_b01001_pct_under18: share('Population under 18 (%)'),
  acs5_b01001_pct_65plus: share('Population 65 and over (%)'),
  acs5_b01002_median_age: { name: 'Median age (years)', unit: 'years', kind: 'duration', direction: 'neutral', rowUnit: 'years', comparable: true },
  acs5_b05003_foreign_born_rate: share('Foreign-born residents (%)'),
  acs5_b05003_noncitizen_rate: share('Residents who are not U.S. citizens (%)'),
  acs5_b16005_other_language_rate: share('Speak a language other than English at home (%)'),
  acs5_b16005_limited_english_rate: share('Speak English less than "very well" (%)', 'lower_better'),
  acs5_c21001_veteran_rate: share('Veterans (% of civilian adults)'),
  dec_pl94171_population: count('Population (decennial census)'),
  dec_pl94171_population_share: share('Share of population (decennial census) (%)'),
  dec_pl94171_population_change_2010_2020_pct: { name: 'Population change 2010 to 2020 (%)', unit: 'percent_change', kind: 'share', direction: 'neutral', rowUnit: 'percent', comparable: false, signed: true },
  pep_v2025_population: count('Population estimate (July 1)'),
  pep_v2025_population_share: share('Share of population, annual estimate (%)'),
  // education
  acs5_c15002_less_than_hs_rate: share('Adults 25+ without a high school diploma (%)', 'lower_better'),
  acs5_c15002_hs_or_higher_rate: share('Adults 25+ with a high school diploma or higher (%)', 'higher_better'),
  acs5_c15002_bachelors_or_higher_rate: share("Adults 25+ with a bachelor's degree or higher (%)", 'higher_better'),
  acs5_c15002_population_25plus: count('Population age 25 and over'),
  acs5_b14007_enrolled_rate: share('Residents 3+ enrolled in school (%)'),
  acs5_b14007_enrolled_students: count('Students enrolled in school'),
  acs5_b14007_preschool_students: count('Students enrolled in preschool'),
  acs5_b14007_k12_students: count('Students enrolled in grades K-12'),
  acs5_b14007_college_students: count('Students enrolled in college or graduate school'),
  acs5_b15003_graduate_degree_rate: share('Adults 25+ with a graduate or professional degree (%)', 'higher_better'),
  acs5_b15003_associates_rate: share("Adults 25+ whose highest degree is an associate's (%)", 'higher_better'),
  acs5_b14003_preschool_enrollment_rate_3to4: share('Children 3-4 enrolled in preschool or school (%)', 'higher_better'),
  acs5_b14005_not_enrolled_no_diploma_rate: share('Youth 16-19 not in school without a diploma (%)', 'lower_better'),
  acs5_b28005_children_no_broadband_rate: share('Children under 18 without home broadband (%)', 'lower_better'),
  acs5_b28005_children_no_computer_rate: share('Children under 18 with no computer at home (%)', 'lower_better'),
};

export const DECIMALS = { percent_change: 1, percent_0_100: 1, usd: 0, count: 0, years: 1, ratio: 2 };
