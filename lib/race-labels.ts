/**
 * What a race group is CALLED on screen, from metadata only (lib/race-group-labels.json + the indicator registry).
 *
 *  - 'Mixed/other', 'Multiracial', 'More than one race' ... are all the Census (ACS) group 'Two or more races'.
 *  - 'People of color' is never a group name (see race-label-constants.ts).
 *  - A series that serves the COMBINED Asian and Pacific Islander group under the race key 'asian' is named for what
 *    it is ('Asian and Pacific Islander combined'), by indicator and by the period of the figure.
 *
 * Every function fails closed: a registry that cannot answer, an id it does not know or a year that cannot be read
 * leaves the plain label (or the "in some years" form), it never throws and never invents a claim.
 */
import rulesDoc from './race-group-labels.json';
import { RACE_LABELS } from './canonical/race';
import {
  ASIAN_PACIFIC_ISLANDER_COMBINED_LABEL,
  PEOPLE_OF_COLOR_COMPOSITE_LABEL,
  PEOPLE_OF_COLOR_DEFINED_LABEL,
  TWO_OR_MORE_RACES_LABEL,
} from './race-label-constants';

export { ASIAN_PACIFIC_ISLANDER_COMBINED_LABEL, PEOPLE_OF_COLOR_COMPOSITE_LABEL, PEOPLE_OF_COLOR_DEFINED_LABEL, TWO_OR_MORE_RACES_LABEL };

export interface RaceGroupRule {
  id: string;
  race: string;
  label: string;
  /** idPatterns: regular expressions (source text) tested against the indicator id */
  applies: { idPrefixes?: string[]; idPatterns?: string[]; source?: string[] };
  /** a fallback rule names the group for every series no other rule of the same race matches (never matched by id or source) */
  fallback?: boolean;
  seriesName: string;
  /** the reader-facing caption */
  note: string;
  /** the combined group is what the source published for a period that STARTS before this year (null: every period) */
  startBefore: number | null;
  evidence: string;
}

export const RACE_GROUP_RULES: readonly RaceGroupRule[] = (rulesDoc as { rules: RaceGroupRule[] }).rules;

type RegistryLike = { get(id: string): { source?: string } | undefined } | null | undefined;

// ─── plain names ────────────────────────────────────────────────────────────────

/** raw labels (lower case, spaces collapsed) that name the multiracial group */
const MULTIRACIAL_LABELS = new Set([
  'mixed/other', 'mixed / other', 'mixed or other', 'mixed', 'multiracial', 'multi-racial', 'multi', 'multi.',
  'multiracial nh', 'multiracial, non-hispanic', 'multiracial non-hispanic', 'more than one race', 'multiple races',
  'two or more', 'two or more races', 'two or more races alone', 'two or more races, not hispanic',
  'two or more races, not hispanic or latino', 'two_or_more', 'two_plus', 'other/two+ races', 'other / multiracial',
  'other/multiracial', 'non-hispanic and multiple race', 'non-hispanic two or more race groups',
  'two or more race groups', 'mul', 'tom', 'mr',
]);

const PEOPLE_OF_COLOR_LABELS = new Set(['people of color', 'people_of_color', 'poc', 'minority', 'people of colour']);

const squash = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** the reader-facing name for a raw group label or an internal short label; labels of other groups come back unchanged */
export function displayRaceName(label: string | null | undefined, group?: string | null): string {
  const raw = (label ?? '').toString();
  if (group === 'multiracial') return TWO_OR_MORE_RACES_LABEL;
  if (group === 'people_of_color') return PEOPLE_OF_COLOR_COMPOSITE_LABEL;
  const k = squash(raw);
  if (MULTIRACIAL_LABELS.has(k)) return TWO_OR_MORE_RACES_LABEL;
  if (PEOPLE_OF_COLOR_LABELS.has(k)) return PEOPLE_OF_COLOR_COMPOSITE_LABEL;
  return raw;
}

// ─── combined groups ────────────────────────────────────────────────────────────

/** 2019 from 2019, '2019' or '2014-2018'; null when it cannot be read */
export function periodStartYear(year: number | string | null | undefined): number | null {
  if (typeof year === 'number') return Number.isFinite(year) ? year : null;
  if (typeof year !== 'string') return null;
  const m = /(\d{4})/.exec(year);
  return m ? Number(m[1]) : null;
}

function ruleMatchesIndicator(rule: RaceGroupRule, indicatorId: string, registry: RegistryLike): boolean {
  const id = (indicatorId ?? '').toLowerCase();
  if (rule.fallback) return false;
  if (rule.applies.idPrefixes?.some((p) => id.startsWith(p.toLowerCase()))) return true;
  if (rule.applies.idPatterns?.some((p) => { try { return new RegExp(p, 'i').test(indicatorId); } catch { return false; } })) return true;
  if (rule.applies.source?.length) {
    try {
      const src = registry?.get(indicatorId)?.source?.toLowerCase();
      if (src && rule.applies.source.some((s) => src.includes(s.toLowerCase()))) return true;
    } catch { /* no claim */ }
  }
  return false;
}

export interface RaceGroupMatch {
  rule: RaceGroupRule;
  /** true when the figure's period is known to fall in the combined years (or the rule has no year limit); false when the series is combined only in some years and this figure's year is unknown */
  certain: boolean;
}

/** the rule that renames this group for this indicator (and year, when given), or null */
export function raceGroupMatch(
  indicatorId: string | null | undefined,
  race: string | null | undefined,
  opts: { registry?: RegistryLike; year?: number | string | null } = {},
): RaceGroupMatch | null {
  if (!indicatorId || !race) return null;
  const start = periodStartYear(opts.year);
  for (const rule of RACE_GROUP_RULES) {
    if (rule.race !== race || !ruleMatchesIndicator(rule, indicatorId, opts.registry)) continue;
    if (rule.startBefore == null) return { rule, certain: true };
    if (start == null) return { rule, certain: false };
    if (start < rule.startBefore) return { rule, certain: true };
    // known year, outside the combined years: this figure is the plain group
  }
  const fallback = RACE_GROUP_RULES.find((r) => r.fallback && r.race === race);
  return fallback ? { rule: fallback, certain: true } : null;
}

function yearsText(rule: RaceGroupRule): string {
  return rule.startBefore == null ? '' : ` before ${rule.startBefore}`;
}

/**
 * The label of a race group for ONE indicator (and year). Without a registry match this is the plain label
 * (the canonical table: multiracial -> 'Two or more races'). A combined group reads 'Asian and Pacific Islander
 * combined'; when the series is combined only in some years and the year is not known, 'Asian (Asian and Pacific
 * Islander combined before 2018)'.
 */
export function raceLabelFor(
  race: string,
  opts: { indicatorId?: string | null; registry?: RegistryLike; year?: number | string | null; fallback?: string } = {},
): string {
  const m = raceGroupMatch(opts.indicatorId, race, opts);
  const plain = (RACE_LABELS as Record<string, string>)[race] ?? opts.fallback ?? race;
  if (!m) return plain;
  if (m.certain) return m.rule.label;
  return `${plain} (${m.rule.label}${yearsText(m.rule)})`;
}

// ─── captions ───────────────────────────────────────────────────────────────────

export interface RaceGroupNote {
  id: string;
  /** the rule's combined-group label */
  label: string;
  text: string;
  /** how many of the indicators given match */
  count: number;
}

/**
 * One caption per rule that matches an indicator on screen. Reads registry metadata only; an id or registry that
 * cannot answer adds nothing.
 */
export function raceGroupNotesFor(
  ids: readonly string[],
  registry?: RegistryLike,
  opts: { races?: readonly string[] } = {},
): RaceGroupNote[] {
  const races = new Set(opts.races ?? ['asian']);
  const found = new Map<string, RaceGroupNote>();
  for (const id of new Set(ids)) {
    for (const rule of RACE_GROUP_RULES) {
      if (!races.has(rule.race)) continue;
      let hit = false;
      try {
        hit = rule.fallback
          ? !RACE_GROUP_RULES.some((o) => !o.fallback && o.race === rule.race && ruleMatchesIndicator(o, id, registry))
          : ruleMatchesIndicator(rule, id, registry);
      } catch { hit = false; }
      if (!hit) continue;
      const have = found.get(rule.id);
      if (have) { have.count += 1; continue; }
      found.set(rule.id, { id: rule.id, label: rule.label, count: 1, text: rule.note });
    }
  }
  return [...found.values()];
}
