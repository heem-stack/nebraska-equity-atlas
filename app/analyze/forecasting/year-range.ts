/** The first and last year present in a set of trend rows (null when there are none). */
export function trendYearRange(rows: ReadonlyArray<{ year: number }>): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (const { year } of rows) {
    if (typeof year !== 'number' || !Number.isFinite(year)) continue;
    if (year < min) min = year;
    if (year > max) max = year;
  }
  return min === Infinity ? null : { min, max };
}

/** "2015–2024", or a single year, or '' when there is no data: copy for subtitles and chart notes, always taken from the data. */
export function formatYearRange(range: { min: number; max: number } | null): string {
  if (!range) return '';
  return range.min === range.max ? String(range.min) : `${range.min}–${range.max}`;
}
