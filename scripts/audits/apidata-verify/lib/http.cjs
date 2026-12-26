'use strict';
/**
 * Key-safe, cached, rate-limited HTTP client for the stat-apidata audit.
 *
 * - Keys are read in-process from .env.local (or the environment) and are NEVER printed, logged, or written to disk.
 * - The cache key is the URL with every secret query parameter removed; cache files hold only the key-free response body.
 * - Every log line goes through redact().
 * - Max 4 requests/second overall (250 ms gap), retry with backoff on 429/5xx.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const CACHE_DIR = process.env.APIDATA_CACHE_DIR || 'C:\\Users\\meeha\\gate-scratch\\stat-verify\\stat-apidata';
const SECRET_PARAMS = new Set(['key', 'api_key', 'api-key', 'apikey', 'x-api-key', 'token', 'apikey']);

const ENV = {};
function loadEnv() {
  const p = path.join(ROOT, '.env.local');
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#') || !t.includes('=')) continue;
    const i = t.indexOf('=');
    ENV[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^["']|["']$/g, '');
  }
}
loadEnv();

function secretValues() {
  return Object.entries(ENV)
    .filter(([k, v]) => /KEY|SECRET|TOKEN/i.test(k) && v && v.length >= 8)
    .map(([, v]) => v);
}
function redact(s) {
  let out = String(s);
  for (const v of secretValues()) out = out.split(v).join('***');
  return out.replace(/((?:api_?key|key|token)=)[A-Za-z0-9_\-]{12,}/gi, '$1***');
}
function secret(name) {
  const v = process.env[name] || ENV[name];
  return v || null;
}
function hasSecret(name) { return !!secret(name); }

let lastCall = 0;
const GAP_MS = 260;
async function throttle() {
  const wait = lastCall + GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Shared machine-wide source cache (efficiency protocol rule 3): C:\\Users\\meeha\\gate-scratch\\source-cache\\<host>\\<sha1>.json (key-free responses). Read first; write via temp+rename.
const SHARED_DIR = process.env.APIDATA_SHARED_CACHE || 'C:\\Users\\meeha\\gate-scratch\\source-cache';
function sharedPath(urlNoSecret, bodyKey) {
  const h = crypto.createHash('sha1').update(urlNoSecret + '\n' + (bodyKey || '')).digest('hex');
  const host = urlNoSecret.split('/')[2].replace(/[^a-z0-9]+/gi, '_');
  return path.join(SHARED_DIR, host, `${h}.json`);
}
function atomicWrite(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let a = 0; a < 5; a++) { try { fs.renameSync(tmp, p); return; } catch (e) { if (a === 4) { try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ } return; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); } }
}

function cachePath(urlNoSecret, bodyKey) {
  const h = crypto.createHash('sha1').update(urlNoSecret + '\n' + (bodyKey || '')).digest('hex');
  const host = urlNoSecret.split('/')[2].replace(/[^a-z0-9]+/gi, '_');
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  return path.join(CACHE_DIR, `${host}_${h}.json`);
}

/**
 * opts: { params, secretParam: [name, envVarName], headers, method, body, raw, noCache, retries, timeoutMs }
 * Returns parsed JSON (or text if raw). Throws Error with redacted message on failure.
 */
async function get(url, opts = {}) {
  const { params = {}, secretParam, headers = {}, method = 'GET', body, raw = false, noCache = false, retries = 4, timeoutMs = 90000 } = opts;
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) {
    if (SECRET_PARAMS.has(k.toLowerCase())) throw new Error('secret param passed as plain param: use secretParam');
    u.searchParams.set(k, String(v));
  }
  const noSecret = u.toString();
  const cp = cachePath(noSecret, body ? String(body) : '');
  if (!noCache && fs.existsSync(cp)) {
    const t = fs.readFileSync(cp, 'utf8');
    return raw ? t : JSON.parse(t);
  }
  const sp = process.env.APIDATA_NO_SHARED ? null : sharedPath(noSecret, body ? String(body) : '');
  if (!noCache && sp && fs.existsSync(sp)) {
    const t = fs.readFileSync(sp, 'utf8');
    atomicWrite(cp, t);
    return raw ? t : JSON.parse(t);
  }
  const reqUrl = new URL(noSecret);
  const reqHeaders = { 'User-Agent': 'stat-accuracy-audit/1.0 (research; contact via project owner)', Accept: 'application/json, text/csv, */*', ...headers };
  if (secretParam) {
    const [pname, envName] = secretParam;
    const val = secret(envName);
    if (!val) throw new Error(`NO_KEY:${envName}`);
    if (pname.startsWith('header:')) reqHeaders[pname.slice(7)] = val; else reqUrl.searchParams.set(pname, val);
  }
  let lastErr = '';
  for (let a = 0; a < retries; a++) {
    await throttle();
    try {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(reqUrl.toString(), { method, headers: reqHeaders, body, signal: ctrl.signal });
      clearTimeout(to);
      const text = await res.text();
      if (res.status === 200) {
        atomicWrite(cp, text);
        if (sp) atomicWrite(sp, text);
        return raw ? text : JSON.parse(text);
      }
      lastErr = `HTTP ${res.status}: ${redact(text.slice(0, 200))}`;
      if ([400, 401, 403, 404].includes(res.status)) { const e = new Error(lastErr); e.status = res.status; throw e; }
      if (res.status === 204) { const e = new Error('HTTP 204'); e.status = 204; throw e; }
    } catch (e) {
      if (e.status) throw new Error(redact(e.message));
      lastErr = redact(String(e && e.message || e));
    }
    await sleep(1500 * (a + 1));
  }
  throw new Error(`GET failed: ${redact(noSecret)} :: ${lastErr}`);
}

module.exports = { get, redact, secret, hasSecret, ENV_NAMES: () => Object.keys(ENV), CACHE_DIR, ROOT, sleep };
