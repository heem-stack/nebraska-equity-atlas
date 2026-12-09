import type { IndicatorRow } from './types';

export function computeEquityGapScore(rows: IndicatorRow[]): number {
  const black = rows.filter(r => r.race_group === 'black');
  const white = rows.filter(r => r.race_group === 'white');
  const ratios = black.map(b => {
    const w = white.find(r => r.indicator_id === b.indicator_id);
    if (!w || !w.value || !b.value) return null;
    return b.value / w.value;
  }).filter((r): r is number => r !== null);
  if (ratios.length === 0) return 0;
  const avg = ratios.reduce((a, b) => a + b, 0) / ratios.length;
  return Math.max(0, Math.min(100, Math.round((avg - 1) / 2 * 100)));
}
