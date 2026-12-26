'use client';

/**
 * CompareChart -- grouped vertical bars, one bar per race group, for ONE geography.
 *
 * Replaces components/race-comparison-chart.tsx on this page. That shared chart knows eight groups, prints its y-axis
 * with toFixed(0) (so a maximum of 3.3 shows "3, 3" -- CMP-2), formats every number as x.xx and draws at a fixed
 * 560 px, which shrinks its text to ~6 px on a phone. This one:
 *   - draws every group it is given (up to the eleven the data carries) from lib/compare-data's fixed order,
 *   - takes its axis from the caller (lib/compare-axis niceTicks over BOTH geographies, so the two charts share one scale
 *     and their bar heights can be compared by eye) and never repeats a tick label,
 *   - shows numbers in their unit through the caller's formatValue,
 *   - keeps its natural pixel width and scrolls sideways inside its own box when the screen is narrower.
 */
import { useId } from 'react';
import { formatTick, type NiceAxis } from '@/lib/compare-axis';
import { raceColor, raceFullLabel, type SeriesCell } from '@/lib/compare-data';
import { canonicalUnit } from '@/lib/data-guards';
import { classifyReliability, usagePolicy, type SourceFamily } from '@/lib/reliability';
import { STATUS_PRESENTATION, withheldText } from '@/lib/reliability-display';

interface Props {
  cells: SeriesCell[];
  /** indicator title, used in the chart's name for assistive technology */
  title: string;
  /** registry unit code (or any spelling lib/data-guards canonicalUnit knows): drives the axis symbol */
  unit: string;
  axis: NiceAxis;
  formatValue: (v: number) => string;
  height?: number;
  /** geography level of these cells (the reliability standard depends on it) and the indicator's source family */
  level?: string | null;
  sourceFamily?: SourceFamily | null;
}

const SLOT = 52;
const PAD_TOP = 14;
const PAD_BOT = 48;
const PAD_RIGHT = 12;

/** Break a label onto at most two lines at a space. */
function wrapLabel(s: string): string[] {
  if (s.length <= 9 || !s.includes(' ')) return [s];
  const words = s.split(' ');
  let best = 1; let bestGap = Infinity;
  for (let i = 1; i < words.length; i++) {
    const gap = Math.abs(words.slice(0, i).join(' ').length - words.slice(i).join(' ').length);
    if (gap < bestGap) { best = i; bestGap = gap; }
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
}

export default function CompareChart({ cells: allCells, title, unit, axis, formatValue, height = 280, level = null, sourceFamily = null }: Props) {
  const clipId = useId();
  // Reliability standard: an unreliable, suppressed or no-residents figure is never drawn as a bar or printed as a number (shown as a
  // withheld marker with its reason); a caution figure keeps its bar and margin-of-error whisker and says so in its title and label.
  const status = (c: SeriesCell) => {
    const r = classifyReliability({ value: c.value, moe: c.moe, unit: canonicalUnit(unit) ?? null, source_family: sourceFamily, geography_level: level, race: c.race });
    return { r, pol: usagePolicy(r, { level, unit, race: c.race }) };
  };
  const cells = allCells;
  if (!cells.length) return null;
  const tickLabels = axis.ticks.map((t) => formatTick(t, axis.decimals, unit));
  const padLeft = Math.max(40, Math.max(...tickLabels.map((l) => l.length)) * 6.4 + 12);
  const plotW = cells.length * SLOT;
  const width = padLeft + plotW + PAD_RIGHT;
  const plotH = height - PAD_TOP - PAD_BOT;
  const yOf = (v: number) => PAD_TOP + plotH - ((Math.min(Math.max(v, axis.min), axis.max) - axis.min) / (axis.max - axis.min)) * plotH;
  const bottom = PAD_TOP + plotH;
  const summary = `Bar chart: ${title}. ${cells.map((c) => {
    const { r, pol } = status(c);
    if (pol.display === 'hide' || pol.display === 'warn' || pol.display === 'not_applicable') return `${raceFullLabel(c.race)} not shown: ${withheldText(r)}`;
    return `${raceFullLabel(c.race)} ${formatValue(c.value as number)}${r.status === 'use_with_caution' ? ', use with caution' : ''}`;
  }).join('; ')}.`;

  return (
    <div role="img" aria-label={summary} tabIndex={0} style={{ overflowX: 'auto', maxWidth: '100%' }}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: 'block' }} aria-hidden="true" focusable="false">
        <defs>
          <clipPath id={clipId}><rect x={padLeft} y={PAD_TOP} width={plotW} height={plotH} /></clipPath>
        </defs>
        {axis.ticks.map((t, i) => (
          <g key={t}>
            <line x1={padLeft} x2={padLeft + plotW} y1={yOf(t)} y2={yOf(t)} stroke="#dfe1e2" strokeWidth={1} />
            <text data-testid="y-tick" x={padLeft - 6} y={yOf(t) + 4} textAnchor="end" fontSize={11} fill="#565c65">{tickLabels[i]}</text>
          </g>
        ))}
        <line x1={padLeft} x2={padLeft + plotW} y1={yOf(0)} y2={yOf(0)} stroke="#71767a" strokeWidth={1.5} />
        {cells.map((c, i) => {
          const v = c.value as number;
          const cx = padLeft + i * SLOT + SLOT / 2;
          const barW = SLOT - 14;
          const y0 = yOf(0);
          const yv = yOf(v);
          const h = Math.max(2, Math.abs(y0 - yv));
          const barTop = v >= 0 ? y0 - h : y0; // a gain stands on the zero line, a loss hangs from it
          const label = wrapLabel(c.label);
          const { r: rel, pol } = status(c);
          if (pol.display === 'hide' || pol.display === 'warn' || pol.display === 'not_applicable') {
            // withheld: no bar, no number
            return (
              <g key={c.race} data-testid="bar-withheld">
                <title>{`${raceFullLabel(c.race)}: ${withheldText(rel)}`}</title>
                <text x={cx} y={bottom - 6} textAnchor="middle" fontSize={10} fill="#565c65">{STATUS_PRESENTATION[rel.status].badge}</text>
                {label.map((ln, k) => (
                  <text key={k} x={cx} y={bottom + 15 + k * 12} textAnchor="middle" fontSize={11} fill="#1b1b1b">{ln}</text>
                ))}
              </g>
            );
          }
          const valueText = `${formatValue(v)}${rel.status === 'use_with_caution' ? ' *' : ''}`;
          const showValue = valueText.length * 5.6 <= SLOT + 6;
          return (
            <g key={c.race} data-testid="bar">
              <title>{`${raceFullLabel(c.race)}: ${formatValue(v)}${rel.status === 'use_with_caution' ? ' (use with caution: wide margin of error)' : rel.status === 'unknown' ? ' (reliability not reported)' : ''}`}</title>
              <rect x={cx - barW / 2} y={barTop} width={barW} height={h} rx={3} fill={raceColor(c.race)} opacity={c.race === 'all' || c.race === 'ne_state_avg' ? 0.6 : 0.9} clipPath={`url(#${clipId})`} />
              {c.moe != null && c.moe > 0 && (
                <line x1={cx} x2={cx} y1={yOf(Math.min(v + c.moe, axis.max))} y2={yOf(Math.max(v - c.moe, axis.min))} stroke="#1b1b1b" strokeWidth={1.5} opacity={0.55} />
              )}
              {showValue && <text x={cx} y={v >= 0 ? (c.moe != null && c.moe > 0 ? yOf(Math.min(v + c.moe, axis.max)) : barTop) - 4 : (c.moe != null && c.moe > 0 ? yOf(Math.max(v - c.moe, axis.min)) : barTop + h) + 12}textAnchor="middle" fontSize={10} fill="#1b1b1b">{valueText}</text>}
              {label.map((ln, k) => (
                <text key={k} x={cx} y={bottom + 15 + k * 12} textAnchor="middle" fontSize={11} fill="#1b1b1b">{ln}</text>
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
