// source-verify / lib / urban-recipe.mjs  (pure)
// Breadcrumb recipe of every Urban Institute Education Data series (the backend in lib/backends/urban.mjs), written for the manifest builder (lib/manifest.mjs).
// One family = one generator + one set of API routes; the transform ids are the contract's (scripts/data-pull/_shared/recipe-contract.json).
import { familyOf } from './backends/urban.mjs';

const URBAN = 'https://educationdata.urban.org/api/v1';
const GEN = {
  enroll: ['scripts/data-pull/education/ccd_enrollment.mjs', 'scripts/data-pull/education/ccd/build_school.mjs'],
  sex: ['scripts/data-pull/education/ccd/build_school.mjs'], grade: ['scripts/data-pull/education/ccd/build_school.mjs'], dir: ['scripts/data-pull/education/ccd/build_school.mjs'],
  meps: ['scripts/data-pull/education/ccd/build_school.mjs'], lea: ['scripts/data-pull/education/ccd/build_lea.mjs'], f33: ['scripts/data-pull/education/ccd/build_lea.mjs'],
  saipe: ['scripts/data-pull/education/ccd/pull_saipe.mjs', 'scripts/data-pull/education/ccd/build_lea.mjs'], locale: ['scripts/data-pull/rural/sources/ccd-locale.mjs'],
  edfacts: ['scripts/data-pull/education/assess/build_edfacts.py'],
};
const ROUTES = {
  enroll: ['schools/ccd/directory/{year}/', 'schools/ccd/enrollment/{year}/grade-99/race/'],
  sex: ['schools/ccd/directory/{year}/', 'schools/ccd/enrollment/{year}/grade-99/race/sex/'],
  grade: ['schools/ccd/directory/{year}/', 'schools/ccd/enrollment/{year}/grade-{pk,0,1..12}/race/'],
  dir: ['schools/ccd/directory/{year}/'], meps: ['schools/ccd/directory/{year}/', 'schools/meps/{year}/'], lea: ['school-districts/ccd/directory/{year}/'],
  f33: ['school-districts/ccd/directory/{year}/', 'school-districts/ccd/finance/{year}/'],
  locale: ['schools/ccd/directory/{year}/', 'schools/ccd/enrollment/{year}/grade-99/race/'],
  edfacts: ['schools/ccd/directory/{year}/', 'schools/edfacts/assessments/{year}/grade-99/{race,sex,special-populations}/', 'schools/edfacts/grad-rates/{year}/'],
};
const LEVELS = ['state', 'county', 'place', 'zcta'];

/** { backend, family, recipe } for a registry series of system urban-education-data-api. FTE series (origin: NCES staff files) get no backend and no recipe: the manifest marks them bulk_file_not_api. */
export function urbanSpec(id, entry = {}) {
  const family = familyOf(id);
  if (!family || family === 'fte') return { backend: null, family, recipe: null };
  const kind = entry.kind || null; const pooled = /pooled3yr$/.test(id);
  let tid = kind === 'share' ? 'share_pct' : kind === 'ratio' ? 'ratio' : 'sum_of_lines';
  let formula = 'sum over the schools (or districts) located in the unit of the published counts; a negative code is missing, never zero';
  if (tid === 'share_pct') formula = '100 * sum(numerator over reporting schools or districts) / sum(denominator); suppressed under 100 students (and under half coverage for lunch and district shares)';
  if (pooled) { tid = 'other'; formula = 'three-collection window: 100 * sum(numerators) / sum(denominators) over the years of the window, counts pooled and never percentages averaged'; }
  if (family === 'edfacts') { const count = /count$/.test(id); tid = count ? 'sum_of_lines' : 'other'; formula = count ? 'sum of tested students (or cohort size) over the schools located in the unit' : 'pooled range: lower bound = sum(n * published low) / sum(n), upper bound = (sum(n * high) + 100 * n withheld) / sum(n); the published value is the midpoint, suppressed when n < 100 or the range is wider than 20 points'; }
  if (family === 'meps') { tid = 'other'; formula = '100 * sum(school MEPS poverty percent / 100 * school enrollment) / sum(school enrollment)'; }
  if (family === 'f33') { const perPupil = /per_pupil$/.test(id); tid = perPupil ? 'ratio' : /share$/.test(id) ? 'share_pct' : 'sum_of_lines'; formula = perPupil ? 'sum of district dollars / sum of district fall membership (V33)' : /share$/.test(id) ? '100 * source revenue / total revenue summed over districts' : 'sum of district dollars'; }
  if (family === 'saipe') formula = tid === 'share_pct' ? '100 * related children 5-17 in poverty / children 5-17, summed over Nebraska school districts' : 'sum over Nebraska school districts of the SAIPE estimate';
  const saipe = family === 'saipe';
  const origin = family === 'f33' ? 'MIRROR: the pipeline read the NCES F-33 flat files; the Urban finance endpoint republishes the same fields (fall years 2009-2020 only)' : null;
  return {
    backend: 'urban', family,
    recipe: {
      source: saipe ? { system: 'census-saipe', api: 'api.census.gov/data/timeseries/poverty/saipe/schdist', dataset: 'saipe/schdist' } : { system: 'urban-education-data-api', api: 'educationdata.urban.org/api/v1', dataset: family === 'edfacts' ? 'edfacts' : 'ccd' },
      request: { template: saipe ? 'https://api.census.gov/data/timeseries/poverty/saipe/schdist?get=SD_NAME,LEAID,SAEPOV5_17V_PT,SAEPOV5_17RV_PT&for={school_district_geography}:*&in=state:31&time={year}' : `${URBAN}/{route}?fips=31&per_page=3000`, ...(saipe ? { credential_param: 'key' } : {}) },
      vintage: { rule: family === 'f33' ? 'served year = fall year of the school year = fiscal year - 1' : saipe ? 'served year = SAIPE estimate year' : 'served year = fall year of the school year (2024 = 2024-25); EDFacts: start year of the school year' },
      geography: { levels: family === 'locale' ? ['county'] : saipe ? ['state'] : LEVELS, note: 'school or district LOCATION: county code, place by exact city name against geo_place_bridge, ZCTA by school ZIP when a current Nebraska ZCTA' },
      selection: { routes: saipe ? ['timeseries/poverty/saipe/schdist (unified, elementary, secondary)'] : ROUTES[family], ...(origin ? { note: origin } : {}) },
      transform: { id: tid, formula },
      rounding: { decimals: Number.isInteger(entry.decimals) ? entry.decimals : 0, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
      precision: { basis: 'administrative_count_no_margin', fields: [], note: family === 'edfacts' ? 'published as ranges of whole percents; the midpoint is served' : 'complete counts with no sampling margin' },
      generator: GEN[family],
    },
  };
}
