// source-verify / lib / backends / cdc2-soda-deaths.mjs   (Wave 3B)
// NCHS / NVSS vital statistics on data.cdc.gov (generators scripts/data-pull/vital_deaths/pull_life_expectancy.py, pull_overdose.py, pull_cdi_mortality.py, pull_cause_counts.py):
//   USALEEP 5h56-n989 (tract life expectancy 2010-2015 and the state row), NCHS state life tables a5a8-jsrq / ncvk-7amm / ss2j-8ajj / it4f-frdc (2018-2021, Total / Male / Female)
//   VSRR provisional overdose xkb8-kh2a (state, December = calendar year) and gb4e-yj24 (county), NCHS drug poisoning rpvx-m2md (county, modeled) and jx6g-fdh6 / xbxb-epbu (state, final)
//   CDI hksd-2xuw (mortality questions, state, race and sex strata), NCHS weekly deaths 3yf8-kanr / muzy-jte6 (annual sums of weekly counts), COVID-19 pj7m-y5uh (state by race) and kn79-hsxy (county pooled)
// A count or rate the origin withholds is a null origin cell (the generators write those as suppressed rows); the id, year and strata rules of each pull script are ported.
import { geoRefs } from './cdc-core.mjs';
import { sodaFamily, vdNum, fnum, idxPut, entryKey } from './cdc2-soda-core.mjs';

const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const MONTH12 = 'December';
export const DRUG = {
  'Number of Drug Overdose Deaths': 'all_drugs', 'Opioids (T40.0-T40.4,T40.6)': 'opioids', 'Synthetic opioids, excl. methadone (T40.4)': 'synthetic_opioids', 'Natural & semi-synthetic opioids (T40.2)': 'natural_semisynthetic_opioids',
  'Natural, semi-synthetic, & synthetic opioids, incl. methadone (T40.2-T40.4)': 'prescription_and_synthetic_opioids', 'Natural & semi-synthetic opioids, incl. methadone (T40.2, T40.3)': 'natural_semisynthetic_methadone',
  'Heroin (T40.1)': 'heroin', 'Methadone (T40.3)': 'methadone', 'Cocaine (T40.5)': 'cocaine', 'Psychostimulants with abuse potential (T43.6)': 'psychostimulants',
};
export const CDI_Q = [   // question -> slug
  ['Chronic liver disease mortality among all people, underlying cause', 'chronic_liver_disease'], ['Asthma mortality among all people, underlying cause', 'asthma'],
  ['Cerebrovascular disease (stroke) mortality among all people, underlying cause', 'stroke'], ['Coronary heart disease mortality among all people, underlying cause', 'coronary_heart_disease'],
  ['Diseases of the heart mortality among all people, underlying cause', 'heart_disease'], ['Chronic obstructive pulmonary disease mortality among adults aged 45 years and older, underlying cause', 'copd_underlying_45plus'],
  ['Chronic obstructive pulmonary disease mortality among adults aged 45 years and older, underlying or contributing cause', 'copd_any_45plus'],
  ['Diabetes mortality among all people, underlying or contributing cause', 'diabetes'], ['Diabetic ketoacidosis mortality among all people, underlying or contributing cause', 'diabetic_ketoacidosis'],
];
const CDI_MAP = new Map(CDI_Q);
const CDI_RACE = { Overall: 'all', 'White, non-Hispanic': 'white', 'Black, non-Hispanic': 'black', Hispanic: 'hispanic', 'American Indian or Alaska Native, non-Hispanic': 'aian', 'Asian, non-Hispanic': 'asian', 'Native Hawaiian or Other Pacific Islander, non-Hispanic': 'nhpi', 'Multiracial, non-Hispanic': 'multiracial' };
const CAUSES = [['all_causes', 'allcause', 'all_cause'], ['cancer', 'malignant_neoplasms_c00_c97', 'malignant_neoplasms_c00_c97'], ['heart_disease', 'diseases_of_heart_i00_i09', 'diseases_of_heart_i00_i09'], ['clrd', 'chronic_lower_respiratory', 'chronic_lower_respiratory']];
const COVID_RACE = { non_hispanic_white: 'white', non_hispanic_black_african_american: 'black', non_hispanic_american_indian_alaska_native: 'aian', non_hispanic_more_than_one_race: 'multiracial', hispanic_latino_total: 'hispanic' };
const LE_STATE_DS = [['a5a8-jsrq', 2018], ['ncvk-7amm', 2019], ['ss2j-8ajj', 2020], ['it4f-frdc', 2021]];

const CDI_IDS = (() => { const s = new Set(); for (const [, slug] of CDI_Q) { s.add(`nea_vital_cdi_${slug}_death_rate`); s.add(`nea_vital_cdi_${slug}_death_rate_male`); s.add(`nea_vital_cdi_${slug}_death_rate_female`); s.add(`nea_vital_cdi_${slug}_deaths`); } return s; })();
export const DEATHS_IDS = new Set([
  'nea_vital_usaleep_life_expectancy_tract', 'nea_vital_usaleep_life_expectancy_state',
  'nea_vital_nchs_life_expectancy_state', 'nea_vital_nchs_life_expectancy_state_male', 'nea_vital_nchs_life_expectancy_state_female',
  'nea_vital_nchs_drug_poisoning_death_rate_county', 'nea_vital_nchs_drug_poisoning_death_rate_state', 'nea_vital_nchs_drug_poisoning_deaths_state',
  ...CAUSES.map((c) => `nea_vital_nchs_weekly_deaths_${c[0]}_state`),
  ...Object.values(DRUG).map((s) => `nea_vital_vsrr_overdose_deaths_${s}`), 'nea_vital_vsrr_overdose_deaths_county',
  ...CDI_IDS, 'nea_vital_covid19_deaths_race_state', 'nea_vital_covid19_deaths_race_state_pooled', 'nea_vital_covid19_deaths_county_pooled', 'nea_vital_all_deaths_county_pooled_2020_2023',
]);
export const isDeathsId = (id) => DEATHS_IDS.has(id);
const tractCode = (n) => String(Math.round(Number(n) * 100)).padStart(6, '0');
const R = (ds, x) => `data.cdc.gov/resource/${ds}.json ${x}`;

export function buildDeathsIndex(raw) {
  const idx = new Map(); const skipped = {}; const geo = geoRefs();
  const nameToFips = new Map([...geo.counties].map(([id, name]) => [name, id]));
  // ---- USALEEP: tract rows (county name + tract number -> 11-digit id) and the state row
  for (const x of raw.get('usaleep') ?? []) {
    if (x.full_ct_num === undefined || x.full_ct_num === null || x.full_ct_num === '') { idxPut(idx, 'nea_vital_usaleep_life_expectancy_state', entryKey('state', '31', '2010-2015', 'all'), { level: 'state', value: vdNum(x.le), request: R('5h56-n989', 'state row') }); continue; }
    const cf = nameToFips.get(x.county_name); if (!cf) { skipped.usaleep_county_name = (skipped.usaleep_county_name || 0) + 1; continue; }
    const gid = cf + tractCode(x.full_ct_num); if (!geo.tracts.has(gid)) { skipped.usaleep_tract_not_in_crosswalk = (skipped.usaleep_tract_not_in_crosswalk || 0) + 1; continue; }
    idxPut(idx, 'nea_vital_usaleep_life_expectancy_tract', entryKey('tract', gid, '2010-2015', 'all'), { level: 'tract', value: vdNum(x.le), request: R('5h56-n989', `county_name=${x.county_name} full_ct_num=${x.full_ct_num}`) });
  }
  // ---- NCHS state life tables (Total / Male / Female)
  for (const [ds, yr] of LE_STATE_DS) for (const x of raw.get(`le|${ds}`) ?? []) {
    const sx = own({ Total: '', Male: '_male', Female: '_female' }, x.sex); if (sx === undefined) continue;
    idxPut(idx, `nea_vital_nchs_life_expectancy_state${sx}`, entryKey('state', '31', yr, 'all'), { level: 'state', value: vdNum(x.le ?? x.leb) , request: R(ds, `Nebraska sex=${x.sex}`) });
  }
  // ---- VSRR state (December 12-month-ending), county (December), model-based county rate, final state
  for (const x of raw.get('vsrr_state') ?? []) {
    const slug = own(DRUG, x.indicator); if (!slug || x.month !== MONTH12) continue; const dv = vdNum(x.data_value);
    idxPut(idx, `nea_vital_vsrr_overdose_deaths_${slug}`, entryKey('state', '31', Number(x.year), 'all'), { level: 'state', value: dv === null ? null : Math.trunc(dv), request: R('xkb8-kh2a', `NE ${x.year} December ${x.indicator}`) });
  }
  for (const x of raw.get('vsrr_county') ?? []) {
    const gid = String(x.fips ?? '').padStart(5, '0'); if (!geo.counties.has(gid)) { skipped.vsrr_county_not_in_crosswalk = (skipped.vsrr_county_not_in_crosswalk || 0) + 1; continue; } const dv = vdNum(x.provisional_drug_overdose);
    idxPut(idx, 'nea_vital_vsrr_overdose_deaths_county', entryKey('county', gid, Number(x.year), 'all'), { level: 'county', value: dv === null ? null : Math.trunc(dv), request: R('gb4e-yj24', `county ${gid} ${x.year} December`) });
  }
  for (const x of raw.get('dp_county') ?? []) {
    const gid = x.fips; if (!geo.counties.has(gid)) continue; const rate = vdNum(x.model_based_death_rate);
    idxPut(idx, 'nea_vital_nchs_drug_poisoning_death_rate_county', entryKey('county', gid, Number(x.year), 'all'), { level: 'county', value: rate === null ? null : Number(rate.toFixed(6)), request: R('rpvx-m2md', `county ${gid} ${x.year}`) });
  }
  const got = new Map();
  for (const ds of ['jx6g-fdh6', 'xbxb-epbu']) for (const x of raw.get(`dp_state|${ds}`) ?? []) {
    const sex = x.sex; const age = x.age ?? x.age_group; const race = x.race_hispanic_origin ?? x.race_and_hispanic_origin;
    if (sex !== 'Both Sexes' || age !== 'All Ages' || race !== 'All Races-All Origins') continue;
    got.set(Number(x.year), [x, ds]);                                          // a later dataset wins a year (the generator overwrites)
  }
  for (const [y, [x, ds]] of got) {
    const aa = vdNum(x.age_adjusted_rate); const d = vdNum(x.deaths);
    idxPut(idx, 'nea_vital_nchs_drug_poisoning_death_rate_state', entryKey('state', '31', y, 'all'), { level: 'state', value: aa, request: R(ds, `Nebraska ${y} Both Sexes All Ages All Races-All Origins age_adjusted_rate`) });
    idxPut(idx, 'nea_vital_nchs_drug_poisoning_deaths_state', entryKey('state', '31', y, 'all'), { level: 'state', value: d === null ? null : Math.trunc(Math.round(d)), request: R(ds, `Nebraska ${y} Both Sexes All Ages All Races-All Origins deaths`) });
  }
  // ---- CDI mortality (state): age-adjusted rate (race and sex strata) and number of deaths (race strata)
  for (const x of raw.get('cdi') ?? []) {
    const slug = CDI_MAP.get(x.question); if (!slug) continue;
    const vt = own({ 'Age-adjusted Rate': 'rate', Number: 'count' }, x.datavaluetype); if (!vt) continue;
    const cat = x.stratificationcategory1; const st = x.stratification1; let sfx = ''; let race;
    if (cat === 'Sex') { sfx = own({ Male: '_male', Female: '_female' }, st); if (sfx === undefined) continue; race = 'all'; if (vt === 'count') continue; }
    else { race = own(CDI_RACE, st); if (!race) continue; }
    const y0 = Number(x.yearstart); const y1 = Number(x.yearend); const year = y0 === y1 ? y0 : `${y0}-${y1}`;
    const iid = vt === 'rate' ? `nea_vital_cdi_${slug}_death_rate${sfx}` : `nea_vital_cdi_${slug}_deaths`;
    const dv = vdNum(x.datavalue);
    idxPut(idx, iid, entryKey('state', '31', year, race), { level: 'state', value: dv === null ? null : (vt === 'count' ? Math.round(dv) : dv), request: R('hksd-2xuw', `NE ${year} ${x.question} ${x.datavaluetype} ${cat}=${st}`) });
  }
  // ---- annual sums of the weekly counts (complete MMWR years 52+ weeks, before 2023), null when any week is suppressed
  const weeks = new Map();
  for (const ds of ['3yf8-kanr', 'muzy-jte6']) { const pick2 = ds === '3yf8-kanr'; for (const x of raw.get(`weekly|${ds}`) ?? []) {
    const y = Number(x.mmwryear);
    for (const [slug, c1, c2] of CAUSES) { const k = `${slug}|${y}`; (weeks.get(k) ?? weeks.set(k, []).get(k)).push(vdNum(x[pick2 ? c1 : c2])); }
  } }
  for (const [k, vals] of weeks) {
    const [slug, ys] = k.split('|'); const y = Number(ys); if (y >= 2023 || vals.length < 52) continue;
    idxPut(idx, `nea_vital_nchs_weekly_deaths_${slug}_state`, entryKey('state', '31', y, 'all'), { level: 'state', value: vals.some((a) => a === null) ? null : Math.trunc(vals.reduce((a, b) => a + b, 0)), request: R('3yf8-kanr|muzy-jte6', `jurisdiction_of_occurrence=Nebraska mmwryear=${y} ${slug} sum of ${vals.length} weeks`) });
  }
  // ---- COVID-19 by race (state), county pooled COVID-19 and all-cause deaths
  for (const x of raw.get('covid_race') ?? []) {
    const grp = x.group; const yr = x.year; let iid; let year;
    if (grp === 'By Year' && yr !== '2023') { iid = 'nea_vital_covid19_deaths_race_state'; year = Number(yr); } else if (grp === 'By Total') { iid = 'nea_vital_covid19_deaths_race_state_pooled'; year = '2020-2023'; } else continue;
    for (const [col, race] of Object.entries(COVID_RACE)) { const v = vdNum(x[col]); idxPut(idx, iid, entryKey('state', '31', year, race), { level: 'state', value: v === null ? null : Math.trunc(v), request: R('pj7m-y5uh', `Nebraska group=${grp} year=${yr} ${col}`) }); }
  }
  for (const x of raw.get('covid_county') ?? []) {
    const gid = String(x.county_fips_code ?? '').padStart(5, '0'); if (!geo.counties.has(gid)) continue;
    for (const [iid, col] of [['nea_vital_covid19_deaths_county_pooled', 'covid_death'], ['nea_vital_all_deaths_county_pooled_2020_2023', 'total_death']]) { const v = vdNum(x[col]); idxPut(idx, iid, entryKey('county', gid, '2020-2023', 'all'), { level: 'county', value: v === null ? null : Math.trunc(v), request: R('kn79-hsxy', `county ${gid} ${col}`) }); }
  }
  idx.skipped = skipped;
  return idx;
}

const q = (key, dataset, where, levels, label, ids, select) => ({ key, dataset, where, levels, label, ids, select });
const isLeState = (id) => /^nea_vital_nchs_life_expectancy_state/.test(id);
const requests = [
  q('usaleep', '5h56-n989', "state_name='Nebraska'", ['state', 'tract'], 'USALEEP 2010-2015', (id) => /^nea_vital_usaleep_/.test(id)),
  ...LE_STATE_DS.map(([ds, yr]) => q(`le|${ds}`, ds, ds === 'it4f-frdc' ? "area='Nebraska'" : "state='Nebraska'", ['state'], `NCHS state life table ${yr}`, isLeState)),
  q('vsrr_state', 'xkb8-kh2a', "state='NE'", ['state'], 'VSRR provisional overdose, state', (id) => /^nea_vital_vsrr_overdose_deaths_(?!county)/.test(id)),
  q('vsrr_county', 'gb4e-yj24', "st_abbrev='NE' AND month='12'", ['county'], 'VSRR provisional overdose, county', (id) => id === 'nea_vital_vsrr_overdose_deaths_county'),
  q('dp_county', 'rpvx-m2md', "fipsstate='31'", ['county'], 'NCHS drug poisoning mortality by county (model)', (id) => id === 'nea_vital_nchs_drug_poisoning_death_rate_county'),
  ...['jx6g-fdh6', 'xbxb-epbu'].map((ds) => q(`dp_state|${ds}`, ds, "state='Nebraska'", ['state'], `NCHS drug poisoning mortality by state ${ds}`, (id) => /^nea_vital_nchs_drug_poisoning_(death_rate|deaths)_state$/.test(id))),
  q('cdi', 'hksd-2xuw', "locationabbr='NE' AND (question like '%mortality%') AND stratificationcategory1 in ('Overall','Race/Ethnicity','Sex')", ['state'], 'Chronic Disease Indicators mortality', (id) => /^nea_vital_cdi_/.test(id),
    'yearstart,yearend,question,datavaluetype,datavalue,datavalueunit,lowconfidencelimit,highconfidencelimit,stratificationcategory1,stratification1,datavaluefootnote,datavaluefootnotesymbol'),
  ...['3yf8-kanr', 'muzy-jte6'].map((ds) => q(`weekly|${ds}`, ds, "jurisdiction_of_occurrence='Nebraska'", ['state'], `NCHS weekly deaths ${ds}`, (id) => /^nea_vital_nchs_weekly_deaths_/.test(id))),
  q('covid_race', 'pj7m-y5uh', "state='Nebraska' AND indicator='Count of COVID-19 deaths'", ['state'], 'COVID-19 deaths by race, state', (id) => /^nea_vital_covid19_deaths_race_state/.test(id)),
  q('covid_county', 'kn79-hsxy', "state_name='NE'", ['county'], 'COVID-19 and all-cause deaths, county pooled', (id) => /^nea_vital_(covid19_deaths_county_pooled|all_deaths_county_pooled)/.test(id)),
];
export const DEATHS_FAMILY = sodaFamily({ name: 'deaths', claims: isDeathsId, requests, build: buildDeathsIndex });

export function deathsRecipe(id, e) {
  const g = /usaleep|life_expectancy/.test(id) ? 'pull_life_expectancy.py' : /vsrr|drug_poisoning/.test(id) ? 'pull_overdose.py' : /cdi/.test(id) ? 'pull_cdi_mortality.py' : 'pull_cause_counts.py';
  const ds = /usaleep/.test(id) ? '5h56-n989' : /life_expectancy/.test(id) ? 'a5a8-jsrq, ncvk-7amm, ss2j-8ajj, it4f-frdc' : /vsrr_overdose_deaths_county/.test(id) ? 'gb4e-yj24' : /vsrr/.test(id) ? 'xkb8-kh2a' : /drug_poisoning.*county/.test(id) ? 'rpvx-m2md' : /drug_poisoning/.test(id) ? 'jx6g-fdh6, xbxb-epbu' : /cdi/.test(id) ? 'hksd-2xuw' : /weekly/.test(id) ? '3yf8-kanr, muzy-jte6' : /race_state/.test(id) ? 'pj7m-y5uh' : 'kn79-hsxy';
  const levels = /tract/.test(id) ? ['tract'] : /county/.test(id) ? ['county'] : ['state'];
  const count = /deaths|count/.test(id) && !/death_rate/.test(id);
  return {
    source: { system: 'cdc-socrata', api: 'data.cdc.gov/resource/<dataset>.json', dataset: ds },
    request: { template: 'https://data.cdc.gov/resource/{dataset}.json?$where={Nebraska filter}&$order=:id&$limit=50000&$offset={page}', note: 'SODA is keyless; one request per dataset' },
    vintage: { rule: /weekly/.test(id) ? 'served year = the MMWR year; the annual count is the sum of its 52 or 53 weekly counts (null when any week is suppressed; 2023 is partial and not served)' : /usaleep|pooled/.test(id) ? 'served year = the pooled period label (2010-2015, 2020-2023)' : 'served year = the data year of the record (CDI: single year, or the first-last label of a pooled period)' },
    geography: { levels },
    selection: { dataset: ds, filter: 'Nebraska; strata and id rules of ' + g },
    transform: /weekly/.test(id) ? { id: 'sum_of_lines', formula: 'sum of the weekly counts of the MMWR year' } : { id: 'published_value', formula: count ? 'the published count (1-9 suppressed by NCHS: served null)' : 'the published rate / estimate as published' },
    rounding: { decimals: Number.isInteger(e?.decimals) ? e.decimals : 0, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'published_margin_or_none', fields: [], note: 'the origin publishes intervals or standard errors for some of these; the site serves none of them' },
    generator: ['scripts/data-pull/vital_deaths/' + g],
  };
}
