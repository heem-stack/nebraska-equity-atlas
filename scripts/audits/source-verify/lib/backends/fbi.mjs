// source-verify / lib / backends / fbi.mjs   (Wave 2A)
// FBI Crime Data Explorer, state level (api.usa.gov/crime/fbi/cde through the api.data.gov gateway; DATA_GOV_API_KEY read in-process by NAME and sent as the
// X-Api-Key header, never in a URL, cache name or log). Re-derives the Nebraska state arrest series from the live responses:
//   nea_cj_fbi_arrests_count / nea_cj_fbi_arrest_rate_per100k          /arrest/state/NE/all?type=totals, 1991-2025          (02_fbi_cde_state.py, 07_build_justice_files.py)
//   nea_cj_fbi_arrests_<group>_count / _rate_per100k, 27 offense groups  /arrest/state/NE/{offense id}?type=totals, 2010-2025 (12_fbi_offense_state.py, 07b_build_fbi_offense_file.py)
// The arrest count of a race is the sum of the offense ids of the group; "all" is every race category reported (incl. Unknown and the combined Asian / NHPI era).
// A rate is count / race population x 100,000: the population is the PEP denominator the served row carries (checked by the PEP backend, not re-fetched here), so a rate
// is verified as TRANSFORM_EXPLAINED 'rate_per_100k_served_denominator'. Omaha PD did not report 2021 to July 2023: those cells are hidden by the generator (rule reproduced).
// NOT covered (left for a later run, reported as such): the county series pooled over 5 years (agency-level routes, ~thousands of requests and the agency-to-county map), SHR and hate-crime.
import { cachedGet } from '../cache.mjs';
import { runFamilies } from './cdc-core.mjs';

export const FBI_SYSTEM = 'fbi-cde';
export const FBI_SOURCE = 'fbi';
export const FBI_GAP_MS = 500;
const B = 'https://api.usa.gov/crime/fbi/cde';
const KEY_HEADER = { name: 'X-Api-Key', env: 'DATA_GOV_API_KEY' };
const CAT = { White: 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', Asian: 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', Multiple: 'multiracial', Unknown: 'unknown' };
const OFF_CAT = { White: 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', Asian: 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', Unknown: 'unknown' };
export const GROUPS = {
  homicide: [11, 12], rape_legacy_definition: [20], robbery: [30], aggravated_assault: [50], simple_assault: [55], burglary: ['BURG'], larceny_theft: [70], motor_vehicle_theft: ['MVT'], arson: [110],
  stolen_property: [210], vandalism: [220], weapons: [230], drug_possession_marijuana: [158], drug_possession_other: [157, 159, 160], drug_sale_manufacturing: [152, 153, 154, 155],
  drug_all: [150, 152, 153, 154, 155, 157, 158, 159, 160], dui: [260], liquor_law: [270], disorderly_conduct: [290], vagrancy: [300], family_offenses: [250], fraud: [190], all_other: [310],
  forgery_counterfeiting: [180], embezzlement: [200], sex_offenses_nonforcible: [240], human_trafficking: [101],
};
const OFFENSE_IDS = [...new Set(Object.values(GROUPS).flat().filter((x) => typeof x === 'number').concat([60, 90]))].sort((a, b) => a - b);
const OFF_YEARS = Array.from({ length: 16 }, (_, i) => 2010 + i);
const ALL_YEARS = Array.from({ length: 35 }, (_, i) => 1991 + i);
const OMAHA_GAP = new Set([2021, 2022, 2023]);
export const FBI_ID_RX = /^nea_cj_fbi_(arrests_count|arrest_rate_per100k|arrests_(?!count_pooled)[a-z_]+_(count|rate_per100k))$/;
export const isFbiId = (id) => FBI_ID_RX.test(id) && (id === 'nea_cj_fbi_arrests_count' || id === 'nea_cj_fbi_arrest_rate_per100k' || Object.hasOwn(GROUPS, id.replace(/^nea_cj_fbi_arrests_/, '').replace(/_(count|rate_per100k)$/, '')));

export const allUrl = (year) => `${B}/arrest/state/NE/all?type=totals&from=01-${year}&to=12-${year}`;
export const offUrl = (id, year) => `${B}/arrest/state/NE/${id}?type=totals&from=01-${year}&to=12-${year}`;

export function fbiPlan(levels) {
  if (!levels.includes('state')) return [];
  return [...ALL_YEARS.map((y) => ({ key: `all|${y}`, dataset: 'arrest/state/NE/all', year: y, url: allUrl(y), kind: 'fbi' })), ...OFFENSE_IDS.flatMap((id) => OFF_YEARS.map((y) => ({ key: `off|${id}|${y}`, dataset: `arrest/state/NE/${id}`, year: y, url: offUrl(id, y), kind: 'fbi' })))];
}
export async function fetchFbiItem(item, rec) {
  const r = await cachedGet({ source: FBI_SOURCE, vintage: String(item.year), url: item.url, keyHeader: KEY_HEADER, gapMs: FBI_GAP_MS });
  rec?.noteOrigin(FBI_SYSTEM, item.dataset, item.year, r.fetched_at, r.from);
  return { status: r.status, rows: r.status === 'ok' && r.body && typeof r.body === 'object' ? [r.body] : [], requests: 1, fetched_at: r.fetched_at };
}

const near = (a, b) => Math.abs(a - b) <= Math.max(2, 0.01 * b);
const sumVals = (o) => Object.values(o || {}).reduce((a, v) => a + (Number(v) || 0), 0);

/** race totals of one response: { white, black, aian, asian, nhpi, multiracial, unknown, asian_nhpi_combined, all } (07b / 07 arithmetic) */
export function raceTotals(rr, cat = CAT) {
  const tot = {};
  for (const [k, v] of Object.entries(rr || {})) {
    if (Object.hasOwn(cat, k)) tot[cat[k]] = (tot[cat[k]] || 0) + (Number(v) || 0);
    else if (k.startsWith('Asian,') && v) tot.asian_nhpi_combined = (tot.asian_nhpi_combined || 0) + Number(v);
  }
  tot.all = Object.entries(tot).filter(([k]) => k !== 'all').reduce((a, [, v]) => a + v, 0);
  return tot;
}

/** index: Map(series -> Map(`state|31|${year}|${race}` -> entry)). raw: Map(plan key -> [body]) */
export function buildFbiIndex(raw) {
  const idx = new Map(); const skipped = {};
  const put = (series, year, race, e) => { const m = idx.get(series) ?? idx.set(series, new Map()).get(series); m.set(`state|31|${year}|${race}`, { level: 'state', ...e }); };
  const body = (k) => raw.get(k)?.[0] ?? null;
  // all-offense arrests by race (02 / 07): Multiple only when non-zero; Asian and NHPI only from 2013 (combined category era before); rate for the five groups and "all"
  for (const y of ALL_YEARS) {
    const b = body(`all|${y}`); const race = b?.['Arrestee Race']; if (!race) continue;
    const tot = raceTotals(race); const req = `api.usa.gov/crime/fbi/cde/arrest/state/NE/all type=totals year=${y}`;
    for (const [cat, slug] of Object.entries(CAT)) {
      const n = race[cat]; if (n === undefined || n === null) continue;
      if (slug === 'multiracial' && !n) continue;
      if ((slug === 'asian' || slug === 'nhpi') && y < 2013 && !n) continue;
      put('nea_cj_fbi_arrests_count', y, slug, { value: n, request: `${req} Arrestee Race=${cat}` });
      if (y >= 2010 && ['white', 'black', 'aian', 'asian', 'nhpi'].includes(slug) && !((slug === 'asian' || slug === 'nhpi') && y < 2013)) put('nea_cj_fbi_arrest_rate_per100k', y, slug, { n, rate: true, request: `${req} Arrestee Race=${cat}` });
    }
    put('nea_cj_fbi_arrests_count', y, 'all', { value: tot.all, request: `${req} sum of every Arrestee Race category` });
    if (y >= 2010) put('nea_cj_fbi_arrest_rate_per100k', y, 'all', { n: tot.all, rate: true, request: `${req} sum of every Arrestee Race category` });
  }
  // offense groups (12 / 07b): id sums by race; burglary and motor vehicle theft share ids 60 / 90, told apart by the 2019 category totals of the all-offense call
  const idRace = (id, y) => body(`off|${id}|${y}`)?.['Arrestee Race'] ?? null;
  let burg = null, mvt = null;
  const cat19 = body('all|2019')?.['Offense Category'];
  if (cat19 && idRace(60, 2019) && idRace(90, 2019)) {
    const s60 = sumVals(idRace(60, 2019)); const s90 = sumVals(idRace(90, 2019));
    if (near(s60, cat19.Burglary) && near(s90, cat19['Motor Vehicle Theft'])) { burg = 60; mvt = 90; } else if (near(s90, cat19.Burglary) && near(s60, cat19['Motor Vehicle Theft'])) { burg = 90; mvt = 60; }
  }
  idx.burglary_id = burg; idx.mvt_id = mvt;
  for (const [g, ids0] of Object.entries(GROUPS)) {
    const ids = ids0.map((i) => (i === 'BURG' ? burg : i === 'MVT' ? mvt : i));
    if (ids.some((i) => i === null)) { skipped[`${g}_burglary_mvt_ids_not_resolved`] = 1; continue; }
    for (const y of OFF_YEARS) {
      const parts = ids.map((i) => idRace(i, y)); if (parts.some((p) => p === null)) continue;   // the generator skips a year with any id missing
      const tot = {};
      for (const rr of parts) for (const [k, v] of Object.entries(raceTotals(rr, OFF_CAT))) if (k !== 'all') tot[k] = (tot[k] || 0) + v;
      tot.all = Object.entries(tot).reduce((a, [, v]) => a + v, 0);
      const req = `api.usa.gov/crime/fbi/cde/arrest/state/NE/{${ids.join(',')}} type=totals year=${y}`;
      for (const race of ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'unknown']) {
        if ((race === 'asian' || race === 'nhpi') && y < 2013) continue;
        const n = tot[race] || 0;
        put(`nea_cj_fbi_arrests_${g}_count`, y, race, { value: n, omahaGap: OMAHA_GAP.has(y), request: `${req} Arrestee Race=${race}` });
        if (race !== 'unknown') put(`nea_cj_fbi_arrests_${g}_rate_per100k`, y, race, { n, rate: true, omahaGap: OMAHA_GAP.has(y), request: `${req} Arrestee Race=${race}` });
      }
    }
  }
  idx.skipped = skipped;
  return idx;
}

export function fbiLookup(idx, status) {
  return (id, level, year, row) => {
    if (level !== 'state') return null;
    const m = /^nea_cj_fbi_arrests_(.+)_(count|rate_per100k)$/.exec(id); const group = m && m[1] !== 'count' ? m[1] : null;
    const keys = group ? GROUPS[group].map((i) => (i === 'BURG' ? idx.burglary_id : i === 'MVT' ? idx.mvt_id : i)).filter((i) => i !== null).map((i) => `off|${i}|${year}`) : [`all|${year}`];
    const bad = keys.map((k) => status.get(k) ?? 'not_run').filter((s) => s !== 'ok');
    if (bad.includes('missing')) return { cacheMiss: true };
    if (bad.includes('blocked')) return { unverifiable: 'source_blocked' };
    if (group && (idx.burglary_id === null) && /^(burglary|motor_vehicle_theft)$/.test(group)) return { unverifiable: 'no_origin_rule_for_cell' };
    const e = idx.get(id)?.get(`state|31|${year}|${row.race}`);
    if (!e) return bad.length ? { unverifiable: bad.includes('nf') ? 'origin_not_published' : 'not_run_in_scope' } : { found: false, value: null, request: `${id} state 31 ${year} ${row.race}: no value in the CDE response`, diag: 'value_without_origin_row' };
    e.seen = true;
    if (e.rate) {
      const den = row.ex && typeof row.ex.denominator === 'number' ? row.ex.denominator : null;
      if (!den) return { unverifiable: 'no_origin_rule_for_cell' };   // the population is not on the served row: no rate can be re-derived
      return { found: true, value: (e.n / den) * 1e5, transform: 'rate_per_100k_served_denominator', directlyPublished: false, request: `${e.request} / served PEP denominator ${den}`, suppressByRule: e.omahaGap ? 'omaha_pd_not_reporting_2021_to_jul2023' : null };
    }
    return { found: true, value: e.value, request: e.request, suppressByRule: e.omahaGap ? 'omaha_pd_not_reporting_2021_to_jul2023' : null };
  };
}

export const FAMILIES = [{ name: 'fbi-state', claims: isFbiId, plan: fbiPlan, fetchItem: fetchFbiItem, build: (raw) => buildFbiIndex(raw), lookup: fbiLookup }];
export const FBI_ID_FAMILY = (id) => (isFbiId(id) ? 'fbi-state' : null);
export const fbiSeriesIds = (manifest) => Object.keys(manifest).filter((id) => manifest[id]?.origin?.system === FBI_SYSTEM && isFbiId(id));
export const runFbi = (ctx) => runFamilies({ families: FAMILIES, tag: 'fbi', ...ctx });
