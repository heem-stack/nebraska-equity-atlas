// Shared helpers for the Phase 2 precision re-pull generators (scripts/data-pull/precision/*).
// Rules enforced here (work package S1, p2-plan.md a2-a5):
//  - API keys are read in-process from process.env or <repo>/.env.local, appended ONLY to the outgoing request, and never logged,
//    cached, written to a staged file, put in a file name, or included in a recorded URL (sanitizeUrl strips key / api_key /
//    registrationkey / UserID / token parameters before anything is stored).
//  - at most 4 requests per second (260 ms gap), sequential (one in flight per process; run at most 2 processes at once).
//  - a 403 / Access Denied is NEVER retried with another User-Agent: it is recorded as blocked.
//  - raw responses are cached under C:/Users/meeha/gate-scratch/source-cache/precision/<family>/ (nothing there is ever deleted).
//  - outputs are staged ONLY under <notes>/fix-reports/moe-repull/p2/ ; this module never writes a registered public/data file.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..', '..');
export const CACHE_ROOT = process.env.PRECISION_CACHE_ROOT || 'C:/Users/meeha/gate-scratch/source-cache/precision';
export const STAGE_ROOT = process.env.PRECISION_STAGE_ROOT
  || 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/moe-repull/p2';
export const PUBLIC_DATA = path.join(ROOT, 'public', 'data');
// read-only read-through of key-free responses other sessions already cached (same sha1(url) scheme as the census clients)
const READ_THROUGH = [
  'C:/Users/meeha/gate-scratch/source-cache/census-api/demographics',
  'C:/Users/meeha/gate-scratch/source-cache/census-api',
];
const MIN_FREE_GB = 30;

export function freeGB(dir = 'C:/') {
  try { const s = fs.statfsSync(dir); return (Number(s.bavail) * Number(s.bsize)) / 2 ** 30; } catch { return NaN; }
}
export function assertDisk() {
  const g = freeGB();
  if (Number.isFinite(g) && g < MIN_FREE_GB) throw new Error(`C: free space ${g.toFixed(1)} GB is under ${MIN_FREE_GB} GB: stopping`);
  return g;
}

export function loadEnvName(name) {
  if (process.env[name]) return process.env[name];
  const f = path.join(ROOT, '.env.local');
  if (!fs.existsSync(f)) return '';
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(new RegExp('^' + name + '=(.*)$'));
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  return '';
}

const SECRET_PARAMS = /([?&])(?:api_?key|key|registrationkey|userid|user_id|token|apikey|x-api-key)=[^&#\s"']*/gi;
/** Remove every credential-bearing query parameter. Used for everything that is stored, logged or reported. */
export function sanitizeUrl(u) {
  let s = String(u).replace(SECRET_PARAMS, '$1').replace(/\?&/, '?').replace(/&&+/g, '&').replace(/[?&]$/, '');
  return s;
}
/** Path-only form (no host query) for reports: host + path (+ non-secret query). */
export function urlPath(u) { return sanitizeUrl(u); }

export const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
export function sha1File(f) { return crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex'); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastReq = 0;
const GAP = 260;
export const stats = { requests: 0, cached: 0, blocked: 0, notFound: 0, firstFetch: null, lastFetch: null };
const blockedHosts = new Set();

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const t = file + '.tmp-' + process.pid;
  fs.writeFileSync(t, text);
  fs.renameSync(t, file);
}

/**
 * GET a URL given WITHOUT credentials. opts:
 *   family     cache sub-folder name
 *   keyParam   {name, env}  credential appended to the outgoing request only (query param)
 *   keyHeader  {name, env}  credential sent as a header only
 *   allow404   return null on 400/404/204 instead of throwing
 *   json       parse JSON (default true); false returns text
 *   method/body/headers  for POST (Urban API, HMDA aggregations use GET)
 * Returns {body, fetched_at, from_cache, status} or null.
 */
export async function getCached(url, opts = {}) {
  const { family = 'misc', keyParam, keyHeader, allow404 = false, json = true, method = 'GET', body, headers = {}, ttlOk = true } = opts;
  const clean = sanitizeUrl(url);
  const host = new URL(clean).host;
  const idKey = method === 'GET' ? clean : method + ' ' + clean + ' ' + (body ?? '');
  const h = sha1(idKey);
  const own = path.join(CACHE_ROOT, family, h + '.json');
  const candidates = [own, ...READ_THROUGH.map((d) => path.join(d, sha1(clean) + '.json'))];
  if (ttlOk) {
    for (const cf of candidates) {
      if (!fs.existsSync(cf)) continue;
      let c; try { c = JSON.parse(fs.readFileSync(cf, 'utf8')); } catch { continue; }
      if (c.status === 'ok' || c.status === 200) { stats.cached++; return { body: c.body, fetched_at: c.fetched_at || null, from_cache: true, status: 200 }; }
      if (c.status === 'nf') { stats.cached++; stats.notFound++; if (allow404) return null; throw new Error(`HTTP ${c.http} (cached) for ${clean}`); }
    }
  }
  if (blockedHosts.has(host)) throw new Error(`BLOCKED host ${host} (earlier 403): not retrying`);
  assertDisk();
  let full = url;
  if (keyParam) { const k = loadEnvName(keyParam.env); if (!k) throw new Error(`${keyParam.env} missing (env or .env.local)`); full = url + (url.includes('?') ? '&' : '?') + keyParam.name + '=' + encodeURIComponent(k); }
  const hdr = { 'User-Agent': 'nea-precision-pull/1.0 (Nebraska Equity Atlas; public-data precision fields)', Accept: json ? 'application/json' : '*/*', ...headers };
  if (keyHeader) { const k = loadEnvName(keyHeader.env); if (!k) throw new Error(`${keyHeader.env} missing`); hdr[keyHeader.name] = k; }
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = GAP - (Date.now() - lastReq);
    if (wait > 0) await sleep(wait);
    lastReq = Date.now();
    try {
      const res = await fetch(full, { method, headers: hdr, body });
      const text = await res.text();
      stats.requests++;
      const now = new Date().toISOString();
      stats.firstFetch ??= now; stats.lastFetch = now;
      if (res.status === 200) {
        let parsed = text;
        if (json) { try { parsed = JSON.parse(text); } catch { throw new Error(`non-JSON 200 from ${clean}: ${text.slice(0, 80)}`); } }
        atomicWrite(own, JSON.stringify({ status: 'ok', url: clean, fetched_at: now, body: parsed }));
        return { body: parsed, fetched_at: now, from_cache: false, status: 200 };
      }
      if (res.status === 403) { stats.blocked++; blockedHosts.add(host); throw new Error(`BLOCKED HTTP 403 for ${clean}`); }
      if (res.status === 204 || res.status === 400 || res.status === 404) {
        atomicWrite(own, JSON.stringify({ status: 'nf', url: clean, http: res.status, fetched_at: now, msg: sanitizeUrl(text).slice(0, 200) }));
        stats.notFound++;
        if (allow404) return null;
        throw new Error(`HTTP ${res.status} for ${clean}: ${sanitizeUrl(text).slice(0, 120)}`);
      }
      lastErr = new Error(`HTTP ${res.status} for ${clean}`);
    } catch (e) {
      if (/^(BLOCKED|HTTP 4)/.test(String(e.message))) throw e;
      lastErr = new Error(sanitizeUrl(e.message));
    }
    await sleep(1000 * 2 ** attempt);
  }
  throw lastErr;
}

/** Census API tabular JSON ([header, ...rows]) to objects. */
export function tbl(raw) { const [hdr, ...data] = raw; return data.map((r) => Object.fromEntries(hdr.map((h, i) => [h, r[i]]))); }

/** Write one staged output file (columnar, same layout as moe-repull-v1/v2/v3) and return {file, sha1, rows}. */
export function writeStaged(name, header, fields, rows, { sub = '' } = {}) {
  const dir = path.join(STAGE_ROOT, sub);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const out = { ...header, fields, rows };
  const text = JSON.stringify(out);
  if (/(?:api_?key|registrationkey|userid)=[A-Za-z0-9]{8,}/i.test(text)) throw new Error('credential-like parameter found in output: refusing to write ' + name);
  fs.writeFileSync(file, text);
  return { file, sha1: sha1File(file), rows: rows.length, bytes: Buffer.byteLength(text) };
}

export const STAGE_NOTE = 'p2 precision re-pull (work package S1, 2026-12-26). Staged ONLY: never a registered public/data file. One row per cell whose reconciled value equals the staged value at the served precision. Credentials are never recorded; source_url is the key-free path.';

export function nowIso() { return new Date().toISOString(); }
export function parseArgs(argv = process.argv.slice(2)) {
  const a = {};
  for (const x of argv) { const m = x.match(/^--([^=]+)(?:=(.*))?$/); if (m) a[m[1]] = m[2] ?? true; }
  return a;
}
