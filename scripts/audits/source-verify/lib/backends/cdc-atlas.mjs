// source-verify / lib / backends / cdc-atlas.mjs   (Wave 2A)
// CDC Interactive Atlas of Heart Disease and Stroke, county death rates 2010-2019, data.cdc.gov Socrata datasets 7b9s-s8ck (heart disease, stroke, CVD, CHD,
// heart failure) and uc9k-vc2j (hypertension-related CVD). Generator: scripts/data-pull/vital_deaths/pull_cvd_county_2010_2019.py (its own query, strata maps
// and "first record of a key wins" rule are reproduced here). The origin publishes a 95% interval (confidence_limit_low / _high) for every estimate; the
// site does NOT serve it for these series (only the value and quality_flag 'modeled_smoothed'), so the interval cannot be compared cell by cell: the run
// records how many origin intervals exist and are not served (detail.origin_ci_not_served). A value the origin withholds is served null + low_n.
import { sodaAll } from './cdc-core.mjs';

export const ATLAS_DATASETS = ['7b9s-s8ck', 'uc9k-vc2j'];
const TOPIC = { 'All heart disease': 'heart_disease', 'All stroke': 'stroke', 'Cardiovascular disease (CVD)': 'cvd', 'Coronary heart disease (CHD)': 'chd', 'Heart failure': 'heart_failure', 'Major Cardiovascular Disease': 'hypertension_related_cvd' };
const AGE = { 'Ages 35-64 years': '35_64', 'Ages 65 years and older': '65plus', 'Ages 65+ years': '65plus' };
const RACE = { Overall: 'all', White: 'white', 'Black (Non-Hispanic)': 'black', Black: 'black', Hispanic: 'hispanic', 'American Indian/Alaska Native': 'aian', 'American Indian and Alaska Native': 'aian' };
const SELECT = 'year,locationid,topic,data_value,data_value_unit,data_value_type,data_value_footnote,confidence_limit_low,confidence_limit_high,stratification1,stratification2';
const WHERE = "locationabbr='NE' AND geographiclevel='County' AND stratification3='Overall' AND year>='2010'";
export const ATLAS_ID_RX = /^nea_vital_atlas_(heart_disease|stroke|cvd|chd|heart_failure|hypertension_related_cvd)_death_rate_(35_64|65plus)$/;
export const isAtlasId = (id) => ATLAS_ID_RX.test(id);

const num = (v) => {   // _vd.num: source text -> float, null for blank / NA / sentinel codes
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (['', 'NA', 'N/A', 'null', 'None', '.', '-', '*', '**', 'Suppressed', 'Unreliable'].includes(s)) return null;
  const f = Number(s.replace(/,/g, ''));
  return Number.isNaN(f) || f <= -999 ? null : f;
};

export const atlasPlan = (levels) => (levels.includes('county') ? ATLAS_DATASETS.map((ds) => ({ key: `atlas|${ds}`, dataset: ds, level: 'county', kind: 'atlas' })) : []);
export const fetchAtlasItem = (item, rec) => sodaAll({ dataset: item.dataset, select: SELECT, where: WHERE, order: ':id', vintage: `atlas-${item.dataset}`, rec, label: `Heart Disease Atlas ${item.dataset}` });

/** index: Map(series -> Map(`county|gid|race|year` -> entry)). counties: Set of Nebraska county geoids (the generator drops anything else). */
export function buildAtlasIndex(raw, counties) {
  const idx = new Map(); const skipped = {};
  for (const ds of ATLAS_DATASETS) for (const x of raw.get(`atlas|${ds}`) ?? []) {
    const t = TOPIC[x.topic]; const a = AGE[x.stratification1]; const rg = RACE[x.stratification2];
    if (!t || !a) { skipped.topic_or_age = (skipped.topic_or_age || 0) + 1; continue; }
    if (rg === undefined) { skipped.race = (skipped.race || 0) + 1; continue; }
    if (!counties.has(x.locationid)) { skipped.not_ne_county = (skipped.not_ne_county || 0) + 1; continue; }
    if (!/^\d+$/.test(String(x.year))) { skipped.year_not_single = (skipped.year_not_single || 0) + 1; continue; }
    const series = `nea_vital_atlas_${t}_death_rate_${a}`;
    const m = idx.get(series) ?? idx.set(series, new Map()).get(series);
    const k = `county|${x.locationid}|${rg}|${Number(x.year)}`;
    if (m.has(k)) continue;   // the generator keeps the first record of a (series, county, race, year)
    const lo = num(x.confidence_limit_low); const hi = num(x.confidence_limit_high);
    m.set(k, { level: 'county', value: num(x.data_value), lo, hi, moe: null, ciPublished: lo !== null && hi !== null, ds, request: `data.cdc.gov/resource/${ds}.json topic=${x.topic} ${x.stratification1} ${x.stratification2}` });
  }
  idx.skipped = skipped;
  return idx;
}

export function atlasLookup(idx, status) {
  return (id, level, year, row) => {
    if (level !== 'county') return null;
    const bad = ATLAS_DATASETS.map((ds) => status.get(`atlas|${ds}`) ?? 'not_run').filter((s) => s !== 'ok');
    if (bad.includes('missing')) return { cacheMiss: true };
    if (bad.includes('blocked')) return { unverifiable: 'source_blocked' };
    if (bad.length) return { unverifiable: bad.includes('nf') ? 'origin_not_published' : 'not_run_in_scope' };
    const e = idx.get(id)?.get(`county|${row.gid}|${row.race}|${year}`);
    if (!e) return { found: false, value: null, request: `${id} county ${row.gid} ${row.race} ${year}: no record in 7b9s-s8ck / uc9k-vc2j`, diag: 'value_without_origin_row' };
    e.seen = true;
    return { found: e.value !== null, value: e.value, moe: null, request: `${e.request} locationid=${row.gid} year=${year}`, originCi: e.ciPublished, note: `dataset ${e.ds}` };
  };
}
