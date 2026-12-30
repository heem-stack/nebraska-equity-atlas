// source-verify / lib / backends / cdc2-epht.mjs   (Wave 3B)
// CDC National Environmental Public Health Tracking Network API (ephtracking.cdc.gov/apigateway/api/v1, keyless): community-water-system (CWS) contaminant series, private-well tract
// series, childhood blood lead, radon test results and the state CWS counts. Generators: scripts/data-pull/environment/water_epht_fetch.py (the raw call) and pull_water_epht.py (the
// aggregation). This module re-derives every served cell from LIVE getCoreHolder responses with its own parser and aggregation:
//   * a CWS county value is computed from the system rows of the county-year (one row per system: PWS id, annual mean, population served, MCL category): systems tested = distinct
//     systems with a numeric mean, systems over the limit = category 'Greater than MCL', max = highest annual mean, shares = 100 x over / tested (systems) or 100 x pop over / pop
//     tested (people), wmean = sum(pop x mean) / sum(pop). A multi-county system appears in each county the API lists it under. Rule ported from the generator, applied as documented.
//   * lead, radon, wells and state series are published values (wells: measure 1583 is published as a 0-1 fraction and served x 100).
// REQUEST VOLUME (decided before the fill): every request is one of the generator's own shapes, chunked the same way (93 counties in one call, 200 tracts per call, state 31), plus one
// stratificationlevel lookup per (measure, geography type); the whole plan is 10 CWS + 3 lead + 10 radon + 2 state measures (25 county / state calls, 25 lookups) and 4 well measures
// x (chunks of 200 tracts) + 4 lookups: about 75 requests. The API throttles by answering HTTP 200 with a JSON body {code: 429}; that body is never cached and never retried (the host is
// marked blocked for the rest of the run, the cells report source_blocked). The gap between live requests is 30 s (the generator used 5 s and met the throttle: a 9 s gap did too).
import { smallGet } from './small-common.mjs';
import { geoRefs } from './cdc-core.mjs';

export const EPHT_SOURCE = 'epht';
export const EPHT_SYSTEM = 'cdc-socrata';
export const EPHT_GAP_MS = Number(process.env.EPHT_GAP_MS) > 0 ? Number(process.env.EPHT_GAP_MS) : 30000;   // a later, slower pass over what a throttle left open sets EPHT_GAP_MS (the default 30 s met the throttle after 28 requests)
const B = 'https://ephtracking.cdc.gov/apigateway/api/v1';
const YEARS = Array.from({ length: 26 }, (_, i) => 2000 + i).join(',');   // unknown years are skipped by the server; 1990-1999 hold nothing for these measures
const COUNTY_ITEMS = Array.from({ length: 93 }, (_, i) => 31000 + 2 * i + 1);
const TRACT_CHUNK = 200;
const GEO = { state: 1, county: 2, tract: 7 };

// key -> [measure, limit text, main (share and weighted-mean series exist)]
export const CWS = {
  arsenic: [769, true], nitrate: [776, true], uranium: [822, true], radium: [817, true], tthm: [783, true], haa5: [790, true],
  atrazine: [797, false], dehp: [802, false], pce: [807, false], tce: [812, false],
};
const CWS_STATS = ['systems_tested', 'systems_over_mcl', 'max', 'over_mcl_share', 'people_over_mcl_share', 'wmean'];
const CWS_ID_RX = /^nea_env_water_(arsenic|nitrate|uranium|radium|tthm|haa5|atrazine|dehp|pce|tce)_(systems_tested|systems_over_mcl|max|over_mcl_share|people_over_mcl_share|wmean)$/;
export const cwsParts = (id) => { const m = CWS_ID_RX.exec(id); if (!m) return null; const [key, stat] = [m[1], m[2]]; return (CWS[key][1] || ['systems_tested', 'systems_over_mcl', 'max'].includes(stat)) ? { key, stat, measure: CWS[key][0] } : null; };
export const LEAD = { nea_env_lead_children_tested: 1155, nea_env_lead_bll_3_5: 1534, nea_env_lead_bll_5: 1156 };
export const RADON = {
  nea_env_radon_tests_state: 742, nea_env_radon_median_state: 747, nea_env_radon_max_state: 748, nea_env_radon_mean_state: 1132, nea_env_radon_tests_lab: 843,
  nea_env_radon_tests_10yr_lab: 864, nea_env_radon_test_rate_lab: 865, nea_env_radon_median_10yr_lab: 870, nea_env_radon_max_10yr_lab: 871, nea_env_radon_mean_10yr_lab: 971,
};
export const WELLS = { nea_env_water_well_people: [1582, 2010], nea_env_water_well_share: [1583, 2010], nea_env_water_well_nitrate: [1584, 2024], nea_env_water_well_arsenic_prob: [1585, 2024] };
export const STATE = { nea_env_water_cws_systems_epht: 873, nea_env_water_cws_people_epht: 129 };

export const isCwsId = (id) => !!cwsParts(id);
export const isLeadId = (id) => Object.hasOwn(LEAD, id);
export const isRadonId = (id) => Object.hasOwn(RADON, id);
export const isWellsId = (id) => Object.hasOwn(WELLS, id);
export const isStateId = (id) => Object.hasOwn(STATE, id);

// ---------------------------------------------------------------- parsing (own code, not the generator's)
/** '1,342.58' / '0.32%' / '12.4' -> number; null for 'No Data', 'Suppressed', 'Data Not Available', '' ... */
export function fnum(s) {
  if (s === undefined || s === null) return null;
  const t = String(s).replace(/,/g, '').replace(/%/g, '').trim();
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}
const rollover = (r) => { const d = {}; for (const t of r.rollover || []) { const i = String(t).indexOf(':'); if (i > 0) d[String(t).slice(0, i).trim()] = String(t).slice(i + 1).trim(); } return d; };

/** the Nebraska rows of a getCoreHolder body: every array of rows that carry a geoId, minus rows of another state (the API answered Jefferson County KS under 31095) */
export function tableRows(body, level) {
  if (!body || typeof body !== 'object') return [];
  const out = [];
  for (const v of Object.values(body)) {
    if (!Array.isArray(v)) continue;
    for (const r of v) {
      if (!r || typeof r !== 'object' || r.geoId === undefined) continue;
      if (r.parentGeo && r.parentGeo !== 'Nebraska') continue;
      if (r.parentGeoId !== undefined && r.parentGeoId !== null && String(r.parentGeoId) !== '31') continue;
      if (level === 'county' && !String(r.title ?? ', NE').endsWith(', NE')) continue;
      out.push(r);
    }
  }
  return out;
}

/** deduped system-year rows of a CWS measure: [{ geo, year, pwsid, value, pop, over }] */
export function cwsSystemRows(body) {
  const seen = new Set(); const out = [];
  for (const r of tableRows(body, 'county')) {
    const ro = rollover(r);
    const pw = r.pwsId || ro['PWS ID']; const v = fnum(r.dataValue);
    if (!pw || v === null) continue;
    const k = `${r.geoId}|${r.temporal}|${pw}`; if (seen.has(k)) continue; seen.add(k);
    const pop = fnum(r.populationServed ?? (ro['Population Served'] || '').replace(/,/g, ''));
    out.push({ geo: String(r.geoId), year: Number(r.temporal), pwsid: pw, value: v, pop, over: r.category === 'Greater than MCL' });
  }
  return out;
}

/** per (county, year) statistics of the system rows */
export function cwsStats(rows) {
  const by = new Map();
  for (const r of rows) { const k = `${r.geo}|${r.year}`; (by.get(k) ?? by.set(k, []).get(k)).push(r); }
  const out = new Map();
  for (const [k, rs] of by) {
    const over = rs.filter((r) => r.over); const withPop = rs.filter((r) => r.pop); const popTotal = withPop.reduce((a, r) => a + r.pop, 0);
    out.set(k, {
      tested: rs.length, over: over.length, max: Math.max(...rs.map((r) => r.value)),
      share: (100 * over.length) / rs.length,
      peopleShare: popTotal ? (100 * over.reduce((a, r) => a + (r.pop || 0), 0)) / popTotal : null,
      wmean: popTotal ? withPop.reduce((a, r) => a + r.pop * r.value, 0) / popTotal : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------- fetching
export const rejectThrottle = (b) => (b && typeof b === 'object' && !Array.isArray(b) && 'apiToken' in b && [429, 500, 502, 503, 504].includes(b.code) ? `EPHT answered code ${b.code}: ${String(b.message || '').slice(0, 80)}` : null);
const get = (vintage, url) => smallGet({ source: EPHT_SOURCE, vintage: String(vintage), url, gapMs: EPHT_GAP_MS, rejectBody: rejectThrottle });
const strats = new Map();
async function plainStrat(measure, geo) {
  const k = `${measure}|${geo}`;
  if (!strats.has(k)) {
    const r = await get(measure, `${B}/stratificationlevel/${measure}/${geo}/0`);
    let id = null;
    if (r.status === 'ok' && Array.isArray(r.body)) id = (r.body.find((s) => s && s.geographicTypeId === geo && (!s.stratificationType || s.stratificationType.length === 0)) || {}).id ?? null;
    strats.set(k, { status: r.status === 'ok' ? (id === null ? 'nf' : 'ok') : r.status, id, fetched_at: r.fetched_at, from: r.from });
  }
  return strats.get(k);
}
export const _resetStratsForTest = () => strats.clear();

async function fetchEpht(item, rec) {
  const st = await plainStrat(item.measure, item.geo);
  if (st.status !== 'ok') return { status: st.status, rows: [], requests: 1, fetched_at: st.fetched_at };
  const url = `${B}/getCoreHolder/${item.measure}/${st.id}/${item.geo}/${item.items.join(',')}/${YEARS}/0/0`;
  const r = await get(item.measure, url);
  rec?.noteOrigin('cdc-epht', item.dataset, item.measure, r.fetched_at, r.from);
  let status = r.status;
  if (status === 'ok' && (!r.body || typeof r.body !== 'object' || (typeof r.body.code === 'number' && r.body.code !== 200 && tableRows(r.body, 'county').length === 0 && !Object.values(r.body).some(Array.isArray)))) status = 'nf';   // an in-body error (code 400 ...) is "the origin does not answer"
  return { status, rows: status === 'ok' ? [r.body] : [], requests: 2, fetched_at: r.fetched_at };
}

function items(levels, fam) {
  const L = (x) => levels.includes(x);
  const p = [];
  if (fam === 'cws' && L('county')) for (const [key, [m]] of Object.entries(CWS)) p.push({ key: `cws|${m}`, dataset: `EPHT ${m} CWS ${key} county`, measure: m, geo: GEO.county, items: COUNTY_ITEMS });
  if (fam === 'lead' && L('county')) for (const m of Object.values(LEAD)) p.push({ key: `lead|${m}`, dataset: `EPHT ${m} blood lead county`, measure: m, geo: GEO.county, items: COUNTY_ITEMS });
  if (fam === 'radon' && L('county')) for (const m of Object.values(RADON)) p.push({ key: `radon|${m}`, dataset: `EPHT ${m} radon county`, measure: m, geo: GEO.county, items: COUNTY_ITEMS });
  if (fam === 'state' && L('state')) for (const m of Object.values(STATE)) p.push({ key: `state|${m}`, dataset: `EPHT ${m} CWS count state`, measure: m, geo: GEO.state, items: [31] });
  if (fam === 'wells' && L('tract')) {
    const tracts = [...geoRefs().tracts].sort();
    for (const [m] of Object.values(WELLS)) for (let i = 0; i * TRACT_CHUNK < tracts.length; i++) p.push({ key: `wells|${m}|${i}`, dataset: `EPHT ${m} private wells tract chunk ${i}`, measure: m, geo: GEO.tract, items: tracts.slice(i * TRACT_CHUNK, (i + 1) * TRACT_CHUNK).map(Number) });
  }
  return p;
}

// ---------------------------------------------------------------- index
const reqText = (m, extra = '') => `ephtracking.cdc.gov/apigateway/api/v1/getCoreHolder/${m} ${extra}`.trim();
function put(idx, series, level, gid, year, e) { const m = idx.get(series) ?? idx.set(series, new Map()).get(series); const k = `${level}|${gid}|${year}`; if (m.has(k)) { m.get(k).dup = true; return; } m.set(k, { level, ...e }); }

export function buildCwsIndex(raw, refs) {
  const idx = new Map();
  for (const [key, [m, main]] of Object.entries(CWS)) {
    const bodies = raw.get(`cws|${m}`) ?? [];
    const rows = bodies.flatMap((b) => cwsSystemRows(b)).filter((r) => refs.counties.has(r.geo));
    const stats = cwsStats(rows);
    for (const [k, s] of stats) {
      const [gid, y] = k.split('|'); const request = reqText(m, `measure ${m} (${key}) county system rows aggregated`);
      const base = { request, directlyPublished: false };
      put(idx, `nea_env_water_${key}_systems_tested`, 'county', gid, y, { ...base, value: s.tested, transform: 'count_of_system_rows' });
      put(idx, `nea_env_water_${key}_systems_over_mcl`, 'county', gid, y, { ...base, value: s.over, transform: 'count_of_systems_over_mcl' });
      put(idx, `nea_env_water_${key}_max`, 'county', gid, y, { ...base, value: s.max, transform: 'max_of_system_annual_means' });
      if (main) {
        put(idx, `nea_env_water_${key}_over_mcl_share`, 'county', gid, y, { ...base, value: s.share, transform: 'share_of_systems_over_mcl' });
        if (s.peopleShare !== null) put(idx, `nea_env_water_${key}_people_over_mcl_share`, 'county', gid, y, { ...base, value: s.peopleShare, transform: 'share_of_population_served_over_mcl' });
        if (s.wmean !== null) put(idx, `nea_env_water_${key}_wmean`, 'county', gid, y, { ...base, value: s.wmean, transform: 'population_weighted_mean' });
      }
    }
  }
  return idx;
}

function publishedIndex(raw, ids, level, keyOf, refsHas, valueOf = (v) => v, transform = null) {
  const idx = new Map();
  for (const [series, spec] of Object.entries(ids)) {
    const m = Array.isArray(spec) ? spec[0] : spec;
    for (const body of keyOf(m).flatMap((k) => raw.get(k) ?? [])) {
      for (const r of tableRows(body, level)) {
        const gid = String(r.geoId); if (!refsHas(gid)) continue;
        const year = Array.isArray(spec) ? (Number.isFinite(Number(r.temporal)) && r.temporal !== null && r.temporal !== undefined ? Number(r.temporal) : spec[1]) : Number(r.temporal);
        const v = fnum(r.dataValue);
        put(idx, series, level, gid, year, { value: v === null ? null : valueOf(v, series), request: reqText(m, `measure ${m} ${level} ${gid} ${year}`), directlyPublished: transform === null, transform, display: r.displayValue ?? null });
      }
    }
  }
  return idx;
}
export const buildLeadIndex = (raw, refs) => publishedIndex(raw, LEAD, 'county', (m) => [`lead|${m}`], (g) => refs.counties.has(g));
export const buildRadonIndex = (raw, refs) => publishedIndex(raw, RADON, 'county', (m) => [`radon|${m}`], (g) => refs.counties.has(g));
export const buildStateIndex = (raw) => publishedIndex(raw, STATE, 'state', (m) => [`state|${m}`], (g) => g === '31');
export function buildWellsIndex(raw, refs) {
  const keysOf = (m) => [...raw.keys()].filter((k) => k.startsWith(`wells|${m}|`));
  return publishedIndex(raw, WELLS, 'tract', keysOf, (g) => refs.tracts.has(g), (v, series) => (series === 'nea_env_water_well_share' ? v * 100 : v), null);
}

// ---------------------------------------------------------------- lookup
function mkLookup(level, keysOf, transformOf = null) {
  return (idx, status) => (id, lvl, year, row) => {
    if (lvl !== level) return null;
    const ks = keysOf(id, status);
    const bad = ks.map((k) => status.get(k) ?? 'not_run').filter((s) => s !== 'ok');
    if (!ks.length) return { unverifiable: 'not_run_in_scope' };
    if (bad.includes('missing')) return { cacheMiss: true };
    if (bad.includes('blocked')) return { unverifiable: 'source_blocked' };
    if (bad.length) return { unverifiable: bad.includes('nf') ? 'origin_not_published' : 'not_run_in_scope' };
    const e = idx.get(id)?.get(`${level}|${row.gid}|${year}`);
    if (!e) return { found: false, value: null, request: `${id} ${level} ${row.gid} ${year}: no row in the EPHT response`, diag: 'value_without_origin_row' };
    e.seen = true;
    if (e.dup) return { unverifiable: 'no_origin_rule_for_cell' };   // two origin rows for one key: nothing to choose between
    const tr = transformOf ? transformOf(id, e) : e.transform;
    return { found: e.value !== null, value: e.value, moe: null, transform: tr || null, directlyPublished: e.directlyPublished !== false, request: e.request, note: e.display ? `display=${e.display}` : '' };
  };
}
const keysByPrefix = (prefix) => (id, status) => [...status.keys()].filter((k) => k.startsWith(prefix));
export const cwsLookup = mkLookup('county', (id) => (cwsParts(id) ? [`cws|${cwsParts(id).measure}`] : []));
export const leadLookup = mkLookup('county', (id) => (isLeadId(id) ? [`lead|${LEAD[id]}`] : []));
export const radonLookup = mkLookup('county', (id) => (isRadonId(id) ? [`radon|${RADON[id]}`] : []));
export const stateLookup = mkLookup('state', (id) => (isStateId(id) ? [`state|${STATE[id]}`] : []));
export const wellsLookup = mkLookup('tract', (id, status) => (isWellsId(id) ? keysByPrefix(`wells|${WELLS[id][0]}|`)(id, status) : []), (id) => (id === 'nea_env_water_well_share' ? 'fraction_x100' : null));

export const FAMILIES = [
  { name: 'epht-cws', claims: isCwsId, plan: (l) => items(l, 'cws'), fetchItem: fetchEpht, build: (raw) => buildCwsIndex(raw, geoRefs()), lookup: cwsLookup },
  { name: 'epht-lead', claims: isLeadId, plan: (l) => items(l, 'lead'), fetchItem: fetchEpht, build: (raw) => buildLeadIndex(raw, geoRefs()), lookup: leadLookup },
  { name: 'epht-radon', claims: isRadonId, plan: (l) => items(l, 'radon'), fetchItem: fetchEpht, build: (raw) => buildRadonIndex(raw, geoRefs()), lookup: radonLookup },
  { name: 'epht-wells', claims: isWellsId, plan: (l) => items(l, 'wells'), fetchItem: fetchEpht, build: (raw) => buildWellsIndex(raw, geoRefs()), lookup: wellsLookup },
  { name: 'epht-state', claims: isStateId, plan: (l) => items(l, 'state'), fetchItem: fetchEpht, build: (raw) => buildStateIndex(raw), lookup: stateLookup },
];

// ---------------------------------------------------------------- recipes
const dec = (e) => (Number.isInteger(e?.decimals) ? e.decimals : 0);
const rounding = (e) => ({ decimals: dec(e), tolerance: 'half a unit of the larger of the registry decimals and the decimals the served value is written with' });
const TEMPLATE = 'https://ephtracking.cdc.gov/apigateway/api/v1/getCoreHolder/{measure}/{stratification}/{geographic_type}/{items}/{years}/0/0';
const SRC = (dataset) => ({ system: 'cdc-socrata', api: 'ephtracking.cdc.gov/apigateway/api/v1 (CDC Environmental Public Health Tracking Network, keyless)', dataset });
export function recipeFor(id, entry) {
  const gen = ['scripts/data-pull/environment/water_epht_fetch.py', 'scripts/data-pull/environment/pull_water_epht.py'];
  const cws = cwsParts(id);
  if (cws) {
    const formula = { systems_tested: 'count of community water systems with a numeric annual mean in the county-year', systems_over_mcl: 'count of those systems whose category is "Greater than MCL"', max: 'highest system annual mean in the county-year', over_mcl_share: '100 x systems over the limit / systems tested', people_over_mcl_share: '100 x population served by systems over the limit / population served by systems tested', wmean: 'sum(population served x annual mean) / sum(population served) over the systems of the county-year' }[cws.stat];
    return { kind: 'epht-cws', recipe: { source: SRC(`measure ${cws.measure} (${cws.key}), community water system annual mean by county`), request: { template: TEMPLATE, note: 'geographic type 2 (county), stratification from /stratificationlevel/{measure}/2/0 (the level with no stratification type), 93 Nebraska counties in one call; the API throttles with HTTP 200 and {code: 429}' }, vintage: { rule: 'served year = the report year of the system row (2012-2021)' }, geography: { levels: ['county'], note: 'a system serving several counties is listed under each county' }, selection: { measure: cws.measure, contaminant: cws.key, statistic: cws.stat, rows: 'cwsTableResult rows with parent state Nebraska, one per PWS id and year' }, transform: { id: cws.stat === 'max' ? 'other' : /share/.test(cws.stat) ? 'share_pct' : cws.stat === 'wmean' ? 'other' : 'sum_of_lines', formula }, rounding: rounding(entry), precision: { basis: 'administrative_no_margin', fields: [], note: 'administrative measure; no margin is published' }, generator: gen } };
  }
  const simple = (dataset, formula, levels, extra = {}) => ({ source: SRC(dataset), request: { template: TEMPLATE, note: 'stratification from /stratificationlevel/{measure}/{geographic_type}/0 (no stratification type); the API throttles with HTTP 200 and {code: 429}' }, vintage: { rule: extra.vintage || 'served year = the temporal value of the published row' }, geography: { levels }, selection: extra.selection || {}, transform: { id: extra.transform || 'published_value', formula }, rounding: rounding(entry), precision: { basis: 'administrative_no_margin', fields: [], note: 'no margin of error is published' }, generator: gen });
  if (isLeadId(id)) return { kind: 'epht-lead', recipe: simple(`measure ${LEAD[id]} childhood blood lead by county`, 'dataValue as published (percent); a source-suppressed county-year is served empty', ['county'], { selection: { measure: LEAD[id] } }) };
  if (isRadonId(id)) return { kind: 'epht-radon', recipe: simple(`measure ${RADON[id]} radon test results by county`, 'dataValue as published (count, median, mean, maximum in picocuries per liter, or tests per 10,000 housing units)', ['county'], { selection: { measure: RADON[id] } }) };
  if (isStateId(id)) return { kind: 'epht-state', recipe: simple(`measure ${STATE[id]} community water systems, Nebraska`, 'dataValue as published (state count)', ['state'], { selection: { measure: STATE[id] } }) };
  if (isWellsId(id)) { const [m, yr] = WELLS[id]; return { kind: 'epht-wells', recipe: simple(`measure ${m} private well data (USGS models), tract`, id === 'nea_env_water_well_share' ? 'dataValue (published as a 0-1 fraction) x 100, served as a percent' : 'dataValue as published', ['tract'], { selection: { measure: m }, vintage: `served year = ${yr} (the vintage of the tract model: ${yr === 2010 ? '2010 census-based well dependence' : 'USGS model 2024'})`, transform: id === 'nea_env_water_well_share' ? 'other' : 'published_value' }) }; }
  return null;
}
