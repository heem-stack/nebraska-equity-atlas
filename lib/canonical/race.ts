export type CanonicalRace =
  | 'white' | 'black' | 'hispanic' | 'asian' | 'aian' | 'nhpi' | 'multiracial' | 'all';

export type RaceResolution = {
  race: CanonicalRace;
  label: string;
  /** false when the input matched nothing and we fell through to a best-effort guess — callers
   *  that need to distinguish "confidently resolved" from "guessed" check this (e.g. a
   *  race-coverage counter should exclude non-confident rows, not count every non-null race
   *  value as a real race group). */
  confident: boolean;
};

const DISPLAY_LABEL: Record<CanonicalRace, string> = {
  white: 'White',
  black: 'Black',
  hispanic: 'Hispanic',
  asian: 'Asian',
  aian: 'American Indian / Alaska Native',
  nhpi: 'Native Hawaiian / Pacific Islander',
  multiracial: 'Multiracial',
  all: 'All Races',
};

/**
 * Numeric race codes — the single verified-correct mapping (01=white, 02=black), matching
 * results-client.tsx's RACETH_CODE_MAP and confirmed against docs/staging-regen-commands.md's
 * direct DuckDB query plus the arrest-given-stop rate pattern in
 * geo_indicators_justice_canonical.json (code 01=0.982%, code 02=3.349% — consistent with White
 * having the lower post-stop-arrest rate). This deliberately does NOT reuse lib/data.ts's old
 * RACE_CODE_TO_GROUP numeric entries ('01'='black'), which were confirmed dead code carrying the
 * wrong direction.
 */
const CODE_MAP: Record<string, CanonicalRace> = {
  '0': 'all', '00': 'all',
  '1': 'white', '01': 'white',
  '2': 'black', '02': 'black',
  '3': 'hispanic', '03': 'hispanic',
  '4': 'asian', '04': 'asian',
  '5': 'aian', '05': 'aian',
  '6': 'nhpi', '06': 'nhpi',
  '7': 'multiracial', '07': 'multiracial',
  '8': 'asian', '08': 'asian',
  '9': 'nhpi', '09': 'nhpi',
};

// Letter/abbreviation codes seen in canonical_extended_allrace.json's race_code and lib/data.ts's
// RACE_CODE_TO_GROUP (consolidated; numeric '01'-'06' deliberately excluded — see CODE_MAP above
// for the one correct numeric table).
const LETTER_CODE_MAP: Record<string, CanonicalRace> = {
  b: 'black', bla: 'black', bk: 'black', bl: 'black',
  w: 'white', wnh: 'white', whi: 'white', w_nh: 'white',
  h: 'hispanic', his: 'hispanic', hi: 'hispanic',
  a: 'asian', asi: 'asian', asian: 'asian', aapi: 'asian', as: 'asian',
  i: 'aian', aia: 'aian', aian: 'aian', ai: 'aian',
  p: 'nhpi', nhp: 'nhpi', nhpi: 'nhpi', pi: 'nhpi',
  mul: 'multiracial', two_plus: 'multiracial', m: 'multiracial', mu: 'multiracial',
  all: 'all', tot: 'all',
};

/**
 * Every label string seen across canonical_extended_allrace.json's race_group/race_label
 * (~20 variants), lib/data.ts's RACE_LABEL_TO_GROUP (~40 variants), and results-client.tsx's
 * RACE_ALIASES (~25 variants) — consolidated into one table. Keys are lowercase, trimmed.
 */
const LABEL_MAP: Record<string, CanonicalRace> = {
  // Black
  black: 'black', 'black alone': 'black', 'black, non-hispanic': 'black',
  'black or african american': 'black', 'african american': 'black',
  'black/african american': 'black', 'black alone, not hispanic': 'black',
  'black alone, not hispanic or latino': 'black',
  // White
  white: 'white', 'white alone': 'white', 'white, non-hispanic': 'white',
  'white alone, not hispanic': 'white', 'white, not hispanic': 'white',
  'non-hispanic white': 'white', 'white alone, non-hispanic': 'white',
  'white alone non-hispanic': 'white', 'white alone, not hispanic or latino': 'white',
  // Hispanic
  hispanic: 'hispanic', 'hispanic or latino': 'hispanic', 'hispanic, all races': 'hispanic',
  latinx: 'hispanic', latino: 'hispanic', latina: 'hispanic',
  'latin american': 'hispanic', 'hispanic (any race)': 'hispanic',
  'hispanic or latino (any race)': 'hispanic', 'hispanic/latino': 'hispanic',
  // Asian
  asian: 'asian', 'asian alone': 'asian', 'asian or pacific islander': 'asian',
  'asian + pacific islander': 'asian', 'asian + nhpi': 'asian',
  'asian alone, not hispanic': 'asian', 'asian american': 'asian',
  // AIAN
  'american indian and alaska native': 'aian', aian: 'aian', 'aian alone': 'aian',
  'american indian': 'aian', 'american indian/alaska native': 'aian',
  'american indian / alaska native': 'aian', 'american indian/alaska native alone': 'aian',
  'american indian / alaska native alone': 'aian', 'native american': 'aian',
  'alaska native': 'aian', 'aian alone, not hispanic': 'aian',
  // NHPI
  nhpi: 'nhpi', 'native hawaiian / pacific islander': 'nhpi',
  'native hawaiian/pacific islander': 'nhpi', 'native hawaiian / pacific islander alone': 'nhpi',
  'nhpi alone, not hispanic': 'nhpi', 'pacific islander': 'nhpi',
  // Multiracial
  'two or more races': 'multiracial', multiracial: 'multiracial',
  'two or more races, not hispanic': 'multiracial', 'multiple races': 'multiracial',
  'other/two+ races': 'multiracial', 'mixed/other': 'multiracial',
  // All
  'all races': 'all', all: 'all',
};

// Labels that are NOT one of the 8 canonical groups and have no good mapping. Kept OUT of
// LABEL_MAP deliberately: silently folding these into 'all' hides them from disparity analysis
// AND from coverage counts without a signal. resolveRace() returns confident=false for these.
const UNRESOLVED_LABELS = new Set(['some other race alone', 'unknown/not reported', 'other', 'unknown']);

function isNumericCode(s: string): boolean {
  return /^\d{1,2}$/.test(s.trim());
}

/**
 * Single normalization entry point for ANY raw race value seen anywhere in the pipeline or app:
 * numeric codes ('01', 1), letter codes ('BLA'), or label strings ('Black alone'). This is the
 * fix point for the raceth_label="01" literal-code bug: a numeric string passed in — whether it
 * arrived as the "code" or was mistakenly stuffed into the "label" field by the pipeline — is
 * detected by isNumericCode() and routed to CODE_MAP, not treated as an unrecognized label that
 * falls through to itself.
 */
export function normalizeRace(raw: string | number | null | undefined): RaceResolution {
  if (raw == null) return { race: 'all', label: DISPLAY_LABEL.all, confident: false };
  const s = String(raw).trim();
  const lower = s.toLowerCase();

  if (isNumericCode(s)) {
    const race = CODE_MAP[s];
    if (race) return { race, label: DISPLAY_LABEL[race], confident: true };
    return { race: 'all', label: s, confident: false };
  }
  if (LABEL_MAP[lower]) {
    const race = LABEL_MAP[lower];
    return { race, label: DISPLAY_LABEL[race], confident: true };
  }
  if (LETTER_CODE_MAP[lower]) {
    const race = LETTER_CODE_MAP[lower];
    return { race, label: DISPLAY_LABEL[race], confident: true };
  }
  if (UNRESOLVED_LABELS.has(lower)) {
    return { race: 'all', label: s, confident: false };
  }
  return { race: 'all', label: s, confident: false };
}

/** Convenience for the common case — most call sites just want the slug. */
export function raceSlug(raw: string | number | null | undefined): CanonicalRace {
  return normalizeRace(raw).race;
}
