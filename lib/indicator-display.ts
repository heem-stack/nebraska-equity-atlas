/**
 * Shared helpers for showing indicator labels in full (R1) and for showing the same indicator
 * once with its years / vintages grouped inside (R2).
 *
 * R1  never `slice(0, n) + '…'`, never CSS text-overflow / line-clamp / nowrap on a label: use
 *     `fullLabel()` for the text and `WRAP_LABEL_STYLE` (or the `.label-wrap` class in globals.css)
 *     for the box.
 * R2  `groupIndicatorVariants()` collapses "Uninsured Rate (ACS 2024)", "Uninsured Rate (SAHIE)",
 *     "Uninsured Rate (SAHIE 2024)" ... into one group with variants (latest year first); the UI
 *     shows one row / option and a year chip or "Year / source" selector for the variants.
 */
import type { CSSProperties } from 'react';

/** Inline style for any box that holds an indicator label: wraps, never clips. */
export const WRAP_LABEL_STYLE: CSSProperties = {
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
  minWidth: 0,
};

/**
 * A reader-facing label in full. Raw ids ("health.sahie_uninsured_allrace", "some_raw_label")
 * become spaced text; a proper label is returned unchanged. Never shortened.
 */
export function fullLabel(label: string | null | undefined, fallbackId?: string): string {
  const raw = (label ?? '').trim() || (fallbackId ?? '').trim();
  if (!raw) return '';
  let t = raw;
  const looksLikeId = /^[a-z0-9]+(\.[a-z0-9_]+)+$/i.test(t);
  if (looksLikeId) t = t.replace(/\./g, ' ');
  if (t.includes('_')) t = t.replace(/_+/g, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  if (looksLikeId || t !== raw) t = t.charAt(0).toUpperCase() + t.slice(1);
  return t;
}

export interface SplitLabel {
  /** the label without its trailing "(source / year)" qualifier */
  base: string;
  /** the text of the trailing parenthesis ("ACS 2024", "SAHIE, Region 7"), or null */
  qualifier: string | null;
  /** the 4-digit year found in the qualifier, or null */
  year: number | null;
}

/**
 * Split "Uninsured Rate (ACS 2024)" into base "Uninsured Rate", qualifier "ACS 2024", year 2024.
 * Also handles "Uninsured Rate — SAHIE 2024 (%)" (dash qualifier, trailing unit parenthesis dropped).
 */
export function splitVintage(label: string): SplitLabel {
  const t = label.trim().replace(/\s*\((?:%|\$|count|#|per [^()]*)\)\s*$/i, '').trim();
  let base = t;
  let qualifier: string | null = null;
  const paren = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(t);
  if (paren && paren[1].trim()) {
    base = paren[1].trim();
    qualifier = paren[2].trim();
  } else {
    const dash = /^(.+?)\s+[\u2014\u2013]\s+(.+)$/.exec(t);
    if (dash) {
      base = dash[1].trim();
      qualifier = dash[2].trim();
    }
  }
  if (qualifier == null) return { base, qualifier: null, year: null };
  // a range ("ACS 2020–2024") is dated by the year it ends
  const years = qualifier.match(/\b(?:19|20)\d{2}\b/g);
  return { base, qualifier, year: years ? Number(years[years.length - 1]) : null };
}

export interface IndicatorVariant<T = unknown> {
  id: string;
  /** the full original label (with its qualifier) */
  label: string;
  /** short text for a chip / option: "ACS 2024", "SAHIE, Region 7", "Standard" */
  qualifier: string;
  year: number | null;
  item: T;
}

export interface IndicatorGroup<T = unknown> {
  /** lower-case base label, unique per group */
  key: string;
  /** the label to show: the base label when the group has several variants, the full original label otherwise */
  label: string;
  variants: IndicatorVariant<T>[];
  /** id of the variant to select first: the latest year, else the first listed */
  defaultId: string;
}

/**
 * Group list items whose labels differ only by a trailing source / year qualifier.
 * Order of the groups follows the first appearance in `items`; variants are sorted latest year first.
 */
export function groupIndicatorVariants<T extends { id: string; label: string }>(items: T[]): IndicatorGroup<T>[] {
  const order: string[] = [];
  const map = new Map<string, { base: string; list: { item: T; s: SplitLabel; idx: number }[] }>();
  items.forEach((item, idx) => {
    const s = splitVintage(fullLabel(item.label, item.id));
    const key = s.base.toLowerCase().replace(/\s+rate$/, '');
    let g = map.get(key);
    if (!g) {
      g = { base: s.base, list: [] };
      map.set(key, g);
      order.push(key);
    }
    g.list.push({ item, s, idx });
  });
  return order.map((key) => {
    const g = map.get(key)!;
    const sorted = [...g.list].sort((a, b) => (b.s.year ?? -1) - (a.s.year ?? -1) || a.idx - b.idx);
    const variants: IndicatorVariant<T>[] = sorted.map(({ item, s }) => ({
      id: item.id,
      label: fullLabel(item.label, item.id),
      qualifier: s.qualifier ?? 'Standard',
      year: s.year,
      item,
    }));
    const shortestBase = g.list.map((x) => x.s.base).reduce((a, b) => (b.length < a.length ? b : a));
    const label = variants.length === 1 ? variants[0].label : shortestBase;
    return { key, label, variants, defaultId: variants[0].id };
  });
}

/** Group that holds a variant id, or undefined. */
export function findGroup<T>(groups: IndicatorGroup<T>[], id: string): IndicatorGroup<T> | undefined {
  return groups.find((g) => g.variants.some((v) => v.id === id));
}

// Clean reader titles for the 20 HP2030 / benchmark keys the Community Needs Assessment lists. The
// keys are raw ids ("economics.acs_ne_poverty_rate_black_vs_white_2023"); the page must never show them.
const HP2030_LABELS: Record<string, string> = {
  'economics.acs_ne_poverty_rate_black_vs_white_2023': 'Poverty rate',
  'health.acs_ne_uninsured_black_vs_white_nh_2023': 'Uninsured rate',
  'health.life_expectancy_tract_min': 'Life expectancy at birth in the lowest census tract',
  'education.nde_ne_graduation_rate_state_2024_2025': 'High school graduation rate',
  'infrastructure.acs_ne_broadband_subscription_2023': 'Households with a broadband subscription',
  'health.usda_lila_black_share': 'Black residents in low-income, low-food-access areas',
  'economics.homeownership_2023': 'Homeownership rate',
  'economics.median_household_income_2023': 'Median household income',
  'education.acs_ne_bachelors_or_higher_black_vs_white_nh_2023': "Adults 25+ with a bachelor's degree or higher",
  'education.acs_ne_less_than_hs_black_vs_white_nh_2023': 'Adults without a high school diploma',
  'workforce.acs_ne_unemp_by_education_2023': 'Unemployment rate by education level',
  'economics.acs_ne_rent_cost_burden_30plus_2023': 'Renter households paying 30% or more of income on housing',
  'economics.acs_ne_owner_cost_burden_30plus_with_mortgage_2023': 'Owner households with a mortgage paying 30% or more of income on housing',
  'economics.hmda_ne_2023_denial_rate_black_vs_white': 'Mortgage denial rate',
  'economics.evictionlab_ne_filing_rate': 'Eviction filing rate',
  'health.hud_pit_ne_black_homelessness_rate': 'Homelessness rate (point-in-time count)',
  'social_justice.vera_ne_jail_population_black_vs_white': 'Jail population disparity ratio',
  'civic.voter_registration': 'Voter registration rate',
  'civic.voter_turnout': 'Voter turnout',
  'economics.acs_ne_median_home_value_black_vs_white_2023': 'Median home value',
};

/** Clean title for a known HP2030 benchmark key, or null when the key is not in the curated list. */
export function cleanHp2030Label(key: string): string | null {
  return HP2030_LABELS[key] ?? null;
}

/** Escape text for use inside generated HTML strings (the analyze tools build result tables as HTML). */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** `<td>` holding a full indicator label that wraps (no max-width, no ellipsis) for generated HTML tables. */
export function labelCellHtml(label: string | null | undefined, fallbackId?: string): string {
  return `<td style="font-size:11px;padding-right:8px;white-space:normal;overflow-wrap:anywhere;min-width:96px">${escapeHtml(fullLabel(label, fallbackId))}</td>`;
}

const keyWords = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(19|20)\d{2}\b/g, ' ').replace(/\s+/g, ' ').trim();

/** True when a label is only the indicator key's last segment, title-cased (e.g. "Acs Ne Poverty Rate Black Vs White"). */
export function isKeyDerivedLabel(label: string, key: string): boolean {
  const tail = key.split('.').pop() ?? key;
  return keyWords(label) === keyWords(tail);
}

/**
 * Group rows that are the same indicator (different year / source), rank the indicators by their
 * strongest variant and keep the top `maxGroups` INDICATORS (not rows). Pass `rows` already sorted
 * by the order you want inside a group (ties in year keep that order).
 */
export function groupRankedRows<T extends { id: string; label: string }>(
  rows: T[],
  magnitude: (row: T) => number,
  maxGroups: number,
): IndicatorGroup<T>[] {
  const best = (g: IndicatorGroup<T>) => Math.max(...g.variants.map((v) => magnitude(v.item)));
  return groupIndicatorVariants(rows)
    .map((g, i) => ({ g, i, b: best(g) }))
    .sort((a, b) => b.b - a.b || a.i - b.i)
    .slice(0, maxGroups)
    .map((x) => x.g);
}

/**
 * HTML table rows for grouped indicators: an indicator with one variant is one row; an indicator with
 * several years / sources is ONE heading row followed by one compact row per year / source. Labels
 * wrap, nothing is cut.
 */
export function groupedRowsHtml<T extends { id: string; label: string }>(
  groups: IndicatorGroup<T>[],
  valueColumns: number,
  cells: (item: T) => string,
): string {
  const cell = 'font-size:11px;padding-right:8px;white-space:normal;overflow-wrap:anywhere;min-width:96px';
  return groups
    .map((g) => {
      if (g.variants.length === 1) {
        const v = g.variants[0];
        return `<tr>${labelCellHtml(v.label, v.id)}${cells(v.item)}</tr>`;
      }
      const head = `<tr class="az-group-row"><td colspan="${valueColumns + 1}" style="${cell};font-weight:700;background:#f8f9fa">${escapeHtml(g.label)}</td></tr>`;
      const kids = g.variants
        .map((v) => `<tr><td style="${cell};padding-left:16px">${escapeHtml(v.qualifier)}</td>${cells(v.item)}</tr>`)
        .join('');
      return head + kids;
    })
    .join('');
}
