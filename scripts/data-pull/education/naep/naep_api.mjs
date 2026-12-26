// NAEP Data Service API client: cached, rate-limited (<= 2 req/s), retrying.
// Source: https://www.nationsreportcard.gov/api_documentation.aspx (public, no key).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '../../../..');
export const CACHE = 'C:/Users/meeha/gate-scratch/source-cache/naep'; // shared cache (machine-efficiency-protocol rule 3), keyed by URL hash
export const BASE = 'https://www.nationsreportcard.gov/DataService/GetAdhocData.aspx';
fs.mkdirSync(CACHE, { recursive: true });

let last = 0;
const GAP_MS = 650; // < 2 req/s to one host
async function throttle() {
  const now = Date.now();
  const wait = Math.max(0, last + GAP_MS - now);
  last = now + wait;
  if (wait) await new Promise((r) => setTimeout(r, wait));
}

export function buildUrl(params) {
  const q = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v)).replace(/%2C/g, ',').replace(/%3A/gi, ':')}`)
    .join('&');
  return `${BASE}?${q}`;
}

export async function naep(params, { refresh = false, tries = 5 } = {}) {
  const url = buildUrl(params);
  const key = crypto.createHash('sha1').update(url).digest('hex').slice(0, 20);
  const file = path.join(CACHE, key + '.json');
  if (!refresh && fs.existsSync(file)) {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    return c.body;
  }
  let lastErr;
  for (let i = 0; i < tries; i++) {
    await throttle();
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 90000);
      const res = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'nebraska-equity-atlas-data-pull/1.0 (research; polite 1.5 req/s)' } });
      clearTimeout(t);
      const text = await res.text();
      if (res.status === 429 || res.status >= 500) throw new Error('HTTP ' + res.status);
      let body;
      try { body = JSON.parse(text); } catch { body = { status: res.status, raw: text, result: [] }; }
      const tmp = file + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ url, fetched: new Date().toISOString(), http: res.status, body })); fs.renameSync(tmp, file);
      return body;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** i));
    }
  }
  throw new Error('NAEP fetch failed: ' + url + ' :: ' + lastErr);
}

/** Offline read: returns the cached body for these params, or null when the call was never made. */
export function naepCached(params) {
  const url = buildUrl(params);
  const key = crypto.createHash('sha1').update(url).digest('hex').slice(0, 20);
  const file = path.join(CACHE, key + '.json');
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8')).body;
}
