/**
 * Superseded indicators in the Grant Builder and the CNA (stat-grant-cna).
 *
 * The registry's `supersededBy` says "this id is carried under its replacement (the keeper)". That is only true where the keeper
 * really carries the same cells. Results already applies it per cell (lib/results-format.ts dropSupersededCells: "a superseded row
 * stays only where the keeper has no cell"). The Grant Builder and the CNA used to apply it to the whole id, which silently dropped
 * published values wherever the keeper is thinner than the id it replaces (e.g. acs5_c18120_employment_ratio_*: the keeper
 * wf_acs_employment_rate_* publishes the all-races row only, while the superseded id also publishes every race group).
 *
 * Rule (per geography, per indicator id + measure): the superseded series is dropped only when the keeper carries EVERY cell of it
 * (same geography, year, race group and measure; a keeper cell that is suppressed still counts, the keeper's suppression stands).
 * When even one cell has no keeper twin the whole series stays, so its ratios and its State Average reference keep working and the
 * published values are never lost. A series that is dropped is reported (never silent) by splitCoveredSuperseded.
 */

export interface SupersedeCellRow {
  indicator_id: string;
  measure?: string | null;
  geography_id?: string | null;
  year?: number | string | null;
  race_group?: string | null;
}

export interface SupersedeRegistry {
  get(id: string, measure?: string): { supersededBy?: string } | undefined;
}

export interface CoveredSeries {
  id: string;
  measure: string;
  keeper: string;
  rows: number;
}

const seriesKey = (id: string, measure: string) => `${id}\u0000${measure}`;
const cellKeyOf = (id: string, r: SupersedeCellRow) => `${id}\u0000${r.geography_id ?? ''}\u0000${r.year ?? ''}\u0000${String(r.race_group ?? '').trim()}\u0000${r.measure ?? ''}`;

/** rows kept, plus the superseded series that were dropped because their keeper carries every cell (for an excluded-with-reason list) */
export function splitCoveredSuperseded<T extends SupersedeCellRow>(
  rows: readonly T[],
  registry: SupersedeRegistry | null | undefined,
): { kept: T[]; covered: CoveredSeries[] } {
  if (!registry) return { kept: rows as T[], covered: [] };
  const keeperOf = new Map<string, string>(); // series key -> keeper id
  const keeperIds = new Set<string>();
  for (const r of rows) {
    const measure = r.measure ?? '';
    const k = seriesKey(r.indicator_id, measure);
    if (keeperOf.has(k)) continue;
    const keeper = registry.get(r.indicator_id, measure || undefined)?.supersededBy;
    if (keeper) { keeperOf.set(k, keeper); keeperIds.add(keeper); }
  }
  if (keeperOf.size === 0) return { kept: rows as T[], covered: [] };

  const keeperCells = new Set<string>();
  for (const r of rows) if (keeperIds.has(r.indicator_id)) keeperCells.add(cellKeyOf(r.indicator_id, r));

  // a series is covered only when every one of its cells has a keeper twin
  const uncovered = new Set<string>();
  const counts = new Map<string, number>();
  for (const r of rows) {
    const k = seriesKey(r.indicator_id, r.measure ?? '');
    const keeper = keeperOf.get(k);
    if (!keeper) continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
    if (!keeperCells.has(cellKeyOf(keeper, r))) uncovered.add(k);
  }
  const covered: CoveredSeries[] = [];
  for (const [k, keeper] of keeperOf) {
    if (uncovered.has(k)) continue;
    const [id, measure] = k.split('\u0000');
    covered.push({ id, measure, keeper, rows: counts.get(k) ?? 0 });
  }
  if (covered.length === 0) return { kept: rows as T[], covered };
  const dropped = new Set(covered.map((c) => seriesKey(c.id, c.measure)));
  return { kept: rows.filter((r) => !dropped.has(seriesKey(r.indicator_id, r.measure ?? ''))), covered };
}

/** the rows without the superseded series whose keeper carries every cell; the same array when nothing is dropped */
export function dropCoveredSuperseded<T extends SupersedeCellRow>(rows: readonly T[], registry: SupersedeRegistry | null | undefined): T[] {
  return splitCoveredSuperseded(rows, registry).kept;
}
