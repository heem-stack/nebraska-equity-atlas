import type { DecodedRow } from '@/lib/geo-shard';

/**
 * The figures of one series for the selected geography (R-2 a10): one year, one entry per race group published in that year.
 * The year is the newest in which any group is published. A group suppressed or absent in that year gets no entry; it is never filled from
 * an older year (an old figure next to a new one reads as a gap between groups that is really a gap between years).
 */
export const RACE_ORDER = ['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'] as const;

export interface TopicFigureGroup {
  race: string;
  value: number;
  moe?: number;
  numerator?: number;
  qualityFlag?: string;
  denominator?: number;
  se?: number;
}
/** year: the end year used to find the newest (a 5-year window "2019-2023" counts as 2023); yearLabel: what the row says ("2019-2023") */
export interface TopicFigure { id: string; year: number | null; yearLabel: string | null; groups: TopicFigureGroup[] }

/** the end year of a row's year: 2022, "2022", or a window such as "2019-2023" (2023); null when it has none */
const endYear = (y: number | string): number | null => {
  const m = /(\d{4})\D*$/.exec(String(y));
  return m ? Number(m[1]) : null;
};

export function headlineFigure(rows: readonly DecodedRow[], id: string): TopicFigure {
  const published = rows.filter((r) => r.indicator_id === id && !r.suppressed && r.value != null && (RACE_ORDER as readonly string[]).includes(r.race_group));
  const years = published.map((r) => endYear(r.year)).filter((y): y is number => y != null);
  if (published.length === 0 || years.length === 0) return { id, year: null, yearLabel: null, groups: [] };
  const year = Math.max(...years);
  const groups: TopicFigureGroup[] = [];
  let yearLabel: string | null = null;
  for (const race of RACE_ORDER) {
    const r = published.find((x) => x.race_group === race && endYear(x.year) === year);
    if (!r) continue;
    yearLabel = yearLabel ?? String(r.year);
    groups.push({ race, value: r.value as number, moe: r.moe, numerator: r.numerator, denominator: r.denominator, se: r.se, qualityFlag: r.quality_flag });
  }
  return { id, year, yearLabel, groups };
}
