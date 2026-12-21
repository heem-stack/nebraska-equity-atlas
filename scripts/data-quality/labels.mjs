/**
 * scripts/data-quality/labels.mjs -- the ONE reader-facing label + unit-text normaliser (single writer: data-integrity).
 *
 * build-registry.mjs calls cleanLabel()/unitLabel() on every entry, so `label` in public/data/indicator_registry.json is
 * always sentence case, free of raw table codes / underscores / vintage tags, and every entry carries `unitLabel`.
 * validate.mjs imports looksRawLabel()/looksTitleCase() to FAIL on regressions (classes LABEL_RAW, LABEL_CASE, LABEL_UNIT).
 * Hand decisions live in label-overrides.json ({ "<id>": "Label" }); an override always wins and is never re-cased.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OV_PATH = path.join(HERE, 'label-overrides.json');
export const LABEL_OVERRIDES = fs.existsSync(OV_PATH) ? JSON.parse(fs.readFileSync(OV_PATH, 'utf8')).labels ?? {} : {};

/** words that keep their capital when a Title Case label is converted to sentence case */
const KEEP = new Set([
  'Black', 'White', 'Hispanic', 'Latino', 'Latina', 'Latinx', 'American', 'Americans', 'Indian', 'Alaska', 'Native', 'Natives', 'Asian', 'Hawaiian', 'Pacific', 'Islander', 'Islanders',
  'Nebraska', 'Omaha', 'Lincoln', 'Douglas', 'Medicaid', 'Medicare', 'English', 'Spanish', 'Census', 'African', 'Hispanics', 'Arab', 'Middle', 'Eastern', 'North', 'Social', 'Security',
  'Head', 'Start', 'Title', 'Federal', 'State', 'Pell', 'Stanford', 'Open', 'Policing', 'Uniform', 'Crime', 'Reporting', 'Opportunity', 'Atlas', 'Affordable', 'Care', 'Act',
]);
const ACRO_UP = /^(ACS|CPS|SNAP|TANF|WIC|SSI|SSDI|HUD|CDC|BRFSS|IPEDS|NIBRS|UCR|FBI|BJS|EAC|EAVS|HMDA|PEP|QWI|CBP|ABS|ZIP|ZCTA|US|U\.S\.|GED|STEM|ELL|IEP|ACT|SAT|AP|IB|HS|K-12|COPD|HIV|AIDS|BMI|STI|STD|ER|ED|PIT|LILA|YPLL|CNA|EEO-1|COI|FDIC|DOJ|DHHS|NDE|NSCAS|AIAN|NHPI|SHR|CDE|IRS|EITC|ITIN|LGBTQ|PPE|ICU|COVID-19|GDP|REI|MOE|NH|SAIPE|PUMS|IPUMS|PPP|SBA|ARPA|LEP|CRDC|OJJDP|ADA|FAFSA|CTE|MSA|CBSA)$/i;

/** True when the label still looks like an id or a table code instead of a reader-facing title */
export function looksRawLabel(label) {
  const s = String(label ?? '').trim();
  if (!s) return true;
  if (/_/.test(s)) return true;                                  // snake_case anywhere
  if (/^[a-z0-9]+(\.[a-z0-9_]+)+$/i.test(s)) return true;         // dotted id: acs5_2024.x / economics.hmda_x
  if (/^(nea|acs5?|cdc|kidscount|coi30)[._\-]/i.test(s)) return true;
  if (/\b[BCS]\d{4,5}[A-Z]{0,2}(?:_\d{2,3})?\b/.test(s)) return true; // ACS table code (B25003, S1701, C27001A)
  if (/\b\d{2,4}pct\b/i.test(s) || /per100k/i.test(s)) return true;
  if (/^[a-z]+(?:[A-Z][a-z]+)+$/.test(s)) return true;           // camelCase
  if (/^[a-z]/.test(s) && !/\s/.test(s) && s.length > 12) return true; // one lowercase run (jail_rate_per_100k collapsed)
  return false;
}

/** True when 2+ non-first, non-proper words are capitalised: a Title Case label (house style is sentence case) */
export function looksTitleCase(label) {
  const words = String(label ?? '').split(/\s+/).filter((w) => /^[A-Za-z]/.test(w));
  if (words.length < 2) return false;
  const caps = words.slice(1).filter((w) => /^[A-Z][a-z]+$/.test(w) && !KEEP.has(w));
  return caps.length >= (words.length >= 3 ? 2 : 1);
}

function toSentenceCase(s) {
  const out = s.split(/(\s+|\/|\u2013|\u2014|:\s*)/).map((tok, i, arr) => {
    if (!/[A-Za-z]/.test(tok) || /^\s+$/.test(tok) || /^[/:\u2013\u2014\s]+$/.test(tok)) return tok;
    if (ACRO_UP.test(tok.replace(/[(),.]/g, ''))) return tok.toUpperCase().replace(/^U\.S\.$/, 'U.S.');
    if (/\d/.test(tok)) return tok;
    if (KEEP.has(tok.replace(/[(),.]/g, ''))) return tok;
    if (i > 0 && tok === 'A') return 'a';
    if (/^[A-Z][a-z'’]+$/.test(tok) || /^[A-Z]+$/.test(tok) && tok.length > 3) return tok.toLowerCase();
    return tok;
  }).join('');
  return out.replace(/^[a-z]/, (c) => c.toUpperCase());
}

/**
 * Deterministic cleaning. `id` is used only for the override lookup and as a last-resort fallback when the label is raw.
 * Returns { label, changed, raw } -- `raw` is true when the result still looks like an id (validator will flag it).
 */
export function cleanLabel(rawLabel, id) {
  if (Object.prototype.hasOwnProperty.call(LABEL_OVERRIDES, id)) return { label: LABEL_OVERRIDES[id], changed: LABEL_OVERRIDES[id] !== rawLabel, raw: false };
  let s = String(rawLabel ?? '').replace(/\s+/g, ' ').trim();
  const before = s;
  s = s.replace(/^[BCS]\d{4,5}[A-Z]{0,2}(?:_\d{2,3})?\s+/, '');            // leading ACS table code
  s = s.replace(/\s*\((?:19|20)\d{2}(?:[\u2013-](?:19|20)?\d{2})?\)\s*$/, ''); // trailing vintage tag: the year column carries it
  s = s.replace(/\s+by\s+race(?:\s+and\s+ethnicity)?\s*$/i, '');              // every indicator is by race: the suffix is noise
  s = s.replace(/\s*\(%\)(?=\s*\(|\s*$)/g, '').replace(/\s+%\s*$/, '');            // the unit field carries the symbol (also before a source tag: 'Rate (%) (ACS 1-year)')
  s = s.replace(/,\s*ACS 1-year profile\b/i, ' (ACS 1-year)');                      // one source-tag convention: '(ACS 1-year)', never ', ACS 1-year profile'
  s = s.replace(/\bper\s?100k\b/gi, 'per 100,000');
  s = s.replace(/\b(\d{2,3})\s?pct\b/gi, '$1%');
  s = s.replace(/\bCOI30\b/g, 'COI 3.0');
  s = s.replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
  if (looksTitleCase(s)) s = toSentenceCase(s);
  if (/^[a-z]/.test(s)) s = s.charAt(0).toUpperCase() + s.slice(1);
  s = s.replace(/\bBachelors\b/g, "Bachelor's").replace(/\bAssociates\b/g, "Associate's").replace(/\bMasters\b/g, "Master's");
  return { label: s, changed: s !== before, raw: looksRawLabel(s) };
}

/** reader-facing unit text, one phrase per unit (the formatted value carries the symbol; this names the measure's scale) */
export function unitLabel(entry) {
  switch (entry.unit) {
    case 'percent_0_100': case 'proportion': return 'percent';
    case 'percent_change': return 'percent change';
    case 'usd': return 'dollars';
    case 'rate_per_100k': return 'rate per 100,000';
    case 'rate': return entry.per ? `rate ${entry.per}` : 'rate';
    case 'count': return 'count';
    case 'ratio': return 'ratio';
    case 'index': return 'index';
    case 'zscore': return 'z-score (standard deviations)';
    case 'quintile': return 'quintile (1\u20135)';
    case 'percentile': return 'percentile';
    case 'years': return 'years';
    default: return entry.unit;
  }
}

/** a label that names a scale the unit does not have ("(%)" on a dollar or count indicator, "per 100,000" on a percent) */
export function labelUnitConflict(label, unit) {
  const l = String(label).toLowerCase();
  const pctWord = /\(%\)|\bpercent(?:age)?\b|\bpct\b|%/.test(l);
  const rateWord = /per 100,?000|per 100k/.test(l);
  const isPct = unit === 'percent_0_100' || unit === 'proportion' || unit === 'percent_change';
  if (pctWord && ['usd', 'count', 'rate_per_100k', 'years'].includes(unit) && !/\b(change|growth|share of|of)\b/.test(l) && /\(%\)|\bpercent(?:age)? of\b/.test(l) === false) return 'label says percent but unit is ' + unit;
  if (rateWord && isPct) return 'label says per 100,000 but unit is ' + unit;
  if (/^(median|average|mean)\b.*\b(income|rent|earnings|wage|value|revenue)\b/.test(l) && !/\bas\b|percent|share|rate|ratio|burden|growth|change/.test(l) && isPct) return 'label says dollars but unit is ' + unit;
  return null;
}

// CLI: node scripts/data-quality/labels.mjs --check   (exit 1 on any raw / Title Case / unit-conflicting label or missing unitLabel)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv.includes('--check')) {
  const reg = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;
  const bad = [];
  for (const [id, e] of Object.entries(reg)) {
    if (looksRawLabel(e.label)) bad.push(`${id}: raw label '${e.label}'`);
    else if (looksTitleCase(e.label)) bad.push(`${id}: Title Case label '${e.label}'`);
    const c = labelUnitConflict(e.label, e.unit); if (c) bad.push(`${id}: ${c}`);
    if (e.unitLabel !== unitLabel(e)) bad.push(`${id}: unitLabel '${e.unitLabel}' != '${unitLabel(e)}'`);
  }
  if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
  console.log(`labels OK: ${Object.keys(reg).length} indicators`);
}
