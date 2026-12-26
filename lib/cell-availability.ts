/**
 * Why a table cell is empty, from the two availability files the data pipeline writes next to the shards:
 *
 *   public/data/published_by_race.json   ids[indicator_id][level][race_group] = rows with a numeric, non-suppressed value in the shards
 *   public/data/suppression_summary.json ids[indicator_id][level][race_group] = { suppressed, reasons: { <reason>: n } }
 *                                        (the suppressed-only rows are kept out of the shards to hold the shard budget)
 *
 * A cell with no value is one of:
 *   - suppressed by the source for small numbers        ("Suppressed by the source (small numbers)")
 *   - withheld by the atlas because the margin of error is larger than the estimate can carry
 *   - the source returned no estimate / the group has no residents there / the value is top-coded
 *   - not published by the source for this group at this level at all
 *   - published for the group elsewhere, but not for this place or year
 *
 * Nothing here is typed per indicator: the state comes from the files, so a new indicator is described the moment the pipeline lists it.
 * While the files are not loaded (or an id is missing from both and the files did load) the answer is 'unknown' / 'not_published' respectively
 * and callers print the plain dash, never a claim the data has not made.
 */

export type CellAvailabilityKind =
  | 'published_elsewhere'
  | 'suppressed_small_numbers'
  | 'withheld_high_moe'
  | 'no_estimate'
  | 'no_residents'
  | 'top_coded'
  | 'not_published'
  | 'unknown';

export interface CellAvailability {
  kind: CellAvailabilityKind;
  /** The sentence for the cell's title and aria-label. */
  text: string;
  /** A few words printed under the dash, '' when the dash alone is the honest answer. */
  short: string;
}

interface SuppressionEntry { suppressed?: number; reasons?: Record<string, number> }
type LevelRaceMap<T> = Record<string, Record<string, T>>;

export interface AvailabilityData {
  published: Record<string, LevelRaceMap<number>>;
  suppressed: Record<string, LevelRaceMap<SuppressionEntry | number>>;
}

/** Reason strings written by the pipeline -> what they mean for a reader. Unknown reasons are treated as small-number suppression only when they say so. */
function classifyReason(reason: string): Exclude<CellAvailabilityKind, 'published_elsewhere' | 'not_published' | 'unknown'> {
  const r = reason.toLowerCase();
  if (r.startsWith('api_no_estimate') || /race_mapping_error|pending_regeneration/.test(r)) return 'no_estimate';
  if (r.startsWith('high_moe')) return 'withheld_high_moe';
  if (r.startsWith('zero_population')) return 'no_residents';
  if (r.startsWith('top-coded')) return 'top_coded';
  // low_n, "source_suppressed ...", "distribution has hidden cells ...", "fewer than 100 visible births": a count too small to publish
  return 'suppressed_small_numbers';
}

const TEXT: Record<CellAvailabilityKind, { text: string; short: string }> = {
  suppressed_small_numbers: { text: 'Suppressed by the source (small numbers)', short: 'Suppressed' },
  withheld_high_moe: { text: 'Withheld: the margin of error is too large for the estimate to be reported', short: 'Withheld' },
  no_estimate: { text: 'No estimate for this group: the source returned none, or its figure is withheld pending a correction', short: 'No estimate' },
  no_residents: { text: 'No residents of this group are counted here, so no rate exists', short: 'No residents' },
  top_coded: { text: 'Top-coded by the source: the exact value is not published', short: 'Top-coded' },
  not_published: { text: 'Not published by the source for this group', short: 'Not published' },
  published_elsewhere: { text: 'No value for this place and year; the source publishes this group for other places or years', short: '' },
  unknown: { text: '', short: '' },
};

const numberOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function suppressedCount(e: SuppressionEntry | number | undefined): number {
  if (e == null) return 0;
  return typeof e === 'number' ? numberOf(e) : numberOf(e.suppressed);
}

/** Dominant reason class among the reasons recorded for this cell. */
function dominantKind(e: SuppressionEntry | number | undefined): CellAvailabilityKind {
  if (e == null || typeof e === 'number') return 'suppressed_small_numbers';
  const tally = new Map<CellAvailabilityKind, number>();
  for (const [reason, n] of Object.entries(e.reasons ?? {})) {
    const k = classifyReason(reason);
    tally.set(k, (tally.get(k) ?? 0) + numberOf(n));
  }
  let best: CellAvailabilityKind = 'suppressed_small_numbers';
  let bestN = -1;
  for (const [k, n] of tally) if (n > bestN) { best = k; bestN = n; }
  return best;
}

/**
 * Describe an empty cell for one indicator x level x race group. `data` null (files not loaded yet) -> 'unknown'.
 * Call only for a cell that has no value; a cell with a value needs no explanation.
 */
export function cellAvailability(data: AvailabilityData | null, indicatorId: string, level: string, race: string): CellAvailability {
  if (!data) return { kind: 'unknown', ...TEXT.unknown };
  const published = numberOf(data.published[indicatorId]?.[level]?.[race]);
  const supp = data.suppressed[indicatorId]?.[level]?.[race];
  if (published > 0) return { kind: 'published_elsewhere', ...TEXT.published_elsewhere };
  if (suppressedCount(supp) > 0) {
    const kind = dominantKind(supp);
    return { kind, ...TEXT[kind] };
  }
  // the pipeline knows this indicator and shipped no value and no suppressed row for this group at this level
  if (data.published[indicatorId] || data.suppressed[indicatorId]) return { kind: 'not_published', ...TEXT.not_published };
  return { kind: 'unknown', ...TEXT.unknown };
}

type FetchJson = (url: string) => Promise<unknown>;

let cached: Promise<AvailabilityData | null> | null = null;

/** Both files, once per page; null when either cannot be read (the table then prints a plain dash). */
export function loadCellAvailability(fetchJson: FetchJson): Promise<AvailabilityData | null> {
  if (!cached) {
    cached = Promise.all([fetchJson('/data/published_by_race.json'), fetchJson('/data/suppression_summary.json')])
      .then(([p, s]) => {
        const pub = (p as { ids?: AvailabilityData['published'] } | null)?.ids;
        const sup = (s as { ids?: AvailabilityData['suppressed'] } | null)?.ids;
        if (!pub || !sup) return null;
        return { published: pub, suppressed: sup };
      })
      .catch(() => null);
  }
  return cached;
}

/** Test seam: forget the cached files. */
export function resetCellAvailabilityCache(): void {
  cached = null;
}

/**
 * The line a card prints for a figure it cannot show for a county or city: "Not published for <place> for <group> -- <why>", with the reason from the
 * pipeline's availability files. Null when the files are not loaded or do not know the series (the caller keeps its generic wording).
 */
export function unpublishedFigureLine(data: AvailabilityData | null, indicatorId: string, level: string, raceSlug: string, place: string, groupLabel: string): string | null {
  const a = cellAvailability(data, indicatorId, level, raceSlug);
  if (a.kind === 'unknown' || !a.text) return null;
  return `Not published for ${place} for ${groupLabel} \u2014 ${a.text}`;
}

/**
 * The groups a chart has no line for, each with why (suppressed by the source for small numbers, not published, ...): one entry per group whose
 * availability the files can state. Groups with a line, and groups the files know nothing about, are left out (nothing is claimed).
 */
export function groupsWithoutLine(
  data: AvailabilityData | null, indicatorId: string, level: string, races: readonly string[], plotted: ReadonlySet<string>, label: (race: string) => string,
): Array<{ race: string; label: string; kind: CellAvailabilityKind; text: string }> {
  const out: Array<{ race: string; label: string; kind: CellAvailabilityKind; text: string }> = [];
  for (const race of races) {
    if (plotted.has(race)) continue;
    const a = cellAvailability(data, indicatorId, level, race);
    if (a.kind === 'unknown' || !a.text) continue;
    out.push({ race, label: label(race), kind: a.kind, text: a.text });
  }
  return out;
}
