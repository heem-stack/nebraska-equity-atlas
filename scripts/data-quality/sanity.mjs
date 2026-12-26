/**
 * scripts/data-quality/sanity.mjs -- statistical-sanity checks for `npm run data:validate` (docs/data-standard.md section 12).
 *
 * Two layers, both dependency-free so jest can import them:
 *   1. PURE predicates (isSentinel, rangeViolation, derivedMismatch, vintageYearMismatch, partitionViolation, additiveViolation,
 *      weightedRateViolation, modifiedZ, yearGaps, subgroupExceedsTotal). Each takes plain numbers and returns null (fine) or a short reason.
 *   2. createSanity(): a streaming accumulator that analyze.mjs feeds one SERVED row at a time (row(...)) and one file at a time (endFile()).
 *      It keeps only per-file maps (a source file is <= 30 MB), so the gate stays one pass over the data and adds a few seconds, not a re-read.
 *
 * Defect classes it produces (ids in standard.mjs SEVERITY; 'error' fails the strict gate, 'warn' is listed in reports/sanity-review.json):
 *   SENTINEL_VALUE      a Census/ACS sentinel (-666666666, -555555555, -333333333, -222222222, -999999999, ...) or any value <= -1e8 sits in value/moe/numerator/denominator
 *   VALUE_RANGE         value outside the declared unit's range (percent 0-100, proportion 0-1, rate per N 0-N, years 0-130, no negatives unless signed) or negative/non-finite MOE
 *   NUM_EXCEEDS_DEN     numerator > denominator on a share/rate row (a subset cannot exceed its universe)
 *   DERIVED_MISMATCH    value != scale * numerator / denominator (derived series must equal their numerator/denominator rows; sanity-allow.json derivedNotCrude lists age-adjusted / design-weighted ids whose num/den are crude counts)
 *   VINTAGE_MISMATCH    a 'YYYY-YYYY' vintage/period label whose end year is not the row's year, or a year outside the declared vintage
 *   ALL_EQUALS_MEAN_OF_GROUPS the 'all' value of a rate/mean equals the unweighted mean of >= 3 group values (not a source total)
 *   SUBGROUP_EXCEEDS_ALL a race-subgroup COUNT larger than the all-race total of the same geography/year/measure
 *   PARTITION_SUM       shares of mutually exclusive groups (registry compositionOf) do not sum to ~100
 *   ADDITIVITY          statewide COUNT differs from the sum of its 93 counties by more than tolerance (additive ids only)
 *   WEIGHTED_AGGREGATE  statewide RATE differs from the denominator-weighted aggregate of its counties by more than tolerance
 *   YEAR_GAP            a missing interior year in an otherwise annual series (not an explained gap: sanity-allow.json)
 *   OUTLIER_REVIEW      (warn) robust modified-z / IQR outliers, listed for human review, never deleted automatically
 *
 * Rounding: stored values keep source precision (<= 6 decimals) and may be rounded to 1-2 decimals by the producer; every tolerance below
 * therefore has an absolute floor (a rounding step) and a relative term.
 */

// ── sentinels ─────────────────────────────────────────────────────────────────
/** The Census Bureau's annotation sentinels (B-tables use the first five; others come from API/IPUMS variants). */
export const SENTINEL_SET = new Set([
  -666666666, -555555555, -333333333, -222222222, -999999999, -888888888, -777777777, 999999999,
]);
/** True for a Census-style sentinel number (or a numeric string spelling one). A value at or below -1e8 is a sentinel only when it is a code (see below). */
export function isSentinel(v) {
  let x = v;
  if (typeof x === 'string') { const t = x.trim(); if (t === '' || !/^[-+]?\d+(\.\d+)?$/.test(t)) return false; x = Number(t); }
  if (typeof x !== 'number' || !Number.isFinite(x)) return false;
  // a code, not a magnitude: the listed Census codes, 32-bit overflow values, or a long run of one repeated digit (-777777777, -99999999999). A genuine large negative (BEA net residence adjustment -898,156,000 dollars) is data.
  return SENTINEL_SET.has(x) || x === -2147483648 || x === -2147483647 || (x <= -100000000 && /^-(\d)\1{7,}$/.test(String(x)));
}

// ── range per unit ────────────────────────────────────────────────────────────
const TOL = 1e-6;
/** parse the N of "per 1,000 live births" / "per 100,000 Medicare enrollees" / "per 10,000 people" (null when absent). */
export function perOf(text) {
  const m = /per\s+([\d,]+)/i.exec(String(text ?? ''));
  return m ? Number(m[1].replace(/,/g, '')) : null;
}
/**
 * null when `v` is plausible for the unit, else a reason string.
 * unit: a standard.mjs unit name. opts.signed: a negative is legitimate (change/gap). opts.per: N for unit 'rate'.
 */
export function rangeViolation(v, unit, opts = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'not a finite number';
  if (isSentinel(v)) return 'sentinel';
  const signed = !!opts.signed;
  switch (unit) {
    // a SIGNED percent/proportion is a change or a gap (growth of 172% is a proportion of 1.72): only the floor (-100%) is definitional
    case 'percent_0_100': return signed ? (v < -100 - TOL ? `${v} < -100 percent change` : null) : v > 100 + TOL ? `${v} > 100 percent` : v < -TOL ? `${v} < 0 percent` : null;
    case 'proportion': return signed ? (v < -1 - TOL ? `${v} < -1 (proportion change)` : null) : v > 1 + TOL ? `${v} > 1 (proportion)` : v < -TOL ? `${v} < 0 (proportion)` : null;
    case 'rate_per_100k': return v > 100000 + TOL ? `${v} > 100,000 per 100,000` : v < -TOL && !signed ? `${v} < 0 rate` : null;
    case 'rate': {
      const per = opts.per ?? null;
      if (per && v > per + TOL) return `${v} > ${per} (rate per ${per})`;
      return v < -TOL && !signed ? `${v} < 0 rate` : null;
    }
    case 'years': return v > 130 ? `${v} > 130 years` : v < -TOL && !signed ? `${v} < 0 years` : null;
    case 'usd': case 'count': case 'ratio': return v < -TOL && !signed ? `${v} < 0 (${unit})` : null;
    case 'percentile': return v > 100 + TOL || v < -TOL ? `${v} outside 0-100 percentile` : null;
    case 'quintile': return v < 1 - TOL || v > 5 + TOL ? `${v} outside 1-5 quintile` : null;
    case 'percent_change': return v < -100 - TOL ? `${v} < -100 percent change` : null;
    default: return null; // index / zscore: signed, unbounded
  }
}
/** a margin of error is a non-negative finite number (0 allowed). */
export function moeViolation(moe) {
  if (moe === undefined || moe === null) return null;
  if (typeof moe !== 'number' || !Number.isFinite(moe)) return 'MOE not finite';
  if (isSentinel(moe)) return 'MOE sentinel';
  return moe < 0 ? `MOE ${moe} < 0` : null;
}

// ── numerator / denominator ───────────────────────────────────────────────────
/** the scale a value of this unit takes when it is num/den: percent 100, proportion 1, per-100k 1e5, rate N, else null (not a ratio of counts). */
export function ratioScale(unit, per) {
  if (unit === 'percent_0_100') return 100;
  if (unit === 'proportion') return 1;
  if (unit === 'rate_per_100k') return 100000;
  if (unit === 'rate' && per) return per;
  return null;
}
/** numerator larger than its denominator on a share/rate row. Zero or missing denominators are not judged. */
export function numExceedsDen(num, den, unit) {
  if (!['percent_0_100', 'proportion'].includes(unit)) return null;
  if (typeof num !== 'number' || typeof den !== 'number' || !Number.isFinite(num) || !Number.isFinite(den) || den <= 0 || num < 0) return null;
  return num > den * (1 + 1e-9) + 0.5 ? `numerator ${num} > denominator ${den}` : null;
}
/** a derived value must equal scale * num / den within rounding (abs floor one display step, 0.5% relative). */
export function derivedMismatch(value, num, den, unit, per) {
  const scale = ratioScale(unit, per);
  if (scale == null) return null;
  if (typeof value !== 'number' || typeof num !== 'number' || typeof den !== 'number') return null;
  if (!Number.isFinite(value) || !Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  const expected = (scale * num) / den;
  const absFloor = unit === 'proportion' ? 0.0006 : unit === 'percent_0_100' ? 0.06 : Math.max(0.06, scale * 1e-6);
  // a value stored at a coarser precision than the formula (integer percents of the acs5_2022.* place cells: 39.597 shown as 40) may differ by half a unit of its own precision
  const s = String(value); const dec = s.includes('.') ? s.length - s.indexOf('.') - 1 : 0; const half = unit === 'percent_0_100' ? 0.5 * 10 ** -dec : 0;
  const tol = Math.max(absFloor, 0.005 * Math.abs(expected), half);
  return Math.abs(value - expected) > tol ? `value ${value} != ${scale} x ${num} / ${den} = ${Math.round(expected * 1e4) / 1e4}` : null;
}

// ── vintage labels ────────────────────────────────────────────────────────────
/**
 * A pooled period label ('2006-2010', 'FY2018-19', '2019-23') is labelled by its END year in this data set.
 * Returns a reason when the row's year is not the period's end year (ACS 5-year files: year 2010 = 2006-2010).
 */
export function vintageYearMismatch(vintage, year) {
  if (vintage == null || year == null) return null;
  const m = /^(?:FY)?(\d{4})\s*[-\u2013]\s*(\d{2,4})$/.exec(String(vintage).trim());
  if (!m) return null;
  const start = Number(m[1]);
  let end = Number(m[2]);
  if (end < 100) { end = Math.floor(start / 100) * 100 + end; if (end <= start) end += 100; } // '1999-00' ends in 2000, not 1900
  if (!(end > start)) return `vintage ${vintage}: end year not after start`;
  const y = Number(year);
  if (y === end || y === start) return null; // fiscal years label by start or end; only wholly foreign years fail
  return `vintage ${vintage} but year ${y}`;
}

/** the 'all' value equals the unweighted mean of >= 3 differing group values (a derived-from-derived 'total', never a source statistic). */
export function allMeanOfGroups(all, groups) {
  if (typeof all !== 'number' || !Number.isFinite(all) || !Array.isArray(groups) || groups.length < 3) return null;
  const g = groups.filter((x) => typeof x === 'number' && Number.isFinite(x));
  if (g.length < 3 || Math.max(...g) === Math.min(...g)) return null;
  if (Number.isInteger(all) && g.every(Number.isInteger)) return null; // integer-rounded data cannot tell a coincidence from a derived mean
  // a derived mean is only distinguishable from a coincidence when there are enough groups with a real spread, or the value carries more precision than rounded published data
  const spread = Math.max(...g) - Math.min(...g); const m0 = Math.abs(g.reduce((x, y) => x + y, 0) / g.length);
  const fullPrecision = Math.abs(all * 1e3 - Math.round(all * 1e3)) > 1e-6;
  if (!(fullPrecision && g.length >= 3 && spread >= 0.05 * Math.max(m0, 1e-9))) return null; // 2-decimal published data coincides with its group mean by chance (acs5_b28009 state 2023); source totals carry full precision
  const mean = g.reduce((a, b) => a + b, 0) / g.length;
  return Math.abs(all - mean) <= 1e-6 * Math.max(1, Math.abs(mean)) ? `'all' ${all} equals the unweighted mean of ${g.length} group values (${Math.round(mean * 1e6) / 1e6})` : null;
}

// ── race subgroups and partitions ─────────────────────────────────────────────
/** a race-subgroup count cannot exceed the all-race total (allow rounding/MOE slack: 1 + 0.5 unit, 0.1%). */
export function subgroupExceedsTotal(subgroup, all) {
  if (typeof subgroup !== 'number' || typeof all !== 'number' || !Number.isFinite(subgroup) || !Number.isFinite(all)) return null;
  return subgroup > all * 1.001 + 1 ? `subgroup ${subgroup} > all-race total ${all}` : null;
}
export const EXCLUSIVE_NH = ['white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial', 'hispanic'];
export const ITERATION_PARTS = ['white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial'];
/**
 * Shares (percent_0_100) of a population by race group.
 *   basis 'nonhispanic_all': the 8 groups are mutually exclusive: sum <= 100 + tol, and = 100 +- tol when all 8 are present.
 *   basis 'acs_iteration' | 'alone_any_origin': Hispanic overlaps the race-alone groups, so only two bounds hold:
 *        sum(white NH + the six race-alone groups) <= 100 + tol, and that sum + hispanic >= 100 - tol (when hispanic is present).
 * Overlapping groups are never summed beyond these definitional bounds. byRace: { race -> share }.
 */
export function partitionViolation(byRace, basis, tol = 2) {
  const have = (k) => typeof byRace[k] === 'number' && Number.isFinite(byRace[k]);
  if (basis === 'nonhispanic_all') {
    const present = EXCLUSIVE_NH.filter(have);
    if (present.length < 2) return null;
    const sum = present.reduce((a, k) => a + byRace[k], 0);
    if (sum > 100 + tol) return `exclusive groups sum to ${r2(sum)} > 100`;
    if (present.length === EXCLUSIVE_NH.length && Math.abs(sum - 100) > tol) return `all ${present.length} exclusive groups sum to ${r2(sum)} (expected ~100)`;
    return null;
  }
  if (basis === 'acs_iteration' || basis === 'alone_any_origin') {
    const present = ITERATION_PARTS.filter(have);
    if (present.length < 2) return null;
    const sum = present.reduce((a, k) => a + byRace[k], 0);
    if (sum > 100 + tol) return `white-NH + race-alone groups sum to ${r2(sum)} > 100`;
    if (present.length === ITERATION_PARTS.length && have('hispanic') && sum + byRace.hispanic < 100 - tol) return `groups + Hispanic sum to ${r2(sum + byRace.hispanic)} < 100`;
    return null;
  }
  return null;
}
const r2 = (x) => Math.round(x * 100) / 100;

// ── statewide vs counties ─────────────────────────────────────────────────────
/**
 * Additive counts: the statewide estimate vs the sum of its counties.
 * `complete` = every one of the state's counties reported a non-null value. An incomplete sum may only be <= state (+ slack); a complete one must match.
 * Tolerance: max(2% of state, 2 x the quadrature MOE-sum when MOEs exist, 5 units). ACS state counts are not exactly the sum of county estimates.
 */
export function additiveViolation(stateValue, countySum, complete, moeSumSq = 0) {
  if (!Number.isFinite(stateValue) || !Number.isFinite(countySum) || stateValue < 0 || countySum < 0) return null;
  const tol = Math.max(0.02 * Math.abs(stateValue), 2 * Math.sqrt(moeSumSq), 5);
  if (countySum > stateValue + tol) return `sum of counties ${r2(countySum)} > statewide ${r2(stateValue)}`;
  if (complete && Math.abs(countySum - stateValue) > tol) return `statewide ${r2(stateValue)} vs sum of ${'all'} counties ${r2(countySum)}`;
  return null;
}
/**
 * Rates/shares with denominators: statewide value vs sum(value_i x den_i)/sum(den_i) over counties that carry a denominator.
 * Only judged when the counties' denominators cover >= 98% of the state denominator (otherwise the weighted mean is of a subset). Tolerance: 0.5 x scale/100 absolute.
 */
export function weightedRateViolation(stateValue, stateDen, countyPairs, unit) {
  if (!Number.isFinite(stateValue) || !countyPairs.length) return null;
  const sumDen = countyPairs.reduce((a, [, d]) => a + d, 0);
  if (!(sumDen > 0)) return null;
  if (Number.isFinite(stateDen) && stateDen > 0 && sumDen < 0.98 * stateDen) return null;
  const agg = countyPairs.reduce((a, [v, d]) => a + v * d, 0) / sumDen;
  const tol = unit === 'proportion' ? 0.005 : unit === 'rate_per_100k' ? 25 : 0.5;
  return Math.abs(agg - stateValue) > Math.max(tol, 0.02 * Math.abs(stateValue)) ? `statewide ${r2(stateValue)} vs denominator-weighted counties ${r2(agg)}` : null;
}

// ── year continuity ───────────────────────────────────────────────────────────
/**
 * Interior missing years of a series. Only annual series are judged: >= 3 distinct years and the median step is 1.
 * Decennial (1980/1990/2000...), 2-3 point or multi-year-pooled series are never "gappy".
 */
export function yearGaps(years) {
  const ys = [...new Set([...years].filter((y) => Number.isInteger(y)))].sort((a, b) => a - b);
  if (ys.length < 3) return [];
  const steps = ys.slice(1).map((y, i) => y - ys[i]).sort((a, b) => a - b);
  if (steps[Math.floor(steps.length / 2)] !== 1) return [];
  const have = new Set(ys); const out = [];
  for (let y = ys[0] + 1; y < ys[ys.length - 1]; y++) if (!have.has(y)) out.push(y);
  return out;
}

// ── robust outliers ───────────────────────────────────────────────────────────
function quantileSorted(a, q) { const pos = (a.length - 1) * q; const lo = Math.floor(pos); const hi = Math.ceil(pos); return a[lo] + (a[hi] - a[lo]) * (pos - lo); }
/**
 * Modified z-scores (0.6745 (x - median) / MAD) plus Tukey fences. Returns [{i, v, z}] of values with |z| >= zCut AND outside k*IQR fences.
 * Needs n >= minN; a zero MAD (a mass of identical values) falls back to the IQR alone, never to division by zero.
 */
export function modifiedZ(values, { zCut = 8, k = 3, minN = 30 } = {}) {
  const n = values.length;
  if (n < minN) return [];
  const a = Float64Array.from(values).sort();
  const med = quantileSorted(a, 0.5);
  const mad = quantileSorted(Float64Array.from(a, (v) => Math.abs(v - med)).sort(), 0.5);
  const q1 = quantileSorted(a, 0.25); const q3 = quantileSorted(a, 0.75); const iqr = q3 - q1;
  if (!(iqr > 0) && !(mad > 0)) return [];
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = values[i];
    const z = mad > 0 ? (0.6745 * (v - med)) / mad : (v - med) / (iqr * 1.349 || 1);
    const outside = iqr > 0 ? v < q1 - k * iqr || v > q3 + k * iqr : true;
    if (Math.abs(z) >= zCut && outside) out.push({ i, v, z: Math.round(z * 10) / 10 });
  }
  return out;
}

// ── streaming accumulator ─────────────────────────────────────────────────────
/** annotation fields that ride along on a row but are NOT dimensions of the measure (quality notes, provenance, period labels):
 *  excluded from the structural key so a state row and its county rows pair up even when only one of them carries a note. */
const ANNOTATION_KEY = /^(quality_flag|period|pulled_by|pulled_at|suppression_reason|raw_value_suppressed|reliability|table|geography_level|geo_type|source_url|flag|flags|note|notes|cv|se|n|sample_n|reason|status|data_quality|estimate_type|year_label|period_label|vintage_label|coverage.*|.*_flag|.*_note|.*_reason|.*_source|.*_by|.*_at)$/i;
function structKey(dimsObj) { const k = Object.keys(dimsObj ?? {}).filter((x) => !ANNOTATION_KEY.test(x)).sort(); return k.map((x) => `${x}=${dimsObj[x]}`).join(';'); }
const SAMPLE_MAX = 3;
function bumpClass(map, cls, file, ind, measure, sample) {
  const k = `${cls}\u0001${file}\u0001${ind}\u0001${measure}`;
  let e = map.get(k);
  if (!e) { e = { cls, file, ind, measure, count: 0, samples: [] }; map.set(k, e); }
  e.count++;
  if (e.samples.length < SAMPLE_MAX) e.samples.push(sample);
}

/**
 * createSanity({ registry, allow })
 *   registry: indicator_registry.json `indicators`;  allow: parsed sanity-allow.json ({ yearGaps: {"id|level": reason}, additivity: {...}, ... })
 * row(info): info = { file, r (normRow output), raw, unit, per, signed, meta (registry entry merged with its measure) }
 * endFile(file): runs the per-file aggregate checks (subgroup/partition/additivity/outlier) and frees the maps.
 * finish(): { violations: [{cls,file,ind,measure,count,sample}], review: [...outlier + gap detail], stats }
 */
export function createSanity({ registry = {}, allow = {} } = {}) {
  const hits = new Map();
  const yearsBySeries = new Map(); // `${ind}|${measure}|${level}` -> Set(year)
  const review = { outliers: [], yearGaps: [], additivity: [] };
  const stats = { rowsChecked: 0, additiveSeries: 0, partitionCells: 0, outlierCells: 0 };
  let cur = null;
  const fresh = () => ({ additive: new Map(), subgroup: new Map(), partition: new Map(), cells: new Map(), allmean: new Map() });
  cur = fresh();

  function row({ file, r, raw, unit, per, signed, meta }) {
    stats.rowsChecked++;
    const { ind, measure } = r;
    const sample = (extra) => `${r.geo.level}:${r.geo.id} ${r.race.race ?? '?'} ${r.year}: ${extra}`;
    // sentinels anywhere a number can hide (raw strings included)
    for (const [f, v] of [['value', raw.value], ['moe', raw.moe ?? raw.margin_of_error], ['numerator', raw.numerator], ['denominator', raw.denominator]]) {
      if (isSentinel(v)) bumpClass(hits, 'SENTINEL_VALUE', file, ind, measure, sample(`${f}=${v}`));
    }
    const suppressed = r.suppressedFlag || r.value === null;
    const mv = moeViolation(r.moe); if (mv) bumpClass(hits, 'VALUE_RANGE', file, ind, measure, sample(mv));
    // vintage label vs year (only rows that carry one)
    const vm = vintageYearMismatch(raw.period ?? raw.vintage ?? raw.vintage_label, r.year);
    if (vm) bumpClass(hits, 'VINTAGE_MISMATCH', file, ind, measure, sample(vm));
    if (r.year != null) { const sk = `${ind}|${measure}|${r.geo.level}`; let s = yearsBySeries.get(sk); if (!s) { s = new Set(); yearsBySeries.set(sk, s); } s.add(r.year); }
    if (suppressed) return;
    const v = r.value;
    if (!isSentinel(v)) { const rv = rangeViolation(v, unit, { signed, per }); if (rv && rv !== 'sentinel') bumpClass(hits, 'VALUE_RANGE', file, ind, measure, sample(rv)); }
    if (r.num !== undefined && r.den !== undefined) {
      const ne = numExceedsDen(r.num, r.den, unit); if (ne) bumpClass(hits, 'NUM_EXCEEDS_DEN', file, ind, measure, sample(ne));
      if (!raw.derivation && !/age[_-]?adj/i.test(`${ind} ${measure}`) && !(allow.derivedNotCrude ?? []).some((q) => new RegExp(q.idRegex).test(ind))) { const dm = derivedMismatch(v, r.num, r.den, unit, per); if (dm) bumpClass(hits, 'DERIVED_MISMATCH', file, ind, measure, sample(dm)); }
    }
    // per-file aggregate material ------------------------------------------------
    const dimsKey = `${ind}|${measure}|${r.year}|${structKey(r.dimsObj)}`;
    const race = r.race.race;
    if (!race || !r.geo.level) return;
    const additiveCount = unit === 'count' && (meta?.measureType === 'count' || meta?.measureType === 'total') && !meta?.signed && !meta?.fractionalOk && !allow.fractionalCountIds?.[ind];
    if (additiveCount && (r.geo.level === 'state' || r.geo.level === 'county')) {
      let e = cur.additive.get(`${dimsKey}|${race}`);
      if (!e) { e = { ind, measure, year: r.year, race, state: null, sum: 0, n: 0, moeSq: 0 }; cur.additive.set(`${dimsKey}|${race}`, e); }
      if (r.geo.level === 'state') e.state = v; else { e.sum += v; e.n++; if (r.moe) e.moeSq += r.moe * r.moe; }
    }
    if (additiveCount && (r.geo.level === 'state' || r.geo.level === 'county' || r.geo.level === 'place' || r.geo.level === 'zcta')) {
      const gk = `${dimsKey}|${r.geo.level}:${r.geo.id}`;
      let e = cur.subgroup.get(gk);
      if (!e) { e = { ind, measure, all: null, subs: [], geo: `${r.geo.level}:${r.geo.id}`, year: r.year }; cur.subgroup.set(gk, e); }
      if (race === 'all') e.all = v; else e.subs.push([race, v]);
    }
    // an 'all' row of a rate/mean/score is a population statistic from the source: it is never the unweighted mean of the group rows (stat-apidata R4)
    // state / national / metro totals only: below that, small groups coincide with their 'all' by chance on rounded data
    if (['state', 'us', 'cbsa'].includes(r.geo.level) && !['count', 'zscore', 'quintile', 'percentile', 'ratio'].includes(unit) && !['people_of_color', 'unknown', 'unreported'].includes(race)) {
      const gk = `${dimsKey}|${r.geo.level}:${r.geo.id}`;
      let e = cur.allmean.get(gk);
      if (!e) { e = { ind, measure, all: null, g: [], geo: `${r.geo.level}:${r.geo.id}`, year: r.year }; cur.allmean.set(gk, e); }
      if (race === 'all') e.all = v; else e.g.push(v);
    }
    if (unit === 'percent_0_100' && (meta?.compositionOf === 'population' || allow.populationCompositionIds?.includes(ind))) {
      const gk = `${dimsKey}|${r.geo.level}:${r.geo.id}`;
      let e = cur.partition.get(gk);
      if (!e) { e = { ind, measure, basis: meta?.race_basis, byRace: {}, geo: `${r.geo.level}:${r.geo.id}`, year: r.year }; cur.partition.set(gk, e); }
      e.byRace[race] = v;
    }
    // weighted aggregate: rates/shares with a denominator
    if (r.den !== undefined && ratioScale(unit, per) != null && (r.geo.level === 'state' || r.geo.level === 'county') && !/age[_-]?adj/i.test(`${ind} ${measure}`) && !raw.derivation) {
      const wk = `W|${dimsKey}|${race}`;
      let e = cur.additive.get(wk);
      if (!e) { e = { weighted: true, ind, measure, year: r.year, race, unit, state: null, stateDen: null, pairs: [] }; cur.additive.set(wk, e); }
      if (r.geo.level === 'state') { e.state = v; e.stateDen = r.den; } else e.pairs.push([v, r.den]);
    }
    // outlier cells (robust, review-only): per (ind, measure, level, year, race)
    if (!['count', 'index', 'zscore', 'quintile', 'percentile', 'ratio'].includes(unit) && r.geo.level !== 'state') {
      const ck = `${ind}|${measure}|${r.geo.level}|${r.year}|${race}|${r.dims}`;
      let c = cur.cells.get(ck);
      if (!c) { c = { ind, measure, level: r.geo.level, year: r.year, race, vals: [], geos: [] }; cur.cells.set(ck, c); }
      c.vals.push(v); c.geos.push(r.geo.id);
    }
  }

  function endFile(file) {
    // additivity (counts) and weighted aggregates (rates)
    for (const e of cur.additive.values()) {
      if (e.state == null) continue;
      if (e.weighted) {
        if (e.pairs.length < 93) continue; // an aggregate is only judged over ALL 93 counties
        const w = weightedRateViolation(e.state, e.stateDen, e.pairs, e.unit);
        if (w && allow.additivity?.[e.ind]) { review.additivity.push({ ind: e.ind, measure: e.measure, race: e.race, year: e.year, detail: w, explained: allow.additivity[e.ind] }); continue; }
        if (w) { stats.additiveSeries++; bumpClass(hits, 'WEIGHTED_AGGREGATE', file, e.ind, e.measure, `${e.race} ${e.year}: ${w}`); }
        continue;
      }
      if (e.n < 1) continue;
      stats.additiveSeries++;
      const a = additiveViolation(e.state, e.sum, e.n >= 93, e.moeSq);
      if (a && allow.additivity?.[e.ind]) { review.additivity.push({ ind: e.ind, measure: e.measure, race: e.race, year: e.year, detail: a, explained: allow.additivity[e.ind] }); continue; }
      if (a) bumpClass(hits, 'ADDITIVITY', file, e.ind, e.measure, `${e.race} ${e.year}: ${a}${e.n < 93 ? ` (${e.n} of 93 counties)` : ''}`);
    }
    for (const e of cur.subgroup.values()) {
      if (e.all == null) continue;
      for (const [race, v] of e.subs) {
        const s = subgroupExceedsTotal(v, e.all);
        // noise-infused sources (QWI): a subgroup may exceed the total by the infused noise; allowed per id, and only within 10 percent + 3
        if (s && allow.subgroupExceedsAll?.[e.ind] && v <= e.all * 1.1 + 3) { review.additivity.push({ ind: e.ind, measure: e.measure, race, year: e.year, detail: s, explained: allow.subgroupExceedsAll[e.ind] }); continue; }
        if (s) bumpClass(hits, 'SUBGROUP_EXCEEDS_ALL', file, e.ind, e.measure, `${e.geo} ${race} ${e.year}: ${s}`);
      }
    }
    for (const e of cur.allmean.values()) {
      const m = allMeanOfGroups(e.all, e.g);
      if (m) bumpClass(hits, 'ALL_EQUALS_MEAN_OF_GROUPS', file, e.ind, e.measure, `${e.geo} ${e.year}: ${m}`);
    }
    for (const e of cur.partition.values()) {
      stats.partitionCells++;
      const p = partitionViolation(e.byRace, e.basis);
      if (p) bumpClass(hits, 'PARTITION_SUM', file, e.ind, e.measure, `${e.geo} ${e.year}: ${p}`);
    }
    for (const c of cur.cells.values()) {
      if (c.vals.length < 30) continue;
      stats.outlierCells++;
      for (const o of modifiedZ(c.vals)) {
        review.outliers.push({ file, ind: c.ind, measure: c.measure, level: c.level, year: c.year, race: c.race, geo: c.geos[o.i], value: o.v, modifiedZ: o.z, n: c.vals.length });
      }
    }
    cur = fresh();
  }

  function finish() {
    for (const [k, years] of yearsBySeries) {
      const gaps = yearGaps(years);
      if (!gaps.length) continue;
      const [ind, measure, level] = k.split('|');
      const pat = (allow.yearGapPatterns ?? []).find((q) => new RegExp(q.idRegex).test(ind) && gaps.every((y) => q.missing.includes(y)));
      const reason = allow.yearGaps?.[`${ind}|${level}`] ?? allow.yearGaps?.[ind] ?? pat?.reason;
      review.yearGaps.push({ ind, measure, level, missing: gaps, explained: reason ?? null });
      if (!reason) bumpClass(hits, 'YEAR_GAP', '', ind, measure, `${level}: missing ${gaps.join(',')}`);
    }
    review.outliers.sort((a, b) => Math.abs(b.modifiedZ) - Math.abs(a.modifiedZ));
    const violations = [...hits.values()].map((e) => ({ cls: e.cls, file: e.file, ind: e.ind, measure: e.measure, count: e.count, sample: e.samples.join(' ; ') }));
    return { violations, review: { outliers: review.outliers.slice(0, 2000), outlierTotal: review.outliers.length, yearGaps: review.yearGaps, additivityExplained: review.additivity }, stats };
  }
  return { row, endFile, finish };
}
