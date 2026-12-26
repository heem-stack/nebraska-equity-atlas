import React from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { CircleHelp, EyeOff, FlaskConical, OctagonAlert, TriangleAlert, Ban } from 'lucide-react';
import { TOKENS } from '@/lib/tokens';
import { usagePolicy, type ReliabilityResult, type UsageContext } from '@/lib/reliability';
import { RELIABILITY_LEGEND, RELIABILITY_LEGEND_SHORT, STATUS_PRESENTATION, intervalText, reliabilityTitle, withheldText } from '@/lib/reliability-display';

/**
 * Display helpers for the reliability standard (topic-reliability, fix-reports/reliability-standard.md section 5). Drop-in pieces so every
 * screen shows the same badge, the same withheld text and the same legend:
 *   <ReliableValue result={r} text="12.4%" ctx={{ level, unit, race }} />   the value per usagePolicy (plain / marked / warning style / withheld)
 *   <ReliabilityBadge result={r} />                                          the badge alone (nothing for 'reliable')
 *   <ReliabilityLegend />                                                    the legend sentence for the table or chart
 * Meaning is never carried by colour alone: every state has an icon and text.
 */
const ICONS = { TriangleAlert, OctagonAlert, EyeOff, CircleHelp, FlaskConical, Ban } as const;
const BADGE_STYLE: Record<string, CSSProperties> = {
  caution: { color: TOKENS.ink, background: TOKENS.bgSecondary, border: `1px solid ${TOKENS.accentGoldDark}` },
  warn: { color: TOKENS.error, background: TOKENS.bgLight, border: `1px solid ${TOKENS.error}` },
  muted: { color: TOKENS.inkLight, background: TOKENS.bgLight, border: `1px solid ${TOKENS.border}` },
  info: { color: TOKENS.primaryDarker, background: TOKENS.bgLight, border: `1px solid ${TOKENS.primary}` },
};

export function ReliabilityBadge({ result, showReason = false }: { result: Pick<ReliabilityResult, 'status' | 'reason'>; showReason?: boolean }) {
  const p = STATUS_PRESENTATION[result.status];
  if (!p.badge) return null;
  const Icon = p.icon ? ICONS[p.icon] : null;
  return (
    <span
      title={`${p.note} ${result.reason}`.trim()}
      data-reliability={result.status}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.75rem', lineHeight: 1.2, padding: '1px 6px', borderRadius: 4, whiteSpace: 'nowrap', ...BADGE_STYLE[p.tone] }}
    >
      {Icon ? <Icon size={12} aria-hidden="true" /> : null}
      <span>{p.badge}</span>
      {showReason && result.reason ? <span style={{ fontWeight: 400 }}>: {result.reason}</span> : null}
    </span>
  );
}

/**
 * The cell text for a value. `text` is the already formatted number (the caller owns decimals and units).
 *   reliable          text
 *   use_with_caution  text + badge (+ the 95% interval when `showInterval`)
 *   modeled           text + badge
 *   unknown           text + badge (state and county-all-races only: callers rank by usagePolicy)
 *   unreliable        withheld text + badge; the number only inside a warning box when `revealUnreliable` (detail panels)
 *   suppressed / not_applicable   withheld text + badge, never the number
 */
export function ReliableValue({ result, text, ctx, showInterval = false, revealUnreliable = false, digits = 1 }: {
  result: ReliabilityResult; text: ReactNode; ctx?: UsageContext; showInterval?: boolean; revealUnreliable?: boolean; digits?: number;
}) {
  const policy = usagePolicy(result, ctx);
  const interval = showInterval ? intervalText(result.ci95, digits) : '';
  const aria = reliabilityTitle(result);
  if (policy.display === 'value') return <span>{text}</span>;
  if (policy.display === 'value_with_note') {
    return (
      <span>
        <span aria-label={aria ? `${typeof text === 'string' ? text : ''} ${aria}`.trim() : undefined}>{text}</span> <ReliabilityBadge result={result} />
        {interval ? <span style={{ color: TOKENS.inkLight, fontSize: '0.75rem' }}> ({interval})</span> : null}
      </span>
    );
  }
  if (policy.display === 'warn' && revealUnreliable) {
    return (
      <span data-reliability="unreliable" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', padding: '2px 6px', border: `1px dashed ${TOKENS.error}`, borderRadius: 4, color: TOKENS.inkLight }}>
        <span style={{ textDecoration: 'line-through', textDecorationThickness: 1 }} aria-label={`${typeof text === 'string' ? text : 'value'}, not reliable`}>{text}</span>
        <ReliabilityBadge result={result} />
        {interval ? <span style={{ fontSize: '0.75rem' }}>({interval})</span> : null}
      </span>
    );
  }
  return (
    <span data-reliability={result.status} style={{ color: TOKENS.inkLight }}>
      {withheldText(result)} <ReliabilityBadge result={result} />
    </span>
  );
}

export function ReliabilityLegend({ short = false }: { short?: boolean }) {
  return <p style={{ fontSize: '0.8125rem', color: TOKENS.inkLight, margin: '8px 0' }} data-reliability-legend>{short ? RELIABILITY_LEGEND_SHORT : RELIABILITY_LEGEND}</p>;
}
