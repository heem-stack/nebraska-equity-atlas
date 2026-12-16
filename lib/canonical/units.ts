// Single formatting/unit-inference module for every numeric value shown in the UI or in an
// export file. Centralizes logic that results-client.tsx (`inferUnit`/`fmt`),
// disparity-metrics-table.tsx (`fmtRate`/`fmtRR`/`fmtRD`/`fmtPAR`/`fmtCI`) and downloads-client.tsx
// each re-derived independently — the audit finding driving this module is that a value's unit
// (%, $, ratio, count) was computed (`inferUnit`) but never rendered anywhere a user could see it.

export type UnitKind =
  | 'usd'
  | 'rate_per_100k'
  | 'percent_0_100'
  | 'count'
  | 'index'
  | 'ratio'
  | 'years';

export const UNIT_DISPLAY: Record<UnitKind, { prefix: string; suffix: string; label: string }> = {
  usd: { prefix: '$', suffix: '', label: 'US dollars' },
  rate_per_100k: { prefix: '', suffix: ' per 100,000', label: 'rate per 100,000 population' },
  percent_0_100: { prefix: '', suffix: '%', label: 'percent' },
  count: { prefix: '', suffix: '', label: 'count' },
  index: { prefix: '', suffix: '', label: 'index score' },
  ratio: { prefix: '', suffix: '×', label: 'ratio' },
  years: { prefix: '', suffix: ' yrs', label: 'years' },
};

function asUnitKind(unit: string | null | undefined): UnitKind {
  return unit != null && unit in UNIT_DISPLAY ? (unit as UnitKind) : 'count';
}

/** Infers a unit dimension from a row's `measure` key and `indicator_id` — the same heuristic
 *  previously duplicated inside results-client.tsx's local `inferUnit()`. */
export function inferUnit(measure: string | undefined, indicatorId: string | undefined): UnitKind {
  const m = measure ?? '';
  const id = (indicatorId ?? '').toLowerCase();

  if (
    /dlrs/i.test(m) || /wage/i.test(m) ||
    id.includes('income') || id.includes('wage') || id.includes('earning') ||
    id.includes('salary') || id.includes('revenue') || id.includes('median_earn')
  ) {
    return 'usd';
  }

  if (id.includes('rate_per_100k') || id.includes('mortality') || id.includes('incarcera')) {
    return 'rate_per_100k';
  }

  if (
    /^p[A-Z0-9]/.test(m) || /^pct[_A-Z]/i.test(m) || /^p_/.test(m) || /^race_p_/i.test(m) ||
    /^p[a-z]+[A-Z]/.test(m)
  ) {
    return 'percent_0_100';
  }

  if (/^n[A-Z0-9]/.test(m) || /^n_/.test(m) || /^race_n_/i.test(m)) {
    return 'count';
  }

  if (id.includes('index') || id.includes('score') || id.includes('gini')) {
    return 'index';
  }

  return 'count';
}

/** Human-readable name for a unit, for use in a tooltip, a column sub-label, or an export
 *  column header — e.g. "percent", "US dollars". */
export function unitLabel(unit: string | null | undefined): string {
  if (!unit) return '';
  return UNIT_DISPLAY[asUnitKind(unit)].label;
}

/** The short suffix/prefix shown inline with a value — e.g. "%", "$". */
export function unitSymbol(unit: string | null | undefined): { prefix: string; suffix: string } {
  const kind = asUnitKind(unit);
  return { prefix: UNIT_DISPLAY[kind].prefix, suffix: UNIT_DISPLAY[kind].suffix };
}

/** Formats a raw numeric value with its unit's prefix/suffix attached. Replaces every bare
 *  `.toFixed()`/`fmt()` call that showed a number with no indication of what it measured. */
export function formatValue(value: number | null | undefined, unit?: string | null): string {
  if (value == null || Number.isNaN(value)) return '—';
  const { prefix, suffix } = unitSymbol(unit);
  let numStr: string;
  if (Math.abs(value) >= 10_000) numStr = value.toLocaleString('en-US', { maximumFractionDigits: 0 });
  else if (Math.abs(value) >= 100) numStr = value.toFixed(1);
  else numStr = value.toFixed(2);
  return `${prefix}${numStr}${suffix}`;
}

/** Rate ratio formatter — always a unitless ×-suffixed multiplier, regardless of the
 *  underlying indicator's own unit. Renders ∞× for the unbounded-disparity sentinel. */
export function formatRateRatio(rr: number | null | undefined): string {
  if (rr == null || Number.isNaN(rr)) return '—';
  if (!isFinite(rr)) return '∞×';
  return `${rr.toFixed(2)}×`;
}

/** Rate difference — a signed value in the indicator's own unit (so a $ indicator's
 *  difference is shown in $, a % indicator's difference in percentage points). */
export function formatRateDiff(rd: number | null | undefined, unit?: string | null): string {
  if (rd == null || Number.isNaN(rd)) return '—';
  const sign = rd >= 0 ? '+' : '';
  const { prefix, suffix } = unitSymbol(unit);
  const numStr = Math.abs(rd) >= 100 ? rd.toFixed(1) : rd.toFixed(2);
  return `${sign}${prefix}${numStr}${suffix}`;
}

/** Population Attributable Risk % — always a percent, independent of the indicator's unit. */
export function formatPAR(par: number | null | undefined): string {
  if (par == null || Number.isNaN(par)) return '—';
  return `${par.toFixed(1)}%`;
}

/** 95% confidence interval for a log rate ratio, rendered back on the ratio scale. */
export function formatCI(ci: [number, number] | null | undefined): string {
  if (ci == null) return '—';
  return `[${ci[0].toFixed(2)}, ${ci[1].toFixed(2)}]`;
}
