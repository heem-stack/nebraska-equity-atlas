/**
 * Reader-facing names for race groups whose raw label is not a group name. Kept in a file with no imports so
 * lib/canonical/race.ts (the base label table) and lib/race-labels.ts (the indicator-aware labels) can both use them.
 */

/** the Census (ACS) definition of the group the raw files call 'Mixed/other', 'Multiracial', 'More than one race' ... */
export const TWO_OR_MORE_RACES_LABEL = 'Two or more races';

/**
 * 'People of color' is a composite that overlaps the single-group rows (Hispanic residents are inside it AND inside their race),
 * so it is never a race group: it is never ranked, never put in a ratio against the groups and not part of the Racial Equity Index.
 * The name it carries depends on whether the SOURCE defines it:
 *   - defined (National Equity Atlas: all groups other than non-Hispanic White)   -> PEOPLE_OF_COLOR_DEFINED_LABEL
 *   - no published definition (the default for any series not listed in lib/race-group-labels.json) -> PEOPLE_OF_COLOR_COMPOSITE_LABEL
 */
export const PEOPLE_OF_COLOR_DEFINED_LABEL = 'People of color (all groups other than non-Hispanic White, per source)';
export const PEOPLE_OF_COLOR_COMPOSITE_LABEL = 'Composite of groups of color (definition not published by the source)';

/** the published name of the combined group some series serve under the race key 'asian' */
export const ASIAN_PACIFIC_ISLANDER_COMBINED_LABEL = 'Asian and Pacific Islander combined';
