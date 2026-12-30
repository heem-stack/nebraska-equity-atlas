// source-verify / lib / backends / cdc-core.mjs   (Wave 2A)
// Shared pieces of the CDC Socrata (data.cdc.gov SODA) backend: the paged read-through client, the geography helpers the generators use, and the generic
// "served cell against an origin index" comparison. The origin index of each family (PLACES, Heart Disease Atlas, EPHT, ...) is built by its own module from the
// live API rows; nothing here knows a dataset. Never writes public/data, never applies a fix, never touches a credential (SODA is keyless for these datasets).
import fs from 'node:fs';
import path from 'node:path';
import { cachedGet } from '../cache.mjs';
import { compareCell, STATUS } from '../compare.mjs';
import { PUBLIC_DATA } from '../paths.mjs';

export const SOCRATA_SOURCE = 'cdc';                  // cache sub-folder and rate bucket
export const SOCRATA_SYSTEM = 'cdc-socrata';
export const SODA_GAP_MS = 400;                       // 2.5 requests per second at most for this source (the machine-wide limit is 3 per second)
const PAGE = 50000;

const stripBom = (t) => t.replace(/^\uFEFF/, '');
const readJson = (f) => JSON.parse(stripBom(fs.readFileSync(f, 'utf8')));

/** credential-free SODA URL; params are sorted so the cache key does not depend on object order */
export function sodaUrl({ host = 'data.cdc.gov', dataset, select, where, order = ':id', limit = PAGE, offset = 0, extra = {} }) {
  const p = new URLSearchParams();
  if (select) p.set('$select', select);
  if (where) p.set('$where', where);
  p.set('$order', order);
  p.set('$limit', String(limit));
  if (offset) p.set('$offset', String(offset));
  for (const [k, v] of Object.entries(extra).sort()) p.set(k, String(v));
  return `https://${host}/resource/${dataset}.json?${p.toString()}`;
}

/**
 * All rows of a SODA query, paged through the read-through cache (one cache record per page). Returns { status, rows, fetched_at, requests, from }.
 * status: 'ok' | 'nf' (the dataset or the query is not answered: 404 / 400) | 'missing' (offline cache miss) | 'blocked' (403 or 429: nothing is retried).
 */
export async function sodaAll({ vintage, rec = null, label = null, ...q }) {
  const rows = []; let fetched_at = null; let requests = 0; let from = 'verify';
  for (let offset = 0; ; offset += PAGE) {
    const url = sodaUrl({ ...q, offset });
    const r = await cachedGet({ source: SOCRATA_SOURCE, vintage: String(vintage ?? q.dataset), url, gapMs: SODA_GAP_MS });
    requests++;
    if (r.status !== 'ok' || !Array.isArray(r.body)) return { status: r.status === 'ok' ? 'nf' : r.status, rows: [], fetched_at: r.fetched_at, requests, from: r.from };
    rec?.noteOrigin(SOCRATA_SYSTEM, label || q.dataset, vintage ?? q.dataset, r.fetched_at, r.from);
    if (r.from === 'live') from = 'live';
    if (r.fetched_at && (!fetched_at || r.fetched_at > fetched_at)) fetched_at = r.fetched_at;
    for (const x of r.body) rows.push(x);
    if (r.body.length < PAGE) break;
  }
  return { status: 'ok', rows, fetched_at, requests, from };
}

// ---------------------------------------------------------------- geography helpers (the references the generators read; inputs, not outputs)
let _geo = null;
export function geoRefs() {
  if (_geo) return _geo;
  const bridge = new Map(readJson(path.join(PUBLIC_DATA, 'geo_place_bridge.json')).map((x) => [x.place_fips, x]));   // place_fips -> { city_id, name }
  const cw = readJson(path.join(PUBLIC_DATA, 'geo_crosswalk.json'));
  const zctas = new Set(cw.filter((r) => r.geography_type === 'zcta').map((r) => r.geography_id));
  const tracts = new Set(cw.filter((r) => r.geography_type === 'tract').map((r) => r.geography_id));
  const counties = new Map(cw.filter((r) => r.geography_type === 'county').map((r) => [r.geography_id, r.name]));
  const countyByName = new Map([...counties].map(([id, name]) => [name.split(' County')[0], id]));
  _geo = { bridge, zctas, tracts, counties, countyByName };
  return _geo;
}
export const _setGeoRefsForTest = (g) => { _geo = g; };

/** the served geography id of one SODA record at a level, following the generators (pull_places*.py): null when the generator would drop the row */
export function placesGid(level, d, geo = geoRefs()) {
  if (level === 'county') {
    const loc = d.locationid || geo.countyByName.get(String(d.locationname || '').replace(' County', ''));
    return loc || null;
  }
  if (level === 'place') { const b = geo.bridge.get(d.locationid); return b ? b.city_id : null; }
  if (level === 'zcta') { const loc = String(d.locationname).length === 5 ? d.locationname : d.locationid; return geo.zctas.has(loc) ? loc : null; }
  return d.locationid || null;   // tract
}

// ---------------------------------------------------------------- generic comparison
/**
 * served = [{ id, level, year, rows: [{ gid, race, meas, value, s, why, moe }] }]
 * lookup(id, level, year, row) -> null (no origin rule for the row) | { cacheMiss: true } | { found, value, moe?, transform?, directlyPublished?, request, diag?, suppressByRule? }
 * meta: Map(id -> { decimals }). Reverse check: opts.onServed(id, level, year, row) is called for every served row (the family builds its own "origin cells without a served row" list).
 */
export function verifyIndexed({ served, lookup, rec, meta = new Map(), backend = 'cdc', detail = null }) {
  for (const grp of served) {
    const { id, level, year } = grp; const decimals = meta.get(id)?.decimals ?? null;
    for (const r of grp.rows) {
      const o = lookup(id, level, String(year), r);
      if (!o) { rec.unverifiableCell({ id, level, year, served: r, reason: 'no_origin_rule_for_cell' }); continue; }
      if (o.cacheMiss) { rec.unverifiableCell({ id, level, year, served: r, reason: 'cache_miss_offline' }); continue; }
      if (o.unverifiable) { rec.unverifiableCell({ id, level, year, served: r, reason: o.unverifiable }); continue; }
      const origin = { found: !!o.found, value: o.found ? o.value : null, moe: o.moe ?? null, directlyPublished: o.directlyPublished !== false, transform: o.transform || null, suppressByRule: o.suppressByRule || null };
      const res = compareCell({ served: { value: r.value, suppressed: r.s > 0, reason: r.why, moe: typeof r.moe === 'number' ? r.moe : null, decimals }, origin, backend });
      if (detail) { const d = (detail[id] ??= { cells: 0, moe_served_without_origin_ci: 0, origin_ci_not_served: 0 }); d.cells++; const hidden = r.s > 0 || r.value === null; if (!hidden && o.found) { if (typeof r.moe === 'number' && origin.moe === null && !o.originCi) d.moe_served_without_origin_ci++; if (typeof r.moe !== 'number' && (origin.moe !== null || o.originCi)) d.origin_ci_not_served++; } }
      rec.cell({ id, level, year, gid: r.gid, race: r.race, served: r, res, origin, request: o.request, diag: res.status === STATUS.MISMATCH ? { root_cause: o.diag || (!o.found ? 'value_without_origin_row' : res.sub), severity: null, note: o.note || (r.meas ? `measure=${r.meas}` : '') } : null });
    }
  }
}

/**
 * Generic family runner shared by the Wave 2A API backends (CDC Socrata, CMS data-api, ...).
 * family = { name, claims(id), plan(levels) -> items[{ key, dataset, ... }], fetchItem(item, rec) -> { status, rows, requests }, build(rawByKey) -> index, lookup(index, statusByKey) -> fn }
 * servedByLevel: Map(level -> Map(year -> Map(id -> rows))). Returns { name: { plan, status, requests, origin_cells_without_served_row, skipped } }.
 */
export async function runFamilies({ families, servedByLevel, ids, manifest, levels, years, rec, log, detail, tag = 'api' }) {
  const out = {};
  for (const fam of families) {
    const famIds = new Set(ids.filter((id) => fam.claims(id)));
    if (!famIds.size) continue;
    const plan = fam.plan(levels);
    const raw = new Map(); const status = new Map(); let requests = 0;
    for (const item of plan) {
      const r = await fam.fetchItem(item, rec);
      status.set(item.key, r.status); raw.set(item.key, r.rows ?? []); requests += r.requests ?? 0;
      log(`${tag} ${fam.name} ${item.key} ${item.dataset || ''} -> ${r.status} ${r.rows?.length ?? 0} rows`);
    }
    const index = fam.build(raw);
    const lookup = fam.lookup(index, status);
    const meta = new Map([...famIds].map((id) => [id, { decimals: manifest[id].decimals }]));
    for (const level of levels) {
      const L = servedByLevel.get(level); if (!L) continue;
      for (const year of [...L.keys()].sort()) {
        if (years && !years.includes(String(year))) continue;
        const served = [...L.get(year)].filter(([id]) => famIds.has(id)).map(([id, rows]) => ({ id, level, year: String(year), rows }));
        if (served.length) verifyIndexed({ served, lookup, rec, meta, detail });
      }
      log(`${tag} ${fam.name} ${level} done`);
    }
    // reverse check: origin cells the generator would publish (in the levels of this run) that no served row used; keys of the second (age-adjusted) candidate of a fold series are not cells
    const unserved = {}; const unservedHidden = {};   // origin cells with a value, and origin cells the origin itself withholds (the generator writes those as suppressed rows; the shard tree keeps none)
    for (const [series, m] of index) { if (!famIds.has(series) || !(m instanceof Map)) continue; let n = 0, h = 0; for (const [k, e] of m) if (!e.seen && levels.includes(e.level) && !k.startsWith('R0age|')) { if (e.value === null) h++; else n++; } if (n) unserved[series] = n; if (h) unservedHidden[series] = h; }
    out[fam.name] = { plan: plan.length, status: Object.fromEntries(status), requests, origin_cells_with_value_without_served_row: unserved, origin_withheld_cells_without_served_row: unservedHidden, skipped: index.skipped || null };
  }
  return out;
}

export { STATUS };
