// Shared helpers for the topic-education CCD / F-33 / SAIPE / MEPS family (family 'ccd').
// - Raw key-free responses are cached under scripts/data-pull/.cache/education/ccd/ (gitignored).
// - At most 2 requests/second to any one host, retry with backoff on 429/5xx/timeouts.
// - Keys (CENSUS_API_KEY) are read in-process only and never logged or written (redacted from logs/cache keys).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..', '..', '..');
export const DATA = path.join(ROOT, 'public', 'data');
// Shared machine-wide source cache (machine-efficiency-protocol Rule 3); only this family writes under ccd\.
export const CACHE = 'C:/Users/meeha/gate-scratch/source-cache/ccd/urban-api';
export const SRC = 'C:/Users/meeha/gate-scratch/source-cache/ccd';
export const EVID = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/ccd';
fs.mkdirSync(CACHE, { recursive: true });
fs.mkdirSync(EVID, { recursive: true });
export const URBAN = 'https://educationdata.urban.org/api/v1';
export const PULL_LOG = path.join(CACHE, 'pull-log.jsonl');

export function atomicWrite(f, data) { const t = f + '.tmp' + process.pid; fs.writeFileSync(t, data); for (let a = 0; a < 5; a++) { try { fs.renameSync(t, f); return; } catch (e) { if (a === 4) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); } } }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));

export function loadKey(name) {
  if (process.env[name]) return process.env[name];
  const f = path.join(ROOT, '.env.local');
  if (fs.existsSync(f)) for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) { const m = line.match(new RegExp('^' + name + '=(.*)$')); if (m) return m[1].trim().replace(/^["']|["']$/g, ''); }
  return '';
}
const redact = (u) => u.replace(/([?&](?:key|api_key)=)[^&]*/gi, '$1REDACTED');

const lastByHost = new Map();
async function throttle(host) { const gap = 520; const w = gap - (Date.now() - (lastByHost.get(host) || 0)); lastByHost.set(host, Date.now() + Math.max(w, 0)); if (w > 0) await sleep(w); }

/** GET json (or text with {text:true}); cache key = url without secrets. Returns {status, body} ; 404/400 cached as status. */
export async function getCached(url, { text = false, timeout = 120000, tries = 5, keyParam = null, allowStatus = [400, 404] } = {}) {
  const clean = redact(url);
  const cf = path.join(CACHE, crypto.createHash('sha1').update(clean).digest('hex') + (text ? '.txt' : '.json'));
  if (fs.existsSync(cf)) {
    if (text) return { status: 200, body: fs.readFileSync(cf, 'utf8'), cached: true };
    const c = JSON.parse(fs.readFileSync(cf, 'utf8')); return { ...c, cached: true };
  }
  const full = keyParam ? url + (url.includes('?') ? '&' : '?') + keyParam.name + '=' + keyParam.value : url;
  const host = new URL(url).host; let err;
  for (let a = 0; a < tries; a++) {
    await throttle(host);
    const t0 = Date.now(); const ac = new AbortController(); const to = setTimeout(() => ac.abort(), timeout);
    try {
      const res = await fetch(full, { signal: ac.signal, headers: { 'User-Agent': 'nea-data-pull/1.0 (education ccd)', Accept: text ? '*/*' : 'application/json' } });
      const txt = await res.text(); clearTimeout(to);
      fs.appendFileSync(PULL_LOG, JSON.stringify({ ts: new Date().toISOString(), endpoint: clean, status: res.status, attempt: a, ms: Date.now() - t0, bytes: txt.length }) + '\n');
      if (res.status === 200) {
        if (text) { atomicWrite(cf, txt); return { status: 200, body: txt }; }
        let body; try { body = JSON.parse(txt); } catch { err = new Error('bad json'); await sleep(1500 * 2 ** a); continue; }
        const o = { status: 200, body }; atomicWrite(cf, JSON.stringify(o)); return o;
      }
      if (allowStatus.includes(res.status)) { const o = { status: res.status, body: null, snippet: txt.slice(0, 200) }; if (!text) atomicWrite(cf, JSON.stringify(o)); return o; }
      err = new Error('HTTP ' + res.status);
    } catch (e) { clearTimeout(to); err = e; fs.appendFileSync(PULL_LOG, JSON.stringify({ ts: new Date().toISOString(), endpoint: clean, status: 0, attempt: a, error: String(e.message).slice(0, 80) }) + '\n'); }
    await sleep(2000 * 2 ** a);
  }
  throw err;
}

/** Urban API: follow `next` until exhausted. route like 'schools/ccd/directory/2024/?fips=31'. Returns {status, results[]}. */
export async function urbanAll(route, opts = {}) {
  let url = `${URBAN}/${route}`; const out = { status: 200, results: [], count: null, pages: 0 };
  for (let g = 0; url && g < 400; g++) {
    const r = await getCached(url, opts);
    if (r.status !== 200) { out.status = r.status; out.snippet = r.snippet; return out; }
    const b = r.body; out.count = b.count ?? out.count; out.pages++;
    out.results.push(...(b.results || [])); url = b.next || null;
  }
  return out;
}
export const SCHEMA = { year: 'year' };
