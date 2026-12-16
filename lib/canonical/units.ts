/**
 * Shared unit inference and value formatting for every numeric display in the app.
 * `inferUnit` is migrated verbatim from the local copy in components/results-client.tsx
 * (the only existing implementation on this branch) so every consumer — tables, maps,
 * exports — infers the same unit for the same indicator.
 */

export type UnitKind =
  | 'usd'
  | 'rate_per_100k'
  | 'percent_0_100'
  | 'count'
  | 'index'
  | 'ratio'
  | 'years';

export const UNIT_DISPLAY: Record<UnitKind, { prefix?: string; suffix?: string; label: string }> = {
  usd: { prefix: '$', label: 'dollars' },
  rate_per_100k: { suffix: ' per 100k', label: 'per 100,000 population' },
  percent_0_100: { suffix: '%', label: 'percent' },
  count: { label: 'count' },
  index: { label: 'index score' },
  ratio: { suffix: 'x', label: 'ratio' },
  years: { suffix: ' yrs', label: 'years' },
};

/** Verbatim port of results-client.tsx's local inferUnit — keep both in sync until
 *  that file is repointed to import from here. */
export function inferUnit(measure: string, indicatorId: string): UnitKind {
  const m = measure ?? '';
  const id = (indicatorId ?? '').toLowerCase();

  if (/dlrs/i.test(m) || /wage/i.test(m) ||
      id.includes('income') || id.includes('wage') || id.includes('earning') ||
      id.includes('salary') || id.includes('revenue') || id.includes('median_earn')) {
    return 'usd';
  }

  if (id.includes('rate_per_100k') || id.includes('mortality') || id.includes('incarcera')) {
    return 'rate_per_100k';
  }

  if (/^p[A-Z0-9]/.test(m) || /^pct[_A-Z]/i.test(m) || /^p_/.test(m) || /^race_p_/i.test(m) ||
      /^p[a-z]+[A-Z]/.test(m)) {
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

export function unitLabel(unit: UnitKind | string | undefined | null): string {
  if (!unit) return '';
  return UNIT_DISPLAY[unit as UnitKind]?.label ?? '';
}

export function unitSymbol(unit: UnitKind | string | undefined | null): { prefix: string; suffix: string } {
  const d = unit ? UNIT_DISPLAY[unit as UnitKind] : undefined;
  return { prefix: d?.prefix ?? '', suffix: d?.suffix ?? '' };
}

/** General numeric formatter: applies the same magnitude-based precision rule as
 *  results-client.tsx's local fmt(), then attaches the unit's prefix/suffix. */
export function formatValue(value: number | null | undefined, unit: UnitKind | string | undefined | null): string {
  if (value == null || Number.isNaN(value)) return 'N/A';
  const { prefix, suffix } = unitSymbol(unit);
  let body: string;
  if (unit === 'usd') {
    body = Math.round(value).toLocaleString('en-US');
  } else if (Math.abs(value) >= 10_000) {
    body = value.toLocaleString('en-US', { maximumFractionDigits: 0 });
  } else if (Math.abs(value) >= 100) {
    body = value.toFixed(1);
  } else {
    body = value.toFixed(2);
  }
  return `${prefix}${body}${suffix}`;
}

/** Rate Ratio formatter: renders the ∞ sentinel when the reference rate was 0. */
export function formatRateRatio(rr: number | null | undefined): string {
  if (rr == null || Number.isNaN(rr)) return 'N/A';
  if (!Number.isFinite(rr)) return '∞×';
  return `${rr.toFixed(2)}x`;
}

/** Rate Difference formatter: always signed, carries the indicator's own unit. */
export function formatRateDiff(rd: number | null | undefined, unit: UnitKind | string | undefined | null): string {
  if (rd == null || Number.isNaN(rd)) return 'N/A';
  const { suffix } = unitSymbol(unit);
  const sign = rd >= 0 ? '+' : '';
  return `${sign}${rd.toFixed(2)}${suffix}`;
}

/** PAR% (Levin's formula) formatter — only meaningful when RR > 1. */
export function formatPAR(rr: number | null | undefined): string {
  if (rr == null || Number.isNaN(rr) || rr <= 1) return '—';
  return `${(((rr - 1) / rr) * 100).toFixed(1)}%`;
}

/** 95% CI formatter from ln(RR) ± 1.96 × SE (SE approximated at 0.30 — see
 *  results-client.tsx's DisparityMetricsPanel for the same assumption). */
export function formatCI(rr: number | null | undefined, se = 0.30): string {
  if (rr == null || Number.isNaN(rr) || rr <= 0) return 'N/A';
  const lnRR = Math.log(rr);
  const lo = Math.exp(lnRR - 1.96 * se);
  const hi = Math.exp(lnRR + 1.96 * se);
  return `${lo.toFixed(2)}–${hi.toFixed(2)}`;
}
