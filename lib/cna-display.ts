// Display helpers for the Community Needs Assessment builder (/cna).

/** Id of the "Nebraska (statewide)" geography option added to the setup list. */
export const NEBRASKA_STATEWIDE_ID = 'nebraska_statewide';

export function isStatewideGeo(id: string | null | undefined): boolean {
  return id === NEBRASKA_STATEWIDE_ID;
}

/**
 * Plain-language scope of the CNA's figures. All 20 BPRS indicators are Nebraska statewide values (their
 * sources never published a county- or place-level race breakdown), so a statement about a smaller
 * place must say so rather than imply a local measurement.
 */
export function geoScopePhrase(geoName: string): string {
  if (!geoName || geoName === 'Nebraska') return 'These are Nebraska statewide figures';
  return `These are Nebraska statewide figures, not a ${geoName} measurement`;
}

const PERCENT_UNITS = new Set(['percent', 'percent_0_100', 'pct']);
const DOLLAR_UNITS = new Set(['usd', 'dollars', 'dollar']);

/** An HP2030 / benchmark target with its unit ("7.5%", "$229,300", "73.8 per 100k", "83.7 years"). */
export function formatHp2030Target(value: number | null | undefined, unit?: string | null): string {
  if (value == null || !Number.isFinite(value)) return 'n/a';
  const plain = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (unit && PERCENT_UNITS.has(unit)) return `${plain(value)}%`;
  if (unit && DOLLAR_UNITS.has(unit)) return `$${value.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  if (unit === 'per_100k') return `${plain(value)} per 100k`;
  if (unit === 'years') return `${plain(value)} years`;
  if (unit === 'ratio_only') return `${value.toFixed(1)}× (parity)`;
  return plain(value);
}

/**
 * The reader-facing text of an HP2030 / benchmark description: its whole sentences, never cut to a length.
 * The descriptions in hp2030_benchmarks.json often end with Nebraska-specific figures ("Nebraska Black rate
 * 24.1%; gap = ..."). Those are not the objective, and the page's guards may have withheld exactly that value
 * as suppressed, so every sentence after the first that names Nebraska together with a figure is left out. The
 * first sentence is always kept so the result is never empty.
 */
export function hp2030ObjectiveText(description: string): string {
  const text = (description ?? '').trim();
  if (!text) return '';
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z(])/);
  const kept = sentences.filter((s, i) => i === 0 || !(/\bNebraska\b/.test(s) && /\d/.test(s)));
  return kept.join(' ');
}
