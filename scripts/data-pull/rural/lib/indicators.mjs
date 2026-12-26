// Pooled-series indicator definitions shared by the builder and the manifest writer.
// indicator = { id, label, unit, table, num: [selector names], den: [selector names] | null ('count' when null), dir, domain }
export const IND = [
  { id: 'population', label: 'Population (pooled area)', table: 'B01001', num: ['total'], den: null, dir: 'neutral', domain: 'demographics', unit: 'count' },
  { id: 'poverty_count', label: 'People below the poverty level (pooled area)', table: 'B17001', num: ['below'], den: null, dir: 'neutral', domain: 'economics', unit: 'count' },
  { id: 'poverty_rate', label: 'Poverty rate (pooled area)', table: 'B17001', num: ['below'], den: ['total'], dir: 'lower_is_better', domain: 'economics', unit: 'percent' },
  { id: 'uninsured_count', label: 'People without health insurance (pooled area)', table: 'C27001', num: ['uninsured'], den: null, dir: 'neutral', domain: 'health_insurance', unit: 'count' },
  { id: 'uninsured_rate', label: 'Uninsured rate (pooled area)', table: 'C27001', num: ['uninsured'], den: ['total'], dir: 'lower_is_better', domain: 'health_insurance', unit: 'percent' },
  { id: 'employed_count', label: 'Employed civilians age 16 and over (pooled area)', table: 'C23002', num: ['employed'], den: null, dir: 'neutral', domain: 'economics', unit: 'count' },
  { id: 'unemployed_count', label: 'Unemployed civilians age 16 and over (pooled area)', table: 'C23002', num: ['unemployed'], den: null, dir: 'neutral', domain: 'economics', unit: 'count' },
  { id: 'unemployment_rate', label: 'Unemployment rate (pooled area)', table: 'C23002', num: ['unemployed'], den: ['employed', 'unemployed'], dir: 'lower_is_better', domain: 'economics', unit: 'percent' },
  { id: 'employment_population_ratio', label: 'Employed civilians as a share of the population age 16 and over (pooled area)', table: 'C23002', num: ['employed'], den: ['total'], dir: 'higher_is_better', domain: 'economics', unit: 'percent' },
  { id: 'households', label: 'Households (pooled area)', table: 'B25003', num: ['total'], den: null, dir: 'neutral', domain: 'housing', unit: 'count' },
  { id: 'homeowner_households', label: 'Owner-occupied households (pooled area)', table: 'B25003', num: ['owner'], den: null, dir: 'neutral', domain: 'housing', unit: 'count' },
  { id: 'homeownership_rate', label: 'Homeownership rate (pooled area)', table: 'B25003', num: ['owner'], den: ['total'], dir: 'higher_is_better', domain: 'housing', unit: 'percent' },
  { id: 'bachelors_plus_count', label: "Adults 25 and over with a bachelor's degree or higher (pooled area)", table: 'C15002', num: ['bach'], den: null, dir: 'neutral', domain: 'education', unit: 'count' },
  { id: 'bachelors_plus_rate', label: "Adults 25 and over with a bachelor's degree or higher, share (pooled area)", table: 'C15002', num: ['bach'], den: ['total'], dir: 'higher_is_better', domain: 'education', unit: 'percent' },
  { id: 'less_than_hs_rate', label: 'Adults 25 and over without a high school diploma, share (pooled area)', table: 'C15002', num: ['lths'], den: ['total'], dir: 'lower_is_better', domain: 'education', unit: 'percent' },
  { id: 'no_internet_count', label: 'Households without an Internet subscription or without a computer (pooled area)', table: 'B28009', num: ['noint'], den: null, dir: 'neutral', domain: 'economics', unit: 'count' },
  { id: 'no_internet_rate', label: 'Households without an Internet subscription or without a computer, share (pooled area)', table: 'B28009', num: ['noint'], den: ['total'], dir: 'lower_is_better', domain: 'economics', unit: 'percent' },
  { id: 'broadband_rate', label: 'Households with a broadband Internet subscription, share (pooled area)', table: 'B28009', num: ['broadband'], den: ['total'], dir: 'higher_is_better', domain: 'economics', unit: 'percent' },
];

