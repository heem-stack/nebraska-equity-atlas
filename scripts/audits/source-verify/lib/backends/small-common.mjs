// source-verify / lib / backends / small-common.mjs   (Wave 2C: the smaller API backends)
// Shared plumbing of bls.mjs, fcc.mjs, sahie.mjs, pep.mjs, hud.mjs, hmda.mjs, uscs.mjs, naep.mjs, usaspending.mjs, j2j.mjs, cps.mjs:
//   * which manifest series belong to which backend (selected by origin.system), and the ONE id set the shared served-row extract is built for
//   * smallGet(): read-through cache over lib/cache.mjs's file layout, with GET and POST, a credential that goes into the URL, a header or the POST body
//     of the OUTGOING request only, the machine-wide throttle (at most 3 requests per second in total) and the stop rule of this wave:
//     403 / 429 / Access Denied is NEVER retried (the host is marked blocked for the rest of the run and the cells report source_blocked)
//   * small helpers: number parsing, a result sink that turns one comparison into one recorder row
// Never writes public/data, never applies a fix. Credentials are read in-process BY NAME through lib/redact.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { requestKey, cachePath, stats as cacheStats, missingRequests, isOffline } from '../cache.mjs';
import { loadSecret, redact, sanitizeUrl } from '../redact.mjs';
import { SCRATCH_DIR, atomicWrite } from '../paths.mjs';
import { compareCell, STATUS } from '../compare.mjs';

/** origin.system of the manifest -> backend name */
export const SMALL_SYSTEMS = Object.freeze({
  'bls-public-api': 'bls', 'fcc-open-data': 'fcc', 'census-sahie-saipe': 'sahie', 'census-pep': 'pep', 'hud-arcgis-feature-services': 'hud', 'cfpb-hmda': 'hmda',
  'cdc-uscs': 'uscs', 'nces-naep': 'naep', 'usaspending-api': 'usaspending', 'census-j2j': 'j2j', 'census-cps': 'cps',
});
export const SMALL_BACKENDS = Object.freeze(Object.values(SMALL_SYSTEMS));
/** series filed under census-pep that are FBI (numerator) or NHTSA (bulk) series: another source's work, never claimed here */
export const NOT_PEP_ORIGIN_RX = /^nea_cj_fbi_|^nea_vital_fars_/;

/** ids of the manifest that one of the small backends may claim (the shared extract is built for exactly this set, whatever --backend narrows the run to) */
export function smallIdSet(manifest) {
  const out = new Set();
  for (const [id, e] of Object.entries(manifest)) {
    const sys = e.origin?.system; if (!sys || !SMALL_SYSTEMS[sys]) continue;
    if (sys === 'census-pep' && (NOT_PEP_ORIGIN_RX.test(id) || e.origin?.backend)) continue;
    if (e.origin?.backend && e.origin.backend !== null) continue;   // a series another backend already reaches (pep_v2025_*: censusds)
    out.add(id);
  }
  return out;
}
export const backendOf = (e) => SMALL_SYSTEMS[e?.origin?.system] || null;

// ---------------------------------------------------------------- HTTP
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** machine-wide throttle: every request of this wave waits on the shared stamp (default 340 ms = at most 2.9 requests per second in total) in addition to the per-source gap */
async function throttleFile(name, gap) {
  const lock = path.join(SCRATCH_DIR, `rate-${name}.lock`);
  const stamp = path.join(SCRATCH_DIR, `rate-${name}.stamp`);
  fs.mkdirSync(SCRATCH_DIR, { recursive: true });
  for (;;) {
    let fd;
    try { fd = fs.openSync(lock, 'wx'); } catch {
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 3000) fs.unlinkSync(lock); } catch { /* raced */ }
      await sleep(15 + Math.random() * 20);
      continue;
    }
    try {
      let prev = 0; try { prev = Number(fs.readFileSync(stamp, 'utf8')) || 0; } catch { /* first */ }
      const wait = gap - (Date.now() - prev);
      if (wait > 0) await sleep(wait);
      fs.writeFileSync(stamp, String(Date.now()));
    } finally { fs.closeSync(fd); try { fs.unlinkSync(lock); } catch { /* ignore */ } }
    return;
  }
}
const blockedHosts = new Map();   // host -> { http, at }
export const blockedSummary = () => [...blockedHosts.entries()].map(([host, v]) => ({ host, ...v }));
const GLOBAL_GAP_MS = 340;

function readRec(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { status: j.status === 'nf' ? 'nf' : j.status === 'blocked' ? 'blocked' : 'ok', body: j.body ?? null, fetched_at: j.fetched_at || fs.statSync(file).mtime.toISOString(), http: j.http ?? 200 };
}

/** deep-redact every string of a parsed body (a response that echoes a credential must never reach the cache) */
export function scrubDeep(v) {
  if (typeof v === 'string') return redact(v);
  if (Array.isArray(v)) return v.map(scrubDeep);
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = scrubDeep(x); return o; }
  return v;
}

/**
 * source       cache sub-folder and rate bucket ('bls', 'fcc', ...)
 * vintage      recorded + folder
 * url          credential-free URL
 * body         credential-free JSON body (POST); part of the cache key
 * keyParam     { name, env }   appended to the OUTGOING url
 * keyHeader    { name, env }   sent as a header
 * keyBody      { name, env }   added to the OUTGOING JSON body
 * gapMs        minimum gap between live requests of this source
 * rateBucket    name of the throttle stamp to share (default one per source; 'census' joins the bucket of lib/cache.mjs)
 * nfStatuses  statuses that mean "answered, nothing there" and are cached as nf (default 204, 400, 404)
 * compactText (text) => object for a response too large to cache whole (a loan-level CSV): the compact object is cached and returned instead of the text (the record notes it)
 * rejectBody  (parsed 200 body) => reason string when the origin answered 200 but refused the query (BLS: REQUEST_NOT_PROCESSED / daily threshold): never cached, never retried, host marked blocked
 * returns { status: 'ok'|'nf'|'blocked'|'missing', body, fetched_at, http, from: 'verify'|'live'|null }
 */
export async function smallGet({ source, vintage, url, body = null, keyParam, keyHeader, keyBody, gapMs = 340, headers = {}, parse = 'json', nfStatuses = [204, 400, 404], transient = [500, 502, 503, 504], maxAttempts = 3, rejectBody = null, rateBucket = null, compactText = null }) {
  const clean = sanitizeUrl(url);
  const key = requestKey(source, clean, body);
  const file = cachePath(source, vintage, key);
  if (fs.existsSync(file)) { cacheStats.verifyHit++; (cacheStats.bySource[source] ??= { live: 0, cached: 0, miss: 0, blocked: 0, notFound: 0 }).cached++; return { ...readRec(file), from: 'verify' }; }
  const bump = (k) => { (cacheStats.bySource[source] ??= { live: 0, cached: 0, miss: 0, blocked: 0, notFound: 0 })[k]++; };
  if (isOffline()) { cacheStats.miss++; bump('miss'); missingRequests.add(body ? `${clean} POST ${JSON.stringify(body)}` : clean); return { status: 'missing', body: null, fetched_at: null, http: null, from: null }; }
  let host = ''; try { host = new URL(clean).host; } catch { /* empty */ }
  if (blockedHosts.has(host)) { cacheStats.blocked++; bump('blocked'); return { status: 'blocked', body: null, fetched_at: null, http: blockedHosts.get(host).http, from: null }; }

  const hdr = { 'User-Agent': 'nea-source-verify/1.0', ...headers };
  let full = clean;
  if (keyParam) { const k = loadSecret(keyParam.env); if (!k) throw new Error(`${keyParam.env} missing from the environment and .env.local (offline mode reproduces from the cache without a key)`); full += (clean.includes('?') ? '&' : '?') + keyParam.name + '=' + encodeURIComponent(k); }
  if (keyHeader) { const k = loadSecret(keyHeader.env); if (!k) throw new Error(`${keyHeader.env} missing from the environment and .env.local`); hdr[keyHeader.name] = k; }
  let payload;
  if (body) {
    hdr['Content-Type'] = 'application/json';
    const b = { ...body };
    if (keyBody) { const k = loadSecret(keyBody.env); if (!k) throw new Error(`${keyBody.env} missing from the environment and .env.local`); b[keyBody.name] = k; }
    payload = JSON.stringify(b);
  }
  let lastErr = 'unknown';
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await throttleFile('small-global', GLOBAL_GAP_MS);
    await throttleFile(rateBucket || `small-${source}`, gapMs);   // rateBucket 'census' = the bucket lib/cache.mjs uses, so Census requests of every session share one gap
    try {
      const res = await fetch(full, { method: body ? 'POST' : 'GET', headers: hdr, body: payload, signal: AbortSignal.timeout(180000) });
      const text = await res.text();
      cacheStats.live++; bump('live');
      const fetched_at = new Date().toISOString();
      const write = (status, http, b) => atomicWrite(file, JSON.stringify({ v: 1, source, vintage: vintage ?? null, request: clean, ...(body ? { body_request: body } : {}), fetched_at, http, status, body: b }));
      if (res.status === 200) {
        let b = text;
        if (compactText) { try { b = { compacted: true, ...compactText(text) }; } catch (e) { lastErr = 'compact failed: ' + redact(e && e.message ? e.message : e); await sleep(1000 * 2 ** attempt); continue; } }
        else if (parse === 'json') { try { b = JSON.parse(text); } catch { lastErr = 'non-JSON 200'; await sleep(1000 * 2 ** attempt); continue; } }
        b = scrubDeep(b);
        const refused = rejectBody ? rejectBody(b) : null;
        if (refused) { blockedHosts.set(host, { http: 200, at: fetched_at, note: String(refused).slice(0, 160) }); cacheStats.blocked++; bump('blocked'); return { status: 'blocked', body: null, fetched_at, http: 200, from: 'live', note: String(refused) }; }
        write('ok', 200, b);
        return { status: 'ok', body: b, fetched_at, http: 200, from: 'live' };
      }
      if (res.status === 403 || res.status === 429) {
        // never retried, never with another User-Agent: the host is marked blocked for the rest of this run and reported
        blockedHosts.set(host, { http: res.status, at: fetched_at }); cacheStats.blocked++; bump('blocked');
        if (res.status === 403) write('blocked', 403, null);
        return { status: 'blocked', body: null, fetched_at, http: res.status, from: 'live' };
      }
      if (nfStatuses.includes(res.status)) { cacheStats.notFound++; bump('notFound'); write('nf', res.status, null); return { status: 'nf', body: null, fetched_at, http: res.status, from: 'live' }; }
      lastErr = `HTTP ${res.status}`;
      if (!transient.includes(res.status)) break;
    } catch (e) { lastErr = redact(e && e.message ? e.message : e); }
    cacheStats.retries++;
    await sleep(1000 * 2 ** attempt);
  }
  throw new Error(`request failed (${lastErr}) for ${redact(clean)}`);
}

// ---------------------------------------------------------------- small helpers
export const num = (x) => { if (x === null || x === undefined || x === '' || x === '-' || x === '(NA)') return null; const n = Number(String(x).replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
export const round = (v, d) => { const f = 10 ** d; return Math.round((v + Number.EPSILON * Math.sign(v)) * f) / f; };

/**
 * One served row -> exactly one recorder outcome.
 * origin: { found, value, directlyPublished, transform, suppressByRule } as compareCell expects; blocked: 'source_blocked' | 'cache_miss_offline' | null
 */
export function emit({ rec, id, level, year, r, decimals, origin, request, blocked = null, root = null, moe = null, originMoe = null }) {
  if (blocked) { rec.unverifiableCell({ id, level, year, served: r, reason: blocked }); return; }
  const res = compareCell({ served: { value: r.value, suppressed: r.s > 0, reason: r.why, moe, decimals }, origin: originMoe == null ? origin : { ...origin, moe: originMoe } });
  rec.cell({ id, level, year, gid: r.gid, race: r.race, served: r, res, origin, request, diag: res.status === STATUS.MISMATCH ? { root_cause: root || res.sub, severity: null, note: r.meas ? `measure=${r.meas}` : '' } : null });
}
/** classify a getter result into the unverifiable reason it implies, or null when it carries data */
export const reasonOf = (t) => (t?.missing ? 'cache_miss_offline' : t?.blocked ? 'source_blocked' : null);
