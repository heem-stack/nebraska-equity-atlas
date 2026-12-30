// source-verify / lib / backends / cdc2-soda-legacy.mjs   (Wave 3B)
// Legacy fold series that have no generator in the repo but name a CDC Socrata origin:
//   cdc_mort_<cause>[_aadr]   NCHS "Leading Causes of Death: United States" (bi63-dtpu), Nebraska 1999-2017: deaths and age-adjusted death rate by cause (file geo_indicators_fold_health.json).
//                             The mapping is by cause_name, a direct published value (MATCH).
//   cdc_brfss_<x>, nea_health_brfss_<topic>[__<question>]   BRFSS Prevalence Data (dttw-5yxu), Nebraska by race. The legacy rows carry the question (cdc_brfss: a slug of the question text as
//                             the measure; nea_health_brfss: the topic and a question prefix in the id, the response as the measure) but no generator documents the rule, so the check is
//                             "the served value is a value the origin publishes for the same year, race, topic and question" (TRANSFORM_EXPLAINED value_among_published_responses_of_question):
//                             weaker than a generator port and reported as such; a value no published response of the question reproduces is a MISMATCH.
// brfss.ever_told_* (all served hidden) are not claimed: nothing maps them to an origin row.
import { sodaFamily, fnum, vdNum, idxPut, entryKey, slugify } from './cdc2-soda-core.mjs';
import { BRFSS_DS } from './cdc2-soda-brfss.mjs';

export const MORT_DS = 'bi63-dtpu';
const CAUSE = { 'All causes': 'all_causes', "Alzheimer's disease": "alzheimer's_disease", CLRD: 'clrd', Cancer: 'cancer', Diabetes: 'diabetes', 'Heart disease': 'heart_disease', 'Influenza and Pneumonia': 'influenza_and_pneumonia', 'Kidney Disease': 'kidney_disease', Stroke: 'stroke', Suicide: 'suicide', 'Unintentional injuries': 'unintentional_injuries' };
const CAUSE_LC = new Map(Object.entries(CAUSE).map(([k, v]) => [k.toLowerCase(), v]));   // the origin spells 'Kidney disease' / 'Influenza and pneumonia'; the served ids use one spelling
const MORT_IDS = new Set(Object.values(CAUSE).flatMap((s) => [`cdc_mort_${s}`, `cdc_mort_${s}_aadr`]));
export const isMortId = (id) => MORT_IDS.has(id);

export function buildMortIndex(raw) {
  const idx = new Map();
  for (const x of raw.get('mort') ?? []) {
    const s = CAUSE_LC.get(String(x.cause_name ?? '').toLowerCase()) ?? null; if (!s) continue; const y = Number(x.year);
    const d = vdNum(x.deaths); const a = vdNum(x.aadr); const req = `data.cdc.gov/resource/${MORT_DS}.json Nebraska year=${y} cause_name=${x.cause_name}`;
    idxPut(idx, `cdc_mort_${s}`, entryKey('state', '31', y, 'all'), { level: 'state', value: d, request: req + ' deaths' });
    idxPut(idx, `cdc_mort_${s}_aadr`, entryKey('state', '31', y, 'all'), { level: 'state', value: a, request: req + ' aadr' });
  }
  return idx;
}
export const MORT_FAMILY = sodaFamily({ name: 'mort', claims: isMortId, requests: [{ key: 'mort', dataset: MORT_DS, where: "state='Nebraska'", levels: ['state'], label: 'NCHS Leading Causes of Death, Nebraska' }], build: buildMortIndex });

// ---------------------------------------------------------------- BRFSS legacy fold
const RACE = { Overall: 'all', 'White, non-Hispanic': 'white', 'Black, non-Hispanic': 'black', Hispanic: 'hispanic', 'Asian, non-Hispanic': 'asian', 'American Indian or Alaskan Native, non-Hispanic': 'aian', 'Native Hawaiian or other Pacific Islander, non-Hispanic': 'nhpi', 'Multiracial, non-Hispanic': 'multiracial', 'Other, non-Hispanic': 'other' };
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const CB_TOPIC = { cancer: ['Other Cancer', 'Skin Cancer'], cardiovascular: ['Cardiovascular Disease'], physical_inactivity: ['Exercise'], smoking: ['Current Smoker Status'], disability: ['Disability status'], high_cholesterol: ['Cholesterol High'], hypertension: ['High Blood Pressure'], kidney_disease: ['Kidney'], health_care_cost: ['Health Care Cost'], internet: ['Internet'] };
export const isFoldBrfssId = (id) => /^cdc_brfss_/.test(id) || /^nea_health_brfss_/.test(id);

/** id -> { topics: Set of normalised topic keys | null, q: normalised question prefix | null, legacyMeasure: bool } */
export function foldSpec(id) {
  if (/^cdc_brfss_/.test(id)) { const x = id.slice('cdc_brfss_'.length); const alias = CB_TOPIC[x]; return { topicNorms: (alias ?? [x]).map(norm), q: null, byQuestionMeas: true }; }
  const rest = id.slice('nea_health_brfss_'.length); const [t, ...qs] = rest.split('__'); return { topicNorms: [norm(t)], q: qs.length ? norm(qs.join('__')) : null, byQuestionMeas: false };
}
const topicMatches = (topic, norms) => { const n = norm(topic); return norms.some((t) => n === t || n.startsWith(t) || t.startsWith(n)); };

export function buildFoldIndex(raw) {
  const by = new Map(); const idx = new Map();
  for (const x of raw.get('brfss') ?? []) {
    const race = Object.hasOwn(RACE, x.break_out) ? RACE[x.break_out] : null; if (!race) continue;
    const k = `${Number(x.year)}|${race}`; (by.get(k) ?? by.set(k, []).get(k)).push({ topic: x.topic, qn: norm(x.question), qslug: slugify(x.question), response: x.response, value: fnum(x.data_value), req: `year=${x.year} ${x.topic} | ${String(x.question).slice(0, 60)} | ${x.response} | ${x.break_out}` });
  }
  idx.set('__fold__', by); return idx;
}
const BASIS_NOTE = 'value_among_published_responses_of_question';
export function foldLookup(idx, status) {
  const by = idx.get('__fold__'); const specs = new Map();
  return (id, level, year, row) => {
    if (level !== 'state') return null;
    const st = status.get('brfss'); if (st === undefined) return null; if (st === 'missing') return { cacheMiss: true }; if (st === 'blocked') return { unverifiable: 'source_blocked' }; if (st !== 'ok') return { unverifiable: 'origin_not_published' };
    const spec = specs.get(id) ?? specs.set(id, foldSpec(id)).get(id);
    const rows = (by.get(`${Number(year)}|${row.race}`) ?? []).filter((c) => topicMatches(c.topic, spec.topicNorms) && (spec.byQuestionMeas ? (!row.meas || c.qslug.startsWith(String(row.meas).replace(/^question_/, ''))) : (!spec.q || c.qn.startsWith(spec.q)) && (!row.meas || c.response === row.meas)));
    const vals = rows.filter((c) => c.value !== null);
    if (!vals.length) return { found: false, value: null, request: `${id} state 31 ${year} ${row.race} meas=${row.meas ?? ''}: no published value for the topic and question`, diag: 'value_without_origin_row' };
    const hit = typeof row.value === 'number' ? vals.find((c) => Math.abs(c.value - row.value) <= 1e-9) : null;
    const pick = hit ?? vals[0];
    return { found: true, value: pick.value, transform: BASIS_NOTE, directlyPublished: false, request: `data.cdc.gov/resource/${BRFSS_DS}.json NE ${pick.req}${vals.length > 1 ? ` (${vals.length} candidate responses)` : ''}`, diag: 'legacy_fold_value_not_among_published_responses' };
  };
}
const foldBase = sodaFamily({ name: 'brfss-fold', claims: isFoldBrfssId, requests: [{ key: 'brfss', dataset: BRFSS_DS, where: "locationabbr='NE'", order: 'year,topicid,questionid,responseid,breakoutid', levels: ['state'], label: 'BRFSS Prevalence Data, Nebraska' }], build: buildFoldIndex });
export const FOLD_FAMILY = { ...foldBase, lookup: foldLookup };

export const LEGACY_FAMILIES = [MORT_FAMILY, FOLD_FAMILY];
export function legacyRecipe(id, e) {
  const mort = isMortId(id);
  return {
    source: { system: 'cdc-socrata', api: mort ? `data.cdc.gov/resource/${MORT_DS}.json` : `data.cdc.gov/resource/${BRFSS_DS}.json`, dataset: mort ? 'NCHS Leading Causes of Death: United States (1999-2017), Nebraska' : 'CDC BRFSS Prevalence Data, Nebraska' },
    request: { template: mort ? "https://data.cdc.gov/resource/bi63-dtpu.json?$where=state='Nebraska'&$order=:id&$limit=50000&$offset={page}" : "https://data.cdc.gov/resource/dttw-5yxu.json?$where=locationabbr='NE'&$order=year,topicid,questionid,responseid,breakoutid&$limit=50000&$offset={page}", note: 'SODA is keyless' },
    vintage: { rule: mort ? 'served year = the year of the record (1999-2017)' : 'served year = the BRFSS survey year of the record' },
    geography: { levels: ['state'] },
    selection: mort ? { cause_name: 'by series id', field: /_aadr$/.test(id) ? 'aadr' : 'deaths' } : { topic: 'by series id (legacy mapping, no generator in the repo)', rule: 'served value equals a published response value of the same year, race, topic and question' },
    transform: { id: 'published_value', formula: mort ? 'deaths / aadr as published' : 'data_value as published; the legacy fold file has no generator, so the response and question are recovered by matching' },
    rounding: { decimals: Number.isInteger(e?.decimals) ? e.decimals : 0, tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' },
    precision: { basis: 'published_margin_or_none', fields: [], note: 'no margin is served for the legacy fold rows' },
    generator: ['(none: legacy fold file geo_indicators_fold_health.json)'],
  };
}
