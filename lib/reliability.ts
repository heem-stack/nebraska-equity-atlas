/**
 * reliability.ts -- the ONE implementation of statistical reliability for the Nebraska Equity Atlas
 * (session topic-reliability, 2026-12-23). Pure functions, no I/O, edge-runtime safe. Specification and the exact UI strings
 * live in fix-reports/reliability-standard.md; every rule below cites its source.
 *
 * classifyReliability(input) -> { status, reason, reason_code, cv, se, ci95, effective_n, caveats }
 *
 *   status          meaning for the display
 *   reliable        show the value; may be ranked and used in ratios, gaps, the REI and generated text
 *   use_with_caution show with a caution marker and its interval; may be ranked and used, the caution propagates
 *   unreliable      do NOT show as a bare number (warning style only, or hide with the reason); never ranked, never in a ratio/gap/REI/text
 *   suppressed      the source or the data standard says hide it; show the reason, never the value
 *   unknown         the source ships neither a margin of error nor counts: say 'reliability not reported'; not ranked below county-all-races
 *   modeled         model-based small-area estimate (CDC PLACES, SAHIE, SAIPE): label it, show its interval, never mix with observed values in a ranking
 *   not_applicable  the group has EXACTLY no residents (exact count): never 0 and never a number. An ACS zero is an estimate -> unreliable
 *
 * Sources of the thresholds (all verified against the published documents on 2026-12-23):
 *  [ACS]  U.S. Census Bureau, Understanding and Using ACS Data, ch. 8 (Calculating Measures of Error for Derived Estimates): published MOE is at the
 *         90% level, SE = MOE / 1.645; MOE of a sum = sqrt(sum of squared MOEs); MOE of a proportion P = X/Y is (1/Y) * sqrt(MOE_X^2 - P^2 MOE_Y^2)
 *         (use the ratio formula with a plus sign when the radicand is negative); CV = SE / estimate. The reliability BANDS (CV < 15% high, 15-30%
 *         medium, > 30% low) are the widely used convention for ACS estimates; the Census Bureau publishes the MOE and leaves the cut-off to the user.
 *  [STD6] docs/data-standard.md section 6 (project policy, already enforced in the pipeline): a denominator below 100 or a CV above 40% is suppressed;
 *         an exact 0 percent whose MOE exceeds 9 points (lib/data-standard-constants.json ZERO_PCT_MAX_MOE_PTS) is not shown as a bare number.
 *  [NCHS-P] NCHS Data Presentation Standards for Proportions, Vital and Health Statistics Series 2 No. 175 (2017): minimum (effective) denominator
 *         sample size 30; 95% Clopper-Pearson (Korn-Graubard for complex surveys) CI; absolute CI width >= 0.30 -> suppress; width 0.05-0.30 with
 *         relative width (width / p) > 130% -> suppress; 0 events (or its complement) -> flag for review.
 *  [NCHS-R] NCHS rates: fewer than 20 deaths (RSE >= 23%) -> asterisk (data years 1989-2022); from data year 2023 fewer than 10 -> suppressed and the
 *         gamma-method relative CI width must be <= 160% (Implementation of New Data Presentation Standards for Rates and Counts for Mortality,
 *         NCHS 2026 revision; Series 2 No. 200). CDC WONDER suppresses counts of 1-9. We apply: events < 10 suppressed for vital sources,
 *         events < 20 unreliable everywhere (the stricter legacy rule, and the user's brief), then the CV bands on the Poisson CV = 1/sqrt(events).
 *  [BRFSS] CDC BRFSS: estimates with a denominator sample under 50 are suppressed (relative SE above 30% flagged unreliable): applied as minimum 50.
 *  [PLACES] CDC PLACES, SAHIE and SAIPE are model-based small-area estimates (multilevel regression and poststratification / regression models):
 *         they are never "observed" and are reported as status 'modeled' together with their published confidence interval.
 */
import STD from './data-standard-constants.json';

// ─── types ─────────────────────────────────────────────────────────────────────────────

/** row quality_flag written by scripts/data-pull/wiring/stage-chr-missing-cells.mjs for a cell County Health Rankings itself marks Unreliable (2025 series) */
export const SOURCE_UNRELIABLE_FLAG = 'chr_unreliable_flag';
/** the OLDER spelling of the same County Health Rankings call (scripts/data-pull/vital_deaths/pull_chr_history.py: CHR flag 1 = Unreliable, value kept):
 *  nea_vital_chr_premature_death_trend, 2018-2022, 206 county rows in 49 counties and 2 state rows */
export const LEGACY_SOURCE_UNRELIABLE_FLAG = 'unreliable';
/** every quality_flag token that means "the SOURCE itself marks this value Unreliable". lib/data-guards.ts withholds them all. */
export const SOURCE_UNRELIABLE_FLAGS: readonly string[] = [SOURCE_UNRELIABLE_FLAG, LEGACY_SOURCE_UNRELIABLE_FLAG];
export function isSourceUnreliableFlag(flag: string | null | undefined): boolean {
  return typeof flag === 'string' && SOURCE_UNRELIABLE_FLAGS.includes(flag);
}

export type ReliabilityStatus = 'reliable' | 'use_with_caution' | 'unreliable' | 'suppressed' | 'unknown' | 'modeled' | 'not_applicable';

export type SourceFamily =
  | 'acs' | 'sae' | 'places' | 'brfss' | 'nchs' | 'fbi' | 'crdc' | 'nces' | 'kidscount' | 'qwi' | 'abs' | 'hmda'
  | 'decennial' | 'pep' | 'lodes' | 'chr' | 'laus' | 'admin' | 'generic';

export type GeoLevel = 'state' | 'county' | 'place' | 'zcta' | 'tract' | string;

export interface ReliabilityInput {
  value: number | null | undefined;
  /** published margin of error in the unit of the value (percentage POINTS for percent_0_100) */
  moe?: number | null;
  /** confidence level of `moe` (default 0.90 for ACS-type sources, 0.95 otherwise) */
  moe_level?: number | null;
  /** standard error in the unit of the value (beats moe) */
  se?: number | null;
  /** events behind the value (numerator) */
  n_numerator?: number | null;
  /** denominator: sample size, person-years or population at risk */
  n_denominator?: number | null;
  unit?: string | null;
  source_family?: SourceFamily | null;
  geography_level?: GeoLevel | null;
  race?: string | null;
  year?: number | string | null;
  /** residents of the group in the area. 0 -> not_applicable only when zero_is_exact, otherwise unreliable (an ACS zero is an estimate) */
  group_population?: number | null;
  /** true when the zero comes from an exact count (decennial census, administrative records), not from a survey estimate */
  zero_is_exact?: boolean | null;
  suppressed?: boolean | null;
  suppression_reason?: string | null;
  /** the row's own quality flag. 'chr_unreliable_flag' and the older 'unreliable' = County Health Rankings marks the value Unreliable (value kept in the row): unreliable, shown in warning style only */
  quality_flag?: string | null;
  /** the rate's scale when the unit is the generic 'rate' (e.g. 1000) */
  per?: number | null;
  /** skip the interval computation (bulk audits) */
  noCi?: boolean;
  /** force the exact Clopper-Pearson interval in the NCHS test (tests; the default fast path gives the same decisions) */
  exactInterval?: boolean;
  /**
   * what precision the series' source publishes (registry field `precision_basis`; see normalizePrecisionBasis for accepted spellings).
   * Row columns (moe, se, counts) always win when present; the basis only decides what an ABSENT precision means: declared moe/se/counts but none on the row is
   * a data fault ('declared_precision_missing'), source_publishes_none is an honest "reliability not reported", exact_count is a count with no sampling error,
   * modeled is a model-based estimate whatever the source family. Absent basis = the family rules decide (unknown when nothing is carried).
   */
  precision_basis?: string | null;
}

/** registry vocabulary (decided by main 2026-12-24): moe | se | counts | exact_count | modeled | source_publishes_none (absent = unknown, to be fixed) */
export type PrecisionBasis = 'moe' | 'se' | 'counts' | 'exact_count' | 'modeled' | 'source_publishes_none';
export const PRECISION_BASES: readonly PrecisionBasis[] = ['moe', 'se', 'counts', 'exact_count', 'modeled', 'source_publishes_none'];
const PRECISION_ALIASES: Record<string, PrecisionBasis> = {
  // spellings already written by topic sessions before the vocabulary was fixed (scripts/data-pull/econ_dev/precision_basis.py)
  published_moe: 'moe', counts_carried: 'counts', complete_count_no_sampling_error: 'exact_count', source_publishes_no_precision: 'source_publishes_none',
};
export function normalizePrecisionBasis(v: string | null | undefined): PrecisionBasis | null {
  if (!v) return null;
  const s = String(v).trim().toLowerCase();
  return (PRECISION_BASES as readonly string[]).includes(s) ? (s as PrecisionBasis) : PRECISION_ALIASES[s] ?? null;
}

export interface ReliabilityResult {
  status: ReliabilityStatus;
  reason: string;
  reason_code: string;
  /** coefficient of variation (SE / |value|) as a fraction, null when undefined */
  cv: number | null;
  /** standard error in the unit of the value */
  se: number | null;
  /** 95% interval in the unit of the value */
  ci95: [number, number] | null;
  /** effective sample size (proportions) or event count (rates); null when not defined */
  effective_n: number | null;
  caveats: string[];
}

// ─── constants ─────────────────────────────────────────────────────────────────────────

export const ACS_MOE_Z = 1.645;
export const Z_95 = 1.959963984540054;
export const CV_RELIABLE = 0.15;
export const CV_CAUTION = 0.30;
export const CV_SUPPRESS = 0.40;
export const MIN_DENOMINATOR = 100;
export const NCHS_MIN_SAMPLE = 30;
export const NCHS_WIDTH_SUPPRESS = 0.30;
export const NCHS_WIDTH_SMALL = 0.05;
export const NCHS_RELATIVE_WIDTH = 1.30;
const WIDTH_RATIO_LO = 0.95; const WIDTH_RATIO_HI = 1.25;
export const MIN_EVENTS_SUPPRESS = 10;
export const MIN_EVENTS_RELIABLE = 20;
export const ZERO_PCT_MAX_MOE_PTS: number = (STD as { ZERO_PCT_MAX_MOE_PTS: number }).ZERO_PCT_MAX_MOE_PTS;

type Kind = 'sample' | 'complete' | 'modeled' | 'vital' | 'unknown';
const FAMILY: Record<SourceFamily, { kind: Kind; moeLevel: number; minDen: number; label: string }> = {
  acs: { kind: 'sample', moeLevel: 0.90, minDen: MIN_DENOMINATOR, label: 'American Community Survey' },
  sae: { kind: 'modeled', moeLevel: 0.90, minDen: MIN_DENOMINATOR, label: 'Census small-area model (SAHIE/SAIPE)' },
  places: { kind: 'modeled', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'CDC PLACES model' },
  brfss: { kind: 'sample', moeLevel: 0.95, minDen: 50, label: 'CDC BRFSS survey' },
  nchs: { kind: 'vital', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'NCHS / CDC vital statistics' },
  fbi: { kind: 'complete', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'FBI Crime Data Explorer' },
  crdc: { kind: 'complete', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'Civil Rights Data Collection' },
  nces: { kind: 'complete', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'NCES Common Core of Data' },
  kidscount: { kind: 'sample', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'KIDS COUNT' },
  qwi: { kind: 'sample', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'Quarterly Workforce Indicators' },
  abs: { kind: 'sample', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'Annual Business Survey' },
  hmda: { kind: 'complete', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'HMDA' },
  decennial: { kind: 'complete', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'Decennial Census' },
  pep: { kind: 'modeled', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'Population Estimates Program' }, // component-method estimate (births, deaths, migration): no sampling error is published, so never an observed count
  lodes: { kind: 'complete', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'LEHD LODES' },
  chr: { kind: 'sample', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'County Health Rankings' },
  laus: { kind: 'modeled', moeLevel: 0.90, minDen: MIN_DENOMINATOR, label: 'BLS Local Area Unemployment Statistics (modeled / disaggregated estimates)' },
  admin: { kind: 'complete', moeLevel: 0.95, minDen: MIN_DENOMINATOR, label: 'administrative records (complete counts)' },
  generic: { kind: 'unknown', moeLevel: 0.90, minDen: MIN_DENOMINATOR, label: 'source' },
};

/** Map a registry `source` string (or a source file name) to a family. */
export function inferSourceFamily(source?: string | null): SourceFamily {
  const s = (source ?? '').toString();
  if (!s) return 'generic';
  if (/PLACES|500\s?Cities/i.test(s)) return 'places';
  if (/Small Area (Health Insurance|Income)|SAHIE|SAIPE/i.test(s)) return 'sae';
  if (/Quarterly Workforce|\bQWI\b/i.test(s)) return 'qwi';
  if (/Annual Business Survey|\bABS(CS|CB|CBO)?\b/i.test(s)) return 'abs';
  if (/BRFSS|Behavioral Risk/i.test(s)) return 'brfss';
  if (/NCHS|Vital Statistics|WONDER|NVSS|USCS|U\.S\. Cancer Statistics|\bNPCR\b|\bSEER\b/i.test(s)) return 'nchs';
  if (/\bFBI\b|Crime Data Explorer|NIBRS|\bUCR\b/i.test(s)) return 'fbi';
  if (/CRDC|Civil Rights Data/i.test(s)) return 'crdc';
  if (/KIDS COUNT/i.test(s)) return 'kidscount';
  if (/HMDA|Home Mortgage/i.test(s)) return 'hmda';
  if (/LEHD|LODES/i.test(s)) return 'lodes';
  if (/NCES|Common Core of Data/i.test(s)) return 'nces';
  if (/County Health Rankings/i.test(s)) return 'chr';
  if (/Local Area Unemployment|\bLAUS\b/i.test(s)) return 'laus';
  if (/EAC EAVS|Election Administration|Vera Institute|Census of Jails|Bureau of Justice Statistics|County Business Patterns|Nonemployer Statistics|Economic Census|\bCBP\b|\bNES-\d|\bECN-\d|FDIC|Safe Drinking Water|SDWIS|\bEPA\b|National Plan and Provider|\bNPPES\b|\bNPI\b|\bCMS\b|Centers for Medicare|Provider of Services|QCEW|Quarterly Census of Employment|Small Business Administration|\bPPP\b|\bNOAA\b|Storm Events|\bFEMA\b|OpenFEMA|\bSAMHSA\b|\bFCC\b|Form 477|\bHRSA\b|Emergency Medical Services|Office of Emergency|\bDHHS\b|Common Core|\bIDEA\b|\bOSEP\b|\bSSA\b|Social Security|\bOASDI\b|SSI Recipients|\bHUD\b|Picture of Subsidized|\bBDS-\d|Business Dynamics|Statistics of U\.S\. Businesses|\bSUSB\b|Business Formation Statistics|\bBFS-\d|CDFI Fund|New Markets Tax Credit|\bNMTC\b|USAspending|Opportunity Zone/i.test(s)) return 'admin';
  if (/Population Estimates/i.test(s)) return 'pep';
  if (/American Community Survey|(^|[^a-z])acs[15]?(?![a-z])/i.test(s)) return 'acs';
  if (/Decennial|PL 94|\bDHC\b|\bSF1\b|Census 2010/i.test(s)) return 'decennial';
  return 'generic';
}

// ─── special functions (validated against R: pbeta/qbeta/qgamma) ───────────────────────

const LG = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
function lgamma(x: number): number {
  let y = x; const tmp0 = x + 5.5; const tmp = tmp0 - (x + 0.5) * Math.log(tmp0);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += LG[j] / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}
/** regularized lower incomplete gamma P(a, x) */
function gammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  const gln = lgamma(a);
  if (x < a + 1) {
    let ap = a; let sum = 1 / a; let del = sum;
    for (let n = 0; n < 100000; n++) { ap += 1; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-15) break; }
    return sum * Math.exp(-x + a * Math.log(x) - gln);
  }
  let b = x + 1 - a; let c = 1 / 1e-300; let d = 1 / b; let h = d;
  for (let i = 1; i < 100000; i++) {
    const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-15) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - gln) * h;
}
function betacf(a: number, b: number, x: number): number {
  const qab = a + b; const qap = a + 1; const qam = a - 1; let c = 1; let d = 1 - qab * x / qap;
  if (Math.abs(d) < 1e-300) d = 1e-300; d = 1 / d; let h = d;
  for (let m = 1; m <= 100000; m++) {
    const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d;
    const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-15) break;
  }
  return h;
}
/** regularized incomplete beta I_x(a, b) */
function betaI(x: number, a: number, b: number): number {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
/** Root of the increasing function f(x) = target on [lo, hi] (Illinois regula falsi, bracketed: ~10 evaluations instead of ~50 for bisection). */
function bisect(f: (x: number) => number, target: number, lo: number, hi: number): number {
  let flo = f(lo) - target; let fhi = f(hi) - target;
  if (flo >= 0) return lo; if (fhi <= 0) return hi;
  let side = 0;
  for (let i = 0; i < 200; i++) {
    const x = (lo * fhi - hi * flo) / (fhi - flo); const fx = f(x) - target;
    if (!Number.isFinite(x)) break;
    if (Math.abs(fx) < 1e-14 || Math.abs(hi - lo) <= 1e-14 * Math.max(1, Math.abs(hi))) return x;
    if (fx < 0) { lo = x; flo = fx; if (side === -1) fhi /= 2; side = -1; } else { hi = x; fhi = fx; if (side === 1) flo /= 2; side = 1; }
  }
  return (lo + hi) / 2;
}
const betaQuantile = (q: number, a: number, b: number) => bisect(x => betaI(x, a, b), q, 0, 1);
function gammaQuantile(q: number, a: number): number {
  const s = Math.sqrt(a); return bisect(x => gammaP(a, x), q, Math.max(0, a - 12 * s - 12), a + 12 * s + 40);
}

// ─── intervals ─────────────────────────────────────────────────────────────────────────

/** Exact (Clopper-Pearson) 95% interval for x events of n; x may be non-integer (Korn-Graubard effective counts). Proportion scale. */
const CP_CACHE = new Map<string, [number, number]>();
export function clopperPearson(x: number, n: number): [number, number] {
  if (!(n > 0)) return [0, 1];
  const key = `${x.toFixed(6)}|${n.toFixed(6)}`; // repeated cells (a card re-rendering, two displays of one value) cost one computation
  const hit = CP_CACHE.get(key); if (hit) return [hit[0], hit[1]];
  const lo = x > 0 ? betaQuantile(0.025, x, n - x + 1) : 0;
  const hi = x < n ? betaQuantile(0.975, x + 1, n - x) : 1;
  if (CP_CACHE.size > 20000) CP_CACHE.clear();
  CP_CACHE.set(key, [lo, hi]);
  return [lo, hi];
}
/** Wilson score 95% interval for proportion p with sample size n. Proportion scale; never leaves [0, 1]. */
export function wilsonInterval(p: number, n: number): [number, number] {
  if (!(n > 0)) return [0, 1];
  const z = Z_95; const z2 = z * z; const d = 1 + z2 / n;
  const centre = p + z2 / (2 * n); const half = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n));
  return [p <= 0 ? 0 : Math.max(0, (centre - half) / d), p >= 1 ? 1 : Math.min(1, (centre + half) / d)];
}
/** Exact Poisson 95% interval of an event count (the gamma method NCHS uses): [L, U] on the count scale. */
export function poissonExact(events: number): [number, number] {
  if (events < 0 || !Number.isFinite(events)) return [NaN, NaN];
  return [events > 0 ? gammaQuantile(0.025, events) : 0, gammaQuantile(0.975, events + 1)];
}

// ─── ACS formulas ──────────────────────────────────────────────────────────────────────

export function seFromMoe(moe: number | null | undefined, level = 0.90): number | null {
  if (moe == null || !Number.isFinite(moe) || moe <= 0) return null;
  return moe / zForLevel(level);
}
function zForLevel(level: number): number {
  if (Math.abs(level - 0.90) < 1e-9) return ACS_MOE_Z;
  if (Math.abs(level - 0.95) < 1e-9) return 1.96;
  if (Math.abs(level - 0.99) < 1e-9) return 2.576;
  if (Math.abs(level - 0.68) < 1e-9) return 1;
  return ACS_MOE_Z;
}

/** Sum of estimates with the ACS aggregated MOE. When several components are zero only the largest zero-MOE is used (Census convention). */
export function aggregateEstimates(parts: Array<{ value: number; moe: number }>, opts: { zeroRule?: boolean } = {}): { value: number; moe: number; se: number; cv: number | null } {
  const zeroRule = opts.zeroRule !== false;
  let sumSq = 0; let maxZero = 0; let value = 0;
  for (const p of parts) {
    value += p.value;
    if (zeroRule && p.value === 0) maxZero = Math.max(maxZero, Math.abs(p.moe));
    else sumSq += p.moe * p.moe;
  }
  sumSq += maxZero * maxZero;
  const moe = Math.sqrt(sumSq); const se = moe / ACS_MOE_Z;
  return { value, moe, se, cv: value !== 0 ? se / Math.abs(value) : null };
}
/** MOE of the ratio X/Y (X not a subset of Y), ACS formula. */
export function ratioMoe(x: number, moeX: number, y: number, moeY: number): number {
  const r = x / y; return Math.sqrt(moeX * moeX + r * r * moeY * moeY) / Math.abs(y);
}
/** MOE of the proportion P = X/Y (X a subset of Y). Falls back to the ratio formula when the radicand is negative. */
export function shareMoe(x: number, moeX: number, y: number, moeY: number): number {
  const p = x / y; const rad = moeX * moeX - p * p * moeY * moeY;
  return rad < 0 ? ratioMoe(x, moeX, y, moeY) : Math.sqrt(rad) / Math.abs(y);
}

// ─── core classification ───────────────────────────────────────────────────────────────

const RANK: Record<ReliabilityStatus, number> = { reliable: 0, modeled: 1, use_with_caution: 2, unreliable: 3, unknown: 4, suppressed: 5, not_applicable: 6 };
/** The worse of several statuses (a derived value is only as reliable as its worst input). */
export function worstStatus(list: ReliabilityStatus[]): ReliabilityStatus {
  return list.reduce<ReliabilityStatus>((a, b) => (RANK[b] > RANK[a] ? b : a), 'reliable');
}

interface Check { status: ReliabilityStatus; reason: string; code: string }
const r9 = (x: number) => Math.round(x * 1e9) / 1e9;
const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const pctText = (cv: number) => `${(cv * 100).toFixed(cv < 0.1 ? 1 : 0)}%`;

function bandByCv(cv: number): Check {
  const c = r9(cv);
  if (c > CV_SUPPRESS) return { status: 'suppressed', reason: `Coefficient of variation ${pctText(cv)} exceeds 40% (data standard section 6)`, code: 'cv_gt_40' };
  if (c > CV_CAUTION) return { status: 'unreliable', reason: `Coefficient of variation ${pctText(cv)} is above 30% (low reliability)`, code: 'cv_gt_30' };
  if (c >= CV_RELIABLE) return { status: 'use_with_caution', reason: `Coefficient of variation ${pctText(cv)} is between 15% and 30% (medium reliability)`, code: 'cv_15_30' };
  return { status: 'reliable', reason: `Coefficient of variation ${pctText(cv)} is below 15%`, code: 'cv_lt_15' };
}

const PROP_UNITS = new Set(['percent_0_100', 'proportion']);
const RATE_SCALE: Record<string, number> = { rate_per_100k: 100000 };

export function classifyReliability(input: ReliabilityInput): ReliabilityResult {
  const fam: SourceFamily = input.source_family ?? 'generic';
  const F = FAMILY[fam] ?? FAMILY.generic;
  const unit = input.unit ?? '';
  const pb = normalizePrecisionBasis(input.precision_basis);
  const caveats: string[] = [];
  const base = { cv: null as number | null, se: null as number | null, ci95: null as [number, number] | null, effective_n: null as number | null, caveats };
  const out = (status: ReliabilityStatus, reason: string, code: string, extra: Partial<typeof base> = {}): ReliabilityResult => ({ status, reason, reason_code: code, ...base, ...extra });

  // 1. a zero group population. EXACT zeros (decennial counts, administrative records: input.zero_is_exact) mean nobody lives there, so no rate exists
  //    -> not_applicable. An ACS zero is a controlled ESTIMATE with a margin of error (about 10 people in places): 153 of 424 ACS-zero places had 1-27
  //    Black residents in the exact 2020 Census. A rate or amount shown for such a group is unreliable (never 'no residents'), a count is a count.
  //    (a COUNT of 0 for a group with no residents is a true zero, so counts are exempt from both)
  const zeroSignal = input.suppression_reason === 'zero_population' || ((input.group_population === 0 || input.n_denominator === 0) && unit !== 'count');
  if (zeroSignal && input.zero_is_exact) {
    return out('not_applicable', 'No residents of this group in this area (exact count), so no rate exists', 'zero_population');
  }
  if (zeroSignal && !input.suppressed && fin(input.value)) {
    return out('unreliable', 'The survey estimates no residents of this group here (the estimate has a margin of error; the exact count may be above zero), so this rate rests on almost no people', 'zero_estimated_population');
  }
  if (input.group_population === 0 && unit === 'count' && fin(input.value)) caveats.push(input.value > 0 ? 'count_in_zero_population_group' : 'zero_in_empty_group');  // 2. the source or the pipeline already withheld it
  if (input.suppressed) {
    const why = (input.suppression_reason === 'zero_population' ? 'zero population estimate (survey estimate of 0 residents of this group)' : (input.suppression_reason ?? 'suppressed by the source or the data standard')).replace(/_/g, ' ');
    return out('suppressed', `Withheld: ${why}`, 'suppressed_flag');
  }
  const v = input.value;
  if (v == null || !fin(v)) return out('unknown', 'No value', 'no_value');
  // 3. the SOURCE itself marks the value unreliable (County Health Rankings: 39 YPLL county cells in the 2025 series, 208 premature-death trend cells in the older one): its own call is final, whatever precision the row carries
  if (isSourceUnreliableFlag(input.quality_flag)) return out('unreliable', 'County Health Rankings marks this value Unreliable (too few cases behind the rate)', 'source_flag_unreliable');

  const level = input.moe_level ?? F.moeLevel;
  const se0 = fin(input.se) && input.se > 0 ? input.se : seFromMoe(input.moe ?? null, level);
  const isProp = PROP_UNITS.has(unit);
  const scale = unit === 'percent_0_100' ? 100 : 1;

  // what a row that carries NO precision means, according to the registry's precision_basis (null = the family rules decide)
  const declared = (): ReliabilityResult | null => {
    if (pb === 'moe' || pb === 'se' || pb === 'counts') return out('unknown', `This series is registered as publishing ${pb === 'counts' ? 'event counts and denominators' : pb === 'se' ? 'a standard error' : 'a margin of error'}, but this value carries none (data fault: the precision was dropped)`, 'declared_precision_missing');
    if (pb === 'source_publishes_none') return out('unknown', 'The source publishes no margin of error, standard error or counts for this series (reliability not reported)', 'source_publishes_no_precision');
    if (pb === 'exact_count') return out('unknown', 'Registered as computed from exact counts, but the numerator and denominator are not carried with this rate or share', 'declared_precision_missing');
    return null;
  };

  // 3. model-based estimates: never "observed"
  if (F.kind === 'modeled' || pb === 'modeled') {
    let ci: [number, number] | null = null;
    if (se0 != null && !input.noCi) ci = [Math.max(isProp || v >= 0 ? 0 : -Infinity, v - Z_95 * se0), (isProp ? Math.min(scale, v + Z_95 * se0) : v + Z_95 * se0)];
    return out('modeled', fam === 'pep' ? 'Population estimate from administrative records by the component method (births, deaths, migration); the Census Bureau publishes no margin of error' : `Model-based small-area estimate (${F.label}); not a direct count or survey measurement`, 'modeled', { se: se0, cv: se0 != null && v !== 0 ? r9(se0 / Math.abs(v)) : null, ci95: ci });
  }

  // 3b. a published margin of error of exactly 0. On a COUNT it is a controlled estimate (population totals and Hispanic origin controlled to the
  //     Census Bureau's estimates, or an exact count): no sampling error, reliable. On a rate, share or amount it means no variance was carried
  //     (a derived percent whose MOE was not propagated): the reliability cannot be assessed.
  const ev0 = fin(input.n_numerator) ? input.n_numerator : null; const den0 = fin(input.n_denominator) ? input.n_denominator : null;
  if (input.moe === 0 && !(fin(input.se) && input.se > 0) && ev0 == null && !(isProp && den0 != null)) {
    if (unit === 'count' && v > 0) { caveats.push('controlled_estimate'); return out('reliable', 'Controlled estimate: the published margin of error is 0 (no sampling error)', 'controlled_estimate', { se: 0, cv: 0, ci95: [v, v] }); }
    return out('unknown', 'A margin of error of 0 on a rate, share or amount means no variance was carried, so its reliability cannot be assessed', 'moe_zero_unpropagated');
  }
  const checks: Check[] = [];
  let cv: number | null = null; let se: number | null = se0; let ci: [number, number] | null = null; let effN: number | null = null;
  const events = fin(input.n_numerator) ? input.n_numerator : null;
  const den = fin(input.n_denominator) ? input.n_denominator : null;

  if (isProp) {
    const p = v / scale;
    const seP = se0 != null ? se0 / scale : null;
    // project minimum denominator (STD6 / BRFSS)
    if (den != null && den < F.minDen) {
      return out('suppressed', `Denominator ${den} is below the minimum of ${F.minDen} (${fam === 'brfss' ? 'BRFSS rule' : 'data standard section 6'})`, 'denominator_lt_min', { effective_n: den });
    }
    // effective sample size: from the SE when one ships (it contains the design effect), else the denominator
    if (seP != null && p > 0 && p < 1) effN = p * (1 - p) / (seP * seP);
    else if (den != null) effN = den;
    if (effN != null && effN < NCHS_MIN_SAMPLE) {
      // a real sample size below 30 is suppressed; an effective size DERIVED from a published MOE is unreliable (shown only in warning style)
      const fromDen = seP == null || !(p > 0 && p < 1);
      return out(fromDen ? 'suppressed' : 'unreliable', `Effective sample size ${effN.toFixed(0)} is below 30 (NCHS presentation standards)`, 'neff_lt_30', { effective_n: effN, se: seP != null ? seP * scale : null });
    }
    const x = events != null ? events : effN != null ? p * effN : null;
    const nUse = events != null && den != null ? den : effN;
    if (p === 0 || p === 1) {
      // CV undefined: zero events or all events
      if (seP != null) {
        const pts = seP * ACS_MOE_Z * scale; // the published MOE in the unit of the value
        const bad = (input.moe ?? pts) > ZERO_PCT_MAX_MOE_PTS * (scale === 100 ? 1 : 0.01);
        checks.push(bad
          ? { status: 'unreliable', reason: `An estimate of ${p === 0 ? '0' : '100'}% with a margin of error above ${ZERO_PCT_MAX_MOE_PTS} points rests on a small universe`, code: 'zero_wide_moe' }
          : { status: 'use_with_caution', reason: `An estimate of ${p === 0 ? '0' : '100'}%: the coefficient of variation is undefined`, code: 'zero_events' });
      } else if (nUse != null) {
        const [lo, hi] = clopperPearson(p === 0 ? 0 : nUse, nUse);
        checks.push(hi - lo > NCHS_WIDTH_SMALL
          ? { status: 'unreliable', reason: `No events (or all events) in ${Math.round(nUse)} and the 95% interval is wider than 0.05`, code: 'zero_events_wide' }
          : { status: 'use_with_caution', reason: `No events (or all events) in ${Math.round(nUse)}; flagged for review under NCHS presentation standards`, code: 'zero_events' });
        if (!input.noCi) ci = [lo * scale, hi * scale];
      }
    } else if (nUse != null && x != null) {
      // Fast path: the exact interval is 0.986-1.111 times as wide as the Wilson interval (measured on n = 30-20,000, events 0.5 to n-0.5), so a
      // clear decision with a 0.95 / 1.25 margin needs no exact interval (95x faster for the 47,000 cells of a state shard).
      const wl = wilsonInterval(p, nUse); const w0 = wl[1] - wl[0]; const wLo = w0 * WIDTH_RATIO_LO; const wHi = w0 * WIDTH_RATIO_HI;
      let verdict: Check | null = null;
      if (!input.exactInterval) {
        if (wHi <= NCHS_WIDTH_SMALL) verdict = { status: 'reliable', reason: 'Meets the NCHS proportion presentation standards', code: 'nchs_ok' };
        else if (wLo >= NCHS_WIDTH_SUPPRESS) verdict = { status: 'unreliable', reason: `95% interval is about ${w0.toFixed(2)} wide (0.30 or more; NCHS presentation standards)`, code: 'ci_width_ge_030' };
        else if (wLo > NCHS_WIDTH_SMALL && wLo / p > NCHS_RELATIVE_WIDTH) verdict = { status: 'unreliable', reason: `Relative 95% interval width about ${(w0 / p * 100).toFixed(0)}% exceeds 130% (NCHS presentation standards)`, code: 'rel_ci_gt_130' };
        else if (wLo > NCHS_WIDTH_SMALL && wHi < NCHS_WIDTH_SUPPRESS && wHi / p <= NCHS_RELATIVE_WIDTH) verdict = { status: 'reliable', reason: 'Meets the NCHS proportion presentation standards', code: 'nchs_ok' };
      }
      if (verdict) checks.push(verdict);
      else {
        const [lo, hi] = clopperPearson(Math.min(Math.max(x, 0), nUse), nUse);
        const w = hi - lo; const rel = w / p;
        if (w >= NCHS_WIDTH_SUPPRESS) checks.push({ status: 'unreliable', reason: `95% interval is ${w.toFixed(2)} wide (0.30 or more; NCHS presentation standards)`, code: 'ci_width_ge_030' });
        else if (w > NCHS_WIDTH_SMALL && rel > NCHS_RELATIVE_WIDTH) checks.push({ status: 'unreliable', reason: `Relative 95% interval width ${(rel * 100).toFixed(0)}% exceeds 130% (NCHS presentation standards)`, code: 'rel_ci_gt_130' });
        else checks.push({ status: 'reliable', reason: 'Meets the NCHS proportion presentation standards', code: 'nchs_ok' });
      }
      if (!input.noCi) ci = [wilsonInterval(p, nUse)[0] * scale, wilsonInterval(p, nUse)[1] * scale];
    }
    // CV on the proportion itself (ACS convention)
    const seForCv = seP != null ? seP : (den != null && p > 0 && p < 1 ? Math.sqrt(p * (1 - p) / den) : null);
    if (seForCv != null && p > 0) { cv = seForCv / p; checks.push(bandByCv(cv)); }
    if (seForCv != null) se = seForCv * scale;
    if (nUse == null && seP == null) {
      return declared() ?? out('unknown', 'No margin of error, standard error or counts shipped with this percentage, so its reliability cannot be assessed', 'no_precision');
    }
  } else if (events != null && (unit in RATE_SCALE || unit === 'rate' || unit === 'count')) {
    // rate (or count) from event counts: Poisson
    effN = events;
    const rateScale = unit in RATE_SCALE ? RATE_SCALE[unit] : fin(input.per) ? input.per : null;
    if (events === 0) {
      if (den != null && den < MIN_DENOMINATOR) return out('suppressed', `Denominator ${den} is below the minimum of ${MIN_DENOMINATOR}`, 'denominator_lt_min', { effective_n: 0 });
      checks.push({ status: 'use_with_caution', reason: 'No events observed; only an upper bound is known', code: 'zero_events' });
      if (den != null && rateScale != null && !input.noCi) ci = [0, poissonExact(0)[1] / den * rateScale];
    } else {
      cv = 1 / Math.sqrt(events); se = v * cv;
      if (F.kind === 'vital' && events < MIN_EVENTS_SUPPRESS) {
        return out('suppressed', `Only ${events} events: fewer than 10 are suppressed (NCHS, CDC WONDER)`, 'events_lt_10', { cv, se, effective_n: events });
      }
      if (events < MIN_EVENTS_RELIABLE) checks.push({ status: 'unreliable', reason: `Only ${events} events: rates based on fewer than 20 are unreliable (NCHS)`, code: 'events_lt_20' });
      else checks.push(bandByCv(cv));
      if (!input.noCi) { const [L, U] = poissonExact(events); ci = [v * L / events, v * U / events]; }
    }
    if (se0 != null) { const c2 = se0 / Math.abs(v || 1); if (v !== 0) checks.push(bandByCv(c2)); }
  } else if (se0 != null) {
    // any other estimate with an error: CV bands
    se = se0;
    if (v === 0) {
      checks.push({ status: 'use_with_caution', reason: 'An estimate of 0 with a margin of error: the coefficient of variation is undefined', code: 'zero_estimate' });
      if (!input.noCi) ci = [0, Z_95 * se0];
    } else {
      cv = se0 / Math.abs(v); checks.push(bandByCv(cv));
      if (!input.noCi) { ci = [v - Z_95 * se0, v + Z_95 * se0]; if (v > 0 && unit !== 'ratio' && unit !== 'index') ci[0] = Math.max(0, ci[0]); }
    }
  } else if (pb === 'exact_count' && !isProp && unit !== 'rate' && !(unit in RATE_SCALE)) {
    // registered as an exact count (complete census, administrative records): a count, amount, median or mean computed from it has no sampling error
    if (fam === 'decennial' && Number(input.year) >= 2020) caveats.push('dp_noise');
    return out('reliable', unit === 'count' ? 'Exact count (no sampling error)' : 'Computed from exact counts (no sampling error)', unit === 'count' ? 'complete_count' : 'complete_derived');
  } else if (fam === 'decennial' && (unit === 'years' || unit === 'ratio')) {
    // a median or ratio computed from the complete-count distribution has no numerator or denominator to carry and no sampling error (2020 adds disclosure-avoidance noise)
    if (Number(input.year) >= 2020) caveats.push('dp_noise');
    return out('reliable', 'Computed from the complete decennial count (no sampling error)', 'complete_derived');
  } else if (F.kind === 'complete' && (unit === 'count' || (fam === 'admin' && unit === 'usd'))) {
    return out('reliable', `Complete ${unit === 'count' ? 'count' : 'amount'} from administrative records (${F.label}); not a sample`, 'complete_count');
  } else {
    const dec = declared(); if (dec) return dec;
    return out('unknown', unit === 'index' || unit === 'percentile' || unit === 'zscore' || unit === 'quintile'
      ? 'Composite score: no sampling error is published'
      : fam === 'qwi' ? 'Census Quarterly Workforce Indicators add noise to protect confidentiality and publish no margin of error'
      : 'No margin of error, standard error or event counts shipped, so its reliability cannot be assessed', fam === 'qwi' ? 'source_publishes_no_precision' : 'no_precision');
  }

  if (fam === 'decennial' && Number(input.year) >= 2020 && v < 50) caveats.push('dp_noise');
  if (fam === 'lodes' || fam === 'qwi') caveats.push('noise_infused');
  const worst = checks.reduce<Check>((a, b) => (RANK[b.status] > RANK[a.status] ? b : a), checks[0] ?? { status: 'unknown', reason: 'No check applied', code: 'none' });
  return { status: worst.status, reason: worst.reason, reason_code: worst.code, cv: cv != null ? r9(cv) : null, se, ci95: ci, effective_n: effN, caveats };
}

// ─── derived values ────────────────────────────────────────────────────────────────────

export interface DerivedResult extends ReliabilityResult { value: number | null; significant: boolean | null }

const blocked = (s: ReliabilityStatus) => s === 'suppressed' || s === 'not_applicable';
function derivedBase(status: ReliabilityStatus, reason: string, code: string, value: number | null = null): DerivedResult {
  return { status, reason, reason_code: code, cv: null, se: null, ci95: null, effective_n: null, caveats: [], value, significant: null };
}

/** A - B for two estimates of the same unit: SE adds in quadrature (independent estimates); status is the worse of the inputs. */
export function classifyDifference(a: ReliabilityInput, b: ReliabilityInput): DerivedResult {
  const ra = classifyReliability({ ...a, noCi: true }); const rb = classifyReliability({ ...b, noCi: true });
  const st = worstStatus([ra.status, rb.status]);
  if (blocked(ra.status) || blocked(rb.status) || !fin(a.value) || !fin(b.value)) {
    return derivedBase(blocked(ra.status) ? ra.status : blocked(rb.status) ? rb.status : worstStatus([st, 'unknown']), 'A component of the difference has no usable value', 'component_unusable');
  }
  const d = a.value - b.value;
  const se = ra.se != null && rb.se != null ? Math.sqrt(ra.se ** 2 + rb.se ** 2) : null;
  const ci: [number, number] | null = se != null ? [d - Z_95 * se, d + Z_95 * se] : null;
  const status = se == null ? worstStatus([st, 'unknown']) : st;
  return { status, reason: status === 'reliable' ? 'Both components are reliable' : `Difference inherits the weaker component (${ra.status} / ${rb.status})`, reason_code: 'difference', cv: null, se, ci95: ci, effective_n: null, caveats: [], value: d, significant: ci ? ci[0] > 0 || ci[1] < 0 : null };
}

/** A / B: delta-method CV = sqrt(cvA^2 + cvB^2); a ratio is only as reliable as its worse input; a zero denominator is not_applicable. */
export function classifyRatio(a: ReliabilityInput, b: ReliabilityInput): DerivedResult {
  const ra = classifyReliability({ ...a, noCi: true }); const rb = classifyReliability({ ...b, noCi: true });
  const st = worstStatus([ra.status, rb.status]);
  if (fin(b.value) && b.value === 0) return derivedBase('not_applicable', 'The denominator of the ratio is zero', 'zero_denominator');
  if (blocked(ra.status) || blocked(rb.status) || !fin(a.value) || !fin(b.value)) {
    return derivedBase(blocked(ra.status) ? ra.status : blocked(rb.status) ? rb.status : worstStatus([st, 'unknown']), 'A component of the ratio has no usable value', 'component_unusable');
  }
  const r = a.value / b.value;
  let cv: number | null = null; let se: number | null = null; let ci: [number, number] | null = null; let status = st;
  if (ra.cv != null && rb.cv != null) {
    cv = Math.sqrt(ra.cv ** 2 + rb.cv ** 2); se = Math.abs(r) * cv;
    status = worstStatus([st, bandByCv(cv).status]);
    if (r > 0) { const s = Math.sqrt((ra.cv) ** 2 + (rb.cv) ** 2); ci = [r * Math.exp(-Z_95 * s), r * Math.exp(Z_95 * s)]; }
  } else if (status === 'reliable') status = 'unknown';
  if (status === 'suppressed' || status === 'not_applicable') return derivedBase(status, 'The ratio is too imprecise to report', 'ratio_cv_gt_40');
  return { status, reason: status === 'reliable' ? 'Both components are reliable' : `Ratio inherits the weaker component or its own CV (${ra.status} / ${rb.status})`, reason_code: 'ratio', cv: cv != null ? r9(cv) : null, se, ci95: ci, effective_n: null, caveats: [], value: r, significant: ci ? ci[0] > 1 || ci[1] < 1 : null };
}

// ─── pooling and fallback ──────────────────────────────────────────────────────────────

/** Pool numerators and denominators (never average percentages). `value` is a proportion (0-1). */
export function poolCounts(parts: Array<{ num: number; den: number }>): { value: number; n_numerator: number; n_denominator: number; ci95: [number, number] } {
  const num = parts.reduce((s, p) => s + p.num, 0); const den = parts.reduce((s, p) => s + p.den, 0);
  return { value: den > 0 ? num / den : NaN, n_numerator: num, n_denominator: den, ci95: clopperPearson(num, den) };
}
/** Pool events over person-years or population: rate per `per`. */
export function poolRatesFromEvents(parts: Array<{ events: number; population: number }>, per = 100000): { value: number; n_numerator: number; n_denominator: number; ci95: [number, number] } {
  const ev = parts.reduce((s, p) => s + p.events, 0); const pop = parts.reduce((s, p) => s + p.population, 0);
  const [L, U] = poissonExact(ev);
  return { value: pop > 0 ? ev / pop * per : NaN, n_numerator: ev, n_denominator: pop, ci95: [L / pop * per, U / pop * per] };
}

export interface FallbackCandidate { label: string; level: GeoLevel; value: number | null; result: ReliabilityResult }
export interface FallbackPick { kind: 'local' | 'fallback' | 'none'; chosen: FallbackCandidate | null; message: string }

/** The exact thin-data sentence (contract: fix-reports/reliability-standard.md section 5). */
export function thinDataMessage(o: { group: string; area: string; fallbackLabel: string }): string {
  return `Too few ${o.group} residents in ${o.area} for a reliable estimate; ${o.fallbackLabel} estimate shown instead.`;
}
export const NO_RELIABLE_MESSAGE = 'No reliable estimate is available for this group at any geography level.';

/** Candidates ordered finest first (local, pooled years, county pool, rural pool, state). First reliable or use_with_caution wins. */
export function chooseFallback(candidates: FallbackCandidate[], ctx?: { group?: string; area?: string }, opts: { allowCaution?: boolean } = {}): FallbackPick {
  const okStatus = (s: ReliabilityStatus) => s === 'reliable' || (opts.allowCaution !== false && s === 'use_with_caution');
  const i = candidates.findIndex(c => c.value != null && okStatus(c.result.status));
  if (i === 0) return { kind: 'local', chosen: candidates[0], message: '' };
  if (i > 0) {
    const c = candidates[i];
    const msg = ctx?.group && ctx.area ? thinDataMessage({ group: ctx.group, area: ctx.area, fallbackLabel: `the ${c.label}` }) : `The local estimate is not reliable; the ${c.label} estimate is shown instead.`;
    return { kind: 'fallback', chosen: c, message: msg };
  }
  return { kind: 'none', chosen: null, message: NO_RELIABLE_MESSAGE };
}

// ─── what a display may do with a value ────────────────────────────────────────────────

export interface UsageContext { level?: GeoLevel | null; unit?: string | null; race?: string | null }
export interface UsagePolicy {
  /** 'value' plain; 'value_with_note' value plus a marker/note; 'warn' value only inside a warning style; 'hide' reason only; 'not_applicable' text only */
  display: 'value' | 'value_with_note' | 'warn' | 'hide' | 'not_applicable';
  bareNumber: boolean;
  rank: boolean;
  rankAmongModeled: boolean;
  /** may feed ratios, gaps, the REI, grant and CNA text */
  derived: boolean;
}
export function usagePolicy(result: Pick<ReliabilityResult, 'status'>, ctx: UsageContext = {}): UsagePolicy {
  switch (result.status) {
    case 'reliable': return { display: 'value', bareNumber: true, rank: true, rankAmongModeled: false, derived: true };
    case 'use_with_caution': return { display: 'value_with_note', bareNumber: false, rank: true, rankAmongModeled: false, derived: true };
    case 'modeled': return { display: 'value_with_note', bareNumber: false, rank: false, rankAmongModeled: true, derived: true };
    case 'unknown': {
      const race = ctx.race ?? 'all';
      const ok = ctx.level === 'state' || (ctx.level === 'county' && race === 'all');
      return { display: 'value_with_note', bareNumber: false, rank: ok, rankAmongModeled: false, derived: ok };
    }
    case 'unreliable': return { display: 'warn', bareNumber: false, rank: false, rankAmongModeled: false, derived: false };
    case 'suppressed': return { display: 'hide', bareNumber: false, rank: false, rankAmongModeled: false, derived: false };
    default: return { display: 'not_applicable', bareNumber: false, rank: false, rankAmongModeled: false, derived: false };
  }
}
