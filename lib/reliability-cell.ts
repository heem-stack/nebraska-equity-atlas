/**
 * What a table cell prints for one value under the reliability standard (lib/reliability.ts, lib/reliability-display.ts): the number when it may be shown,
 * the badge and a tooltip title when it carries a caution, and the withheld wording (never a bare number) when it is unreliable or has no residents.
 * An ACS estimate of 0 with a margin of error is "Estimated 0 (±10); not a confirmed absence", never "0" and never "no residents".
 */
import { classifyReliability, usagePolicy, type ReliabilityInput } from './reliability';
import { STATUS_PRESENTATION, estimatedZeroText, intervalText, withheldText } from './reliability-display';

export interface CellReliability {
  /** what the cell prints in place of, or as, the formatted value */
  text: string;
  /** badge text, or null */
  badge: string | null;
  /** tooltip: the reason, the interval when there is one */
  title: string;
  /** true when `text` is the number itself */
  shownNumber: boolean;
  status: string;
}

export function cellReliability(input: ReliabilityInput, formatted: string): CellReliability {
  const r = classifyReliability(input);
  const pol = usagePolicy(r, { level: input.geography_level ?? null, unit: input.unit ?? null, race: input.race ?? null });
  const p = STATUS_PRESENTATION[r.status];
  const ci = intervalText(r.ci95);
  const title = [p.badge ? `${p.badge}: ${r.reason}` : r.status === 'unknown' ? p.note : '', ci].filter(Boolean).join('. ');
  // an ACS COUNT of 0 with a margin of error is an estimate (153 of 424 places with an ACS zero Black count had 1-27 in the exact 2020 Census), never a bare 0
  if (input.unit === 'count' && input.value === 0 && (input.moe ?? 0) > 0 && !input.zero_is_exact && (input.source_family ?? 'acs') === 'acs') {
    const un = STATUS_PRESENTATION.unreliable;
    return { text: estimatedZeroText(input.moe ?? null), badge: un.badge, title: `${un.badge}: an ACS estimate of 0 carries a margin of error; the exact count may be above zero`, shownNumber: false, status: 'unreliable' };
  }
  if (pol.display === 'value') return { text: formatted, badge: null, title: '', shownNumber: true, status: r.status };
  if (pol.display === 'value_with_note') {
    return { text: formatted, badge: r.status === 'unknown' ? null : p.badge || null, title, shownNumber: true, status: r.status };
  }
  if (r.reason_code === 'zero_estimated_population') {
    return { text: estimatedZeroText(input.moe ?? null), badge: p.badge, title, shownNumber: false, status: r.status };
  }
  return { text: withheldText(r), badge: p.badge, title, shownNumber: false, status: r.status };
}
