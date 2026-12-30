// source-verify / lib / backends / cdc-places.mjs   (Wave 2A)
// CDC PLACES (Local Data for Better Health) and CDC 500 Cities, data.cdc.gov Socrata. Re-derives every served PLACES cell, exhaustively, from the live
// dataset rows of every release the generators read, applying each generator's own selection rule:
//   health_social_infra/pull_places.py        release 2025, crude prevalence, every measure, county / place / tract / ZCTA          -> files health_places_*
//   cancer/pull_places_cancer.py              releases 2020-2023, crude, CERVICAL / MAMMOUSE / CANCER / COLON_SCREEN, data year < 2022,
//                                             a later release overwrites an earlier one for the same (measure, year, geography)    -> files cancer_places_*
//   disability/pull_places_disability.py      releases 2023, 2024, 2025; crude data years 2021-2022 and age-adjusted every year, the first release wins   -> disability_places_*
//   cancer/pull_500cities_cancer.py           500 Cities releases 2016-2019, city level, crude, a later release wins                -> cancer_500cities_place_2014_2017
//   legacy fold_health.json (no generator)    nine place-level prevalence series: checked against the 2025 release (crude, else age-adjusted) and said so
// Served precision: value rounded to 2 decimals by the generator (registry decimals 1); moe = half the 95% CI x 1.645 / 1.96 (the CI itself is not served,
// so the half-width is what is compared). Hidden cells (no data_value in the API) are served null + api_no_estimate.
import { sodaAll, SOCRATA_SYSTEM, placesGid, geoRefs } from './cdc-core.mjs';
import { cachedGet } from '../cache.mjs';

const CRUDE = 'Crude prevalence'; const AGE = 'Age-adjusted prevalence';
export const LEVELS_P = ['county', 'place', 'zcta', 'tract'];
export const RELEASES = {
  2020: { county: 'dv4u-3x3q', place: 'q8xq-ygsk', tract: '4ai3-zynv', zcta: 'fbbf-hgkc' },
  2021: { county: 'pqpp-u99h', place: 'q8ig-wwk9', tract: '373s-ayzu', zcta: 's85h-9xpy' },
  2022: { county: 'duw2-7jbt', place: 'epbn-9bv3', tract: 'nw2y-v4gm', zcta: 'gd4x-jyhw' },
  2023: { county: 'h3ej-a9ec', place: 'krqc-563j', tract: 'em5e-5hvn', zcta: '9umn-c3jf' },
  2024: { county: 'fu4u-a9bh', place: 'sd8v-uq83', tract: 'ai6z-tcin', zcta: '4r2x-hcfq' },
  2025: { county: 'swc5-untb', place: 'eav7-hnsx', tract: 'cwsq-ngmh', zcta: 'qnzd-25i4' },
};
export const CITIES500 = { 2016: '9z78-nsfp', 2017: 'vurf-k5wr', 2018: 'rja3-32tc', 2019: '6vp6-wxuq' };
const WANT_COLS = ['year', 'locationname', 'locationid', 'measureid', 'data_value_type', 'data_value', 'data_value_unit', 'low_confidence_limit', 'high_confidence_limit'];
const CITY_COLS = ['year', 'cityfips', 'measureid', 'data_value_type', 'data_value', 'low_confidence_limit', 'high_confidence_limit', 'populationcount'];

const CANCER_MEAS = { CERVICAL: 'places_cervical_crude_pct', MAMMOUSE: 'places_mammouse_crude_pct', CANCER: 'places_cancer_nonskin_crude_pct', COLON_SCREEN: 'places_colon_screen_50_75_crude_pct' };
export const DISABILITY_MEAS = ['DISABILITY', 'HEARING', 'VISION', 'COGNITION', 'MOBILITY', 'SELFCARE', 'INDEPLIVE'];
const CITY_MEAS = { CANCER: 'places_cancer_nonskin_crude_pct', MAMMOUSE: 'places_mammouse_crude_pct', COLON_SCREEN: 'places_colon_screen_50_75_crude_pct', PAPTEST: 'places_paptest_crude_pct' };
export const FOLD_PLACES = { asthma_prevalence: 'CASTHMA', cancer_prevalence: 'CANCER', copd_prevalence: 'COPD', coronary_heart_disease_prevalence: 'CHD', current_smoking_prevalence: 'CSMOKING', high_blood_pressure_prevalence: 'BPHIGH', no_leisure_physical_activity: 'LPA', poor_sleep_prevalence: 'SLEEP', stroke_prevalence: 'STROKE' };
export const PLACES_ID_RX = /^places_[a-z0-9_]+_(crude|ageadj)_pct$/;
export const isPlacesId = (id) => PLACES_ID_RX.test(id) || Object.hasOwn(FOLD_PLACES, id);

/** which generator wrote a served row, from its source file name (the shard keeps the file of every row) */
export function ruleOfSrc(file) {
  const src = String(file || '').replace(/^geo_indicators_/, '');
  if (/^health_places_/.test(src)) return 'R1';
  if (/^cancer_places_/.test(src)) return 'R2';
  if (/^disability_places_crude/.test(src)) return 'R3';
  if (/^disability_places_ageadj/.test(src)) return 'R4';
  if (/^cancer_500cities_/.test(src)) return 'R5';
  if (/^fold_health/.test(src)) return 'R0';
  return null;
}

const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
function entryOf(d, rel, ds, request) {
  const v = d.data_value, lo = d.low_confidence_limit, hi = d.high_confidence_limit;
  const hasV = v !== undefined && v !== null && v !== '';
  const ci = hasV && lo !== undefined && lo !== null && lo !== '' && hi !== undefined && hi !== null && hi !== '';
  return { value: hasV ? Number(v) : null, lo: ci ? Number(lo) : null, hi: ci ? Number(hi) : null, moe: ci ? ((Number(hi) - Number(lo)) / 2) * 1.645 / 1.96 : null, rel, ds, request, ciEqual: ci && Number(lo) === Number(hi) };
}

/** the requests a run needs: { key, rel, level, dataset, kind } for every release x level (county / place / tract / ZCTA) and the 500 Cities city datasets */
export function placesPlan(levels) {
  const plan = [];
  for (const [rel, m] of Object.entries(RELEASES)) for (const level of LEVELS_P) if (levels.includes(level)) plan.push({ key: `${rel}|${level}`, rel: Number(rel), level, dataset: m[level], kind: 'places' });
  if (levels.includes('place')) for (const [rel, ds] of Object.entries(CITIES500)) plan.push({ key: `c500|${rel}`, rel: Number(rel), level: 'place', dataset: ds, kind: 'cities' });
  return plan;
}

async function columnsOf(dataset, rec) {
  const url = `https://data.cdc.gov/api/views/${dataset}/columns.json`;
  const r = await cachedGet({ source: 'cdc', vintage: 'meta', url, gapMs: 400 });
  rec?.noteOrigin(SOCRATA_SYSTEM, 'column list', 'meta', r.fetched_at, r.from);
  if (r.status !== 'ok' || !Array.isArray(r.body)) return r.status === 'missing' ? 'missing' : null;
  return new Set(r.body.map((c) => c.fieldName));
}

/** fetch one plan item: the whole Nebraska slice of the dataset (every measure and prevalence type), through the cache */
export async function fetchPlacesItem(item, rec) {
  const cols = await columnsOf(item.dataset, rec);
  if (cols === 'missing') return { status: 'missing', rows: [] };
  const want = item.kind === 'cities' ? CITY_COLS : WANT_COLS;
  const select = cols ? want.filter((c) => cols.has(c)).join(',') : undefined;
  let where;
  if (item.kind === 'cities') where = "stateabbr='NE' AND geographiclevel='City'";
  else if (item.level === 'zcta') where = "(starts_with(locationname,'68') OR starts_with(locationname,'69'))";
  else where = "stateabbr='NE'";
  const r = await sodaAll({ dataset: item.dataset, select, where, order: ':id', vintage: `places-${item.kind === 'cities' ? '500c-' : ''}${item.rel}`, rec, label: `${item.kind === 'cities' ? '500 Cities' : 'PLACES'} ${item.rel} ${item.level}` });
  return r;
}

/**
 * Build the origin index from the raw rows: Map(series id -> Map(`${rule}|${level}|${gid}|${year}` -> entry)). Pure (tests feed it rows).
 * raw: Map(plan key -> rows[]); a missing key means the dataset was not read (a level outside the run).
 */
export function buildPlacesIndex(raw, geo = geoRefs()) {
  const idx = new Map();
  const put = (series, rule, level, gid, year, e, overwrite) => {
    const m = idx.get(series) ?? idx.set(series, new Map()).get(series);
    const k = `${rule}|${level}|${gid}|${year}`;
    if (!overwrite && m.has(k)) return;
    e.level = level;
    m.set(k, e);
  };
  const reqOf = (rel, level, ds) => `data.cdc.gov/resource/${ds}.json PLACES ${rel} release ${level}`;
  for (const level of LEVELS_P) {
    // R1: release 2025, crude, every measure
    for (const d of raw.get(`2025|${level}`) ?? []) {
      if (d.data_value_unit !== '%' || d.data_value_type !== CRUDE) continue;
      const gid = placesGid(level, d, geo); if (!gid) continue;
      put(`places_${String(d.measureid).toLowerCase()}_crude_pct`, 'R1', level, gid, Number(d.year), entryOf(d, 2025, RELEASES[2025][level], reqOf(2025, level, RELEASES[2025][level])), false);
    }
    // R2: releases 2020..2023, crude, four cancer measures, data year < 2022, the later release overwrites
    for (const rel of [2020, 2021, 2022, 2023]) for (const d of raw.get(`${rel}|${level}`) ?? []) {
      const y = Number(d.year);
      if (y >= 2022 || d.data_value_unit !== '%' || d.data_value_type !== CRUDE || !Object.hasOwn(CANCER_MEAS, d.measureid)) continue;
      const gid = placesGid(level, d, geo); if (!gid) continue;
      put(CANCER_MEAS[d.measureid], 'R2', level, gid, y, entryOf(d, rel, RELEASES[rel][level], reqOf(rel, level, RELEASES[rel][level])), true);
    }
    // R3 / R4: disability measures, releases 2023..2025 in order, the first release wins
    for (const rel of [2023, 2024, 2025]) for (const d of raw.get(`${rel}|${level}`) ?? []) {
      if (d.data_value_unit !== '%' || !DISABILITY_MEAS.includes(d.measureid)) continue;
      const gid = placesGid(level, d, geo); if (!gid) continue;
      const y = Number(d.year); const base = `places_${d.measureid.toLowerCase()}`;
      if (d.data_value_type === CRUDE && (y === 2021 || y === 2022)) put(`${base}_crude_pct`, 'R3', level, gid, y, entryOf(d, rel, RELEASES[rel][level], reqOf(rel, level, RELEASES[rel][level])), false);
      else if (d.data_value_type === AGE) put(`${base}_ageadj_pct`, 'R4', level, gid, y, entryOf(d, rel, RELEASES[rel][level], reqOf(rel, level, RELEASES[rel][level])), false);
    }
    // R0: legacy fold series (place level): the 2025 release, crude and age-adjusted candidates
    if (level === 'place') for (const d of raw.get('2025|place') ?? []) {
      if (d.data_value_unit !== '%') continue;
      const ser = Object.entries(FOLD_PLACES).find(([, m]) => m === d.measureid)?.[0]; if (!ser) continue;
      const gid = placesGid(level, d, geo); if (!gid) continue;
      put(ser, d.data_value_type === CRUDE ? 'R0' : 'R0age', level, gid, Number(d.year), entryOf(d, 2025, RELEASES[2025].place, reqOf(2025, 'place', RELEASES[2025].place)), false);
    }
  }
  // R5: 500 Cities, city level, crude, releases 2016..2019, the later release wins
  for (const rel of [2016, 2017, 2018, 2019]) for (const d of raw.get(`c500|${rel}`) ?? []) {
    if (d.data_value_type !== CRUDE || !Object.hasOwn(CITY_MEAS, d.measureid)) continue;
    const b = geo.bridge.get(d.cityfips); if (!b) continue;
    const e = entryOf(d, rel, CITIES500[rel], `data.cdc.gov/resource/${CITIES500[rel]}.json 500 Cities ${rel} release`);
    if (e.ciEqual) { e.moe = null; e.lo = null; e.hi = null; }   // limits equal to the value: no usable interval (generator: ci_not_published)
    put(CITY_MEAS[d.measureid], 'R5', 'place', b.city_id, Number(d.year), e, true);
  }
  return idx;
}

/** plan keys a served row's rule depends on */
const RULE_KEYS = (rule, level) => ({ R1: [`2025|${level}`], R2: [2020, 2021, 2022, 2023].map((r) => `${r}|${level}`), R3: [2023, 2024, 2025].map((r) => `${r}|${level}`), R4: [2023, 2024, 2025].map((r) => `${r}|${level}`), R0: ['2025|place'], R5: [2016, 2017, 2018, 2019].map((r) => `c500|${r}`) }[rule] || []);

/** served-row lookup. status: Map(plan key -> 'ok' | 'missing' | 'nf' | 'blocked' | 'not_run') for every plan item of the run */
export function placesLookup(idx, status) {
  return (id, level, year, row) => {
    const rule = ruleOfSrc(row.src || '');
    if (!rule) return null;
    const keys = RULE_KEYS(rule, level);
    const bad = keys.map((k) => status.get(k) ?? 'not_run').filter((x) => x !== 'ok');
    if (bad.includes('missing')) return { cacheMiss: true };
    if (bad.includes('blocked')) return { unverifiable: 'source_blocked' };
    if (bad.length) return { unverifiable: bad.includes('nf') ? 'origin_not_published' : 'not_run_in_scope' };
    const m = idx.get(id);
    let e = m?.get(`${rule}|${level}|${row.gid}|${year}`);
    let transform = null;
    if (rule === 'R0') {   // legacy fold series: crude first; an age-adjusted match is reported as such
      const a = m?.get(`R0age|${level}|${row.gid}|${year}`); const sv = row.value;
      if (e) e.seen = true; if (a) a.seen = true;   // both candidates are the same origin cell
      if (e && a && typeof sv === 'number' && typeof e.value === 'number' && typeof a.value === 'number' && Math.abs(sv - e.value) > 0.05 + 1e-9 && Math.abs(sv - a.value) <= 0.05 + 1e-9) { e = a; transform = 'age_adjusted_prevalence_same_dataset'; }
    }
    if (!e) return { found: false, value: null, request: `${rule} ${level} ${row.gid} ${year}: no record in the origin dataset`, diag: 'value_without_origin_row' };
    e.seen = true;
    return { found: e.value !== null, value: e.value, moe: e.moe, transform, directlyPublished: !transform, request: `${e.request} locationid=${row.gid} year=${year}`, note: `release ${e.rel}` };
  };
}
