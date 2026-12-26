// Census API client for the demographics topic (topic-demographics).
// - The key is read in-process from process.env.CENSUS_API_KEY or .env.local and is appended ONLY to the outgoing request; it is never logged,
//   written to the cache, put in a cache file name or included in an error message.
// - <= 4 requests per second (260 ms gap), retry with backoff on 429/5xx/network errors.
// - Raw key-free responses are cached under scripts/data-pull/.cache/demographics/ (git-ignored). Read-through from the shared
//   scripts/data-pull/.cache/census/ cache (same sha1(url) scheme) so already-pulled URLs cost no request.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..', '..', '..');
const CACHE = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'demographics');
const SHARED = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'census');
// machine-wide source cache (machine-efficiency-protocol Rule 3): any session may read; this session writes new responses here (temp file, then rename)
const SOURCE_CACHE = 'C:/Users/meeha/gate-scratch/source-cache/census-api/demographics';
try { fs.mkdirSync(SOURCE_CACHE, { recursive: true }); } catch {}
fs.mkdirSync(CACHE, { recursive: true });
function writeAtomic(file, text) { for (let i = 0; i < 5; i++) { try { const t = file + '.tmp-' + process.pid; fs.writeFileSync(t, text); fs.renameSync(t, file); return; } catch (e) { if (i === 4) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); } } }
export const API = 'https://api.census.gov/data';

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
const redact = (s) => (KEY ? String(s).split(KEY).join('<key>') : String(s)).replace(/([?&](?:api_)?key=)[^&\s"']+/gi, '$1<redacted>');
const LOG = path.join(CACHE, 'pull-log.jsonl');
const log = (rec) => { try { fs.appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), ...rec }) + '\n'); } catch {} };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
const GAP = 260;
export const stats = { requests: 0, cached: 0, notFound: 0 };

/** GET a Census API URL given WITHOUT the key. Returns parsed JSON; null on 204/400/404 when allow404. */
export async function get(url, { allow404 = false, needKey = true } = {}) {
  const h = crypto.createHash('sha1').update(url).digest('hex');
  for (const dir of [CACHE, SOURCE_CACHE, SHARED]) {
    const cf = path.join(dir, h + '.json');
    if (!fs.existsSync(cf)) continue;
    let c; try { c = JSON.parse(fs.readFileSync(cf, 'utf8')); } catch { continue; }
    if (c.status === 'ok') { stats.cached++; return c.body; }
    if (c.status === 'nf') { stats.cached++; stats.notFound++; if (allow404) return null; throw new Error(`HTTP ${c.http} (cached) for ${url}`); }
  }
  if (needKey && !KEY) throw new Error('CENSUS_API_KEY missing (env or .env.local)');
  const full = KEY ? url + (url.includes('?') ? '&' : '?') + 'key=' + KEY : url;
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = GAP - (Date.now() - last);
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const t0 = Date.now();
    try {
      const res = await fetch(full, { headers: { 'User-Agent': 'nea-demographics-pull/1.0' } });
      const text = await res.text();
      stats.requests++;
      log({ endpoint: url, status: res.status, attempt, ms: Date.now() - t0, bytes: text.length });
      if (res.status === 200) {
        const body = JSON.parse(text);
        writeAtomic(path.join(SOURCE_CACHE, h + '.json'), JSON.stringify({ status: 'ok', url, fetched_at: new Date().toISOString(), body }));
        return body;
      }
      if (res.status === 204 || res.status === 400 || res.status === 404) {
        writeAtomic(path.join(SOURCE_CACHE, h + '.json'), JSON.stringify({ status: 'nf', url, http: res.status, msg: redact(text).slice(0, 300) }));
        stats.notFound++;
        if (allow404) return null;
        throw new Error(`HTTP ${res.status} for ${url}: ${redact(text).slice(0, 160)}`);
      }
      lastErr = new Error(`HTTP ${res.status} for ${url}`);
    } catch (e) {
      if (/^HTTP 4/.test(String(e.message))) throw e;
      lastErr = new Error(redact(e.message));
    }
    await sleep(1000 * 2 ** attempt);
  }
  throw lastErr;
}

export function rows(raw) {
  const [hdr, ...data] = raw;
  return data.map((r) => Object.fromEntries(hdr.map((h, i) => [h, r[i]])));
}
