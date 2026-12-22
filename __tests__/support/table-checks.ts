/**
 * Reusable checks on the HTML tables the Analyze tools generate (GW-2 and similar).
 *
 * unitlessFractionRows: a row whose every published number is a 0-1 fraction (0.4, 0.1, 0.0) and whose label names no unit is a
 * proportion printed without a unit ("Foreign-Born Rate by Race 0.4", live re-test Release 6 gate). Such a row must be removed or
 * labelled ("(%)" with the values multiplied by 100). Labels naming a unit or a ratio are fine.
 */
export function tableRows(el: Element): string[][] {
  return Array.from(el.querySelectorAll('tr')).map((tr) => Array.from(tr.querySelectorAll('td,th')).map((c) => (c.textContent ?? '').trim()));
}

const UNIT_IN_LABEL = /\(%\)|\(\$\)|percent|ratio|index|score|\$|%|per 100|rate ratio|x\b/i;

/**
 * Fragments of a raw indicator id in reader text (Round 9, F1): a humanised id ("Acs5 2024.unemployment rate", "Economics acs ne housing
 * pre1940 share 2023") or an id itself ("nea_civ_cps_voter_registered_pct"). An empty list means the text reads as language.
 */
const RAW_ID_PATTERNS: RegExp[] = [
  /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/, // snake_case id
  /\bacs5?\s?\d{4}\.[a-z]/i, // "Acs5 2024.unemployment"
  /\b(?:acs|bls|hmda|nlihc|sba|hud|cdfi|evictionlab|nde|cdc|kidscount)\s(?:ne|douglas|lancaster)\b/, // "acs ne ...": a humanised id
  /\b[a-z]+\d*\.[a-z]+_[a-z0-9_]+/, // dotted id with a snake_case tail
  /\b(?:Economics|Education|Health|Housing|Civic|Social justice)\s(?:acs|bls|hmda|nlihc|sba|hud|cdfi|evictionlab|nde|cdc|kidscount|population|infrastructure)\s[a-z]/, // "Economics acs ne ..."
];
export function findRawIdText(text: string): string[] {
  const found: string[] = [];
  for (const re of RAW_ID_PATTERNS) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    for (const m of text.matchAll(g)) found.push(m[0]);
  }
  return found;
}

export function unitlessFractionRows(rows: string[][]): string[] {
  const bad: string[] = [];
  for (const r of rows) {
    if (r.length < 3) continue;
    const [label, ...cells] = r;
    const nums = cells.filter((c) => /^-?\d+(\.\d+)?$/.test(c)).map(Number);
    if (nums.length < 3) continue;
    const fractionLike = nums.every((n) => n >= 0 && n <= 1) && cells.filter((c) => /^\d+\.\d$/.test(c)).length >= 3;
    if (fractionLike && !UNIT_IN_LABEL.test(label)) bad.push(label);
  }
  return bad;
}
