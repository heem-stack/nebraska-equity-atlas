/**
 * grant-builder-race-year-doc.ts -- the sentences and Word sections that put the race x year evidence (lib/grant-builder-race-year.ts)
 * into the needs statement: the narrative paragraph for the key figure, SECTION C2 (a race table per indicator) and SECTION C3 (the
 * key figure's trend, every race group, every period). Pure functions: the component only passes data in and prints lines out.
 */
import { REFERENCE_RACE_LABEL, periodSpan, type GapScope } from './grant-builder-gaps';
import {
  COMPOSITE_RACE_KEY,
  formatCellValue,
  raceSummarySentence,
  raceTable,
  raceTableLines,
  raceYearLabel,
  trendLines,
  trendOf,
  type IndicatorRaceYear,
} from './grant-builder-race-year';

export interface GapRef { indicator_id: string; registry_id?: string; label: string; scope?: GapScope }

export interface RaceYearEvidence {
  /** the geography's own matrix (scope = the level built) */
  local: readonly IndicatorRaceYear[];
  /** the Nebraska state matrix, for gaps that fell back to a statewide figure */
  statewide: readonly IndicatorRaceYear[];
  /** set when the registry or a shard could not be loaded: the missing detail is a failed load, not an absent series */
  loadFailure?: string;
}

const SCOPE_WORDS: Record<GapScope, string> = {
  tract: 'Census tract', zip: 'ZIP code', city: 'City', county: 'County', statewide: 'Nebraska (statewide)',
};

/**
 * The matrix entry a ranked gap was computed from: the same registry id and label, in the matrix of the gap's own scope (a statewide
 * fallback gap reads the statewide matrix). null for a figure from a legacy source file, which holds one target/reference pair only.
 */
export function findIndicatorFor(evidence: RaceYearEvidence | null | undefined, gap: GapRef): IndicatorRaceYear | null {
  if (!evidence) return null;
  const pool = (gap.scope ?? 'statewide') === 'statewide' ? evidence.statewide : evidence.local;
  const id = gap.registry_id ?? gap.indicator_id;
  const hits = pool.filter((i) => i.indicator_id === id);
  if (hits.length === 0) return null;
  return hits.find((i) => i.label === gap.label) ?? (hits.length === 1 ? hits[0] : null);
}

/**
 * "From ACS 2015-2019 to ACS 2020-2024 the Black/African American value moved from 31.2% to 28.4% (-2.8 percentage points; 2 published
 * periods of 2)." Adjacent ACS 5-year windows share four of five years, so the change is described, never tested; a group with fewer
 * than two published periods gets no change sentence.
 */
export function trendSentence(ind: IndicatorRaceYear, race: string): string | null {
  const published = trendOf(ind, race).filter((p) => p.status === 'published' && p.value != null);
  // a pooled range ("2002-2016") and a single year are different measurements: the change is stated only between periods of the newest one's span
  const lastSpan = published.length ? periodSpan(published[published.length - 1].period) : 1;
  const pts = published.filter((p) => periodSpan(p.period) === lastSpan);
  const label = race === 'ne_state_avg' ? REFERENCE_RACE_LABEL : raceYearLabel(race);
  if (pts.length < 2) return null;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const delta = (last.value as number) - (first.value as number);
  const sign = delta > 0 ? '+' : delta < 0 ? '-' : '';
  const mag =
    ind.unit === 'usd' ? `$${Math.round(Math.abs(delta)).toLocaleString('en-US')}` : `${Math.abs(delta).toFixed(1)}${ind.unit === 'percent_0_100' ? ' percentage points' : ''}`;
  const acs = /^ACS/.test(last.vintage) && !/^ACS \d{4}$/.test(last.vintage);
  return (
    `From ${first.vintage} to ${last.vintage} the ${label} value moved from ${formatCellValue(ind.meta, ind.unit, first.value as number)} ` +
    `to ${formatCellValue(ind.meta, ind.unit, last.value as number)} (${sign}${mag}; ${pts.length} published periods of ${ind.periods.length}).` +
    (first.caution || last.caution
      ? ` ${first.caution && last.caution ? 'Both the first and the last value are estimates' : first.caution ? 'The first value is an estimate' : 'The last value is an estimate'} with a wide margin of error, so the size of the change is uncertain.`
      : '') +
    (acs ? ' Overlapping 5-year ACS windows share most of their sample, so this describes the change and does not test it.' : '')
  );
}

/**
 * The narrative paragraph "race-by-race view of the key figure": every race group of the key indicator at the newest period it is
 * published, then the target group's change over time. Honest text when the key figure has no race-year data (a legacy source file).
 */
export function keyFigureRaceYearParagraph(ind: IndicatorRaceYear | null, targetRace: string | null, areaName?: string): string {
  if (!ind) {
    return 'Race-by-race and year-by-year detail is not available for the key figure above: it comes from a source file that holds one target/reference pair for one year (the Atlas has no other race groups or years for it).';
  }
  const table = raceTable(ind);
  if (!table) return `${ind.label}: no race group has a published value at this geography.`;
  const parts: string[] = [raceSummarySentence(table)];
  const t = targetRace && targetRace !== 'ne_state_avg' ? trendSentence(ind, targetRace) : null;
  if (t) parts.push(t);
  else if (targetRace && targetRace !== 'ne_state_avg') parts.push(`${raceYearLabel(targetRace)} has fewer than two published periods for ${ind.label}, so no trend is stated.`);
  parts.push(`Geography: ${SCOPE_WORDS[ind.scope]}${areaName ? ` (${areaName})` : ''}.`);
  return parts.join(' ');
}

/**
 * Word lines of the two sections that carry the all-races and all-years evidence: SECTION C2 (a race table for every indicator of
 * Section C that has race-year data) and SECTION C3 (the full trend of the key figure, every race group, every period).
 */
export function raceYearDocLines(args: {
  evidence: RaceYearEvidence | null | undefined;
  gaps: readonly GapRef[];
  keyGap: GapRef | null;
  areaName?: string;
}): string[] {
  const { evidence, gaps, keyGap, areaName } = args;
  const out: string[] = ['SECTION C2 — ALL RACE GROUPS, BY INDICATOR'];
  const seen = new Set<string>();
  for (const g of gaps) {
    const ind = findIndicatorFor(evidence, g);
    if (!ind) {
      out.push(`${g.label}: race-by-race detail is not available (the figure comes from a source file that holds one target/reference pair for one year).`, '');
      continue;
    }
    const k = `${ind.scope}|${ind.indicator_id}|${ind.measure}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const table = raceTable(ind);
    if (!table) { out.push(`${ind.label}: no race group has a published value at this geography.`, ''); continue; }
    out.push(...raceTableLines(table, areaName), '');
  }
  if (gaps.length === 0) out.push('No indicator is listed in Section C, so no race-by-race table is shown.', '');
  out.push('SECTION C3 — TREND OVER ALL YEARS (KEY FIGURE)');
  const key = keyGap ? findIndicatorFor(evidence, keyGap) : null;
  if (key) out.push(...trendLines(key, undefined, areaName));
  else out.push('The key figure has no year-by-year series in the Atlas (it comes from a source file that holds one year), so no trend is shown.');
  return out;
}

/** why the composite never carries a ratio: shown on the page, in the narrative and in the Word file */
export const COMPOSITE_NO_RATIO_SENTENCE =
  'This group overlaps the other groups and its definition is specific to the source, so no ratio or gap against the Nebraska State Average or against another group is stated.';

/**
 * The overlapping composite ('People of color') for the needs statement: its OWN published value in the key indicator, with its source-defined
 * name, and, where the same series publishes it, the White value of the same period (both as published; never a ratio, a gap or a better/worse
 * reading). null when no indicator in the evidence has a published composite value. Indicators in the program's subject area are preferred,
 * then those whose series also publish White, then the newest period, then alphabetical (so the choice is deterministic).
 */
export function compositeFigureParagraph(
  evidence: RaceYearEvidence | null | undefined,
  opts: { inSubject?: (ind: IndicatorRaceYear) => boolean; areaName?: string } = {},
): string | null {
  if (!evidence) return null;
  const pools = evidence.local === evidence.statewide ? [evidence.local] : [evidence.local, evidence.statewide];
  type Pick = { ind: IndicatorRaceYear; label: string; value: number; vintage: string; year: number; white: number | null; subject: boolean };
  const picks: Pick[] = [];
  for (const pool of pools) {
    for (const ind of pool) {
      if (!ind.races.some((r) => r.race === COMPOSITE_RACE_KEY)) continue;
      const table = raceTable(ind);
      const row = table?.rows.find((r) => r.race === COMPOSITE_RACE_KEY);
      if (!table || !row || row.status !== 'published' || row.value == null) continue;
      const w = table.rows.find((r) => r.race === 'white');
      picks.push({
        ind, label: row.label.replace(/\s*\(overlaps the groups above\)\s*$/, ''), value: row.value, vintage: table.vintage, year: ind.periods.find((x) => x.period === table.period)?.year ?? 0,
        white: w && w.status === 'published' && w.value != null ? w.value : null,
        subject: opts.inSubject ? opts.inSubject(ind) : true,
      });
    }
    if (picks.length) break; // the geography's own matrix wins over the statewide fallback
  }
  if (picks.length === 0) return null;
  picks.sort((a, b) => Number(b.subject) - Number(a.subject) || Number(b.white != null) - Number(a.white != null) || b.year - a.year || a.ind.label.localeCompare(b.ind.label) || a.ind.measure.localeCompare(b.ind.measure));
  const p = picks[0];
  const where = `${SCOPE_WORDS[p.ind.scope]}${opts.areaName && p.ind.scope !== 'statewide' ? ` (${opts.areaName})` : ''}`;
  return (
    `${p.label}: ${formatCellValue(p.ind.meta, p.ind.unit, p.value)} for ${p.ind.label}, ${p.vintage}. ` +
    (p.white != null ? `The same series publishes White at ${formatCellValue(p.ind.meta, p.ind.unit, p.white)} for the same period. ` : '') +
    `Geography: ${where}. Source: ${p.ind.source || 'Nebraska Equity Atlas'}. ${COMPOSITE_NO_RATIO_SENTENCE}`
  );
}
