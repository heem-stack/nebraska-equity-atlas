/**
 * One rule for every title that names an indicator and one of its measures: a code-like token is never shown to a reader.
 *
 * Live re-test of Phase 1 (D1, D2): "Employment Rate: emp meas01 4 (percent)", "Educational Attainment: pEduAttain 25to64 ipums, ed acs05 1
 * (percent)" (Grant Builder) and "Child poverty rate — SS002, 2024" (/analyze/compare). The source's variable names and series codes had
 * been turned into text by three different places (the registry's generated per-measure labels, grant-builder-race-year, the compare
 * caption), each with its own idea of what to do with an unreadable measure. The rule, applied here once:
 *
 *   - a measure's reader name is the part of it that is words; parts that are codes (snake_case with digits, camelCase, letters+digits,
 *     a lone letter, a source tag such as "ipums", a bare table number) are left out;
 *   - when no part is words the measure has no reader name here and is OMITTED, never printed;
 *   - several measures of one indicator that then read alike are numbered ("series 1 of 5") so they stay distinguishable without a code.
 *
 * The proper cure for the numbered ones is a label supplied by the data owner (scripts/data-quality/label-overrides.json); this is the
 * display-layer floor that keeps a code off the screen until they are.
 */
import { knownMeasureLabel } from './measure-labels';

/** lower-case source tags with no meaning to a reader (IPUMS = the microdata source's name; the others are National Equity Atlas file tags) */
const SOURCE_TAGS = new Set(['ipums', 'acsglyt', 'ogatlas', 'glyt']);
/** key parts that are file plumbing, not a measure name (KIDS COUNT "data_format_percent") */
const PLUMBING_PART = /^data_format_/i;

/** true when the token is a variable name or series code: never shown to a reader */
export function isCodeToken(raw: string, inKey = true): boolean {
  const t = raw.replace(/^[(),:;]+|[(),:;]+$/g, '');
  if (!t) return false;
  if (t.includes('_')) return true;
  // hyphens, slashes, signs, currency and dashes make a word ("5-year", "COVID-19", "$15/hr", "65+", "2020–2024")
  if (/[^A-Za-z0-9]/.test(t)) return false;
  if (/^\d{1,2}$/.test(t) || /^(19|20)\d\d$/.test(t) || /^\d+(st|nd|rd|th|s)$/i.test(t)) return false;
  if (/[A-Za-z]\d|\d[A-Za-z]/.test(t)) return true;      // SS002, acs05, meas01, 25to64, under18, B17010
  if (/^[a-z]+[A-Z]/.test(t)) return true;               // pEduAttain, nEMP
  if (/[A-Z]{2,}[a-z]/.test(t)) return true;             // CURRdlrs
  if (/^[A-Z]{7,}$/.test(t)) return true;                // MEDWAGE (acronyms of 2 to 6 letters stay: ACS, NHPI, BRFSS)
  // a lone "p" or "N" in a measure key is the prefix of a variable name; in running text ("Part B") a lone capital is a word
  if (inKey && /^[A-Za-z]$/.test(t) && !/^[aAI]$/.test(t)) return true;
  return SOURCE_TAGS.has(t.toLowerCase());
}

/** true when any space-separated word of the text is a code */
export function containsCodeToken(text: string): boolean {
  return text.split(/\s+/).some((w) => isCodeToken(w, false));
}

const partText = (part: string): string => (/\s/.test(part) ? part.trim() : part.replace(/_/g, ' ').trim());

/** a part of a measure key (the text between "__") is a code when it has no words or any word in it is a code */
function partIsCode(part: string): boolean {
  if (PLUMBING_PART.test(part)) return true;
  const tokens = part.split(/[_\s]+/).filter(Boolean);
  if (tokens.length === 0) return true;
  if (tokens.length === 1 && /^\d{3,}$/.test(tokens[0]) && !/^(19|20)\d\d$/.test(tokens[0])) return true; // a source table number
  return tokens.some((tk) => isCodeToken(tk, true)) || tokens.every((t) => /^\d+$/.test(t));
}

/** the words of a measure, or null when it has none (the measure is then left out of titles, never printed). A hand-written reader label wins. */
export function readableMeasure(measure: string | undefined | null): string | null {
  if (!measure) return null;
  const known = knownMeasureLabel(measure);
  if (known) return known;
  const kept = measure.split('__').filter((p) => !partIsCode(p)).map(partText).filter(Boolean);
  return kept.length ? kept.join(', ') : null;
}

/** "Indicator (measure)" with the measure only when it has a reader name */
export function qualifyWithMeasure(label: string, measure: string | undefined | null): string {
  const r = readableMeasure(measure);
  return r ? `${label} (${r})` : label;
}

/**
 * A registry per-measure label generated from the measure key ("Employment Rate: emp meas01 4 (percent)" for pEMP_ipums__emp_meas01_4):
 * the key's code parts are removed, its word parts and the unit suffix stay. Labels not built from the key are returned unchanged.
 */
export function readableOverrideLabel(label: string | undefined, measure: string | undefined): string | undefined {
  if (!label || !measure) return label;
  const parts = measure.split('__');
  const known = knownMeasureLabel(measure);
  if (!known && parts.every((p) => !partIsCode(p))) return label;
  // the generated label spells the key out, sometimes without its leading part (the value-type prefix "pEMP_ipums" became "Employment Rate")
  const needles: Array<{ text: string; kept: string[] }> = [];
  for (let k = 0; k < parts.length; k += 1) {
    const sub = parts.slice(k);
    needles.push({ text: sub.map(partText).join(', '), kept: known ? [known] : sub.filter((p) => !partIsCode(p)).map(partText).filter(Boolean) });
  }
  needles.push({ text: measure, kept: known ? [known] : [] });
  for (const { text, kept } of needles) {
    const at = label.indexOf(text);
    if (at < 0) continue;
    const prefix = label.slice(0, at).replace(/[:,\s]+$/, '');
    if (!prefix) continue;
    return stripTableNumber(`${prefix}${kept.length ? `: ${kept.join(', ')}` : ''}${label.slice(at + text.length)}`);
  }
  return stripTableNumber(label);
}

/** the source's table number after the colon ("Child Population by Race/Ethnicity: 103 (percent)", "...: 10382, insurance type uninsured") */
function stripTableNumber(label: string): string {
  return label.replace(/(:\s*)\d{3,}(?::\s*|,\s*)?/, '$1').replace(/:\s*\(/, ' (').replace(/:\s*$/, '');
}

export interface MeasureLabelItem { key: string; label: string; measure: string }

/**
 * Titles for the measures of one geography's indicators. An indicator published under several measures that the registry labels alike gets
 * "<label>: <measure>" when every one has a distinct reader name, otherwise "<label>, series n of N" (in measure order); a label that is
 * used once is left as it is. No code is ever printed.
 */
export function disambiguateMeasureLabels(items: readonly MeasureLabelItem[]): Map<string, string> {
  const out = new Map<string, string>();
  const groups = new Map<string, MeasureLabelItem[]>();
  for (const it of items) (groups.get(it.label) ?? groups.set(it.label, []).get(it.label)!).push(it);
  for (const [label, group] of groups) {
    if (group.length < 2) { for (const it of group) out.set(it.key, label); continue; }
    const named = group.map((it) => readableMeasure(it.measure));
    const allNamed = named.every((n) => n != null) && new Set(named).size === group.length;
    if (allNamed) { group.forEach((it, i) => out.set(it.key, `${label}: ${named[i]}`)); continue; }
    const ordered = [...group].sort((a, b) => a.measure.localeCompare(b.measure));
    ordered.forEach((it, i) => out.set(it.key, `${label}, series ${i + 1} of ${ordered.length}`));
  }
  return out;
}
