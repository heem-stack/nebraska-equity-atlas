/**
 * Nebraska population by race, 2010 and 2020 decennial census (PL 94-171 redistricting file, table P2: Hispanic or Latino, and not
 * Hispanic or Latino by race). Verified against api.census.gov (2010/dec/pl P002001-P002011, 2020/dec/pl P2_001N-P2_011N) on 2026-12-23:
 * race groups are NON-HISPANIC, race alone (Multiracial = two or more races); Hispanic is any race. These are the same numbers as the
 * state shard's dec_pl94171_population rows; __tests__/stat-ui-dm1-growth.test.tsx fails if the two ever differ.
 *
 * They replace the hand-typed "Approx. +12%" growth text the DM-1 card printed when the DEM002 series is unavailable (Black was +16.6%, not
 * +12%; Hispanic +40.2%, not +28%).
 */
export interface DecennialPop { y2010: number; y2020: number }

export const DECENNIAL_POP: Readonly<Record<string, DecennialPop>> = {
  all: { y2010: 1826341, y2020: 1961504 },
  white: { y2010: 1499753, y2020: 1484687 },
  black: { y2010: 80959, y2020: 94405 },
  hispanic: { y2010: 167405, y2020: 234715 },
  asian: { y2010: 31919, y2020: 52359 },
  aian: { y2010: 14797, y2020: 15051 },
  nhpi: { y2010: 966, y2020: 1318 },
  multiracial: { y2010: 28426, y2020: 72634 },
  other: { y2010: 2116, y2020: 6335 },
};

export const DECENNIAL_SOURCE = 'U.S. Census Bureau, 2010 and 2020 Decennial Census PL 94-171 Redistricting Data, table P2 (race groups are non-Hispanic and race alone; Hispanic is any race)';

/** percent change 2010 to 2020, to full precision (round once, at display); null for a group without counts */
export function decennialGrowthPct(race: string): number | null {
  const p = DECENNIAL_POP[race];
  return p && p.y2010 > 0 ? (p.y2020 / p.y2010 - 1) * 100 : null;
}

/** "+16.6% (80,959 in 2010 to 94,405 in 2020; Census PL 94-171, non-Hispanic race alone)" for a group, or null when the group has no counts */
export function decennialGrowthText(race: string): string | null {
  const p = DECENNIAL_POP[race];
  const g = decennialGrowthPct(race);
  if (!p || g == null) return null;
  const basis = race === 'hispanic' ? 'Hispanic, any race' : 'non-Hispanic, race alone';
  return `${g > 0 ? '+' : ''}${g.toFixed(1)}% (${p.y2010.toLocaleString('en-US')} in 2010 to ${p.y2020.toLocaleString('en-US')} in 2020; Census PL 94-171, ${basis})`;
}
