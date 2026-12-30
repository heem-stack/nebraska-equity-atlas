// source-verify / lib / backends / fbi2.mjs   (Wave 3B)
// FBI Crime Data Explorer, the series Wave 2A (fbi.mjs) does not claim. Same gateway and credential as fbi.mjs: https://api.usa.gov/crime/fbi/cde through api.data.gov, DATA_GOV_API_KEY read
// in-process by NAME and sent as the X-Api-Key header by the cache layer (never in a URL, cache name or log). The keyless cde.ucr.cjis.gov/LATEST route the project's generators used answers 503; the
// gateway answers the same agency / state routes (probed 2026-12-28).
//   county (pooled over 2016-2020 and 2021-2025)   /agency/byStateAbbr/NE, /arrest/agency/{ORI}/all and /{offense id}, /shr/agency/{ORI}, /hate-crime/agency/{ORI}   (03, 22, 23, 07, 07e, 07f)
//   state SHR and hate crime, 1991-2025            /shr/state/NE, /hate-crime/state/NE                                                                                  (17, 17b, 17c, 02, 07)
//   state covered-population rates, 2010-2024      the state arrest routes of fbi.mjs (cached) + /arrest/state/NE/all?type=counts (Percent of Population Coverage)    (apidata-verify fbi_rate_covered_population)
//   nea_sj_nibrs_*                                 no generator declares the pull: reported UNVERIFIABLE (no_machine_spec), never guessed
// The agency -> county map is the CDE agency list (a county name per agency) plus the generator's documented rules (a multi-county or "NOT SPECIFIED" agency is left out of county rows; the three
// tribal police agencies are assigned to the county of their reservation seat). The population of a rate is the PEP denominator carried on the served row (checked by the PEP backend, not re-fetched):
// a rate is verified as TRANSFORM_EXPLAINED 'rate_per_100k_served_denominator' from the origin-derived count. Omaha PD did not report 2021 to July 2023 (the generators hide those cells; rule reproduced).
// Request volume (decision recorded in fix-reports/wave3b/fbi.md): about 12,500 requests, one every 600 ms (at most 1.7 per second), resumable through the cache; a 403 or 429 stops every further
// request to the host for the rest of the run and is never retried; a persistent 5xx stops live requests after 25 in a row (the cells are reported unverifiable, never guessed).
import { cachedGet, setOffline, isOffline } from '../cache.mjs';
import { geoRefs, runFamilies } from './cdc-core.mjs';
import * as W2A from './fbi.mjs';

export const FBI2_SYSTEM = 'fbi-cde';
export const FBI2_SOURCE = 'fbi';
export const FBI2_GAP_MS = 600;
export const B = 'https://api.usa.gov/crime/fbi/cde';
const KEY_HEADER = { name: 'X-Api-Key', env: 'DATA_GOV_API_KEY' };

export const WINDOWS = { '2016-2020': ['01-2016', '12-2020'], '2021-2025': ['01-2021', '12-2025'] };
export const WINDOW_OF_YEAR = { 2020: '2016-2020', 2025: '2021-2025' };
export const OFFENSE_IDS = [11, 12, 30, 50, 55, 60, 70, 90, 150, 152, 153, 154, 155, 157, 158, 159, 160, 220, 230, 260, 290];
export const COUNTY_GROUPS = {
  homicide: [11, 12], robbery: [30], aggravated_assault: [50], simple_assault: [55], burglary: [60], larceny_theft: [70], motor_vehicle_theft: [90], vandalism: [220], weapons: [230],
  drug_possession_marijuana: [158], drug_possession_other: [157, 159, 160], drug_sale_manufacturing: [152, 153, 154, 155], drug_all: [150, 152, 153, 154, 155, 157, 158, 159, 160], dui: [260], disorderly_conduct: [290],
};
const TRIBAL_SEAT = { 'Omaha Tribal': '31173', 'Winnebago Tribal': '31173', 'Santee Tribal': '31107' };   // 03_fbi_cde_agency.py (stat-apidata 2026-12-23): tribal police carry "NOT SPECIFIED"
const CAT7 = { White: 'white', 'Black or African American': 'black', 'American Indian or Alaska Native': 'aian', Asian: 'asian', 'Native Hawaiian or Other Pacific Islander': 'nhpi', Multiple: 'multiracial', Unknown: 'unknown' };
const BIAS = { 'Anti-White': 'white', 'Anti-Black or African American': 'black', 'Anti-American Indian or Alaska Native': 'aian', 'Anti-Asian': 'asian', 'Anti-Native Hawaiian or Other Pacific Islander': 'nhpi', 'Anti-Hispanic or Latino': 'hispanic', 'Anti-Multiple Races, Group': 'multiracial' };
const BIAS_ALL = [...Object.keys(BIAS), 'Anti-Arab', 'Anti-Other Race/Ethnicity/Ancestry'];
const R5 = ['white', 'black', 'aian', 'asian', 'nhpi'];
const RATE_RACES = ['all', ...R5];
const R_OFF = ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'unknown'];
const R_V = ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'multiracial', 'hispanic', 'unknown'];
const R_HATE = ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'multiracial', 'hispanic'];
const OMAHA_RULE = 'omaha_pd_not_reporting_2021_to_jul2023';
const INCOMPLETE_RULE = 'no_mapped_agency_or_incomplete_agency_pull';
const SMALL_DEN_RULE = 'average_population_lt100';
const COVERED_YEARS = Array.from({ length: 15 }, (_, i) => 2010 + i);
const ALL_YEARS = Array.from({ length: 35 }, (_, i) => 1991 + i);

// ---------------------------------------------------------------- series ids
const grp = Object.keys(COUNTY_GROUPS).join('|');
const COUNTY_OFF_RX = new RegExp(`^nea_cj_fbi_arrests_(${grp})_(count|rate_per100k)_pooled5yr$`);
export const COUNTY_ALL_IDS = ['nea_cj_fbi_arrests_count_pooled5yr', 'nea_cj_fbi_arrest_rate_per100k_pooled5yr'];
export const COUNTY_SHR_IDS = ['nea_cj_fbi_shr_homicide_victims_count_pooled5yr', 'nea_cj_fbi_shr_homicide_victims_rate_per100k_pooled5yr', 'nea_cj_fbi_shr_homicide_offenders_count_pooled5yr'];
export const COUNTY_HATE_IDS = ['nea_cj_fbi_hate_crime_incidents_count_pooled5yr', 'nea_cj_fbi_hate_crime_incidents_rate_per100k_pooled5yr', 'nea_cj_fbi_hate_crime_offenders_count_pooled5yr'];
export const STATE_SHR_IDS = ['nea_cj_fbi_shr_homicide_victims_count', 'nea_cj_fbi_shr_homicide_offenders_count', 'nea_cj_fbi_shr_homicide_victim_rate_per100k'];
export const STATE_HATE_IDS = ['nea_cj_fbi_hate_crime_incidents_count', 'nea_cj_fbi_hate_crime_incident_rate_per100k', 'nea_cj_fbi_hate_crime_offenders_count'];
const COVERED_RX = new RegExp(`^nea_cj_fbi_arrests_(${Object.keys(W2A.GROUPS).join('|')})_rate_per100k_covered_pop$`);
export const NIBRS_RX = /^nea_sj_nibrs_arrests_/;
export const isCountyAll = (id) => COUNTY_ALL_IDS.includes(id);
export const isCountyOff = (id) => COUNTY_OFF_RX.test(id);
export const isCountyShr = (id) => COUNTY_SHR_IDS.includes(id);
export const isCountyHate = (id) => COUNTY_HATE_IDS.includes(id);
export const isCounty = (id) => isCountyAll(id) || isCountyOff(id) || isCountyShr(id) || isCountyHate(id);
export const isStateShr = (id) => STATE_SHR_IDS.includes(id);
export const isStateHate = (id) => STATE_HATE_IDS.includes(id);
export const isCovered = (id) => id === 'nea_cj_fbi_arrest_rate_per100k_covered_pop' || COVERED_RX.test(id);
export const isNibrs = (id) => NIBRS_RX.test(id);
/** never an id that fbi.mjs (Wave 2A) claims, whatever system the manifest files it under */
export const isFbi2Id = (id) => !W2A.isFbiId(id) && (isCounty(id) || isStateShr(id) || isStateHate(id) || isCovered(id) || isNibrs(id));

// ---------------------------------------------------------------- state of one run (the county plan is a lazy generator: later requests depend on earlier answers)
const ST = { scope: new Set(), agencies: null, totals: new Map(), consecutiveFail: 0, tripped: false, live: 0, fails: 0 };
export const _ST = ST;   // test hook
export const _resetState = () => { ST.scope = new Set(); ST.agencies = null; ST.totals = new Map(); ST.consecutiveFail = 0; ST.tripped = false; };
const inScope = (pred) => [...ST.scope].some(pred);
const norm = (s) => String(s).toUpperCase().replace(/\s+COUNTY\b.*$/, '').replace(/[^A-Z]/g, '');   // 'Adams County, NE' and 'ADAMS' both give ADAMS

/** CDE agency list -> Map(ori -> { name, type, counties[], fips|null, fips_source, nibrs_start_date }) following 03_fbi_cde_agency.py */
export function parseAgencies(body, countyNames = geoRefs().counties) {
  const byName = new Map([...countyNames].map(([id, name]) => [norm(name), id]));
  const meta = new Map();
  for (const list of Object.values(body || {})) {
    if (!Array.isArray(list)) continue;
    for (const a of list) {
      if (!a?.ori) continue;
      const counties = String(a.counties ?? '').split(',').map((c) => c.trim()).filter(Boolean);
      const m = { ori: a.ori, name: a.agency_name, type: a.agency_type_name, counties, fips: counties.length === 1 ? byName.get(norm(counties[0])) ?? null : null, fips_source: null, nibrs_start_date: a.nibrs_start_date ?? null };
      if (m.type === 'Tribal' && !m.fips && TRIBAL_SEAT[m.name]) { m.fips = TRIBAL_SEAT[m.name]; m.fips_source = 'tribal_police_assigned_to_reservation_seat_county'; }
      meta.set(a.ori, m);
    }
  }
  return meta;
}

// ---------------------------------------------------------------- one request
const rangeQ = (w) => `type=totals&from=${WINDOWS[w][0]}&to=${WINDOWS[w][1]}`;
export const urls = {
  agencies: () => `${B}/agency/byStateAbbr/NE`,
  all: (ori, w) => `${B}/arrest/agency/${ori}/all?${rangeQ(w)}`,
  off: (ori, id, w) => `${B}/arrest/agency/${ori}/${id}?${rangeQ(w)}`,
  shr: (ori, w) => `${B}/shr/agency/${ori}?${rangeQ(w)}`,
  hate: (ori, w) => `${B}/hate-crime/agency/${ori}?${rangeQ(w)}`,
  stShr: (y) => `${B}/shr/state/NE?type=totals&from=01-${y}&to=12-${y}`,
  stHate: (y) => `${B}/hate-crime/state/NE?type=totals&from=01-${y}&to=12-${y}`,
  cov: (y) => `${B}/arrest/state/NE/all?type=counts&from=01-${y}&to=12-${y}`,
};

/** compact the response of each route to the fields the checks use (keeps 12,000 responses small in memory) */
export const compact = {
  agencies: (b) => (b && typeof b === 'object' && !Array.isArray(b) ? b : null),
  race: (b) => (b && b['Arrestee Race'] && typeof b['Arrestee Race'] === 'object' ? { race: b['Arrestee Race'] } : null),
  shr: (b) => (b?.victim?.race && b?.offender?.race ? { vr: b.victim.race, ve: b.victim.ethnicity || {}, or: b.offender.race, oe: b.offender.ethnicity || {} } : null),
  hate: (b) => (b?.incident_section?.bias && b?.bias_section?.offender_race ? { bias: b.incident_section.bias, off: b.bias_section.offender_race } : null),
  cov: (b) => (b?.tooltips?.['Percent of Population Coverage'] ? { cov: b.tooltips['Percent of Population Coverage'].Nebraska || {} } : null),
};

async function get(item, rec, shape) {
  let r;
  try {
    r = await cachedGet({ source: FBI2_SOURCE, vintage: String(item.vintage), url: item.url, keyHeader: KEY_HEADER, gapMs: FBI2_GAP_MS });
  } catch (e) {   // 5xx / network after the cache layer's own back-off: a transient failure is not an origin answer
    ST.fails++; ST.consecutiveFail++;
    if (ST.consecutiveFail >= 25 && !ST.tripped && !isOffline()) { ST.tripped = true; setOffline(true); }   // circuit breaker: the rest of this run reads the cache only
    return { status: 'unavailable', rows: [], requests: 1, fetched_at: null };
  }
  ST.consecutiveFail = 0;
  rec?.noteOrigin(FBI2_SYSTEM, item.dataset, item.vintage, r.fetched_at, r.from);
  if (r.status !== 'ok') return { status: r.status, rows: [], requests: r.from === 'live' ? 1 : 0, fetched_at: r.fetched_at };
  const c = compact[shape](r.body);
  return c ? { status: 'ok', rows: [c], requests: r.from === 'live' ? 1 : 0, fetched_at: r.fetched_at } : { status: 'nf', rows: [], requests: r.from === 'live' ? 1 : 0, fetched_at: r.fetched_at };
}

// ---------------------------------------------------------------- county family
function* countyPlan(levels) {
  if (!levels.includes('county')) return;
  const needAll = inScope(isCountyAll), needOff = inScope(isCountyOff), needSh = inScope(isCountyShr), needHa = inScope(isCountyHate);
  yield { key: 'agencies', kind: 'agencies', dataset: 'agency/byStateAbbr/NE', vintage: 'agencies', url: urls.agencies() };
  if (!ST.agencies) return;
  const oris = [...ST.agencies.values()];
  if (needAll || needOff) for (const w of Object.keys(WINDOWS)) for (const a of oris) yield { key: `all|${a.ori}|${w}`, kind: 'all', dataset: 'arrest/agency/{ORI}/all', vintage: w, url: urls.all(a.ori, w), ori: a.ori, w };
  yield { key: 'barrier|all', kind: 'barrier' };   // the offense calls depend on the totals of every all-offense call (a concurrent filler drains here)
  if (needSh) for (const w of Object.keys(WINDOWS)) for (const a of oris) { if (!a.fips) continue; yield { key: `shr|${a.ori}|${w}`, kind: 'shr', dataset: 'shr/agency/{ORI}', vintage: w, url: urls.shr(a.ori, w), ori: a.ori, w }; }
  if (needHa) for (const w of Object.keys(WINDOWS)) for (const a of oris) { if (!a.fips) continue; yield { key: `hate|${a.ori}|${w}`, kind: 'hate', dataset: 'hate-crime/agency/{ORI}', vintage: w, url: urls.hate(a.ori, w), ori: a.ori, w }; }
  if (needOff) for (const w of Object.keys(WINDOWS)) for (const a of oris) { if (!a.fips || !(ST.totals.get(`${a.ori}|${w}`) > 0)) continue; for (const id of OFFENSE_IDS) yield { key: `off|${a.ori}|${w}|${id}`, kind: 'off', dataset: 'arrest/agency/{ORI}/{offense id}', vintage: w, url: urls.off(a.ori, id, w), ori: a.ori, w, id }; }
}

export async function fetchCountyItem(item, rec) {
  if (item.kind === 'barrier') return { status: 'ok', rows: [], requests: 0 };
  const shape = { agencies: 'agencies', all: 'race', off: 'race', shr: 'shr', hate: 'hate' }[item.kind];
  const r = await get(item, rec, shape);
  if (item.kind === 'agencies' && r.status === 'ok') ST.agencies = parseAgencies(r.rows[0]);
  if (item.kind === 'all' && r.status === 'ok') ST.totals.set(`${item.ori}|${item.w}`, Object.values(r.rows[0].race).reduce((a, v) => a + (Number(v) || 0), 0));
  return r;
}

const sumRace = (race, cat) => {   // CAT-mapped counts of one race map (Counter semantics of the generators); the combined Asian / NHPI category is kept apart
  const out = {};
  for (const [k, v] of Object.entries(race || {})) { if (Object.hasOwn(cat, k)) { if (v) out[cat[k]] = (out[cat[k]] || 0) + v; } else if (k.startsWith('Asian,') && v) out.asian_nhpi_combined = (out.asian_nhpi_combined || 0) + v; }
  return out;
};
const sumVals = (o) => Object.values(o).reduce((a, v) => a + v, 0);

/** index: Map(series -> Map(`county|fips|year|race` -> entry)); idx.meta = agencies; idx.windows = per (window, fips) facts */
export function buildCountyIndex(raw, counties = [...geoRefs().counties.keys()]) {
  const idx = new Map(); idx.skipped = {};
  const agBody = raw.get('agencies')?.[0];
  const meta = agBody ? parseAgencies(agBody) : new Map();
  idx.meta = meta;
  const put = (series, f, w, race, e) => { const m = idx.get(series) ?? idx.set(series, new Map()).get(series); m.set(`county|${f}|${WINDOWS_END[w]}|${race}`, { level: 'county', ...e }); };
  const WINDOWS_END = { '2016-2020': 2020, '2021-2025': 2025 };
  const body = (k) => raw.get(k)?.[0] ?? null;
  // ---- all-offense county file (07_build_justice_files.py section 2): every agency with a county and a response
  const agg = {}; const nonzero = new Set();
  for (const w of Object.keys(WINDOWS)) {
    for (const a of meta.values()) {
      const b = body(`all|${a.ori}|${w}`); if (!b || !a.fips) continue;
      const tot = sumVals(Object.fromEntries(Object.entries(b.race).map(([k, v]) => [k, Number(v) || 0])));
      if (tot > 0) nonzero.add(`${a.ori}|${w}`);
      const cat = sumRace(b.race, CAT7); const A = ((agg[w] ??= {})[a.fips] ??= {});
      for (const [k, v] of Object.entries(cat)) A[k] = (A[k] || 0) + v;
    }
  }
  const omaha = (f, w) => f === '31055' && w === '2021-2025';
  for (const w of Object.keys(WINDOWS)) {
    for (const f of counties) {
      const cnt = agg[w]?.[f] ?? {}; const nAll = sumVals(cnt);
      const req = (what) => `api.usa.gov/crime/fbi/cde/arrest/agency/{ORI}/all type=totals ${WINDOWS[w][0]}..${WINDOWS[w][1]} ${what} summed over the agencies mapped to county ${f}`;
      for (const race of R_OFF) {
        const n = race === 'all' ? nAll : (cnt[race] || 0);
        put('nea_cj_fbi_arrests_count_pooled5yr', f, w, race, { n, omaha: omaha(f, w), request: req(`Arrestee Race=${race}`) });
        if (RATE_RACES.includes(race)) put('nea_cj_fbi_arrest_rate_per100k_pooled5yr', f, w, race, { n, rate: true, omaha: omaha(f, w), request: req(`Arrestee Race=${race}`) });
      }
    }
  }
  // ---- offense groups (07e): agencies with arrests; a group is incomplete when no agency is mapped or an agency lacks one of its offense ids
  const nag = {}; const missing = {}; const gagg = {};
  for (const pair of nonzero) {
    const [ori, w] = pair.split('|'); const a = meta.get(ori); const f = a.fips;
    (nag[`${w}|${f}`] ??= new Set()).add(ori);
    for (const [g, ids] of Object.entries(COUNTY_GROUPS)) {
      const tot = {}; let ok = true;
      for (const id of ids) { const b = body(`off|${ori}|${w}|${id}`); if (!b) { ok = false; break; } for (const [k, v] of Object.entries(sumRace(b.race, Object.fromEntries(Object.entries(CAT7).filter(([k2]) => k2 !== 'Multiple'))))) if (k !== 'asian_nhpi_combined') tot[k] = (tot[k] || 0) + v; }
      if (!ok) { (missing[`${w}|${f}`] ??= new Set()).add(g); continue; }
      const G = ((gagg[w] ??= {})[`${f}|${g}`] ??= {}); for (const [k, v] of Object.entries(tot)) G[k] = (G[k] || 0) + v;
    }
  }
  for (const w of Object.keys(WINDOWS)) for (const f of counties) for (const g of Object.keys(COUNTY_GROUPS)) {
    const incomplete = !nag[`${w}|${f}`]?.size || !!missing[`${w}|${f}`]?.has(g);
    const cnt = { ...(gagg[w]?.[`${f}|${g}`] ?? {}) }; cnt.all = sumVals(cnt);
    const req = (race) => `api.usa.gov/crime/fbi/cde/arrest/agency/{ORI}/{${COUNTY_GROUPS[g].join(',')}} type=totals ${WINDOWS[w][0]}..${WINDOWS[w][1]} Arrestee Race=${race} summed over the agencies of county ${f}`;
    for (const race of R_OFF) {
      const n = cnt[race] || 0;
      put(`nea_cj_fbi_arrests_${g}_count_pooled5yr`, f, w, race, { n, omaha: omaha(f, w), incomplete, request: req(race) });
      if (RATE_RACES.includes(race)) put(`nea_cj_fbi_arrests_${g}_rate_per100k_pooled5yr`, f, w, race, { n, rate: true, omaha: omaha(f, w), incomplete, request: req(race) });
    }
  }
  // ---- SHR and hate crime (07f): every agency with a county must have an answer for the window
  const byCounty = {}; for (const a of meta.values()) if (a.fips) (byCounty[a.fips] ??= []).push(a.ori);
  for (const w of Object.keys(WINDOWS)) for (const f of counties) {
    const ag = byCounty[f] ?? []; const sh = ag.map((o) => body(`shr|${o}|${w}`)).filter(Boolean); const ha = ag.map((o) => body(`hate|${o}|${w}`)).filter(Boolean);
    const shOk = ag.length > 0 && sh.length === ag.length; const haOk = ag.length > 0 && ha.length === ag.length;
    const addAll = (tot, c) => { for (const [k, v] of Object.entries(c)) tot[k] = (tot[k] || 0) + v; };
    const raceCnt = (race, eth) => { const o = {}; for (const [k, v] of Object.entries(race || {})) if (Object.hasOwn(CAT7, k)) o[CAT7[k]] = (o[CAT7[k]] || 0) + (v || 0); o.all = sumVals(o); o.hispanic = (eth || {})['Hispanic or Latino'] || 0; return o; };
    const vic = {}, off = {}, hbias = {}, hoff = {};
    if (shOk) for (const b of sh) { addAll(vic, raceCnt(b.vr, b.ve)); addAll(off, raceCnt(b.or, b.oe)); }
    if (haOk) for (const b of ha) {
      const o = {}; for (const [k, s] of Object.entries(BIAS)) o[s] = (b.bias[k] || 0); o.all = BIAS_ALL.reduce((a, k) => a + (b.bias[k] || 0), 0); addAll(hbias, o);
      const q = {}; for (const [k, v] of Object.entries(b.off)) if (Object.hasOwn(CAT7, k)) q[CAT7[k]] = (q[CAT7[k]] || 0) + (v || 0); q.all = sumVals(q); addAll(hoff, q);
    }
    const reqS = (what) => `api.usa.gov/crime/fbi/cde/shr/agency/{ORI} type=totals ${WINDOWS[w][0]}..${WINDOWS[w][1]} ${what} summed over the agencies of county ${f}`;
    const reqH = (what) => `api.usa.gov/crime/fbi/cde/hate-crime/agency/{ORI} type=totals ${WINDOWS[w][0]}..${WINDOWS[w][1]} ${what} summed over the agencies of county ${f}`;
    for (const race of R_V) {
      put('nea_cj_fbi_shr_homicide_victims_count_pooled5yr', f, w, race, { n: vic[race] || 0, omaha: omaha(f, w), incomplete: !shOk, request: reqS(`victim race=${race}`) });
      put('nea_cj_fbi_shr_homicide_offenders_count_pooled5yr', f, w, race, { n: off[race] || 0, omaha: omaha(f, w), incomplete: !shOk, request: reqS(`offender race=${race}`) });
      put('nea_cj_fbi_hate_crime_offenders_count_pooled5yr', f, w, race, { n: hoff[race] || 0, omaha: omaha(f, w), incomplete: !haOk, request: reqH(`bias_section.offender_race=${race}`) });
      if (RATE_RACES.includes(race)) put('nea_cj_fbi_shr_homicide_victims_rate_per100k_pooled5yr', f, w, race, { n: vic[race] || 0, rate: true, omaha: omaha(f, w), incomplete: !shOk, request: reqS(`victim race=${race}`) });
    }
    for (const race of R_HATE) {
      put('nea_cj_fbi_hate_crime_incidents_count_pooled5yr', f, w, race, { n: hbias[race] || 0, omaha: omaha(f, w), incomplete: !haOk, request: reqH(`incident_section.bias anti-${race}`) });
      if (R5.includes(race)) put('nea_cj_fbi_hate_crime_incidents_rate_per100k_pooled5yr', f, w, race, { n: hbias[race] || 0, rate: true, omaha: omaha(f, w), incomplete: !haOk, request: reqH(`incident_section.bias anti-${race}`) });
    }
  }
  idx.skipped = { agencies: meta.size, agencies_with_county: [...meta.values()].filter((a) => a.fips).length, agencies_left_out_of_county_rows: [...meta.values()].filter((a) => !a.fips).map((a) => `${a.name} (${a.counties.join('/') || 'no county'})`) };
  return idx;
}

/** every request that decides the cells of (series, window, county); a status that is not 'ok' makes them unverifiable instead of a guess */
function countyKeys(id, w, f, idx) {
  const oris = [...(idx.meta?.values() ?? [])].filter((a) => a.fips === f).map((a) => a.ori);
  if (isCountyAll(id)) return oris.map((o) => `all|${o}|${w}`);
  if (isCountyOff(id)) { const g = COUNTY_OFF_RX.exec(id)[1]; return oris.flatMap((o) => [`all|${o}|${w}`, ...(ST.totals.get(`${o}|${w}`) > 0 ? COUNTY_GROUPS[g].map((i) => `off|${o}|${w}|${i}`) : [])]); }
  if (isCountyShr(id)) return oris.map((o) => `shr|${o}|${w}`);
  return oris.map((o) => `hate|${o}|${w}`);
}
export function countyLookup(idx, status) {
  const memo = new Map();
  const bad = (id, w, f) => {
    if (status.get('agencies') !== 'ok') return status.get('agencies') ?? 'not_run';
    const k = `${id}|${w}|${f}`; if (memo.has(k)) return memo.get(k);
    const states = countyKeys(id, w, f, idx).map((x) => status.get(x) ?? 'missing');
    const r = states.includes('missing') ? 'missing' : states.includes('blocked') ? 'blocked' : states.includes('unavailable') ? 'unavailable' : states.includes('nf') ? 'nf' : null;
    memo.set(k, r); return r;
  };
  return (id, level, year, row) => {
    if (level !== 'county') return null;
    const w = WINDOW_OF_YEAR[year]; if (!w) return null;
    if (row.ex?.period && row.ex.period !== w) return null;
    const b = bad(id, w, row.gid);
    if (b === 'missing') return { cacheMiss: true };
    if (b === 'blocked' || b === 'unavailable') return { unverifiable: 'source_blocked' };
    if (b === 'nf') return { unverifiable: 'origin_not_published' };
    const e = idx.get(id)?.get(`county|${row.gid}|${year}|${row.race}`);
    if (!e) return { found: false, value: null, request: `${id} county ${row.gid} ${w} ${row.race}: no cell in the origin-derived grid`, diag: 'value_without_origin_row' };
    e.seen = true;
    const rule = e.omaha ? OMAHA_RULE : e.incomplete ? INCOMPLETE_RULE : null;
    if (!e.rate) return { found: true, value: e.n, request: e.request, suppressByRule: rule };
    const den = row.ex && typeof row.ex.denominator === 'number' ? row.ex.denominator : null;
    if (den === null) return row.s > 0 && (e.incomplete || e.omaha) ? { found: false, value: null, request: `${e.request}: no population on the served row`, suppressByRule: null } : { unverifiable: 'no_origin_rule_for_cell' };
    if (!(den > 0)) return { found: false, value: null, request: `${e.request}: zero population` };
    if (typeof row.ex.numerator === 'number' && row.ex.numerator !== e.n) idx.skipped.numerator_differs = (idx.skipped.numerator_differs || 0) + 1;
    return { found: true, value: (e.n / den) * 1e5, transform: 'rate_per_100k_served_denominator', directlyPublished: false, request: `${e.request} / served PEP person-years ${den} x 100,000`, suppressByRule: rule || (den / 5 < 100 ? SMALL_DEN_RULE : null) };
  };
}

// ---------------------------------------------------------------- state SHR / hate family (generators 17b, 17c, 02 + 07 section 1)
export function statePlan(levels) {
  if (!levels.includes('state')) return [];
  const p = [];
  if (inScope(isStateShr)) for (const y of ALL_YEARS) p.push({ key: `shr|${y}`, kind: 'shr', dataset: 'shr/state/NE', vintage: String(y), url: urls.stShr(y) });
  if (inScope(isStateHate)) for (const y of ALL_YEARS) p.push({ key: `hate|${y}`, kind: 'hate', dataset: 'hate-crime/state/NE', vintage: String(y), url: urls.stHate(y) });
  return p;
}
const fetchStateItem = (item, rec) => get(item, rec, item.kind === 'shr' ? 'shr' : 'hate');
const OMAHA_YEARS = new Set([2021, 2022, 2023]);
export function buildStateIndex(raw) {
  const idx = new Map(); idx.skipped = {};
  const put = (series, y, race, e) => { const m = idx.get(series) ?? idx.set(series, new Map()).get(series); m.set(`state|31|${y}|${race}`, { level: 'state', omaha: OMAHA_YEARS.has(y), ...e }); };
  for (const y of ALL_YEARS) {
    const s = raw.get(`shr|${y}`)?.[0];
    if (s) for (const [side, nm, race, eth] of [['victim', 'victims', s.vr, s.ve], ['offender', 'offenders', s.or, s.oe]]) {
      const cnt = { all: sumVals(Object.fromEntries(Object.entries(race).map(([k, v]) => [k, Number(v) || 0]))) };
      for (const [k, slug] of Object.entries(CAT7)) if (Object.hasOwn(race, k)) cnt[slug] = race[k];
      if (eth['Hispanic or Latino'] !== undefined && eth['Hispanic or Latino'] !== null) cnt.hispanic = eth['Hispanic or Latino'];
      for (const [slug, n] of Object.entries(cnt)) {
        if ((slug === 'asian' || slug === 'nhpi' || slug === 'multiracial' || slug === 'unknown') && !n) continue;
        const req = `api.usa.gov/crime/fbi/cde/shr/state/NE type=totals ${y} ${side} race=${slug}`;
        put(`nea_cj_fbi_shr_homicide_${nm}_count`, y, slug, { n, value: n, request: req });
        if (side === 'victim' && y >= 2010 && RATE_RACES.includes(slug) && !((slug === 'asian' || slug === 'nhpi') && y < 2013 && !n)) put('nea_cj_fbi_shr_homicide_victim_rate_per100k', y, slug, { n, rate: true, request: req });
      }
    }
    const h = raw.get(`hate|${y}`)?.[0];
    if (h) {
      const req = (w) => `api.usa.gov/crime/fbi/cde/hate-crime/state/NE type=totals ${y} ${w}`;
      for (const [b, slug] of Object.entries(BIAS)) {
        if (!Object.hasOwn(h.bias, b)) continue; const n = h.bias[b];
        put('nea_cj_fbi_hate_crime_incidents_count', y, slug, { n, value: n, request: req(`incident_section.bias ${b}`) });
        if (R5.includes(slug) && y >= 2010) put('nea_cj_fbi_hate_crime_incident_rate_per100k', y, slug, { n, rate: true, request: req(`incident_section.bias ${b}`) });
      }
      const cnt = { all: sumVals(Object.fromEntries(Object.entries(h.off).map(([k, v]) => [k, Number(v) || 0]))) };
      for (const [k, slug] of Object.entries(CAT7)) if (h.off[k]) cnt[slug] = h.off[k];
      for (const [slug, n] of Object.entries(cnt)) put('nea_cj_fbi_hate_crime_offenders_count', y, slug, { n, value: n, request: req(`bias_section.offender_race ${slug}`) });
    }
  }
  return idx;
}
export function stateLookup(idx, status) {
  return (id, level, year, row) => {
    if (level !== 'state') return null;
    const kind = isStateShr(id) ? 'shr' : 'hate'; const st = status.get(`${kind}|${year}`) ?? 'not_run';
    if (st === 'missing') return { cacheMiss: true };
    if (st === 'blocked' || st === 'unavailable') return { unverifiable: 'source_blocked' };
    const e = idx.get(id)?.get(`state|31|${year}|${row.race}`);
    if (!e) return st === 'ok' ? { found: false, value: null, request: `${id} state ${year} ${row.race}: no value in the CDE response`, diag: 'value_without_origin_row' } : { unverifiable: st === 'nf' ? 'origin_not_published' : 'not_run_in_scope' };
    e.seen = true;
    const rule = e.omaha ? OMAHA_RULE : null;
    if (!e.rate) return { found: true, value: e.value, request: e.request, suppressByRule: rule };
    const den = row.ex && typeof row.ex.denominator === 'number' ? row.ex.denominator : null;
    if (!den) return { unverifiable: 'no_origin_rule_for_cell' };
    if (typeof row.ex.numerator === 'number' && row.ex.numerator !== e.n) idx.skipped.numerator_differs = (idx.skipped.numerator_differs || 0) + 1;
    return { found: true, value: (e.n / den) * 1e5, transform: 'rate_per_100k_served_denominator', directlyPublished: false, request: `${e.request} / served PEP population ${den} x 100,000`, suppressByRule: rule };
  };
}

// ---------------------------------------------------------------- state covered-population rates (the state arrest routes of fbi.mjs are in the cache already)
export function coveredPlan(levels) {
  if (!levels.includes('state')) return [];
  return [...W2A.fbiPlan(levels), ...COVERED_YEARS.map((y) => ({ key: `cov|${y}`, kind: 'cov', dataset: 'arrest/state/NE/all?type=counts', year: y, vintage: String(y), url: urls.cov(y) }))];
}
async function fetchCoveredItem(item, rec) { return item.kind === 'cov' ? get(item, rec, 'cov') : W2A.fetchFbiItem(item, rec); }
export function buildCoveredIndex(raw) {
  const base = W2A.buildFbiIndex(raw);   // the state arrest counts by race (fbi.mjs arithmetic): the numerator of the covered-population rate is the all-race count of the offense group
  const idx = new Map(); idx.skipped = { coverage_checked: 0, coverage_off: 0, denominator_checked: 0, denominator_off: 0 }; idx.coverage = new Map();
  for (const y of COVERED_YEARS) { const c = raw.get(`cov|${y}`)?.[0]; if (c) { const v = Object.values(c.cov).filter((x) => x !== null && x !== undefined); if (v.length) idx.coverage.set(y, Math.round((v.reduce((a, x) => a + x, 0) / v.length) * 100) / 100); } }
  const series = [['nea_cj_fbi_arrest_rate_per100k_covered_pop', 'nea_cj_fbi_arrest_rate_per100k'], ...Object.keys(W2A.GROUPS).map((g) => [`nea_cj_fbi_arrests_${g}_rate_per100k_covered_pop`, `nea_cj_fbi_arrests_${g}_rate_per100k`])];
  for (const [cid, bid] of series) {
    for (const y of COVERED_YEARS) {
      const e = base.get(bid)?.get(`state|31|${y}|all`); if (!e) continue;
      const m = idx.get(cid) ?? idx.set(cid, new Map()).get(cid);
      m.set(`state|31|${y}|all`, { level: 'state', n: e.n, rate: true, omaha: OMAHA_YEARS.has(y), request: `${e.request} (all-race count)` });
    }
  }
  return idx;
}
export function coveredLookup(idx, status) {
  return (id, level, year, row) => {
    if (level !== 'state' || row.race !== 'all') return null;
    const st = [...status].filter(([k]) => k === `all|${year}` || k.endsWith(`|${year}`) && k.startsWith('off|')).map(([, s]) => s);
    if (st.includes('missing')) return { cacheMiss: true };
    if (st.includes('blocked') || st.includes('unavailable')) return { unverifiable: 'source_blocked' };
    const e = idx.get(id)?.get(`state|31|${year}|all`);
    if (!e) return { found: false, value: null, request: `${id} state ${year}: no arrest count in the CDE responses`, diag: 'value_without_origin_row' };
    e.seen = true;
    const den = row.ex && typeof row.ex.denominator === 'number' ? row.ex.denominator : null;
    if (!den) return { unverifiable: 'no_origin_rule_for_cell' };
    // the denominator = PEP total x agency population coverage: coverage is re-derived from the monthly "Percent of Population Coverage" of the CDE and the PEP total is read from the row's own flag
    const flag = String(row.ex.quality_flag || ''); const pop = /PEP_total_population_(\d+)/.exec(flag); const served = /agency_population_coverage_pct=([\d.]+)/.exec(flag); const cov = idx.coverage.get(Number(year));
    if (cov !== undefined && served) { idx.skipped.coverage_checked++; if (Math.abs(cov - Number(served[1])) > 0.011) idx.skipped.coverage_off++; }
    if (cov !== undefined && pop) { idx.skipped.denominator_checked++; if (Math.abs(Number(pop[1]) * cov / 100 - den) > Math.max(2, Number(pop[1]) * 0.0001)) idx.skipped.denominator_off++; }
    if (typeof row.ex.numerator === 'number' && row.ex.numerator !== e.n) idx.skipped.numerator_differs = (idx.skipped.numerator_differs || 0) + 1;
    return { found: true, value: (e.n / den) * 1e5, transform: 'rate_per_100k_served_denominator', directlyPublished: false, request: `${e.request} / served covered-population denominator ${den} x 100,000`, suppressByRule: e.omaha ? OMAHA_RULE : null };
  };
}

// ---------------------------------------------------------------- NIBRS fold series: no generator, no origin rule
const nibrsLookup = () => () => ({ unverifiable: 'no_machine_spec' });

export const FAMILIES = [
  { name: 'fbi2-county', claims: isCounty, plan: countyPlan, fetchItem: fetchCountyItem, build: (raw) => buildCountyIndex(raw), lookup: countyLookup },
  { name: 'fbi2-state', claims: (id) => isStateShr(id) || isStateHate(id), plan: statePlan, fetchItem: fetchStateItem, build: (raw) => buildStateIndex(raw), lookup: stateLookup },
  { name: 'fbi2-covered', claims: isCovered, plan: coveredPlan, fetchItem: fetchCoveredItem, build: (raw) => buildCoveredIndex(raw), lookup: coveredLookup },
  { name: 'fbi2-nibrs', claims: isNibrs, plan: () => [], fetchItem: async () => ({ status: 'ok', rows: [] }), build: () => new Map(), lookup: nibrsLookup },
];
export const FBI2_ID_FAMILY = (id) => FAMILIES.find((f) => f.claims(id) && !W2A.isFbiId(id))?.name ?? null;

// ---------------------------------------------------------------- module interface (wave3b.mjs)
export const ids = (manifest) => Object.keys(manifest).filter((id) => ['fbi-cde', 'census-pep'].includes(manifest[id]?.origin?.system) && !manifest[id]?.origin?.backend && FBI2_ID_FAMILY(id));
/** ctx: { servedByLevel, ids, manifest, levels, years, rec, log, detail } */
export async function run(ctx) {
  _resetState(); ST.scope = new Set(ctx.ids);
  const was = isOffline();
  const out = await runFamilies({ families: FAMILIES, tag: 'fbi2', ...ctx });
  out.requests_summary = { transient_failures: ST.fails, circuit_breaker_tripped: ST.tripped };
  if (ST.tripped && !was) setOffline(false);
  return out;
}

// ---------------------------------------------------------------- recipes (lib/wave3b-recipe.mjs)
const dec = (e) => (Number.isInteger(e?.decimals) ? e.decimals : 0);
const rounding = (e) => ({ decimals: dec(e), tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' });
const KEY_NOTE = 'the api.data.gov key (DATA_GOV_API_KEY) is sent as the X-Api-Key header by the cache layer, never in the URL; the gateway answers 503 at times (retried with back-off)';
export function recipeFor(id, entry) {
  const fam = FBI2_ID_FAMILY(id); if (!fam) return null;
  if (entry?.origin?.system && !['fbi-cde', 'census-pep'].includes(entry.origin.system)) return null;
  const rate = /rate_per100k/.test(id);
  const base = { source: { system: 'fbi-cde', api: 'api.usa.gov/crime/fbi/cde', dataset: 'FBI Crime Data Explorer' }, rounding: rounding(entry), precision: { basis: 'administrative_count_no_margin', fields: [], note: 'agency-reported counts; no margin is published' } };
  if (fam === 'fbi2-county') {
    const kind = isCountyAll(id) ? 'all' : isCountyOff(id) ? 'off' : isCountyShr(id) ? 'shr' : 'hate';
    const route = { all: '/arrest/agency/{ORI}/all', off: '/arrest/agency/{ORI}/{offense id}', shr: '/shr/agency/{ORI}', hate: '/hate-crime/agency/{ORI}' }[kind];
    const g = kind === 'off' ? COUNTY_OFF_RX.exec(id)[1] : null;
    return { kind: 'fbi-county', recipe: { ...base,
      source: { ...base.source, api: `api.usa.gov/crime/fbi/cde${route}`, dataset: 'FBI CDE agency-level reports aggregated to county' },
      request: { template: `https://api.usa.gov/crime/fbi/cde${route}?type=totals&from={from}&to={to}`, credential_param: 'X-Api-Key', note: `${KEY_NOTE}; the agency list is /agency/byStateAbbr/NE; about 12,500 requests for the whole family, one every 600 ms` },
      vintage: { rule: 'served year = the last year of the pooled five-year window (2020 = 2016-2020, 2025 = 2021-2025)' },
      geography: { levels: ['county'], note: 'county of the reporting agency (single-county agencies; multi-county and "NOT SPECIFIED" agencies are left out; three tribal police agencies are assigned to the reservation seat county, as the generator does)' },
      selection: { windows: '01-2016..12-2020 and 01-2021..12-2025', route: kind, ...(g ? { offense_group: g, offense_ids: COUNTY_GROUPS[g].join(', ') } : {}) },
      transform: rate ? { id: 'per_1000', formula: 'pooled count (summed over the agencies of the county) / person-years of the PEP denominator carried on the served row x 100,000; hidden when the average population is under 100, for Douglas 2021-2025 (Omaha PD) and where no agency is mapped' } : { id: 'sum_of_lines', formula: 'sum over the agencies of the county, and over the offense ids of the group, of the race counts; Douglas 2021-2025 is hidden (Omaha PD not reporting 2021 to July 2023)' },
      generator: [...new Set(['scripts/data-pull/justice/03_fbi_cde_agency.py', kind === 'off' ? 'scripts/data-pull/justice/22_fbi_agency_offense.py' : kind === 'all' ? 'scripts/data-pull/justice/07_build_justice_files.py' : 'scripts/data-pull/justice/23_fbi_agency_shr_hate.py', kind === 'off' ? 'scripts/data-pull/justice/07e_build_fbi_offense_county.py' : kind === 'all' ? 'scripts/data-pull/justice/07_build_justice_files.py' : 'scripts/data-pull/justice/07f_build_fbi_shr_hate_county.py'])] } };
  }
  if (fam === 'fbi2-state') {
    const shr = isStateShr(id);
    return { kind: 'fbi-state-shr-hate', recipe: { ...base,
      source: { ...base.source, api: `api.usa.gov/crime/fbi/cde/${shr ? 'shr' : 'hate-crime'}/state/NE`, dataset: shr ? 'FBI CDE Supplementary Homicide Report' : 'FBI CDE hate crime' },
      request: { template: `https://api.usa.gov/crime/fbi/cde/${shr ? 'shr' : 'hate-crime'}/state/NE?type=totals&from=01-{year}&to=12-{year}`, credential_param: 'X-Api-Key', note: KEY_NOTE },
      vintage: { rule: 'served year = the calendar year of the request window' },
      geography: { levels: ['state'] },
      selection: shr ? { fields: 'victim.race, victim.ethnicity, offender.race, offender.ethnicity' } : { fields: 'incident_section.bias (anti-<group> incidents), bias_section.offender_race' },
      transform: rate ? { id: 'per_1000', formula: 'count / race-alone population x 100,000 (Census PEP denominator carried on the served row), rounded to 2 decimals' } : { id: 'published_value', formula: 'count as published; all = sum of the race categories (SHR) or of every anti-race / ethnicity bias (hate crime); 2021 to July 2023 hidden (Omaha PD)' },
      generator: shr ? ['scripts/data-pull/justice/17_fbi_shr_state.py', 'scripts/data-pull/justice/17b_build_fbi_shr_file.py'] : ['scripts/data-pull/justice/02_fbi_cde_state.py', 'scripts/data-pull/justice/07_build_justice_files.py', 'scripts/data-pull/justice/17c_fbi_hate_offender_state.py'] } };
  }
  if (fam === 'fbi2-covered') {
    return { kind: 'fbi-state-covered', recipe: { ...base,
      request: { template: 'https://api.usa.gov/crime/fbi/cde/arrest/state/NE/{all|offense id}?type=totals&from=01-{year}&to=12-{year}; .../arrest/state/NE/all?type=counts&from=01-{year}&to=12-{year}', credential_param: 'X-Api-Key', note: KEY_NOTE },
      vintage: { rule: 'served year = the calendar year of the request window (2010-2024)' },
      geography: { levels: ['state'] },
      selection: { measure: 'Arrestee Race (all-race count of the offense group); Percent of Population Coverage (monthly mean)' },
      transform: { id: 'per_1000', formula: 'all-race arrests / (PEP total population x mean agency population coverage) x 100,000; the denominator is carried on the served row and its coverage factor is re-derived from the monthly coverage' },
      generator: ['scripts/audits/apidata-verify/fixdata/fbi_rate_covered_population.cjs'] } };
  }
  return null;   // nibrs: no generator declares the pull, so no recipe can be written (the series stays a gap, honestly)
}
