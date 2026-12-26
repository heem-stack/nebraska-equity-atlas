// Catalog of NEW education ACS indicators (topic-education / census family, scope A + scope C).
// ids are `nea_edu_acs_*` (5-year, tables below) or `nea_edu_acs1_*` (1-year); backfill specs reuse the EXISTING acs5_* ids for vintages the
// existing files do not carry (same definition, verified by label assertions).
// Variable numbers: <GROUP>_<nnn>E / M. type: rate = 100*sum(num)/(sum(den.plus)-sum(den.minus)); count = sum(vars); median = single variable.
// A spec has `variants`: the table/layout used for a range of vintages. An indicator gives `v: { <variantKey>: {num,den}|{vars}|{var} }`.
// Label assertions (`assert`: varNumber -> substring or RegExp that the variable label must satisfy) are checked per variant, per vintage, on the
// race letter A group (or the base group); a vintage that fails an assertion is NOT staged (recorded in the ledger as layout_changed).

const R = (num, plus, minus = []) => ({ num, den: { plus, minus } });
const rate = (id, label, v, extra = {}) => ({ id, label, type: 'rate', v, ...extra });
const count = (id, label, v, extra = {}) => ({ id, label, type: 'count', unit: 'count', v, ...extra });
const median = (id, label, v, extra = {}) => ({ id, label, type: 'median', unit: 'usd', v, ...extra });

const ALL_Y = [2010, 2024];

export const CATALOG = [
  // ───────────── race-iterated (A..I) ─────────────
  {
    key: 'C15002', race: true, name: 'Sex by educational attainment, population 25+ (race iterations)',
    variants: [{ k: 'C', table: 'C15002', years: [2010, 2024], noBase: true,
      assert: { 1: /^Total/, 2: /Male/, 3: /Less than high school/i, 4: /High school graduate/i, 5: /Some college/i, 6: /Bachelor/i, 7: /Female/, 8: /Less than high school/i, 9: /High school graduate/i, 10: /Some college/i, 11: /Bachelor/i } }],
    indicators: [
      rate('nea_edu_acs_c15002_hs_diploma_only_rate', "Adults 25+ whose highest attainment is a high school diploma or equivalency", { C: R([4, 9], [1]) }),
      rate('nea_edu_acs_c15002_some_college_or_associates_rate', "Adults 25+ whose highest attainment is some college or an associate's degree", { C: R([5, 10], [1]) }),
      rate('nea_edu_acs_c15002_male_bachelors_or_higher_rate', "Men 25+ with a bachelor's degree or higher", { C: R([6], [2]) }, { fine: false }),
      rate('nea_edu_acs_c15002_female_bachelors_or_higher_rate', "Women 25+ with a bachelor's degree or higher", { C: R([11], [7]) }, { fine: false }),
      rate('nea_edu_acs_c15002_male_less_than_hs_rate', 'Men 25+ without a high school diploma', { C: R([3], [2]) }, { direction: 'lower_better', fine: false }),
      rate('nea_edu_acs_c15002_female_less_than_hs_rate', 'Women 25+ without a high school diploma', { C: R([8], [7]) }, { direction: 'lower_better', fine: false }),
    ],
  },
  {
    key: 'C15010', race: true, name: "Field of bachelor's degree for first major (race iterations)",
    variants: [{ k: 'C', table: 'C15010', years: [2013, 2024], assert: { 1: /^Total/, 2: /Science and Engineering$/, 3: /Science and Engineering Related/, 4: /Business/, 5: /Education/, 6: /Arts, Humanities/ } }],
    indicators: [
      rate('nea_edu_acs_c15010_sci_eng_related_major_rate', "Bachelor's holders whose first major is a science and engineering related field", { C: R([3], [1]) }, { fine: false }),
      rate('nea_edu_acs_c15010_arts_humanities_major_rate', "Bachelor's holders whose first major is arts, humanities or other", { C: R([6], [1]) }, { fine: false }),
    ],
  },
  {
    key: 'B14007', race: true, name: 'School enrollment by level (race iterations; C14007 for 2010-2011, B14007 from 2012)',
    variants: [
      { k: 'C', table: 'C14007', years: [2010, 2011], noBase: true, assert: { 1: /^Total/, 2: /Enrolled in school/, 3: /nursery school, preschool, kindergarten/, 4: /grade 1 to grade 8/, 5: /grade 9 to grade 12/, 6: /college or graduate school/, 7: /Not enrolled/ } },
      { k: 'B', table: 'B14007', years: [2012, 2024], assert: { 1: /^Total/, 2: /Enrolled in school/, 3: /nursery school, preschool/, 4: /kindergarten/, 5: /grade 1$/, 12: /grade 8$/, 13: /grade 9$/, 16: /grade 12$/, 17: /college, undergraduate/, 18: /Graduate or professional/, 19: /Not enrolled/ } },
    ],
    indicators: [
      count('nea_edu_acs_b14007_grades_1_8_students', 'Residents enrolled in grades 1 to 8', { C: { vars: [4] }, B: { vars: [5, 6, 7, 8, 9, 10, 11, 12] } }),
      count('nea_edu_acs_b14007_grades_9_12_students', 'Residents enrolled in grades 9 to 12', { C: { vars: [5] }, B: { vars: [13, 14, 15, 16] } }),
      count('nea_edu_acs_b14007_preschool_kindergarten_students', 'Residents enrolled in nursery school, preschool or kindergarten', { C: { vars: [3] }, B: { vars: [3, 4] } }, { fine: false }),
      rate('nea_edu_acs_b14007_college_share_of_enrolled_rate', 'Share of enrolled residents who are in college or graduate school', { C: R([6], [2]), B: R([17, 18], [2]) }, { fine: false }),
    ],
  },
  // backfill of EXISTING ids (the existing files start at 2012 because B14007A-I only exist from the 2012 vintage); same definitions
  {
    key: 'B14007_BACKFILL', race: true, name: 'Backfill 2010-2011 of acs5_b14007_* ids from C14007A-I',
    variants: [{ k: 'C', table: 'C14007', years: [2010, 2011], noBase: true, assert: { 1: /^Total/, 2: /Enrolled in school/, 6: /college or graduate school/ } }],
    existingIds: true, backfillOf: 'acs5_b14007',
    indicators: [
      rate('acs5_b14007_enrolled_rate', 'Residents 3+ enrolled in school (%)', { C: R([2], [1]) }),
      count('acs5_b14007_enrolled_students', 'Students enrolled in school', { C: { vars: [2] } }),
      count('acs5_b14007_college_students', 'Students enrolled in college or graduate school', { C: { vars: [6] } }),
    ],
  },
  // ───────────── all-race tables (no race iteration published) ─────────────
  {
    key: 'B15002_BACKFILL', race: false, name: 'Backfill 2010-2011 of acs5_b15003_* ids from B15002 (B15003 starts 2012)',
    variants: [{ k: 'B', table: 'B15002', years: [2010, 2011], assert: { 1: /^Total/, 14: /Associate/, 15: /Bachelor/, 16: /Master/, 17: /Professional/, 18: /Doctorate/, 31: /Associate/, 33: /Master/, 34: /Professional/, 35: /Doctorate/ } }],
    existingIds: true, backfillOf: 'acs5_b15003',
    indicators: [
      rate('acs5_b15003_associates_rate', "Adults 25+ whose highest degree is an associate's", { B: R([14, 31], [1]) }),
      rate('acs5_b15003_graduate_degree_rate', 'Adults 25+ with a graduate or professional degree', { B: R([16, 17, 18, 33, 34, 35], [1]) }),
    ],
  },
  {
    key: 'B15002', race: false, name: 'Sex by educational attainment, population 25+',
    variants: [{ k: 'B', table: 'B15002', years: ALL_Y, assert: { 1: /^Total/, 3: /No schooling/, 4: /Nursery/, 6: /7th and 8th/, 11: /High school graduate/, 12: /less than 1 year/, 13: /1 or more years/, 14: /Associate/, 15: /Bachelor/, 16: /Master/, 17: /Professional/, 18: /Doctorate/, 20: /No schooling/, 23: /7th and 8th/, 29: /less than 1 year/, 30: /1 or more years/, 32: /Bachelor/, 34: /Professional/, 35: /Doctorate/ } }],
    indicators: [
      rate('nea_edu_acs_b15002_less_than_9th_grade_rate', 'Adults 25+ with less than a 9th grade education', { B: R([3, 4, 5, 6, 20, 21, 22, 23], [1]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b15002_some_college_no_degree_rate', 'Adults 25+ whose highest attainment is some college without a degree', { B: R([12, 13, 29, 30], [1]) }),
      rate('nea_edu_acs_b15002_bachelors_only_rate', "Adults 25+ whose highest degree is a bachelor's", { B: R([15, 32], [1]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b15002_professional_or_doctorate_rate', 'Adults 25+ with a professional school degree or doctorate', { B: R([17, 18, 34, 35], [1]) }),
    ],
  },
  {
    key: 'B15001', race: false, name: 'Sex by age by educational attainment, population 18+',
    variants: [{ k: 'B', table: 'B15001', years: ALL_Y, assert: { 1: /^Total/, 11: /25 to 34 years:?$/, 12: /Less than 9th/, 13: /9th to 12th/, 14: /High school graduate/, 17: /Bachelor/, 18: /Graduate/, 35: /65 years and over:?$/, 41: /Bachelor/, 42: /Graduate/, 52: /25 to 34 years:?$/, 53: /Less than 9th/, 54: /9th to 12th/, 55: /High school graduate/, 58: /Bachelor/, 59: /Graduate/, 76: /65 years and over:?$/, 82: /Bachelor/, 83: /Graduate/ } }],
    indicators: [
      rate('nea_edu_acs_b15001_age25_34_bachelors_or_higher_rate', "Adults 25 to 34 with a bachelor's degree or higher", { B: R([17, 18, 58, 59], [11, 52]) }),
      rate('nea_edu_acs_b15001_age25_34_hs_or_higher_rate', 'Adults 25 to 34 with a high school diploma or higher', { B: R([14, 15, 16, 17, 18, 55, 56, 57, 58, 59], [11, 52]) }),
      rate('nea_edu_acs_b15001_age25_34_less_than_hs_rate', 'Adults 25 to 34 without a high school diploma', { B: R([12, 13, 53, 54], [11, 52]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b15001_age65plus_bachelors_or_higher_rate', "Adults 65 and over with a bachelor's degree or higher", { B: R([41, 42, 82, 83], [35, 76]) }),
    ],
  },
  {
    key: 'B14002', race: false, name: 'Sex by school enrollment by level of school by type of school, population 3+',
    variants: [{ k: 'B', table: 'B14002', years: ALL_Y, assert: { 1: /^Total/, 4: /nursery school, preschool:?$/, 5: /Public school/, 6: /Private school/, 8: /Public school/, 9: /Private school/, 17: /Public school/, 18: /Private school/, 20: /Public school/, 21: /Private school/, 23: /Public/, 24: /Private/, 28: /nursery school, preschool:?$/, 30: /Private school/, 32: /Public school/, 33: /Private school/, 41: /Public school/, 42: /Private school/, 44: /Public school/, 45: /Private school/, 47: /Public/, 48: /Private/ } }],
    indicators: [
      rate('nea_edu_acs_b14002_private_school_share_k12_rate', 'Share of residents enrolled in kindergarten through grade 12 who attend private school', { B: R([9, 12, 15, 18, 33, 36, 39, 42], [8, 9, 11, 12, 14, 15, 17, 18, 32, 33, 35, 36, 38, 39, 41, 42]) }),
      rate('nea_edu_acs_b14002_private_school_share_preschool_rate', 'Share of residents enrolled in nursery school or preschool who attend a private program', { B: R([6, 30], [5, 6, 29, 30]) }),
      rate('nea_edu_acs_b14002_private_school_share_college_rate', 'Share of residents enrolled in college or graduate school who attend a private institution', { B: R([21, 24, 45, 48], [20, 21, 23, 24, 44, 45, 47, 48]) }),
      count('nea_edu_acs_b14002_public_k12_students', 'Residents enrolled in public kindergarten through grade 12', { B: { vars: [8, 11, 14, 17, 32, 35, 38, 41] } }),
      count('nea_edu_acs_b14002_private_k12_students', 'Residents enrolled in private kindergarten through grade 12', { B: { vars: [9, 12, 15, 18, 33, 36, 39, 42] } }),
    ],
  },
  {
    key: 'B14003', race: false, name: 'Sex by school enrollment by type of school by age, population 3+',
    variants: [{ k: 'B', table: 'B14003', years: ALL_Y, assert: { 1: /^Total/, 5: /5 to 9/, 6: /10 to 14/, 7: /15 to 17/, 8: /18 and 19/, 9: /20 to 24/, 14: /5 to 9/, 15: /10 to 14/, 16: /15 to 17/, 17: /18 and 19/, 18: /20 to 24/, 23: /5 to 9/, 24: /10 to 14/, 25: /15 to 17/, 26: /18 and 19/, 27: /20 to 24/, 33: /5 to 9/, 34: /10 to 14/, 35: /15 to 17/, 36: /18 and 19/, 37: /20 to 24/, 42: /5 to 9/, 43: /10 to 14/, 44: /15 to 17/, 45: /18 and 19/, 46: /20 to 24/, 51: /5 to 9/, 52: /10 to 14/, 53: /15 to 17/, 54: /18 and 19/, 55: /20 to 24/ } }],
    indicators: [
      rate('nea_edu_acs_b14003_enrollment_rate_5to9', 'Children 5 to 9 enrolled in school', { B: R([5, 14, 33, 42], [5, 14, 23, 33, 42, 51]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b14003_enrollment_rate_10to14', 'Children 10 to 14 enrolled in school', { B: R([6, 15, 34, 43], [6, 15, 24, 34, 43, 52]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b14003_enrollment_rate_15to17', 'Teens 15 to 17 enrolled in school', { B: R([7, 16, 35, 44], [7, 16, 25, 35, 44, 53]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b14003_enrollment_rate_18to19', 'Young adults 18 to 19 enrolled in school', { B: R([8, 17, 36, 45], [8, 17, 26, 36, 45, 54]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b14003_enrollment_rate_20to24', 'Young adults 20 to 24 enrolled in school', { B: R([9, 18, 37, 46], [9, 18, 27, 37, 46, 55]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b14003_private_share_age5to17_rate', 'Share of enrolled children 5 to 17 who attend private school', { B: R([14, 15, 16, 42, 43, 44], [5, 6, 7, 14, 15, 16, 33, 34, 35, 42, 43, 44]) }),
    ],
  },
  {
    key: 'B14004', race: false, name: 'Sex by college or graduate school enrollment by type of school by age, population 15+',
    variants: [{ k: 'B', table: 'B14004', years: ALL_Y, assert: { 5: /18 to 24/, 6: /25 to 34/, 10: /18 to 24/, 11: /25 to 34/, 15: /18 to 24/, 16: /25 to 34/, 21: /18 to 24/, 22: /25 to 34/, 26: /18 to 24/, 27: /25 to 34/, 31: /18 to 24/, 32: /25 to 34/ } }],
    indicators: [
      rate('nea_edu_acs_b14004_college_enrollment_rate_18to24', 'Young adults 18 to 24 enrolled in college or graduate school', { B: R([5, 10, 21, 26], [5, 10, 15, 21, 26, 31]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b14004_college_enrollment_rate_25to34', 'Adults 25 to 34 enrolled in college or graduate school', { B: R([6, 11, 22, 27], [6, 11, 16, 22, 27, 32]) }, { direction: 'higher_better' }),
    ],
  },
  {
    key: 'B14005', race: false, name: 'Sex by school enrollment by educational attainment by employment status, ages 16 to 19',
    variants: [{ k: 'B', table: 'B14005', years: ALL_Y, assert: { 1: /^Total/, 3: /Enrolled in school/, 10: /Unemployed/, 11: /Not in labor force/, 14: /Unemployed/, 15: /Not in labor force/, 17: /Enrolled in school/, 24: /Unemployed/, 25: /Not in labor force/, 28: /Unemployed/, 29: /Not in labor force/ } }],
    indicators: [
      rate('nea_edu_acs_b14005_enrolled_rate_16to19', 'Youth 16 to 19 enrolled in school', { B: R([3, 17], [1]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b14005_not_enrolled_not_working_rate_16to19', 'Youth 16 to 19 neither enrolled in school nor working (disconnected youth)', { B: R([10, 11, 14, 15, 24, 25, 28, 29], [1]) }, { direction: 'lower_better' }),
    ],
  },
  {
    key: 'B14006', race: false, name: 'Poverty status by school enrollment by level of school, population 3+',
    variants: [{ k: 'B', table: 'B14006', years: ALL_Y, assert: { 3: /Enrolled in school/, 4: /nursery school, preschool/, 5: /kindergarten/, 8: /grade 9 to grade 12/, 9: /college undergraduate/, 13: /Enrolled in school/, 14: /nursery school, preschool/, 15: /kindergarten/, 18: /grade 9 to grade 12/, 19: /college undergraduate/ } }],
    indicators: [
      rate('nea_edu_acs_b14006_student_poverty_rate_all_levels', 'Residents enrolled in school with income below the poverty level', { B: R([3], [3, 13]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b14006_student_poverty_rate_k12', 'Residents enrolled in kindergarten through grade 12 with income below the poverty level', { B: R([5, 6, 7, 8], [5, 6, 7, 8, 15, 16, 17, 18]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b14006_student_poverty_rate_preschool', 'Residents enrolled in nursery school or preschool with income below the poverty level', { B: R([4], [4, 14]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b14006_student_poverty_rate_undergraduate', 'Undergraduate students with income below the poverty level', { B: R([9], [9, 19]) }, { direction: 'lower_better' }),
    ],
  },
  {
    key: 'B17003', race: false, name: 'Poverty status of individuals 25+ by sex by educational attainment',
    variants: [{ k: 'B', table: 'B17003', years: ALL_Y, assert: { 4: /Less than high school/, 5: /High school graduate/, 6: /Some college/, 7: /Bachelor/, 9: /Less than high school/, 10: /High school graduate/, 11: /Some college/, 12: /Bachelor/, 15: /Less than high school/, 16: /High school graduate/, 17: /Some college/, 18: /Bachelor/, 20: /Less than high school/, 21: /High school graduate/, 22: /Some college/, 23: /Bachelor/ } }],
    indicators: [
      rate('nea_edu_acs_b17003_poverty_rate_less_than_hs', 'Adults 25+ without a high school diploma living below the poverty level', { B: R([4, 9], [4, 9, 15, 20]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b17003_poverty_rate_hs_diploma', 'Adults 25+ with only a high school diploma living below the poverty level', { B: R([5, 10], [5, 10, 16, 21]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b17003_poverty_rate_some_college', "Adults 25+ with some college or an associate's degree living below the poverty level", { B: R([6, 11], [6, 11, 17, 22]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b17003_poverty_rate_bachelors_or_higher', "Adults 25+ with a bachelor's degree or higher living below the poverty level", { B: R([7, 12], [7, 12, 18, 23]) }, { direction: 'lower_better' }),
    ],
  },
  {
    key: 'B20004', race: false, name: 'Median earnings in the past 12 months by sex by educational attainment, population 25+',
    variants: [{ k: 'B', table: 'B20004', years: ALL_Y, assert: { 2: /Less than high school/, 3: /High school graduate/, 4: /Some college/, 5: /Bachelor/, 6: /Graduate or professional/ } }],
    indicators: [
      median('nea_edu_acs_b20004_median_earnings_less_than_hs', 'Median earnings of workers 25+ without a high school diploma', { B: { var: 2 } }, { direction: 'higher_better' }),
      median('nea_edu_acs_b20004_median_earnings_hs_diploma', 'Median earnings of workers 25+ with only a high school diploma', { B: { var: 3 } }, { direction: 'higher_better' }),
      median('nea_edu_acs_b20004_median_earnings_some_college', "Median earnings of workers 25+ with some college or an associate's degree", { B: { var: 4 } }, { direction: 'higher_better' }),
      median('nea_edu_acs_b20004_median_earnings_bachelors', "Median earnings of workers 25+ whose highest degree is a bachelor's", { B: { var: 5 } }, { direction: 'higher_better' }),
      median('nea_edu_acs_b20004_median_earnings_graduate', 'Median earnings of workers 25+ with a graduate or professional degree', { B: { var: 6 } }, { direction: 'higher_better' }),
    ],
  },
  {
    key: 'B23006', race: false, name: 'Educational attainment by employment status, population 25 to 64',
    variants: [{ k: 'B', table: 'B23006', years: ALL_Y, assert: { 2: /Less than high school/, 6: /Employed/, 7: /Unemployed/, 9: /High school graduate/, 13: /Employed/, 14: /Unemployed/, 16: /Some college/, 20: /Employed/, 21: /Unemployed/, 23: /Bachelor/, 27: /Employed/, 28: /Unemployed/ } }],
    indicators: [
      rate('nea_edu_acs_b23006_unemployment_rate_less_than_hs', 'Unemployment rate of civilians 25 to 64 without a high school diploma', { B: R([7], [6, 7]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b23006_unemployment_rate_hs_diploma', 'Unemployment rate of civilians 25 to 64 with only a high school diploma', { B: R([14], [13, 14]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b23006_unemployment_rate_some_college', "Unemployment rate of civilians 25 to 64 with some college or an associate's degree", { B: R([21], [20, 21]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b23006_unemployment_rate_bachelors_or_higher', "Unemployment rate of civilians 25 to 64 with a bachelor's degree or higher", { B: R([28], [27, 28]) }, { direction: 'lower_better' }),
      rate('nea_edu_acs_b23006_employed_share_less_than_hs', 'Adults 25 to 64 without a high school diploma who are employed civilians', { B: R([6], [2]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b23006_employed_share_hs_diploma', 'Adults 25 to 64 with only a high school diploma who are employed civilians', { B: R([13], [9]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b23006_employed_share_some_college', "Adults 25 to 64 with some college or an associate's degree who are employed civilians", { B: R([20], [16]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b23006_employed_share_bachelors_or_higher', "Adults 25 to 64 with a bachelor's degree or higher who are employed civilians", { B: R([27], [23]) }, { direction: 'higher_better' }),
    ],
  },
  {
    key: 'B28006', race: false, name: 'Educational attainment by presence of a computer and type of Internet subscription, population 25+',
    variants: [{ k: 'B', table: 'B28006', years: [2017, 2024], assert: { 2: /Less than high school/, 5: /broadband/, 8: /High school graduate/, 11: /broadband/, 14: /Bachelor/, 17: /broadband/ } }],
    indicators: [
      rate('nea_edu_acs_b28006_broadband_rate_less_than_hs', 'Adults 25+ without a high school diploma with a broadband Internet subscription at home', { B: R([5], [2]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b28006_broadband_rate_hs_some_college', "Adults 25+ with a high school diploma or some college with a broadband Internet subscription at home", { B: R([11], [8]) }, { direction: 'higher_better' }),
      rate('nea_edu_acs_b28006_broadband_rate_bachelors_or_higher', "Adults 25+ with a bachelor's degree or higher with a broadband Internet subscription at home", { B: R([17], [14]) }, { direction: 'higher_better' }),
    ],
  },
  {
    key: 'B06009', race: false, name: 'Place of birth by educational attainment, population 25+',
    variants: [{ k: 'B', table: 'B06009', years: ALL_Y, assert: { 25: /Foreign born/, 26: /Less than high school/, 29: /Bachelor/, 30: /Graduate or professional/ } }],
    indicators: [
      rate('nea_edu_acs_b06009_foreign_born_bachelors_or_higher_rate', "Foreign-born adults 25+ with a bachelor's degree or higher", { B: R([29, 30], [25]) }),
      rate('nea_edu_acs_b06009_foreign_born_less_than_hs_rate', 'Foreign-born adults 25+ without a high school diploma', { B: R([26], [25]) }, { direction: 'lower_better' }),
    ],
  },
  {
    key: 'B09001', race: false, name: 'Population under 18 by age',
    variants: [{ k: 'B', table: 'B09001', years: ALL_Y, assert: { 1: /^Total/, 4: /3 and 4 years/, 5: /5 years/, 6: /6 to 8/, 7: /9 to 11/, 8: /12 to 14/, 9: /15 to 17/ } }],
    indicators: [
      count('nea_edu_acs_b09001_children_3_4', 'Children 3 and 4 years old (preschool age)', { B: { vars: [4] } }),
      count('nea_edu_acs_b09001_children_5_17', 'Children 5 to 17 years old (school age)', { B: { vars: [5, 6, 7, 8, 9] } }),
    ],
  },
];

// ACS 1-year, race-iterated B15002A-I (published only in the 1-year product; 1-year exists for geographies of 65,000+ people)
export const CATALOG_1YR = [
  {
    key: 'B15002_1YR', race: true, survey: 'acs1', name: 'Sex by educational attainment, population 25+ (race iterations B15002A-I, ACS 1-year)',
    variants: [{ k: 'A', table: 'B15002', years: [2010, 2025], assert: { 1: /^Total/, 3: /Less than 9th/, 4: /9th to 12th/, 5: /Regular high school diploma/, 6: /GED/, 7: /Some college/, 8: /Associate/, 9: /Bachelor/, 10: /Graduate/, 12: /Less than 9th/, 13: /9th to 12th/, 14: /Regular high school diploma/, 15: /GED/, 16: /Some college/, 17: /Associate/, 18: /Bachelor/, 19: /Graduate/ } }],
    baseAssert: { 12: /less than 1 year/, 13: /1 or more years/, 14: /Associate/, 15: /Bachelor/, 16: /Master/, 17: /Professional/, 18: /Doctorate/, 29: /less than 1 year/, 30: /1 or more years/, 31: /Associate/, 32: /Bachelor/, 33: /Master/, 34: /Professional/, 35: /Doctorate/ },
    indicators: [
      rate('nea_edu_acs1_b15002_regular_hs_diploma_rate', 'Adults 25+ whose highest attainment is a regular high school diploma (ACS 1-year)', { A: R([5, 14], [1]) }),
      rate('nea_edu_acs1_b15002_ged_rate', 'Adults 25+ whose highest attainment is a GED or alternative credential (ACS 1-year)', { A: R([6, 15], [1]) }),
      rate('nea_edu_acs1_b15002_some_college_no_degree_rate', 'Adults 25+ whose highest attainment is some college without a degree (ACS 1-year)', { A: R([7, 16], [1]) }, { base: R([12, 13, 29, 30], [1]) }),
      rate('nea_edu_acs1_b15002_associates_rate', "Adults 25+ whose highest degree is an associate's (ACS 1-year, detail by race)", { A: R([8, 17], [1]) }, { base: R([14, 31], [1]) }),
      rate('nea_edu_acs1_b15002_bachelors_only_rate', "Adults 25+ whose highest degree is a bachelor's (ACS 1-year)", { A: R([9, 18], [1]) }, { base: R([15, 32], [1]) }),
      rate('nea_edu_acs1_b15002_graduate_degree_rate', 'Adults 25+ with a graduate or professional degree (ACS 1-year detail by race)', { A: R([10, 19], [1]) }, { base: R([16, 17, 18, 33, 34, 35], [1]) }),
    ],
  },
];

// Scope C: school-district geographies (unified; elementary/secondary are probed and recorded)
export const CATALOG_SD = [
  {
    key: 'C15002', race: true, name: 'Sex by educational attainment, population 25+ (race iterations)',
    variants: [{ k: 'C', table: 'C15002', years: ALL_Y, noBase: true, assert: CATALOG[0].variants[0].assert }],
    indicators: [
      rate('nea_edu_acs_sd_c15002_bachelors_or_higher_rate', "Adults 25+ living in the school district with a bachelor's degree or higher", { C: R([6, 11], [1]) }),
      rate('nea_edu_acs_sd_c15002_hs_or_higher_rate', 'Adults 25+ living in the school district with a high school diploma or higher', { C: R([4, 5, 6, 9, 10, 11], [1]) }),
      rate('nea_edu_acs_sd_c15002_less_than_hs_rate', 'Adults 25+ living in the school district without a high school diploma', { C: R([3, 8], [1]) }, { direction: 'lower_better' }),
      count('nea_edu_acs_sd_c15002_population_25plus', 'Adults 25+ living in the school district (attainment universe)', { C: { vars: [1] } }),
    ],
  },
  {
    key: 'B01001', race: true, name: 'Sex by age (race iterations)',
    variants: [{ k: 'B', table: 'B01001', years: ALL_Y, assert: { 4: /5 to 9/, 5: /10 to 14/, 6: /15 to 17/, 19: /5 to 9/, 20: /10 to 14/, 21: /15 to 17/ } }],
    indicators: [
      count('nea_edu_acs_sd_b01001_children_5_17', 'Children 5 to 17 living in the school district', { B: { vars: [4, 5, 6, 19, 20, 21] } }),
    ],
  },
  {
    key: 'B17001', race: true, name: 'Poverty status by sex by age (race iterations)',
    variants: [{ k: 'B', table: 'B17001', years: ALL_Y, assert: { 5: /5 years/, 9: /16 and 17/, 19: /5 years/, 23: /16 and 17/, 34: /5 years/, 38: /16 and 17/, 48: /5 years/, 52: /16 and 17/ } }],
    indicators: [
      rate('nea_edu_acs_sd_b17001_child_poverty_rate_5_17', 'Children 5 to 17 living in the school district with income below the poverty level', { B: R([5, 6, 7, 8, 9, 19, 20, 21, 22, 23], [5, 6, 7, 8, 9, 19, 20, 21, 22, 23, 34, 35, 36, 37, 38, 48, 49, 50, 51, 52]) }, { direction: 'lower_better' }),
    ],
  },
  {
    key: 'B14007', race: true, name: 'School enrollment by level (race iterations, 2012+)',
    variants: [{ k: 'B', table: 'B14007', years: [2012, 2024], assert: CATALOG[2].variants[1].assert }],
    indicators: [
      count('nea_edu_acs_sd_b14007_k12_students', 'Residents of the school district enrolled in kindergarten through grade 12', { B: { vars: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] } }),
    ],
  },
  { key: 'B14002', race: false, name: CATALOG.find((c) => c.key === 'B14002').name, variants: CATALOG.find((c) => c.key === 'B14002').variants,
    indicators: [
      rate('nea_edu_acs_sd_b14002_private_school_share_k12_rate', 'Share of school-district residents enrolled in kindergarten through grade 12 who attend private school', { B: R([9, 12, 15, 18, 33, 36, 39, 42], [8, 9, 11, 12, 14, 15, 17, 18, 32, 33, 35, 36, 38, 39, 41, 42]) }),
    ] },
  { key: 'B09001', race: false, name: 'Population under 18 by age', variants: CATALOG.find((c) => c.key === 'B09001').variants,
    indicators: [ count('nea_edu_acs_sd_b09001_children_5_17', 'Children 5 to 17 living in the school district (all races)', { B: { vars: [5, 6, 7, 8, 9] } }) ] },
  { key: 'B14006', race: false, name: CATALOG.find((c) => c.key === 'B14006').name, variants: CATALOG.find((c) => c.key === 'B14006').variants,
    indicators: [ rate('nea_edu_acs_sd_b14006_student_poverty_rate_k12', 'School-district residents enrolled in kindergarten through grade 12 with income below the poverty level', { B: R([5, 6, 7, 8], [5, 6, 7, 8, 15, 16, 17, 18]) }, { direction: 'lower_better' }) ] },
  { key: 'B28005', race: false, name: 'Age by presence of a computer and type of Internet subscription',
    variants: [{ k: 'B', table: 'B28005', years: [2017, 2024], assert: { 2: /Under 18/, 5: /broadband/, 6: /Without an Internet/, 7: /No computer/ } }],
    indicators: [ rate('nea_edu_acs_sd_b28005_children_no_broadband_rate', 'Children under 18 in the school district without a broadband Internet subscription', { B: R([4, 6, 7], [2]) }, { direction: 'lower_better' }) ] },
];
