/**
 * reliability-display.ts -- the exact reader-facing strings for lib/reliability.ts statuses (topic-reliability, 2026-12-23).
 * Display owners import these constants instead of writing their own wording, so every screen says the same thing.
 * Contract: fix-reports/reliability-standard.md section 5. No emojis: `icon` names are lucide-react icons.
 */
import type { ReliabilityResult, ReliabilityStatus } from './reliability';

export interface StatusPresentation {
  /** short badge text; '' = no badge (reliable) */
  badge: string;
  /** one-sentence explanation for a tooltip or footnote */
  note: string;
  tone: 'none' | 'caution' | 'warn' | 'muted' | 'info';
  /** lucide-react icon name ('' = none) */
  icon: '' | 'TriangleAlert' | 'OctagonAlert' | 'EyeOff' | 'CircleHelp' | 'FlaskConical' | 'Ban';
}

export const STATUS_PRESENTATION: Record<ReliabilityStatus, StatusPresentation> = {
  reliable: { badge: '', note: '', tone: 'none', icon: '' },
  use_with_caution: {
    badge: 'Use with caution',
    note: 'This estimate has a wide margin of error for its size. Compare it with care; it is still ranked and used, with the caution carried along.',
    tone: 'caution', icon: 'TriangleAlert',
  },
  unreliable: {
    badge: 'Unreliable',
    note: 'Based on too few people or events to be reliable. Shown for completeness only; it is not ranked and is left out of gaps, scores and generated text.',
    tone: 'warn', icon: 'OctagonAlert',
  },
  suppressed: {
    badge: 'Suppressed',
    note: 'Not shown: too few cases to report this value without a high risk of error.',
    tone: 'muted', icon: 'EyeOff',
  },
  unknown: {
    badge: 'Reliability not reported',
    note: 'The source does not publish a margin of error or counts for this value, so its precision cannot be assessed.',
    tone: 'muted', icon: 'CircleHelp',
  },
  modeled: {
    badge: 'Modeled estimate',
    note: 'Estimated with a statistical model, not counted directly. Shown with its confidence interval and never ranked together with observed values.',
    tone: 'info', icon: 'FlaskConical',
  },
  not_applicable: {
    badge: 'No residents',
    note: 'This group has no residents in this area, so no rate can be calculated.',
    tone: 'muted', icon: 'Ban',
  },
};

/** The legend or help sentence every screen that shows reliability-classified values must carry. */
export const RELIABILITY_LEGEND =
  "Values marked 'Use with caution' have wide margins of error. 'Unreliable' and 'Suppressed' values come from too few people or events and are never ranked or used in gaps, scores or generated text. 'Modeled estimate' values come from a statistical model, not a direct count. Where a local value is too thin we show a county, rural-pool or state estimate instead and say so.";

/** Shorter legend for tight spaces (map and chart captions). */
export const RELIABILITY_LEGEND_SHORT =
  "Hatched or flagged values are less reliable. Unreliable and suppressed values are not ranked or used in gaps and scores.";

/** The sentence for a value replaced by a fallback; see chooseFallback() in lib/reliability.ts. */
export function thinDataSentence(group: string, area: string, fallbackLabel: string): string {
  return `Too few ${group} residents in ${area} for a reliable estimate; ${fallbackLabel} estimate shown instead.`;
}

/** Title-style text for a result: badge plus the specific reason, e.g. "Unreliable: Only 15 events ...". */
export function reliabilityTitle(r: Pick<ReliabilityResult, 'status' | 'reason'>): string {
  const p = STATUS_PRESENTATION[r.status];
  if (!p.badge) return '';
  return r.reason ? `${p.badge}: ${r.reason}` : p.badge;
}

/** Interval text, e.g. "95% interval 12.3 to 30.9". `digits` follows the registry decimals. */
export function intervalText(ci: [number, number] | null | undefined, digits = 1): string {
  if (!ci || !Number.isFinite(ci[0]) || !Number.isFinite(ci[1])) return '';
  return `95% interval ${ci[0].toFixed(digits)} to ${ci[1].toFixed(digits)}`;
}

/** The text that replaces a value that must not be shown as a number (suppressed, unreliable in hide mode, not applicable). */
export function withheldText(r: Pick<ReliabilityResult, 'status' | 'reason'>): string {
  switch (r.status) {
    case 'not_applicable': return 'No residents of this group';
    case 'suppressed': return 'Suppressed (too few cases)';
    case 'unreliable': return 'Unreliable (too few cases)';
    case 'unknown': return 'Reliability not reported';
    default: return '';
  }
}

/** Wording for an ACS zero estimate (never "no residents"): 'Estimated 0 (±10); not a confirmed absence'. Optional exact decennial count appended. */
export function estimatedZeroText(moe?: number | null, exactCount?: { value: number; vintage: number | string } | null): string {
  const base = moe != null && Number.isFinite(moe) && moe > 0 ? `Estimated 0 (±${Math.round(moe)}); not a confirmed absence` : 'Estimated 0; not a confirmed absence';
  return exactCount && exactCount.value > 0 ? `${base}. ${exactCount.value.toLocaleString('en-US')} counted in the ${exactCount.vintage} Census` : base;
}

/** The six export columns every downloaded indicator file carries (standard section 4). `digits` rounds the interval and cv only; empty string when unavailable. */
export const RELIABILITY_EXPORT_COLUMNS = ['reliability_status', 'reliability_reason', 'cv', 'ci95_low', 'ci95_high', 'effective_n'] as const;
export function reliabilityExportColumns(r: ReliabilityResult | null | undefined, digits = 4): Record<(typeof RELIABILITY_EXPORT_COLUMNS)[number], string | number> {
  if (!r) return { reliability_status: 'unknown', reliability_reason: 'Not classified', cv: '', ci95_low: '', ci95_high: '', effective_n: '' };
  const n = (x: number | null | undefined, d = digits) => (x == null || !Number.isFinite(x) ? '' : Number(x.toFixed(d)));
  return {
    reliability_status: r.status, reliability_reason: r.reason, cv: n(r.cv), ci95_low: n(r.ci95?.[0]), ci95_high: n(r.ci95?.[1]), effective_n: n(r.effective_n, 1),
  };
}
