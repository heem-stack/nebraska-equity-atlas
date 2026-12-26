// Measure specs for the demographics topic (ACS 5-year and 1-year detailed tables).
// A spec names a measure by normalized LABEL PATHS (see lib/labels.mjs) so each vintage resolves its own variable numbers.
// iter:true  -> table has race iterations A..I (rows for black/aian/asian/nhpi/other/multiracial = alone any ethnicity; white = White alone NOT Hispanic (H); hispanic = I) + 'all'
// iter:false -> all-race only (race_group 'all') unless the spec carries raceGroup/raceLabel (B03002 partition, alone-or-in-combination)
// Existing measures in other domains are NOT repeated (B11001 married-couple / female-householder / living-alone, B10051 responsible %, B05003 foreign-born
// and noncitizen, B16005 other-language and limited-English, C21001 veteran rate, B25xxx housing, civic nea_civ_*).
const T = (...p) => ['Total', ...p].join('!!');
const SEX = ['Male', 'Female'];
const both = (...tail) => SEX.map((s) => T(s, ...tail));
const AGE = {
  u5: ['Under 5 years'], a5_17: ['5 to 9 years', '10 to 14 years', '15 to 17 years'], a18_24: ['18 and 19 years', '20 to 24 years'],
  a25_44: ['25 to 29 years', '30 to 34 years', '35 to 44 years'], a45_64: ['45 to 54 years', '55 to 64 years'],
  a65_74: ['65 to 74 years'], a75p: ['75 to 84 years', '85 years and over'],
};
// The all-race base table B01001 splits several bands more finely than the race-iteration tables (B01001A-I); bages() lists the base-table lines for the same bands.
const BAGE = { u5: ['Under 5 years'], a5_17: ['5 to 9 years', '10 to 14 years', '15 to 17 years'], a18_24: ['18 and 19 years', '20 years', '21 years', '22 to 24 years'], a25_44: ['25 to 29 years', '30 to 34 years', '35 to 39 years', '40 to 44 years'], a45_64: ['45 to 49 years', '50 to 54 years', '55 to 59 years', '60 and 61 years', '62 to 64 years'], a65_74: ['65 and 66 years', '67 to 69 years', '70 to 74 years'], a75p: ['75 to 79 years', '80 to 84 years', '85 years and over'] };
const bages = (...keys) => keys.flatMap((k) => BAGE[k].flatMap((l) => both(l)));
const ages = (...keys) => keys.flatMap((k) => AGE[k].flatMap((l) => both(l)));
const SPOUSE = ['no spouse present', 'no wife present', 'no husband present'];
const KIDS = ['With own children of the householder under 18 years', 'With own children under 18 years'];
const altFamily = (type, tail = []) => { // alternate wordings of the family-type paths across vintages
  if (type === 'married') return KIDS.map((k) => T('Married-couple family', k));
  const who = type === 'male' ? ['Male householder, no spouse present', 'Male householder, no wife present'] : ['Female householder, no spouse present', 'Female householder, no husband present'];
  return who.flatMap((w) => KIDS.map((k) => T('Other family', w, k)));
};

const P = 'percent';
const rate = (id, label, table, num, den, o = {}) => ({ id, label, table, iter: true, kind: 'rate', num, den, unit: P, decimals: 1, ...o });
const count = (id, label, table, paths, o = {}) => ({ id, label, table, iter: true, kind: 'count', paths, unit: 'count', decimals: 0, ...o });
const median = (id, label, table, path, o = {}) => ({ id, label, table, iter: true, kind: 'median', path, unit: 'years', decimals: 1, ...o });
const rateAll = (id, label, table, num, den, o = {}) => rate(id, label, table, num, den, { iter: false, ...o });
const countAll = (id, label, table, paths, o = {}) => count(id, label, table, paths, { iter: false, ...o });

export const SUBTOPIC = {
  composition: 'Population and race/ethnicity composition', age_sex: 'Age and sex', households: 'Households and families', marital: 'Marital status',
  nativity: 'Nativity, citizenship and place of birth', language: 'Language spoken at home', ancestry: 'Ancestry', veterans: 'Veterans', migration: 'Residence one year ago',
  group_quarters: 'Group quarters', hispanic_origin: 'Hispanic or Latino origin',
};

const TOT = ['Total'];
export const SPECS = [];
const add = (sub, specs) => { for (const s of specs) SPECS.push({ subtopic: sub, ...s }); };

// ------------------------------------------------------------ total population and race / Hispanic composition
add('composition', [
  countAll('acs5_b01003_population_total', 'Total population (published ACS total, all races)', 'B01003', TOT, { race_basis: 'not_applicable' }),
]);
const B03002 = {
  all: ['Total', 'All'], white: [T('Not Hispanic or Latino', 'White alone'), 'White'], black: [T('Not Hispanic or Latino', 'Black or African American alone'), 'Black'],
  aian: [T('Not Hispanic or Latino', 'American Indian and Alaska Native alone'), 'Native American'], asian: [T('Not Hispanic or Latino', 'Asian alone'), 'Asian American'],
  nhpi: [T('Not Hispanic or Latino', 'Native Hawaiian and Other Pacific Islander alone'), 'Pacific Islander'], other: [T('Not Hispanic or Latino', 'Some other race alone'), 'Other'],
  multiracial: [T('Not Hispanic or Latino', 'Two or more races'), 'Mixed/other'], hispanic: [T('Hispanic or Latino'), 'Latino'],
};
for (const [g, [path, lab]] of Object.entries(B03002)) {
  add('composition', [{ id: 'acs5_b03002_population', label: 'Population by race and Hispanic origin (non-Hispanic race alone; Hispanic any race)', table: 'B03002', iter: false, kind: 'count', paths: [path], unit: 'count', decimals: 0, raceGroup: g, raceLabel: lab, race_basis: 'nonhispanic_all' }]);
  if (g !== 'all') add('composition', [{ id: 'acs5_b03002_population_share', label: 'Share of population by race and Hispanic origin (non-Hispanic race alone; Hispanic any race)', table: 'B03002', iter: false, kind: 'rate', num: [path], den: TOT, unit: P, decimals: 1, raceGroup: g, raceLabel: lab, race_basis: 'nonhispanic_all' }]);
}
// White alone-or-in-combination (B02008) includes Hispanic residents, so it is deliberately NOT published under the site's `white` slug (white = non-Hispanic White everywhere on the site).
const AOIC = { black: ['B02009', 'Black'], aian: ['B02010', 'Native American'], asian: ['B02011', 'Asian American'], nhpi: ['B02012', 'Pacific Islander'], other: ['B02013', 'Other'] };
for (const [g, [tb, lab]] of Object.entries(AOIC)) {
  add('composition', [
    { id: 'acs5_b02_population_alone_or_in_combination', label: 'Population who reported the race alone or in combination with other races (groups overlap; White includes Hispanic)', table: tb, iter: false, kind: 'count', paths: TOT, unit: 'count', decimals: 0, raceGroup: g, raceLabel: lab, race_basis: 'alone_or_in_combination' },
    { id: 'acs5_b02_population_alone_or_in_combination_share', label: 'Share of total population who reported the race alone or in combination (groups overlap; White includes Hispanic)', table: tb, iter: false, kind: 'rate', num: TOT, den: ['Total'], denFrom: { table: 'B01003', path: 'Total' }, unit: P, decimals: 1, raceGroup: g, raceLabel: lab, race_basis: 'alone_or_in_combination' },
  ]);
}

// ------------------------------------------------------------ age and sex (B01001 / B01002 iterations)
const TB = 'B01001';
const U18 = [...both('Under 5 years'), ...both('5 to 9 years'), ...both('10 to 14 years'), ...both('15 to 17 years')];
const sh = (id, label, keys) => rate(id, label, TB, ages(...keys), TOT, { base: { num: bages(...keys), den: TOT } });
add('age_sex', [
  sh('acs5_b01001_pct_under5', 'Population under 5 (share of group)', ['u5']),
  sh('acs5_b01001_pct_5_to_17', 'Population 5 to 17 (school age, share of group)', ['a5_17']),
  sh('acs5_b01001_pct_18_to_24', 'Population 18 to 24 (share of group)', ['a18_24']),
  sh('acs5_b01001_pct_25_to_44', 'Population 25 to 44 (share of group)', ['a25_44']),
  sh('acs5_b01001_pct_45_to_64', 'Population 45 to 64 (share of group)', ['a45_64']),
  sh('acs5_b01001_pct_65_to_74', 'Population 65 to 74 (share of group)', ['a65_74']),
  sh('acs5_b01001_pct_75plus', 'Population 75 and over (share of group)', ['a75p']),
  sh('acs5_b01001_pct_18_to_64', 'Population 18 to 64 (working-age, share of group)', ['a18_24', 'a25_44', 'a45_64']),
  rate('acs5_b01001_pct_female', 'Female share of population', TB, [T('Female')], TOT),
  count('acs5_b01001_population_under5', 'Children under 5 (count)', TB, ages('u5')),
  count('acs5_b01001_population_under18', 'Children under 18 (count)', TB, U18),
  count('acs5_b01001_population_65plus', 'Adults 65 and over (count)', TB, ages('a65_74', 'a75p'), { base: { paths: bages('a65_74', 'a75p') } }),
  count('acs5_b01001_population_female', 'Female population (count)', TB, [T('Female')]),
  { ...rate('acs5_b01001_dependency_ratio_total', 'Age dependency ratio: people under 18 plus 65 and over per 100 people 18 to 64', TB, [...U18, ...ages('a65_74', 'a75p')], ages('a18_24', 'a25_44', 'a45_64'), { base: { num: [...U18, ...bages('a65_74', 'a75p')], den: bages('a18_24', 'a25_44', 'a45_64') } }), kind: 'ratio', unit: 'rate', per: 'per 100 people aged 18 to 64', decimals: 1 },
  { ...rate('acs5_b01001_dependency_ratio_old_age', 'Old-age dependency ratio: people 65 and over per 100 people 18 to 64', TB, ages('a65_74', 'a75p'), ages('a18_24', 'a25_44', 'a45_64'), { base: { num: bages('a65_74', 'a75p'), den: bages('a18_24', 'a25_44', 'a45_64') } }), kind: 'ratio', unit: 'rate', per: 'per 100 people aged 18 to 64', decimals: 1 },
  { ...rate('acs5_b01001_dependency_ratio_youth', 'Youth dependency ratio: people under 18 per 100 people 18 to 64', TB, U18, ages('a18_24', 'a25_44', 'a45_64'), { base: { num: U18, den: bages('a18_24', 'a25_44', 'a45_64') } }), kind: 'ratio', unit: 'rate', per: 'per 100 people aged 18 to 64', decimals: 1 },
  median('acs5_b01002_median_age_male', 'Median age, men (years)', 'B01002', ['Median age --!!Male', 'Median age!!Male']),
  median('acs5_b01002_median_age_female', 'Median age, women (years)', 'B01002', ['Median age --!!Female', 'Median age!!Female']),
]);

// ------------------------------------------------------------ households and families
const HH = 'B11001';
add('households', [
  rate('acs5_b11001_family_household_rate', 'Family households (share of households)', HH, [T('Family households')], TOT),
  rate('acs5_b11001_male_householder_family_rate', 'Male-householder families, no spouse present (share of households)', HH, [[T('Family households', 'Other family', 'Male householder, no spouse present'), T('Family households', 'Other family', 'Male householder, no wife present')]], TOT),
  rate('acs5_b11001_nonfamily_household_rate', 'Nonfamily households (share of households)', HH, [T('Nonfamily households')], TOT),
  rate('acs5_b11001_nonfamily_not_alone_rate', 'Nonfamily households with the householder not living alone (share of households)', HH, [T('Nonfamily households', 'Householder not living alone')], TOT),
  rate('acs5_b11002_family_household_population_rate', 'Residents living in family households (share of people in households)', 'B11002', [T('In family households')], TOT),
  rate('acs5_b11002_nonfamily_household_population_rate', 'Residents living in nonfamily households (share of people in households)', 'B11002', [T('In nonfamily households')], TOT),
  rateAll('acs5_b11003_families_with_children_rate', 'Families with own children under 18 (share of families)', 'B11003', [altFamily('married'), altFamily('male'), altFamily('female')], TOT),
  rateAll('acs5_b11003_single_parent_family_rate', 'Single-parent families with own children under 18 (share of families)', 'B11003', [altFamily('male'), altFamily('female')], TOT),
  rateAll('acs5_b11003_female_single_parent_family_rate', 'Female-householder families with own children under 18, no spouse present (share of families)', 'B11003', [altFamily('female')], TOT),
  rateAll('acs5_b11005_households_with_children_rate', 'Households with one or more people under 18 (share of households)', 'B11005', [T('Households with one or more people under 18 years')], TOT),
  rateAll('acs5_b11007_households_with_older_adults_rate', 'Households with one or more people 65 and over (share of households)', 'B11007', [T('Households with one or more people 65 years and over')], TOT),
  rateAll('acs5_b11007_older_adult_one_person_household_rate', 'One-person households among households with someone 65 and over (share of those households)', 'B11007', [T('Households with one or more people 65 years and over', '1-person household')], [T('Households with one or more people 65 years and over')]),
  rateAll('acs5_b11016_large_household_rate', 'Households with 5 or more people (share of households)', 'B11016', [T('Family households', '5-person household'), T('Family households', '6-person household'), T('Family households', '7-or-more person household'), T('Nonfamily households', '5-person household'), T('Nonfamily households', '6-person household'), T('Nonfamily households', '7-or-more person household')], TOT),
  rateAll('acs5_b11016_one_person_household_rate', 'One-person households (share of households)', 'B11016', [T('Nonfamily households', '1-person household')], TOT),
  rateAll('acs5_b11017_multigenerational_household_rate', 'Multigenerational households (share of households)', 'B11017', [T('Multigenerational households')], TOT),
  rateAll('acs5_b11009_same_sex_couple_household_rate', 'Same-sex couple households, married or cohabiting (share of households)', 'B11009', [T('Married couple households', 'Same-sex'), T('Cohabiting couple households', 'Same-sex')], TOT),
  countAll('acs5_b11009_same_sex_couple_households', 'Same-sex couple households, married or cohabiting (count)', 'B11009', [T('Married couple households', 'Same-sex'), T('Cohabiting couple households', 'Same-sex')]),
  rateAll('acs5_b11009_cohabiting_couple_household_rate', 'Cohabiting couple households (share of households)', 'B11009', [T('Cohabiting couple households')], TOT),
  rateAll('acs5_b11009_married_couple_household_rate', 'Married-couple households (share of households)', 'B11009', [T('Married couple households')], TOT),
  count('acs5_b10051_grandparents_with_grandchildren', 'Grandparents living with their own grandchildren under 18 (count)', 'B10051', TOT),
  count('acs5_b10051_grandparents_responsible_count', 'Grandparents responsible for their own grandchildren under 18 (count)', 'B10051', [T('Grandparent responsible for own grandchildren under 18 years')]),
]);

// ------------------------------------------------------------ marital status (population 15 and over)
const MAR = (id, label, st) => rate(id, label, 'B12002', both(st), TOT, { baseTable: 'B12001' });
add('marital', [
  MAR('acs5_b12002_never_married_rate', 'Never married (share of people 15 and over)', 'Never married'),
  MAR('acs5_b12002_now_married_rate', 'Now married, except separated (share of people 15 and over)', 'Now married (except separated)'),
  MAR('acs5_b12002_separated_rate', 'Separated (share of people 15 and over)', 'Separated'),
  MAR('acs5_b12002_widowed_rate', 'Widowed (share of people 15 and over)', 'Widowed'),
  MAR('acs5_b12002_divorced_rate', 'Divorced (share of people 15 and over)', 'Divorced'),
  { ...count('acs5_b12002_population_15plus', 'Population 15 and over (marital status universe, count)', 'B12002', TOT, { baseTable: 'B12001' }) },
  median('acs5_b12007_median_age_first_marriage_male', 'Median age at first marriage, men (years)', 'B12007', ['Median age at first marriage --!!Male', 'Median age at first marriage!!Male']),
  median('acs5_b12007_median_age_first_marriage_female', 'Median age at first marriage, women (years)', 'B12007', ['Median age at first marriage --!!Female', 'Median age at first marriage!!Female']),
]);

// ------------------------------------------------------------ nativity, citizenship, place of birth
add('nativity', [
  rate('acs5_b06004_born_in_state_rate', 'Born in the state of residence (share of people)', 'B06004', [T('Born in state of residence')], TOT),
  rate('acs5_b06004_born_other_state_rate', 'Born in another U.S. state (share of people)', 'B06004', [T('Born in other state in the United States')], TOT),
  rate('acs5_b06004_native_born_abroad_rate', 'U.S.-born citizens born outside the 50 states, such as Puerto Rico or abroad to American parents (share of people)', 'B06004', [T('Native; born outside the United States')], TOT),
  rateAll('acs5_b05001_native_born_rate', 'U.S. citizens by birth (share of people)', 'B05001', [T('U.S. citizen, born in the United States'), T('U.S. citizen, born in Puerto Rico or U.S. Island Areas'), T('U.S. citizen, born abroad of American parent(s)')], TOT),
  rateAll('acs5_b05001_naturalized_citizen_rate', 'Naturalized U.S. citizens (share of people)', 'B05001', [T('U.S. citizen by naturalization')], TOT),
  countAll('acs5_b05001_naturalized_citizens', 'Naturalized U.S. citizens (count)', 'B05001', [T('U.S. citizen by naturalization')]),
  countAll('acs5_b05006_foreign_born_population', 'Foreign-born population (count)', 'B05006', TOT),
  ...[['europe', 'Europe', [T('Europe')]], ['asia', 'Asia', [T('Asia')]], ['africa', 'Africa', [T('Africa')]], ['oceania', 'Oceania', [T('Oceania')]],
    ['latin_america', 'Latin America', [T('Americas', 'Latin America')]], ['northern_america', 'Northern America', [T('Americas', 'Northern America')]]]
    .map(([k, nm, p]) => rateAll(`acs5_b05006_foreign_born_from_${k}_rate`, `Foreign-born residents born in ${nm} (share of foreign-born)`, 'B05006', p, TOT)),
]);

// ------------------------------------------------------------ residence one year ago
const MOB = (id, label, line) => rate(id, label, 'B07004', Array.isArray(line) ? line : [line], TOT, { baseTable: 'B07003' });
add('migration', [
  MOB('acs5_b07004_same_house_rate', 'Lived in the same house one year ago (share of people 1 and over)', T('Same house 1 year ago')),
  MOB('acs5_b07004_moved_within_county_rate', 'Moved within the same county in the past year (share of people 1 and over)', T('Moved within same county')),
  MOB('acs5_b07004_moved_from_other_county_rate', 'Moved from a different county in the same state in the past year (share of people 1 and over)', T('Moved from different county within same state')),
  MOB('acs5_b07004_moved_from_other_state_rate', 'Moved from a different state in the past year (share of people 1 and over)', T('Moved from different state')),
  MOB('acs5_b07004_moved_from_abroad_rate', 'Moved from abroad in the past year (share of people 1 and over)', T('Moved from abroad')),
  MOB('acs5_b07004_moved_in_past_year_rate', 'Moved in the past year, any distance (share of people 1 and over)', [T('Moved within same county'), T('Moved from different county within same state'), T('Moved from different state'), T('Moved from abroad')]),
]);

// ------------------------------------------------------------ group quarters (ACS 2017 onward by race; all-race total earlier)
const GQ = 'B26103'; // B26203 returns no estimates through the API at any geography; B26103 (institutionalized types) is the published iteration
const GQP = T('Group quarters population');
add('group_quarters', [
  countAll('acs5_b26001_group_quarters_population', 'Group quarters population (count)', 'B26001', TOT),
  rate('acs5_b26103_group_quarters_rate', 'Residents of group quarters (share of people)', GQ, [GQP], TOT),
  rate('acs5_b26103_institutionalized_rate', 'Residents of institutional group quarters (share of people)', GQ, [T('Group quarters population', 'Institutionalized group quarters population')], TOT),
  rate('acs5_b26103_adult_correctional_rate', 'Residents of adult correctional facilities (share of people)', GQ, [T('Group quarters population', 'Institutionalized group quarters population', 'Adult correctional facilities')], TOT),
  rate('acs5_b26103_nursing_facility_rate', 'Residents of nursing and skilled-nursing facilities (share of people)', GQ, [T('Group quarters population', 'Institutionalized group quarters population', 'Nursing facilities/skilled nursing facilities')], TOT),
  rate('acs5_b26103_college_housing_rate', 'Residents of college and university student housing (share of people)', GQ, [T('Group quarters population', 'Noninstitutionalized group quarters population', 'College/university student housing')], TOT),
]);

// ------------------------------------------------------------ veterans
const VET = [T('Male', '18 to 64 years', 'Veteran'), T('Male', '65 years and over', 'Veteran'), T('Female', '18 to 64 years', 'Veteran'), T('Female', '65 years and over', 'Veteran')];
add('veterans', [
  count('acs5_c21001_veterans', 'Veterans, civilian population 18 and over (count)', 'C21001', VET),
  count('acs5_c21001_civilian_population_18plus', 'Civilian population 18 and over (veteran-status universe, count)', 'C21001', TOT),
  countAll('acs5_b21001_veteran_population', 'Veterans, civilian population 18 and over, all ages detail table (count)', 'B21001', [T('Veteran')]),
  rateAll('acs5_b21001_female_veteran_share', 'Women among veterans (share of veterans)', 'B21001', [T('Female', 'Veteran')], [T('Veteran')]),
  rateAll('acs5_b21001_veteran_65plus_share', 'Veterans 65 and over (share of veterans)', 'B21001', [T('Male', '65 to 74 years', 'Veteran'), T('Male', '75 years and over', 'Veteran'), T('Female', '65 to 74 years', 'Veteran'), T('Female', '75 years and over', 'Veteran')], [T('Veteran')]),
]);

// ------------------------------------------------------------ Hispanic or Latino origin detail (B03001, all races)
const HISP = [['mexican', 'Mexican', 'Mexican'], ['puerto_rican', 'Puerto Rican', 'Puerto Rican'], ['cuban', 'Cuban', 'Cuban'], ['dominican', 'Dominican', 'Dominican (Dominican Republic)'],
  ['central_american', 'Central American', 'Central American'], ['south_american', 'South American', 'South American'], ['other_hispanic', 'Other Hispanic or Latino', 'Other Hispanic or Latino']];
for (const [k, nm, p] of HISP) {
  add('hispanic_origin', [
    { id: `acs5_b03001_hispanic_${k}`, label: `Hispanic or Latino residents of ${nm} origin (count)`, table: 'B03001', iter: false, kind: 'count', paths: [T('Hispanic or Latino', p)], unit: 'count', decimals: 0, raceGroup: 'hispanic', raceLabel: 'Latino', race_basis: 'hispanic_origin' },
    { id: `acs5_b03001_hispanic_${k}_share`, label: `${nm} origin (share of Hispanic or Latino residents)`, table: 'B03001', iter: false, kind: 'rate', num: [T('Hispanic or Latino', p)], den: [T('Hispanic or Latino')], unit: P, decimals: 1, raceGroup: 'hispanic', raceLabel: 'Latino', race_basis: 'hispanic_origin' },
  ]);
}

// ------------------------------------------------------------ year of entry of the foreign born (B05005, all races)
// The entry periods are vintage-relative: 2010-2013 vintages use before 1980 / 1980-89 / 1990-99 / 2000 or later; 2014 and later use before 1990 / 1990-99 / 2000-09 / 2010 or later
// ("2010 or later" means 2010 up to the survey period, so it is not comparable across vintages). Paths that do not exist in a vintage resolve to layout_missing and are not loaded.
const FB = (when) => [T(when, 'Foreign born'), T(when, 'Foreign-born')];
const ENTRY = [['before_1990', 'before 1990', 'Entered before 1990'], ['1990_1999', '1990 to 1999', 'Entered 1990 to 1999'], ['2000_2009', '2000 to 2009', 'Entered 2000 to 2009'], ['2010_or_later', '2010 or later (up to the survey period)', 'Entered 2010 or later']];
const FBALL = ENTRY.map(([, , w]) => FB(w));
add('nativity', [
  countAll('acs5_b05005_foreign_born_total', 'Foreign-born population by year of entry (count)', 'B05005', FBALL),
  ...ENTRY.flatMap(([k, nm, w]) => [
    countAll(`acs5_b05005_foreign_born_entered_${k}`, `Foreign-born residents who entered the U.S. ${nm} (count; periods used from the 2014 vintage on)`, 'B05005', [FB(w)]),
    rateAll(`acs5_b05005_foreign_born_entered_${k}_share`, `Share of foreign-born residents who entered the U.S. ${nm} (periods used from the 2014 vintage on)`, 'B05005', [FB(w)], FBALL),
  ]),
]);

// ------------------------------------------------------------ language spoken at home (B16001, population 5+, all races)
const LANG = [['spanish', 'Spanish', [[T('Spanish'), T('Spanish or Spanish Creole')]]], ['german', 'German', [T('German')]], ['french', 'French (including Cajun)', [[T('French (incl. Cajun)'), T('French (incl. Patois, Cajun)'), T('French')]]],
  ['vietnamese', 'Vietnamese', [T('Vietnamese')]], ['arabic', 'Arabic', [T('Arabic')]], ['chinese', 'Chinese (including Mandarin and Cantonese)', [[T('Chinese (incl. Mandarin, Cantonese)'), T('Chinese')]]],
  ['korean', 'Korean', [T('Korean')]], ['tagalog', 'Tagalog (including Filipino)', [[T('Tagalog (incl. Filipino)'), T('Tagalog')]]]];
add('language', [
  rateAll('acs5_b16001_speak_only_english_rate', 'Speak only English at home (share of people 5 and over)', 'B16001', [T('Speak only English')], TOT),
  ...LANG.map(([k, nm, p]) => rateAll(`acs5_b16001_speak_${k}_rate`, `Speak ${nm} at home (share of people 5 and over)`, 'B16001', p, TOT)),
]);

// ------------------------------------------------------------ language spoken at home, 2016 and later (C16001)
// From 2016 the Census Bureau withholds table B16001 below the state level (the API returns empty cells for every county, place, tract and ZCTA); the collapsed C16001
// (12 language groups) is published at every level, so it carries the sub-state series from 2016. Its ids are separate (different language groups from B16001).
const CL = [['spanish', 'Spanish', 'Spanish'], ['french', 'French, Haitian or Cajun', 'French, Haitian, or Cajun'], ['german', 'German or other West Germanic languages', 'German or other West Germanic languages'],
  ['slavic', 'Russian, Polish or other Slavic languages', 'Russian, Polish, or other Slavic languages'], ['other_indo_european', 'Other Indo-European languages', 'Other Indo-European languages'], ['korean', 'Korean', 'Korean'],
  ['chinese', 'Chinese (including Mandarin and Cantonese)', 'Chinese (incl. Mandarin, Cantonese)'], ['vietnamese', 'Vietnamese', 'Vietnamese'], ['tagalog', 'Tagalog (including Filipino)', 'Tagalog (incl. Filipino)'],
  ['other_asian_pacific', 'other Asian and Pacific Island languages', 'Other Asian and Pacific Island languages'], ['arabic', 'Arabic', 'Arabic'], ['other_unspecified', 'other and unspecified languages', 'Other and unspecified languages']];
const CLN = 'People 5 and over, 2016 and later table C16001';
add('language', [
  rateAll('acs5_c16001_speak_only_english_rate', `Speak only English at home (share of people 5 and over, 2016 and later)`, 'C16001', [T('Speak only English')], TOT),
  ...CL.map(([k, nm, lab]) => rateAll(`acs5_c16001_speak_${k}_rate`, `Speak ${nm} at home (share of people 5 and over, 2016 and later)`, 'C16001', [T(lab)], TOT)),
  rateAll('acs5_c16001_speak_other_than_english_rate', 'Speak a language other than English at home (share of people 5 and over, 2016 and later)', 'C16001', CL.map(([, , lab]) => T(lab)), TOT),
  rateAll('acs5_c16001_limited_english_rate', 'Speak English less than "very well" (share of people 5 and over, 2016 and later)', 'C16001', CL.map(([, , lab]) => T(lab, 'Speak English less than "very well"')), TOT),
  countAll('acs5_c16001_population_5plus', 'Population 5 years and over (count, 2016 and later)', 'C16001', TOT),
]);

// ------------------------------------------------------------ ancestry (B04006, all races; people may report more than one ancestry)
const ANC = [['german', 'German'], ['irish', 'Irish'], ['english', 'English'], ['swedish', 'Swedish'], ['czech', 'Czech'], ['norwegian', 'Norwegian'], ['polish', 'Polish'], ['danish', 'Danish'],
  ['dutch', 'Dutch'], ['italian', 'Italian'], ['french', 'French (except Basque)'], ['scottish', 'Scottish'], ['scotch_irish', 'Scotch-Irish'], ['subsaharan_african', 'Subsaharan African'], ['arab', 'Arab']];
add('ancestry', ANC.flatMap(([k, nm]) => [
  countAll(`acs5_b04006_ancestry_${k}`, `People reporting ${nm.replace(/ \(except Basque\)/, '')} ancestry, first or second response (count)`, 'B04006', [T(nm)]),
  rateAll(`acs5_b04006_ancestry_${k}_share`, `People reporting ${nm.replace(/ \(except Basque\)/, '')} ancestry, first or second response (share of population; one person can report two)`, 'B04006', [T(nm)], TOT),
]));
