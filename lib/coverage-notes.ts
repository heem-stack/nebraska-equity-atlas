/**
 * Honest on-site flags about what a source does and does not publish (lib/coverage-notes.json), matched against metadata only:
 * an indicator's registry `source`, the domains on screen and the geography level. No component writes these sentences.
 */
import notesDoc from './coverage-notes.json';

export type CoverageNoteKind = 'latest_year_only' | 'annual_basis' | 'not_published_via_api' | 'level_not_served' | 'last_published' | 'starts_late' | 'restricted_source' | 'withdrawn';

export interface CoverageNote {
  id: string;
  kind: CoverageNoteKind;
  title: string;
  text: string;
  /** shown when ANY listed rule matches */
  applies: {
    /** substrings (case-insensitive) of the registry `source` of an indicator on screen */
    source?: string[];
    /** canonical domains on screen */
    domains?: string[];
    /** geography levels (lower case) of the search */
    levels?: string[];
  };
  evidence: string;
}

export const COVERAGE_NOTES: readonly CoverageNote[] = (notesDoc as { notes: CoverageNote[] }).notes;

export interface CoverageContext {
  /** indicator ids on screen */
  ids?: readonly string[];
  /** registry `source` texts already known for what is on screen (a caller with thousands of rows passes the few distinct sources instead of every id) */
  sources?: readonly string[];
  /** canonical domains on screen */
  domains?: readonly string[];
  /** geography level of the search ('cbsa', 'county', ...; any case) */
  level?: string | null;
  /** the loaded indicator registry; without it no source rule can match */
  registry?: { get(id: string): { source?: string; hidden?: boolean; supersededBy?: string } | undefined } | null;
}

/** The notes that apply to this screen, in file order, each once. A registry that cannot answer for an id contributes nothing (a note must never take a page down). */
export function coverageNotesFor(ctx: CoverageContext): CoverageNote[] {
  const sources: string[] = (ctx.sources ?? []).map((s) => s.toLowerCase());
  for (const id of ctx.ids ?? []) {
    try {
      const m = ctx.registry?.get(id);
      if (m && !m.hidden && !m.supersededBy && m.source) sources.push(m.source.toLowerCase());
    } catch { /* no claim */ }
  }
  const domains = new Set((ctx.domains ?? []).map((d) => d.toLowerCase()));
  const level = (ctx.level ?? '').trim().toLowerCase();
  return COVERAGE_NOTES.filter((n) => {
    const a = n.applies;
    if (a.source?.some((s) => sources.some((src) => src.includes(s.toLowerCase())))) return true;
    if (a.domains?.some((d) => domains.has(d.toLowerCase()))) return true;
    if (level && a.levels?.some((l) => l.toLowerCase() === level)) return true;
    return false;
  });
}
