/**
 * Pure display and statistics rules for the /analyze tool cards (components/analyze-client.tsx).
 * Everything here is deterministic and unit-tested (__tests__/analyze-display.test.ts); the component only renders.
 */

/** A ratio within +/-5% of 1.0 is "near parity". Nothing outside that band may be labelled so. */
export const NEAR_PARITY_TOLERANCE = 0.05;

export type RatioBand =
  | 'high' | 'moderate' | 'elevated' | 'slight' | 'near_parity'
  | 'lower_than_comparison' | 'higher_than_comparison' | 'not_computed';

export interface RatioClass {
  band: RatioBand;
  /** plain-text label (the component adds colour) */
  label: string;
  /** true for the four adverse bands */
  adverse: boolean;
}

/**
 * Classify focus / comparison ratio `rr`.
 * `lowerWorse` = the indicator is better when higher (graduation, income): a LOW ratio is the adverse direction.
 * Otherwise (poverty, mortality, shares of placements) a HIGH ratio is adverse.
 * Only the +/-NEAR_PARITY_TOLERANCE band is "near parity"; a ratio on the favourable side beyond it is reported as
 * lower / higher than the comparison group, never as parity (a 0.27x ratio is not near parity).
 */
export function classifyRatio(rr: number | null | undefined, lowerWorse: boolean): RatioClass {
  if (rr == null || !Number.isFinite(rr) || rr <= 0) return { band: 'not_computed', label: 'NOT COMPUTED', adverse: false };
  const lo = 1 - NEAR_PARITY_TOLERANCE;
  const hi = 1 + NEAR_PARITY_TOLERANCE;
  if (rr >= lo && rr <= hi) return { band: 'near_parity', label: 'NEAR PARITY', adverse: false };
  if (lowerWorse) {
    if (rr > hi) return { band: 'higher_than_comparison', label: 'HIGHER THAN COMPARISON GROUP', adverse: false };
    // a good-when-high indicator (graduation, income, coverage): the adverse reading is a LOWER rate, so the words say "below",
    // never "elevated" (live re-test B-04: a 0.84x graduation rate was labelled "SLIGHTLY ELEVATED")
    if (rr < 0.5) return { band: 'high', label: 'HIGH DISPARITY', adverse: true };
    if (rr < 0.67) return { band: 'moderate', label: 'MODERATE — WELL BELOW COMPARISON GROUP', adverse: true };
    if (rr < 0.83) return { band: 'elevated', label: 'BELOW COMPARISON GROUP', adverse: true };
    return { band: 'slight', label: 'SLIGHTLY BELOW COMPARISON GROUP', adverse: true };
  }
  if (rr < lo) return { band: 'lower_than_comparison', label: 'LOWER THAN COMPARISON GROUP', adverse: false };
  if (rr > 2) return { band: 'high', label: 'HIGH DISPARITY', adverse: true };
  if (rr > 1.5) return { band: 'moderate', label: 'MODERATE', adverse: true };
  if (rr > 1.2) return { band: 'elevated', label: 'ELEVATED', adverse: true };
  return { band: 'slight', label: 'SLIGHTLY ELEVATED', adverse: true };
}

// ─── four-fifths (80%) rule ─────────────────────────────────────────────────────

export interface SelectionGroup { selected: number; applicants: number }

export interface FourFifthsResult {
  focusRate: number | null;
  referenceRate: number | null;
  /** lower selection rate / higher selection rate, null when it cannot be computed */
  ratio: number | null;
  /** which group has the lower selection rate */
  lowerGroup: 'focus' | 'reference' | null;
  /** ratio below 0.80: the EEOC rule-of-thumb indicator of adverse impact (not a legal finding) */
  adverseImpactIndicated: boolean;
  /** fewer than 30 applicants or fewer than 5 selections in either group */
  smallSample: boolean;
}

const validGroup = (g: SelectionGroup) =>
  Number.isInteger(g.selected) && Number.isInteger(g.applicants) && g.applicants > 0 && g.selected >= 0 && g.selected <= g.applicants;

/**
 * EEOC Uniform Guidelines (29 CFR 1607.4D): a selection rate for a group below four-fifths (80%) of the rate for the
 * group with the highest rate is regarded as evidence of adverse impact. The inputs MUST be selection rates
 * (selected / applicants per group); workforce or population shares do not qualify.
 */
export function fourFifths(focus: SelectionGroup, reference: SelectionGroup): FourFifthsResult {
  const none: FourFifthsResult = { focusRate: null, referenceRate: null, ratio: null, lowerGroup: null, adverseImpactIndicated: false, smallSample: false };
  if (!validGroup(focus) || !validGroup(reference)) return none;
  const focusRate = focus.selected / focus.applicants;
  const referenceRate = reference.selected / reference.applicants;
  const smallSample = [focus, reference].some((g) => g.applicants < 30 || g.selected < 5);
  const high = Math.max(focusRate, referenceRate);
  if (high === 0) return { ...none, focusRate, referenceRate, smallSample };
  const low = Math.min(focusRate, referenceRate);
  const ratio = low / high;
  return {
    focusRate, referenceRate, ratio,
    lowerGroup: focusRate === referenceRate ? null : focusRate < referenceRate ? 'focus' : 'reference',
    adverseImpactIndicated: ratio < 0.8 - 1e-12,
    smallSample,
  };
}

// ─── representation ─────────────────────────────────────────────────────────────

/** share of an outcome (placements, bookings) / share of the population; 1.0 = proportionate. */
export function representationIndex(outcomePct: number | null | undefined, popPct: number | null | undefined): number | null {
  if (outcomePct == null || popPct == null || !Number.isFinite(outcomePct) || !Number.isFinite(popPct) || popPct <= 0) return null;
  return outcomePct / popPct;
}

export interface ShareBasis { outcomePct: number | null | undefined; popPct: number | null | undefined }

/**
 * Relative rate index from shares: (focus outcome share / focus population share) / (reference outcome share / reference
 * population share). It removes the size of each group, which a plain ratio of two outcome shares does not.
 */
export function relativeRepresentationIndex(focus: ShareBasis, reference: ShareBasis): number | null {
  const f = representationIndex(focus.outcomePct, focus.popPct);
  const r = representationIndex(reference.outcomePct, reference.popPct);
  if (f == null || r == null || r <= 0) return null;
  return f / r;
}

/**
 * Jail rate ratio from average daily jail POPULATION counts (Vera Incarceration Trends) and population shares:
 * (focusCount / referenceCount) / (focusPopPct / referencePopPct). An estimate: the denominators are all-ages
 * population shares, not the 15-64 population Vera uses. The raw counts themselves are never a ratio.
 */
export function estimateJailRateRatio(a: { focusCount: number | null; referenceCount: number | null; focusPopPct: number | null; referencePopPct: number | null }): { ratio: number } | null {
  const { focusCount, referenceCount, focusPopPct, referencePopPct } = a;
  const ok = (v: number | null) => v != null && Number.isFinite(v) && v > 0;
  if (!ok(focusCount) || !ok(referenceCount) || !ok(focusPopPct) || !ok(referencePopPct)) return null;
  return { ratio: (focusCount! / referenceCount!) / (focusPopPct! / referencePopPct!) };
}

// ─── number formatting ──────────────────────────────────────────────────────────

export function formatNumber(n: number, dp = 0): string {
  return Number(n).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

/** "-$31,766", never "$-31,766" */
export function formatDollars(n: number): string {
  const v = Math.round(Number(n));
  return `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US')}`;
}

/**
 * Format a value by its unit. Accepts the short units the tools use ('%', '/100K', '$', 'x') and the registry units
 * (percent_0_100, rate_per_100k, usd, count). A per-100K rate or a count is never given a percent sign.
 */
export function formatByUnit(value: number | null | undefined, unit: string, dp = 1): string {
  if (value == null || !Number.isFinite(value)) return 'N/A';
  switch (unit) {
    case '%': case 'percent': case 'percent_0_100': return `${formatNumber(value, dp)}%`;
    case '/100K': case 'rate_per_100k': case 'per_100k': return `${formatNumber(value, dp)} per 100,000`;
    case '$': case 'usd': return formatDollars(value);
    case 'x': return `${formatNumber(value, 2)}x`;
    case 'count': case 'persons': return formatNumber(value, 0);
    default: return formatNumber(value, dp);
  }
}

// ─── population shares ──────────────────────────────────────────────────────────

/**
 * Race groups (alone) and Hispanic origin overlap, and Multiracial / Other overlap the single-race groups, so a list of
 * "population share by race" can sum above 100%. Returns a basis note when it does, else null.
 */
export function overlapNote(sharesPct: Array<number | null | undefined>): string | null {
  const total = sharesPct.reduce<number>((s, v) => s + (typeof v === 'number' && Number.isFinite(v) ? v : 0), 0);
  if (total <= 100.5) return null;
  return 'Basis: these groups overlap (Hispanic origin is counted alongside race, and Two or more races and Other overlap the single-race groups), so the shares do not add to 100%. Do not add them together.';
}

// ─── geography ──────────────────────────────────────────────────────────────────

export interface GeographyScope {
  /** selected county or city name, null for Nebraska statewide */
  selectedName: string | null;
  /** labels of the inputs resolved from the selected county / city */
  local: string[];
  /** labels of the inputs the place has a series for but no published value (small group, suppressed, unreliable) */
  missing: string[];
  /** labels of the inputs that have no county or city series at all, so the statewide figure is shown */
  stateOnly: string[];
  /** vintage, source and race basis of the local figures, e.g. "ACS 2020–2024, U.S. Census Bureau, ... Race basis: ..." */
  localSource?: string;
}

/** how many names a note shows before "and N more" (the rest stay in the page, behind a disclosure) */
export const NOTE_LIST_CAP = 6;

/**
 * "A, B, C" and, past the cap, "A, B, C, D, E, F and 21 more" with the remaining names in an expandable <details> (Round 9, F2: the GW-2 note named 26 series).
 * The look lives in app/globals.css (.az-more, .az-more-summary), not in inline styles: a phone needs a 44 px tap target for the summary (Round 12, F2:
 * it measured 56 x 11 px with 10 px text), and an inline display / font-size would defeat the breakpoint rule.
 */
const list = (a: string[]): string => {
  if (a.length <= NOTE_LIST_CAP) return a.join(', ');
  const rest = a.slice(NOTE_LIST_CAP);
  return `${a.slice(0, NOTE_LIST_CAP).join(', ')} <details class="az-more"><summary class="az-more-summary">and ${rest.length} more</summary>${rest.join(', ')}</details>`;
};

/**
 * The sentence(s) naming where each figure of a card comes from. Each input is in exactly one group: the selected place, "not published
 * for" the place, or statewide because no county / city series exists. A statewide figure is never shown in place of a place's own value.
 */
export function geographyNote(s: GeographyScope): string {
  if (!s.selectedName) return 'Geography: Nebraska statewide.';
  const n = s.selectedName;
  if (s.local.length === 0 && s.missing.length === 0) {
    const why = s.stateOnly.length ? ` (no county or city series exists for: ${list(s.stateOnly)})` : '';
    return `Geography: Nebraska statewide. This tool has no ${n} data${why}, so the figures describe Nebraska, not ${n}.`;
  }
  const parts: string[] = [];
  if (s.local.length) {
    const all = s.missing.length === 0 && s.stateOnly.length === 0;
    parts.push(`Geography: ${n} (local estimates)${all ? '' : ` for: ${list(s.local)}`}.`);
  } else {
    parts.push(`Geography: ${n}.`);
  }
  if (s.missing.length) parts.push(`Not published for ${n}: ${list(s.missing)} (the place has this series, but no published value for this group).`);
  if (s.stateOnly.length) parts.push(`Nebraska statewide (no county or city series exists for these inputs): ${list(s.stateOnly)}.`);
  if (s.local.length && s.localSource) parts.push(`Source of the ${n} figures: ${s.localSource}.`);
  return parts.join(' ');
}

// ─── vintage labels, suppressed zeros, table cells (live re-test #4, R4-3 / R4-4 / R4-6 / R4-7) ──────────

/** The years covered by the ACS 5-year series the atlas loads as `acs5_2024.*` ("2024" is the release name, not the estimate's year). */
export const ACS_VINTAGE = 'ACS 2020–2024';

/** The ACS 5-year series loaded as `acs5_2024.*`: its figures are the 2020–2024 estimates. (State-level `acs_*` rows carry their own vintage.) */
export function isCurrentAcsSeries(id: string): boolean {
  return /^acs5_2024\./.test(id);
}

/**
 * Reader label of an indicator: the picker data names the ACS series "(ACS 2024)" (the release) or "(ACS)"; every card, chart
 * and source line says "ACS 2020–2024" (the years the 5-year estimate covers), so the same series has one name everywhere.
 */
export function currentVintageLabel(id: string, label: string): string {
  if (!isCurrentAcsSeries(id)) return label;
  return label.replace(/\(ACS(?: 2024)?\)/, `(${ACS_VINTAGE})`).replace(/\(ACS 2024, /, `(${ACS_VINTAGE}, `);
}

/**
 * A share / rate for one race group that is stored as exactly 0 is not a measurement: the poverty, coverage, attainment,
 * proficiency and similar rates below are never 0 for a group the source publishes (NSCAS Math AIAN = 0 beside ELA 22.7%;
 * Howard County Multiracial poverty = 0 with a handful of respondents). The source does not flag these as suppressed, so the
 * atlas treats them as "not published" instead of printing "0.0%". Series where 0 is a real value (counts, stops, firms,
 * transit commuting, eviction filings, mortgage denial) are not listed.
 */
const ZERO_IS_NOT_PUBLISHED = /(nscas|naep|graduat|poverty|uninsured|unemploy|homeownership|broadband|bachelor|high_school|median_household_income|median_home_value|median_age)/i;
export function isImplausibleZero(indicatorId: string, value: number | null | undefined): boolean {
  return value === 0 && ZERO_IS_NOT_PUBLISHED.test(indicatorId);
}

/**
 * Series the atlas does not print as figures. DEM004 (foreign-born rate) and DEM002 (population growth 2010-2020) are suppressed in
 * indicator_registry.json ("Under review ... Suppressed (data_quality_review) until re-derived": DEM004 is about 0.50 for every group);
 * DEM005 (linguistic isolation) was never value-checked. The Demographics needs statement (DM-5) says the per-group foreign-born and
 * linguistic-isolation figures are not available, so no table may print them either (live re-test A7: "Foreign-Born Rate by Race 0.4").
 */
export const UNVERIFIED_INDICATOR_IDS: ReadonlySet<string> = new Set(['DEM002', 'DEM004', 'DEM005']);

/** Series stored as a 0-1 proportion (DEM001, population share by race): a table shows them in percent. */
export const PROPORTION_INDICATOR_IDS: ReadonlySet<string> = new Set(['DEM001']);

/** What a missing value reads in a table cell (never "?"). */
export const NOT_PUBLISHED_CELL = 'n/a';

/** A table cell value: "$48,119", "26.6", or "n/a" when missing, suppressed or an implausible zero. */
export function tableCellText(indicatorId: string, value: number | null | undefined, unit: '$' | '%' | '' = ''): string {
  if (value == null || !Number.isFinite(value) || isImplausibleZero(indicatorId, value)) return NOT_PUBLISHED_CELL;
  if (unit === '$') return formatDollars(value);
  // a count (a population, a number of firms) is a whole number: thousands separators, no decimal
  if (Number.isInteger(value) && Math.abs(value) >= 1000) return formatNumber(value, 0);
  return formatNumber(value, 1);
}

// ─── parity score ───────────────────────────────────────────────────────────────

/**
 * The REI-NE parity rule for ONE indicator (scripts/data-quality/rei-method.mjs steps 3-4, lib/rei-tier.ts): `ratio` = the focus group's value / the
 * comparison group's value. perf = ratio for a higher-is-better indicator, 1 / ratio for a lower-is-better one; parity = 100 x min(1, perf).
 * 100 = at parity with, or better than, the comparison group; 50 = the group fares twice as badly. Null when the ratio is missing or not positive and finite.
 */
export function parityScore(ratio: number | null | undefined, higherIsBetter: boolean): number | null {
  if (ratio == null || !Number.isFinite(ratio) || ratio <= 0) return null;
  const perf = higherIsBetter ? ratio : 1 / ratio;
  return 100 * Math.min(1, perf);
}

/**
 * A traffic-stop disparity figure from analyze_supplemental_data.json: a number (0.91) or a published range ("0.91-0.96" or "0.91–0.96").
 * Returns { min, max } (equal for a single number) or null when it cannot be read; never invents a point value for a range.
 */
export function parseDisparityRange(v: number | string | null | undefined): { min: number; max: number } | null {
  if (typeof v === 'number') return Number.isFinite(v) ? { min: v, max: v } : null;
  if (typeof v !== 'string') return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:[-\u2013\u2014]\s*(\d+(?:\.\d+)?))?\s*$/.exec(v);
  if (!m) return null;
  const a = Number(m[1]); const b = m[2] != null ? Number(m[2]) : a;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

/**
 * Wording for a residential dissimilarity index (0-100), derived from the value, never typed: the Massey and Denton convention is above 60 high, 30 to 60 moderate,
 * below 30 low. Returns null for a missing or out-of-range value.
 */
export function dissimilarityBand(index: number | null | undefined): 'high' | 'moderate' | 'low' | null {
  if (index == null || !Number.isFinite(index) || index < 0 || index > 100) return null;
  return index > 60 ? 'high' : index >= 30 ? 'moderate' : 'low';
}

/** a figure the atlas cannot trace to the Census or another API-served source, printed with this tag wherever it appears */
export const NOT_VERIFIED_TAG = 'not independently verified';

/** a year range in a data string ("ACS 2020-2024", "2019-2023") printed with an en dash, the way every other range on the site is */
export function rangeDash(text: string): string {
  return text.replace(/(?<![\w-])(\d{4})-(\d{2,4})(?![\w-])/g, "$1\u2013$2");
}
