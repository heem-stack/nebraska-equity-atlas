export const DOMAIN_DISPLAY_NAMES: Record<string, string> = {
  economics: 'Economics',
  education: 'Education',
  health: 'Health',
  housing: 'Housing',
  social_justice: 'Social Justice',
  criminal_justice: 'Criminal Justice',
  civic: 'Civic Engagement',
  demographic: 'Demographics',
  demographics: 'Demographics',
  workforce: 'Workforce',
  social_services: 'Social Services',
  zcta: 'ZCTA / ZIP Code',
  other: 'Other',
}

// Source prefix → human-readable source label
const SOURCE_PREFIXES: Array<[RegExp, string, string]> = [
  [/^acs5_2024\./, 'ACS 5-Year 2024', 'ACS 5-Year 2019–2023'],
  [/^acs5_2023\./, 'ACS 5-Year 2023', 'ACS 5-Year 2018–2022'],
  [/^acs5_2022\./, 'ACS 5-Year 2022', 'ACS 5-Year 2017–2021'],
  [/^cdc_brfss_/, 'CDC BRFSS', 'CDC BRFSS 2020–2022'],
  [/^cdc_mort_/, 'CDC WONDER', 'CDC WONDER 2018–2022'],
  [/^nea_health_brfss_/, 'CDC BRFSS', 'CDC BRFSS 2020–2022'],
  [/^nea_health_chr_/, 'County Health Rankings', 'CHR 2024'],
  [/^nea_health_wonder_/, 'CDC WONDER', 'CDC WONDER 2018–2022'],
  [/^nea_economics_/, 'ACS / BLS', 'ACS 2019–2023'],
  [/^nea_education_/, 'NDE / NSCAS', 'AY 2022–2023'],
  [/^nea_demographics_/, 'ACS', 'ACS 2019–2023'],
  [/^nea_housing_/, 'ACS / HUD', 'ACS 2019–2023'],
  [/^nea_social_justice_/, 'NIBRS / State Data', '2022–2024'],
  [/^kidscount_/, 'Annie E. Casey KidsCount', '2022–2023'],
  [/^coi30_/, 'Child Opportunity Index', 'COI 3.0 (2023)'],
  [/^fdic_/, 'FDIC', '2022'],
  [/^economics\.hmda_/, 'HMDA', '2024'],
  [/^economics\./, 'ACS / BLS', 'ACS 2019–2023'],
  [/^housing\./, 'ACS / HUD', 'ACS 2019–2023'],
  [/^health\./, 'CDC / DHHS', '2020–2023'],
  [/^social_justice\./, 'NIBRS / State Data', '2022–2024'],
  [/^WF0/, 'ACS / BLS', 'ACS 2019–2023'],
  [/^DEM0/, 'ACS', 'ACS 2019–2023'],
  [/^SS0/, 'ACS / USDA', 'ACS 2019–2023'],
  [/^justice\./, 'FBI NIBRS / BJS / OJJDP', '2013–2024'],
  [/^alice\./, 'United Way ALICE', '2022'],
  [/^acs_/, 'ACS', 'ACS 2019–2023'],
]

// Specific overrides for well-known indicators
const INDICATOR_OVERRIDES: Record<string, { name: string; description: string; vintage: string; source: string }> = {
  SS001: { name: 'Poverty Rate by Race', description: 'Population below the federal poverty level by race group', vintage: 'ACS 5-Year 2020–2024', source: 'U.S. Census Bureau ACS' },
  SS002: { name: 'Child Poverty Rate by Race', description: 'Children under 18 below the federal poverty level by race group', vintage: 'ACS 5-Year 2020–2024', source: 'U.S. Census Bureau ACS' },
  SS003: { name: 'SNAP Participation Rate by Race', description: 'Households receiving SNAP (food stamp) benefits by race group', vintage: 'ACS 5-Year 2020–2024', source: 'U.S. Census Bureau ACS / USDA' },
  SS005: { name: 'Housing Instability (Renter Share) by Race', description: 'Share of households who are renters — a proxy for housing instability — by race group', vintage: 'ACS 5-Year 2020–2024', source: 'U.S. Census Bureau ACS' },
  SS006: { name: 'Disability Rate by Race', description: 'Population with any disability by race group', vintage: 'ACS 5-Year 2020–2024', source: 'U.S. Census Bureau ACS' },
  'acs5_2022.bachelors_or_higher': { name: "Bachelor's Degree or Higher (2022)", description: "Population 25+ with bachelor's degree or higher", vintage: 'ACS 5-Year 2017–2021', source: 'U.S. Census Bureau ACS' },
  'acs5_2022.homeownership_rate': { name: 'Homeownership Rate (2022)', description: 'Owner-occupied housing units as share of occupied units', vintage: 'ACS 5-Year 2017–2021', source: 'U.S. Census Bureau ACS' },
  'acs5_2022.median_household_income': { name: 'Median Household Income (2022)', description: 'Median household income in inflation-adjusted dollars', vintage: 'ACS 5-Year 2017–2021', source: 'U.S. Census Bureau ACS' },
  'acs5_2022.poverty_rate': { name: 'Poverty Rate (2022)', description: 'Population below the federal poverty level', vintage: 'ACS 5-Year 2017–2021', source: 'U.S. Census Bureau ACS' },
  'acs5_2022.unemployment_rate': { name: 'Unemployment Rate (2022)', description: 'Civilian labor force unemployed as a share of civilian labor force', vintage: 'ACS 5-Year 2017–2021', source: 'U.S. Census Bureau ACS' },
  'acs5_2024.uninsured': { name: 'Uninsured Rate', description: 'Population without health insurance coverage', vintage: 'ACS 5-Year 2020–2024', source: 'U.S. Census Bureau ACS' },
  'acs5_2024.poverty_rate': { name: 'Poverty Rate', description: 'Population below the federal poverty level', vintage: 'ACS 5-Year 2020–2024', source: 'U.S. Census Bureau ACS' },
  'acs5_2024.homeownership': { name: 'Homeownership Rate', description: 'Owner-occupied housing units as share of occupied units', vintage: 'ACS 5-Year 2020–2024', source: 'U.S. Census Bureau ACS' },
  'acs5_2024.median_household_income': { name: 'Median Household Income', description: 'Median household income in inflation-adjusted dollars', vintage: 'ACS 5-Year 2020–2024', source: 'U.S. Census Bureau ACS' },
  'nea_education_graduation_4yr': { name: '4-Year HS Graduation Rate', description: 'Adjusted 4-year cohort graduation rate', vintage: 'AY 2022–2023', source: 'Nebraska Dept. of Education' },
  'nea_education_naep_reading_g4_proficient': { name: 'NAEP Grade 4 Reading Proficiency', description: 'Share of 4th graders at or above NAEP proficiency in reading', vintage: '2022', source: 'NAEP (National Center for Education Statistics)' },
  'nea_education_naep_reading_g8_proficient': { name: 'NAEP Grade 8 Reading Proficiency', description: 'Share of 8th graders at or above NAEP proficiency in reading', vintage: '2022', source: 'NAEP (National Center for Education Statistics)' },
  'nea_education_nscas_proficiency': { name: 'NSCAS Proficiency', description: 'Nebraska Student-Centered Assessment System math/reading proficiency', vintage: 'AY 2022–2023', source: 'Nebraska Dept. of Education' },
  'health.allcause_mortality_age_adjusted': { name: 'All-Cause Mortality (Age-Adjusted)', description: 'Age-adjusted all-cause mortality rate per 100,000', vintage: 'CDC WONDER 2020–2022', source: 'CDC WONDER' },
  'economics.hmda_home_purchase_denial_race_2024': { name: 'Mortgage Denial Rate (2024)', description: 'Home purchase mortgage application denial rate by race', vintage: 'HMDA 2024', source: 'CFPB HMDA' },
  'nea_broadband_access': { name: 'Broadband Internet Access', description: 'Households with broadband internet subscription', vintage: 'ACS 2019–2023', source: 'U.S. Census Bureau ACS' },
  // Annie E. Casey KidsCount indicators. These 16 ids are live in
  // geo_indicators_education_kidscount.json / downloads_meta.json (fixed there via a live lookup
  // against datacenter.aecf.org, see that file's own history) -- the labels below were previously
  // guessed generic KIDS COUNT measure names that happened to share these ids but describe
  // different real measures (only kidscount_107 was coincidentally correct). Corrected to match
  // the verified labels so this map can't contradict the live data if anything starts reading it.
  'kidscount_103': { name: 'Child Population by Race/Ethnicity', description: 'Child population counts by race and ethnicity', vintage: '2000–2025', source: 'Annie E. Casey KidsCount' },
  'kidscount_107': { name: 'Children in Single-Parent Families by Race/Ethnicity', description: 'Share of children living in single-parent families by race and ethnicity', vintage: '2005–2024', source: 'Annie E. Casey KidsCount' },
  'kidscount_10005': { name: 'Births to Women Receiving Late or No Prenatal Care by Race/Ethnicity', description: 'Share of births to mothers receiving late or no prenatal care, by race and ethnicity', vintage: '2016–2024', source: 'Annie E. Casey KidsCount' },
  'kidscount_10195': { name: 'Children Without Health Insurance by Race/Ethnicity (2008–2016 vintage)', description: 'Share of children without health insurance by race and ethnicity', vintage: '2008–2016', source: 'Annie E. Casey KidsCount' },
  'kidscount_10196': { name: 'Children Without Health Insurance by Race/Ethnicity (2017–2024 vintage)', description: 'Share of children without health insurance by race and ethnicity', vintage: '2017–2024', source: 'Annie E. Casey KidsCount' },
  'kidscount_10382': { name: 'Children Who Have Health Insurance by Insurance Type and Race/Ethnicity', description: 'Share of children with health insurance, by insurance type and race/ethnicity', vintage: '2017–2023', source: 'Annie E. Casey KidsCount' },
  'kidscount_10449': { name: 'Children Age 19 and Under by Race/Ethnicity (Nebraska)', description: 'Nebraska child population ages 19 and under by race and ethnicity', vintage: '2010–2024', source: 'Annie E. Casey KidsCount' },
  'kidscount_10463': { name: 'Children Age 4 and Under by Race/Ethnicity (Nebraska)', description: 'Nebraska child population ages 4 and under by race and ethnicity', vintage: '2010–2021', source: 'Annie E. Casey KidsCount' },
  'kidscount_11050': { name: 'Infant Mortality by Race/Ethnicity (2004–2017 vintage)', description: 'Infant deaths per 1,000 live births by race and ethnicity', vintage: '2004–2017', source: 'Annie E. Casey KidsCount' },
  'kidscount_11051': { name: 'Infant Mortality by Race/Ethnicity (2018–2024 vintage)', description: 'Infant deaths per 1,000 live births by race and ethnicity', vintage: '2018–2024', source: 'Annie E. Casey KidsCount' },
  'kidscount_11052': { name: 'Child and Teen Death Rate by Race/Ethnicity (2005–2017 vintage)', description: 'Deaths among children and teens per 100,000 by race and ethnicity', vintage: '2005–2017', source: 'Annie E. Casey KidsCount' },
  'kidscount_11053': { name: 'Child and Teen Death Rate by Race/Ethnicity (2018–2024 vintage)', description: 'Deaths among children and teens per 100,000 by race and ethnicity', vintage: '2018–2024', source: 'Annie E. Casey KidsCount' },
  'kidscount_11054': { name: 'Teen Deaths from All Causes by Race/Ethnicity (2004–2017 vintage)', description: 'Teen deaths from all causes per 100,000 by race and ethnicity', vintage: '2004–2017', source: 'Annie E. Casey KidsCount' },
  'kidscount_11055': { name: 'Teen Deaths from All Causes by Race/Ethnicity (2018–2024 vintage)', description: 'Teen deaths from all causes per 100,000 by race and ethnicity', vintage: '2018–2024', source: 'Annie E. Casey KidsCount' },
  'kidscount_11056': { name: 'Child Deaths by Race/Ethnicity (2005–2017 vintage)', description: 'Child deaths per 100,000 by race and ethnicity', vintage: '2005–2017', source: 'Annie E. Casey KidsCount' },
  'kidscount_11057': { name: 'Child Deaths by Race/Ethnicity (2018–2024 vintage)', description: 'Child deaths per 100,000 by race and ethnicity', vintage: '2018–2024', source: 'Annie E. Casey KidsCount' },
}

// Strip known noise prefixes to get a cleaner display name
function cleanId(id: string): string {
  return id
    .replace(/^acs5_\d{4}\./, '')
    .replace(/^nea_health_brfss_/, '')
    .replace(/^nea_health_chr_/, '')
    .replace(/^nea_health_wonder_/, '')
    .replace(/^nea_health_nchs_/, '')
    .replace(/^nea_health_cdc_/, '')
    .replace(/^nea_health_/, '')
    .replace(/^nea_economics_/, '')
    .replace(/^nea_education_/, '')
    .replace(/^nea_demographics_/, '')
    .replace(/^nea_housing_/, '')
    .replace(/^nea_social_justice_/, '')
    .replace(/^cdc_brfss_/, '')
    .replace(/^cdc_mort_/, '')
    .replace(/^coi30_(he|se)_/, '')
    .replace(/^kidscount_\d+/, (m) => `KidsCount ${m.replace('kidscount_', '')}`)
    .replace(/^economics\./, '')
    .replace(/^housing\./, '')
    .replace(/^health\./, '')
    .replace(/^social_justice\./, '')
    .replace(/^alice\./, '')
    .replace(/^fdic_/, '')
    .replace(/^acs_/, '')
    .replace(/^nea_/, '')
    .replace(/^WF0\d+_/, '')
    .replace(/^DEM0\d+_/, '')
    .replace(/^SS0\d+_/, '')
    .replace(/^justice\./, '')
    .replace(/_aadr$/, ' (Age-Adjusted)')
    .replace(/_zcta$/, ' (ZCTA)')
    .replace(/_rate$/, ' Rate')
    .replace(/_pct$/, ' (%)')
}

export function formatIndicatorName(raw: string): string {
  if (INDICATOR_OVERRIDES[raw]) return INDICATOR_OVERRIDES[raw].name
  const cleaned = cleanId(raw)
  return cleaned
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/\bAadr\b/, '(Age-Adjusted)')
    .replace(/\bZcta\b/, '(ZCTA)')
    .replace(/\bAcs\b/, 'ACS')
    .replace(/\bMhi\b/, 'Median Household Income')
    .replace(/\bBls\b/, 'BLS')
    .replace(/\bChr\b/, 'CHR')
    .replace(/\bNaep\b/, 'NAEP')
    .replace(/\bNscas\b/, 'NSCAS')
    .replace(/\bQwi\b/, 'QWI')
    .replace(/\bPit\b/, 'PIT Count')
    .replace(/\bHmda\b/, 'HMDA')
    .replace(/\bHud\b/, 'HUD')
    .replace(/\bFdic\b/, 'FDIC')
    .replace(/\bAlice\b/, 'ALICE')
    .replace(/\bLila\b/, 'LILA')
    .replace(/\bHolc\b/, 'HOLC')
    .replace(/\bNeoc\b/, 'NEOC')
    .replace(/\bCoi\b/, 'COI')
    .replace(/\bCopd\b/, 'COPD')
    .replace(/\bHiv\b/, 'HIV')
    .replace(/\bClrd\b/, 'CLRD')
    .replace(/\bHbp\b/, 'High Blood Pressure')
    .replace(/\bSnap\b/, 'SNAP')
    .replace(/\bPep\b/, 'PEP')
    .replace(/\bSahie\b/, 'SAHIE')
    .replace(/\bBrfss\b/, 'BRFSS')
    .replace(/\bYpll\b/, 'YPLL')
    .trim()
}

export function getIndicatorVintage(id: string): string {
  if (INDICATOR_OVERRIDES[id]) return INDICATOR_OVERRIDES[id].vintage
  for (const [pattern, , vintage] of SOURCE_PREFIXES) {
    if (pattern.test(id)) return vintage
  }
  return 'Various'
}

export function getIndicatorSource(id: string): string {
  if (INDICATOR_OVERRIDES[id]) return INDICATOR_OVERRIDES[id].source
  for (const [pattern, source] of SOURCE_PREFIXES) {
    if (pattern.test(id)) return source
  }
  return 'Nebraska Equity Atlas'
}

export function getIndicatorDescription(id: string): string {
  if (INDICATOR_OVERRIDES[id]) return INDICATOR_OVERRIDES[id].description
  // Generate a reasonable description from the name
  const name = formatIndicatorName(id)
  if (id.includes('poverty')) return `Population below the federal poverty level — ${name}`
  if (id.includes('unemployment') || id.includes('unemp')) return `Civilian unemployment rate — ${name}`
  if (id.includes('income') || id.includes('mhi')) return `Median household income — ${name}`
  if (id.includes('homeownership')) return `Owner-occupied housing share — ${name}`
  if (id.includes('graduation') || id.includes('grad_rate')) return `High school graduation rate — ${name}`
  if (id.includes('mortality') || id.includes('mort')) return `Mortality rate per 100,000 — ${name}`
  if (id.includes('uninsured') || id.includes('coverage')) return `Health insurance coverage — ${name}`
  if (id.includes('brfss')) return `Behavioral Risk Factor — ${name} (CDC BRFSS)`
  if (id.includes('kidscount')) return `Child well-being indicator from Annie E. Casey KidsCount`
  if (id.includes('coi30')) return `Child Opportunity Index component — ${name}`
  return name
}
