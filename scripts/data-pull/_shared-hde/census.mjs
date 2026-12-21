// Shared Census API client for the housing / demographics / education data-gap pulls.
// - Key is read ONLY from process.env.CENSUS_API_KEY or .env.local; it is never logged or written.
// - Raw responses are cached (key stripped from the cache key) under scripts/data-pull/.cache/census/.
// - Rate limited, retried with backoff; idempotent (re-runs hit the cache).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..', '..');
export const CACHE_DIR = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'census');
export const OUT_DIR = path.join(ROOT, 'public', 'data');

function loadKey(name) {
  if (process.env[name]) return process.env[name];
  const f = path.join(ROOT, '.env.local');
  if (fs.existsSync(f)) {
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = line.match(new RegExp('^' + name + '=(.*)$'));
      if (m) return m[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return '';
}
const KEY = loadKey('CENSUS_API_KEY');
if (!KEY) { console.error('CENSUS_API_KEY missing (env or .env.local) - stopping.'); process.exit(2); }

fs.mkdirSync(CACHE_DIR, { recursive: true });
// Pull log (observability): one JSON line per API call - endpoint WITHOUT the key, status, rows, cache hit, latency. Git-ignored (.cache).
export const PULL_LOG = path.join(ROOT, 'scripts', 'data-pull', '.cache', 'pull-log.jsonl');
function logPull(rec) { try { fs.appendFileSync(PULL_LOG, JSON.stringify({ ts: new Date().toISOString(), ...rec }) + '\n'); } catch {} }
let last = 0;
const MIN_GAP_MS = 120; // ~8 req/s, well below Census limits
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET a Census API URL (without key). Returns parsed JSON (array-of-arrays) or throws. Cached. */
export async function censusGet(url, { allow404 = false } = {}) {
  const h = crypto.createHash('sha1').update(url).digest('hex');
  const cf = path.join(CACHE_DIR, h + '.json');
  if (fs.existsSync(cf)) {
    const c = JSON.parse(fs.readFileSync(cf, 'utf8'));
    if (c.status === 'ok') { logPull({ endpoint: url, status: 200, rows: Array.isArray(c.body) ? c.body.length - 1 : null, cached: true }); return c.body; }
    if (c.status === 'nf' && allow404) { logPull({ endpoint: url, status: c.http ?? 404, rows: 0, cached: true }); return null; }
  }
  const full = url + (url.includes('?') ? '&' : '?') + 'key=' + KEY;
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = MIN_GAP_MS - (Date.now() - last);
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const t0 = Date.now();
    try {
      const res = await fetch(full, { headers: { 'User-Agent': 'nea-data-pull/1.0' } });
      const text = await res.text();
      logPull({ endpoint: url, status: res.status, attempt, ms: Date.now() - t0, bytes: text.length, cached: false });
      if (res.status === 200) {
        const body = JSON.parse(text);
        fs.writeFileSync(cf, JSON.stringify({ status: 'ok', url, fetched_at: new Date().toISOString(), body }));
        return body;
      }
      if (res.status === 204 || res.status === 404 || res.status === 400) {
        // 400 usually = unknown variable / unsupported geography for this vintage
        fs.writeFileSync(cf, JSON.stringify({ status: 'nf', url, http: res.status, msg: text.slice(0, 200) }));
        if (allow404) return null;
        throw new Error(`HTTP ${res.status} for ${url}: ${text.slice(0, 160)}`);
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

export function table(rows) {
  const [hdr, ...data] = rows;
  return data.map((r) => Object.fromEntries(hdr.map((h, i) => [h, r[i]])));
}

const API = 'https://api.census.gov/data';
/** Build ACS5/ACS1 URL. geo: 'state'|'county'|'place'|'zcta'|'tract' */
export function acsUrl({ year, survey = 'acs5', vars, geo, profile = '' }) {
  const ds = `${API}/${year}/acs/${survey}${profile}`;
  const v = ['NAME', ...vars].join(',');
  switch (geo) {
    case 'state': return `${ds}?get=${v}&for=state:31`;
    case 'county': return `${ds}?get=${v}&for=county:*&in=state:31`;
    case 'place': return `${ds}?get=${v}&for=place:*&in=state:31`;
    case 'tract': return `${ds}?get=${v}&for=tract:*&in=state:31&in=county:*`;
    case 'zcta':
      // ZCTA: vintages <= 2019 required &in=state; 2020+ is national only (we filter to NE ZCTAs by prefix list)
      return year <= 2019 ? `${ds}?get=${v}&for=zip%20code%20tabulation%20area:*&in=state:31`
                          : `${ds}?get=${v}&for=zip%20code%20tabulation%20area:*`;
    default: throw new Error('geo ' + geo);
  }
}
export function geoIdOf(rec, geo) {
  switch (geo) {
    case 'state': return '31';
    case 'county': return '31' + rec.county;
    case 'place': return '31' + rec.place;
    case 'tract': return '31' + rec.county + rec.tract;
    case 'zcta': return rec['zip code tabulation area'];
  }
}
export const toNum = (x) => (x === null || x === undefined || x === '' ? null : Number(x));
/** Census sentinel codes (negative large numbers) -> null */
export const clean = (x) => { const n = toNum(x); return n === null || Number.isNaN(n) || n <= -111111111 ? null : n; };
