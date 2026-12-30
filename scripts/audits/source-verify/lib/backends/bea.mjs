// source-verify / lib / backends / bea.mjs
// BEA Regional Economic Accounts, re-derived from the BEA Regional API (https://apps.bea.gov/api/data, dataset Regional, method GetData).
// Series -> (table, line, geography, unit multiplier / numerator and denominator) comes from manifest/bea-specs.json (generated from the pull's own
// metadata by build-bea-specs.mjs, each entry names the table and line the bulk-file pipeline staged). Same cache, same comparison, same statuses as
// the ACS and censusds backends. Exhaustive: every served cell of every API-obtainable series is looked up in the API response; nothing is sampled.
//
// API facts this module is built around (checked live, 2026-12-27):
//  * LineCode=ALL accepts exactly ONE geography ("Only one geography can be submitted when LineCode value= ALL", error 41); a comma list of
//    geographies needs a single LineCode (or a list of lines). So the request plan is: state = one request per table (LineCode=ALL, GeoFips=31000);
//    county = one request per line over all 93 counties, or one request per county with LineCode=ALL when there are more lines than counties.
//  * DataValue carries thousands separators in some tables; UNIT_MULT is the power of ten of the published unit (3 = thousands of dollars).
//  * A cell BEA withholds ((D) disclosure) comes back as the number 0 in the county tables, so an API 0 cannot be told from a withheld cell:
//    a served NUMBER is compared with it as a value (0 equals a served 0, anything else is a MISMATCH); a served NULL + suppression flag against an
//    API 0 or against a footnote marker ((D) (NA) (NM) (L) (T)) is NULL_CONFIRMED.
//  * The API repeats the caller's UserID in the response (Request.RequestParam). scrubBody() removes it BEFORE the response is cached (cachedGet `scrub`).
//  * The API is intermittently 503 (HTTP) and may answer 200 with an Error body: the former is retried by cachedGet, a transient-looking error body is
//    retried via a throw in the scrub hook, any other error body is cached and its cells become UNVERIFIABLE origin_not_published.
//  * Rate limits: 100 requests/min, 100 MB/min, 30 errors/min. The gap between live requests is 700 ms (about 85 per minute).
import fs from 'node:fs';
import path from 'node:path';
import { cachedGet } from '../cache.mjs';
import { compareCell, STATUS } from '../compare.mjs';
import { PUBLIC_DATA } from '../paths.mjs';
import { loadSecret, redact } from '../redact.mjs';

const KEY = { name: 'UserID', env: 'BEA_API_KEY' };
const CFG = {
  base: process.env.SOURCE_VERIFY_BEA_BASE || 'https://apps.bea.gov/api/data',
  gapMs: 700,
  years: Array.from({ length: 16 }, (_, i) => 2010 + i),   // the pipeline stages 2010 to the latest BEA year (2025 in the 2026-12-02 release)
  counties: null,
};
/** override the endpoint, throttle, years or county list (tests point `base` at a loopback server) */
export function configure(o = {}) { for (const [k, v] of Object.entries(o)) if (v !== undefined) CFG[k] = v; }

// ---------------------------------------------------------------- parsing
const NUM = /^-?\d[\d,]*(\.\d+)?$/;
/** one DataValue string -> { kind: 'number', value } | { kind: 'marker', marker } | { kind: 'empty' } */
export function parseDataValue(raw) {
  const s = String(raw ?? '').replace(/\u00a0/g, ' ').trim();
  if (!s) return { kind: 'empty' };
  if (NUM.test(s)) return { kind: 'number', value: Number(s.replace(/,/g, '')) };
  return { kind: 'marker', marker: s };
}

/** the published number scaled by UNIT_MULT to the unit the pipeline serves (decimal-exact: "1.5" x 10^6 = 1500000), or null for a marker / empty cell */
export function originNumber(row) {
  const p = parseDataValue(row?.DataValue);
  if (p.kind !== 'number') return null;
  const m = Number(row?.UNIT_MULT ?? 0);
  const mult = Number.isInteger(m) && m >= 0 && m <= 12 ? m : 0;
  return mult ? Number(`${String(row.DataValue).trim().replace(/,/g, '')}e${mult}`) : p.value;
}

const normLine = (s) => { const t = String(s).trim(); return /^\d+$/.test(t) ? String(Number(t)) : t; };
const apiError = (b) => {
  const e = b?.BEAAPI?.Error || b?.BEAAPI?.Results?.Error;
  if (!e) return null;
  return redact(`${e.APIErrorCode ?? '?'}: ${e.APIErrorDescription ?? ''} ${e.ErrorDetail?.Description ?? ''}`.trim()).slice(0, 300);
};

/**
 * Index one GetData response of `table`: cells keyed `${table}|${line}|${geo}|${period}` -> { value (scaled, null for a marker), marker, raw, unit, mult }.
 * A row whose Code belongs to another table is ignored. { cells, release, error, rows, duplicates, units }.
 */
export function indexData(table, body) {
  const out = { cells: new Map(), release: null, error: apiError(body), rows: 0, duplicates: 0, units: new Set() };
  const res = body?.BEAAPI?.Results;
  if (!res || out.error) return out;
  for (const n of res.Notes || []) { const m = /Last updated:\s*([A-Za-z]+ \d{1,2}, \d{4})/.exec(n?.NoteText || ''); if (m) { out.release = m[1]; break; } }
  for (const r of Array.isArray(res.Data) ? res.Data : []) {
    const code = String(r.Code || ''); const i = code.indexOf('-');
    if (i < 0 || code.slice(0, i) !== table) continue;
    const p = parseDataValue(r.DataValue);
    const key = `${table}|${normLine(code.slice(i + 1))}|${r.GeoFips}|${r.TimePeriod}`;
    const cell = { value: originNumber(r), marker: p.kind === 'marker' ? p.marker : null, raw: String(r.DataValue ?? ''), unit: r.CL_UNIT || null, mult: Number(r.UNIT_MULT ?? 0) || 0 };
    out.rows++;
    if (out.cells.has(key)) { out.duplicates++; continue; }
    out.cells.set(key, cell);
    out.units.add(`${cell.unit}|${cell.mult}`);
  }
  return out;
}

/** the response without the UserID BEA echoes back and without any other occurrence of the key value */
export function scrubBody(body) {
  const b = JSON.parse(JSON.stringify(body ?? null));
  const rp = b?.BEAAPI?.Request?.RequestParam;
  if (Array.isArray(rp)) b.BEAAPI.Request.RequestParam = rp.filter((x) => String(x?.ParameterName || '').toUpperCase() !== 'USERID');
  let text = JSON.stringify(b);
  const k = loadSecret(KEY.env);
  if (k && k.length >= 6) for (const v of new Set([k, JSON.stringify(k).slice(1, -1)])) text = text.split(v).join('<KEY>');
  return JSON.parse(text);
}
const TRANSIENT = /exceed|limit|too many|throttl|temporar|unavailable|try again|time ?out|internal|busy/i;
/** cachedGet `scrub` hook: strip the echo; a transient-looking API error is thrown so cachedGet retries it with backoff instead of caching it */
export function scrubForCache(body) {
  const b = scrubBody(body);
  const e = apiError(b);
  if (e && TRANSIENT.test(e)) throw new Error('BEA transient API error: ' + e);
  return b;
}

// ---------------------------------------------------------------- request plan
const GETDATA = { method: 'GetData', DataSetName: 'Regional' };
/**
 * Requests that cover every (line, geography) cell of `table` the specs need. Each item: { params, lines: Set|null (null = all lines), geos: Set }.
 *  state  -> one request, LineCode=ALL, one geography (31000, or `geoFips` for a metro / nonmetro portion)
 *  county -> one request per line over all counties when lines <= counties, else one request per county with LineCode=ALL
 * Years are listed explicitly (quarterly tables: Year=ALL). No request carries the credential: cachedGet appends it to the outgoing URL only.
 */
export function planRequests({ table, lines, level, counties, years, quarterly = false, geoFips = null }) {
  const Year = quarterly ? 'ALL' : years.join(',');
  const mk = (LineCode, geos, ls) => ({ params: { ...GETDATA, TableName: table, LineCode, GeoFips: geos.join(','), Year }, lines: ls, geos: new Set(geos) });
  if (level === 'state') return [mk('ALL', [geoFips || '31000'], null)];
  const L = [...new Set(lines.map((x) => normLine(x)))].sort((a, b) => Number(a) - Number(b));
  if (L.length <= counties.length) return L.map((l) => mk(l, counties, new Set([l])));
  return counties.map((g) => mk('ALL', [g], null));
}
const urlOf = (params) => CFG.base + '?' + Object.entries({ ...params, ResultFormat: 'JSON' }).map(([k, v]) => `${k}=${v}`).join('&');

// ---------------------------------------------------------------- loading
let crosswalk = null;
function countyList() {
  if (CFG.counties) return CFG.counties;
  crosswalk ??= JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, '')).filter((c) => c.geography_type === 'county' && String(c.geography_id).startsWith('31')).map((c) => String(c.geography_id)).sort();
  return crosswalk;
}

/** lines each table is asked for, over every spec of this run (so a table is requested once, whatever year or level asks first) */
function needs(entries, memo) {
  if (memo.has('bea|needs')) return memo.get('bea|needs');
  const m = new Map();
  const add = (table, line, geo) => { const k = `${table}|${geo || ''}`; (m.get(k) ?? m.set(k, new Set()).get(k)).add(normLine(line)); };
  for (const s of entries.values()) {
    if (s.api === false) continue;
    if (s.kind === 'share') { add(s.num.table, s.num.line); add(s.den.table, s.den.line); } else add(s.table, s.line, s.geo_fips);
  }
  memo.set('bea|needs', m);
  return m;
}

/** the requests of one table at one level (shared by loadTable and requestPlan) */
function tableRequests({ table, level, geoFips, entries, memo, quarterly }) {
  const lines = [...(needs(entries, memo).get(`${table}|${geoFips || ''}`) ?? needs(entries, memo).get(`${table}|`) ?? [])];
  return planRequests({ table, lines, level, counties: level === 'county' ? countyList() : [], years: CFG.years, quarterly, geoFips });
}

/** every request a run over `levels` makes, in a stable order: [{ table, level, url, params }] (to pre-fill the cache in parallel and to count requests; the url never holds the credential) */
export function requestPlan(entries, levels, memo = new Map()) {
  const seen = new Set(); const out = [];
  for (const s of entries.values()) {
    if (s.api === false) continue;
    const tabs = s.kind === 'share' ? [s.num, s.den] : [s];
    for (const level of levels) {
      if (!levelOk(s.geos, level)) continue;
      const geoFips = level === 'state' ? s.geo_fips || null : null;
      for (const t of tabs) {
        const key = `${t.table}|${level}|${geoFips || ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        for (const req of tableRequests({ table: t.table, level, geoFips, entries, memo, quarterly: !!s.quarterly })) out.push({ table: t.table, level, url: urlOf(req.params), params: req.params });
      }
    }
  }
  return out;
}

async function loadTable({ table, level, geoFips, entries, rec, memo, quarterly }) {
  const k = `bea|${table}|${level}|${geoFips || ''}`;
  if (memo.has(k)) return memo.get(k);
  const T = { cells: new Map(), ok: [], failed: [], releases: new Set(), units: new Set(), duplicates: 0 };
  memo.set(k, T);
  for (const req of tableRequests({ table, level, geoFips, entries, memo, quarterly })) {
    const r = await cachedGet({ source: 'bea', vintage: 'regional', url: urlOf(req.params), keyParam: KEY, gapMs: CFG.gapMs, scrub: scrubForCache });
    const item = { lines: req.lines, geos: req.geos };
    if (r.status === 'missing') { T.failed.push({ ...item, reason: 'cache_miss_offline' }); continue; }
    if (r.status === 'blocked') { T.failed.push({ ...item, reason: 'source_blocked' }); continue; }
    if (r.status !== 'ok' || !r.body) { T.failed.push({ ...item, reason: 'origin_not_published' }); continue; }
    const ix = indexData(table, r.body);
    rec.noteOrigin('bea-regional', `api:${table}`, ix.release || 'release unknown', r.fetched_at, r.from);
    if (ix.error) { T.failed.push({ ...item, reason: 'origin_not_published', error: ix.error }); continue; }
    T.ok.push(item); T.duplicates += ix.duplicates;
    if (ix.release) T.releases.add(ix.release);
    for (const u of ix.units) T.units.add(u);
    for (const [key, cell] of ix.cells) if (!T.cells.has(key)) T.cells.set(key, cell);
  }
  return T;
}
const covers = (item, line, geo) => item.geos.has(geo) && (!item.lines || item.lines.has(normLine(line)));

/** a cell of a loaded table: { reason } when no request reached it, else { cell|null } (null = the API answered but has no row for it) */
function cellOf(T, table, line, geo, period) {
  if (T.ok.some((it) => covers(it, line, geo))) return { cell: T.cells.get(`${table}|${normLine(line)}|${geo}|${period}`) ?? null, release: [...T.releases][0] || null };
  const f = T.failed.find((it) => covers(it, line, geo));
  return { reason: f ? f.reason : 'no_origin_rule_for_cell' };
}

/** quarterly series: the extract keeps no quarter, so the rows (with `meas`) are read from the state shard once */
async function defaultQuarterlyRows(level, year, id, memo, entries) {
  if (level !== 'state') return [];
  if (!memo.has('bea|qrows')) {
    const { readShard } = await import('../../../census-verify/lib/served.mjs');
    const ids = new Set([...entries].filter(([, s]) => s.quarterly).map(([i]) => i));
    memo.set('bea|qrows', readShard('state', '31').rows.filter((r) => ids.has(r.id)));
  }
  return memo.get('bea|qrows').filter((r) => r.id === id && String(r.year) === String(year));
}

// ---------------------------------------------------------------- verification
const levelOk = (geos, level) => (level === 'state' ? geos === 'cs' || geos === 's' : level === 'county' ? geos === 'cs' || geos === 'c' : false);   // geos: cs = county + state, s state, c county, m metro, us national

/** origin of one served cell: { unreached: reason } | { found, value, marker, transform, directlyPublished, note } */
function originOf(spec, geo, period, servedNull, ctxTables) {
  const read = (t) => cellOf(ctxTables.get(`${t.table}|${t.line}`), t.table, t.line, geo, period);
  const fromCell = (c) => {
    if (!c) return { found: false, value: null, marker: null, note: 'origin_cell_absent_in_api_response' };
    if (c.marker) return { found: false, value: null, marker: c.marker };
    if (c.value === 0 && servedNull) return { found: false, value: null, marker: 'API 0 (BEA shows a withheld cell as 0)' };
    return { found: true, value: c.value, marker: null, apiZero: c.value === 0, mult: c.mult, unit: c.unit };
  };
  if (spec.kind === 'share') {
    const n = read(spec.num), d = read(spec.den);
    const bad = n.reason || d.reason;
    if (bad) return { unreached: bad };
    const nc = n.cell, dc = d.cell;
    const parts = fromCell(nc), den = fromCell(dc);
    const ok = parts.found && den.found && den.value !== 0;
    return { found: ok, value: ok ? (100 * parts.value) / den.value : null, marker: parts.marker || den.marker || null, transform: 'share_pct_num_over_den', directlyPublished: false, note: ok ? null : !nc || !dc ? 'origin_cell_absent_in_api_response' : den.value === 0 ? 'denominator_zero_or_withheld' : null, release: n.release };
  }
  const r = read(spec);
  if (r.reason) return { unreached: r.reason };
  const o = fromCell(r.cell);
  const m = r.cell ? r.cell.mult : spec.mult;
  return { ...o, release: r.release, transform: m > 0 ? `unit_x${10 ** m}` : null, directlyPublished: !(m > 0), unitDrift: r.cell && (r.cell.mult !== spec.mult || (spec.bea_unit && r.cell.unit && r.cell.unit.toLowerCase() !== String(spec.bea_unit).toLowerCase())) ? `${r.cell.unit}|${r.cell.mult} vs pipeline ${spec.bea_unit}|${spec.mult}` : null };
}

function rootCause(o, res) {
  if (o.unitDrift) return 'unit_differs_from_pipeline';
  if (o.marker) return `origin_marker_served_value (${o.marker})`;
  if (o.note) return o.note;
  if (o.apiZero) return 'origin_zero_or_withheld_served_nonzero';
  if (res.sub && res.sub !== 'value_differs') return res.sub;
  return 'value_revised_or_pipeline_error';
}

/** verify the served rows of the BEA series at one (level, year). `quarterlyRows(level, year, id)` may be injected (tests). */
export async function verifyLevelYear({ level, year, served, entries, meta, rec, memo, quarterlyRows = null }) {
  const yr = String(year);
  for (const [id, extractRows] of served) {
    const spec = entries.get(id); if (!spec) continue;
    const decimals = spec.kind === 'share' ? 6 : 9;   // a share is stored round(x, 6); a published value is stored unrounded: the tolerance is the precision it is written with
    let rows = extractRows;
    const unver = (rs, reason) => { for (const r of rs) rec.unverifiableCell({ id, level, year, served: r, reason }); };
    if (spec.api === false) { unver(rows, 'bulk_file_not_api'); continue; }
    if (!levelOk(spec.geos, level)) { unver(rows, 'no_origin_rule_for_cell'); continue; }
    if (!spec.quarterly && !CFG.years.includes(Number(yr))) { unver(rows, 'not_run_in_scope'); continue; }
    if (spec.quarterly) {
      const q = await (quarterlyRows ? quarterlyRows(level, yr, id) : defaultQuarterlyRows(level, yr, id, memo, entries));
      if (q.length !== rows.length) { unver(rows, 'no_origin_rule_for_cell'); continue; }   // the quarter of each served row must be known
      rows = q;
    }
    const geoFips = level === 'state' ? spec.geo_fips || null : null;
    const tabs = spec.kind === 'share' ? [spec.num, spec.den] : [spec];
    const ctx = new Map();
    for (const t of tabs) { const T = await loadTable({ table: t.table, level, geoFips, entries, rec, memo, quarterly: !!spec.quarterly }); ctx.set(`${t.table}|${t.line}`, T); }
    for (const r of rows) {
      if (r.race && r.race !== 'all') { unver([r], 'no_origin_rule_for_cell'); continue; }
      const geo = level === 'state' ? geoFips || '31000' : String(r.gid);
      const period = spec.quarterly ? `${yr}${r.meas}` : yr;
      const served = { value: r.value, suppressed: r.s > 0, reason: r.why, moe: null, decimals };
      const o = originOf(spec, geo, period, !(typeof r.value === 'number'), ctx);
      if (o.unreached) { unver([r], o.unreached); continue; }
      const origin = { found: !!o.found, value: o.value, directlyPublished: o.directlyPublished !== false, transform: o.transform || null, suppressByRule: null };
      const res = compareCell({ served, origin, backend: 'bea' });   // BEA sentinel rule (exact codes, no -100,000,000 floor): lib/compare.mjs BACKEND_SENTINEL_RULE
      const line = spec.kind === 'share' ? `${spec.num.table}:${spec.num.line}/${spec.den.table}:${spec.den.line}` : `${spec.table}:${spec.line}`;
      rec.cell({ id, level, year, gid: r.gid, race: r.race || 'all', served: r, res, origin, request: `apps.bea.gov Regional ${line} geo=${geo} period=${period}`, diag: res.status === STATUS.MISMATCH ? { root_cause: rootCause(o, res), severity: null, note: `BEA table last updated ${o.release || 'unknown'}${o.marker ? '; origin ' + o.marker : ''}${o.unitDrift ? '; ' + o.unitDrift : ''}` } : null });
    }
  }
}
