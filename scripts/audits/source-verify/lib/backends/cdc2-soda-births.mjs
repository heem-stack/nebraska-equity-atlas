// source-verify / lib / backends / cdc2-soda-births.mjs   (Wave 3B)
// NCHS / CDC natality series for Nebraska on data.cdc.gov (generator scripts/data-pull/vital_births/pull_nchs_births.py) and PRAMStat 2010 / 2011 (pull_prams.py):
//   3h58-x6cd  teen birth rate 15-19 by county (model based, 95% interval)       nea_births_nchs_teen_birth_rate_county_modeled
//   y268-sna3  teen births and rate by state, three age bands                    nea_births_nchs_teen_birth_rate_state_<band>, nea_births_nchs_teen_births_state_<band>
//   ga7k-kycn  low birthweight live births, state                                nea_births_nchs_lbw_pct_state
//   pjb2-jvdr  infant mortality by race of mother, state, 3-year pooled           nea_births_nchs_infant_death_rate_state_race   (year = the window's last year)
//   m4es-3af4  low birthweight by race, Health United States 2011, window 2008-2010 nea_births_nchs_lbw_pct_state_race_pooled
//   nqmd-cajs  county breastfeeding initiation (a value shown as >=90 is top-coded, served hidden) nea_births_cdc_breastfeeding_initiation_pct
//   xvu4-xjdb / ese6-rqpq  PRAMStat 2010 / 2011, Nebraska, by maternal race        nea_births_prams_<indicator>
// Census PEP births (nea_births_pep_*), WONDER natality and County Health Rankings births are other origins and are not claimed here.
import { geoRefs } from './cdc-core.mjs';
import { sodaFamily, fnum, halfWidth, idxPut, entryKey } from './cdc2-soda-core.mjs';

const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const BANDS = { '15-19 years': '15_19', '15-17 years': '15_17', '18-19 years': '18_19' };
const INFANT = { Total: 'all', 'All races, Hispanic origin': 'hispanic', 'American Indian and Alaska Native': 'aian', 'Asian or Pacific Islander': 'asian', 'Black, non-Hispanic': 'black', 'White, non-Hispanic': 'white' };
const LBWR = { 'All races': 'all', 'American Indian or Alaska Native': 'aian', 'Hispanic or Latina': 'hispanic', 'Black or African American': 'black', 'Asian or Pacific Islander': 'asian', White: 'white' };
const PRAMS_DS = { 2010: 'xvu4-xjdb', 2011: 'ese6-rqpq' };
const PRAMS_RACE = { 'White, non-Hispanic': 'white', 'Black, non-Hispanic': 'black', Hispanic: 'hispanic', 'Other non-Hispanic': 'other' };
export const PRAMS_TARGETS = [   // [question substring, response, id suffix]
  ['Indicator of Late (After First Trimester) or No Entry Into Prenatal Care', 'YES', 'late_or_no_prenatal_care_pct'],
  ['Indicator of no prenatal care', 'YES', 'no_prenatal_care_pct'],
  ['Adequacy of Prenatal Care (Kessner index)', 'INADEQUATE PNC', 'inadequate_prenatal_care_pct'],
  ['Adequacy of Prenatal Care (Kessner index)', 'ADEQUATE PNC', 'adequate_prenatal_care_pct'],
  ['classified as low birth weight (LBW)', 'LBW (<=2500g)', 'lbw_pct'],
  ['Did you ever breastfeed or pump breast milk', 'YES', 'ever_breastfed_pct'],
  ['still breastfeeding 4 weeks after delivery', 'YES', 'breastfeeding_4_weeks_pct'],
];
export const NCHS_BIRTH_IDS = new Set([
  'nea_births_nchs_teen_birth_rate_county_modeled', 'nea_births_nchs_lbw_pct_state', 'nea_births_nchs_lbw_pct_state_race_pooled', 'nea_births_nchs_infant_death_rate_state_race', 'nea_births_cdc_breastfeeding_initiation_pct',
  ...Object.values(BANDS).flatMap((b) => [`nea_births_nchs_teen_birth_rate_state_${b}`, `nea_births_nchs_teen_births_state_${b}`]),
]);
export const PRAMS_IDS = new Set(PRAMS_TARGETS.map((t) => `nea_births_prams_${t[2]}`));
export const isBirthsId = (id) => NCHS_BIRTH_IDS.has(id) || PRAMS_IDS.has(id);

export function buildBirthsIndex(raw) {
  const idx = new Map(); const req = (ds, x) => `data.cdc.gov/resource/${ds}.json ${x}`;
  // teen birth rate by county (model based)
  for (const x of raw.get('teen_county') ?? []) {
    const fips = String(x.combined_fips_code ?? '').padStart(5, '0'); const v = fnum(x.birth_rate); if (v === null) continue;
    const lo = fnum(x.lower_confidence_limit); const hi = fnum(x.upper_confidence_limit); const moe = halfWidth(lo, hi, 3);
    idxPut(idx, 'nea_births_nchs_teen_birth_rate_county_modeled', entryKey('county', fips, Number(x.year), 'all'), { level: 'county', value: v, moe, ci: moe !== null, request: req('3h58-x6cd', `county ${fips} year=${x.year}`) });
  }
  // teen births, state
  for (const x of raw.get('teen_state') ?? []) {
    const b = own(BANDS, x.age_years); if (!b) continue; const yr = Number(x.year);
    const rate = fnum(x.state_rate); const births = fnum(x.state_births); const r = req('y268-sna3', `Nebraska year=${yr} age_years=${x.age_years}`);
    if (rate !== null) idxPut(idx, `nea_births_nchs_teen_birth_rate_state_${b}`, entryKey('state', '31', yr, 'all'), { level: 'state', value: rate, request: r });
    if (births !== null) idxPut(idx, `nea_births_nchs_teen_births_state_${b}`, entryKey('state', '31', yr, 'all'), { level: 'state', value: births, request: r });
  }
  // low birth weight, state
  for (const x of raw.get('lbw_state') ?? []) { const v = fnum(x.estimate); if (v === null) continue; idxPut(idx, 'nea_births_nchs_lbw_pct_state', entryKey('state', '31', Number(x.time_period), 'all'), { level: 'state', value: v, request: req('ga7k-kycn', `state_fips=31 time_period=${x.time_period}`) }); }
  // infant mortality, state, 3-year pooled (year = last year of the window; a missing estimate is a suppressed row)
  for (const x of raw.get('infant_state') ?? []) {
    const race = own(INFANT, x.subtopic); if (!race) continue; const end = Number(String(x.time_period).split('-')[1]); const v = fnum(x.estimate);
    idxPut(idx, 'nea_births_nchs_infant_death_rate_state_race', entryKey('state', '31', end, race), { level: 'state', value: v, request: req('pjb2-jvdr', `state_fips=31 time_period=${x.time_period} subtopic=${x.subtopic}`) });
  }
  // low birth weight by race, Health United States 2011, window 2008-2010
  for (const x of raw.get('lbw_race') ?? []) {
    const race = own(LBWR, x.race_ethnicity); if (!race) continue; const v = fnum(x._2008_2010); if (v === null) continue;
    idxPut(idx, 'nea_births_nchs_lbw_pct_state_race_pooled', entryKey('state', '31', 2010, race), { level: 'state', value: v, request: req('m4es-3af4', `Nebraska race_ethnicity=${x.race_ethnicity} _2008_2010`) });
  }
  // county breastfeeding initiation: a top-coded value (">=90") is hidden
  for (const x of raw.get('breastfeeding') ?? []) {
    const fips = String(x.locationid ?? '').padStart(5, '0'); const txt = String(x.data_value ?? '').trim(); const v = txt.startsWith('>=') ? null : fnum(txt);
    idxPut(idx, 'nea_births_cdc_breastfeeding_initiation_pct', entryKey('county', fips, Number(x.yearend), 'all'), { level: 'county', value: v, request: req('nqmd-cajs', `county ${fips} yearstart=${x.yearstart} yearend=${x.yearend}${txt.startsWith('>=') ? ' (top-coded ' + txt + ')' : ''}`) });
  }
  // PRAMStat 2010 / 2011
  for (const yr of [2010, 2011]) {
    const rows = raw.get(`prams|${yr}`) ?? [];
    for (const [sub, resp, suffix] of PRAMS_TARGETS) {
      const hit = rows.filter((x) => String(x.question ?? '').toLowerCase().includes(sub.toLowerCase()));
      if (new Set(hit.map((x) => x.question)).size !== 1) { (idx.skipped ??= {})[`prams_${yr}_${suffix}_questions_${new Set(hit.map((x) => x.question)).size}`] = 1; continue; }
      const groups = new Map();
      for (const x of hit) if (x.break_out_category === 'None' || Object.hasOwn(PRAMS_RACE, x.break_out)) { const k = x.break_out_category === 'None' ? 'all' : x.break_out; (groups.get(k) ?? groups.set(k, new Map()).get(k)).set(x.response, x); }
      for (const [k, byResp] of groups) {
        const x = byResp.get(resp); const v = fnum(x?.data_value); if (!x || v === null) continue;
        const moe = halfWidth(fnum(x.low_confidence_limit), fnum(x.high_confidence_limit), 3);
        idxPut(idx, `nea_births_prams_${suffix}`, entryKey('state', '31', yr, k === 'all' ? 'all' : PRAMS_RACE[k]), { level: 'state', value: v, moe, ci: moe !== null, request: req(PRAMS_DS[yr], `NE ${yr} ${k} ${resp}`) });
      }
    }
  }
  return idx;
}

const wh = (dataset) => ({ dataset });
const requests = [
  { key: 'teen_county', ...wh('3h58-x6cd'), where: "state='Nebraska'", levels: ['county'], label: 'NCHS teen birth rates by county', ids: (id) => id === 'nea_births_nchs_teen_birth_rate_county_modeled' },
  { key: 'teen_state', ...wh('y268-sna3'), where: "state='Nebraska'", levels: ['state'], label: 'NCHS teen births state trends', ids: (id) => /^nea_births_nchs_teen_birth/.test(id) && /_state_/.test(id) },
  { key: 'lbw_state', ...wh('ga7k-kycn'), where: "state_fips='31'", levels: ['state'], label: 'NCHS DQS low birthweight state', ids: (id) => id === 'nea_births_nchs_lbw_pct_state' },
  { key: 'infant_state', ...wh('pjb2-jvdr'), where: "state_fips='31'", levels: ['state'], label: 'NCHS DQS infant mortality by race, state', ids: (id) => id === 'nea_births_nchs_infant_death_rate_state_race' },
  { key: 'lbw_race', ...wh('m4es-3af4'), where: "state='Nebraska'", levels: ['state'], label: 'Health United States low birthweight by race', ids: (id) => id === 'nea_births_nchs_lbw_pct_state_race_pooled' },
  { key: 'breastfeeding', ...wh('nqmd-cajs'), where: "stateabbr='NE'", levels: ['county'], label: 'DNPAO county breastfeeding initiation', ids: (id) => id === 'nea_births_cdc_breastfeeding_initiation_pct' },
  ...[2010, 2011].map((yr) => ({ key: `prams|${yr}`, ...wh(PRAMS_DS[yr]), where: "locationabbr='NE' and break_out_category in ('Maternal Race/Ethnicity','None')", levels: ['state'], label: `PRAMStat ${yr}`, ids: (id) => PRAMS_IDS.has(id) })),
];
export const BIRTHS_FAMILY = sodaFamily({ name: 'births', claims: isBirthsId, requests, build: buildBirthsIndex });

export function birthsRecipe(id, e) {
  const prams = PRAMS_IDS.has(id);
  const ds = prams ? 'xvu4-xjdb (2010), ese6-rqpq (2011)' : /breastfeeding/.test(id) ? 'nqmd-cajs' : /teen_birth_rate_county/.test(id) ? '3h58-x6cd' : /teen_birth/.test(id) ? 'y268-sna3' : /infant/.test(id) ? 'pjb2-jvdr' : /lbw_pct_state_race/.test(id) ? 'm4es-3af4' : 'ga7k-kycn';
  return {
    source: { system: 'cdc-socrata', api: 'data.cdc.gov/resource/<dataset>.json', dataset: ds },
    request: { template: "https://data.cdc.gov/resource/{dataset}.json?$where={state|stateabbr|state_fips|locationabbr filter for Nebraska}&$order=:id&$limit=50000&$offset={page}", note: 'SODA is keyless; one request per dataset (PRAMStat: one per survey year)' },
    vintage: { rule: prams ? 'served year = the PRAMS survey year (2010, 2011)' : /infant/.test(id) ? 'served year = the last year of the 3-year pooled window' : 'served year = the data year of the record (breastfeeding: the last year of the period)' },
    geography: { levels: /county|breastfeeding/.test(id) ? ['county'] : ['state'] },
    selection: prams ? { question: 'PRAMStat question text matched by substring, one response (see lib/backends/cdc2-soda-births.mjs PRAMS_TARGETS)', break_out: 'Maternal Race/Ethnicity or None (all)' } : { dataset: ds },
    transform: { id: 'published_value', formula: /breastfeeding/.test(id) ? 'data_value as published; a value shown as ">=90" is top-coded and served hidden' : 'the published value as published' },
    rounding: { decimals: Number.isInteger(e?.decimals) ? e.decimals : 0, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: /county_modeled|prams/.test(id) ? 'published_confidence_interval' : 'published_margin_or_none', fields: /county_modeled|prams/.test(id) ? ['moe'] : [], note: 'moe = half the published 95% interval where the origin publishes one' },
    generator: [prams ? 'scripts/data-pull/vital_births/pull_prams.py' : 'scripts/data-pull/vital_births/pull_nchs_births.py'],
  };
}
export { geoRefs };
