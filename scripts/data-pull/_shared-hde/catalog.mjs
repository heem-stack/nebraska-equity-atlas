// Declarative indicator catalog for the housing / demographics / education ACS pulls.
// Variable numbers refer to <GROUP>_<nnn>E (estimate) and <GROUP>_<nnn>M (margin of error).
// type: 'rate'   -> 100 * sum(num) / (sum(den.plus) - sum(den.minus)), unit percent (0-100)
//       'count'  -> sum(vars), unit as given
//       'median' -> single variable (median/average), taken from the base table for race 'all'
// race:  true  -> table has race-iteration groups A..I (value for 'all' = sum of A..G for count/rate types,
//                 base table for median types)
// All dollar values are in the vintage's own dollars (ACS 5-year housing dollars are inflated to the end year).

const R = (num, plus, minus = []) => ({ num, den: { plus, minus } });

export const CATALOG = [
  // round 2: race-iterated tables the first pass did not carry
  {
    table: 'B25008', domain: 'housing', race: true, name: 'Total population in occupied housing units by tenure',
    indicators: [
      { id: 'acs5_b25008_population_owner_occupied_rate', label: 'Share of residents living in owner-occupied housing units', type: 'rate', ...R([2], [1]) },
      { id: 'acs5_b25008_population_renter_occupied_rate', label: 'Share of residents living in renter-occupied housing units', type: 'rate', ...R([3], [1]) },
      { id: 'acs5_b25008_population_in_households', label: 'Residents of occupied housing units (population in households by tenure total)', type: 'count', unit: 'count', vars: [1] },
    ],
  },
  {
    table: 'C15010', domain: 'education', race: true, name: "Field of bachelor's degree for first major",
    indicators: [
      { id: 'acs5_c15010_stem_major_rate', label: "Share of bachelor's degree holders (25+) whose first major is Science and Engineering", type: 'rate', ...R([2], [1]) },
      { id: 'acs5_c15010_business_major_rate', label: "Share of bachelor's degree holders (25+) whose first major is Business", type: 'rate', ...R([4], [1]) },
      { id: 'acs5_c15010_education_major_rate', label: "Share of bachelor's degree holders (25+) whose first major is Education", type: 'rate', ...R([5], [1]) },
      { id: 'acs5_c15010_bachelors_holders', label: "Adults 25+ with a bachelor's degree (field-of-degree universe)", type: 'count', unit: 'count', vars: [1] },
    ],
  },
  // ───────────────────────── HOUSING ─────────────────────────
  {
    table: 'B25003', domain: 'housing', race: true, name: 'Tenure',
    indicators: [
      { id: 'acs5_b25003_homeownership_rate', label: 'Homeownership rate (owner-occupied share of occupied housing units)', type: 'rate', ...R([2], [1]) },
      { id: 'acs5_b25003_renter_rate', label: 'Renter-occupied share of occupied housing units', type: 'rate', ...R([3], [1]) },
      { id: 'acs5_b25003_households', label: 'Occupied housing units (households)', type: 'count', unit: 'count', vars: [1] },
    ],
  },
  {
    table: 'B25014', domain: 'housing', race: true, name: 'Occupants per room',
    indicators: [
      { id: 'acs5_b25014_overcrowded_rate', label: 'Overcrowded housing (more than 1.00 occupants per room)', type: 'rate', ...R([3], [1]) },
    ],
  },
  {
    table: 'B25140', domain: 'housing', race: true, name: 'Housing costs as % of household income',
    indicators: [
      { id: 'acs5_b25140_cost_burdened_rate', label: 'Housing cost burden: households paying MORE THAN 30% of income on housing (owners and renters; Census table B25140 "Over 30 Percent")', type: 'rate', ...R([3, 7, 11], [1], [5, 9, 13]) },
      { id: 'acs5_b25140_severe_cost_burdened_rate', label: 'Severe housing cost burden: households paying MORE THAN 50% of income on housing (owners and renters)', type: 'rate', ...R([4, 8, 12], [1], [5, 9, 13]) },
      { id: 'acs5_b25140_renter_cost_burdened_rate', label: 'Rent burden: renter households paying MORE THAN 30% of income on rent (B25140; slightly below the 30%-or-more B25070 figure)', type: 'rate', ...R([11], [10], [13]) },
      { id: 'acs5_b25140_renter_severe_cost_burdened_rate', label: 'Severe rent burden: renter households paying MORE THAN 50% of income on rent (B25140)', type: 'rate', ...R([12], [10], [13]) },
      { id: 'acs5_b25140_owner_cost_burdened_rate', label: 'Owner cost burden: owner households paying MORE THAN 30% of income on housing costs (B25140)', type: 'rate', ...R([3, 7], [2, 6], [5, 9]) },
      { id: 'acs5_b25140_owner_severe_cost_burdened_rate', label: 'Severe owner cost burden: owner households paying MORE THAN 50% of income on housing costs (B25140)', type: 'rate', ...R([4, 8], [2, 6], [5, 9]) },
    ],
  },
  {
    table: 'B25032', domain: 'housing', race: true, name: 'Units in structure',
    indicators: [
      { id: 'acs5_b25032_single_family_rate', label: 'Occupied units in 1-unit structures (detached or attached)', type: 'rate', ...R([2, 3], [1]) },
      { id: 'acs5_b25032_multifamily_5plus_rate', label: 'Occupied units in structures with 5 or more units', type: 'rate', ...R([6, 7, 8, 9], [1]) },
      { id: 'acs5_b25032_mobile_home_rate', label: 'Occupied units that are mobile homes', type: 'rate', ...R([10], [1]) },
    ],
  },
  {
    table: 'B25010', domain: 'housing', race: true, name: 'Average household size', baseTable: 'B25010',
    indicators: [
      { id: 'acs5_b25010_avg_household_size', label: 'Average household size (persons per occupied unit)', type: 'median', unit: 'persons_per_household', var: 1 },
    ],
  },
  {
    table: 'B25077', domain: 'housing', race: true, name: 'Median home value', baseTable: 'B25077',
    indicators: [
      { id: 'acs5_b25077_median_home_value', label: 'Median value of owner-occupied housing units', type: 'median', unit: 'dollars', var: 1 },
    ],
  },
  // all-races only (no race iteration exists for these ACS tables)
  {
    table: 'B25064', domain: 'housing', race: false, name: 'Median gross rent',
    indicators: [{ id: 'acs5_b25064_median_gross_rent', label: 'Median gross rent (renter-occupied units paying cash rent)', type: 'median', unit: 'dollars', var: 1 }],
  },
  {
    table: 'B25002', domain: 'housing', race: false, name: 'Occupancy status',
    indicators: [{ id: 'acs5_b25002_vacancy_rate', label: 'Vacant share of all housing units', type: 'rate', ...R([3], [1]) }],
  },
  {
    table: 'B25034', domain: 'housing', race: false, name: 'Year structure built',
    indicators: [
      { id: 'acs5_b25034_built_before_1980_rate', label: 'Housing units built before 1980', type: 'rate', ...R([7, 8, 9, 10, 11], [1]) },
      { id: 'acs5_b25034_built_before_1960_rate', label: 'Housing units built before 1960', type: 'rate', ...R([9, 10, 11], [1]) },
    ],
  },
  {
    table: 'B25070', domain: 'housing', race: false, name: 'Gross rent as % of household income (all renters)',
    indicators: [
      { id: 'acs5_b25070_rent_burdened_rate', label: 'Rent burden (all renters): paying 30%+ of income on rent', type: 'rate', ...R([7, 8, 9, 10], [1], [11]) },
      { id: 'acs5_b25070_severe_rent_burdened_rate', label: 'Severe rent burden (all renters): paying 50%+ of income on rent', type: 'rate', ...R([10], [1], [11]) },
    ],
  },
  {
    table: 'B25024', domain: 'housing', race: false, name: 'Units in structure (all housing units)',
    indicators: [
      { id: 'acs5_b25024_single_family_rate', label: 'All housing units in 1-unit structures', type: 'rate', ...R([2, 3], [1]) },
      { id: 'acs5_b25024_multifamily_5plus_rate', label: 'All housing units in structures with 5 or more units', type: 'rate', ...R([6, 7, 8, 9], [1]) },
      { id: 'acs5_b25024_mobile_home_rate', label: 'All housing units that are mobile homes', type: 'rate', ...R([10], [1]) },
    ],
  },
  {
    table: 'B25071', domain: 'housing', race: false, name: 'Median gross rent as % of household income',
    indicators: [{ id: 'acs5_b25071_median_rent_burden', label: 'Median gross rent as a percentage of household income', type: 'median', unit: 'percent', var: 1 }],
  },

  // ───────────────────────── DEMOGRAPHICS ─────────────────────────
  {
    table: 'B01001', domain: 'demographics', race: true, name: 'Sex by age',
    indicators: [
      { id: 'acs5_b01001_population', label: 'Total population', type: 'count', unit: 'count', vars: [1] },
      { id: 'acs5_b01001_pct_under18', label: 'Population under 18 (share of group)', type: 'rate', ...R([3, 4, 5, 6, 18, 19, 20, 21], [1]) },
      { id: 'acs5_b01001_pct_65plus', label: 'Population 65 and over (share of group)', type: 'rate', ...R([14, 15, 16, 29, 30, 31], [1]) },
    ],
  },
  {
    table: 'B01002', domain: 'demographics', race: true, name: 'Median age', baseTable: 'B01002',
    indicators: [{ id: 'acs5_b01002_median_age', label: 'Median age (years)', type: 'median', unit: 'years', var: 1 }],
  },
  {
    table: 'B05003', domain: 'demographics', race: true, name: 'Nativity and citizenship',
    indicators: [
      { id: 'acs5_b05003_foreign_born_rate', label: 'Foreign-born share of population', type: 'rate', ...R([5, 10, 16, 21], [1]) },
      { id: 'acs5_b05003_noncitizen_rate', label: 'Non-U.S.-citizen share of population', type: 'rate', ...R([7, 12, 18, 23], [1]) },
    ],
  },
  {
    table: 'B16005', domain: 'demographics', race: true, name: 'Nativity by language spoken at home and English ability (pop 5+)',
    indicators: [
      { id: 'acs5_b16005_other_language_rate', label: 'Speak a language other than English at home (population 5+)', type: 'rate', ...R([4, 9], [1]) },
      { id: 'acs5_b16005_limited_english_rate', label: 'Speak English less than "very well" (population 5+)', type: 'rate', ...R([6, 11], [1]) },
    ],
  },
  {
    table: 'C21001', domain: 'demographics', race: true, name: 'Veteran status (civilian pop 18+)',
    indicators: [{ id: 'acs5_c21001_veteran_rate', label: 'Veterans (share of civilian population 18+)', type: 'rate', ...R([4, 7, 11, 14], [1]) }],
  },

  // ───────────────────────── EDUCATION ─────────────────────────
  {
    table: 'C15002', domain: 'education', race: true, name: 'Educational attainment (pop 25+)',
    indicators: [
      { id: 'acs5_c15002_less_than_hs_rate', label: 'Adults 25+ with less than a high school diploma', type: 'rate', ...R([3, 8], [1]) },
      { id: 'acs5_c15002_hs_or_higher_rate', label: 'Adults 25+ with a high school diploma or higher', type: 'rate', ...R([4, 5, 6, 9, 10, 11], [1]) },
      { id: 'acs5_c15002_bachelors_or_higher_rate', label: "Adults 25+ with a bachelor's degree or higher", type: 'rate', ...R([6, 11], [1]) },
      { id: 'acs5_c15002_population_25plus', label: 'Population 25 years and over', type: 'count', unit: 'count', vars: [1] },
    ],
  },
  {
    table: 'B14007', domain: 'education', race: true, name: 'School enrollment by level (pop 3+)',
    indicators: [
      { id: 'acs5_b14007_enrolled_rate', label: 'Population 3+ enrolled in school (share of group; age-structure sensitive)', type: 'rate', ...R([2], [1]) },
      { id: 'acs5_b14007_enrolled_students', label: 'Students enrolled in school (all levels)', type: 'count', unit: 'count', vars: [2] },
      { id: 'acs5_b14007_preschool_students', label: 'Students enrolled in nursery school / preschool', type: 'count', unit: 'count', vars: [3] },
      { id: 'acs5_b14007_k12_students', label: 'Students enrolled in kindergarten through grade 12', type: 'count', unit: 'count', vars: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] },
      { id: 'acs5_b14007_college_students', label: 'Students enrolled in college (undergraduate) or graduate/professional school', type: 'count', unit: 'count', vars: [17, 18] },
    ],
  },
  // all-races only
  {
    table: 'B15003', domain: 'education', race: false, name: 'Educational attainment detail (pop 25+)',
    indicators: [
      { id: 'acs5_b15003_graduate_degree_rate', label: "Adults 25+ with a master's, professional or doctorate degree", type: 'rate', ...R([23, 24, 25], [1]) },
      { id: 'acs5_b15003_associates_rate', label: "Adults 25+ whose highest attainment is an associate's degree", type: 'rate', ...R([21], [1]) },
    ],
  },
  {
    table: 'B14003', domain: 'education', race: false, name: 'School enrollment by type, sex and age',
    indicators: [
      { id: 'acs5_b14003_preschool_enrollment_rate_3to4', label: 'Children age 3-4 enrolled in school (preschool enrollment rate)', type: 'rate', ...R([4, 13, 32, 41], [4, 13, 22, 32, 41, 50]) },
    ],
  },
  {
    table: 'B14005', domain: 'education', race: false, name: 'Sex by school enrollment by educational attainment by employment (age 16-19)',
    indicators: [
      { id: 'acs5_b14005_not_enrolled_no_diploma_rate', label: 'Youth 16-19 not enrolled in school and without a high school diploma (dropout proxy)', type: 'rate', ...R([12, 26], [1]) },
    ],
  },
  {
    table: 'B28005', domain: 'education', race: false, name: 'School-age children computer and Internet access',
    indicators: [
      { id: 'acs5_b28005_children_no_broadband_rate', label: 'Children under 18 without a broadband Internet subscription (incl. no computer)', type: 'rate', ...R([4, 6, 7], [2]) },
      { id: 'acs5_b28005_children_no_computer_rate', label: 'Children under 18 with no computer at home', type: 'rate', ...R([7], [2]) },
    ],
  },
];

// Human-readable expectations used to assert variable layouts (checked against groups/<G>.json labels)
// key: group, value: { varNumber: 'substring the label must contain' }
// Base (all-race) table variable mappings for tables whose base layout differs from the race-iterated layout (the base table is coarser/finer, so the race
// variable numbers do NOT apply to it). Used ONLY as the 'all' fallback when the sum of the race tables is incomplete (ACS 1-year drops small groups).
// baseAssert pins labels of the base variables the mapping relies on (checked per vintage; mismatch = mapping not used).
export const BASE_MAP = {
  B25014: { assert: { 3: '0.50 or less', 5: '1.01 to 1.50', 7: '2.01 or more', 13: '2.01 or more' },
    ind: { acs5_b25014_overcrowded_rate: R([5, 6, 7, 11, 12, 13], [1]) } },
  B25032: { assert: { 3: '1, detached', 11: 'Mobile home', 14: '1, detached', 22: 'Mobile home' },
    ind: { acs5_b25032_single_family_rate: R([3, 4, 14, 15], [1]), acs5_b25032_multifamily_5plus_rate: R([7, 8, 9, 10, 18, 19, 20, 21], [1]), acs5_b25032_mobile_home_rate: R([11, 22], [1]) } },
  B01001: { assert: { 3: 'Under 5', 25: '85', 27: 'Under 5', 49: '85' },
    ind: { acs5_b01001_pct_under18: R([3, 4, 5, 6, 27, 28, 29, 30], [1]), acs5_b01001_pct_65plus: R([20, 21, 22, 23, 24, 25, 44, 45, 46, 47, 48, 49], [1]) } },
  B16005: { assert: { 4: 'Speak Spanish', 26: 'Speak Spanish', 45: 'not at all' },
    ind: { acs5_b16005_other_language_rate: R([4, 9, 14, 19, 26, 31, 36, 41], [1]), acs5_b16005_limited_english_rate: R([6, 7, 8, 11, 12, 13, 16, 17, 18, 21, 22, 23, 28, 29, 30, 33, 34, 35, 38, 39, 40, 43, 44, 45], [1]) } },
  C15002: { assert: { 3: 'Less than 9th', 8: "Bachelor's", 11: 'Less than 9th', 17: 'Graduate' },
    ind: { acs5_c15002_less_than_hs_rate: R([3, 4, 11, 12], [1]), acs5_c15002_hs_or_higher_rate: R([5, 6, 7, 8, 9, 13, 14, 15, 16, 17], [1]), acs5_c15002_bachelors_or_higher_rate: R([8, 9, 16, 17], [1]) } },
};
for (const c of CATALOG) { const b = BASE_MAP[c.table]; if (!b) continue; c.baseAssert = b.assert; for (const i of c.indicators) if (b.ind[i.id]) i.base = b.ind[i.id]; }

export const LABEL_ASSERTS = {
  B25008: { 1: 'Total', 2: 'Owner', 3: 'Renter' },
  C15010: { 1: 'Total', 2: 'Science and Engineering', 4: 'Business', 5: 'Education' },
  B25003: { 1: 'Total', 2: 'Owner', 3: 'Renter' },
  B25014: { 1: 'Total', 3: '1.01 or more' },
  B25140: { 1: 'Total', 3: 'Over 30', 4: 'Over 50', 5: 'Not Calculated', 10: 'Rented', 11: 'Over 30', 12: 'Over 50', 13: 'Not Calculated' },
  B25032: { 2: '1, detached', 6: '5 to 9', 9: '50 or more', 10: 'Mobile home' },
  B01001: { 3: 'Under 5', 6: '15 to 17', 14: '65 to 74', 16: '85', 17: 'Female', 18: 'Under 5', 21: '15 to 17', 29: '65 to 74', 31: '85' },
  B05003: { 5: 'Foreign', 10: 'Foreign', 16: 'Foreign', 21: 'Foreign', 7: 'Not a U.S. citizen', 23: 'Not a U.S. citizen' },
  B16005: { 4: 'Speak another language', 6: 'less than "very well"', 9: 'Speak another language', 11: 'less than "very well"' },
  C21001: { 4: 'Veteran', 7: 'Veteran', 11: 'Veteran', 14: 'Veteran' },
  C15002: { 3: 'Less than high school', 4: 'High school graduate', 6: "Bachelor's", 8: 'Less than high school', 11: "Bachelor's" },
  B14007: { 2: 'Enrolled in school', 3: 'preschool', 4: 'kindergarten', 16: 'grade 12', 17: 'undergraduate', 18: 'Graduate' },
  B25002: { 3: 'Vacant' },
  B25024: { 2: '1, detached', 6: '5 to 9', 9: '50 or more', 10: 'Mobile home' },
  B25071: { 1: 'Median gross rent as a percentage' },
  B25034: { 7: '1970 to 1979', 11: '1939 or earlier' },
  B25070: { 7: '30.0 to 34.9', 10: '50.0 percent or more', 11: 'Not computed' },
  B15003: { 21: "Associate's", 23: "Master's", 25: 'Doctorate' },
  B14003: { 4: '3 and 4', 13: '3 and 4', 22: '3 and 4', 32: '3 and 4', 41: '3 and 4', 50: '3 and 4' },
  B14005: { 12: 'Not high school graduate', 26: 'Not high school graduate' },
  B28005: { 2: 'Under 18', 4: 'dial-up', 6: 'Without an Internet', 7: 'No computer' },
};

// Race iteration letters -> canonical groups (Census definitions; verified against groups/<T><L>.json labels)
//   A White alone | B Black or African American alone | C American Indian & Alaska Native alone | D Asian alone
//   E Native Hawaiian & Other Pacific Islander alone | F Some Other Race alone | G Two or More Races
//   H White alone, not Hispanic or Latino | I Hispanic or Latino
export const LETTERS = {
  B: { group: 'black', label: 'Black', basis: 'Black or African American alone (any ethnicity)' },
  C: { group: 'aian', label: 'Native American', basis: 'American Indian and Alaska Native alone (any ethnicity)' },
  D: { group: 'asian', label: 'Asian American', basis: 'Asian alone (any ethnicity)' },
  E: { group: 'nhpi', label: 'Pacific Islander', basis: 'Native Hawaiian and Other Pacific Islander alone (any ethnicity)' },
  F: { group: 'other', label: 'Other', basis: 'Some Other Race alone (any ethnicity)' },
  G: { group: 'multiracial', label: 'Mixed/other', basis: 'Two or More Races (any ethnicity)' },
  H: { group: 'white', label: 'White', basis: 'White alone, not Hispanic or Latino' },
  I: { group: 'hispanic', label: 'Latino', basis: 'Hispanic or Latino (any race)' },
};
// A..G are mutually exclusive race-alone / two-or-more groups that sum to the table total (A = White alone incl. Hispanic).
// Used for 'all' and for reconciliation only; A is NOT emitted (canonical 'white' is H, non-Hispanic).
export const SUM_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
export const OUT_LETTERS = ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
