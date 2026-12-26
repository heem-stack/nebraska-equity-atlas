/**
 * indicator-registry.ts -- typed accessor for public/data/indicator_registry.json, the single source of
 * indicator display metadata (see docs/data-standard.md section 5).
 *
 * The JSON is NOT imported here (it is ~330 KB; bundling it would put it on every page). Load it once with
 * `loadIndicatorRegistry()` (fetch + module cache) or hand an already-parsed object to `createRegistry()`.
 * Owner: data-integrity lead. Consumers (results-ux-review's lib/results-format.ts, analyze tools) read it
 * instead of guessing a unit from a column name; ids missing from the registry should fall back to their own
 * inference AND be reported by `npm run data:validate` (META_MISSING).
 */
import { fetchData } from './fetch-data';
import { readableOverrideLabel } from './readable-label';

export type RegistryUnit =
  | 'percent_0_100' | 'proportion' | 'usd' | 'rate_per_100k' | 'rate' | 'count' | 'percent_change'
  | 'index' | 'zscore' | 'quintile' | 'percentile' | 'ratio' | 'years';

export type RegistryKind = 'share' | 'rate' | 'count' | 'amount' | 'index' | 'score' | 'ratio' | 'duration';
export type RegistryDirection = 'higher_better' | 'lower_better' | 'neutral';

/** ethnicity basis of an indicator's race series (docs/data-standard.md section 3; classifier scripts/data-quality/race-basis.mjs) */
export type RaceBasis = 'acs_iteration' | 'nonhispanic_all' | 'alone_any_origin' | 'mixed' | 'not_applicable' | 'unverified';
/** reader-facing caption for each basis: show it under the race breakdown of every page that shows the id */
export const RACE_BASIS_CAPTION: Record<RaceBasis, string> = {
  acs_iteration: 'White is non-Hispanic. Black, Asian, American Indian/Alaska Native, Native Hawaiian/Pacific Islander, Other and Two or more races are race alone, any ethnicity, so they can include Hispanic residents. Hispanic or Latino is any race. Groups overlap and should not be added together.',
  nonhispanic_all: 'Race groups are non-Hispanic; Hispanic or Latino is any race.',
  alone_any_origin: 'Race groups include Hispanic residents. Hispanic or Latino is reported separately and overlaps the race groups, so groups should not be added together.',
  mixed: 'The race and ethnicity basis differs by measure; see the indicator note.',
  not_applicable: 'This indicator has no race breakdown.',
  unverified: 'The race and ethnicity basis of this indicator is being confirmed with the data provider.',
};

export interface IndicatorMeta {
  race_basis?: RaceBasis;
  /** true when the basis is backed by Census API concept strings or the source parameter list (evidence in race-basis-overrides.json) */
  race_basis_verified?: boolean;
  /** the source's own wording / evidence for race_basis */
  race_basis_note?: string;
  /** reader-facing title: sentence case, no table codes (single source: scripts/data-quality/labels.mjs via build-registry) */
  label: string;
  /** reader-facing unit text: percent | dollars | count | rate per 100,000 | ratio | index | years | ... */
  unitLabel?: string;
  /** the label as the source/provider wrote it, kept only when cleaning changed it */
  labelRaw?: string;
  domain: string;
  unit: RegistryUnit;
  decimals: number;
  kind: RegistryKind;
  direction: RegistryDirection;
  /** false for headcounts, indices, z-scores: never compute rate ratio / rate difference / PAR on these */
  comparableAcrossRaces: boolean;
  definition?: string;
  source?: string;
  vintage?: string;
  /** denominator text for unit 'rate', e.g. "per 1,000 females ages 15-19" */
  per?: string;
  signed?: boolean;
  /** 'source_total': the data ships a real all-race row; 'none': no total exists -> never synthesize an unweighted mean of group rates */
  baseline?: 'source_total' | 'none';
  composition?: boolean;
  /** values of a pooled rural/urban AREA (several counties summed), not of a place: never ranked or compared with counties and cities (NOT the same as `pooled`, which may be pooling over time) */
  pooled_area?: boolean;
  /** what precision the source publishes: moe | se | counts | exact_count | modeled | source_publishes_none (lib/reliability.ts normalizePrecisionBasis); absent = not yet stated. source_publishes_none is shown as "Source publishes no precision" (lib/cell-precision.ts) */
  precision_basis?: string;
  /** what kind of number this is; total|count|index|ratio|composition|gap are never ranked or compared across races */
  measureType?: 'rate' | 'share' | 'median' | 'mean' | 'per_capita' | 'total' | 'count' | 'index' | 'ratio' | 'composition' | 'gap' | 'descriptive';
  /** denominators / universe counts that must never be displayed */
  hidden?: boolean;
  /** this id carries the same cells as (or a subset of) the named id: lists show the named id; consumers skip this one (retirement protocol: registry first, file removed later) */
  supersededBy?: string;
  minDenominator?: number;
  measures?: Record<string, Partial<IndicatorMeta>>;
  reviewed?: boolean;
  review?: string[];
}

export interface IndicatorRegistry {
  schemaVersion: number;
  indicators: Record<string, IndicatorMeta>;
}

export interface Registry {
  /** merged meta for (indicator, measure): measure override wins; undefined when the id is not registered */
  get(indicatorId: string, measure?: string): IndicatorMeta | undefined;
  /** THE reader label for an indicator (use this everywhere a title is shown); unregistered ids fall back to a humanised id, never the raw id */
  label(indicatorId: string, measure?: string): string;
  /** reader-facing unit text, e.g. 'percent', 'dollars', 'rate per 100,000' */
  unitLabel(indicatorId: string, measure?: string): string;
  /** ethnicity basis code, caption and the source note for an indicator (unregistered ids: unverified) */
  raceBasis(indicatorId: string): { code: RaceBasis; caption: string; note?: string };
  /** formatted value in the indicator's own unit (thousands separators, registry decimals); null/NaN -> 'N/A' */
  format(indicatorId: string, measure: string | undefined, v: number | null | undefined): string;
  has(indicatorId: string): boolean;
  ids(): string[];
}

/** last-resort title for an id that is not in the registry: strips table codes / underscores, sentence case. Never returns the raw id. */
export function humanizeIndicatorId(id: string): string {
  const s = id.replace(/^[a-z][a-z0-9]*\./i, '').replace(/^(nea|acs5?)_/i, '').replace(/_(\d{4}|\d{8}|v\d)$/i, '').replace(/[_]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : 'Indicator';
}

export function createRegistry(doc: IndicatorRegistry): Registry {
  const ind = doc.indicators;
  const labelCache = new WeakMap<object, string>();
  const get = (indicatorId: string, measure?: string): IndicatorMeta | undefined => {
    const base = ind[indicatorId];
    if (!base) return undefined;
    const ov = measure ? base.measures?.[measure] : undefined;
    if (!ov) return base;
    // a per-measure label generated from the measure code ("Employment Rate: emp meas01 4 (percent)") never reaches a reader with the code in it
    if (typeof ov.label === 'string') {
      let shown = labelCache.get(ov);
      if (shown === undefined) { shown = readableOverrideLabel(ov.label, measure) ?? ov.label; labelCache.set(ov, shown); }
      return { ...base, ...ov, label: shown };
    }
    return { ...base, ...ov };
  };
  return {
    get,
    label: (id, measure) => get(id, measure)?.label ?? humanizeIndicatorId(id),
    unitLabel: (id, measure) => get(id, measure)?.unitLabel ?? '',
    raceBasis: (id) => { const e = ind[id]; const code = (e?.race_basis ?? 'unverified') as RaceBasis; return { code, caption: RACE_BASIS_CAPTION[code], note: e?.race_basis_note }; },
    format: (id, measure, v) => formatIndicatorValue(get(id, measure), v),
    has: (id) => id in ind,
    ids: () => Object.keys(ind),
  };
}

let cache: Promise<Registry> | null = null;
/** Fetches /data/indicator_registry.json once per page load. Pass a custom fetcher for tests / server use. */
export function loadIndicatorRegistry(fetcher: (url: string) => Promise<{ json(): Promise<unknown> }> = (u) => fetchData(u)): Promise<Registry> {
  if (!cache) {
    cache = fetcher('/data/indicator_registry.json')
      .then((r) => r.json() as Promise<IndicatorRegistry>)
      .then(createRegistry);
    cache.catch(() => { cache = null; });
  }
  return cache;
}

// ─── formatting (display rounding happens ONLY here) ─────────────────────────────

const fixed = (v: number, d: number) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Absolute value in the indicator's own unit. null/NaN -> 'N/A' (never "0"). */
export function formatIndicatorValue(meta: IndicatorMeta | undefined, v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return 'N/A';
  if (!meta) return fixed(v, Math.abs(v) >= 100 ? 0 : 2);
  const d = meta.decimals;
  switch (meta.unit) {
    case 'percent_0_100': return `${fixed(v, d)}%`;
    case 'proportion': return `${fixed(v * 100, d)}%`;
    case 'percent_change': return `${v > 0 ? '+' : ''}${fixed(v, d)}%`;
    case 'usd': return `${v < 0 ? '-' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
    case 'rate_per_100k': return `${fixed(v, d)} per 100k`;
    case 'rate': return meta.per ? `${fixed(v, d)} ${meta.per}` : fixed(v, d);
    case 'zscore': return `${fixed(v, 2)} σ`;
    case 'quintile': return `Q${fixed(v, 0)}`;
    case 'percentile': return `${fixed(v, 0)}th percentile`;
    case 'ratio': return `${fixed(v, d)}x`;
    case 'years': return `${fixed(v, d)} yrs`;
    case 'count':
    case 'index':
    default: return fixed(v, d);
  }
}

/** Difference between two values of the same indicator (rate difference), carrying the unit. */
export function formatIndicatorDiff(meta: IndicatorMeta | undefined, d: number | null | undefined): string {
  if (d == null || Number.isNaN(d)) return 'N/A';
  const sign = d >= 0 ? '+' : '-';
  const a = Math.abs(d);
  if (!meta) return `${sign}${fixed(a, 2)}`;
  switch (meta.unit) {
    case 'percent_0_100':
    case 'percent_change': return `${sign}${fixed(a, meta.decimals)} pts`;
    case 'proportion': return `${sign}${fixed(a * 100, meta.decimals)} pts`;
    case 'usd': return `${sign}$${Math.round(a).toLocaleString('en-US')}`;
    case 'rate_per_100k': return `${sign}${fixed(a, meta.decimals)} per 100k`;
    case 'rate': return meta.per ? `${sign}${fixed(a, meta.decimals)} ${meta.per}` : `${sign}${fixed(a, meta.decimals)}`;
    default: return `${sign}${fixed(a, meta.decimals)}`;
  }
}

/** True only when a ratio/difference between race groups is statistically meaningful for this indicator. */
export function isDisparityComputable(meta: IndicatorMeta | undefined): boolean {
  return !!meta && !meta.hidden && meta.comparableAcrossRaces === true;
}
