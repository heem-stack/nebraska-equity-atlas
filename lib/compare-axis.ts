/**
 * compare-axis.ts -- value-axis ticks for the /analyze/compare bar charts. Pure, no I/O.
 *
 * Why it exists (CMP-2): the old chart split the maximum into five equal steps and printed each tick with
 * toFixed(0), so a maximum of 3.3 labelled its ticks 0, 1, 1, 2, 3, 3. niceTicks() picks a 1/2/5 x 10^k step and
 * returns the number of decimals that step needs, so two ticks can never share a label.
 */
import { canonicalUnit } from './data-guards';

export interface NiceAxis {
  /** ascending; starts at `min` (0 unless some value is negative), contains 0, last tick === max */
  ticks: number[];
  /** the bottom of the axis: 0, or the first multiple of the step below the lowest value */
  min: number;
  /** the top of the axis: the smallest multiple of the step that covers the data maximum */
  max: number;
  /** decimals every tick label needs so labels are distinct */
  decimals: number;
}

/** An axis for values between `dataMin` (default 0; pass a negative one for a loss) and `dataMax`: about `target` steps of 1, 2 or 5 x 10^k.
 *  A missing or non-positive span gives a 0-1 axis. */
export function niceTicks(dataMax: number, target = 5, dataMin = 0): NiceAxis {
  const hi = Number.isFinite(dataMax) ? Math.max(dataMax, 0) : 0;
  const lo = Number.isFinite(dataMin) ? Math.min(dataMin, 0) : 0;
  const span = hi - lo > 0 ? hi - lo : 1;
  const raw = span / target;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / pow;
  const mult = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  const step = mult * pow;
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
  const below = Math.ceil(-lo / step - 1e-9);
  const above = Math.max(hi > 0 || lo === 0 ? 1 : 0, Math.ceil(hi / step - 1e-9));
  const ticks: number[] = [];
  for (let i = -below; i <= above; i++) ticks.push(Number((i * step).toFixed(decimals)));
  while (ticks.length < 3) ticks.push(Number(((ticks.length - below) * step).toFixed(decimals)));
  return { ticks, min: ticks[0], max: ticks[ticks.length - 1], decimals };
}

/** A tick label: thousands separators, the unit's symbol ($ before, % after). `unit` is a registry unit code or any spelling canonicalUnit knows. */
export function formatTick(v: number, decimals: number, unit = ''): string {
  const cu = canonicalUnit(unit);
  if (cu === 'proportion') {
    const d = Math.max(0, decimals - 2);
    return `${(v * 100).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
  }
  const n = v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  if (cu === 'percent_0_100' || cu === 'percent_change') return `${n}%`;
  if (cu === 'usd') return `$${n}`;
  return n;
}
