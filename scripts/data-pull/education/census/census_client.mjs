// Census API client for the topic-education `census` family. Key is read in-process from REPO/.env.local (or env),
// NEVER logged, written, or placed in cache file names. Raw key-free responses are cached under
// scripts/data-pull/.cache/education/census/. <= 2 requests/second (500 ms gap), retry with backoff on 429/5xx.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..', '..', '..');
// Shared machine-wide cache (machine-efficiency-protocol Rule 3): same sha1(url).json key style as the other sessions.
export const CACHE_DIR = 'C:/Users/meeha/gate-scratch/source-cache/census-api';
fs.mkdirSync(CACHE_DIR, { recursive: true });
const writeAtomic = (f, s) => { const t = f + '.' + process.pid + '.tmp'; fs.writeFileSync(t, s); for (let i = 0; i < 5; i++) { try { fs.renameSync(t, f); return; } catch (e) { if (i === 4) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); } } };

function loadKey(name) {
  if (process.env[name]) return process.env[name];
  const f = path.join(ROOT, '.env.local');
  if (fs.existsSync(f)) for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(new RegExp('^' + name + '=(.*)$'));
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  return '';
}
const KEY = loadKey('CENSUS_API_KEY');
if (!KEY) { console.error('CENSUS_API_KEY missing (env or .env.local) - stopping.'); process.exit(2); }

const GAP_MS = 520;
let last = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const PULL_LOG = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'education', 'census', '_pull-log.jsonl');
const logPull = (rec) => { try { fs.appendFileSync(PULL_LOG, JSON.stringify({ ts: new Date().toISOString(), ...rec }) + '\n'); } catch {} };
const redact = (s) => String(s).replace(/([?&])key=[^&\s]*/g, '$1key=REDACTED');

/** GET a Census URL (no key in `url`). Returns parsed JSON; null on 204/400/404 when allow404. Cached (key-free). */
// Read-only fallback caches written by earlier sessions with the identical sha1(url).json key style (hit => copied into the shared cache, never re-downloaded).
const FALLBACKS = [path.join(ROOT, 'scripts', 'data-pull', '.cache', 'census')];
export const STATS = { hits: 0, fallbackHits: 0, requests: 0, bytes: 0 };
export async function censusGet(url, { allow404 = true, cacheOnly = false } = {}) {
  const h = crypto.createHash('sha1').update(url).digest('hex');
  const cf = path.join(CACHE_DIR, h + '.json');
  if (!fs.existsSync(cf)) for (const d of FALLBACKS) { const ff = path.join(d, h + '.json'); if (fs.existsSync(ff)) { try { const txt = fs.readFileSync(ff, 'utf8'); JSON.parse(txt); const t = cf + '.' + process.pid + '.tmp'; fs.writeFileSync(t, txt); fs.renameSync(t, cf); STATS.fallbackHits++; } catch {} break; } }
  if (fs.existsSync(cf)) {
    const c = JSON.parse(fs.readFileSync(cf, 'utf8'));
    if (c.status === 'ok') { STATS.hits++; return c.body; }
    if (c.status === 'nf') { if (allow404) return null; throw new Error(`HTTP ${c.http} for ${url}`); }
  }
  if (cacheOnly) throw new Error('cache miss (cacheOnly): ' + redact(url));
  const full = url + (url.includes('?') ? '&' : '?') + 'key=' + KEY;
  let lastErr;
  for (let attempt = 0; attempt < 6; attempt++) {
    const wait = GAP_MS - (Date.now() - last);
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const t0 = Date.now();
    try {
      const res = await fetch(full, { headers: { 'User-Agent': 'nea-data-pull/1.0 (education census)' } });
      const text = await res.text();
      STATS.requests++; STATS.bytes += text.length;
      logPull({ endpoint: redact(url), status: res.status, attempt, ms: Date.now() - t0, bytes: text.length });
      if (res.status === 200) {
        let body; try { body = JSON.parse(text); } catch { lastErr = new Error('non-JSON 200 for ' + url); await sleep(1000 * 2 ** attempt); continue; }
        writeAtomic(cf, JSON.stringify({ status: 'ok', url, fetched_at: new Date().toISOString(), body }));
        return body;
      }
      if (res.status === 204 || res.status === 404 || res.status === 400) {
        writeAtomic(cf, JSON.stringify({ status: 'nf', url, http: res.status, msg: redact(text.slice(0, 200)) }));
        if (allow404) return null;
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      lastErr = new Error(`HTTP ${res.status} for ${url}`);
    } catch (e) {
      if (String(e.message).startsWith('HTTP 4')) throw e;
      lastErr = e;
    }
    await sleep(1000 * 2 ** attempt);
  }
  throw lastErr;
}
export const table = (rows) => { const [hdr, ...data] = rows; return data.map((r) => Object.fromEntries(hdr.map((h, i) => [h, r[i]]))); };
export const API = 'https://api.census.gov/data';
export function listKeyNames() { return ['CENSUS_API_KEY']; }
