// source-verify / lib / cache.mjs
// Origin-response cache + polite HTTP client.
//  * File layout: <VERIFY_CACHE_DIR>/<source>/<vintage>/<sha256(request, no credentials)>.json   (nothing is ever deleted)
//  * The cache key is a hash of the request WITHOUT any credential; a credential is added to the outgoing request only and is never
//    stored in the key, the record, a file name, a log line or an error message (redact()).
//  * Every record keeps fetched_at and the vintage it answers, so a report can say which origin snapshot a cell was checked against.
//  * Read-through: responses that earlier harnesses cached under the shared census-api cache (sha1 of the key-free URL, same
//    scheme) are hard-linked into this layout on first use, so a gate re-run does not call the API again for them.
//  * Offline mode (--offline / SOURCE_VERIFY_OFFLINE=1): never touches the network and never needs a key; a cache miss is returned as
//    { status: 'missing' } and the runner records it (cells become UNVERIFIABLE cache_miss_offline), so an offline re-run on the same
//    cache reproduces the online result exactly.
//  * HTTP 403 / Access Denied is recorded as 'blocked' and NEVER retried with another User-Agent or workaround.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { VERIFY_CACHE_DIR, SCRATCH_DIR, ROOT, atomicWrite } from './paths.mjs';
import { loadSecret, redact, sanitizeUrl } from './redact.mjs';

const LEGACY_ROOTS = [
  process.env.CENSUS_VERIFY_CACHE || 'C:/Users/meeha/gate-scratch/source-cache/census-api',
  'C:/Users/meeha/gate-scratch/source-cache/census-api/demographics',
  'C:/Users/meeha/gate-scratch/stat-verify/stat-census/cache',
  path.join(ROOT, 'scripts', 'data-pull', '.cache', 'demographics'),
  path.join(ROOT, 'scripts', 'data-pull', '.cache', 'census'),
];
export const stats = { live: 0, verifyHit: 0, legacyHit: 0, miss: 0, notFound: 0, blocked: 0, retries: 0, bySource: {} };
/** distinct credential-free request URLs that were missing from the cache in offline mode (the work list for an online run) */
export const missingRequests = new Set();
const bump = (src, k) => { const b = (stats.bySource[src] ??= { live: 0, cached: 0, miss: 0, blocked: 0, notFound: 0 }); b[k]++; };

let offline = process.env.SOURCE_VERIFY_OFFLINE === '1';
export const setOffline = (v) => { offline = !!v; };
export const isOffline = () => offline;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 40);
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

/** stable request key: source + credential-free URL + canonical body (POST) */
export function requestKey(source, url, body) {
  return sha256(`${source}\n${sanitizeUrl(url)}\n${body ? JSON.stringify(body) : ''}`);
}
const vintageDir = (v) => String(v ?? 'timeseries').replace(/[^A-Za-z0-9._-]/g, '_');
export const cachePath = (source, vintage, key) => path.join(VERIFY_CACHE_DIR, source, vintageDir(vintage), key + '.json');

function readRecord(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  // normalise records written by the older census clients ({status:'ok'|'nf', url, fetched_at?, body})
  return {
    status: j.status === 'nf' ? 'nf' : j.status === 'blocked' ? 'blocked' : 'ok',   // older census clients wrote status 'ok' | 'nf' (and 200)
    body: j.body ?? null,
    fetched_at: j.fetched_at || fs.statSync(file).mtime.toISOString(),
    http: j.http ?? 200,
    vintage: j.vintage ?? null,
  };
}

function legacyHit(url, vintage) {
  const h = sha1(sanitizeUrl(url));
  const y = (String(url).match(/\/data\/(\d{4})\//) || [, 'timeseries'])[1];
  for (const root of LEGACY_ROOTS) {
    for (const f of [path.join(root, y, h + '.json'), path.join(root, h + '.json')]) if (fs.existsSync(f)) return f;
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function throttle(source, gap) {
  const lock = path.join(SCRATCH_DIR, `rate-${source}.lock`);
  const stamp = path.join(SCRATCH_DIR, `rate-${source}.stamp`);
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

const blockedHosts = new Set();

/**
 * GET a credential-free URL through the cache.
 *   source      cache sub-folder and rate bucket ('census', 'bea', ...)
 *   vintage     the data vintage the request answers (recorded; also the folder)
 *   keyParam    { name: 'key', env: 'CENSUS_API_KEY' }  appended to the OUTGOING request only
 *   keyHeader   { name: 'X-Api-Key', env: 'DATA_GOV_API_KEY' }  sent as a header only
 *   gapMs       minimum gap between live requests of this source (default 270 ms, about 3.7 per second)
 *   scrub       optional (body) => body applied to a live 200 body before it is cached or returned (throw = retry)
 * returns { status: 'ok'|'nf'|'blocked'|'missing', body, fetched_at, vintage, from: 'verify'|'legacy'|'live'|null, http }
 */
export async function cachedGet({ source, vintage, url, keyParam, keyHeader, gapMs = 270, headers = {}, parse = 'json', scrub = null }) {
  const clean = sanitizeUrl(url);
  const key = requestKey(source, clean);
  const file = cachePath(source, vintage, key);
  if (fs.existsSync(file)) {
    stats.verifyHit++; bump(source, 'cached');
    return { ...readRecord(file), from: 'verify', vintage: vintage ?? null };
  }
  const lf = legacyHit(clean, vintage);
  if (lf) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      try { fs.linkSync(lf, file); } catch { if (fs.statSync(lf).size < 8 * 2 ** 20) fs.copyFileSync(lf, file); }
    } catch { /* read-through only */ }
    stats.legacyHit++; bump(source, 'cached');
    return { ...readRecord(lf), from: 'legacy', vintage: vintage ?? null };
  }
  if (offline) { stats.miss++; bump(source, 'miss'); missingRequests.add(clean); return { status: 'missing', body: null, fetched_at: null, vintage: vintage ?? null, from: null, http: null }; }

  let host = ''; try { host = new URL(clean).host; } catch { /* keep empty */ }
  if (blockedHosts.has(host)) { stats.blocked++; bump(source, 'blocked'); return { status: 'blocked', body: null, fetched_at: null, vintage: vintage ?? null, from: null, http: 403 }; }

  const hdr = { 'User-Agent': 'nea-source-verify/1.0', ...headers };
  let full = clean;
  if (keyParam) {
    const k = loadSecret(keyParam.env);
    if (!k) throw new Error(`${keyParam.env} missing from the environment and .env.local (offline mode reproduces from cache without a key)`);
    full += (clean.includes('?') ? '&' : '?') + keyParam.name + '=' + encodeURIComponent(k);
  }
  if (keyHeader) {
    const k = loadSecret(keyHeader.env);
    if (!k) throw new Error(`${keyHeader.env} missing from the environment and .env.local`);
    hdr[keyHeader.name] = k;
  }
  let lastErr = 'unknown';
  for (let attempt = 0; attempt < 6; attempt++) {
    await throttle(source, gapMs);
    try {
      const res = await fetch(full, { headers: hdr, signal: AbortSignal.timeout(120000) });   // a hung connection becomes a retry, never a stuck gate
      const text = await res.text();
      stats.live++; bump(source, 'live');
      const fetched_at = new Date().toISOString();
      if (res.status === 200) {
        let body = text;
        if (parse === 'json') { try { body = JSON.parse(text); } catch { lastErr = 'non-JSON 200'; await sleep(1000 * 2 ** attempt); continue; } }
        if (scrub) body = scrub(body);   // optional: strip what the origin echoes back (BEA repeats the UserID in the response) BEFORE anything is stored; a throw is a retry (transient API error)
        atomicWrite(file, JSON.stringify({ v: 1, source, vintage: vintage ?? null, request: clean, fetched_at, http: 200, status: 'ok', body }));
        return { status: 'ok', body, fetched_at, vintage: vintage ?? null, from: 'live', http: 200 };
      }
      if (res.status === 429) {   // rate limited: stop every request to this host for the rest of the run, never retry, never cached (a later run may try again)
        blockedHosts.add(host); stats.blocked++; bump(source, 'blocked');
        return { status: 'blocked', body: null, fetched_at, vintage: vintage ?? null, from: 'live', http: 429 };
      }
      if (res.status === 403) {
        blockedHosts.add(host); stats.blocked++; bump(source, 'blocked');
        atomicWrite(file, JSON.stringify({ v: 1, source, vintage: vintage ?? null, request: clean, fetched_at, http: 403, status: 'blocked', body: null }));
        return { status: 'blocked', body: null, fetched_at, vintage: vintage ?? null, from: 'live', http: 403 };
      }
      if (res.status === 204 || res.status === 400 || res.status === 404) {
        stats.notFound++; bump(source, 'notFound');
        atomicWrite(file, JSON.stringify({ v: 1, source, vintage: vintage ?? null, request: clean, fetched_at, http: res.status, status: 'nf', body: null, msg: redact(text.slice(0, 160)) }));
        return { status: 'nf', body: null, fetched_at, vintage: vintage ?? null, from: 'live', http: res.status };
      }
      lastErr = `HTTP ${res.status}`;
    } catch (e) { lastErr = redact(e && e.message ? e.message : e); }
    stats.retries++;
    await sleep(1000 * 2 ** attempt);
  }
  throw new Error(`request failed (${lastErr}) for ${redact(clean)}`);
}
