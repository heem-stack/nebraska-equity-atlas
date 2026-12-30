/**
 * grant-builder-gaps.ts -- the pure logic behind the grant builder's "Top Equity Gaps" (components/grant-builder-client.tsx).
 *
 *  - dedupeGapsByConcept: an indicator is listed once, with the local and then the most recent vintage (UI-01 / DUP);
 *  - deriveRaceKeys: which selected group is the target and which the reference, whatever order the boxes were ticked;
 *  - describeGap / rankGaps / strongestWorseOffGap: the ratio's direction ("lower is better") and who fares worse (UI-02 / RATIO),
 *    from lib/indicator-directions (hand list first, then lib/indicator-directions.generated);
 *  - citationFor / formatGapLine: source, vintage and race basis for every figure that leaves the page;
 *  - buildShardGaps: gaps for ANY geography level from one geo shard (lib/geo-shard.ts) + the indicator registry, so state, county,
 *    city, ZIP and tract all use the same ~1,000 published indicators instead of a hand-kept list of legacy files.
 *
 * Additive: nothing here changes a shared lib. The component owns fetching and UI; this file owns the rules.
 */
import { getIndicatorDirection, type IndicatorDirection } from './indicator-directions';
import { canonicalUnit, publishedValue, safeRateRatio } from './data-guards';
import { RACE_BASIS_CAPTION, humanizeIndicatorId, type IndicatorMeta, type RaceBasis, type Registry } from './indicator-registry';
import { cellIsDerivable, classifyGapCell, gapReliability, isGapRatioUsable, reliabilityClause } from './grant-builder-reliability';
import type { ReliabilityResult, ReliabilityStatus } from './reliability';
import { PEOPLE_OF_COLOR_COMPOSITE_LABEL, TWO_OR_MORE_RACES_LABEL } from './race-label-constants';
import { dropCoveredSuperseded } from './superseded-cells';

/** gaps from data older than this are not used: a 2012 business-revenue ratio must not outrank 2024 data in a current needs statement */
export const MIN_GAP_YEAR = 2015;

export type GapScope = 'tract' | 'zip' | 'city' | 'county' | 'statewide';

export interface GapBase {
  indicator_id: string;
  label: string;
  domain: string;
  /** value for the target group (the field name is historical: it is whichever group the user selected) */
  black: number;
  /** value for the reference group */
  white: number;
  rate_ratio: number;
  unit: string;
  vintage?: string;
  scope?: GapScope;
  /** reader-facing source name when the producer knows it */
  source?: string;
  /** the registry id the figure came from when indicator_id is a legacy alias */
  registry_id?: string;
  /** registry direction when known (otherwise lib/indicator-directions decides) */
  direction?: IndicatorDirection;
  /** worst reliability status of the gap's two cells (lib/reliability.ts); undefined for a legacy gap that carries none */
  reliability?: ReliabilityStatus;
}

// ─── race roles ─────────────────────────────────────────────────────────────────

export const REFERENCE_RACE_LABEL = 'Nebraska State Average';
export const REFERENCE_RACE_KEY = 'ne_state_avg';

/** the Target Population checkbox label -> the data key used in every source */
export const RACE_LABEL_TO_KEY: Record<string, string> = {
  'Nebraska State Average': REFERENCE_RACE_KEY,
  White: 'white',
  'Black/African American': 'black',
  'Hispanic/Latino': 'hispanic',
  Asian: 'asian',
  'American Indian/Alaska Native': 'aian',
  'Native Hawaiian/Pacific Islander': 'nhpi',
  // legacy spellings stay readable (saved selections); the names below are the ones shown (the later entry wins in RACE_KEY_TO_LABEL)
  Multiracial: 'multiracial',
  'People of Color': 'people_of_color',
  [TWO_OR_MORE_RACES_LABEL]: 'multiracial',
  [PEOPLE_OF_COLOR_COMPOSITE_LABEL]: 'people_of_color',
  Other: 'other',
};

export const RACE_KEY_TO_LABEL: Record<string, string> = Object.fromEntries(
  Object.entries(RACE_LABEL_TO_KEY).map(([label, key]) => [key, label]),
);

/**
 * Target (primaryRaceKey) and reference (comparisonRaceKey) for the ratio "target / reference".
 * The Nebraska State Average is always the reference when it is ticked: the page ticks it by default, so a user who adds
 * "Black/African American" afterwards used to get the State Average as the target (a ratio that read as the State Average
 * faring worse than Black residents). Two specific groups keep their order; one specific group is compared with the State Average.
 * comparisonRaceKey null = nothing to compare (nothing ticked, or only the State Average).
 */
export function deriveRaceKeys(selected: readonly string[]): { primaryRaceKey: string | null; comparisonRaceKey: string | null } {
  // the overlapping composite ('People of color') can be ticked, but it is never the target or the reference of a ratio: it overlaps the
  // other groups and its definition is source-specific, so it is shown with its own value (lib/grant-builder-race-year.ts) and nothing else
  selected = selected.filter((r) => RACE_LABEL_TO_KEY[r] !== 'people_of_color');
  if (selected.length === 0) return { primaryRaceKey: null, comparisonRaceKey: null };
  const key = (label: string): string | null => RACE_LABEL_TO_KEY[label] ?? null;
  const others = selected.filter((r) => r !== REFERENCE_RACE_LABEL);
  if (selected.includes(REFERENCE_RACE_LABEL)) {
    if (others.length === 0) return { primaryRaceKey: REFERENCE_RACE_KEY, comparisonRaceKey: null };
    return { primaryRaceKey: key(others[0]), comparisonRaceKey: REFERENCE_RACE_KEY };
  }
  return { primaryRaceKey: key(selected[0]), comparisonRaceKey: selected.length > 1 ? key(selected[1]) : REFERENCE_RACE_KEY };
}

/** true when the overlapping composite ('People of color') is among the ticked groups */
export function compositeSelected(selected: readonly string[]): boolean {
  return selected.some((r) => RACE_LABEL_TO_KEY[r] === 'people_of_color');
}

/**
 * The ticked groups that deriveRaceKeys() does not use as the target or the reference of the ranked ratios (only two groups are
 * compared in a ratio: ticking a third used to change nothing and say nothing). They are still carried, in full, by the race-by-race
 * tables (lib/grant-builder-race-year.ts); the page and the Word file say so.
 */
export function unusedRaceSelections(selected: readonly string[]): string[] {
  const { primaryRaceKey, comparisonRaceKey } = deriveRaceKeys(selected);
  const used = new Set([primaryRaceKey, comparisonRaceKey]);
  return selected.filter((label) => {
    const key = RACE_LABEL_TO_KEY[label];
    return key != null && !used.has(key);
  });
}

// ─── de-duplication ─────────────────────────────────────────────────────────────

/** the latest four-digit year in a vintage label ("ACS 2020–2024" -> 2024); 0 when there is none */
export function vintageYear(v: string | number | null | undefined): number {
  const m = String(v ?? '').match(/(?:19|20)\d{2}/g);
  return m ? Math.max(...m.map(Number)) : 0;
}

// source and year tags in a label's parentheses name the data set, not a different indicator
const SOURCE_TAG = /\(\s*(?:epi|chronic disease survey|sahie|acs[^)]*|bls|nde|ndhhs|hmda|nscas|aecf|cdc|brfss|qwi|(?:19|20)\d{2}[^)]*)\s*\)/gi;

/** key two labels share when they are the same indicator: case, punctuation and source/year tags ignored */
export function conceptKey(label: string): string {
  return label.replace(SOURCE_TAG, ' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const SCOPE_RANK: Record<GapScope, number> = { tract: 5, zip: 4, city: 3, county: 2, statewide: 1 };

/** the figure itself: two ids that publish the same two values, unit, vintage year and scope are one measurement */
function figureKey(g: GapBase): string {
  const r = (n: number) => (Number.isFinite(n) ? n.toFixed(4) : 'x');
  return `${g.scope ?? ''}|${g.unit}|${vintageYear(g.vintage)}|${r(g.black)}|${r(g.white)}`;
}

/** one entry per key: the more local figure wins, then the most recent vintage, then the first; survivors keep their input order */
function collapseBy<T extends GapBase>(gaps: readonly T[], keyOf: (g: T) => string): T[] {
  const best = new Map<string, { gap: T; index: number }>();
  gaps.forEach((gap, index) => {
    const key = keyOf(gap);
    const cur = best.get(key);
    if (!cur) { best.set(key, { gap, index }); return; }
    const rank = (g: T) => (g.scope ? SCOPE_RANK[g.scope] : 0);
    const a = rank(gap), b = rank(cur.gap);
    const win = a !== b ? a > b : vintageYear(gap.vintage) > vintageYear(cur.gap.vintage);
    if (win) best.set(key, { gap, index });
  });
  return [...best.values()].sort((x, y) => x.index - y.index).map((e) => e.gap);
}

/**
 * One entry per indicator concept (the same label once, whatever the source or vintage) and per figure (two registry ids that
 * publish identical values are one measurement). The more local figure wins (a ZIP figure beats a statewide one), then the most
 * recent vintage, then the first in the list. Survivors keep the order they had in the input.
 */
export function dedupeGapsByConcept<T extends GapBase>(gaps: readonly T[]): T[] {
  return collapseBy(collapseBy(gaps, (g) => conceptKey(g.label)), figureKey);
}

/** every unique gap, worse-off groups first: the list the narrative reads (the page shows only its first MAX_TOP_GAPS) */
export function rankedUniqueGaps<T extends GapBase>(gaps: readonly T[]): T[] {
  return rankGaps(dedupeGapsByConcept(gaps));
}

/** local figures, plus fallback ones only for the domains the local list has none for */
export function fillMissingDomains<T extends GapBase>(local: readonly T[], fallback: readonly T[], domainOf: (raw: string) => string): T[] {
  const covered = new Set(local.map((g) => domainOf(g.domain)));
  return [...local, ...fallback.filter((g) => !covered.has(domainOf(g.domain)))];
}

// ─── typed place and tract names ────────────────────────────────────────────────

export interface NamedGeo { geography_id: string; name: string }

/** "Omaha", "Omaha, NE", "City of Omaha" -> the place; a prefix resolves only when exactly one place starts with it */
export function resolvePlaceName<T extends NamedGeo>(places: readonly T[], input: string): T | undefined {
  const trimmed = input.trim();
  const simplify = (x: string) => x.toLowerCase().replace(/,?\s*ne$/i, '').replace(/^city of\s+/i, '').trim();
  const lc = simplify(trimmed);
  if (!lc) return undefined;
  const exact = places.find((pl) => pl.geography_id === trimmed) ?? places.find((pl) => simplify(pl.name) === lc);
  if (exact) return exact;
  if (lc.length < 2) return undefined;
  const prefixed = places.filter((pl) => simplify(pl.name).startsWith(lc));
  return prefixed.length === 1 ? prefixed[0] : undefined;
}

/** an 11-digit GEOID, or a name fragment that matches exactly one tract ("Douglas" matches many: the user must be more specific) */
export function resolveTractInput<T extends NamedGeo>(tracts: readonly T[], input: string): T | undefined {
  const trimmed = input.trim();
  if (!trimmed) return undefined;
  const byId = tracts.find((t) => t.geography_id === trimmed);
  if (byId) return byId;
  if (/^\d+$/.test(trimmed) || trimmed.length < 3) return undefined;
  const lc = trimmed.toLowerCase();
  const named = tracts.filter((t) => t.name.toLowerCase().includes(lc));
  return named.length === 1 ? named[0] : undefined;
}

// ─── homeownership clause of the HUD narrative ──────────────────────────────────

export interface HomeownershipRow { indicator_id: string; race_group: string; year: number; value: number | null; registry_id?: string }

/**
 * "{homeownershipClause}" of the HUD narrative: White homeownership minus the target group's, in the most recent year both are
 * published at this geography (years are never mixed), as a sentence followed by its own source, vintage and race-basis sentences.
 */
export function homeownershipGapFigure(
  rows: readonly HomeownershipRow[],
  targetKey: string,
  registry?: Pick<Registry, 'get' | 'raceBasis'> | null,
): { kind: 'gap' | 'none' | 'unavailable'; clause: string } {
  const own = rows.filter((r) => r.indicator_id === 'acs_homeownership_rate' && r.value != null);
  const years = [...new Set(own.filter((r) => r.race_group === targetKey).map((r) => r.year))].sort((x, y) => y - x);
  const label = RACE_KEY_TO_LABEL[targetKey] ?? targetKey;
  for (const y of years) {
    const target = own.find((r) => r.race_group === targetKey && r.year === y);
    const white = own.find((r) => r.race_group === 'white' && r.year === y);
    if (!target || !white) continue;
    const pts = (white.value as number) - (target.value as number);
    const c = citationFor(
      { indicator_id: 'acs_homeownership_rate', registry_id: target.registry_id, label: 'Homeownership rate', domain: 'housing', black: target.value as number, white: white.value as number, rate_ratio: 1, unit: 'percent_0_100', vintage: `ACS ${y - 4}–${y}` },
      registry,
    );
    const cite = `Source: ${c.source}. Vintage: ${c.vintage}. Race basis: ${c.raceBasis}.`;
    if (Number(pts.toFixed(1)) > 0) return { kind: 'gap', clause: `${label} homeownership trails White homeownership by ${pts.toFixed(1)} percentage points. ${cite}` };
    return { kind: 'none', clause: `${label} homeownership is not below White homeownership in the latest data. ${cite}` };
  }
  return { kind: 'unavailable', clause: 'Homeownership-gap data is not available at this geography (verify before use).' };
}

/**
 * The homeownership sentence from the homeownership gap already in the list (any geography level, the group's own target and reference),
 * with source, vintage and race basis; null when no homeownership gap is listed.
 */
export function homeownershipClauseFromGaps(
  gaps: readonly GapBase[],
  targetLabel: string,
  referenceLabel: string,
  registry?: Pick<Registry, 'get' | 'raceBasis'> | null,
): string | null {
  const g = gaps.find((x) => /^homeownership rate\b/i.test(x.label) && x.unit === 'percent_0_100');
  if (!g) return null;
  const c = citationFor(g, registry);
  const cite = `Source: ${cleanSource(c.source)}. Vintage: ${c.vintage}. Race basis: ${c.raceBasis}.`;
  const pts = g.white - g.black;
  // a gap that rounds to 0.0 is not a gap: never print "trails by 0.0 percentage points"
  const geo = gapGeographyText(g);
  return Number(pts.toFixed(1)) > 0
    ? `${targetLabel} homeownership trails ${referenceLabel} homeownership by ${pts.toFixed(1)} percentage points. ${geo} ${cite}`
    : `${targetLabel} homeownership is not below ${referenceLabel} homeownership in the latest data. ${geo} ${cite}`;
}

// ─── direction and plain-language reading ───────────────────────────────────────

export type GapVerdict = 'worse' | 'better' | 'about_equal' | 'unclassified';

export interface GapReading {
  direction: IndicatorDirection;
  directionLabel: 'Lower is better' | 'Higher is better' | 'Direction not classified';
  verdict: GapVerdict;
  /** "A rate is 2.19× the B rate. Lower is better, so A fares worse." */
  sentence: string;
}

/** ratios within 5% of parity are reported as "about the same" */
const PARITY_BAND = 0.05;

function noun(unit: string): string {
  return unit === 'usd' ? 'value' : 'rate';
}

export function describeGap(
  gap: Pick<GapBase, 'indicator_id' | 'rate_ratio'> & Partial<Pick<GapBase, 'unit' | 'direction'>>,
  targetLabel: string,
  referenceLabel: string,
): GapReading {
  const direction = gap.direction ?? getIndicatorDirection(gap.indicator_id);
  const directionLabel =
    direction === 'lower_better' ? 'Lower is better' : direction === 'higher_better' ? 'Higher is better' : 'Direction not classified';
  const rr = gap.rate_ratio;
  const n = noun(gap.unit ?? '');
  const lead = `${targetLabel} ${n} is ${rr.toFixed(2)}× the ${referenceLabel} ${n}.`;
  if (Math.abs(rr - 1) < PARITY_BAND) {
    return { direction, directionLabel, verdict: 'about_equal', sentence: `${lead} ${directionLabel === 'Direction not classified' ? 'The two groups are about the same.' : `${directionLabel}; the two groups are about the same.`}` };
  }
  if (direction === 'neutral') {
    return { direction, directionLabel, verdict: 'unclassified', sentence: `${lead} Direction not classified, so no judgment is made about which group fares better.` };
  }
  const higherRate = rr > 1;
  const targetWorse = direction === 'lower_better' ? higherRate : !higherRate;
  return {
    direction,
    directionLabel,
    verdict: targetWorse ? 'worse' : 'better',
    sentence: `${lead} ${directionLabel}, so ${targetLabel} fares ${targetWorse ? 'worse' : 'better'}.`,
  };
}

const magnitude = (r: number) => (r >= 1 ? r : 1 / r);

function verdictOf(g: GapBase): GapVerdict {
  return describeGap(g, '', '').verdict;
}

/** gaps where the group fares worse first, then unclassified or equal ones, then the ones where it fares better; largest ratio first within each */
export function rankGaps<T extends GapBase>(gaps: readonly T[]): T[] {
  const tier = (g: T) => { const v = verdictOf(g); return v === 'worse' ? 0 : v === 'better' ? 2 : 1; };
  // a modeled estimate (CDC PLACES, SAHIE) is ranked only among modeled values, never mixed with observed ones (reliability standard): after them
  const modeled = (g: T) => (g.reliability === 'modeled' ? 1 : 0);
  return [...gaps].sort((a, b) => modeled(a) - modeled(b) || tier(a) - tier(b) || magnitude(b.rate_ratio) - magnitude(a.rate_ratio));
}

/**
 * the gap with the largest ratio among those where the group fares worse; null when there is none (never taken from a gap where it
 * fares better).  limits the choice, e.g. to the grant program's own subject area.
 */
export function strongestWorseOffGap<T extends GapBase>(gaps: readonly T[], include?: (g: T) => boolean): T | null {
  let best: T | null = null;
  for (const g of gaps) {
    if (include && !include(g)) continue;
    if (verdictOf(g) !== 'worse') continue;
    if (!isGapRatioUsable(g.reliability)) continue; // only reliable / use_with_caution ratios can be the key figure (reliability standard)
    if (!best || magnitude(g.rate_ratio) > magnitude(best.rate_ratio)) best = g;
  }
  return best;
}

// ─── citations ──────────────────────────────────────────────────────────────────

/** reader wording of each race basis, short enough for a line of a Word table */
export const RACE_BASIS_SHORT: Record<RaceBasis, string> = {
  acs_iteration: 'White non-Hispanic; other groups are race alone, any ethnicity; Hispanic or Latino is any race (groups overlap)',
  nonhispanic_all: 'race groups are non-Hispanic; Hispanic or Latino is any race',
  alone_any_origin: 'race alone, any ethnicity (groups overlap)',
  mixed: 'varies by measure; see the indicator note',
  not_applicable: 'no race breakdown',
  unverified: 'being confirmed with the data provider',
};

/** the ACS 5-year state-level ids of canonical_extended_allrace.json are not in the registry; they are the Census B-table race iterations */
const ACS5_STATE_ID = /^acs5_20\d\d\./;

function sourceFromVintage(v: string | undefined): string | null {
  const s = v ?? '';
  if (/^ACS\b/i.test(s)) return 'U.S. Census Bureau, American Community Survey 5-Year Estimates';
  if (/SAHIE/i.test(s)) return 'U.S. Census Bureau, Small Area Health Insurance Estimates (SAHIE)';
  if (/^BLS\b/i.test(s)) return 'U.S. Bureau of Labor Statistics';
  if (/NDE|NSCAS/i.test(s)) return 'Nebraska Department of Education';
  if (/HMDA/i.test(s)) return 'Consumer Financial Protection Bureau, Home Mortgage Disclosure Act data';
  if (/NDHHS/i.test(s)) return 'Nebraska Department of Health and Human Services';
  if (/EPI/i.test(s)) return 'Economic Policy Institute';
  if (/AECF/i.test(s)) return 'Annie E. Casey Foundation, KIDS COUNT';
  return null;
}

/**
 * A source name for a reader: the registry keeps table codes and file notes in parentheses and after "table(s)"; a needs statement wants
 * the institution and series ("U.S. Census Bureau, American Community Survey 5-Year Estimates").
 */
// parenthetical notes that are table codes or file details, not part of the source's name
const FILE_NOTE = /\b(?:tables?|iterations?|school-level|geocodes?|denominators?)\b|race\/ethnicity|\+P\d|\b[A-Z]\d{5}[A-Z0-9-]*/i;

export function cleanSource(src: string): string {
  let out = src;
  let before: string;
  do {
    before = out;
    out = out.replace(/\s*\(([^()]*)\)/g, (m, inner: string) => (FILE_NOTE.test(inner) ? '' : m));
  } while (out !== before);
  out = out
    .replace(/\s+\/(?=[A-Za-z0-9_{])[A-Za-z0-9_{}/.-]*/g, '') // an API path such as " /arrest/state/NE/{offense_id}", never "Bureau / FFIEC"
    .replace(/,?\s+tables?(?:\(s\))?\s+[A-Z][0-9A-Za-z,\s/+-]*$/i, '')
    .replace(/5-year estimates/gi, '5-Year Estimates')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return out || src.trim();
}

export interface GapCitation {
  source: string;
  vintage: string;
  raceBasisCode: RaceBasis;
  /** short reader wording of the race basis */
  raceBasis: string;
}

export function citationFor(gap: GapBase, registry?: Pick<Registry, 'get' | 'raceBasis'> | null): GapCitation {
  const id = gap.registry_id ?? gap.indicator_id;
  const meta: IndicatorMeta | undefined = registry?.get(id);
  const source = cleanSource(gap.source ?? meta?.source ?? sourceFromVintage(gap.vintage) ?? 'Nebraska Equity Atlas');
  const vintage = gap.vintage ?? meta?.vintage ?? 'not stated';
  let code: RaceBasis = meta ? ((registry!.raceBasis(id).code) as RaceBasis) : 'unverified';
  if (code === 'unverified' && ACS5_STATE_ID.test(id)) code = 'acs_iteration';
  return { source, vintage, raceBasisCode: code, raceBasis: RACE_BASIS_SHORT[code] };
}

/** reader wording of a gap's geography scope: a statewide figure inside a ZIP or city statement must say so (stat-grant-cna) */
export const GAP_SCOPE_LABEL: Record<GapScope, string> = {
  tract: 'Census tract',
  zip: 'ZIP code',
  city: 'City',
  county: 'County',
  statewide: 'Nebraska (statewide)',
};

/**
 * "Geography: ..." for one figure. A gap with no scope came from a legacy file that only holds statewide values (home_stats.json),
 * so it is labelled Nebraska (statewide) rather than left unlabelled.
 */
export function gapGeographyText(gap: Pick<GapBase, 'scope'>, areaName?: string): string {
  const scope = gap.scope ?? 'statewide';
  if (scope === 'statewide') return 'Geography: Nebraska (statewide).';
  const name = areaName ? ` (${areaName})` : '';
  return `Geography: ${GAP_SCOPE_LABEL[scope]}${name}.`;
}

/** the one line a gap becomes in the Word document, the copy text and the Excel notes */
export function formatGapLine(
  gap: GapBase,
  position: number | null,
  targetLabel: string,
  referenceLabel: string,
  registry?: Pick<Registry, 'get' | 'raceBasis'> | null,
  areaName?: string,
): string {
  const c = citationFor(gap, registry);
  const r = describeGap(gap, targetLabel, referenceLabel);
  const end = (s: string) => (s.endsWith('.') ? s : `${s}.`);
  return `${position == null ? "" : `${position}. `}${gap.label} — ${r.sentence} ${gapGeographyText(gap, areaName)}${reliabilityClause(gap.reliability) ? ` ${reliabilityClause(gap.reliability)}` : ''} Source: ${end(c.source)} Vintage: ${end(c.vintage)} Race basis: ${end(c.raceBasis)}`;
}

/**
 * The "Key figure" sentence of a needs statement. When the figure is a Nebraska statewide value but the statement is about a smaller
 * service area, it says so in words: the template's "for {primaryRace} residents of {serviceArea}" must never be read as a local measurement.
 * serviceArea is the place the statement is about ('' / 'Nebraska' / 'Nebraska (Statewide)' = the state itself).
 */
export function formatKeyFigureLine(
  gap: GapBase,
  targetLabel: string,
  referenceLabel: string,
  registry: Pick<Registry, 'get' | 'raceBasis'> | null | undefined,
  serviceArea: string,
): string {
  const line = formatGapLine(gap, null, targetLabel, referenceLabel, registry, serviceArea || undefined);
  const stateWide = !serviceArea || /^nebraska\b/i.test(serviceArea.trim());
  if ((gap.scope ?? 'statewide') === 'statewide' && !stateWide) {
    return `${line} This is a Nebraska statewide figure, not a measurement of ${serviceArea}: the Atlas has no ${serviceArea}-level figure for this indicator.`;
  }
  return line;
}

/** distinct race-basis captions (full registry wording) for the gaps shown, for a footnote */
export function raceBasisFootnotes(gaps: readonly GapBase[], registry?: Pick<Registry, 'get' | 'raceBasis'> | null): { code: RaceBasis; caption: string }[] {
  const seen = new Set<RaceBasis>();
  for (const g of gaps) {
    const code = citationFor(g, registry).raceBasisCode;
    if (code !== 'not_applicable') seen.add(code);
  }
  return [...seen].map((code) => ({ code, caption: RACE_BASIS_CAPTION[code] }));
}

// ─── gaps from one geo shard ────────────────────────────────────────────────────

export interface ShardRowLike {
  indicator_id: string;
  race_group: string;
  value: number | string | null;
  year: number | string;
  unit?: string | null;
  moe?: number | string | null;
  suppressed?: unknown;
  suppression_reason?: string | null;
  measure?: string;
}

export interface BuildShardGapsArgs {
  /** decoded rows (lib/geo-shard.ts decodeShard) of the geography being built */
  rows: readonly ShardRowLike[];
  /** decoded rows of the Nebraska state shard: the source of the "Nebraska State Average" (its all-races row). Not needed when scope is statewide. */
  referenceRows?: readonly ShardRowLike[];
  /** ALL_DOMAINS keys the user ticked */
  domains: readonly string[];
  /** maps a registry/shard domain spelling to the ALL_DOMAINS key */
  domainOf: (raw: string) => string;
  primaryRaceKey: string | null;
  comparisonRaceKey: string | null;
  registry: Pick<Registry, 'get'>;
  scope: GapScope;
  /** the largest ratio shown, and (inverted) the smallest: a handful of people can swing a small-population rate (default 20) */
  maxRatio?: number;
  /** the oldest data year used (default MIN_GAP_YEAR) */
  minYear?: number;
}

type Cell = { value: number; moe: number | null; /** the row's own period label ("2024", "2019-2023") */ period: string; /** reliability of this cell (lib/reliability.ts) */ rel: ReliabilityResult };
/** race -> period label -> cell. Keyed by the period's OWN label, never its end year: "2016" and "2002-2016" are different measurements. */
interface IndicatorIndex { id: string; measure: string; byRace: Map<string, Map<string, Cell>> }

// ─── periods ────────────────────────────────────────────────────────────────────

/** the row's period label as published: "2024", "2019-2023", "2023-24" */
export function periodLabel(year: string | number | null | undefined): string {
  return String(year ?? '').trim();
}

/** end year of a period label (the same number vintageYear gives); 0 when there is none */
export function periodEndYear(period: string | number): number {
  return vintageYear(period);
}

/** first four-digit year in a period label; equals the end year for a single year, 0 when there is none */
export function periodStartYear(period: string | number): number {
  const m = String(period).match(/(?:19|20)\d{2}/);
  return m ? Number(m[0]) : 0;
}

/** number of calendar years a period spans (a single year = 1) */
export function periodSpan(period: string | number): number {
  const end = periodEndYear(period);
  const start = periodStartYear(period);
  return end && start ? end - start + 1 : 1;
}

/** latest end year first, then the shorter period, then label order: one deterministic order whatever the row order was */
export function comparePeriodsNewestFirst(a: string, b: string): number {
  return periodEndYear(b) - periodEndYear(a) || periodSpan(a) - periodSpan(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * Pairs the periods of two series of one indicator. The identical period label pairs first; a period with no identical partner pairs on
 * its end year only when exactly one period of each side ends that year ("2023" with "2019-2023"). Where a side holds several periods
 * that end the same year ("2016" and "2002-2016") and no identical label exists, nothing is paired: they are different measurements.
 * Returns [targetPeriod, referencePeriod] newest first.
 */
export function pairPeriods(target: ReadonlyMap<string, unknown>, reference: ReadonlyMap<string, unknown>): [string, string][] {
  const endCount = (m: ReadonlyMap<string, unknown>) => {
    const c = new Map<number, string[]>();
    for (const k of m.keys()) c.set(periodEndYear(k), [...(c.get(periodEndYear(k)) ?? []), k]);
    return c;
  };
  const tEnds = endCount(target);
  const rEnds = endCount(reference);
  const out: [string, string][] = [];
  for (const t of target.keys()) {
    if (reference.has(t)) { out.push([t, t]); continue; }
    const te = tEnds.get(periodEndYear(t)) ?? [];
    const re = rEnds.get(periodEndYear(t)) ?? [];
    if (te.length === 1 && re.length === 1 && !target.has(re[0]) && !reference.has(t)) out.push([t, re[0]]);
  }
  return out.sort((x, y) => comparePeriodsNewestFirst(x[0], y[0]));
}

const COMPARABLE_UNITS = new Set(['percent_0_100', 'proportion', 'usd', 'rate_per_100k', 'rate']);
const RATE_MEASURE_TYPES = new Set(['rate', 'share', 'median', 'mean', 'per_capita']);

// A superseded id is not excluded here: indexRows first drops the superseded series whose replacement carries every cell (lib/superseded-cells.ts);
// a series the replacement does not fully carry stays, so a published value is never lost to a thinner replacement.
function eligible(meta: IndicatorMeta | undefined): meta is IndicatorMeta {
  if (!meta) return false;
  if (meta.hidden || meta.composition || meta.comparableAcrossRaces !== true) return false;
  if (meta.measureType && !RATE_MEASURE_TYPES.has(meta.measureType)) return false;
  return COMPARABLE_UNITS.has(meta.unit);
}

function indexRows(allRows: readonly ShardRowLike[], registry: Pick<Registry, 'get'>, minYear: number, scope: GapScope): Map<string, IndicatorIndex> {
  const out = new Map<string, IndicatorIndex>();
  for (const r of dropCoveredSuperseded(allRows, registry)) {
    const measure = r.measure ?? '';
    const meta = registry.get(r.indicator_id, measure || undefined);
    if (!eligible(meta)) continue;
    const period = periodLabel(r.year);
    const year = periodEndYear(period);
    if (!year || year < minYear) continue;
    const v = publishedValue({ value: r.value, suppressed: r.suppressed as never, suppression_reason: r.suppression_reason, moe: r.moe as never, unit: meta.unit }, meta.unit);
    if (v == null) continue;
    const key = `${r.indicator_id}\u0000${measure}`;
    let e = out.get(key);
    if (!e) { e = { id: r.indicator_id, measure, byRace: new Map() }; out.set(key, e); }
    let years = e.byRace.get(r.race_group);
    if (!years) { years = new Map<string, Cell>(); e.byRace.set(r.race_group, years); }
    const moe = typeof r.moe === 'number' ? r.moe : r.moe != null && Number.isFinite(Number(r.moe)) ? Number(r.moe) : null;
    // classified lazily and once: classifyReliability costs milliseconds per cell, and only the cells of the two compared groups are ever read
    const cellInput = { value: v, moe, unit: meta.unit, source: meta.source, scope, race: r.race_group, year: period, suppressed: null, suppression_reason: null };
    let memo: ReliabilityResult | undefined;
    years.set(period, { value: v, moe, period, get rel() { return (memo ??= classifyGapCell(cellInput)); } });
  }
  // one id published under several measures that the registry labels alike (QWI earnings "by industry") cannot be told apart on
  // screen: printing one of them unnamed would state a figure for an industry the reader cannot see, so none is ranked here.
  // (They are NOT lost: lib/grant-builder-race-year.ts carries every one of them under "<label>: <measure>".)
  // Decided from every row of the geography, published or not, so the rule never depends on which cells happen to be published.
  const shared = measureLabelCollisions(allRows, registry);
  for (const key of [...out.keys()]) if (shared.has(key)) out.delete(key);
  return out;
}

/**
 * keys ("<id>\0<measure>") of the measures that share their label with another measure of the same indicator; computed over every row, published or not.
 * Rank-eligibility is per label (R-2): when an indicator has some measures that read alike and others that read differently (nea_housing_psh_occupancy),
 * only the alike ones are blocked; a measure with a label of its own is ranked under it.
 */
export function measureLabelCollisions(rows: readonly ShardRowLike[], registry: Pick<Registry, 'get'>): Set<string> {
  const byLabel = new Map<string, Map<string, Set<string>>>(); // id -> label -> measures
  for (const r of rows) {
    const measure = r.measure ?? '';
    const meta = registry.get(r.indicator_id, measure || undefined);
    if (!eligible(meta)) continue;
    const labels = byLabel.get(r.indicator_id) ?? byLabel.set(r.indicator_id, new Map()).get(r.indicator_id)!;
    const key = meta.label ?? '';
    (labels.get(key) ?? labels.set(key, new Set()).get(key)!).add(measure);
  }
  const out = new Set<string>();
  for (const [id, labels] of byLabel) {
    for (const measures of labels.values()) if (measures.size > 1) for (const m of measures) out.add(`${id}\u0000${m}`);
  }
  return out;
}

function shortSource(src: string): string | null {
  if (/SAHIE|Small Area Health Insurance/i.test(src)) return 'SAHIE';
  if (/Bureau of Labor Statistics/i.test(src)) return 'BLS';
  if (/Behavioral Risk/i.test(src)) return 'BRFSS';
  if (/Nebraska Department of Education|\bNDE\b/i.test(src)) return 'NDE';
  if (/HMDA|Home Mortgage/i.test(src)) return 'HMDA';
  if (/CDC|Centers for Disease/i.test(src)) return 'CDC';
  return null;
}

/**
 * Reader label of a period: "ACS 2020–2024" for the 5-year ACS row that ends 2024, "ACS 2024" for a 1-year series, "BLS 2024" or
 * "Data year 2024" for a single year and "Data years 2002–2016" for a range that is not an ACS window (never a 5-year window it is not).
 */
export function periodVintage(meta: Pick<IndicatorMeta, 'source'>, period: string | number): string {
  const label = periodLabel(period);
  const end = periodEndYear(label);
  const start = periodStartYear(label);
  const isRange = periodSpan(label) > 1;
  const src = meta.source ?? '';
  if (/American Community Survey|\bACS\b/i.test(src)) {
    if (/1-?year/i.test(src)) return `ACS ${end}`;
    return isRange ? `ACS ${start}–${end}` : `ACS ${end - 4}–${end}`;
  }
  const abbr = shortSource(src);
  if (isRange) return abbr ? `${abbr} ${start}–${end}` : `Data years ${start}–${end}`;
  return abbr ? `${abbr} ${end}` : `Data year ${end}`;
}

/**
 * Gaps (target / reference rate ratios) for one geography from its decoded shard rows and the indicator registry.
 * An indicator qualifies only when the registry says it is comparable across races, is not superseded and is not a count,
 * index or composition share. The ratio uses the most recent year in which both sides are published (years are never mixed),
 * and never a suppressed, unreliable (CV > 0.40) or zero-reference cell. "Nebraska State Average" is the state shard's all-races row of the same year.
 */
export function buildShardGaps(args: BuildShardGapsArgs): GapBase[] {
  const { primaryRaceKey, comparisonRaceKey } = args;
  if (primaryRaceKey == null || comparisonRaceKey == null) return [];
  const wanted = new Set(args.domains);
  const minYear = args.minYear ?? MIN_GAP_YEAR;
  const local = indexRows(args.rows, args.registry, minYear, args.scope);
  const ref = args.scope === 'statewide' ? local : args.referenceRows ? indexRows(args.referenceRows, args.registry, minYear, 'statewide') : new Map<string, IndicatorIndex>();
  const maxRatio = args.maxRatio ?? 20;

  const cells = (entryKey: string, race: string): Map<string, Cell> | undefined =>
    race === REFERENCE_RACE_KEY ? ref.get(entryKey)?.byRace.get('all') : local.get(entryKey)?.byRace.get(race);

  const out: GapBase[] = [];
  for (const [entryKey, entry] of local) {
    const meta = args.registry.get(entry.id, entry.measure || undefined)!;
    const domain = args.domainOf(meta.domain);
    if (!wanted.has(domain)) continue;
    const target = cells(entryKey, primaryRaceKey);
    const reference = cells(entryKey, comparisonRaceKey);
    if (!target || !reference) continue;
    // the newest period pair in which BOTH cells may enter a derived value (reliability standard: usagePolicy derived); a cell that is
    // unreliable, suppressed, has no residents, or has no margin of error below state level never enters a gap
    const refScope: GapScope = comparisonRaceKey === REFERENCE_RACE_KEY ? 'statewide' : args.scope;
    const pair = pairPeriods(target, reference).find(([tp, cp]) => cellIsDerivable(target.get(tp)!.rel, args.scope, primaryRaceKey) && cellIsDerivable(reference.get(cp)!.rel, refScope, comparisonRaceKey));
    if (!pair) continue;
    const t = target.get(pair[0])!, c = reference.get(pair[1])!;
    const unit = canonicalUnit(meta.unit) ?? meta.unit;
    const rr = safeRateRatio({ value: t.value, unit, moe: t.moe }, { value: c.value, unit, moe: c.moe }, { unit, meta });
    if (rr == null || rr <= 1 / maxRatio || rr >= maxRatio) continue;
    const scale = meta.unit === 'proportion' ? 100 : 1;
    const label = args.registry.get(entry.id, entry.measure || undefined)?.label ?? humanizeIndicatorId(entry.id);
    out.push({
      indicator_id: entry.id,
      registry_id: entry.id,
      label,
      domain,
      black: t.value * scale,
      white: c.value * scale,
      rate_ratio: rr,
      unit: meta.unit === 'proportion' ? 'percent_0_100' : meta.unit,
      vintage: periodVintage(meta, t.period),
      scope: args.scope,
      source: meta.source,
      direction: meta.direction === 'neutral' ? undefined : meta.direction,
      reliability: gapReliability(t.rel, c.rel),
    });
  }
  return out;
}

/**
 * The rate ratio of a legacy (home_stats.json / canonical file) gap pair: finite, both sides positive, and inside the same band the
 * shard path uses (1/maxRatio < ratio < maxRatio). The legacy loops used three different one-sided bounds (< 100, < 100, < 20), so a
 * 0.004 ratio or a 60x ratio from a handful of people was shown as a finding in one place and dropped in another.
 */
export function legacyGapRatio(target: number | null | undefined, reference: number | null | undefined, maxRatio = 20): number | null {
  if (target == null || reference == null || !Number.isFinite(target) || !Number.isFinite(reference)) return null;
  if (target <= 0 || reference <= 0) return null;
  const rr = target / reference;
  return rr > 1 / maxRatio && rr < maxRatio ? rr : null;
}
