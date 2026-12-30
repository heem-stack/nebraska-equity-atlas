// source-verify / lib / backends / cdc2-soda-core.mjs   (Wave 3B)
// Shared pieces of the Wave 3B CDC Socrata families (DHDS, VEHSS, NCHS births, vital deaths, BRFSS): the family factory (request plan -> index -> served-row lookup) and the small
// parsers the generators use. A family's `build(raw)` ports the ARITHMETIC AND ID RULES of its pull script (scripts/data-pull/...) onto the live SODA rows and returns
// Map(series -> Map(`${level}|${gid}|${year}|${race}` -> entry)), entry = { level, value, moe?, request, suppressByRule?, transform?, directlyPublished? }.
// Never writes public/data, never applies a fix, no credential (SODA is keyless).
import { sodaAll } from './cdc-core.mjs';

/** python float() on a SODA text field: blank / unparsable -> null */
export const fnum = (v) => { if (v === undefined || v === null) return null; const s = String(v).trim(); if (s === '') return null; const f = Number(s); return Number.isNaN(f) ? null : f; };
/** vital_deaths/_vd.py num(): sentinels and values at or below -999 are null */
export const vdNum = (v) => { if (v === undefined || v === null) return null; const s = String(v).trim(); if (['', 'NA', 'N/A', 'null', 'None', '.', '-', '*', '**', 'Suppressed', 'Unreliable'].includes(s)) return null; const f = Number(s.replace(/,/g, '')); return Number.isNaN(f) || f <= -999 ? null : f; };
/** python round(x, n) on the values these sources publish (ties on the exact binary value are the only difference and the comparison tolerance covers them) */
export const rnd = (x, n) => Number(x.toFixed(n));
/** half-width of a 95% interval, rounded: the `moe` the generators store */
export const halfWidth = (lo, hi, n, scale = 1) => (lo === null || hi === null ? null : rnd(((hi - lo) / 2) * scale, n));
export const SCALE_95_TO_90 = 1.645 / 1.96;
/** data standard rule zeroPctHighMoe (dd_common.apply_zero_pct_high_moe): a percent of exactly 0 whose published margin exceeds 9 points is served hidden (high_moe) */
export const ZERO_PCT_MAX_MOE_PTS = 9;
export const zeroPctRule = (value, moe) => (value === 0 && typeof moe === 'number' && Number.isFinite(moe) && moe > ZERO_PCT_MAX_MOE_PTS ? 'zero_pct_high_moe' : null);
export const slugify = (s, n = 1e9) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '').slice(0, n).replace(/^_+|_+$/g, '');

export const idxPut = (idx, series, key, e, { overwrite = false } = {}) => { const m = idx.get(series) ?? idx.set(series, new Map()).get(series); if (overwrite || !m.has(key)) m.set(key, e); };
export const entryKey = (level, gid, year, race) => `${level}|${gid}|${year}|${race}`;

/**
 * family factory. spec = {
 *   name, claims(id) -> bool,
 *   requests: [{ key, dataset, where, select?, order?, levels: ['state', ...], label, ids?(id) -> bool }],
 *   build(rawByKey: Map(key -> rows)) -> index }
 * The lookup needs every request that answers the served level (and the series, when a request has `ids`) to be 'ok'; a miss offline is a cache miss, a block is source_blocked.
 */
export function sodaFamily(spec) {
  const plan = (levels) => spec.requests.filter((r) => r.levels.some((l) => levels.includes(l))).map((r) => ({ ...r, kind: spec.name }));
  const fetchItem = (item, rec) => sodaAll({ dataset: item.dataset, where: item.where, select: item.select, order: item.order || ':id', vintage: `w3b-${item.dataset}`, rec, label: item.label || item.dataset });
  const lookup = (idx, status) => (id, level, year, row) => {
    const reqs = spec.requests.filter((r) => r.levels.includes(level) && (!r.ids || r.ids(id)));
    if (!reqs.length) return null;
    const sts = reqs.map((r) => status.get(r.key));
    if (sts.includes(undefined)) return null;                       // the request was not in this run's plan (level narrowed): not this run's work
    if (sts.includes('missing')) return { cacheMiss: true };
    if (sts.includes('blocked')) return { unverifiable: 'source_blocked' };
    const bad = sts.find((s) => s !== 'ok'); if (bad) return { unverifiable: bad === 'nf' ? 'origin_not_published' : 'not_run_in_scope' };
    const e = idx.get(id)?.get(entryKey(level, row.gid, year, row.race));
    if (!e) return { found: false, value: null, request: `${id} ${level} ${row.gid} ${year} ${row.race}: no record in the origin response`, diag: 'value_without_origin_row' };
    e.seen = true;
    return { found: typeof e.value === 'number', value: e.value, moe: e.moe ?? null, transform: e.transform || null, directlyPublished: e.directlyPublished !== false, request: e.request, suppressByRule: e.suppressByRule || null, originCi: e.ci === true };
  };
  return { name: spec.name, claims: spec.claims, plan, fetchItem, build: spec.build, lookup, requests: spec.requests };
}

/** county and tract id sets of the site crosswalk (the same references the generators read); injected by the caller so tests need no files */
export const countyNameToFips = (counties) => new Map([...counties].map(([id, name]) => [name, id]));
