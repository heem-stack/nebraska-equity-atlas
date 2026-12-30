/**
 * Wave 3B CDC Socrata families (scripts/audits/source-verify/lib/backends/cdc2-soda*.mjs): DHDS, VEHSS, NCHS births / PRAMS, vital deaths (USALEEP, life tables, VSRR, drug poisoning,
 * CDI, weekly deaths, COVID-19), BRFSS prevalence, and the legacy fold series (cdc_mort_*, cdc_brfss_*, nea_health_brfss_*).
 * Small offline fixtures only: no shards, no network, no key. A fixture of SODA rows stands in for the live responses; every family has a planted-error test (change one served value,
 * margin or hidden cell and prove the check flags it). The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');
const recipeUrl = 'file:///' + path.join(ROOT, 'scripts', 'data-pull', '_shared', 'recipe-core.mjs').replace(/\\/g, '/');

function run(code: string): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1' } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

const PRE = `import * as K from ${JSON.stringify(url('cdc-core.mjs'))};
import * as D from ${JSON.stringify(url('cdc2-soda-disability.mjs'))};
import * as B from ${JSON.stringify(url('cdc2-soda-births.mjs'))};
import * as V from ${JSON.stringify(url('cdc2-soda-deaths.mjs'))};
import * as F from ${JSON.stringify(url('cdc2-soda-brfss.mjs'))};
import * as L from ${JSON.stringify(url('cdc2-soda-legacy.mjs'))};
import * as S from ${JSON.stringify(url('cdc2-soda.mjs'))};
import * as CDC from ${JSON.stringify(url('cdc.mjs'))};
const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, year: c.year, gid: c.gid, race: c.race, status: c.res.status, sub: c.res.sub, moe: c.res.moe, served: c.served.value, origin: c.origin && c.origin.value }),
  unverifiableCell: (c) => unv.push({ id: c.id, reason: c.reason }), noteOrigin: () => {} };
const GEO = { bridge: new Map(), zctas: new Set(), tracts: new Set(['31055000100']), counties: new Map([['31001', 'Adams County'], ['31055', 'Douglas County']]), countyByName: new Map() };
K._setGeoRefsForTest(GEO);
const ok = (fam) => new Map(fam.requests.map((r) => [r.key, 'ok']));
/** served: [{ id, level, year, rows }] -> per-cell statuses of the family against the canned raw rows */
function check(fam, raw, served, decimals = 1) {
  out.length = 0; unv.length = 0;
  const idx = fam.build(raw); const look = fam.lookup(idx, ok(fam));
  K.verifyIndexed({ served, lookup: look, rec, meta: new Map(served.map((g) => [g.id, { decimals }])), backend: 'cdc2' });
  return { cells: out.map((c) => ({ ...c })), unv: [...unv], idx };
}
const row = (gid, race, value, extra = {}) => ({ gid, race, meas: '', value, s: value === null ? 2 : 0, why: value === null ? 'low_n' : null, moe: null, ...extra });
`;
const crun = (code: string) => run(`${PRE}\n${code}`);

describe('claims: explicit ids, disjoint from Wave 2A, no credential', () => {
  test('no series is claimed by two families, none by a Wave 2A family; every recipe validates and is key-free', () => {
    const r = crun(`
      const ids = ['dd.dhds.health.smoking_status.current_smoker.with_disability', 'dd.dhds.prev.mobility', 'dd.vehss.blindness.crude', 'nea_births_nchs_lbw_pct_state', 'nea_births_prams_lbw_pct', 'nea_births_cdc_breastfeeding_initiation_pct',
        'nea_vital_cdi_asthma_death_rate_male', 'nea_vital_vsrr_overdose_deaths_county', 'nea_vital_usaleep_life_expectancy_tract', 'nea_vital_nchs_weekly_deaths_cancer_state', 'nea_vital_covid19_deaths_race_state_pooled',
        'brfss_q.bmi5cat.obese_bmi_30_0_99_8', 'cdc_mort_alzheimer\\'s_disease_aadr', 'cdc_brfss_asthma', 'nea_health_brfss_diabetes', 'places_diabetes_crude_pct', 'nea_vital_miov_suicide_deaths', 'nea_births_pep_births_count',
        'nea_births_wonder_lbw_pct', 'nea_births_chr_low_birthweight_pct', 'nea_health_wonder_mortality_allcause', 'nea_env_water_x', 'cancer.mortality_rate_5yr.all_sites', 'brfss.ever_told_stroke'];
      const R = await import(${JSON.stringify(recipeUrl)});
      const res = ids.map((id) => ({ id, fams: S.FAMILIES.filter((f) => f.claims(id)).map((f) => f.name), w2a: CDC.CDC_ID_FAMILY(id), recipeOk: (() => { const x = S.recipeFor(id, { origin: { system: 'cdc-socrata' }, decimals: 1 }); return x ? R.validateRecipe({ contract_version: 1, series_id: id, ...x.recipe }) : null; })() }));
      console.log(JSON.stringify(res));`);
    const by: Record<string, any> = Object.fromEntries(r.map((x: any) => [x.id, x]));
    for (const x of r) { expect(x.fams.length).toBeLessThanOrEqual(1); if (x.fams.length) { expect(x.w2a).toBeNull(); expect(x.recipeOk).toEqual([]); } }
    expect(by['dd.dhds.prev.mobility'].fams).toEqual(['dhds']);
    expect(by['nea_births_prams_lbw_pct'].fams).toEqual(['births']);
    expect(by["cdc_mort_alzheimer's_disease_aadr"].fams).toEqual(['mort']);
    expect(by['cdc_brfss_asthma'].fams).toEqual(['brfss-fold']);
    for (const id of ['places_diabetes_crude_pct', 'nea_vital_miov_suicide_deaths', 'nea_births_pep_births_count', 'nea_births_wonder_lbw_pct', 'nea_births_chr_low_birthweight_pct', 'nea_health_wonder_mortality_allcause', 'nea_env_water_x', 'cancer.mortality_rate_5yr.all_sites', 'brfss.ever_told_stroke']) expect(by[id].fams).toEqual([]);
  });
});

describe('DHDS (k62p-6esq): ids, one basis per id, margin, zero-percent rule', () => {
  const RAW = `const mk = (o) => ({ category: 'Health Status', indicator: 'Current smoker status among adults', response: 'Current Smoker', stratificationcategory1: 'Disability Status', stratification1: 'Any Disability', year: '2020', data_value_type: 'Age-adjusted Prevalence', data_value: '30.0', low_confidence_limit: '24.0', high_confidence_limit: '36.0', ...o });
    const raw = new Map([['dhds', [mk({}), mk({ data_value_type: 'Crude Prevalence', data_value: '99.9' }), mk({ stratification1: 'No Disability', data_value: '12.0', low_confidence_limit: '11.0', high_confidence_limit: '13.0' }),
      mk({ stratificationcategory2: 'Race/Ethnicity', stratification2: 'Black, non-Hispanic', data_value: '40.4', low_confidence_limit: '30.0', high_confidence_limit: '50.8' }),
      mk({ indicator: 'Could not see a doctor due to cost among adults', response: 'Yes', stratificationcategory2: 'Race/Ethnicity', stratification2: 'Other / Multirace, non-Hispanic', data_value: '0', low_confidence_limit: '0', high_confidence_limit: '20' }),
      mk({ category: 'Disability Estimates', indicator: 'Disability type by race/ethnicity', response: 'White, non-Hispanic', stratificationcategory1: 'Disability Type', stratification1: 'Mobility Disability', data_value: '12.5', low_confidence_limit: '11.5', high_confidence_limit: '13.5' }),
    ]]]);`;
  test('ids follow the generator; the crude record is dropped where an age-adjusted one exists; the margin is half the interval', () => {
    const r = crun(`${RAW}
      const idx = D.DHDS_FAMILY.build(raw);
      const get = (id, k) => idx.get(id)?.get(k);
      console.log(JSON.stringify({ ids: [...idx.keys()].sort(), w: get('dd.dhds.health.current_smoker_status.current_smoker.with_disability', 'state|31|2020|all'), wo: get('dd.dhds.health.current_smoker_status.current_smoker.without_disability', 'state|31|2020|all'),
        blk: get('dd.dhds.health.current_smoker_status.current_smoker.with_disability', 'state|31|2020|black'), cost: get('dd.dhds.health.could_not_see_a_doctor_due_to_cost.with_disability', 'state|31|2020|other'), prev: get('dd.dhds.prev.mobility', 'state|31|2020|white') }))`);
    expect(r.ids).toEqual(['dd.dhds.health.could_not_see_a_doctor_due_to_cost.with_disability', 'dd.dhds.health.current_smoker_status.current_smoker.with_disability', 'dd.dhds.health.current_smoker_status.current_smoker.without_disability', 'dd.dhds.prev.mobility']);
    expect(r.w.value).toBe(30); expect(r.w.moe).toBe(6); expect(r.wo.value).toBe(12); expect(r.blk.value).toBe(40.4); expect(r.blk.moe).toBe(10.4); expect(r.prev.value).toBe(12.5);
    expect(r.cost.suppressByRule).toBe('zero_pct_high_moe');
  });
  test('planted error: value +0.1 is flagged, a hidden cell with no origin record is NULL_CONFIRMED, the zero-percent rule hides a 0 correctly', () => {
    const r = crun(`${RAW}
      const id = 'dd.dhds.health.current_smoker_status.current_smoker.with_disability';
      const served = [{ id, level: 'state', year: '2020', rows: [row('31', 'all', 30, { moe: 6 }), row('31', 'black', 40.5, { moe: 10.4 }), row('31', 'hispanic', null, { s: 2, why: 'low_n' })] },
        { id: 'dd.dhds.health.could_not_see_a_doctor_due_to_cost.with_disability', level: 'state', year: '2020', rows: [row('31', 'other', null, { s: 2, why: 'high_moe' })] }];
      const x = check(D.DHDS_FAMILY, raw, served);
      console.log(JSON.stringify(x.cells.map((c) => [c.race, c.status, c.sub])))`);
    expect(r[0]).toEqual(['all', 'MATCH', 'exact']);
    expect(r[1]).toEqual(['black', 'MISMATCH', 'value_differs']);
    expect(r[2][1]).toBe('NULL_CONFIRMED');   // hidden and no origin record: both sides empty
    expect(r[3]).toEqual(['other', 'SUPPRESSED_BY_POLICY', 'rule_reproduced']);
  });
});

describe('VEHSS (qeru-k2y2): state first, county in the crosswalk, 90% margin', () => {
  const RAW = `const mk = (o) => ({ response: 'Any vision loss', raceethnicity: 'All races', data_value_type: 'Crude Prevalence', geographiclevel: 'County', locationid: '31055', yearstart: '2024', data_value: '2.0', low_confidence_limit: '1.5', high_confidence_limit: '2.5', ...o });
    const raw = new Map([['vehss|state', [mk({ geographiclevel: 'State', locationid: '31', data_value: '1.9', low_confidence_limit: '1.4', high_confidence_limit: '2.4' })]], ['vehss|all', [mk({}), mk({ locationid: '31999' }), mk({ raceethnicity: 'Black, non-Hispanic', data_value_type: 'Adjusted Prevalence', data_value: '', low_confidence_limit: '', high_confidence_limit: '' })]]]);`;
  test('margin = half-width x 1.645 / 1.96 to 3 decimals; unknown county dropped; an empty value is a null origin cell', () => {
    const r = crun(`${RAW}
      const idx = D.VEHSS_FAMILY.build(raw);
      console.log(JSON.stringify({ st: idx.get('dd.vehss.any_vision_loss.crude').get('state|31|2024|all'), co: idx.get('dd.vehss.any_vision_loss.crude').get('county|31055|2024|all'), dropped: idx.get('dd.vehss.any_vision_loss.crude').has('county|31999|2024|all'), nul: idx.get('dd.vehss.any_vision_loss.ageadj').get('county|31055|2024|black').value, skipped: idx.skipped }))`);
    expect(r.st.value).toBe(1.9); expect(r.co.moe).toBe(Number(((0.5 * 1.645) / 1.96).toFixed(3))); expect(r.dropped).toBe(false); expect(r.nul).toBeNull(); expect(r.skipped.county_not_in_crosswalk).toBe(1);
  });
  test('planted error: county value +0.1 is flagged', () => {
    const r = crun(`${RAW}
      const id = 'dd.vehss.any_vision_loss.crude';
      const x = check(D.VEHSS_FAMILY, raw, [{ id, level: 'county', year: '2024', rows: [row('31055', 'all', 2.1, { moe: 0.419 })] }, { id, level: 'state', year: '2024', rows: [row('31', 'all', 1.9, { moe: 0.419 })] }], 2);
      console.log(JSON.stringify(x.cells.map((c) => [c.level, c.status])))`);
    expect(r).toEqual([['county', 'MISMATCH'], ['state', 'MATCH']]);
  });
});

describe('NCHS births and PRAMStat', () => {
  const RAW = `const raw = new Map([
    ['teen_county', [{ combined_fips_code: '31055', year: '2010', birth_rate: '30.5', lower_confidence_limit: '25.0', upper_confidence_limit: '36.0' }, { combined_fips_code: '31001', year: '2010', birth_rate: '' }]],
    ['teen_state', [{ age_years: '15-19 years', year: '2019', state_rate: '14.2', state_births: '1500' }, { age_years: '15-17 years', year: '2019', state_rate: '', state_births: '300' }]],
    ['infant_state', [{ subtopic: 'Black, non-Hispanic', time_period: '2013-2015', estimate: '9.1' }, { subtopic: 'Asian or Pacific Islander', time_period: '2013-2015', estimate: '' }]],
    ['breastfeeding', [{ locationid: '31055', yearstart: '2023', yearend: '2024', data_value: '91.3' }, { locationid: '31001', yearstart: '2023', yearend: '2024', data_value: '>=90' }]],
    ['prams|2010', [{ question: 'Indicator of no prenatal care', response: 'YES', break_out_category: 'None', break_out: 'None', data_value: '1.2', low_confidence_limit: '0.8', high_confidence_limit: '1.6', sample_size: '900' },
      { question: 'Indicator of no prenatal care', response: 'YES', break_out_category: 'Maternal Race/Ethnicity', break_out: 'Other non-Hispanic', data_value: '2.0', low_confidence_limit: '1.0', high_confidence_limit: '3.0', sample_size: '90' }]],
    ['prams|2011', []],
  ]);`;
  test('year rules: the last year of a pooled window, the end of a breastfeeding period; a top-coded or missing value is a null origin cell', () => {
    const r = crun(`${RAW}
      const idx = B.BIRTHS_FAMILY.build(raw); const g = (id, k) => idx.get(id)?.get(k);
      console.log(JSON.stringify({ tc: g('nea_births_nchs_teen_birth_rate_county_modeled', 'county|31055|2010|all'), noRate: g('nea_births_nchs_teen_birth_rate_county_modeled', 'county|31001|2010|all') ?? null, ts: g('nea_births_nchs_teen_birth_rate_state_15_19', 'state|31|2019|all').value, tb: g('nea_births_nchs_teen_births_state_15_17', 'state|31|2019|all').value, noRate1517: g('nea_births_nchs_teen_birth_rate_state_15_17', 'state|31|2019|all') ?? null,
        inf: g('nea_births_nchs_infant_death_rate_state_race', 'state|31|2015|black').value, infNull: g('nea_births_nchs_infant_death_rate_state_race', 'state|31|2015|asian').value, bf: g('nea_births_cdc_breastfeeding_initiation_pct', 'county|31055|2024|all').value, bfTop: g('nea_births_cdc_breastfeeding_initiation_pct', 'county|31001|2024|all').value,
        pa: g('nea_births_prams_no_prenatal_care_pct', 'state|31|2010|all'), po: g('nea_births_prams_no_prenatal_care_pct', 'state|31|2010|other') }))`);
    expect(r.tc.value).toBe(30.5); expect(r.tc.moe).toBe(5.5); expect(r.noRate).toBeNull(); expect(r.ts).toBe(14.2); expect(r.tb).toBe(300); expect(r.noRate1517).toBeNull();
    expect(r.inf).toBe(9.1); expect(r.infNull).toBeNull(); expect(r.bf).toBe(91.3); expect(r.bfTop).toBeNull();
    expect(r.pa.value).toBe(1.2); expect(r.pa.moe).toBe(0.4); expect(r.po.value).toBe(2);
  });
  test('planted error: a teen birth rate +0.1, a PRAMS margin off, a top-coded county served with a number are flagged', () => {
    const r = crun(`${RAW}
      const served = (id, level, year, rows) => ({ id, level, year, rows });
      const a = check(B.BIRTHS_FAMILY, raw, [served('nea_births_nchs_teen_birth_rate_county_modeled', 'county', '2010', [row('31055', 'all', 30.6, { moe: 5.5 })]), served('nea_births_cdc_breastfeeding_initiation_pct', 'county', '2024', [row('31001', 'all', 90.5)]),
        served('nea_births_prams_no_prenatal_care_pct', 'state', '2010', [row('31', 'all', 1.2, { moe: 0.9 }), row('31', 'other', 2.0, { moe: 1.0 })])], 2);
      console.log(JSON.stringify(a.cells.map((c) => [c.id.slice(11, 30), c.status, c.moe])))`);
    expect(r.map((x: any) => x[1])).toEqual(['MISMATCH', 'MISMATCH', 'MATCH', 'MATCH']);
    expect(r[2][2]).toBe('off'); expect(r[3][2]).toBe('match');
  });
});

describe('vital deaths: USALEEP, life tables, VSRR, CDI, weekly sums, COVID-19', () => {
  const RAW = `const raw = new Map([
    ['usaleep', [{ county_name: 'Douglas County', full_ct_num: '1.00', le: '78.5' }, { county_name: 'Nowhere County', full_ct_num: '2.00', le: '70' }, { county_name: 'Douglas County', full_ct_num: '9654.00', le: '' }, { le: '79.6' }]],
    ['le|it4f-frdc', [{ sex: 'Male', le: '76.0' }, { sex: 'Total', leb: '79.0' }]],
    ['vsrr_state', [{ indicator: 'Number of Drug Overdose Deaths', month: 'December', year: '2020', data_value: '150' }, { indicator: 'Number of Drug Overdose Deaths', month: 'June', year: '2020', data_value: '999' }, { indicator: 'Cocaine (T40.5)', month: 'December', year: '2020', data_value: '' }]],
    ['vsrr_county', [{ fips: '31055', year: '2021', provisional_drug_overdose: '60' }, { fips: '31001', year: '2021', provisional_drug_overdose: '' }]],
    ['dp_county', [{ fips: '31055', year: '2010', model_based_death_rate: '8.123456789' }]],
    ['dp_state|jx6g-fdh6', [{ year: '2010', sex: 'Both Sexes', age: 'All Ages', race_hispanic_origin: 'All Races-All Origins', age_adjusted_rate: '7.4', deaths: '130' }, { year: '2010', sex: 'Male', age: 'All Ages', race_hispanic_origin: 'All Races-All Origins', age_adjusted_rate: '9.9', deaths: '80' }]],
    ['cdi', [{ question: 'Asthma mortality among all people, underlying cause', datavaluetype: 'Age-adjusted Rate', stratificationcategory1: 'Race/Ethnicity', stratification1: 'Black, non-Hispanic', yearstart: '2019', yearend: '2019', datavalue: '3.2' },
      { question: 'Asthma mortality among all people, underlying cause', datavaluetype: 'Number', stratificationcategory1: 'Race/Ethnicity', stratification1: 'Black, non-Hispanic', yearstart: '2019', yearend: '2019', datavalue: '' },
      { question: 'Asthma mortality among all people, underlying cause', datavaluetype: 'Age-adjusted Rate', stratificationcategory1: 'Sex', stratification1: 'Female', yearstart: '2015', yearend: '2019', datavalue: '1.1' },
      { question: 'Asthma mortality among all people, underlying cause', datavaluetype: 'Number', stratificationcategory1: 'Sex', stratification1: 'Female', yearstart: '2015', yearend: '2019', datavalue: '5' }]],
    ['weekly|3yf8-kanr', Array.from({ length: 52 }, (_, i) => ({ mmwryear: '2016', allcause: String(10 + (i % 3)), malignant_neoplasms_c00_c97: i === 7 ? '' : '3', diseases_of_heart_i00_i09: '2', chronic_lower_respiratory: '1' }))],
    ['covid_race', [{ group: 'By Year', year: '2021', non_hispanic_white: '100', non_hispanic_black_african_american: '12' }, { group: 'By Year', year: '2023', non_hispanic_white: '1' }]],
    ['covid_county', [{ county_fips_code: '31055', covid_death: '300', total_death: '2000' }, { county_fips_code: '31001', covid_death: '', total_death: '150' }]],
  ]);
  const sum = Array.from({ length: 52 }, (_, i) => 10 + (i % 3)).reduce((a, b) => a + b, 0);`;
  test('every family index follows the pull scripts (tract id, December rows, strata, pooled labels, week sums)', () => {
    const r = crun(`${RAW}
      const idx = V.DEATHS_FAMILY.build(raw); const g = (id, k) => idx.get(id)?.get(k);
      console.log(JSON.stringify({ tract: g('nea_vital_usaleep_life_expectancy_tract', 'tract|31055000100|2010-2015|all').value, state: g('nea_vital_usaleep_life_expectancy_state', 'state|31|2010-2015|all').value, skipped: idx.skipped,
        leM: g('nea_vital_nchs_life_expectancy_state_male', 'state|31|2021|all').value, leT: g('nea_vital_nchs_life_expectancy_state', 'state|31|2021|all').value,
        vs: g('nea_vital_vsrr_overdose_deaths_all_drugs', 'state|31|2020|all').value, vsNull: g('nea_vital_vsrr_overdose_deaths_cocaine', 'state|31|2020|all').value, vc: g('nea_vital_vsrr_overdose_deaths_county', 'county|31055|2021|all').value, vcNull: g('nea_vital_vsrr_overdose_deaths_county', 'county|31001|2021|all').value,
        dpc: g('nea_vital_nchs_drug_poisoning_death_rate_county', 'county|31055|2010|all').value, dps: g('nea_vital_nchs_drug_poisoning_death_rate_state', 'state|31|2010|all').value, dpn: g('nea_vital_nchs_drug_poisoning_deaths_state', 'state|31|2010|all').value,
        cdiR: g('nea_vital_cdi_asthma_death_rate', 'state|31|2019|black').value, cdiN: g('nea_vital_cdi_asthma_deaths', 'state|31|2019|black').value, cdiF: g('nea_vital_cdi_asthma_death_rate_female', 'state|31|2015-2019|all').value, cdiFcount: g('nea_vital_cdi_asthma_deaths_female', 'state|31|2015-2019|all') ?? null,
        wAll: g('nea_vital_nchs_weekly_deaths_all_causes_state', 'state|31|2016|all').value, sum, wCancer: g('nea_vital_nchs_weekly_deaths_cancer_state', 'state|31|2016|all').value, wHeart: g('nea_vital_nchs_weekly_deaths_heart_disease_state', 'state|31|2016|all').value,
        cov: g('nea_vital_covid19_deaths_race_state', 'state|31|2021|white').value, cov23: g('nea_vital_covid19_deaths_race_state', 'state|31|2023|white') ?? null, cc: g('nea_vital_covid19_deaths_county_pooled', 'county|31055|2020-2023|all').value, ccNull: g('nea_vital_covid19_deaths_county_pooled', 'county|31001|2020-2023|all').value, all: g('nea_vital_all_deaths_county_pooled_2020_2023', 'county|31001|2020-2023|all').value }))`);
    expect(r.tract).toBe(78.5); expect(r.state).toBe(79.6); expect(r.skipped).toEqual({ usaleep_county_name: 1, usaleep_tract_not_in_crosswalk: 1 }); expect(r.leM).toBe(76); expect(r.leT).toBe(79);
    expect(r.vs).toBe(150); expect(r.vsNull).toBeNull(); expect(r.vc).toBe(60); expect(r.vcNull).toBeNull(); expect(r.dpc).toBe(8.123457); expect(r.dps).toBe(7.4); expect(r.dpn).toBe(130);
    expect(r.cdiR).toBe(3.2); expect(r.cdiN).toBeNull(); expect(r.cdiF).toBe(1.1); expect(r.cdiFcount).toBeNull();
    expect(r.wAll).toBe(r.sum); expect(r.wCancer).toBeNull(); expect(r.wHeart).toBe(104);
    expect(r.cov).toBe(100); expect(r.cov23).toBeNull(); expect(r.cc).toBe(300); expect(r.ccNull).toBeNull(); expect(r.all).toBe(150);
  });
  test('planted error: a weekly sum off by one, a CDI rate +0.1, a hidden value the origin publishes, a number for a withheld county are flagged', () => {
    const r = crun(`${RAW}
      const s = (id, level, year, rows) => ({ id, level, year, rows });
      const x = check(V.DEATHS_FAMILY, raw, [s('nea_vital_nchs_weekly_deaths_all_causes_state', 'state', '2016', [row('31', 'all', sum + 1)]), s('nea_vital_cdi_asthma_death_rate', 'state', '2019', [row('31', 'black', 3.3)]),
        s('nea_vital_vsrr_overdose_deaths_all_drugs', 'state', '2020', [row('31', 'all', null)]), s('nea_vital_covid19_deaths_county_pooled', 'county', '2020-2023', [row('31001', 'all', 5), row('31055', 'all', 300)]), s('nea_vital_nchs_weekly_deaths_heart_disease_state', 'state', '2016', [row('31', 'all', 104)])], 0);
      console.log(JSON.stringify(x.cells.map((c) => [c.status, c.sub])))`);
    expect(r).toEqual([['MISMATCH', 'value_differs'], ['MISMATCH', 'value_differs'], ['SUPPRESSED_BY_POLICY', 'rule_not_reproduced_on_origin'], ['MISMATCH', 'value_without_origin_estimate'], ['MATCH', 'exact'], ['MATCH', 'exact']]);
  });
});

describe('BRFSS prevalence (dttw-5yxu, y4ft-s73h): ids, single-outcome response, n under 100', () => {
  const RAW = `const mk = (o) => ({ topic: 'Binge Drinking', questionid: '_RFBING5', question: 'Binge drinkers', response: 'Yes', year: '2020', break_out: 'Black, non-Hispanic', data_value: '20.55', confidence_limit_low: '10.0', confidence_limit_high: '31.0', sample_size: '250', ...o });
    const raw = new Map([['brfss', [mk({}), mk({ response: 'No', data_value: '79.45' }), mk({ break_out: 'Hispanic', sample_size: '60' }), mk({ break_out: 'Overall', data_value: '', sample_size: '' }),
      mk({ topic: 'Age', questionid: 'AGE', response: '18-24 years' }), mk({ topic: 'Diabetes', questionid: 'DIABETE4', question: 'told diabetes', response: 'Yes' }), mk({ topic: 'Diabetes', questionid: 'DIABETE4', question: 'told diabetes', response: 'No' }), mk({ topic: 'Diabetes', questionid: 'DIABETE4', question: 'told diabetes', response: 'Maybe' })]],
      ['brfss2010', [{ questionid: '_RFMAM2Y', break_out: 'Overall', response: 'Yes', data_value: '71.5', sample_size: '600', confidence_limit_low: '70', confidence_limit_high: '73' }, { questionid: '_RFMAM2Y', break_out: 'Overall', response: 'No', sample_size: '200' },
        { questionid: '_RFPSA2Y', break_out: 'Hispanic', response: 'Yes', data_value: '40', sample_size: '30' }, { questionid: '_RFPSA2Y', break_out: 'Hispanic', response: 'No', sample_size: '20' }]]]);`;
  test('ids and values follow pull_brfss.py; n under 100 and a missing n hide a published value by rule; a missing value is a null origin cell; 2010 sums Yes + No', () => {
    const r = crun(`${RAW}
      const idx = F.BRFSS_FAMILY.build(raw); const g = (id, k) => idx.get(id)?.get(k);
      console.log(JSON.stringify({ ids: [...idx.keys()].sort(), b: g('brfss_q.rfbing5', 'state|31|2020|black'), h: g('brfss_q.rfbing5', 'state|31|2020|hispanic'), o: g('brfss_q.rfbing5', 'state|31|2020|all'), d: g('brfss_q.diabete4', 'state|31|2020|black')?.value, m: g('brfss_q.rfmam2y', 'state|31|2010|all'), p: g('brfss_q.rfpsa2y', 'state|31|2010|hispanic') }))`);
    expect(r.ids).toEqual(['brfss_q.diabete4', 'brfss_q.rfbing5', 'brfss_q.rfmam2y', 'brfss_q.rfpsa2y']);
    expect(r.b.value).toBe(20.55); expect(r.b.moe).toBe(Number(((21 / 2) * 1.645 / 1.96).toFixed(2))); expect(r.b.suppressByRule).toBeNull();
    expect(r.h.suppressByRule).toBe('brfss_unweighted_n_under_100'); expect(r.h.moe).toBeNull(); expect(r.o.value).toBeNull(); expect(r.d).toBe(20.55); expect(r.m.value).toBe(71.5); expect(r.p.suppressByRule).toBe('brfss_unweighted_n_under_100');
  });
  test('planted error: a value +0.1, a number for a null cell are flagged; the n rule is reproduced; a hidden null cell is NULL_CONFIRMED', () => {
    const r = crun(`${RAW}
      const id = 'brfss_q.rfbing5';
      const x = check(F.BRFSS_FAMILY, raw, [{ id, level: 'state', year: '2020', rows: [row('31', 'black', 20.65, { moe: 5.0 }), row('31', 'hispanic', null, { s: 2, why: 'low_n' }), row('31', 'all', 3)] }, { id, level: 'state', year: '2021', rows: [row('31', 'black', null, { s: 2, why: 'low_n' })] }]);
      console.log(JSON.stringify(x.cells.map((c) => [c.race, c.status, c.sub])))`);
    expect(r[0]).toEqual(['black', 'MISMATCH', 'value_differs']);
    expect(r[1]).toEqual(['hispanic', 'SUPPRESSED_BY_POLICY', 'rule_reproduced']);
    expect(r[2]).toEqual(['all', 'MISMATCH', 'value_without_origin_estimate']);
    expect(r[3][1]).toBe('NULL_CONFIRMED');   // a hidden 2021 row with no origin record: both sides empty
  });
});

describe('legacy fold series: NCHS leading causes, BRFSS topic / question matching', () => {
  const RAW = `const raw = new Map([['mort', [{ year: '2010', cause_name: 'Kidney disease', deaths: '300', aadr: '12.5' }, { year: '2010', cause_name: 'Cancer', deaths: '3400', aadr: '170.1' }]],
    ['brfss', [{ topic: 'Asthma', question: 'Adults who have been told they currently have asthma (variable calculated from one or more BRFSS questions)', response: 'Yes', year: '2011', break_out: 'Black, non-Hispanic', data_value: '12.7' },
      { topic: 'Asthma', question: 'Adults who have been told they currently have asthma (variable calculated from one or more BRFSS questions)', response: 'No', year: '2011', break_out: 'Black, non-Hispanic', data_value: '87.3' },
      { topic: 'Diabetes', question: 'Have you ever been told by a doctor that you have diabetes?', response: 'Yes', year: '2025', break_out: 'American Indian or Alaskan Native, non-Hispanic', data_value: '23.63' }]]]);`;
  test('mort: case-insensitive cause names, deaths and age-adjusted rate; fold: the served value must be a published response of the topic, year and race', () => {
    const r = crun(`${RAW}
      const m = check(L.MORT_FAMILY, raw, [{ id: 'cdc_mort_kidney_disease', level: 'state', year: '2010', rows: [row('31', 'all', 300)] }, { id: 'cdc_mort_kidney_disease_aadr', level: 'state', year: '2010', rows: [row('31', 'all', 12.6)] }, { id: 'cdc_mort_cancer', level: 'state', year: '2010', rows: [row('31', 'all', 3400)] }]);
      const f = check(L.FOLD_FAMILY, raw, [{ id: 'cdc_brfss_asthma', level: 'state', year: '2011', rows: [row('31', 'black', 12.7, { meas: 'question_adults_who_have_been_told_they' }), row('31', 'black', 99, { meas: 'question_adults_who_have_been_told_they' })] },
        { id: 'nea_health_brfss_diabetes', level: 'state', year: '2025', rows: [row('31', 'aian', 23.63, { meas: 'Yes' }), row('31', 'aian', 70, { meas: 'No' })] }]);
      console.log(JSON.stringify({ m: m.cells.map((c) => c.status), f: f.cells.map((c) => [c.status, c.sub]) }))`);
    expect(r.m).toEqual(['MATCH', 'MISMATCH', 'MATCH']);
    expect(r.f).toEqual([['TRANSFORM_EXPLAINED', 'value_among_published_responses_of_question'], ['MISMATCH', 'value_differs'], ['TRANSFORM_EXPLAINED', 'value_among_published_responses_of_question'], ['MISMATCH', 'value_without_origin_estimate']]);
  });
});

describe('request plan and cache states', () => {
  test('a cache miss offline is cache_miss_offline, a block is source_blocked, an unanswered query is origin_not_published, never a verified cell', () => {
    const r = crun(`
      const fam = D.DHDS_FAMILY; const idx = new Map(); const serv = [{ id: 'dd.dhds.prev.any', level: 'state', year: '2020', rows: [row('31', 'all', 5)] }];
      const a = []; for (const st of ['missing', 'blocked', 'nf']) { unv.length = 0; K.verifyIndexed({ served: serv, lookup: fam.lookup(idx, new Map([['dhds', st]])), rec, meta: new Map() }); a.push(unv[0].reason); }
      console.log(JSON.stringify({ a, plan: fam.plan(['state']).map((p) => p.key), planCounty: S.FAMILIES.find((f) => f.name === 'vehss').plan(['county']).map((p) => p.key), planPlace: fam.plan(['place']).length }))`);
    expect(r.a).toEqual(['cache_miss_offline', 'source_blocked', 'origin_not_published']);
    expect(r.plan).toEqual(['dhds']); expect(r.planCounty).toEqual(['vehss|all']); expect(r.planPlace).toBe(0);
  });
  test('no request URL carries a credential', () => {
    const r = crun(`const urls = S.FAMILIES.flatMap((f) => f.plan(['state', 'county', 'tract'])).map((p) => K.sodaUrl({ dataset: p.dataset, where: p.where, select: p.select, order: p.order || ':id' })); console.log(JSON.stringify(urls))`);
    expect(r.length).toBeGreaterThan(25);
    for (const u of r) expect(u).not.toMatch(/key=|token|apikey|api_key/i);
  });
});
