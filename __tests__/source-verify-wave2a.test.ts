/**
 * Wave 2A source-of-origin backends (scripts/audits/source-verify/lib/backends/{cdc*,cms*,fbi*}.mjs).
 * Small offline fixtures only: no shards, no network, no API key. A fixture of API rows stands in for the live responses; every backend has planted-error
 * tests (alter one served value in a fixture and prove the check flags it). The modules are ES modules, so they run in a child `node`.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const BE = path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', 'backends');
const url = (f: string) => 'file:///' + path.join(BE, f).replace(/\\/g, '/');
const libUrl = (f: string) => 'file:///' + path.join(ROOT, 'scripts', 'audits', 'source-verify', 'lib', f).replace(/\\/g, '/');

function run(prelude: string, code: string, env: Record<string, string> = {}): any {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${prelude}\n${code}`], { encoding: 'utf8', env: { ...process.env, SOURCE_VERIFY_OFFLINE: '1', ...env } });
  return JSON.parse(out.trim().split('\n').pop() as string);
}

/** a tiny recorder: collects the per-cell results the backend reports */
const FAKE_REC = `const out = []; const unv = [];
const rec = { cell: (c) => out.push({ id: c.id, level: c.level, year: c.year, gid: c.gid, status: c.res.status, sub: c.res.sub, moe: c.res.moe, served: c.served.value, origin: c.origin && c.origin.value, root: c.diag && c.diag.root_cause }),
  unverifiableCell: (c) => unv.push({ id: c.id, level: c.level, year: c.year, reason: c.reason }), noteOrigin: () => {} };`;

const CORE = `import * as K from ${JSON.stringify(url('cdc-core.mjs'))};
import * as P from ${JSON.stringify(url('cdc-places.mjs'))};
import * as A from ${JSON.stringify(url('cdc-atlas.mjs'))};
import * as AIR from ${JSON.stringify(url('cdc-air.mjs'))};
import * as MIOV from ${JSON.stringify(url('cdc-miov.mjs'))};
import * as CVD from ${JSON.stringify(url('cdc-cvd.mjs'))};
import * as CMS from ${JSON.stringify(url('cms.mjs'))};
import * as BX from ${JSON.stringify(url('business-ext.mjs'))};
import * as FBI from ${JSON.stringify(url('fbi.mjs'))};
${FAKE_REC}`;
const crun = (code: string) => run(CORE, code);

const GEO = `const geo = { bridge: new Map([['3128000', { city_id: 'City:Omaha', name: 'Omaha' }]]), zctas: new Set(['68102']), tracts: new Set(['31055000100']), counties: new Map([['31055', 'Douglas County, Nebraska'], ['31109', 'Lancaster County, Nebraska']]), countyByName: new Map([['Douglas', '31055'], ['Lancaster', '31109']]) };`;

describe('SODA request building (keyless, stable)', () => {
  test('the URL carries no credential, orders the parameters and pages with $offset', () => {
    const r = crun(`console.log(JSON.stringify([K.sodaUrl({ dataset: 'swc5-untb', select: 'year,measureid', where: "stateabbr='NE'" }), K.sodaUrl({ dataset: 'swc5-untb', where: 'x=1', offset: 50000 })]))`);
    expect(r[0]).toBe('https://data.cdc.gov/resource/swc5-untb.json?%24select=year%2Cmeasureid&%24where=stateabbr%3D%27NE%27&%24order=%3Aid&%24limit=50000');
    expect(r[1]).toContain('%24offset=50000');
    for (const u of r) expect(u).not.toMatch(/key=|token|apikey/i);
  });
});

describe('CDC PLACES: origin index from the generators\' own selection rules', () => {
  const RAW = `const rows = (rel, level, list) => list.map(([mid, type, year, v, lo, hi, loc, name]) => ({ year: String(year), measureid: mid, data_value_type: type, data_value: v, data_value_unit: '%', low_confidence_limit: lo, high_confidence_limit: hi, locationid: loc, locationname: name }));
    const raw = new Map([
      ['2025|county', rows(2025, 'county', [['DIABETES', 'Crude prevalence', 2023, '9.8', '8.1', '11.4', '31055', 'Douglas'], ['DIABETES', 'Age-adjusted prevalence', 2023, '9.9', '8.6', '11.4', '31055', 'Douglas'], ['MAMMOUSE', 'Crude prevalence', 2022, '77.1', '70.0', '82.0', '31055', 'Douglas'], ['CANCER', 'Crude prevalence', 2023, '7.5', '6.9', '8.1', '31055', 'Douglas'], ['DISABILITY', 'Crude prevalence', 2023, '14.2', '12.0', '16.0', '31055', 'Douglas'], ['DISABILITY', 'Age-adjusted prevalence', 2023, '13.0', '11.0', '15.0', '31055', 'Douglas']])],
      ['2023|county', rows(2023, 'county', [['MAMMOUSE', 'Crude prevalence', 2020, '70.0', '60.0', '80.0', '31055', 'Douglas'], ['CANCER', 'Crude prevalence', 2021, '6.0', '5.0', '7.0', '31055', 'Douglas'], ['DISABILITY', 'Crude prevalence', 2021, '12.5', '11.0', '14.0', '31055', 'Douglas'], ['DISABILITY', 'Age-adjusted prevalence', 2021, '12.0', '10.0', '14.0', '31055', 'Douglas']])],
      ['2022|county', rows(2022, 'county', [['CANCER', 'Crude prevalence', 2021, '5.5', '4.5', '6.5', '31055', 'Douglas'], ['CANCER', 'Crude prevalence', 2022, '9.9', '9.0', '10.0', '31055', 'Douglas']])],
      ['2024|county', rows(2024, 'county', [['DISABILITY', 'Crude prevalence', 2022, '13.1', '11.0', '15.0', '31055', 'Douglas']])],
      ['2020|county', rows(2020, 'county', [['MAMMOUSE', 'Crude prevalence', 2018, '75.5', '70.0', '80.0', '', 'Lancaster County']])],
      ['2025|place', rows(2025, 'place', [['DIABETES', 'Crude prevalence', 2023, '10.1', '9.0', '11.0', '3128000', 'Omaha'], ['DIABETES', 'Crude prevalence', 2023, '8.0', '7.0', '9.0', '3199999', 'Nowhere'], ['CASTHMA', 'Crude prevalence', 2023, '9.0', '8.0', '10.0', '3128000', 'Omaha'], ['CASTHMA', 'Age-adjusted prevalence', 2023, '9.6', '8.5', '10.5', '3128000', 'Omaha']])],
      ['c500|2019', [{ year: '2017', cityfips: '3128000', measureid: 'CANCER', data_value_type: 'Crude prevalence', data_value: '5.0', low_confidence_limit: '5.0', high_confidence_limit: '5.0' }]],
    ]);
    ${GEO}
    const idx = P.buildPlacesIndex(raw, geo);
    const status = new Map([...raw.keys()].map((k) => [k, 'ok']));
    const look = P.placesLookup(idx, status);`;

  test('release 2025 crude (R1) keeps its measure, interval and release; the age-adjusted record is not a crude series', () => {
    const r = crun(`${RAW}
      const g = (series, rule, level, gid, year) => idx.get(series)?.get(rule + '|' + level + '|' + gid + '|' + year);
      console.log(JSON.stringify({
        r1: g('places_diabetes_crude_pct', 'R1', 'county', '31055', 2023),
        noAge: g('places_diabetes_ageadj_pct', 'R1', 'county', '31055', 2023) ?? null,
        r2late: g('places_cancer_nonskin_crude_pct', 'R2', 'county', '31055', 2021),
        r2cut: g('places_cancer_nonskin_crude_pct', 'R2', 'county', '31055', 2022) ?? null,
        r2name: g('places_mammouse_crude_pct', 'R2', 'county', '31109', 2018),
        r3: g('places_disability_crude_pct', 'R3', 'county', '31055', 2021)?.value,
        r3b: g('places_disability_crude_pct', 'R3', 'county', '31055', 2022)?.value,
        r3skip23: g('places_disability_crude_pct', 'R3', 'county', '31055', 2023) ?? null,
        r4: g('places_disability_ageadj_pct', 'R4', 'county', '31055', 2021)?.value,
        r5: g('places_cancer_nonskin_crude_pct', 'R5', 'place', 'City:Omaha', 2017),
        placeSkipped: g('places_diabetes_crude_pct', 'R1', 'place', 'City:Nowhere', 2023) ?? null,
      }))`);
    expect(r.r1.value).toBe(9.8); expect(r.r1.moe).toBeCloseTo(((11.4 - 8.1) / 2) * 1.645 / 1.96, 10); expect(r.r1.rel).toBe(2025);
    expect(r.noAge).toBeNull();
  });

  test('the later release is the one the cancer generator keeps (2020, 2021, 2022, 2023 in order)', () => {
    const r = crun(`${RAW}
      const e = idx.get('places_cancer_nonskin_crude_pct').get('R2|county|31055|2021');
      console.log(JSON.stringify({ value: e.value, rel: e.rel }))`);
    expect(r).toEqual({ value: 6, rel: 2023 });
  });

  test('data years from 2022 on are not read from the earlier releases; the 2020 county dataset (name only) maps to the county id; 500 Cities lo = hi means no interval', () => {
    const r = crun(`${RAW}
      const g = (series, rule, level, gid, year) => idx.get(series)?.get(rule + '|' + level + '|' + gid + '|' + year);
      console.log(JSON.stringify({ cut: g('places_cancer_nonskin_crude_pct', 'R2', 'county', '31055', 2022) ?? null, name: g('places_mammouse_crude_pct', 'R2', 'county', '31109', 2018)?.value, r5: g('places_cancer_nonskin_crude_pct', 'R5', 'place', 'City:Omaha', 2017), r3: g('places_disability_crude_pct', 'R3', 'county', '31055', 2021)?.value, r3b: g('places_disability_crude_pct', 'R3', 'county', '31055', 2022)?.value, r3skip: g('places_disability_crude_pct', 'R3', 'county', '31055', 2023) ?? null, r4: g('places_disability_ageadj_pct', 'R4', 'county', '31055', 2021)?.value, nowhere: g('places_diabetes_crude_pct', 'R1', 'place', 'City:Nowhere', 2023) ?? null }))`);
    expect(r.cut).toBeNull(); expect(r.name).toBe(75.5);
    expect(r.r5.value).toBe(5); expect(r.r5.moe).toBeNull();
    expect(r.r3).toBe(12.5); expect(r.r3b).toBe(13.1); expect(r.r3skip).toBeNull(); expect(r.r4).toBe(12);
    expect(r.nowhere).toBeNull();
  });

  test('planted error: a served value, a served margin or a hidden cell that the origin does publish is flagged; a correct cell is a MATCH', () => {
    const r = crun(`${RAW}
      const sv = (value, moe, extra = {}) => ({ gid: '31055', race: 'all', meas: '', value, s: value === null ? 2 : 0, why: value === null ? 'api_no_estimate' : null, moe, src: 'geo_indicators_health_places_county_2022_2023.json', ...extra });
      const half = ((11.4 - 8.1) / 2) * 1.645 / 1.96;
      const cells = [['good', sv(9.8, Math.round(half * 100) / 100)], ['value+0.1', sv(9.9, Math.round(half * 100) / 100)], ['moe wrong', sv(9.8, 3.0)], ['hidden but published', sv(null, null)], ['unknown county', sv(1.0, null, { gid: '31999' })]];
      for (const [name, row] of cells) K.verifyIndexed({ served: [{ id: 'places_diabetes_crude_pct', level: 'county', year: '2023', rows: [row] }], lookup: look, rec, meta: new Map([['places_diabetes_crude_pct', { decimals: 1 }]]) });
      console.log(JSON.stringify(out.map((o, i) => ({ n: cells[i][0], status: o.status, sub: o.sub, moe: o.moe }))))`);
    expect(r[0]).toMatchObject({ status: 'MATCH', moe: 'match' });
    expect(r[1]).toMatchObject({ status: 'MISMATCH', sub: 'value_differs' });
    expect(r[2]).toMatchObject({ status: 'MATCH', moe: 'off' });   // the margin is judged apart from the cell status and reported as moeOff
    expect(r[3].status).toBe('SUPPRESSED_BY_POLICY');
    expect(r[4]).toMatchObject({ status: 'MISMATCH', sub: 'value_without_origin_estimate' });
  });

  test('a served null where the origin has no estimate is NULL_CONFIRMED; a row whose source file no rule knows stays unverifiable; an unfetched dataset is a cache miss', () => {
    const r = crun(`${RAW}
      const row = (src, gid = '31055') => ({ gid, race: 'all', meas: '', value: null, s: 2, why: 'api_no_estimate', moe: null, src });
      K.verifyIndexed({ served: [{ id: 'places_diabetes_crude_pct', level: 'county', year: '2023', rows: [row('geo_indicators_health_places_county_2022_2023.json', '31109')] }], lookup: look, rec });
      K.verifyIndexed({ served: [{ id: 'places_diabetes_crude_pct', level: 'county', year: '2023', rows: [row('geo_indicators_something_else.json')] }], lookup: look, rec });
      const miss = P.placesLookup(idx, new Map([['2025|county', 'missing']]));
      K.verifyIndexed({ served: [{ id: 'places_diabetes_crude_pct', level: 'county', year: '2023', rows: [row('geo_indicators_health_places_county_2022_2023.json')] }], lookup: miss, rec });
      console.log(JSON.stringify({ out, unv }))`);
    expect(r.out[0].status).toBe('NULL_CONFIRMED');
    expect(r.unv.map((u: any) => u.reason)).toEqual(['no_origin_rule_for_cell', 'cache_miss_offline']);
  });

  test('legacy fold series: a value equal to the crude estimate is a MATCH, one equal to the age-adjusted estimate is TRANSFORM_EXPLAINED (said so), anything else a MISMATCH', () => {
    const r = crun(`${RAW}
      const row = (value) => ({ gid: 'City:Omaha', race: 'all', meas: '', value, s: 0, why: null, moe: null, src: 'geo_indicators_fold_health.json' });
      for (const v of [9.0, 9.6, 9.3]) K.verifyIndexed({ served: [{ id: 'asthma_prevalence', level: 'place', year: '2023', rows: [row(v)] }], lookup: look, rec, meta: new Map([['asthma_prevalence', { decimals: 1 }]]) });
      console.log(JSON.stringify(out.map((o) => [o.status, o.sub])))`);
    expect(r).toEqual([['MATCH', 'exact'], ['TRANSFORM_EXPLAINED', 'age_adjusted_prevalence_same_dataset'], ['MISMATCH', 'value_differs']]);
  });
});

describe('Heart Disease Atlas', () => {
  const ATL = `${GEO}
    const raw = new Map([['atlas|7b9s-s8ck', [
      { year: '2010', locationid: '31055', topic: 'Coronary heart disease (CHD)', data_value: '43.3', stratification1: 'Ages 35-64 years', stratification2: 'Overall', confidence_limit_low: '40', confidence_limit_high: '47' },
      { year: '2010', locationid: '31055', topic: 'Coronary heart disease (CHD)', data_value: '99.9', stratification1: 'Ages 35-64 years', stratification2: 'Overall' },
      { year: '2010', locationid: '31055', topic: 'Coronary heart disease (CHD)', data_value: '70.4', stratification1: 'Ages 35-64 years', stratification2: 'American Indian/Alaska Native' },
      { year: '2011', locationid: '31055', topic: 'Coronary heart disease (CHD)', data_value: '', stratification1: 'Ages 35-64 years', stratification2: 'Black (Non-Hispanic)', data_value_footnote: 'Insufficient data' },
      { year: '2010-2012', locationid: '31055', topic: 'All stroke', data_value: '10', stratification1: 'Ages 65+ years', stratification2: 'Overall' },
      { year: '2010', locationid: '31055', topic: 'All stroke', data_value: '10', stratification1: 'Ages 65+ years', stratification2: 'Asian/Pacific Islander' },
      { year: '2010', locationid: '99999', topic: 'All stroke', data_value: '10', stratification1: 'Ages 65+ years', stratification2: 'Overall' },
    ]], ['atlas|uc9k-vc2j', []]]);
    const idx = A.buildAtlasIndex(raw, new Set(['31055']));
    const look = A.atlasLookup(idx, new Map([['atlas|7b9s-s8ck', 'ok'], ['atlas|uc9k-vc2j', 'ok']]));`;
  test('the first record of a key wins, strata are mapped like the generator, unmapped rows are counted not served', () => {
    const r = crun(`${ATL}
      console.log(JSON.stringify({ v: idx.get('nea_vital_atlas_chd_death_rate_35_64').get('county|31055|all|2010'), aian: idx.get('nea_vital_atlas_chd_death_rate_35_64').get('county|31055|aian|2010').value, hidden: idx.get('nea_vital_atlas_chd_death_rate_35_64').get('county|31055|black|2011').value, skipped: idx.skipped, stroke: idx.has('nea_vital_atlas_stroke_death_rate_65plus') }))`);
    expect(r.v.value).toBe(43.3); expect(r.v.ciPublished).toBe(true);
    expect(r.aian).toBe(70.4); expect(r.hidden).toBeNull();
    expect(r.skipped).toEqual({ race: 1, year_not_single: 1, not_ne_county: 1 });
    expect(r.stroke).toBe(false);
  });
  test('planted error: a rate off by 0.1 is a MISMATCH; a hidden cell the origin also hides is NULL_CONFIRMED; the unserved interval is counted', () => {
    const r = crun(`${ATL}
      const sv = (race, value) => ({ gid: '31055', race, meas: 'rate_per_100k', value, s: value === null ? 2 : 0, why: value === null ? 'low_n' : null, moe: null, src: 'geo_indicators_health_vital_deaths_atlas_cvd_county_2010_2014.json' });
      const detail = {};
      K.verifyIndexed({ served: [{ id: 'nea_vital_atlas_chd_death_rate_35_64', level: 'county', year: '2010', rows: [sv('all', 43.3), sv('all', 43.4)] }, { id: 'nea_vital_atlas_chd_death_rate_35_64', level: 'county', year: '2011', rows: [sv('black', null)] }], lookup: look, rec, detail });
      console.log(JSON.stringify({ s: out.map((o) => o.status), sub: out.map((o) => o.sub), detail }))`);
    expect(r.s).toEqual(['MATCH', 'MISMATCH', 'NULL_CONFIRMED']);
    expect(r.detail.nea_vital_atlas_chd_death_rate_35_64.origin_ci_not_served).toBe(2);
  });
});

describe('EPHT modeled air quality (independent aggregates)', () => {
  const AIRF = `const raw = new Map([
      ['air|county|pm|agg', [{ year: '2001', countyfips: '055', s: '300', n: '30' }, { year: '2001', countyfips: '999', s: '5', n: '1' }, { year: '2002', countyfips: '055', s: '0', n: '0' }]],
      ['air|county|pm|over', [{ year: '2001', countyfips: '055', d: '3' }]],
    ]);
    const refs = { counties: new Set(['31055']), tracts: new Set() };
    const idx = AIR.buildAirIndex(raw, refs);
    const look = AIR.airLookup(idx, new Map([['air|county|pm|agg', 'ok'], ['air|county|pm|over', 'ok']]));`;
  test('mean = sum / count, days = rows over the standard, a county-year with no exceedance has 0 days, ids outside the crosswalk and empty years are dropped', () => {
    const r = crun(`${AIRF}
      console.log(JSON.stringify({ mean: idx.get('nea_env_pm25_annual_mean').get('county|31055|2001').value, days: idx.get('nea_env_pm25_days_over_35').get('county|31055|2001').value, n: [...idx.get('nea_env_pm25_annual_mean').keys()] }))`);
    expect(r).toEqual({ mean: 10, days: 3, n: ['county|31055|2001'] });
  });
  test('planted error: a mean off in the 4th decimal and a day count off by one are flagged; the exact cells pass', () => {
    const r = crun(`${AIRF}
      const sv = (value) => ({ gid: '31055', race: 'all', meas: '', value, s: 0, why: null, moe: null, src: 'geo_indicators_environment_cdc_air_county.json' });
      for (const [id, v] of [['nea_env_pm25_annual_mean', 10], ['nea_env_pm25_annual_mean', 10.0003], ['nea_env_pm25_days_over_35', 3], ['nea_env_pm25_days_over_35', 4]]) K.verifyIndexed({ served: [{ id, level: 'county', year: '2001', rows: [sv(v)] }], lookup: look, rec, meta: new Map([[id, { decimals: 1 }]]) });
      console.log(JSON.stringify(out.map((o) => [o.status, o.sub])))`);
    expect(r[0][0]).toBe('TRANSFORM_EXPLAINED'); expect(r[1][0]).toBe('MISMATCH');
    expect(r[2][0]).toBe('TRANSFORM_EXPLAINED'); expect(r[3][0]).toBe('MISMATCH');
  });
});

describe('MIOV', () => {
  const MI = `const refs = { counties: new Set(['31055']), tracts: new Set(['31055000100']) };
    const raw = new Map([
      ['miov|state', [{ intent: 'Drug_OD', period: '2020', rate: '13.8', count_sup: '250', rate_m: '0' }, { intent: 'Drug_OD', period: 'TTM', rate: '1', count_sup: '1' }]],
      ['miov|county', [{ intent: 'FA_Suicide', geoid: '31055', period: '2021', rate: '9.1', count_sup: '1-9', rate_m: '1', rate_m_ci: '5.0 - 12.0' }, { intent: 'FA_Suicide', geoid: '31055', period: '2022', rate: '-999', count_sup: '1-9', rate_m: '0' }, { intent: 'Drug_OD', geoid: '31999', period: '2020', rate: '1', count_sup: '5' }]],
      ['miov|tract', [{ intent: 'All_Homicide', geoid: 'NE-0001', period: '2023', name: '31055000100, 31055000200', rate: '4.4', count_sup: '30' }]],
    ]);
    const idx = MIOV.buildMiovIndex(raw, refs);
    const look = MIOV.miovLookup(idx, new Map([['miov|state', 'ok'], ['miov|county', 'ok'], ['miov|tract', 'ok']]));`;
  test('unstable rates and 1-9 counts are null; modeled cells keep the credible interval; only member tracts of the crosswalk are served; TTM is skipped', () => {
    const r = crun(`${MI}
      console.log(JSON.stringify({ rate: idx.get('nea_vital_miov_drug_overdose_death_rate').get('state|31|2020').value, cnt: idx.get('nea_vital_miov_drug_overdose_deaths').get('state|31|2020').value, ttm: idx.get('nea_vital_miov_drug_overdose_death_rate').has('state|31|TTM'),
        modeled: idx.get('nea_vital_miov_firearm_suicide_death_rate').get('county|31055|2021'), unstable: idx.get('nea_vital_miov_firearm_suicide_death_rate').get('county|31055|2022').value, low: idx.get('nea_vital_miov_firearm_suicide_deaths').get('county|31055|2021').value,
        tract: [...idx.get('nea_vital_miov_homicide_tract_group_death_rate').keys()], skipped: idx.skipped }))`);
    expect(r.rate).toBe(13.8); expect(r.cnt).toBe(250); expect(r.ttm).toBe(false);
    expect(r.modeled).toMatchObject({ value: 9.1, ciLo: 5, ciHi: 12, modeled: true });
    expect(r.unstable).toBeNull(); expect(r.low).toBeNull();
    expect(r.tract).toEqual(['tract|31055000100|2023']); expect(r.skipped).toEqual({ county_not_in_crosswalk: 1, member_tract_not_in_crosswalk: 1 });
  });
  test('planted error: a state count off by one and a rate off by 0.1 are flagged', () => {
    const r = crun(`${MI}
      const sv = (gid, value) => ({ gid, race: 'all', meas: 'rate_per_100k', value, s: 0, why: null, moe: null, src: 'x.json' });
      for (const [id, v] of [['nea_vital_miov_drug_overdose_deaths', 250], ['nea_vital_miov_drug_overdose_deaths', 251], ['nea_vital_miov_drug_overdose_death_rate', 13.8], ['nea_vital_miov_drug_overdose_death_rate', 13.9]]) K.verifyIndexed({ served: [{ id, level: 'state', year: '2020', rows: [sv('31', v)] }], lookup: look, rec, meta: new Map([[id, { decimals: 1 }]]) });
      console.log(JSON.stringify(out.map((o) => o.status)))`);
    expect(r).toEqual(['MATCH', 'MISMATCH', 'MATCH', 'MISMATCH']);
  });
});

describe('CMS data-api (Medicare enrollment, geographic variation, marketplace, opioid prescribing)', () => {
  const CM = `${GEO}
    const raw = new Map([
      ['mme', [
        { BENE_FIPS_CD: '31', YEAR: '2023', TOT_BENES: '350,000', ORGNL_MDCR_BENES: '200,000', MA_AND_OTH_BENES: '150,000', DSBLD_TOT_BENES: '40,000', DUAL_TOT_BENES: '30,000', FULL_DUAL_TOT_BENES: '20,000', WHITE_TOT_BENES: '300,000', BLACK_TOT_BENES: '*', API_TOT_BENES: '2,000', HSPNC_TOT_BENES: '5,000', NATIND_TOT_BENES: '1,000', OTHR_TOT_BENES: '500' },
        { BENE_FIPS_CD: '31055', YEAR: '2023', TOT_BENES: '*', ORGNL_MDCR_BENES: '*', MA_AND_OTH_BENES: '*' },
        { BENE_FIPS_CD: '31999', YEAR: '2023', TOT_BENES: '10' },
        { BENE_FIPS_CD: '31055000', YEAR: '2023', TOT_BENES: '10' },
      ]],
      ['gv', [
        { BENE_AGE_LVL: 'All', BENE_GEO_LVL: 'State', BENE_GEO_CD: '31', YEAR: '2023', ACUTE_HOSP_READMSN_PCT: '0.1512', TOT_MDCR_PYMT_PC: '11500.25', BENE_AVG_AGE: '71.2' },
        { BENE_AGE_LVL: '<65', BENE_GEO_LVL: 'State', BENE_GEO_CD: '31', BENE_GEO_DESC: 'NE', YEAR: '2023', BENE_RACE_WHT_PCT: '0.8', BENE_RACE_BLACK_PCT: '0.05', BENE_RACE_HSPNC_PCT: '0.08', BENE_RACE_OTHR_PCT: '0.02', BENE_DUAL_PCT: '0.3' },
      ]],
      ['exch', [{ State: 'NE', Year: '2024', Effectuated_Enr: '100,000', APTC_Enr: '90,000', Avg_Prm_Aft_APTC: '120.5' }]],
      ['opi|State', [{ Geo_Lvl: 'State', Geo_Cd: '31', Year: '2020', Tot_Clms: '1,000,000', Opioid_Prscrbng_Rate: '4.2', LA_Opioid_Prscrbng_Rate: '*' }]],
      ['opi|ZIP68', [{ Geo_Lvl: 'ZIP', Geo_Cd: '68102', Year: '2020', Tot_Clms: '5,000', Opioid_Prscrbng_Rate: '3.1', LA_Opioid_Prscrbng_Rate: '2' }, { Geo_Lvl: 'ZIP', Geo_Cd: '68999', Year: '2020', Tot_Clms: '5', Opioid_Prscrbng_Rate: '3.1', LA_Opioid_Prscrbng_Rate: '2' }]],
    ]);
    const idx = CMS.buildCmsIndex(raw, geo);
    const status = new Map([...raw.keys()].map((k) => [k, 'ok']));
    const look = CMS.cmsLookup(idx, status);
    const sv = (gid, value, race = 'all') => ({ gid, race, meas: '', value, s: value === null ? 2 : 0, why: value === null ? 'cms_masked_lt11' : null, moe: null, src: 'x.json' });`;
  test('CMS text numbers: commas, markers and the suppress list', () => {
    const r = crun(`console.log(JSON.stringify([CMS.parseNum('1,234'), CMS.parseNum(' 224 '), CMS.parseNum('*'), CMS.parseNum('DS'), CMS.parseNum('10.0%'), CMS.parseNum('$1.5'), CMS.parseNum(''), CMS.parseNum(null), CMS.parseNum('abc')]))`);
    expect(r).toEqual([[1234, null], [224, null], [null, '*'], [null, 'DS'], [10, null], [1.5, null], [null, null], [null, null], [null, 'abc']]);
  });
  test('the index follows pull_medicare.py: shares are 100 x numerator / TOT_BENES, a masked denominator is a masked share, counties outside the crosswalk and 8-digit codes are dropped', () => {
    const r = crun(`${CM}
      const g = (s, k) => idx.get(s).get(k);
      console.log(JSON.stringify({ tot: g('nea_medicare_beneficiaries_count', 'state|31|2023|all').value, share: g('nea_medicare_advantage_share_pct', 'state|31|2023|all').value, maskedShare: g('nea_medicare_advantage_share_pct', 'county|31055|2023|all').value, black: g('nea_medicare_beneficiaries_race_count', 'state|31|2023|black'), raceShare: g('nea_medicare_beneficiaries_race_share_pct', 'state|31|2023|black').value, skipped: idx.skipped,
        dd: g('dd.medicare.disabled_beneficiary_share', 'state|31|2023|all').value, gvPct: g('nea_medicare_gv_readmission_pct', 'state|31|2023|all').value, u65: g('dd.medicare.under65_race_share', 'state|31|2023|white').value, ex: g('nea_hi_marketplace_aptc_share_pct', 'state|31|2024|all').value, zips: [...idx.get('nea_mcd_total_rx_claims').keys()] }))`);
    expect(r.tot).toBe(350000); expect(r.share).toBeCloseTo((150000 / 350000) * 100, 10); expect(r.maskedShare).toBeNull();
    expect(r.black.value).toBeNull(); expect(r.black.marker).toBe('*'); expect(r.raceShare).toBeNull();
    expect(r.skipped).toEqual({ mme_county_not_in_crosswalk: 1 });
    expect(r.dd).toBeCloseTo((40000 / 350000) * 100, 10); expect(r.gvPct).toBeCloseTo(15.12, 10); expect(r.u65).toBeCloseTo(80, 10); expect(r.ex).toBeCloseTo(90, 10);
    expect(r.zips).toEqual(['state|31|2020|all', 'zcta|68102|2020|all']);
  });
  test('planted error: a count off by one, a share off by 0.1 and a masked cell served with a number are flagged', () => {
    const r = crun(`${CM}
      const cases = [['nea_medicare_beneficiaries_count', sv('31', 350000)], ['nea_medicare_beneficiaries_count', sv('31', 350001)], ['nea_medicare_advantage_share_pct', sv('31', 42.8571)], ['nea_medicare_advantage_share_pct', sv('31', 42.9571)], ['nea_medicare_beneficiaries_race_count', sv('31', 123, 'black')], ['nea_medicare_beneficiaries_race_count', sv('31', null, 'black')]];
      for (const [id, row] of cases) K.verifyIndexed({ served: [{ id, level: 'state', year: '2023', rows: [row] }], lookup: look, rec, meta: new Map([[id, { decimals: id.includes('share') ? 4 : 0 }]]) });
      console.log(JSON.stringify(out.map((o) => [o.status, o.sub])))`);
    expect(r.map((x: any) => x[0])).toEqual(['MATCH', 'MISMATCH', 'TRANSFORM_EXPLAINED', 'MISMATCH', 'MISMATCH', 'NULL_CONFIRMED']);
    expect(r[4][1]).toBe('value_without_origin_estimate');
  });
  test('dd.medicare years before 2013 are the CMS PDFs: no API (never a fake check); an unfetched dataset is a cache miss', () => {
    const r = crun(`${CM}
      const miss = CMS.cmsLookup(idx, new Map([['mme', 'missing']]));
      K.verifyIndexed({ served: [{ id: 'dd.medicare.disabled_beneficiaries', level: 'state', year: '2010', rows: [sv('31', 100)] }], lookup: look, rec });
      K.verifyIndexed({ served: [{ id: 'nea_medicare_beneficiaries_count', level: 'state', year: '2023', rows: [sv('31', 350000)] }], lookup: miss, rec });
      console.log(JSON.stringify(unv))`);
    expect(r.map((u: any) => u.reason)).toEqual(['no_api', 'cache_miss_offline']);
  });
});

describe('Economic Census and BDS by firm age, size and sector (business-ext)', () => {
  const BXF = `${GEO}
    const geo2 = { ...geo, bridge: new Map([['3128000', { city_id: 'City:Omaha', name: 'Omaha' }]]) };
    const raw = { ecn: new Map([
      ['2022|state', [{ NAME: 'Nebraska', ESTAB: '1000', EMP: '20000', PAYANN: '1000000', RCPTOT: '0', NAICS2022: '23', state: '31' }, { NAME: 'Nebraska', ESTAB: '5', EMP: '100', PAYANN: '5', RCPTOT: '9', NAICS2022: '99', state: '31' }]],
      ['2022|place', [{ NAME: 'Omaha city, Nebraska', ESTAB: '300', EMP: '3000', PAYANN: '777', RCPTOT: '888', NAICS2022: '23', 'economic place': '3128000' }, { NAME: 'Balance of Douglas County', ESTAB: '1', EMP: '1', PAYANN: '1', RCPTOT: '1', NAICS2022: '23', 'economic place': '3100001' }]],
      ['2012|county', [{ GEO_TTL: 'Douglas County, Nebraska', ESTAB: '10', EMP: '100', PAYANN: '50', RCPTOT: '60', NAICS2012: '72', county: '055' }]],
    ]), bds: new Map([['firm_age', [{ YEAR: '2015', FIRM: '100', EMP: '1000', NET_JOB_CREATION: '-5', FAGE: '10', FAGE_LABEL: ' 0 ' }, { YEAR: '2015', FIRM: '900', EMP: '9000', NET_JOB_CREATION: '5', FAGE: '001', FAGE_LABEL: 'Total' }, { YEAR: '2005', FIRM: '1', EMP: '1', NET_JOB_CREATION: '1', FAGE: '10', FAGE_LABEL: ' 0 ' }]]]) };
    const idx = BX.buildExtIndex(raw, geo2);`;
  test('payroll and sales are x1000, an API 0 is a withheld cell (null), place rows go through the bridge, Balance-of rows and codes outside the sector list are dropped, BDS totals and years before 2010 are skipped', () => {
    const r = crun(`${BXF}
      const g = (s, k) => idx.get(s).get(k);
      console.log(JSON.stringify({ pay: g('econdev_ecn_annual_payroll_by_sector', 'state|31|2022|Construction'), sales: g('econdev_ecn_sales_by_sector', 'state|31|2022|Construction'), place: g('econdev_ecn_establishments_by_sector', 'place|City:Omaha|2022|Construction').value, placeKeys: [...idx.get('econdev_ecn_establishments_by_sector').keys()], county: g('econdev_ecn_employment_by_sector', 'county|31055|2012|Accommodation and food services').value,
        age: [...idx.get('econdev_bds_firms_by_firm_age').keys()], net: g('econdev_bds_net_job_creation_by_firm_age', 'state|31|2015|0').value, skipped: idx.skipped }))`);
    expect(r.pay).toMatchObject({ value: 1000000000, transform: 'unit_x1000' }); expect(r.sales).toMatchObject({ value: null, apiZero: true });
    expect(r.place).toBe(300); expect(r.placeKeys).toEqual(['state|31|2022|Construction', 'place|City:Omaha|2022|Construction', 'county|31055|2012|Accommodation and food services']);
    expect(r.county).toBe(100); expect(r.age).toEqual(['state|31|2015|0']); expect(r.net).toBe(-5); expect(r.skipped).toEqual({ code_not_in_site_sector_list: 1 });
  });
  test('request URLs carry no credential and use the vintage variable names (GEO_TTL in 2012, economic place in 2022)', () => {
    const r = crun(`console.log(JSON.stringify([BX.ecnUrl(2012, 'county'), BX.ecnUrl(2022, 'place'), BX.bdsDimUrl('firm_size')]))`);
    expect(r[0]).toContain('get=GEO_TTL,ESTAB,EMP,PAYANN,RCPTOT,NAICS2012'); expect(r[1]).toContain('for=economic%20place:*'); expect(r[2]).toContain('EMPSZFI,EMPSZFI_LABEL');
    for (const u of r) expect(u).not.toMatch(/key=|token/i);
  });
  test('planted error: a payroll off by $10, a count off by one and a value served for a withheld cell are flagged', () => {
    const r = crun(`${BXF}
      const look = (id, level, year, row) => { const e = idx.get(id)?.get(level + '|' + row.gid + '|' + year + '|' + row.meas); return e ? { found: e.value !== null, value: e.value, transform: e.transform || null, directlyPublished: !e.transform, request: e.request } : { found: false, value: null, request: 'none' }; };
      const sv = (gid, meas, value) => ({ gid, race: 'all', meas, value, s: value === null ? 2 : 0, why: null, moe: null });
      const cases = [['econdev_ecn_annual_payroll_by_sector', 'state', '31', 'Construction', 1000000000], ['econdev_ecn_annual_payroll_by_sector', 'state', '31', 'Construction', 1000000010], ['econdev_ecn_establishments_by_sector', 'place', 'City:Omaha', 'Construction', 301], ['econdev_ecn_sales_by_sector', 'state', '31', 'Construction', 5], ['econdev_ecn_sales_by_sector', 'state', '31', 'Construction', null]];
      for (const [id, level, gid, meas, v] of cases) K.verifyIndexed({ served: [{ id, level, year: '2022', rows: [sv(gid, meas, v)] }], lookup: look, rec, meta: new Map([[id, { decimals: 0 }]]) });
      console.log(JSON.stringify(out.map((o) => o.status)))`);
    expect(r).toEqual(['TRANSFORM_EXPLAINED', 'MISMATCH', 'MISMATCH', 'MISMATCH', 'NULL_CONFIRMED']);
  });
});

describe('rate limit (HTTP 429): stop, never retry', () => {
  test('a 429 blocks the host for the rest of the run, is never retried and never cached', () => {
    const os = require('node:os'); const fs = require('node:fs'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w2a-429-'));
    try {
      const r = run('', `import http from 'node:http'; import { cachedGet, setOffline, stats } from ${JSON.stringify(libUrl('cache.mjs'))};
        let hits = 0; const srv = http.createServer((q, res) => { hits++; res.statusCode = 429; res.end('slow down'); });
        await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)); const port = srv.address().port;
        setOffline(false);
        const a = await cachedGet({ source: 'w2a429', vintage: 'x', url: 'http://127.0.0.1:' + port + '/a', gapMs: 1 });
        const b = await cachedGet({ source: 'w2a429', vintage: 'x', url: 'http://127.0.0.1:' + port + '/b', gapMs: 1 });
        srv.close(); console.log(JSON.stringify({ a: a.status, http: a.http, b: b.status, hits, retries: stats.retries, blocked: stats.blocked }));`, { SOURCE_VERIFY_OFFLINE: '0', SOURCE_VERIFY_CACHE: dir, SOURCE_VERIFY_SCRATCH: dir });
      expect(r).toEqual({ a: 'blocked', http: 429, b: 'blocked', hits: 1, retries: 0, blocked: 2 });
      expect(fs.existsSync(path.join(dir, 'w2a429'))).toBe(false);   // nothing cached for a rate limit
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('FBI Crime Data Explorer, state arrests', () => {
  const FB = `const R = (w, b, a, u = 0, extra = {}) => ({ 'Arrestee Race': { White: w, 'Black or African American': b, 'American Indian or Alaska Native': a, Unknown: u, ...extra } });
    const raw = new Map([
      ['all|2022', [R(100, 50, 5, 2, { Asian: 3, 'Native Hawaiian or Other Pacific Islander': 0 })]],
      ['all|2012', [R(80, 40, 4, 1, { 'Asian, Native Hawaiian, or Other Pacific Islander': 6 })]],
      ['off|11|2019', [R(1, 2, 0)]], ['off|12|2019', [R(1, 0, 0)]], ['off|11|2022', [R(3, 1, 0)]], ['off|12|2022', [R(1, 1, 0)]],
      ['off|60|2019', [R(70, 30, 3)]], ['off|90|2019', [R(20, 10, 1)]],
      ['off|60|2022', [R(60, 30, 3)]], ['off|90|2022', [R(20, 10, 1)]],
      ['all|2019', [{ 'Offense Category': { Burglary: 103, 'Motor Vehicle Theft': 31 } }]],
    ]);
    const idx = FBI.buildFbiIndex(raw);
    const status = new Map([...raw.keys()].map((k) => [k, 'ok']));
    const look = FBI.fbiLookup(idx, status);
    const sv = (race, value, ex = null) => ({ gid: '31', race, meas: '', value, s: value === null ? 2 : 0, why: value === null ? 'agency_not_reporting' : null, moe: null, src: 'x.json', ex });`;
  test('race totals: the combined Asian / NHPI category counts in "all" only, Unknown is its own group', () => {
    const r = crun(`${FB}
      console.log(JSON.stringify({ t: FBI.raceTotals(raw.get('all|2012')[0]['Arrestee Race']), all22: idx.get('nea_cj_fbi_arrests_count').get('state|31|2022|all').value, asian12: idx.get('nea_cj_fbi_arrests_count').has('state|31|2012|asian'), asian22: idx.get('nea_cj_fbi_arrests_count').get('state|31|2022|asian').value, unk: idx.get('nea_cj_fbi_arrests_count').get('state|31|2022|unknown').value }))`);
    expect(r.t).toMatchObject({ white: 80, black: 40, aian: 4, unknown: 1, asian_nhpi_combined: 6, all: 131 });
    expect(r.all22).toBe(160); expect(r.asian12).toBe(false); expect(r.asian22).toBe(3); expect(r.unk).toBe(2);
  });
  test('offense groups sum their ids; burglary and motor vehicle theft ids are told apart by the 2019 category totals', () => {
    const r = crun(`${FB}
      console.log(JSON.stringify({ homicide: idx.get('nea_cj_fbi_arrests_homicide_count').get('state|31|2019|all').value, burg: idx.get('nea_cj_fbi_arrests_burglary_count').get('state|31|2019|white').value, mvt: idx.get('nea_cj_fbi_arrests_motor_vehicle_theft_count').get('state|31|2019|white').value, ids: [idx.burglary_id, idx.mvt_id], gap: idx.get('nea_cj_fbi_arrests_homicide_count').get('state|31|2022|all').omahaGap }))`);
    expect(r).toEqual({ homicide: 4, burg: 70, mvt: 20, ids: [60, 90], gap: true });
  });
  test('planted error: a count off by one is flagged; a rate is checked against the served denominator; Omaha-gap cells hidden by the generator are a reproduced rule', () => {
    const r = crun(`${FB}
      const cases = [['nea_cj_fbi_arrests_homicide_count', '2019', sv('all', 4)], ['nea_cj_fbi_arrests_homicide_count', '2019', sv('all', 5)], ['nea_cj_fbi_arrests_homicide_rate_per100k', '2019', sv('white', 2 / 1000 * 1e5, { numerator: 2, denominator: 1000 })], ['nea_cj_fbi_arrests_homicide_rate_per100k', '2019', sv('white', 250.5, { numerator: 2, denominator: 1000 })], ['nea_cj_fbi_arrests_homicide_count', '2022', sv('all', null)], ['nea_cj_fbi_arrests_homicide_rate_per100k', '2019', sv('white', 200, null)]];
      for (const [id, year, row] of cases) K.verifyIndexed({ served: [{ id, level: 'state', year, rows: [row] }], lookup: look, rec, meta: new Map([[id, { decimals: 1 }]]) });
      console.log(JSON.stringify({ s: out.map((o) => [o.status, o.sub]), unv }))`);
    expect(r.s.map((x: any) => x[0])).toEqual(['MATCH', 'MISMATCH', 'TRANSFORM_EXPLAINED', 'MISMATCH', 'SUPPRESSED_BY_POLICY']);
    expect(r.s[4][1]).toBe('rule_reproduced');
    expect(r.unv.map((u: any) => u.reason)).toEqual(['no_origin_rule_for_cell']);   // a rate row without the population on it cannot be re-derived: never faked
  });
  test('the key is a header, never part of the request URL', () => {
    const r = crun(`console.log(JSON.stringify([FBI.allUrl(2022), FBI.offUrl(11, 2022)]))`);
    for (const u of r) expect(u).not.toMatch(/key=|api_key|token/i);
    expect(r[0]).toBe('https://api.usa.gov/crime/fbi/cde/arrest/state/NE/all?type=totals&from=01-2022&to=12-2022');
  });
});

describe('NCHS heart disease and stroke mortality (35+)', () => {
  const CV = `const raw = new Map([['cvd|48mw-5apu', [
      { stratification1: 'Overall', stratification2: 'Overall', geographiclevel: 'State', locationid: '31', data_value: '250.44' },
      { stratification1: 'Overall', stratification2: 'Black', geographiclevel: 'County', locationid: '31055', data_value: '390.1' },
      { stratification1: 'Female', stratification2: 'Black', geographiclevel: 'County', locationid: '31055', data_value: '', data_value_footnote: 'Insufficient data' },
      { stratification1: 'Overall', stratification2: 'Asian and Pacific Islander', geographiclevel: 'County', locationid: '31055', data_value: '10' },
      { stratification1: 'Overall', stratification2: 'White', geographiclevel: 'County', locationid: '31999', data_value: '10' },
    ]]]);
    const idx = CVD.buildCvdIndex(raw, new Set(['31055']));
    const look = CVD.cvdLookup(idx, new Map([['cvd|48mw-5apu', 'ok']]));
    const sv = (gid, race, value) => ({ gid, race, meas: 'rate_per_100k', value, s: value === null ? 2 : 0, why: value === null ? 'low_n' : null, moe: null, src: 'x.json' });`;
  test('sex strata are separate ids, the period is the dataset label, unmapped races and counties outside the crosswalk are counted, not served', () => {
    const r = crun(`${CV}
      console.log(JSON.stringify({ ids: [...idx.keys()], skipped: idx.skipped, st: idx.get('health.heart_disease_mortality').get('state|31|2014-2016|all').value }))`);
    expect(r.ids.sort()).toEqual(['health.heart_disease_mortality', 'health.heart_disease_mortality_female']);
    expect(r.skipped).toEqual({ race: 1, county_not_in_crosswalk: 1 }); expect(r.st).toBe(250.44);
  });
  test('planted error: a rate off by 0.1 is flagged, a hidden cell the origin also hides is NULL_CONFIRMED', () => {
    const r = crun(`${CV}
      const cases = [['health.heart_disease_mortality', 'county', '31055', 'black', 390.1], ['health.heart_disease_mortality', 'county', '31055', 'black', 390.2], ['health.heart_disease_mortality_female', 'county', '31055', 'black', null], ['health.heart_disease_mortality', 'state', '31', 'all', 250.4]];
      for (const [id, level, gid, race, v] of cases) K.verifyIndexed({ served: [{ id, level, year: '2014-2016', rows: [sv(gid, race, v)] }], lookup: look, rec, meta: new Map([[id, { decimals: 1 }]]) });
      console.log(JSON.stringify(out.map((o) => o.status)))`);
    expect(r).toEqual(['MATCH', 'MISMATCH', 'NULL_CONFIRMED', 'MATCH']);
  });
});
