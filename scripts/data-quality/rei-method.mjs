/**
 * scripts/data-quality/rei-method.mjs -- the ONE definition of the Racial Equity Index (REI-NE) arithmetic.
 *
 * Used by build-rei-inputs.mjs (cell construction), build-rei-scores.mjs (scores, ranks, interval, county index) and the
 * jest suite (__tests__/rei-method.test.ts). lib/rei-tier.ts mirrors the TIER constants; __tests__/rei-method.test.ts
 * asserts the two stay identical.
 *
 * METHOD (v2, replaces the v1 "index of disparity about the group mean" that was published until Release 11):
 *
 *   1. One CELL = one geography x one indicator x one vintage year. Every group value in a cell comes from the SAME year.
 *   2. REFERENCE = the White value in the same cell (White as the source defines it; the basis is carried per indicator
 *      in rei_inputs.json as `referenceBasis`). v1 divided each group by the unweighted MEAN OF THE GROUP VALUES (mean of
 *      the published ratios = 1.0000 on all 1,611 indicator rows), which is neither the state rate, nor the all-race
 *      rate, nor any reference group the methodology page promises, and which moved whenever a group was added or dropped.
 *   3. DIRECTION is applied: perf_g = v_g / R for higher_better indicators and R / v_g for lower_better ones
 *      (perf > 1 means the group does BETTER than White). v1 used |RR - 1|, so a group doing better than White was
 *      scored as a disparity.
 *   4. PARITY_g = 100 * min(1, perf_g): 100 = at parity or better than White, 50 = the group fares twice as badly
 *      (rate ratio 2.0), 0 = no outcome at all. A favourable gap never raises or lowers the score below 100 for a group.
 *      Bounded to [0,100] so no single tiny group can move an indicator by more than 100/G points.
 *   5. RELIABILITY: a group value is used only if it is not flagged suppressed by ANY source copy of that cell and, when
 *      a denominator is known, the denominator is at least MIN_DENOMINATOR (100, the site's own suppression floor).
 *      Below state level (counties, places) a value with NO published denominator is not used at all, for the group and
 *      for the White reference alike: a small group's rate cannot be checked, and v1 let groups of 2 students set a county's
 *      education score. An exact 0 with no denominator is never used (a group that has no members reports 0). A cell needs a
 *      valid White value > 0 and at least MIN_GROUPS valid comparison groups. A lower_better indicator whose White value is
 *      0 is dropped (a ratio to zero is undefined).
 *   5a. STANDARD: every value is also classified with the site's reliability standard (lib/reliability.ts classifyReliability + usagePolicy, bundled at run time by
 *      build-rei-inputs.mjs); a value whose usagePolicy(...).derived is false (unreliable, suppressed, not_applicable) is flagged `u` and treated like a suppressed value.
 *      The strict rule above is therefore a subset of the standard: no REI input comes from a row the standard forbids to derive from.
 *   5b. CURRENCY: a cell whose vintage ends before MIN_VINTAGE_END is not used; where several vintages exist the latest one that scores is used.
 *   6. AGGREGATION: indicator parity = mean over its valid comparison groups; domain parity = mean over its indicators
 *      (a domain needs at least MIN_INDICATORS); REI = mean over domains (equal domain weights, at least MIN_DOMAINS).
 *      A geography below any minimum is NOT RATED: it gets rei = null, a reason, and no rank.
 *   7. RANK: rank 1 = HIGHEST REI (most equitable). Rank is computed only among RATED geographies of the SAME geo_type
 *      that were scored on the IDENTICAL set of domains, on the unrounded score, with competition ranking for ties
 *      (equal unrounded scores share a rank and the next rank is skipped).
 *   8. UNCERTAINTY: a seeded bootstrap over indicators within each domain (BOOTSTRAP_DRAWS draws) gives a 95% range that
 *      reflects how much the score depends on WHICH indicators are available. It is not a sampling-error interval (most
 *      sources publish no standard errors for the group rates); `confidence` says so.
 *   9. TIERS use the site's own rate-ratio bands (Results page: parity 1.0-1.1 / 1.1-1.5 / >1.5 / >2): parity = 100 / RR,
 *      so RR 1.1 = 90.9, RR 1.5 = 66.7, RR 2.0 = 50.
 */

export const METHOD_VERSION = 2;
export const REFERENCE_RACE = 'white';
export const COMPARISON_RACES = ['black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'];
export const ALL_RACES = [REFERENCE_RACE, ...COMPARISON_RACES];

/** the site's own suppression floor (education r1: 'denominator < 100'); applied to every group value that has a published denominator */
export const MIN_DENOMINATOR = 100;
export const MIN_GROUPS = 2;
/**
 * THE switch for groups with no published denominator below state level. DECISION (user, 2026-12-23): STRICT is the final rule; 'permissive' is kept only as
 * an unused, documented switch (its sensitivity numbers are in the stat-rei report: 36 of 93 counties rated instead of 5, 90 percent of the newly rated ones low
 * confidence, tier unstable for 23 of 31). Do not enable it for the published files. One documented setting, one command to regenerate:
 *   'strict'     (FINAL, published) a county/place value needs a published denominator >= MIN_DENOMINATOR, for the group and for White
 *   'permissive' a value with no denominator is used when it is not suppressed and not an exact 0 (a published denominator < MIN_DENOMINATOR, and any
 *                suppression flag, still exclude it); the size of such a group cannot be checked, so its score carries less assurance
 * Change it by setting REI_DENOMINATOR_POLICY=permissive for BOTH generators (build-rei-inputs.mjs then build-rei-scores.mjs), or edit the default here.
 * The policy is written into rei_inputs.json (definition.thresholds.DENOMINATOR_POLICY) and every rei_scores.json row (denominator_policy).
 */
export const DENOMINATOR_POLICY = process.env.REI_DENOMINATOR_POLICY === 'permissive' ? 'permissive' : 'strict';
/** does a geography of this type need a published denominator on every group value? (state-level survey/administrative values never do) */
export const requireDenominatorFor = (geoType, policy = DENOMINATOR_POLICY) => geoType !== 'state' && policy === 'strict';
/** a cell whose vintage ends before this year is not 'current' disparity and is not used (traffic-stop series end 2016) */
export const MIN_VINTAGE_END = 2018;
export const MIN_INDICATORS = 2;
export const MIN_DOMAINS = 2;
export const BOOTSTRAP_DRAWS = 1000;
export const BOOTSTRAP_SEED = 20261223;
/** a bootstrap range wider than this (points of REI) is labelled low confidence */
export const WIDE_RANGE = 20;

/** Tier cut points (parity points). RR 1.1 -> 90.9, RR 1.5 -> 66.7, RR 2.0 -> 50. Mirrored in lib/rei-tier.ts. */
export const TIER = { strong: 91, moderate: 67, significant: 50, mixedDomain: 67 };

/** Registry domains collapsed to the REI domain keys the site shows (the card has a label for each). */
export const DOMAIN_MAP = {
  economics: 'economics', workforce: 'economics',
  health: 'health', health_insurance: 'health',
  housing: 'housing', education: 'education', criminal_justice: 'criminal_justice',
  social_justice: 'criminal_justice',
};

const round = (x, d) => { const f = 10 ** d; return Math.round((x + Number.EPSILON) * f) / f; };
export const r2 = (x) => round(x, 2);

/** Write a file the way Windows tolerates: temp file, rename, retry when another process (indexer, editor, antivirus) holds a handle. */
export async function writeFileRetry(fs, file, text, tries = 8) {
  for (let i = 0; ; i++) {
    try { const tmp = file + '.tmp-' + process.pid; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); return; }
    catch (e) { if (i >= tries - 1) throw e; await new Promise((r) => setTimeout(r, 250 * (i + 1))); }
  }
}
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

/** Canonical group of a source row, from its primary label only (never from the numeric raceth code: it means different groups in different files). */
export function raceOfLabel(label) {
  const s = String(label ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/^(total|all|all races|all students)\b|state average|^nebraska\b|total \/ all/.test(s)) return 'all';
  if (/people.of.color|minority/.test(s)) return 'poc';
  if (/^other\b|^other\/|unknown|unreported/.test(s)) return 'other';
  if (/asian (and|or|\/) ?(pacific|p\.?i)|asian\/p\.?i|asian or pacific|asian \+ nhpi/.test(s)) return 'asian_pi';
  if (/pacific|nhpi|hawaiian/.test(s)) return 'nhpi';
  if (/white/.test(s)) return 'white';
  if (/black|african/.test(s)) return 'black';
  if (/hispanic|latino|latina/.test(s)) return 'hispanic';
  if (/asian/.test(s)) return 'asian';
  if (/aian|american indian|alaska|native american|^indigenous/.test(s)) return 'aian';
  if (/multi|mixed|two or more|more than one/.test(s)) return 'multiracial';
  return null;
}

/** performance relative to the reference: > 1 = better than White. null when undefined. */
export function perfRatio(value, ref, direction) {
  if (!Number.isFinite(value) || !Number.isFinite(ref) || ref <= 0 || value < 0) return null;
  if (direction === 'higher_better') return value / ref;
  if (direction === 'lower_better') return value === 0 ? Infinity : ref / value;
  return null;
}
/** parity of one group against the reference, 0-100 (100 = at parity or better than White). */
export function parityOf(value, ref, direction) {
  const p = perfRatio(value, ref, direction);
  if (p == null) return null;
  return 100 * Math.min(1, p);
}
/** directional rate ratio (> 1 = the group is worse off than White), the site convention of lib/disparity-metrics.ts computeRR. */
export function disadvantageRR(value, ref, direction) {
  const p = perfRatio(value, ref, direction);
  if (p == null) return null;
  return p === 0 ? Infinity : 1 / p;
}

/**
 * Score one cell. cell = { year, ref: {v,n,s}, groups: { race: {v,n,s} } } (s = 1 when suppressed).
 * Returns { ok, parity, groups: {race: parity}, dropped: {race: reason}, reason }.
 */
export function scoreCell(cell, direction, opts = {}) {
  const dropped = {};
  const ref = cell?.ref;
  const needN = opts.requireDenominator === true;
  if (!ref || ref.s || !Number.isFinite(ref.v)) return { ok: false, reason: 'no White reference value' };
  if (ref.u) return { ok: false, reason: 'White reference value is not reliable enough (reliability standard)' };
  if (ref.n == null && needN) return { ok: false, reason: 'White reference has no published denominator' };
  if (ref.n != null && ref.n < MIN_DENOMINATOR) return { ok: false, reason: 'White reference denominator below minimum' };
  if (!(ref.v > 0)) return { ok: false, reason: 'White reference value is zero (ratio undefined)' };
  const groups = {};
  for (const race of COMPARISON_RACES) {
    const g = cell.groups?.[race];
    if (!g) continue;
    if (g.s) { dropped[race] = 'suppressed'; continue; }
    if (g.u) { dropped[race] = 'not reliable enough (reliability standard)'; continue; }
    if (g.n != null && g.n < MIN_DENOMINATOR) { dropped[race] = 'denominator below minimum'; continue; }
    if (g.n == null && needN) { dropped[race] = 'no published denominator'; continue; }
    if (g.n == null && g.v === 0) { dropped[race] = 'zero with no denominator'; continue; }
    const p = parityOf(g.v, ref.v, direction);
    if (p == null) { dropped[race] = 'value unusable'; continue; }
    groups[race] = p;
  }
  const vals = Object.values(groups);
  if (vals.length < MIN_GROUPS) return { ok: false, reason: `fewer than ${MIN_GROUPS} reliable comparison groups`, dropped };
  return { ok: true, parity: mean(vals), groups, dropped };
}

/**
 * ONE Black-vs-White gap with its reliability status, for places that are not rated (the Results card shows these instead of an empty score).
 * Same reliability rules as scoreCell, applied to the single Black group. Returns { ok, reason?, white, black, n_white, n_black, rr, parity }.
 */
export function blackWhiteGap(cell, direction, opts = {}) {
  const ref = cell?.ref, g = cell?.groups?.black;
  const needN = opts.requireDenominator === true;
  if (!ref || ref.s || !Number.isFinite(ref.v)) return { ok: false, reason: 'no White value' };
  if (ref.u) return { ok: false, reason: 'White value not reliable enough' };
  if (!g || g.v == null) return { ok: false, reason: 'no Black value' };
  if (g.s) return { ok: false, reason: 'Black value suppressed (too few people)' };
  if (g.u) return { ok: false, reason: 'Black value not reliable enough (reliability standard)' };
  if (ref.n != null && ref.n < MIN_DENOMINATOR) return { ok: false, reason: 'White population too small' };
  if (g.n != null && g.n < MIN_DENOMINATOR) return { ok: false, reason: 'Black population below ' + MIN_DENOMINATOR };
  if (needN && (ref.n == null || g.n == null)) return { ok: false, reason: 'no published population count' };
  if (g.n == null && g.v === 0) return { ok: false, reason: 'zero with no population count' };
  const parity = parityOf(g.v, ref.v, direction);
  if (parity == null) return { ok: false, reason: 'ratio undefined' };
  return { ok: true, white: ref.v, black: g.v, n_white: ref.n ?? null, n_black: g.n ?? null, rr: disadvantageRR(g.v, ref.v, direction), parity };
}

/**
 * Score a geography from its cells. cells = { indicator_id: cell }; meta = { indicator_id: {domain, direction} }.
 * Returns the full, unrounded result.
 */
export function scoreGeo(cells, meta, opts = {}) {
  const dom = {}; // domain -> [{id, parity, groups, year}]
  const notes = [];
  for (const [id, cell] of Object.entries(cells ?? {})) {
    const m = meta[id];
    if (!m) { notes.push(`${id}: not in registry`); continue; }
    const s = scoreCell(cell, m.direction, opts);
    if (!s.ok) { notes.push(`${id}: ${s.reason}`); continue; }
    (dom[m.domain] ??= []).push({ id, parity: s.parity, groups: s.groups, year: cell.year });
  }
  const domains = {};
  for (const [d, inds] of Object.entries(dom)) {
    if (inds.length < MIN_INDICATORS) { notes.push(`${d}: only ${inds.length} indicator(s) (< ${MIN_INDICATORS})`); continue; }
    domains[d] = { parity: mean(inds.map((i) => i.parity)), indicators: inds };
  }
  const names = Object.keys(domains).sort();
  const base = { domains, domain_names: names, n_domains: names.length, notes };
  if (names.length < MIN_DOMAINS) {
    return { ...base, rated: false, rei: null, reason: names.length === 0 ? 'No domain has at least two indicators with reliable race-by-race data' : `Only ${names.length} domain${names.length === 1 ? '' : 's'} with reliable race-by-race data (at least ${MIN_DOMAINS} needed)` };
  }
  const rei = mean(names.map((d) => domains[d].parity));
  const byRace = {};
  for (const d of names) for (const i of domains[d].indicators) for (const [r, p] of Object.entries(i.groups)) (byRace[r] ??= []).push(p);
  return { ...base, rated: true, rei, group_parity: Object.fromEntries(Object.entries(byRace).map(([r, a]) => [r, mean(a)])) };
}

/** mulberry32 PRNG, deterministic. */
export function prng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** 95% bootstrap range of the REI over indicators within domains (domains fixed). */
export function bootstrapRange(result, draws = BOOTSTRAP_DRAWS, seed = BOOTSTRAP_SEED) {
  if (!result.rated) return null;
  const rnd = prng(seed);
  const names = result.domain_names;
  const sims = new Array(draws);
  for (let b = 0; b < draws; b++) {
    let tot = 0;
    for (const d of names) {
      const inds = result.domains[d].indicators; const n = inds.length; let s = 0;
      for (let k = 0; k < n; k++) s += inds[Math.floor(rnd() * n)].parity;
      tot += s / n;
    }
    sims[b] = tot / names.length;
  }
  sims.sort((x, y) => x - y);
  const q = (p) => sims[Math.min(draws - 1, Math.max(0, Math.floor(p * draws)))];
  return { lo: q(0.025), hi: q(0.975) };
}

export function confidenceOf(result, range, unknownNShare) {
  const reasons = [];
  if (range && range.hi - range.lo > WIDE_RANGE) reasons.push(`indicator-composition range spans ${(range.hi - range.lo).toFixed(0)} points`);
  const thin = result.domain_names.filter((d) => result.domains[d].indicators.length < 3);
  if (thin.length) reasons.push(`${thin.join(', ')} rest on only ${MIN_INDICATORS} indicators`);
  if (unknownNShare > 0.5) reasons.push('most group values come from sources that publish no denominator or margin of error');
  return { level: reasons.length ? 'low' : 'ok', reasons };
}

/** Competition ranks (1 = highest) of already-filtered {id, score} items; ties share the lowest rank number. */
export function competitionRanks(items) {
  const sorted = [...items].sort((a, b) => b.score - a.score);
  const out = new Map();
  for (let i = 0; i < sorted.length; i++) out.set(sorted[i].id, i > 0 && sorted[i].score === sorted[i - 1].score ? out.get(sorted[i - 1].id) : i + 1);
  return out;
}

/**
 * Tier label from the REI and the per-domain parity scores. Mirrors lib/rei-tier.ts. The tier is decided on the WHOLE-NUMBER
 * score the reader sees (gauge, badge), so a displayed 91 is never labelled with the band below 91; ranks use the unrounded score.
 */
export function tierOf(rei, domainParity) {
  if (rei == null) return null;
  const s = Math.round(rei);
  const worst = domainParity && Object.values(domainParity).length ? Math.round(Math.min(...Object.values(domainParity))) : null;
  if (s >= TIER.strong) return worst != null && worst < TIER.mixedDomain ? 'Mixed equity' : 'Strong equity';
  if (s >= TIER.moderate) return 'Moderate equity';
  if (s >= TIER.significant) return 'Significant disparity';
  return 'Severe disparity';
}
