/**
 * Which race groups the /results page is showing, in one place.
 *
 * The page has two controls for it: the Compare menu (one focal group) and the "Compare more groups" chips (extra groups,
 * plus the All residents / White baselines). They used to be wired apart: the menu only ever ADDED its pick to the chips
 * and never removed the previous one (the default, Black), so after choosing Asian the cards, table columns, chips and
 * plot still carried Black. These helpers keep the two controls one selection:
 *
 *   - chips      the groups ticked on (state the page stores)
 *   - focal      the group the Compare menu shows; it is always one of the groups on show
 *   - shown      what every panel draws: the chips that have data here, plus the focal group
 *   - cards      the groups the "Biggest gaps" cards cover: shown, minus the baselines (All residents, White)
 */

const isBaseline = (race: string): boolean => race === 'all' || race === 'white';

/** The group the Compare menu shows: the reader's pick when this place has data for it, otherwise Black if it has,
 *  otherwise the first group that does (never a baseline, never a group with no data). Before data loads: the pick. */
export function resolveFocalGroup(pick: string, available: string[]): string {
  if (available.length === 0) return pick;
  if (!isBaseline(pick) && available.includes(pick)) return pick;
  if (available.includes('black')) return 'black';
  return available.find((r) => !isBaseline(r)) ?? pick;
}

/** The Compare menu picked `next`: it takes the place of the previous pick. Extra groups ticked by hand stay. */
export function chooseFocalGroup(chips: string[], previous: string, next: string): string[] {
  const kept = previous === next ? chips : chips.filter((r) => r !== previous);
  return kept.includes(next) ? [...kept] : [...kept, next];
}

/** The groups on show: ticked chips that have data here (all of them while data is still loading), plus the focal group. */
export function shownGroups(chips: string[], focal: string, available: string[]): string[] {
  const out = chips.filter((r) => available.length === 0 || available.includes(r));
  if (!out.includes(focal)) out.push(focal);
  return out;
}

/** The groups the "Biggest gaps" cards cover: every shown group except the baselines they are measured against. */
export function gapCardGroups(shown: string[]): string[] {
  return shown.filter((r) => !isBaseline(r));
}

/** After the chips changed, the Compare menu must still name a group that is on show. */
export function focalAfterChips(chips: string[], focal: string): string {
  if (chips.includes(focal)) return focal;
  return chips.find((r) => !isBaseline(r)) ?? focal;
}
