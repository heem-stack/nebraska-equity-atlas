// source-verify / lib / wave1c-recipe.mjs
// Breadcrumb recipes of the Wave 1C series (QWI, business: CBP / BDS / Nonemployer, Decennial: cen_*, group quarters, DHC tenure). The series stay on
// reason backend_pending in the manifest (a level or year a backend does not reach is reported honestly); the recipe is carried in origin.recipe so the
// contract gate (lib/recipe.mjs) counts them. Selection and transform come from the backends' own tables (qwi.mjs SPECS, business.mjs profileFor, the
// cen_* specs of pull_census.mjs); nothing is invented. Transform ids are the contract's (scripts/data-pull/_shared/recipe-contract.json).
import { QWI_SPECS, QWI_SERIES } from './backends/qwi.mjs';
import { BUSINESS_ID_RX } from './backends/business.mjs';
import { GQ_IDS, DHC_IDS } from './backends/decennial.mjs';

const dec = (entry) => (Number.isInteger(entry.decimals) ? entry.decimals : 0);
const rounding = (entry, tol) => ({ decimals: dec(entry), tolerance: tol || 'half a unit of the larger of the registry decimals and the decimals the served value is written with' });

const QWI_DS = { base: 'rh', own: 'rh', ind: 'rh', latest: 'rh', sex: 'sa', age: 'sa', edu: 'se' };
const QWI_GROUP = { base: 'race x ethnicity, all industries, private ownership (A05)', own: 'race x ethnicity, all industries, all ownership (A00)', ind: 'race x ethnicity by NAICS sector, private ownership', latest: 'race x ethnicity, latest published quarter', sex: 'sex, all ages and education', age: 'age group, all sexes and education', edu: 'education, all sexes and ages' };
const QWI_HOW = {
  mean: { id: 'other', formula: 'mean of the 4 quarterly values of the year, defined only when all four quarters are published (status flag not in {5, -1, -2, 11}); counts rounded to whole numbers by the generator' },
  sum: { id: 'sum_of_lines', formula: 'sum of the 4 quarterly values of the year (flows), defined only when all four quarters are published' },
  rate100: { id: 'other', formula: '100 x mean of the 4 quarterly turnover rates, defined only when all four quarters are published' },
  quarter: { id: 'published_value', formula: 'the published quarterly value of the latest quarter' },
  share: { id: 'share_pct', formula: '100 x (mean of the 4 quarterly Emp values of the race group) / (mean of the 4 quarterly Emp values of all races), same geography; legacy fold with no generator, checked against the canonical definition' },
  annual12: { id: 'other', formula: '12 x the mean of the 4 quarterly monthly-earnings (EarnS) values; legacy fold with no generator' },
};
export function qwiRecipe(id, entry) {
  const s = QWI_SPECS[id]; const ds = QWI_DS[s.kind]; const how = QWI_HOW[s.how];
  return {
    source: { system: 'census-qwi', api: 'api.census.gov/data/timeseries/qwi', dataset: `qwi/${ds}` },
    request: { template: `https://api.census.gov/data/timeseries/qwi/${ds}?get=${s.v},s${s.v}&for={state:31|county:*&in=state:31}&year={year}&quarter={1|2|3|4}&{group parameters}`, note: 'one call per (group, year, quarter, level) returns every county; the credential is appended by the cache layer to the outgoing request only' },
    vintage: { rule: 'served year = the calendar year of the four quarters; the QWI is revised every release, so the fetch time is recorded' },
    geography: { levels: ['state', 'county'], note: 'state 31; the 93 Nebraska counties' },
    selection: { variable: s.v, flag: 's' + s.v, dataset: ds, group: QWI_GROUP[s.kind] },
    transform: how,
    rounding: rounding(entry),
    precision: { basis: 'administrative_count_no_margin', fields: [], note: 'QWI publishes no margin of error; a quarter flagged suppressed makes the annual value absent' },
    generator: ['scripts/data-pull/workforce_jobs/lehd/qwi_build.py', 'scripts/data-pull/economics/qwi_race_workforce.py', 'scripts/data-pull/economics/qwi_industry_race.py'],
  };
}

export function businessRecipe(id, entry) {
  let fam, api, ds, gen, tid = 'published_value', formula = 'the published field as published', sel, levels = ['state', 'county'], mult = '';
  let m;
  if (id === 'econdev_cbp_average_annual_pay') { fam = 'cbp'; sel = { fields: ['PAYANN', 'EMP'], naics: '00' }; tid = 'ratio'; formula = 'PAYANN x 1000 / EMP (dollars per employee)'; levels = ['state', 'county', 'zcta']; }
  else if (id === 'econdev_cbp_first_quarter_payroll') { fam = 'cbp'; sel = { fields: ['PAYQTR1'], naics: '00' }; tid = 'scale_x1000'; formula = 'PAYQTR1 x 1000 (published in $1,000, served in dollars)'; levels = ['state', 'county', 'zcta']; }
  else if ((m = id.match(/^econdev_cbp_(establishments|employment|annual_payroll)_by_sector$/))) { fam = 'cbp'; const f = { establishments: 'ESTAB', employment: 'EMP', annual_payroll: 'PAYANN' }[m[1]]; sel = { fields: [f], naics: 'NAICS sector codes by label' }; if (f === 'PAYANN') { tid = 'scale_x1000'; formula = 'PAYANN x 1000'; } }
  else if (id === 'econdev_cbp_establishments_by_size') { fam = 'cbp'; sel = { fields: ['ESTAB'], naics: '00', employment_size_class: 'EMPSZES codes by label' }; }
  else if ((m = id.match(/^nea_prov_cbp_(\d+)_(establishments|employees)$/))) { fam = 'cbp'; sel = { fields: [m[2] === 'establishments' ? 'ESTAB' : 'EMP'], naics: m[1] }; levels = ['county', 'zcta']; if (m[2] === 'establishments') formula = 'ESTAB; a county or ZIP absent from the response is served as 0 (the generator serves 0 for establishments)'; }
  else if (/^econdev_bds_/.test(id)) { fam = 'bds'; const k = id.replace(/^econdev_bds_/, ''); sel = { dataset: 'timeseries/bds', measure: k, geography: 'state and county, all years in one call' }; }
  else if ((m = id.match(/^econdev_nonemp_(establishments|receipts)_by_sector$/))) { fam = 'nonemp'; const f = m[1] === 'establishments' ? 'NESTAB' : 'NRCPTOT'; sel = { fields: [f], naics: 'NAICS sector codes by label' }; if (f === 'NRCPTOT') { tid = 'scale_x1000'; formula = 'NRCPTOT x 1000 (published in $1,000, served in dollars)'; } }
  else throw new Error('business series without a recipe rule: ' + id);
  if (fam === 'cbp') { api = 'api.census.gov/data/{year}/cbp'; ds = 'cbp'; gen = ['scripts/data-pull/econ_dev/cbp.py', 'scripts/data-pull/providers_ems/build_cbp.py']; }
  else if (fam === 'bds') { api = 'api.census.gov/data/timeseries/bds'; ds = 'bds'; gen = ['scripts/data-pull/econ_dev/bds.py']; }
  else { api = 'api.census.gov/data/{year}/nonemp'; ds = 'nonemp'; gen = ['scripts/data-pull/econ_dev/nonemp.py']; }
  return {
    source: { system: 'census-' + fam, api, dataset: ds },
    request: { template: `https://${api}?get={fields}&for={state:31|county:*&in=state:31|zip code:*}&{NAICS and size class variables of the vintage}`, note: 'one call per (dataset, year, NAICS or size class, level) returns every geography; the generators read the bulk files for CBP (disclosure flags), this recipe is the API route of their own verify_census.py' },
    vintage: { rule: 'served year = the survey year; the NAICS vintage variable changes with the year (NAICS2007, NAICS2012, NAICS2017, NAICS2022)' },
    geography: { levels },
    selection: sel,
    transform: { id: tid, formula },
    rounding: rounding(entry),
    precision: { basis: 'administrative_count_no_margin', fields: [], note: 'a cell the Bureau withheld (flag D or S) is shipped by the API as 0 with no flag: a served hidden cell against API 0 is NULL_CONFIRMED' },
    generator: gen,
  };
}

const GQ_LABEL = { nea_cj_gq_adult_correctional: 'adult correctional facilities', nea_cj_gq_juvenile_facility: 'juvenile facilities', nea_cj_gq_institutionalized: 'institutionalized population' };
export function decennialRecipe(id, entry, cenSpec = null) {
  const base = { vintage: { rule: 'served year = the decennial census year (2010 SF1, 2020 DHC); 2020 counts carry the Bureau\'s disclosure-avoidance noise' }, rounding: rounding(entry), precision: { basis: 'administrative_count_no_margin', fields: [], note: 'decennial counts are exact tabulations with no published margin' } };
  let m;
  if ((m = id.match(/^(nea_cj_gq_[a-z_]+?)_(count|per100k)$/))) {
    return { ...base, source: { system: 'census-decennial', api: 'api.census.gov/data/{year}/{sf1|dhc}', dataset: 'sf1/dhc' }, request: { template: 'https://api.census.gov/data/{year}/{sf1|dhc}?get=group({PCT20|PCT18}{race letter})&for={state:31|county:*|place:*|zip code tabulation area:*|tract:*}&in=state:31' }, geography: { levels: ['state', 'county', 'place', 'zcta', 'tract'] }, selection: { table: '2010: PCT20A-I; 2020: PCT18A-I', group: GQ_LABEL[m[1]], race: 'iteration letter by race' }, transform: m[2] === 'count' ? { id: 'sum_of_lines', formula: 'sum of the published group-quarters lines for the facility type' } : { id: 'per_1000', formula: '100000 x count / population of the same race (per 100,000 residents; a denominator under 100 is hidden as low_n)' }, generator: ['scripts/data-pull/justice/04_census_decennial_gq.py', 'scripts/data-pull/justice/07_build_justice_files.py'] };
  }
  if (DHC_IDS.includes(id)) {
    const rate = /homeownership_rate$/.test(id);
    return { ...base, source: { system: 'census-decennial', api: 'api.census.gov/data/2020/dhc', dataset: 'dhc' }, request: { template: 'https://api.census.gov/data/2020/dhc?get=group(H4{race letter})&for={state:31|county:*|place:*|zip code tabulation area:*|tract:*}&in=state:31' }, geography: { levels: ['state', 'county', 'place', 'zcta', 'tract'] }, selection: { table: 'H4 and its race-of-householder iterations H4H..H4O', lines: rate ? ['owned with a mortgage', 'owned free and clear', 'total'] : ['Total'] }, transform: rate ? { id: 'share_pct', formula: '100 x owner-occupied households / occupied households' } : { id: 'published_value', formula: 'occupied households (H4 total) as published' }, generator: ['scripts/data-pull/housing/dhc_tenure.mjs'] };
  }
  if (!cenSpec) throw new Error('decennial series without a generator spec: ' + id);
  const rate = cenSpec.kind === 'rate'; const multi = !rate && Array.isArray(cenSpec.paths) && cenSpec.paths.length > 1;
  return { ...base, source: { system: 'census-decennial', api: 'api.census.gov/data/{year}/{sf1|dhc}', dataset: 'sf1/dhc' }, request: { template: `https://api.census.gov/data/{year}/{sf1|dhc}?get=group(${cenSpec.table})&for={state:31|county:*|place:*|zip code tabulation area:*|tract:*}&in=state:31` }, geography: { levels: ['state', 'county', 'place', 'zcta', 'tract'] }, selection: { table: cenSpec.tables ? [].concat(cenSpec.tables).join(', ') : cenSpec.table, ...(cenSpec.paths ? { lines: cenSpec.paths } : {}), ...(rate ? { numerator: cenSpec.num, denominator: cenSpec.den || cenSpec.denFrom || null } : {}) }, transform: rate ? { id: 'share_pct', formula: '100 x sum(numerator lines) / sum(denominator lines)' } : multi ? { id: 'sum_of_lines', formula: 'sum of the published lines' } : { id: 'published_value', formula: 'the published line as published' }, generator: ['scripts/data-pull/demographics/pull_census.mjs'] };
}

/** { kind: 'qwi'|'business'|'decennial', recipe } for a Wave 1C series id, or null. cenById: Map(id -> cen spec) from pull_census.mjs (decennial only) */
export function wave1cRecipeFor(id, entry, cenById = new Map()) {
  if (QWI_SPECS[id]) return { kind: 'qwi', recipe: qwiRecipe(id, entry) };
  if (BUSINESS_ID_RX.test(id)) return { kind: 'business', recipe: businessRecipe(id, entry) };
  if (GQ_IDS.includes(id) || DHC_IDS.includes(id) || cenById.has(id)) return { kind: 'decennial', recipe: decennialRecipe(id, entry, cenById.get(id) || null) };
  return null;
}
/** cen_* specs the generator declares (pull_census.mjs), by id: the ones the decennial backend owns (not onlyGeo / noMeta) */
export async function loadCenById() {
  const { pathToFileURL } = await import('node:url'); const path = await import('node:path'); const { ROOT } = await import('./paths.mjs');
  const m = await import(pathToFileURL(path.join(ROOT, 'scripts', 'data-pull', 'demographics', 'pull_census.mjs')).href);
  return new Map(m.SPECS.filter((x) => !x.noMeta && !x.onlyGeo).map((x) => [x.id, x]));
}
export { QWI_SERIES };
