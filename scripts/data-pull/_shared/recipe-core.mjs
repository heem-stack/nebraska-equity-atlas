// scripts/data-pull/_shared/recipe-core.mjs
// The BREADCRUMB CONTRACT in code (pure, no I/O, no network, no keys). One recipe record per served series says how its values are obtained from the
// system of origin and how a served cell is re-derived from the response, so the source-of-origin verifier (scripts/audits/source-verify) and any
// reviewer can repeat the pull. The same module is imported by the pull-time helper (provenance.mjs) and by the verifier (lib/recipe.mjs).
// Documentation: scripts/audits/source-verify/CONTRACT.md and docs/data-standard.md section 10.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'recipe-contract.json'), 'utf8'));
export const CONTRACT_VERSION = CONTRACT.contract_version;

/** Series that cannot be re-derived from an open API response carry an exemption instead of a recipe. The reason is one of these four (recipe-contract.json). */
export const EXEMPTION_REASONS = Object.freeze([...CONTRACT.exemption_reasons]);

/** The verifier's per-cell UNVERIFIABLE reasons (lib/compare.mjs) that are series-level exemptions, mapped to the contract enum. Anything else is a GAP, not an exemption. */
export const VERIFIER_REASON_TO_EXEMPTION = Object.freeze({ ...CONTRACT.verifier_reason_to_exemption });

/** transform ids: the arithmetic that turns published origin cells into the served value (the formula text is free, the id is the machine key).
 *  published_value  served = one published estimate, unchanged        sum_of_lines  sum of several published lines
 *  share_pct        100 * sum(num lines) / (sum(den lines) - sum(denMinus lines))      ratio       ratio of two published estimates
 *  per_1000         1000 * numerator / denominator                    pct_change    100 * (new - old) / old
 *  scale_x1000      published value * 1000 (origin reports thousands)  all_race_sum  all-race value = sum of race-iteration tables A..G
 *  other            anything else: the formula text must say exactly what is computed */
export const TRANSFORM_IDS = Object.freeze([...CONTRACT.transform_ids]);

/** keys a recipe record has to carry; an `exemption` record replaces all but series_id / contract_version / source.system */
export const RECIPE_REQUIRED = Object.freeze([...CONTRACT.required]);

const CRED_PARAM = /(?:^|[?&])(?:api_?key|key|registrationkey|userid|user_id|token|apikey|x-api-key)=[^&#\s"']*/i;
const SECRET_PARAMS = /([?&])(?:api_?key|key|registrationkey|userid|user_id|token|apikey|x-api-key)=[^&#\s"']*/gi;

/** drop every credential-bearing query parameter from a URL: the only form that may be stored, hashed, logged or reported */
export function stripCredentials(u) {
  return String(u).replace(SECRET_PARAMS, '$1').replace(/\?&/, '?').replace(/&&+/g, '&').replace(/[?&]$/, '');
}
export const hasCredential = (u) => CRED_PARAM.test(String(u));

/** canonical JSON: keys sorted at every depth, no whitespace, undefined dropped. The Python twin (provenance.py) produces the same bytes (ASCII and integers only inside recipes). */
export function canonicalize(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map((x) => (x === undefined ? 'null' : canonicalize(x))).join(',') + ']';
  return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canonicalize(v[k])).join(',') + '}';
}
export const sha256 = (x) => crypto.createHash('sha256').update(x).digest('hex');

/** stable id of a recipe BODY: any change of request, selection, transform or rounding changes the id, so a pull record that carries an older id is detectably stale */
export function recipeId(body) {
  const { recipe_id: _drop, ...rest } = body;   // eslint-disable-line no-unused-vars
  return 'rcp_' + sha256(canonicalize(rest)).slice(0, 16);
}

/** fingerprint of a raw response: sha256 of its bytes (string bodies are taken as UTF-8) */
export const fingerprint = (body) => sha256(Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'));

/** sha256 of the credential-free request: the key under which a response is stored and found again (same rule as the verifier cache) */
export const requestKey = (url) => sha256(stripCredentials(url));

const get = (o, p) => p.split('.').reduce((a, k) => (a === undefined || a === null ? undefined : a[k]), o);

/** list of problems with a recipe record (empty = valid). Exemption records need only series_id, contract_version, source.system and a valid exemption. */
export function validateRecipe(r) {
  const errs = [];
  if (!r || typeof r !== 'object') return ['recipe is not an object'];
  if (r.contract_version !== CONTRACT_VERSION) errs.push(`contract_version must be ${CONTRACT_VERSION}`);
  if (!r.series_id || typeof r.series_id !== 'string') errs.push('series_id missing');
  if (r.exemption) {
    if (!EXEMPTION_REASONS.includes(r.exemption.reason)) errs.push(`exemption.reason must be one of ${EXEMPTION_REASONS.join(', ')}`);
    if (!r.exemption.note || String(r.exemption.note).length < 10) errs.push('exemption.note (10+ characters) missing');
    if (!get(r, 'source.system')) errs.push('source.system missing');
    return errs;
  }
  for (const p of RECIPE_REQUIRED) { const v = get(r, p); if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) errs.push(`${p} missing`); }
  const t = get(r, 'request.template');
  if (typeof t === 'string' && hasCredential(t)) errs.push('request.template carries a credential parameter (templates are key-free; the key is read in-process by NAME)');
  const tid = get(r, 'transform.id');
  if (tid && !TRANSFORM_IDS.includes(tid)) errs.push(`transform.id ${tid} is not one of ${TRANSFORM_IDS.join(', ')}`);
  if (r.recipe_id && r.recipe_id !== recipeId(r)) errs.push('recipe_id does not match the recipe body (stale or hand-edited)');
  return errs;
}

/** attach the stable id to a recipe body (throws if the body is invalid, so a pull script fails loudly instead of recording a broken breadcrumb) */
export function defineRecipe(body) {
  const b = { contract_version: CONTRACT_VERSION, ...body };
  const errs = validateRecipe(b);
  if (errs.length) throw new Error('invalid recipe for ' + (b.series_id || '?') + ': ' + errs.join('; '));
  return { ...b, recipe_id: recipeId(b) };
}
