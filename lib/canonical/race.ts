/**
 * Canonical race/ethnicity normalization — rebuilt against `fix/main-canonical-reconciliation`.
 *
 * Rebuilt from scratch against this branch's real data, not ported from the
 * phase-1-foundation-canonical branch's version. Key differences discovered here:
 *  - canonical_extended_allrace.json: 3051/3093 rows (98.6%) carry NEITHER
 *    `race_code` nor `race_label` — only a plain-text `race_group` field
 *    (e.g. "All races", "White alone", "black"). lib/data.ts's mapRaceCode()
 *    ignored that field and crashed (see lib/data.ts fix in the same commit).
 *  - geo_indicators_justice_canonical.json already carries correct
 *    `raceth_label` text ("White", "Black", ...) and a pre-resolved
 *    `race_group` field on this branch — the "raceth_label literal '01'"
 *    defect from the prior branch does not reproduce here; the numeric
 *    `raceth` code ('01'='White', '02'='Black', confirmed again via the
 *    Arrest-Given-Stop rate pattern: 01=0.982% < 02=3.349%) is carried
 *    alongside the already-correct label, so nothing downstream needs to
 *    decode the numeric code at all.
 */

import { PEOPLE_OF_COLOR_COMPOSITE_LABEL, TWO_OR_MORE_RACES_LABEL } from '../race-label-constants';

export type CanonicalRace =
  | 'white'
  | 'black'
  | 'hispanic'
  | 'asian'
  | 'aian'
  | 'nhpi'
  | 'multiracial'
  | 'people_of_color'
  | 'other'
  | 'all';

export type RaceResolution = {
  race: CanonicalRace | undefined;
  label: string;
  confident: boolean;
};

// Short abbreviation codes seen in the staging fork files (forkA-forkE).
// Numeric '01'-'06' is included for forward compatibility with any future
// source that encodes raceth as a bare numeric code; direction confirmed via
// geo_indicators_justice_canonical.json's raceth/raceth_label/value triples.
const CODE_MAP: Record<string, CanonicalRace> = {
  B: 'black', BLA: 'black',
  W: 'white', WNH: 'white', WHI: 'white', W_NH: 'white',
  H: 'hispanic', HIS: 'hispanic',
  A: 'asian', ASI: 'asian', ASIAN: 'asian', AAPI: 'asian',
  I: 'aian', AIA: 'aian', AIAN: 'aian',
  P: 'nhpi', NHP: 'nhpi', NHPI: 'nhpi',
  MUL: 'multiracial', TWO_PLUS: 'multiracial', M: 'multiracial',
  ALL: 'all', OTHER: 'other',
  '01': 'white', '02': 'black', '03': 'hispanic',
  '04': 'asian', '05': 'aian', '06': 'nhpi',
};

// Free-text labels seen in race_label and (on this branch) race_group fields.
// 2026-12-18: exported (was a private const) so lib/data.ts's mapRaceCode()/mapRacethlabel() --
// the table results-client.tsx's real mapRaw() path actually calls for any row with a text
// race_label/raceth_label -- can consult it as a fallback. Found via the full-data-access audit:
// this file's own normalizeRace()/LABEL_MAP is never imported by results-client.tsx at all (it
// imports only getRaceLabel/isKnownRace from here), so a label fix landed only in this table
// (e.g. 'american indian, alaska native, or indigenous' below) silently did nothing live -- the
// Results page kept using lib/data.ts's separate RACE_LABEL_TO_GROUP, which didn't have it.
export const LABEL_MAP: Record<string, CanonicalRace> = {
  'black alone': 'black',
  black: 'black',
  'black or african american': 'black',
  'black alone, not hispanic': 'black',
  'black alone, not hispanic or latino': 'black',
  'black or african american alone, not hispanic or latino': 'black',
  'white alone': 'white',
  white: 'white',
  'white alone, not hispanic': 'white',
  'white alone, non-hispanic': 'white',
  'white alone non-hispanic': 'white',
  'white alone, not hispanic or latino': 'white',
  'hispanic or latino': 'hispanic',
  'hispanic (any race)': 'hispanic',
  'hispanic or latino (any race)': 'hispanic',
  hispanic: 'hispanic',
  latino: 'hispanic',
  'asian alone': 'asian',
  asian: 'asian',
  'asian + pacific islander': 'asian',
  'asian + nhpi': 'asian',
  'asian alone, not hispanic': 'asian',
  'asian alone, not hispanic or latino': 'asian',
  'asian american': 'asian',
  'american indian/alaska native alone': 'aian',
  aian: 'aian',
  'american indian / alaska native': 'aian',
  'american indian / alaska native alone': 'aian',
  'american indian and alaska native alone, not hispanic or latino': 'aian',
  'native american': 'aian',
  'aian alone, not hispanic': 'aian',
  'american indian': 'aian',
  nhpi: 'nhpi',
  'native hawaiian / pacific islander': 'nhpi',
  'native hawaiian / pacific islander alone': 'nhpi',
  'native hawaiian and other pacific islander alone, not hispanic or latino': 'nhpi',
  'nhpi alone, not hispanic': 'nhpi',
  'pacific islander': 'nhpi',
  'two or more races': 'multiracial',
  multiracial: 'multiracial',
  'two or more races, not hispanic': 'multiracial',
  'two or more races, not hispanic or latino': 'multiracial',
  'multiple races': 'multiracial',
  'other/two+ races': 'multiracial',
  'other/multiracial': 'multiracial',
  'mixed/other': 'multiracial',
  'all races': 'all',
  all: 'all',
  total: 'all',
  // Bare short forms seen in budget_state_appropriations.json's `race` field
  // (flagged by interpretability-audit: 'multi' wasn't recognized by either
  // table, only the full word 'multiracial'/'two or more races' was).
  // 'other' had the same gap, found while verifying — the value 'other' was
  // only ever a LABEL_MAP *target*, never a recognized bare key itself.
  multi: 'multiracial',
  'some other race alone': 'other',
  // 'unknown / not reported / not recorded' are NOT a race (data-standard s3): deliberately unmapped so they stay out of the 9 groups and out of Other
  other: 'other',
  poc: 'people_of_color',
  'people of color': 'people_of_color',

  /**
   * 2026-12-17: downloads-audit live-reproduced a severe bug from this table's gaps — selecting
   * "White" only on an Economics/trends. indicator returned 0 rows instead of 23, because the
   * real label 'White (Non-Hispanic)' matched none of the keys above and normalizeRace()
   * returned undefined, which then matches NO race filter at all (not even "all"). Scanned every
   * unresolved raw raceth_label/race_label string across every wired domain file (Economics,
   * Health, Housing, Social Justice, Criminal Justice, Demographics) — up to 89% of rows in some
   * domains were silently excluded from every non-default race selection this way. These are the
   * slash-joined / parenthetical / comma-variant / "and"-joined spellings found, each confirmed
   * to mean one of the existing CanonicalRace values (not a new judgment call).
   *
   * Deliberately NOT added here (need a human/provenance decision, not a table entry):
   * 'All Students' (not a race label), 'Minority' (Housing, 27 rows — ambiguous whether it means
   * people_of_color or something narrower), and the bare code '07' (Social Justice, 32 rows —
   * CODE_MAP above only defines 01-06; no codebook reference to confirm what 07 represents).
   */
  'american indian and alaska native': 'aian',
  'native hawaiian and other pacific islander': 'nhpi',
  'white (non-hispanic)': 'white',
  'white nh': 'white',
  'american indian or alaska native': 'aian',
  'white, non-hispanic': 'white',
  'black/african american': 'black',
  'hispanic/latino': 'hispanic',
  'american indian/alaska native': 'aian',
  'native hawaiian/pacific islander': 'nhpi',
  'black, non-hispanic': 'black',
  'asian, non-hispanic': 'asian',
  'american indian or alaskan native, non-hispanic': 'aian',
  'native hawaiian or pacific islander, non-hispanic': 'nhpi',
  'multiracial, non-hispanic': 'multiracial',
  'ne state avg': 'all',
  'black nh': 'black',
  'white non-hispanic': 'white',
  'american indian, alaska native, or indigenous': 'aian',
  'asian or asian american': 'asian',
  'black, african american, or african': 'black',
  'hispanic/latina/e/o only': 'hispanic',
  'total / all races': 'all',
  'other / multiracial': 'multiracial',

  /**
   * 2026-12-17: pipeline-etl-audit's year/race/geo completeness sweep (the user's "full access
   * to all data" round) found 28 more real, unambiguous spellings this table still missed, found
   * by re-running downloads-audit's same unresolved-label scan across all 14 domainFiles buckets
   * (not just the 6 the 4305ed5 pass covered) with per-row domain filtering on the shared
   * canonical_extended.json / canonical_trends_allrace.json / geo_city_data.json files (those files mix
   * several domains' rows together; counting them unfiltered was this script's own first-draft
   * bug, caught before any of these numbers were trusted). Two are high-impact: 'overall' (6,699
   * ZCTA rows — Child Opportunity Index composite scores, which carry no race breakdown at all;
   * confirmed every row in geo_indicators_zcta_economics.json/zcta_housing.json is raceth_label
   * "Overall" with code "1", a different single-purpose codebook than the 01-06 CODE_MAP above,
   * so this is safe to resolve via the label path only) and 'multiracial nh' (923 rows across
   * social_services and demographics). 'ne_state_avg' (50 rows, canonical_trends_allrace.json)
   * is the literal underscore spelling of the already-mapped 'ne state avg' — confirmed it was
   * reaching normalizeRace() unresolved despite getRaceLabel()/isKnownRace() already special-
   * casing the string 'ne_state_avg' as a *display* fallback; that special case never fixed the
   * underlying *filter* path, since normalizeRace() returned race: undefined for it, which
   * matches no filter at all, 'all' included. The 12 child_family_welfare (KIDS COUNT) entries
   * are a new domain for this table — no prior pass scanned it; their race_group values are
   * long government-report phrasing ('Non-Hispanic White alone', 'Asian and Pacific Islander',
   * etc.), each matched to the existing CanonicalRace it unambiguously names, following the
   * combined Asian+Pacific-Islander precedent this table already set ('asian + pacific islander'
   * above, 'AAPI' in CODE_MAP) rather than treating it as a new judgment call.
   *
   * Deliberately left out, same reasons the 4305ed5 pass gave for their siblings: 'Minority'
   * (Housing) and 'Asian/P.I.' were flagged by that pass as ambiguous-target cases, but 'Asian/
   * P.I.' actually matches the Asian+PI precedent above and IS added here; 'Total less than 18'
   * (child_family_welfare, 52 rows) is an age-group total, not a race label, matching the 'All
   * Students' precedent above; the bare codes '07', '08', '09' (social_justice, 32/24/24 rows)
   * remain unmapped -- CODE_MAP only defines 01-06 and there is still no codebook reference
   * confirming what these three represent.
   */
  'native hawaiian or other pacific islander': 'nhpi',
  'more than one race': 'multiracial',
  'aian alone': 'aian',
  'nhpi alone': 'nhpi',
  'white alone nh': 'white',
  'black alone nh': 'black',
  'am. indian': 'aian',
  'asian/p.i.': 'asian',
  'asian or pacific islander': 'asian',
  'other race': 'other',
  white_nh: 'white',
  'multiracial nh': 'multiracial',
  overall: 'all',
  'other/unknown': 'other',
  ne_state_avg: 'all',
  'asian and pacific islander': 'asian',
  'non-hispanic white': 'white',
  'non-hispanic white alone': 'white',
  'non-hispanic black alone': 'black',
  'non-hispanic american indian or alaska native alone': 'aian',
  'non-hispanic asian alone': 'asian',
  'non-hispanic native hawaiian and other pacific islander alone': 'nhpi',
  'non-hispanic two or more race groups': 'multiracial',
  'american indian non-hispanic': 'aian',
  'asian/native hawaiian/other pacific islander non-hispanic': 'asian',
  'black/african american non-hispanic': 'black',
  'multiple races, non-hispanic': 'multiracial',

  /**
   * 2026-12-17: downloads-audit found nea_demographics_enrollment_2025 (97,818 rows — the single
   * largest indicator in the whole catalog) uses 14 labels that conflate race AND sex ("White
   * Female", "Black Male", etc.), confirmed to be the ONLY labels in the file (no plain race
   * label or Total/All row exists anywhere in it). Every one of these rows previously resolved
   * to race: undefined, which matches no race filter at all — not even "All Races" showed them
   * under a specific selection, only the allRacesSelected fast-path (which skips the race-match
   * check entirely) made them visible.
   *
   * The user was asked directly (this was the deferred decision the comment above and
   * downloads-audit's own report both flagged) and chose: map each label to its race only,
   * dropping the sex dimension, rather than wait on a schema change. This means a "White Female"
   * row and a "White Male" row both become plain "White" rows with no deduplication between them
   * — if this indicator is ever shown as a per-geography count rather than a rate, a consumer
   * that sums "White" rows for one geography/year will double-count (once per sex) rather than
   * undercount. No other indicator in the catalog uses this label scheme (confirmed: these 14
   * strings appear nowhere else in any wired file), so this is a self-contained, low-risk change.
   */
  'white female': 'white',
  'white male': 'white',
  'black female': 'black',
  'black male': 'black',
  'hispanic female': 'hispanic',
  'hispanic male': 'hispanic',
  'asian female': 'asian',
  'asian male': 'asian',
  'aian female': 'aian',
  'aian male': 'aian',
  'nhpi female': 'nhpi',
  'nhpi male': 'nhpi',
  'multiracial female': 'multiracial',
  'multiracial male': 'multiracial',
  // geo_indicators_health_nchs_mortality.json uses a "<Race> - <Sex>" spelling instead of
  // "<Race> <Sex>" (744 rows total) -- same bug, same decision, found by scanning every wired
  // file for the pattern rather than trusting this was limited to the one indicator reported.
  'black - female': 'black',
  'white - female': 'white',
  'black - male': 'black',
  'white - male': 'white',
  // Same file's sex-split "all races" baseline (372 rows) -- not a race at all, same treatment
  // as 'all students'/'overall' above.
  'all races - female': 'all',
  'all races - male': 'all',
};

/**
 * Resolves a race code, a free-text label, and/or a raw race_group string to
 * a canonical slug. Unlike lib/data.ts's mapRaceCode(), this never throws:
 * every input is optional and every lookup falls back safely.
 */
export function normalizeRace(raw: {
  code?: string | null;
  label?: string | null;
  group?: string | null;
}): RaceResolution {
  const code = raw.code ?? undefined;
  const label = (raw.label ?? '').toLowerCase().trim();
  const group = (raw.group ?? '').toLowerCase().trim();

  if (code && CODE_MAP[code]) {
    return { race: CODE_MAP[code], label: raw.code!, confident: true };
  }
  if (label && LABEL_MAP[label]) {
    return { race: LABEL_MAP[label], label: raw.label!, confident: true };
  }
  if (group && LABEL_MAP[group]) {
    return { race: LABEL_MAP[group], label: raw.group!, confident: true };
  }
  // Nothing matched a known table: fall back to whatever text we have,
  // lowercased, rather than guessing or throwing.
  const fallbackText = raw.group ?? raw.label ?? raw.code ?? '';
  return { race: undefined, label: fallbackText, confident: false };
}

/** Convenience wrapper returning just the slug (or the lowercased fallback text). */
export function raceSlug(raw: { code?: string | null; label?: string | null; group?: string | null }): string {
  const { race, label } = normalizeRace(raw);
  return race ?? label.toLowerCase();
}

/**
 * Canonical human-readable label for each race slug — the single source for
 * display text, so disparity-metrics-table.tsx and equity-gap-panel.tsx don't
 * each keep their own hand-copied map that drifts apart (interpretability-audit
 * found aian/nhpi/all labels had already diverged between the two).
 */
export const RACE_LABELS: Record<CanonicalRace, string> = {
  all: 'NE State Avg',
  white: 'White',
  black: 'Black/African American',
  hispanic: 'Hispanic/Latino',
  asian: 'Asian',
  aian: 'American Indian/Alaska Native',
  nhpi: 'Native Hawaiian/Pacific Islander',
  multiracial: TWO_OR_MORE_RACES_LABEL,
  people_of_color: PEOPLE_OF_COLOR_COMPOSITE_LABEL,
  other: 'Other',
};

/** Looks up a race's canonical display label; falls back to the raw slug for
 *  anything not in the table (e.g. an already-unresolved fallback string).
 *  'ne_state_avg' is search-sidebar.tsx's own filter slug for the same
 *  reference group results-client.tsx calls 'all' — handled here rather than
 *  widened into CanonicalRace, since it's a UI filter spelling, not a race. */
export function getRaceLabel(race: CanonicalRace | string | undefined | null): string {
  if (!race) return '';
  if (race === 'ne_state_avg') return RACE_LABELS.all;
  return RACE_LABELS[race as CanonicalRace] ?? race;
}

/** True if `race` has a known display label (a real CanonicalRace key, or the
 *  'ne_state_avg' UI-filter alias) — for callers that need a presence check
 *  rather than a label (e.g. filtering a list down to "known races only"). */
export function isKnownRace(race: string | undefined | null): boolean {
  if (!race) return false;
  return race === 'ne_state_avg' || race in RACE_LABELS;
}
