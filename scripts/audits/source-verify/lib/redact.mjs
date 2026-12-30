// source-verify / lib / redact.mjs
// Credentials are read in-process BY NAME from process.env or <repo>/.env.local and are never printed, logged, written to a file,
// put in a cache key / file name / report. Every string that leaves a module (log line, error message, cache record, report cell) goes
// through redact() / sanitizeUrl() first.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './paths.mjs';

/** the variable NAMES this stage may use (names only; values never leave this module) */
export const KEY_ENV_NAMES = ['CENSUS_API_KEY', 'DATA_GOV_API_KEY', 'BLS_API_KEY', 'BEA_API_KEY', 'DOL_API_KEY', 'FCC_API_KEY', 'LEGISCAN_API_KEY'];
const memo = new Map();

/** value of an env variable (process.env first, then .env.local), or '' when missing */
export function loadSecret(name) {
  if (memo.has(name)) return memo.get(name);
  let v = process.env[name] || '';
  if (!v) {
    const f = path.join(ROOT, '.env.local');
    if (fs.existsSync(f)) {
      const re = new RegExp('^' + name + '=(.*)$');
      for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
        const m = line.match(re);
        if (m) { v = m[1].trim().replace(/^["']|["']$/g, ''); break; }
      }
    }
  }
  memo.set(name, v);
  return v;
}

const SECRET_PARAMS = /([?&])(?:api_?key|key|registrationkey|userid|user_id|token|apikey|x-api-key)=[^&#\s"']*/gi;

/** drop every credential-bearing query parameter from a URL (used before hashing, caching, logging or reporting) */
export function sanitizeUrl(u) {
  return String(u).replace(SECRET_PARAMS, '$1').replace(/\?&/, '?').replace(/&&+/g, '&').replace(/[?&]$/, '');
}

/** redact credential values (by value and by parameter shape) from any text */
export function redact(s) {
  let t = String(s);
  for (const n of KEY_ENV_NAMES) {
    const v = memo.get(n) ?? '';
    if (v && v.length >= 6) t = t.split(v).join('<KEY>');
  }
  return t.replace(SECRET_PARAMS, '$1<KEY>').replace(/(x-api-key["']?\s*[:=]\s*["']?)[A-Za-z0-9_-]{8,}/gi, '$1<KEY>');
}

/** every non-empty secret value currently known (for the final scan only; never printed) */
export function knownSecretValues() {
  return KEY_ENV_NAMES.map((n) => loadSecret(n)).filter((v) => v && v.length >= 6);
}
