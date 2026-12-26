// Shared helpers for the topic-education `assess` family (polite, cached, retrying fetch; key-free).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..', '..', '..');
// machine-efficiency protocol rule 3: shared raw-source cache outside the repo
export const CACHE = 'C:/Users/meeha/gate-scratch/source-cache/edfacts';
export const CACHE_NDE = 'C:/Users/meeha/gate-scratch/source-cache/nde';
export const EVID = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/assess';
fs.mkdirSync(CACHE, { recursive: true }); fs.mkdirSync(CACHE_NDE, { recursive: true });
fs.mkdirSync(EVID, { recursive: true });
export const LOG = path.join(EVID, 'fetch-log.jsonl');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// at most 2 requests/second per host (shared machine)
const lastByHost = new Map();
async function throttle(host) {
  const now = Date.now(); const last = lastByHost.get(host) ?? 0; const wait = Math.max(0, (host.endsWith('ne.gov') ? 10500 : 550) - (now - last));
  lastByHost.set(host, now + wait); if (wait) await sleep(wait);
}
const redact = (u) => u.replace(/([?&](?:api_key|key)=)[^&]*/gi, '$1REDACTED');

// Returns { status, contentType, text|json, cached }. Caches 200/400/404 only. Does not retry 401/403 (recorded as evidence).
export async function getText(url, { timeoutMs = 170000, tries = 5, accept = 'application/json', cacheKey } = {}) {
  const cf = path.join(new URL(url).host.endsWith('ne.gov') ? CACHE_NDE : CACHE, (cacheKey ?? crypto.createHash('sha1').update(url).digest('hex')) + '.cache.json');
  if (fs.existsSync(cf)) { const c = JSON.parse(fs.readFileSync(cf, 'utf8')); return { ...c, cached: true }; }
  const host = new URL(url).host; let err;
  for (let a = 0; a < tries; a++) {
    await throttle(host);
    const t0 = Date.now(); const ac = new AbortController(); const to = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': 'nea-data-pull/1.0 (education assess; polite)', Accept: accept } });
      const text = await res.text(); clearTimeout(to);
      const rec = { status: res.status, contentType: res.headers.get('content-type'), bytes: text.length };
      fs.appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), url: redact(url), ...rec, attempt: a, ms: Date.now() - t0 }) + '\n');
      if (res.status === 200 || res.status === 400 || res.status === 404 || res.status === 401 || res.status === 403) {
        const out = { ...rec, text: res.status === 200 ? text : text.slice(0, 2000) }; fs.writeFileSync(cf + '.tmp', JSON.stringify(out)); fs.renameSync(cf + '.tmp', cf); return { ...out, cached: false };
      }
      err = new Error('HTTP ' + res.status);
    } catch (e) { clearTimeout(to); err = e; fs.appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), url: redact(url), status: 0, attempt: a, error: String(e.message).slice(0, 100), ms: Date.now() - t0 }) + '\n'); }
    await sleep(2000 * 2 ** a);
  }
  throw err;
}
export async function getJson(url, opts) { const r = await getText(url, opts); return { ...r, json: r.status === 200 ? JSON.parse(r.text) : null }; }
