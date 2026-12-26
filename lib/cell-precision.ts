/**
 * "The source publishes no precision": one honest wording for a series whose source ships no margin of error, standard error or counts
 * (registry field `precision_basis: source_publishes_none`; lib/reliability.ts reason_code `source_publishes_no_precision`).
 *
 * Such a value is neither reliable nor unreliable: nothing the atlas can do makes its precision knowable. A bare number with no mark, or the generic
 * "Reliability not reported" badge, hides that this is a property of the SOURCE and not a gap in our data. Every screen that shows these values
 * (Results, Analyze, trends, Downloads) prints the same badge and sentence, from here.
 */
import { classifyReliability, normalizePrecisionBasis, type ReliabilityInput } from './reliability';
import { cellReliability, type CellReliability } from './reliability-cell';
import { STATUS_PRESENTATION } from './reliability-display';

/** The badge text: short enough for a table cell, and the exact words main asked for. */
export const SOURCE_NO_PRECISION_BADGE = 'Source publishes no precision';

/** The sentence for a tooltip, a chart caption or a Downloads note. */
export const SOURCE_NO_PRECISION_NOTE =
  'The source publishes no margin of error, standard error or counts for this series, so the precision of its values cannot be assessed. They are shown as published, are not tested against each other for a real difference, and carry no confidence interval.';

/** Registry `precision_basis: modeled`: a model-based estimate, not a direct count or survey measurement (same words as the reliability standard's modeled status). */
export const MODELED_BADGE = STATUS_PRESENTATION.modeled.badge;
export const MODELED_NOTE = STATUS_PRESENTATION.modeled.note;

/** Registry `precision_basis` that says the source publishes none (the legacy spelling `source_publishes_no_precision` is read too). */
export function isNoPrecisionBasis(basis: string | null | undefined): boolean {
  return normalizePrecisionBasis(basis ?? null) === 'source_publishes_none';
}

/** True when the registry basis says the series is a model-based estimate. */
export function isModeledBasis(basis: string | null | undefined): boolean {
  return normalizePrecisionBasis(basis ?? null) === 'modeled';
}

/** True for an indicator whose registry entry says its source publishes no precision. */
export function indicatorPublishesNoPrecision(meta: { precision_basis?: string | null } | null | undefined): boolean {
  return isNoPrecisionBasis(meta?.precision_basis);
}

type PrecisionRegistry = { get(id: string): { precision_basis?: string | null; supersededBy?: string; hidden?: boolean } | undefined; label(id: string): string };

/** The visible registered series whose registry basis is `modeled`, with their labels (same rules as noPrecisionIndicators). */
export function modeledIndicators(ids: readonly string[], registry: PrecisionRegistry): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    try {
      const m = registry.get(id);
      if (!m || m.supersededBy || m.hidden) continue;
      if (isModeledBasis(m.precision_basis)) out.push({ id, label: registry.label(id) });
    } catch { /* no claim */ }
  }
  return out;
}

/** The same question asked of a registry by id; a registry that cannot answer (not loaded, malformed) says nothing, so a marker can never take a page down. */
export function registryIsModeled(registry: { get(id: string): { precision_basis?: string | null } | undefined } | null | undefined, id: string): boolean {
  try { return isModeledBasis(registry?.get(id)?.precision_basis); } catch { return false; }
}
export function registryPublishesNoPrecision(registry: { get(id: string): { precision_basis?: string | null } | undefined } | null | undefined, id: string): boolean {
  try { return indicatorPublishesNoPrecision(registry?.get(id)); } catch { return false; }
}

export type MarkedCellReliability = CellReliability & {
  /** true when the value has no precision because the SOURCE publishes none (badge and title say so) */
  noPrecision: boolean;
};

/**
 * cellReliability (lib/reliability-cell.ts), with the value of a no-precision series marked "Source publishes no precision" in place of the generic unknown
 * state (which prints no badge at all in a table cell). Everything else is exactly cellReliability's answer.
 */
export function cellReliabilityMarked(input: ReliabilityInput, formatted: string): MarkedCellReliability {
  const base = cellReliability(input, formatted);
  if (base.status !== 'unknown' || !base.shownNumber) return { ...base, noPrecision: false };
  const why = classifyReliability({ ...input, noCi: true });
  if (why.reason_code !== 'source_publishes_no_precision') return { ...base, noPrecision: false };
  return { ...base, badge: SOURCE_NO_PRECISION_BADGE, title: `${SOURCE_NO_PRECISION_BADGE}. ${SOURCE_NO_PRECISION_NOTE}`, noPrecision: true };
}

/**
 * The ids (registered, not superseded or hidden) whose source publishes no precision, with their reader labels, in the order given and each once.
 * Pages pass the indicators they show; an id the registry does not know is never listed (nothing is claimed about it).
 */
export function noPrecisionIndicators(
  ids: readonly string[],
  registry: { get(id: string): { precision_basis?: string | null; supersededBy?: string; hidden?: boolean } | undefined; label(id: string): string },
): Array<{ id: string; label: string }> {
  const out: Array<{ id: string; label: string }> = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    // a note must never take a page down: a registry that cannot answer for an id (not loaded, malformed) says nothing about it
    try {
      const m = registry.get(id);
      if (!m || m.supersededBy || m.hidden) continue;
      if (indicatorPublishesNoPrecision(m)) out.push({ id, label: registry.label(id) });
    } catch { /* no claim */ }
  }
  return out;
}
