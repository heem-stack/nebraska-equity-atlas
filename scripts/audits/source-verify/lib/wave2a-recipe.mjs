// source-verify / lib / wave2a-recipe.mjs   (Wave 2A)
// Breadcrumb recipes of the Wave 2A series (CDC Socrata, CMS open data, FBI Crime Data Explorer). One recipe per series, written from the backend's own tables
// (the same constants the verification uses), so the recipe and the check cannot drift. The series keep reason backend_pending for the levels or years a run
// does not reach (the manifest is not marked verified by the recipe); the recipe is carried in origin.recipe so the contract gate (lib/recipe.mjs) counts them.
// Transform ids are the contract's (scripts/data-pull/_shared/recipe-contract.json). No credential appears in any template.
import * as CDC from './backends/cdc.mjs';
import * as CMS from './backends/cms.mjs';
import { EXT_ID_RX } from './backends/business-ext.mjs';
import * as FBI from './backends/fbi.mjs';

const dec = (e) => (Number.isInteger(e.decimals) ? e.decimals : 0);
const rounding = (e) => ({ decimals: dec(e), tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' });
const SODA = 'https://data.cdc.gov/resource/{dataset}.json?$select={columns}&$where={filter}&$order=:id&$limit=50000&$offset={page}';

const PLACES_SPECIAL = { places_cancer_nonskin_crude_pct: 'CANCER', places_cervical_crude_pct: 'CERVICAL', places_colon_screen_50_75_crude_pct: 'COLON_SCREEN', places_paptest_crude_pct: 'PAPTEST' };
function placesRecipe(id, e) {
  const fold = /^[a-z_]+$/.test(id) && !/^places_/.test(id);
  const m = /^places_(.+?)_(crude|ageadj)_pct$/.exec(id);
  const measure = fold ? '(see selection)' : (PLACES_SPECIAL[id] || m[1].toUpperCase());
  const ageadj = !fold && m[2] === 'ageadj';
  return {
    source: { system: 'cdc-socrata', api: 'data.cdc.gov/resource/<dataset>.json', dataset: 'CDC PLACES (county, place, census tract, ZCTA datasets of the 2020-2025 releases) and CDC 500 Cities (2016-2019 releases)' },
    request: { template: SODA, note: 'one request per (release, level) returns every Nebraska measure and prevalence type; the dataset ids are the generators\' own (pull_places.py, pull_places_cancer.py, pull_places_disability.py, pull_500cities_cancer.py); SODA is keyless' },
    vintage: { rule: 'served year = the data year of the PLACES record; the release that holds it follows the generator (2025 release for health_places files, later release wins for 2020-2023 cancer rows, first release for disability rows, 500 Cities 2016-2019 for the 2014-2017 city rows)' },
    geography: { levels: ['county', 'place', 'zcta', 'tract'], note: 'place = city via geo_place_bridge (place FIPS), ZCTA = the site list, tract = 11-digit FIPS; the 2020 county dataset carries the county name only' },
    selection: fold ? { measureid: 'CASTHMA, CANCER, COPD, CHD, CSMOKING, BPHIGH, LPA, SLEEP or STROKE by series (see lib/backends/cdc-places.mjs FOLD_PLACES)', data_value_type: 'Crude prevalence; the age-adjusted value where the served number equals it', release: '2025', level: 'place', note: 'legacy fold series without a generator: the check is value against the published PLACES place estimate' } : { measureid: measure, data_value_type: ageadj ? 'Age-adjusted prevalence' : 'Crude prevalence', data_value_unit: '%' },
    transform: { id: 'published_value', formula: 'data_value as published, rounded to 2 decimals by the generator; moe = (high_confidence_limit - low_confidence_limit) / 2 x 1.645 / 1.96 (the 95% interval converted to the 90% margin)' },
    rounding: rounding(e),
    precision: { basis: 'published_confidence_interval', fields: ['moe'], note: 'the interval limits are published; the site serves only the 90% margin derived from them' },
    generator: fold ? ['(none: legacy fold file geo_indicators_fold_health.json)'] : ['scripts/data-pull/health_social_infra/pull_places.py', 'scripts/data-pull/cancer/pull_places_cancer.py', 'scripts/data-pull/disability/pull_places_disability.py', 'scripts/data-pull/cancer/pull_500cities_cancer.py'],
  };
}

function atlasRecipe(id, e) {
  const m = /^nea_vital_atlas_(.+)_death_rate_(35_64|65plus)$/.exec(id);
  return {
    source: { system: 'cdc-socrata', api: 'data.cdc.gov/resource/<dataset>.json', dataset: '7b9s-s8ck (heart disease, stroke, CVD, CHD, heart failure), uc9k-vc2j (hypertension-related CVD)' },
    request: { template: "https://data.cdc.gov/resource/{dataset}.json?$select={columns}&$where=locationabbr='NE' AND geographiclevel='County' AND stratification3='Overall' AND year>='2010'&$order=:id&$limit=50000&$offset={page}", note: 'SODA is keyless' },
    vintage: { rule: 'served year = the single calendar year of the record (2010-2019)' },
    geography: { levels: ['county'] },
    selection: { topic: m[1], age_stratum: m[2] === '35_64' ? 'Ages 35-64 years' : 'Ages 65 years and older', race_strata: 'Overall, White, Black, Hispanic, American Indian/Alaska Native (Asian/Pacific Islander is one combined group and is not served)' },
    transform: { id: 'published_value', formula: 'data_value as published; a missing value is served null with reason low_n' },
    rounding: rounding(e),
    precision: { basis: 'published_confidence_interval', fields: [], note: 'the 95% interval (confidence_limit_low / _high) is published by the origin and is NOT served by the site: the interval cannot be compared cell by cell' },
    generator: ['scripts/data-pull/vital_deaths/pull_cvd_county_2010_2019.py'],
  };
}

function airRecipe(id, e) {
  const days = /days_over/.test(id); const pm = /pm25/.test(id);
  return {
    source: { system: 'cdc-socrata', api: 'data.cdc.gov/resource/<dataset>.json', dataset: pm ? 'PM2.5 daily county 53mz-4zqd; tract 2001-2022 v5qq-ktfc, ujra-cbx5, qjxm-7fny, 96sd-hxdt, vpk8-vfhm' : 'ozone daily county 3vxk-q2jk; tract 2001-2022 v76h-zdce, xm94-zmtx, 847z-pxin, hf2a-3ebq, b72x-p96c' },
    request: { template: "https://data.cdc.gov/resource/{dataset}.json?$select=year,{countyfips|ctfips},sum({column}) as s,count({column}) as n&$where=statefips='31'&$group=year,{countyfips|ctfips}", note: 'second query for the day count: count({column}) where {column} > threshold, same group; SODA is keyless' },
    vintage: { rule: 'served year = the calendar year of the daily rows (2001-2022)' },
    geography: { levels: ['county', 'tract'], note: 'county: population-weighted daily county prediction; tract: tract-centroid prediction' },
    selection: { pollutant: pm ? 'PM2.5 (EPA downscaler)' : 'ozone daily maximum 8-hour (EPA downscaler)', column: pm ? 'pm25_pop_pred (county) / ds_pm_pred (tract)' : 'o3_pop_pred (county) / ds_o3_pred (tract)', ...(days ? { threshold: pm ? 35 : 70 } : {}) },
    transform: days ? { id: 'sum_of_lines', formula: `count of daily rows above ${pm ? '35 micrograms per cubic meter' : '70 parts per billion'} in the calendar year` } : { id: 'other', formula: 'mean of the daily modeled values of the year = sum(value) / count(value), served rounded to 4 decimals' },
    rounding: rounding(e),
    precision: { basis: 'modeled_no_margin', fields: [], note: 'modeled estimate; no margin is published' },
    generator: ['scripts/data-pull/environment/pull_cdc_air.py'],
  };
}

function miovRecipe(id, e) {
  const rate = /death_rate$/.test(id); const group = /_tract_group_/.test(id);
  return {
    source: { system: 'cdc-socrata', api: 'data.cdc.gov/resource/<dataset>.json', dataset: 'MIOV: fpsi-y8tj (state), psx4-wq38 (county), 4day-mt2f (tract aggregations)' },
    request: { template: "https://data.cdc.gov/resource/{dataset}.json?$where={geoid|st_geoid}='31'&$order=:id&$limit=50000&$offset={page}", note: 'SODA is keyless; periods other than calendar years (TTM) are not loaded' },
    vintage: { rule: 'served year = the calendar-year period of the record (state, county 2019-2024; tract aggregations 2022-2024)' },
    geography: { levels: group ? ['tract'] : ['state', 'county'], note: group ? 'the aggregation value is attached to every member tract named in the record' : '' },
    selection: { intent: 'All_Suicide, FA_Suicide, All_Homicide, FA_Homicide, FA_Deaths or Drug_OD by series', field: rate ? 'rate (crude, per 100,000; -999 = unstable, served null)' : 'count_sup (digits = the count; 1-9 = suppressed, served null)' },
    transform: { id: 'published_value', formula: rate ? 'rate as published, rounded to 1 decimal by the generator' : 'count_sup as published' },
    rounding: rounding(e),
    precision: { basis: 'published_credible_interval', fields: [], note: 'rate_m_ci (Bayesian credible interval for 1-9 death cells) is published and not served' },
    generator: ['scripts/data-pull/vital_deaths/pull_miov.py'],
  };
}

const CMS_API = 'https://data.cms.gov/data-api/v1/dataset/{uuid}/data?size=5000&offset={page}{filters}';
function cmsRecipe(id, e) {
  const gv = /^nea_medicare_gv_/.test(id); const mme = !gv && /^nea_medicare_/.test(id); const exch = /^nea_hi_marketplace/.test(id);
  const share = /_share_pct$/.test(id) && !/^nea_medicare_gv_/.test(id);
  const dsName = gv ? 'Medicare Geographic Variation - by National, State & County (6219697b)' : mme ? 'Medicare Monthly Enrollment (d7fabe1e), annual rows (MONTH = Year)' : exch ? 'Health Insurance Exchanges Annual Effectuated Enrollment (05979174)' : 'Medicaid Opioid Prescribing Rates - by Geography (c37ebe6d), Plan_Type = All';
  return {
    source: { system: 'cms-open-data', api: 'data.cms.gov/data-api/v1/dataset/<uuid>/data', dataset: dsName },
    request: { template: CMS_API, note: 'keyless; one request per 15 s (the host\'s documented crawl delay); filters: ' + (gv ? 'BENE_GEO_CD STARTS_WITH 31' : mme ? 'BENE_STATE_ABRVTN = NE and MONTH = Year' : exch ? 'State = NE' : 'Geo_Cd STARTS_WITH 31 (state, county) or 68 / 69 (ZIP of the site list), Geo_Lvl') },
    vintage: { rule: 'served year = the YEAR (Year) field of the record' },
    geography: { levels: gv || mme ? ['state', 'county'] : exch ? ['state'] : ['state', 'county', 'zcta'] },
    selection: { dataset: dsName, field: gv ? 'BENE_AGE_LVL = All; TOT_MDCR_PYMT_PC, TOT_MDCR_STDZD_PYMT_PC, ACUTE_HOSP_READMSN_PCT, ER_VISITS_PER_1000_BENES, IP_CVRD_STAYS_PER_1000_BENES, BENE_AVG_AGE by series' : mme ? 'TOT_BENES, ORGNL_MDCR_BENES, MA_AND_OTH_BENES, DSBLD_TOT_BENES, DUAL_TOT_BENES, FULL_DUAL_TOT_BENES and the race totals by series' : exch ? 'Effectuated_Enr, APTC_Enr, Avg_Prm_Aft_APTC' : 'Tot_Clms, Opioid_Prscrbng_Rate, LA_Opioid_Prscrbng_Rate' },
    transform: share || /aptc_share/.test(id) ? { id: 'share_pct', formula: '100 x numerator column / TOT_BENES (or Effectuated_Enr), served to 4 decimals; masked numerator or denominator is served null' } : id === 'nea_medicare_gv_readmission_pct' ? { id: 'other', formula: 'ACUTE_HOSP_READMSN_PCT x 100 (published as a fraction)' } : { id: 'published_value', formula: 'the published field as published; a CMS marker (*, DS, ...) is served null with reason cms_masked' },
    rounding: rounding(e),
    precision: { basis: 'administrative_count_no_margin', fields: [], note: 'complete administrative counts; counts under 11 beneficiaries are masked by CMS' },
    generator: ['scripts/data-pull/medicaid/pull_medicare.py'],
  };
}

function bizExtRecipe(id, e) {
  const ecn = /^econdev_ecn_/.test(id);
  const m = ecn ? null : /^econdev_bds_(.+)_by_(firm_age|firm_size|sector)$/.exec(id);
  const field = ecn ? { establishments: 'ESTAB', employment: 'EMP', annual_payroll: 'PAYANN', sales: 'RCPTOT' }[/^econdev_ecn_(.+)_by_sector$/.exec(id)[1]] : { firms: 'FIRM', establishments: 'ESTAB', employment: 'EMP', net_job_creation: 'NET_JOB_CREATION' }[m[1]];
  const usd = field === 'PAYANN' || field === 'RCPTOT';
  return {
    source: { system: 'census-business-api', api: ecn ? 'api.census.gov/data/{year}/ecnbasic' : 'api.census.gov/data/timeseries/bds', dataset: ecn ? 'ecnbasic' : 'bds' },
    request: ecn ? { template: 'https://api.census.gov/data/{year}/ecnbasic?get={NAME|GEO_TTL},ESTAB,EMP,PAYANN,RCPTOT,{NAICS2012|NAICS2017|NAICS2022},TAXSTAT,TYPOP,INDLEVEL&for={state:31|county:*|place:*|economic place:*}&in=state:31&INDLEVEL=2&TAXSTAT=00&TYPOP=00', credential_param: 'key', note: 'one call per (year, level) returns every sector and geography' } : { template: 'https://api.census.gov/data/timeseries/bds?get=YEAR,{FIRM,ESTAB,EMP,NET_JOB_CREATION},{FAGE|EMPSZFI|NAICS},{label}&for=state:31', credential_param: 'key', note: 'one call per breakdown returns every year' },
    vintage: { rule: ecn ? 'served year = the census year (2012, 2017, 2022)' : 'served year = BDS YEAR (March 12 employment count the change ends at), 2010 on' },
    geography: { levels: ecn ? ['state', 'county', 'place'] : ['state'], note: ecn ? 'place = city, village or town (2022: economic place) mapped through geo_place_bridge; Balance-of and county rows are dropped' : '' },
    selection: ecn ? { INDLEVEL: '2 (the 19 NAICS sectors and combined sectors the site lists)', TAXSTAT: '00 (all)', TYPOP: '00 (all)', field } : { dimension: m[2] === 'sector' ? 'NAICS 2-digit sector' : m[2] === 'firm_age' ? 'firm age (FAGE)' : 'firm employment size (EMPSZFI)', exclude: 'total class (001)', field },
    transform: usd ? { id: 'scale_x1000', formula: field + ' x 1000 (published in $1,000, served in dollars); an API 0 is a withheld cell and is served null' } : { id: 'published_value', formula: ecn ? field + ' as published; an API 0 is a withheld cell and is served null' : field + ' as published' },
    rounding: rounding(e),
    precision: { basis: 'administrative_count_no_margin', fields: [], note: ecn ? 'the Economic Census publishes relative standard errors for some cells; the site serves none for these series' : 'BDS counts are disclosure-reviewed, not sampled' },
    generator: [ecn ? 'scripts/data-pull/econ_dev/ecn.py' : 'scripts/data-pull/econ_dev/bds.py'],
  };
}

function fbiRecipe(id, e) {
  const all = id === 'nea_cj_fbi_arrests_count' || id === 'nea_cj_fbi_arrest_rate_per100k';
  const rate = /rate_per100k$/.test(id);
  const group = all ? null : /^nea_cj_fbi_arrests_(.+)_(count|rate_per100k)$/.exec(id)[1];
  return {
    source: { system: 'fbi-cde', api: 'api.usa.gov/crime/fbi/cde/arrest/state/NE/{offense}', dataset: 'FBI Crime Data Explorer, arrests by race' },
    request: { template: all ? 'https://api.usa.gov/crime/fbi/cde/arrest/state/NE/all?type=totals&from=01-{year}&to=12-{year}' : 'https://api.usa.gov/crime/fbi/cde/arrest/state/NE/{offense id}?type=totals&from=01-{year}&to=12-{year}', credential_param: 'X-Api-Key', note: 'the api.data.gov key (DATA_GOV_API_KEY) is sent as the X-Api-Key header by the cache layer, never in the URL; the gateway answers 503 at times (retried with back-off)' },
    vintage: { rule: 'served year = the calendar year of the request window' },
    geography: { levels: ['state'] },
    selection: all ? { measure: 'Arrestee Race (all offenses)', races: 'White, Black, American Indian or Alaska Native, Asian and Native Hawaiian or Other Pacific Islander (from 2013), Unknown; all = every category reported' } : { offense_group: group, offense_ids: FBI.GROUPS[group].join(', '), measure: 'Arrestee Race' },
    transform: rate ? { id: 'per_1000', formula: 'arrests / race-alone population x 100,000 (Census PEP denominator carried on the served row), rounded to 1 decimal; hidden when agency coverage is under 80%' } : { id: 'sum_of_lines', formula: 'sum over the offense ids of the group of the arrests of the race category; a year with any id missing is not served; 2021 to July 2023 hidden (Omaha PD not reporting)' },
    rounding: rounding(e),
    precision: { basis: 'administrative_count_no_margin', fields: [], note: 'agency-reported counts; coverage of the state population by reporting agencies varies by year (quality_flag on the row)' },
    generator: all ? ['scripts/data-pull/justice/02_fbi_cde_state.py', 'scripts/data-pull/justice/07_build_justice_files.py'] : ['scripts/data-pull/justice/12_fbi_offense_state.py', 'scripts/data-pull/justice/07b_build_fbi_offense_file.py'],
  };
}

function cvdRecipe(id, e) {
  const stroke = /stroke/.test(id); const sex = /_male$/.test(id) ? 'Male' : /_female$/.test(id) ? 'Female' : 'Overall';
  return {
    source: { system: 'cdc-socrata', api: 'data.cdc.gov/resource/<dataset>.json', dataset: stroke ? 'Stroke Mortality 35+ by state and county: kgsi-35re (2014-2016), y5ii-knwc (2022-2024)' : 'Heart Disease Mortality 35+ by state and county: 48mw-5apu (2014-2016), jiwm-ppbh (2018-2020), 55yu-xksw (2019-2021), mri7-5jtw (2022-2024)' },
    request: { template: "https://data.cdc.gov/resource/{dataset}.json?$where=locationabbr='NE'&$order=:id&$limit=50000&$offset={page}", note: 'SODA is keyless' },
    vintage: { rule: 'served year = the three-year period label of the dataset (2014-2016 ...)' },
    geography: { levels: ['state', 'county'] },
    selection: { stratification1: sex, stratification2: 'Overall, White, Black, Hispanic, American Indian or Alaska Native, Asian, Native Hawaiian or Other Pacific Islander, More than one race', field: 'data_value' },
    transform: { id: 'published_value', formula: 'data_value (age-standardized rate per 100,000, adults 35+, county rates spatially smoothed) rounded to 1 decimal; a missing value is served null (low_n when the footnote says insufficient data)' },
    rounding: rounding(e),
    precision: { basis: 'modeled_no_margin', fields: [], note: 'no interval is served for these series' },
    generator: ['scripts/data-pull/health_social_infra/pull_cvd_mortality.py'],
  };
}

const BUILDERS = { places: placesRecipe, atlas: atlasRecipe, air: airRecipe, miov: miovRecipe, cvd: cvdRecipe };

/** { kind, recipe } for a Wave 2A series id, or null */
export function wave2aRecipeFor(id, entry) {
  if (entry?.origin?.system && !['cdc-socrata', 'cms-open-data', 'fbi-cde', 'census-business-api'].includes(entry.origin.system)) return null;
  const fam = CDC.CDC_ID_FAMILY(id);
  if (fam && BUILDERS[fam]) return { kind: 'cdc-' + fam, recipe: BUILDERS[fam](id, entry) };
  if (CMS.CMS_ID_FAMILY(id)) return { kind: 'cms-api', recipe: cmsRecipe(id, entry) };
  if (FBI.FBI_ID_FAMILY(id)) return { kind: 'fbi-state', recipe: fbiRecipe(id, entry) };
  if (EXT_ID_RX.test(id)) return { kind: 'business-ext', recipe: bizExtRecipe(id, entry) };
  return null;
}
