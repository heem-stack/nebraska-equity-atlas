// source-verify / lib / quality.mjs  (pure: no I/O; unit-tested by __tests__/source-verify-compare.test.ts)
// The two quality metrics the data must meet (user requirement 2026-12-27): ACCURACY >= 97% and RELIABILITY >= 97%, per series, per source, overall.
//
// ACCURACY of a series = verified cells / cells that could be compared with the origin.
//   verified = MATCH + TRANSFORM_EXPLAINED;  comparable = verified + MISMATCH.
//   accuracy_checkable  = verified / comparable                          "accurate where checkable"   (null when nothing could be compared)
//   accuracy_strict     = verified / (comparable + UNVERIFIABLE)         counts every UNVERIFIABLE cell as not verified (never folded in silently)
//   verified_share      = verified / all served cells                    the coverage number
//   Cells that are suppressed by policy or null on both sides carry no comparable value and are in no denominator of the first two.
// RELIABILITY of a series = published cells that are NOT flagged unreliable / all published cells.
//   published = a numeric value that is not suppressed. Unreliable (mutually exclusive, in this priority order):
//     guard_hidden (CV above 0.40: the site withholds it at display), source_flag (the source marks it Unreliable), cv_unreliable (classifyReliability
//     status 'unreliable'), precision_missing (declared moe / se / counts absent on the row), small_count_token (the row's quality_flag marks an unstable small count).
//   reliability          = 1 - unreliable / published                                    (the requested definition)
//   reliability_displayed = same, with the guard-hidden cells left out of both sides     (what a visitor can see)
//   reliability_strict   = (published - unreliable - unknown) / published               also counts 'reliability not reported' as not reliable
// Remedy kinds: (a) fixable by updating = precision_missing (pull the declared precision, or a better vintage / table, from the origin);
//               (b) not fixable by updating = small populations / counts (guard_hidden, cv_unreliable, small_count_token, source_flag): honest handling
//                   (flag, suppress, or a pooled multi-year estimate from the origin), never an invented number.
//               (c) accuracy mismatches: a data fix at the generator.
export const THRESHOLDS = Object.freeze({ accuracy: 0.97, reliability: 0.97 });

export const DEFINITIONS = Object.freeze({
  accuracy: 'verified cells (MATCH + TRANSFORM_EXPLAINED) / cells that could be compared with the origin (verified + MISMATCH). Companion numbers: accuracy_strict = verified / (compared + UNVERIFIABLE); verified_share = verified / all served cells.',
  reliability: 'published cells (numeric, not suppressed) that are not unreliable / all published cells. Unreliable = withheld by the site CV rule (CV > 0.40), flagged Unreliable by the source, classifyReliability status unreliable, declared precision missing on the row, or a small-count / small-denominator quality flag. Companions: reliability_displayed (guard-hidden cells left out), reliability_strict (cells with no reported reliability also count as not reliable).',
  threshold: 'both metrics >= 0.97 for every series; a series below on either metric is NEEDS UPDATE and fails --check unless it has a reviewed entry in exceptions.json (reason, owner, date).',
});

const ratio = (a, b) => (b > 0 ? a / b : null);

export function accuracyOf(t) {
  const verified = (t.MATCH || 0) + (t.TRANSFORM_EXPLAINED || 0);
  const mismatch = t.MISMATCH || 0;
  const comparable = verified + mismatch;
  const unver = t.UNVERIFIABLE || 0;
  return { verified, mismatch, comparable, unverifiable: unver, accuracy: ratio(verified, comparable), accuracy_strict: ratio(verified, comparable + unver), verified_share: ratio(verified, t.rows || 0) };
}

const RELI_KEYS = ['pub', 'supp', 'guard', 'srcflag', 'cv', 'dpm', 'token', 'caution', 'unknown', 'modeled', 'na', 'reliable', 'zeroEst'];
/** sum the per-level scan records of a series */
export function sumReliability(levels) {
  const o = Object.fromEntries(RELI_KEYS.map((k) => [k, 0])); o.flags = {}; o.codes = {};
  for (const L of Object.values(levels || {})) {
    for (const k of RELI_KEYS) o[k] += L[k] || 0;
    for (const [k, n] of Object.entries(L.flags || {})) o.flags[k] = (o.flags[k] || 0) + n;
    for (const [k, n] of Object.entries(L.codes || {})) o.codes[k] = (o.codes[k] || 0) + n;
  }
  return o;
}

export function reliabilityOf(r) {
  const unreliable = r.guard + r.srcflag + r.cv + r.dpm + r.token;
  const pubDisp = r.pub - r.guard;
  const unrelDisp = unreliable - r.guard;
  return {
    published: r.pub, suppressed: r.supp, unreliable, guard_hidden: r.guard, source_flag: r.srcflag, cv_unreliable: r.cv, precision_missing: r.dpm, small_count_token: r.token,
    caution: r.caution, unknown: r.unknown, modeled: r.modeled,
    reliability: r.pub > 0 ? 1 - unreliable / r.pub : null,
    reliability_displayed: pubDisp > 0 ? 1 - unrelDisp / pubDisp : null,
    reliability_strict: r.pub > 0 ? Math.max(0, r.pub - unreliable - r.unknown) / r.pub : null,
    remedy_a_cells: r.dpm, remedy_b_cells: r.guard + r.srcflag + r.cv + r.token,
  };
}

export const MISMATCH_PATTERNS = {
  value_without_origin_estimate: 'served value has no reproducible origin estimate (wrong table or derivation, or a partial sum)',
  origin_value_dropped_without_suppression: 'origin value dropped without a suppression reason',
  sentinel_served_as_value: 'Census sentinel served as a number',
  served_is_100x_origin: 'unit or scale mix-up (x100)', served_is_one_hundredth_of_origin: 'unit or scale mix-up (/100)',
  served_is_1000x_origin: 'unit or scale mix-up (x1000)', served_is_one_thousandth_of_origin: 'unit or scale mix-up (/1000)', sign_flipped: 'sign flipped',
  value_differs: 'unexplained numeric difference (stale vintage, wrong variable or rounding)',
  vintage_year_label_off_by_one: 'vintage label off by one (stale vintage)', white_alone_vs_white_non_hispanic: 'wrong race basis (White alone vs non-Hispanic White)',
  wrong_race_code_or_race_overlap: 'wrong race code', wrong_variable_or_universe_or_denominator: 'wrong table, variable or denominator',
  unit_scale_percent_fraction_rate: 'unit or scale mix-up', unexplained_numeric_difference: 'unexplained numeric difference (stale vintage, wrong variable or rounding)',
  served_value_but_origin_group_or_geography_not_published: 'served value but the origin does not publish that group or geography',
};

/** the remediation owner suggested from the manifest entry (a suggestion, never an assignment) */
export function proposedOwner(entry) {
  const g = entry?.origin?.generator?.[0] || '';
  if (g.includes('_shared-hde')) return 'hde pull (housing / demographics / education), then stat-datawriter';
  if (g.includes('health_social_infra')) return 'health_social_infra pull, then stat-datawriter';
  if (g.includes('05_census_acs_civic') || g.includes('justice')) return 'justice civic pull (07c grid), then stat-datawriter';
  if (g.includes('demographics')) return 'demographics pull, then stat-datawriter';
  if (g.includes('economics')) return 'economics pull, then stat-datawriter';
  if (entry?.origin?.backend === 'censusds') return 'owner of the pull script named in manifest/hand-origins.json';
  return 'stat-datawriter (generator not identified; see registry source)';
}

/** build the per-series quality table. report.series[id] = { tally, system, domain, total }, reliability = { [id]: { levels } }, patterns = { [id]: { pattern: n } } */
export function buildQuality({ series, reliability, patterns = {}, manifest = {}, thresholds = THRESHOLDS }) {
  const rows = [];
  const ids = new Set([...Object.keys(series), ...Object.keys(reliability || {})]);
  for (const id of ids) {
    const s = series[id];
    const acc = s ? accuracyOf({ ...s.tally, rows: s.total }) : accuracyOf({});
    const rel = reliabilityOf(sumReliability(reliability?.[id]?.levels));
    const accBelow = acc.accuracy !== null && acc.accuracy < thresholds.accuracy;
    const relBelow = rel.reliability !== null && rel.reliability < thresholds.reliability;
    const m = manifest[id];
    const row = {
      series: id, system: s?.system ?? m?.origin?.system ?? 'unclassified', domain: s?.domain ?? m?.domain ?? null, label: m?.label ?? null, total_cells: s?.total ?? 0,
      ...acc, ...rel, accuracy_below: accBelow, reliability_below: relBelow,
      metric: accBelow && relBelow ? 'both' : accBelow ? 'accuracy' : relBelow ? 'reliability' : null,
    };
    if (row.metric) {
      const pats = Object.entries(patterns[id] || {}).sort((a, b) => b[1] - a[1]);
      const causes = [];
      if (accBelow) causes.push(...pats.slice(0, 3).map(([p, n]) => `${MISMATCH_PATTERNS[p] || p} (${n})`));
      const relC = [['precision_missing', rel.precision_missing, 'declared precision missing on the row (pull it from the origin)'], ['small_count_token', rel.small_count_token, 'unstable small count / small denominator flag, shown as a plain number'], ['cv_unreliable', rel.cv_unreliable, 'CV or events beyond the site reliability bands (small population)'], ['guard_hidden', rel.guard_hidden, 'CV above 0.40: already withheld at display'], ['source_flag', rel.source_flag, 'the source flags the value Unreliable']].filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]);
      if (relBelow) causes.push(...relC.map(([k, n, text]) => `${text} (${n})`));
      row.cause = causes.join('; ');
      row.remedy = [accBelow ? 'c: data fix at the generator (mismatch)' : null, relBelow && rel.remedy_a_cells > 0 ? `a: pull missing precision or a better vintage/table from the origin (${rel.remedy_a_cells} cells)` : null, relBelow && rel.remedy_b_cells > 0 ? `b: small population, needs flag / suppression / pooled multi-year estimate from the origin, never an invented number (${rel.remedy_b_cells} cells)` : null].filter(Boolean).join(' | ');
      row.cells_affected = (accBelow ? acc.mismatch : 0) + (relBelow ? rel.unreliable : 0);
      row.owner_proposed = proposedOwner(m);
    }
    rows.push(row);
  }
  return rows;
}

/** roll-ups: per system and overall. Same definitions, summed counts (never an average of series percentages). */
export function rollup(rows, keyOf = () => 'all') {
  const g = {};
  for (const r of rows) {
    const k = keyOf(r);
    const a = (g[k] ??= { series: 0, verified: 0, mismatch: 0, unverifiable: 0, total_cells: 0, published: 0, unreliable: 0, unknown: 0, guard_hidden: 0, below_accuracy: 0, below_reliability: 0 });
    a.series++; a.verified += r.verified; a.mismatch += r.mismatch; a.unverifiable += r.unverifiable; a.total_cells += r.total_cells;
    a.published += r.published; a.unreliable += r.unreliable; a.unknown += r.unknown; a.guard_hidden += r.guard_hidden;
    if (r.accuracy_below) a.below_accuracy++;
    if (r.reliability_below) a.below_reliability++;
  }
  for (const a of Object.values(g)) {
    const comparable = a.verified + a.mismatch;
    a.accuracy = ratio(a.verified, comparable); a.accuracy_strict = ratio(a.verified, comparable + a.unverifiable); a.verified_share = ratio(a.verified, a.total_cells);
    a.reliability = a.published > 0 ? 1 - a.unreliable / a.published : null;
    a.reliability_displayed = a.published - a.guard_hidden > 0 ? 1 - (a.unreliable - a.guard_hidden) / (a.published - a.guard_hidden) : null;
    a.reliability_strict = a.published > 0 ? Math.max(0, a.published - a.unreliable - a.unknown) / a.published : null;
  }
  return g;
}

// ───────────────────────── exceptions ─────────────────────────
const METRICS = ['accuracy', 'reliability', 'both'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** validate exceptions.json content. A valid entry has: series or series_prefix, metric, reason (>= 10 chars), owner, date (YYYY-MM-DD); optional expires (YYYY-MM-DD) and floor (0..1). */
export function validateExceptions(doc) {
  const errors = []; const valid = [];
  const list = Array.isArray(doc?.exceptions) ? doc.exceptions : [];
  list.forEach((e, i) => {
    const where = `exceptions[${i}]${e?.series ? ' ' + e.series : e?.series_prefix ? ' ' + e.series_prefix + '*' : ''}`;
    if (!e || (typeof e.series !== 'string' && typeof e.series_prefix !== 'string')) { errors.push(`${where}: needs series or series_prefix`); return; }
    if (!METRICS.includes(e.metric)) { errors.push(`${where}: metric must be accuracy, reliability or both`); return; }
    if (typeof e.reason !== 'string' || e.reason.trim().length < 10) { errors.push(`${where}: a reason of at least 10 characters is required`); return; }
    if (typeof e.owner !== 'string' || !e.owner.trim()) { errors.push(`${where}: an owner is required`); return; }
    if (typeof e.date !== 'string' || !ISO.test(e.date) || Number.isNaN(Date.parse(e.date))) { errors.push(`${where}: date must be YYYY-MM-DD`); return; }
    if (e.expires !== undefined && (!ISO.test(String(e.expires)) || Number.isNaN(Date.parse(e.expires)))) { errors.push(`${where}: expires must be YYYY-MM-DD`); return; }
    if (e.floor !== undefined && !(typeof e.floor === 'number' && e.floor >= 0 && e.floor <= 1)) { errors.push(`${where}: floor must be a number between 0 and 1`); return; }
    valid.push(e);
  });
  return { valid, errors };
}

/**
 * Decide the gate. rows = buildQuality(); returns
 *   below[]      every series under a threshold (NEEDS UPDATE), each with `exception` (the matching entry) or null
 *   excepted[]   below + exception applies (reported on every run so exceptions cannot hide)
 *   failing[]    below with no applying exception, or an exception whose floor is breached
 *   expired[], stale[] (exception names a series that is no longer below), errors[] (invalid entries)
 */
export function evaluateGate({ rows, exceptionsDoc, today = new Date().toISOString().slice(0, 10) }) {
  const { valid, errors } = validateExceptions(exceptionsDoc);
  const expired = valid.filter((e) => e.expires && e.expires < today);
  const live = valid.filter((e) => !(e.expires && e.expires < today));
  const match = (e, id) => (e.series ? e.series === id : id.startsWith(e.series_prefix));
  const covers = (e, metric) => e.metric === 'both' || e.metric === metric;
  const below = [], excepted = [], failing = [];
  const used = new Set();
  for (const r of rows) {
    if (!r.metric) continue;
    const need = r.metric === 'both' ? ['accuracy', 'reliability'] : [r.metric];
    let ex = null; let ok = true; const why = [];
    for (const m of need) {
      const e = live.find((x) => match(x, r.series) && covers(x, m));
      if (!e) { ok = false; why.push(`no exception for ${m}`); continue; }
      used.add(e);
      const val = m === 'accuracy' ? r.accuracy : r.reliability;
      if (typeof e.floor === 'number' && val !== null && val < e.floor) { ok = false; why.push(`${m} ${(100 * val).toFixed(2)}% is below the exception floor ${(100 * e.floor).toFixed(2)}%`); }
      ex = e;
    }
    const entry = { ...r, exception: ok ? ex : null, gate_reason: ok ? 'excepted' : why.join('; ') };
    below.push(entry);
    (ok ? excepted : failing).push(entry);
  }
  const stale = live.filter((e) => !used.has(e));
  return { below, excepted, failing, expired, stale, errors, ok: failing.length === 0 && errors.length === 0 && expired.length === 0 };
}

/** a skeleton exceptions file for REVIEW (not active): one entry per below-threshold series with the proposed owner and cause; reason/date must be filled by a human */
export function proposeExceptions(below) {
  return { note: 'PROPOSAL generated by source-verify, NOT active. Review each entry; to accept it, copy it to exceptions.json with a real reason (>= 10 characters), the accountable owner and the review date.', exceptions: below.map((r) => ({ series: r.series, metric: r.metric, reason: `TODO review: ${r.cause}`, owner: `TODO (suggested: ${r.owner_proposed})`, date: 'TODO YYYY-MM-DD', cells_affected: r.cells_affected, accuracy_pct: r.accuracy === null ? null : Math.round(10000 * r.accuracy) / 100, reliability_pct: r.reliability === null ? null : Math.round(10000 * r.reliability) / 100 })) };
}
