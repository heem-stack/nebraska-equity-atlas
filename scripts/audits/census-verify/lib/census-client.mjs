/**
 * census-verify / lib / census-client.mjs
 * Independent Census API client for the verification harness.
 *  - The key is read in-process from process.env or .env.local and is NEVER printed, logged, put in a cache file name, or stored in a cache body.
 *  - <= 4 requests per second (serialised), retries with exponential backoff on 429/5xx/network errors.
 *  - Raw (public, key-free) responses are cached under the scratch dir, keyed by sha1 of the KEY-FREE url.
 *  - Every error message and log line passes through redact().
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..', '..', '..');
export const SCRATCH = process.env.CENSUS_VERIFY_SCRATCH || 'C:/Users/meeha/gate-scratch/stat-verify/stat-census';
// Shared source cache (machine-efficiency protocol rule 3): C:\Users\meeha\gate-scratch\source-cache\census-api\<year>\<sha1 of the KEY-FREE url>.json. Any session may read it; this harness is the writer
// (temp file + rename). Responses cached earlier under <scratch>/cache are read through, so a rerun only calls the API for new or changed series/years.
export const CACHE_DIR = process.env.CENSUS_VERIFY_CACHE || 'C:/Users/meeha/gate-scratch/source-cache/census-api';
const LEGACY_CACHE = path.join(SCRATCH, 'cache');
fs.mkdirSync(CACHE_DIR, { recursive: true });

let _key;
function loadKey() {
  if (_key !== undefined) return _key;
  let k = process.env.CENSUS_API_KEY || '';
  if (!k) {
    const f = path.join(ROOT, '.env.local');
    if (fs.existsSync(f)) {
      for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^CENSUS_API_KEY=(.*)$/);
        if (m) { k = m[1].trim().replace(/^["']|["']$/g, ''); break; }
      }
    }
  }
  _key = k;
  return _key;
}

/** Strip the key (value and any key=/api_key= parameter) from a string. */
export function redact(s) {
  let t = String(s);
  const k = loadKey();
  if (k) t = t.split(k).join('<KEY>');
  return t.replace(/([?&](?:api_)?key=)[^&\s"']*/gi, '$1<KEY>');
}

const MIN_GAP_MS = Number(process.env.CENSUS_VERIFY_GAP_MS || 270); // ~3.7 req/s, under the 4 req/s ceiling in the charter (raise the gap when another harness process is running)
let last = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const stats = { live: 0, cached: 0, notFound: 0, retries: 0 };

/** Cross-process throttle: every harness process shares one request budget (a lock file + the last-request timestamp), so several processes together stay under 4 req/s. */
const LOCK = path.join(SCRATCH, 'rate.lock');
const STAMP = path.join(SCRATCH, 'rate.stamp');
async function globalThrottle() {
  for (;;) {
    let fd;
    try { fd = fs.openSync(LOCK, 'wx'); }
    catch (e) {
      try { if (Date.now() - fs.statSync(LOCK).mtimeMs > 3000) fs.unlinkSync(LOCK); } catch { /* raced */ }
      await sleep(15 + Math.random() * 20);
      continue;
    }
    try {
      let prev = 0;
      try { prev = Number(fs.readFileSync(STAMP, 'utf8')) || 0; } catch { /* first request */ }
      const wait = MIN_GAP_MS - (Date.now() - prev);
      if (wait > 0) await sleep(wait);
      fs.writeFileSync(STAMP, String(Date.now()));
    } finally { fs.closeSync(fd); try { fs.unlinkSync(LOCK); } catch { /* ignore */ } }
    return;
  }
}

const yearOf = (url) => (url.match(/\/data\/(\d{4})\//) || [, 'timeseries'])[1];
const shaOf = (url) => crypto.createHash('sha1').update(url).digest('hex');
const cacheFile = (url) => path.join(CACHE_DIR, yearOf(url), shaOf(url) + '.json');
const legacyFile = (url) => path.join(LEGACY_CACHE, shaOf(url) + '.json');
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); return; }
    catch (e) { if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES', 'UNKNOWN'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); }
  }
}

/**
 * GET a key-free Census API url. Returns parsed JSON, or null when the API answers 204/400/404 (not published / unknown variable / unsupported
 * geography for the vintage). A null answer is cached too, so reruns are free.
 */
export async function censusGet(url) {
  const cf = cacheFile(url);
  const hit = fs.existsSync(cf) ? cf : fs.existsSync(legacyFile(url)) ? legacyFile(url) : null;
  if (hit) {
    const c = JSON.parse(fs.readFileSync(hit, 'utf8'));
    stats.cached++;
    return c.status === 'ok' ? c.body : null;
  }
  const key = loadKey();
  if (!key) throw new Error('CENSUS_API_KEY missing from environment and .env.local');
  const full = url + (url.includes('?') ? '&' : '?') + 'key=' + key;
  let lastErr = 'unknown';
  for (let attempt = 0; attempt < 6; attempt++) {
    await globalThrottle();
    try {
      const res = await fetch(full, { headers: { 'User-Agent': 'nea-census-verify/1.0' } });
      const text = await res.text();
      stats.live++;
      if (res.status === 200) {
        let body;
        try { body = JSON.parse(text); } catch { lastErr = 'non-JSON 200'; await sleep(1000 * 2 ** attempt); continue; }
        writeAtomic(cf, JSON.stringify({ status: 'ok', url, fetched_at: new Date().toISOString(), body }));
        return body;
      }
      if (res.status === 204 || res.status === 400 || res.status === 404) {
        stats.notFound++;
        writeAtomic(cf, JSON.stringify({ status: 'nf', url, http: res.status, msg: redact(text.slice(0, 160)) }));
        return null;
      }
      lastErr = `HTTP ${res.status}`;
    } catch (e) {
      lastErr = redact(e && e.message ? e.message : e);
    }
    stats.retries++;
    await sleep(1000 * 2 ** attempt);
  }
  throw new Error(`census request failed (${lastErr}) for ${redact(url)}`);
}

/** Census array-of-arrays -> array of objects. */
export function table(rows) {
  if (!rows || rows.length < 1) return [];
  const [hdr, ...data] = rows;
  return data.map((r) => Object.fromEntries(hdr.map((h, i) => [h, r[i]])));
}

export const API = 'https://api.census.gov/data';
