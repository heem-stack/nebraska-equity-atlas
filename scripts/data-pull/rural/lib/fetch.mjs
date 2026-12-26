// Shared helpers for the rural pipeline: polite cached download, key redaction, in-process env loading.
// Keys are read from .env.local into process memory only; they are never printed, logged or written.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
export const CACHE = process.env.RURAL_CACHE || 'C:/Users/meeha/gate-scratch/stat-verify/topic-rural-data';
export const RAW = path.join(CACHE, 'raw');
fs.mkdirSync(RAW, { recursive: true });
// Shared source cache (fix-reports/machine-efficiency-protocol.md rule 3): any session may read; this pipeline is the writer for what it downloads.
export const SHARED = 'C:/Users/meeha/gate-scratch/source-cache';
const UA = 'NebraskaEquityAtlas-research (public-data pipeline)';

export function loadEnvLocal() {
  const f = path.join(ROOT, '.env.local');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
export const redact = (s) => String(s).replace(/([?&](?:key|api_key|apikey)=)[^&\s]+/gi, '$1REDACTED');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
async function polite(minGapMs = 260) { const w = last + minGapMs - Date.now(); if (w > 0) await sleep(w); last = Date.now(); }

/** GET url -> Buffer, with disk cache keyed by (url minus key params). Retries 429/5xx with backoff. */
export async function get(url, { cacheName, retries = 5, binary = true, headers = {} } = {}) {
  const clean = redact(url);
  const name = cacheName || crypto.createHash('sha1').update(clean).digest('hex').slice(0, 16);
  const file = path.join(RAW, name);
  const host = (() => { try { return new URL(clean).hostname; } catch { return 'unknown'; } })();
  const shared = path.join(SHARED, host, name);
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return fs.readFileSync(file);
  if (fs.existsSync(shared) && fs.statSync(shared).size > 0) { const b = fs.readFileSync(shared); fs.writeFileSync(file, b); return b; }
  let err;
  for (let i = 0; i <= retries; i++) {
    await polite();
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, redirect: 'follow' });
      if (res.status === 429 || res.status >= 500) { err = new Error(`HTTP ${res.status} ${clean}`); await sleep(1000 * 2 ** i); continue; }
      if (!res.ok) throw new Error(`HTTP ${res.status} ${clean}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.mkdirSync(path.dirname(shared), { recursive: true });
      const tmp = `${shared}.${process.pid}.tmp`; fs.writeFileSync(tmp, buf); fs.renameSync(tmp, shared); // atomic: temp then rename
      fs.writeFileSync(file, buf);
      return buf;
    } catch (e) { err = new Error(redact(e.message)); if (i === retries) break; await sleep(1000 * 2 ** i); }
  }
  throw err;
}
export const getJson = async (url, o = {}) => JSON.parse((await get(url, o)).toString('utf8'));
export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Census API with in-process key (never logged). */
export async function census(pathAndQuery, { cacheName } = {}) {
  loadEnvLocal();
  const key = process.env.CENSUS_API_KEY;
  const sep = pathAndQuery.includes('?') ? '&' : '?';
  const url = `https://api.census.gov/data/${pathAndQuery}${key ? `${sep}key=${key}` : ''}`;
  // cache name derived from the key-free URL so keys never reach file names
  const name = cacheName || 'census_' + crypto.createHash('sha1').update(redact(url).replace(/[?&]key=.*$/, '')).digest('hex').slice(0, 20) + '.json';
  return getJson(url, { cacheName: name });
}
