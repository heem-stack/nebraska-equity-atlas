/**
 * The Downloads "unit" column, per row: what the exported VALUE is (components/downloads-client.tsx).
 *
 * The catalog carries ONE unit per indicator, in reader words ("percent"). Two things made that wrong for an export, where the number is the raw stored value:
 *  - a registry 'proportion' indicator stores 0.7454 and the pages show it as 74.5%; its catalog unit said "percent", so the file read "0.7454, percent".
 *    The export keeps the stored value and says so: "proportion (0 to 1)".
 *  - a measure can have its own unit (KIDS COUNT "..._data_format_percent" under a "count" indicator); the registry knows it per (indicator, measure).
 */
import type { IndicatorMeta, Registry } from './indicator-registry';

export const PROPORTION_EXPORT_UNIT = 'proportion (0 to 1)';

/** reader words of each registry unit (the catalog's vocabulary, scripts/data-quality/build-registry.mjs) */
const UNIT_WORDS: Record<string, string> = {
  percent_0_100: 'percent', usd: 'dollars', count: 'count', ratio: 'ratio', index: 'index', years: 'years', rate_per_100k: 'rate per 100,000',
  zscore: 'z-score (standard deviations)', percentile: 'percentile', quintile: 'quintile (1–5)', percent_change: 'percent change',
};

export function exportUnitText(meta: IndicatorMeta | undefined, fallback: string | undefined): string {
  if (!meta) return fallback ?? '';
  if (meta.unit === 'proportion') return PROPORTION_EXPORT_UNIT;
  // meta.unitLabel belongs to the INDICATOR; a measure override changes `unit` but not that text, so the words come from the merged unit
  if (meta.unit === 'rate') return meta.unitLabel || fallback || 'rate';
  return UNIT_WORDS[meta.unit] ?? meta.unitLabel ?? fallback ?? '';
}

/** rows keep their other fields; unit is the registry's per (indicator, measure) text, else the catalog unit of the indicator, else the row's own */
export function applyExportUnits<T extends { domain: string; indicator_id: string; measure?: string; unit: string }>(
  rows: T[],
  registry: Registry | null,
  catalogUnits: Map<string, string | undefined>,
): T[] {
  return rows.map((r) => {
    const fallback = catalogUnits.get(`${r.domain}|${r.indicator_id}`) || r.unit;
    const meta = registry?.get(r.indicator_id, r.measure || undefined);
    return { ...r, unit: exportUnitText(meta, fallback) };
  });
}
