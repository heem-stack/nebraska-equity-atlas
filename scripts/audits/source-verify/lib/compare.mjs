// source-verify / lib / compare.mjs  (pure functions: no I/O, no network; unit-tested by __tests__/source-verify-compare.test.ts)
//
// compareCell() compares ONE served cell with the value re-derived from its origin and returns a status:
//   MATCH                 served equals a value the origin publishes directly (counts, medians, a published rate), exactly or within the
//                         rounding of the served field (half a unit of its last decimal)
//   TRANSFORM_EXPLAINED   served equals a DOCUMENTED transform of published cells (share = numerator / denominator, ratio of two medians,
//                         sum of lines, all-race = sum of race tables), at served precision. The transform name is returned.
//   MISMATCH              unexplained difference, a value with no origin estimate, a sentinel served as a number, or a valid origin value
//                         dropped without a suppression reason. Always carries a `sub` reason.
//   SUPPRESSED_BY_POLICY  the served cell is intentionally hidden (null + suppression flag/reason) although the origin publishes a value:
//                         counted separately, never a mismatch and never counted as verified
//   NULL_CONFIRMED        served has no value and the origin has none either (the absence is confirmed; not counted as verified)
//   UNVERIFIABLE          no origin rule reaches the cell (reason in `sub`); produced by the runner, listed here for completeness
export const STATUS = Object.freeze({
  MATCH: 'MATCH',
  TRANSFORM_EXPLAINED: 'TRANSFORM_EXPLAINED',
  MISMATCH: 'MISMATCH',
  SUPPRESSED_BY_POLICY: 'SUPPRESSED_BY_POLICY',
  NULL_CONFIRMED: 'NULL_CONFIRMED',
  UNVERIFIABLE: 'UNVERIFIABLE',
});
export const VERIFIED = new Set([STATUS.MATCH, STATUS.TRANSFORM_EXPLAINED]);

/** reasons a series (or a cell) cannot be verified. `backend_pending` is the only reason that means "API-obtainable, our verifier does not do it yet". */
export const UNVERIFIABLE_REASONS = Object.freeze({
  backend_pending: 'API-obtainable, but this release has no verifier backend for the series',
  no_machine_spec: 'API-obtainable source, but the pipeline carries no machine-readable table/variable/transform declaration for the series',
  no_api: 'the source publishes no API (bulk files, web pages or reports only)',
  bulk_file_not_api: 'official bulk file; the standing rule allows API-obtainable data only, no manual or bulk downloads',
  manual_file: 'manual download or request-based data (data agreement, account, FOIA)',
  source_blocked: 'the source answers 403 / Access Denied to automated clients (never retried with another User-Agent)',
  key_missing: 'a credential for the source is not held',
  modeled_derived: 'modeled, composite or derived by the project with no origin value to compare',
  typed_value: 'value typed by hand (no generator, no origin)',
  legacy_no_lineage: 'legacy fold series with no generator and no recoverable lineage',
  origin_not_published: 'the origin does not publish this geography / vintage / group',
  no_origin_rule_for_cell: 'the series has an origin rule, but not for this level / year / race',
  not_run_in_scope: 'cell is in scope of a backend but was outside the vintages / levels fetched in this run',
  all_race_not_derivable: 'the origin publishes no all-race table for this measure and a race-alone table is missing for the geography: the served all-race value cannot be re-derived (listed, never counted as verified)',
  cache_miss_offline: 'the origin response is not in the cache and the run was offline (no network, no key): re-run online once to fill the cache',
});

export const decimalsOf = (x) => {
  if (!Number.isFinite(x)) return 0;
  const s = String(x);
  if (/e/i.test(s)) { const [m, e] = s.toLowerCase().split('e'); return Math.max(0, (m.split('.')[1] || '').length - Number(e)); }
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
};

const SENTINELS = [-666666666, -555555555, -333333333, -222222222, -999999999, -888888888, -777777777, -111111111];
/**
 * Sentinel lists PER BACKEND. A served number equal to a missing-data code is a leak ("sentinel_served_as_value"). The Census backends also treat anything at or below -100,000,000
 * as a leaked code (their dollar and count fields never go that low). A source whose legitimate values can go that low (BEA: net adjustments of -$250 million are real) is listed
 * with exact codes only, so the floor rule does not fire when the origin publishes exactly that number. A backend not listed here uses the Census rule.
 */
export const SENTINEL_RULES = Object.freeze({ census: { codes: SENTINELS, floor: -100000000 }, exact: { codes: SENTINELS, floor: null } });
// Wave 2 integration: every backend of lib/backend-registry.mjs is listed. The Census API backends (acs, censusds, decennial, qwi, business, pep, sahie, cps, j2j) and urban keep the Census rule;
// every other origin (BEA, CDC, CMS, FBI, BLS, FCC, HUD, HMDA, USCS, NAEP, USAspending and the bulk-file sources) never uses the Census codes as a floor, so only the exact codes are leaks.
const CENSUS_API = ['acs', 'censusds', 'decennial', 'qwi', 'business', 'urban', 'pep', 'sahie', 'cps', 'j2j', 'abs'];
const OTHER_ORIGINS = ['bea', 'cdc', 'cms', 'fbi', 'bls', 'fcc', 'hud', 'hmda', 'uscs', 'naep', 'usaspending', 'lodes', 'crdc', 'qcew', 'ipeds', 'epa', 'sba', 'edfacts', 'ccd', 'misc', 'research', 'cdc2', 'cms2', 'fbi2', 'fars', 'scorecard'];
export const BACKEND_SENTINEL_RULE = Object.freeze({ ...Object.fromEntries(CENSUS_API.map((b) => [b, 'census'])), ...Object.fromEntries(OTHER_ORIGINS.map((b) => [b, 'exact'])) });
export const sentinelRuleOf = (backend) => SENTINEL_RULES[Object.hasOwn(BACKEND_SENTINEL_RULE, backend) ? BACKEND_SENTINEL_RULE[backend] : 'census'];
export const isSentinel = (n, backend) => { if (typeof n !== 'number') return false; const r = sentinelRuleOf(backend); return r.codes.includes(n) || (r.floor !== null && n <= r.floor); };

/** half a unit of the last served decimal: the documented rounding tolerance of a served field */
export function roundingTolerance(servedValue, declaredDecimals) {
  // never looser than the decimals the value is written with, never looser than the registry's declared decimals
  const d = Math.max(Number.isInteger(declaredDecimals) && declaredDecimals >= 0 ? declaredDecimals : 0, decimalsOf(servedValue));
  return 0.5 * 10 ** -Math.min(d, 9);
}

// Floating-point equality: two numbers that differ by a few ulps only. NOT a rounding allowance. The old rule (1e-9 x max(1, |origin|)) was a relative 1e-9, which is a full
// unit on a value of $1,000,000,000: an error of $1 passed as an exact MATCH. Now an absolute 1e-9 for small values plus a relative 1e-13 (about 800 ulps; an ordinary sum,
// product or quotient of a few published numbers is off by 1 to 4 ulps), i.e. 0.0001 on $1,000,000,000 and 0.1 on $1e12. Anything larger must be explained by rounding to the
// precision the value is served with (roundingTolerance below, half a unit of the last decimal) or it is a MISMATCH.
export const EPS = 1e-9;          // absolute floor (kept: the code still adds it to the rounding tolerance for the same float noise)
export const FLOAT_REL = 1e-13;   // relative float tolerance
export const floatTolerance = (origin) => Math.max(EPS, FLOAT_REL * Math.abs(origin));

/**
 * backend (optional): the verifier backend name; it selects the sentinel list (BACKEND_SENTINEL_RULE), default the Census rule
 * served: { value: number|null, suppressed?: boolean, reason?: string|null, moe?: number|null, decimals?: number }
 * origin: { found: boolean, value: number|null, moe?: number|null, directlyPublished?: boolean, transform?: string|null,
 *           suppressByRule?: string|null, sentinel?: boolean }
 * returns { status, sub, absDiff, relDiff, rounded, moe: 'match'|'off'|null }
 */
export function compareCell({ served, origin, backend }) {
  const sv = served.value;
  const hasS = typeof sv === 'number' && Number.isFinite(sv);
  const out = (status, sub, extra = {}) => ({ status, sub, absDiff: extra.absDiff ?? null, relDiff: extra.relDiff ?? null, rounded: !!extra.rounded, moe: extra.moe ?? null });

  if (hasS && isSentinel(sv, backend)) return out(STATUS.MISMATCH, 'sentinel_served_as_value');
  if (typeof sv === 'number' && !Number.isFinite(sv)) return out(STATUS.MISMATCH, 'non_finite_value');

  const ov = origin && origin.found ? origin.value : null;
  const hasO = typeof ov === 'number' && Number.isFinite(ov);

  if (!hasO) {
    if (hasS) return out(STATUS.MISMATCH, origin && origin.sentinel ? 'origin_is_sentinel_served_has_value' : 'value_without_origin_estimate');
    return out(STATUS.NULL_CONFIRMED, 'both_null');
  }
  if (!hasS) {
    const hidden = !!(served.suppressed || served.reason);
    if (hidden) {
      const documented = origin.suppressByRule || served.reason === 'low_n' || served.reason === 'high_moe' || served.reason === 'api_no_estimate' ? null : 'reason_not_a_documented_rule';
      const ruleFires = !!origin.suppressByRule;
      const stdReason = served.reason === 'low_n' || served.reason === 'high_moe';
      return out(STATUS.SUPPRESSED_BY_POLICY, ruleFires ? 'rule_reproduced' : stdReason ? 'rule_not_reproduced_on_origin' : documented || 'suppressed_with_reason');
    }
    return out(STATUS.MISMATCH, 'origin_value_dropped_without_suppression');
  }

  const tol = roundingTolerance(sv, served.decimals);
  const absDiff = Math.abs(sv - ov);
  const relDiff = ov !== 0 ? absDiff / Math.abs(ov) : (absDiff === 0 ? 0 : null);
  const exact = absDiff <= floatTolerance(ov);
  let moe = null;
  if (typeof served.moe === 'number' && origin && typeof origin.moe === 'number') {
    const mt = Math.max(roundingTolerance(served.moe, undefined), 0.02 * Math.abs(origin.moe));
    const alt = typeof origin.moeAlt === 'number' ? Math.abs(served.moe - origin.moeAlt) <= mt + EPS : false;   // second documented derivation (plain root-sum-of-squares)
    moe = Math.abs(served.moe - origin.moe) <= mt + EPS || alt ? 'match' : 'off';
  }
  if (exact || absDiff <= tol + EPS) {
    const direct = origin.directlyPublished !== false && !origin.transform;
    return out(direct ? STATUS.MATCH : STATUS.TRANSFORM_EXPLAINED, exact ? (direct ? 'exact' : origin.transform) : 'within_served_rounding', { absDiff, relDiff, rounded: !exact, moe });
  }
  // documented double rounding of a published rate (3 decimals then 2: stat-census root cause 10): error stays under half a unit plus a tenth of a half unit
  const tolWritten = 0.5 * 10 ** -Math.min(decimalsOf(sv), 9);   // double rounding happened at the precision the value was WRITTEN with (the registry may declare finer decimals than a not-yet-regenerated cell carries)
  if (origin.transform && /share|pct|rate/.test(origin.transform) && absDiff <= tolWritten * 1.1 + EPS) {
    return out(STATUS.TRANSFORM_EXPLAINED, 'double_rounding_documented', { absDiff, relDiff, rounded: true, moe });
  }
  return out(STATUS.MISMATCH, scaleHint(sv, ov) || 'value_differs', { absDiff, relDiff, moe });
}

/** cheap hypothesis for a numeric mismatch (never used to excuse it) */
export function scaleHint(sv, ov) {
  if (!(ov !== 0) || !(sv !== 0)) return null;
  const r = sv / ov;
  const near = (x, t) => Math.abs(x - t) / Math.abs(t) < 0.01;
  if (near(r, 100)) return 'served_is_100x_origin';
  if (near(r, 0.01)) return 'served_is_one_hundredth_of_origin';
  if (near(r, 1000)) return 'served_is_1000x_origin';
  if (near(r, 0.001)) return 'served_is_one_thousandth_of_origin';
  if (near(r, -1)) return 'sign_flipped';
  return null;
}

/** ordered tally helper: counters per status plus the verified total */
export function newTally() {
  return { rows: 0, valueRows: 0, MATCH: 0, TRANSFORM_EXPLAINED: 0, MISMATCH: 0, SUPPRESSED_BY_POLICY: 0, NULL_CONFIRMED: 0, UNVERIFIABLE: 0, rounded: 0, doubleRounded: 0, moeChecked: 0, moeOff: 0 };
}
export function addToTally(t, served, res) {
  t.rows++;
  if (typeof served.value === 'number') t.valueRows++;
  t[res.status]++;
  if (res.rounded) t.rounded++;
  if (res.sub === 'double_rounding_documented') t.doubleRounded++;
  if (res.moe) { t.moeChecked++; if (res.moe === 'off') t.moeOff++; }
}
export const verifiedOf = (t) => t.MATCH + t.TRANSFORM_EXPLAINED;
export function mergeTally(a, b) { for (const k of Object.keys(b)) a[k] = (a[k] || 0) + b[k]; return a; }
