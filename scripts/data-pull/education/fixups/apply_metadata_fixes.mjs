#!/usr/bin/env node
/**
 * topic-education audit fix-ups, metadata and manifest side (light: touches 7 small JSON files).
 * Idempotent. Pair of apply_audit_fixes.mjs (which edits the staged rows).
 *
 *   node scripts/data-pull/education/fixups/apply_metadata_fixes.mjs           dry run
 *   node scripts/data-pull/education/fixups/apply_metadata_fixes.mjs --apply
 *
 *  2  low_n sentence in the reliability_note of every assess / naep percent id
 *  3  entity-file key documented in education_assess.json and education_naep.json (entity_file_key + per-file key)
 *  4  unit rate -> ratio for the two ccd ratio ids
 *  5  crdc teacher exposure ids: definition + numerator_basis (numerator = student-equivalents, do not pool)
 *  +  crdc 2012 / 2014 / 2016 race counts documented as lower bounds, race shares as approximate
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const MAN = path.join(REPO, 'scripts', 'data-pull', 'manifests');
const APPLY = process.argv.includes('--apply');
const log = [];

function load(name) {
  const p = path.join(MAN, name);
  const text = fs.readFileSync(p, 'utf8');
  const j = JSON.parse(text);
  for (const ind of [undefined, 1, 2, '\t']) {
    const enc = (ind === undefined ? JSON.stringify(j) : JSON.stringify(j, null, ind));
    for (const eol of ['\n', '\r\n']) {
      const e = enc.replace(/\n/g, eol);
      for (const tail of ['', eol]) if (e + tail === text) return { p, j, text, ind, eol, tail };
    }
  }
  return { p, j, text, noRoundtrip: true };
}
/** for manifests written by Python (floats such as 24.0 do not round-trip through JSON.stringify): append new top-level keys as text */
function appendTop(f, entries) {
  const need = Object.entries(entries).filter(([k]) => !(k in f.j));
  if (!need.length) return false;
  if (!APPLY) return true;
  const eol = f.text.includes('\r\n') ? '\r\n' : '\n';
  const m = /(\r?\n)?\}\s*$/.exec(f.text);
  if (!m) throw new Error('unexpected end of ' + f.p);
  const ind = (/^( +|\t)"/m.exec(f.text) || [, ' '])[1];
  const add = need.map(([k, v]) => `,${eol}${ind}${JSON.stringify(k)}: ${JSON.stringify(v)}`).join('');
  const out = f.text.slice(0, m.index).replace(/\s+$/, '') + add + f.text.slice(m.index);
  const tmp = f.p + '.tmp-fixup'; fs.writeFileSync(tmp, out); JSON.parse(fs.readFileSync(tmp, 'utf8')); fs.renameSync(tmp, f.p);
  return true;
}
function save(f) {
  if (!APPLY) return;
  if (f.noRoundtrip) throw new Error('refusing to rewrite ' + f.p + ': layout does not round-trip');
  let s = f.ind === undefined ? JSON.stringify(f.j) : JSON.stringify(f.j, null, f.ind);
  s = s.replace(/\n/g, f.eol) + f.tail;
  const tmp = f.p + '.tmp-fixup';
  fs.writeFileSync(tmp, s); JSON.parse(fs.readFileSync(tmp, 'utf8')); fs.renameSync(tmp, f.p);
}
const addOnce = (obj, key, sentence) => { const cur = obj[key] ?? ''; if (cur.includes(sentence)) return false; obj[key] = (cur ? cur.replace(/\s+$/, '') + ' ' : '') + sentence; return true; };

// ------------------------------------------------------------------ ccd: unit ratio
const ccd = load('education_ccd_indicator_metadata.json');
let n4 = 0;
for (const id of ['nea_edu_ccd_student_teacher_ratio', 'nea_edu_ccd_lea_students_per_counselor']) {
  const m = ccd.j[id]; if (m && m.unit !== 'ratio') { m.unit = 'ratio'; n4++; }
}
log.push(`fix4 ccd ratio unit: ${n4} ids changed`); save(ccd);

// ------------------------------------------------------------------ crdc: exposure numerator, lower bounds
const crdc = load('education_crdc_indicator_metadata.json');
const EXPO = ['nea_edu_crdc_teachers_certified_exposure_pct', 'nea_edu_crdc_teachers_inexperienced_exposure_pct'];
let n5 = 0;
for (const id of EXPO) {
  const m = crdc.j[id]; if (!m) throw new Error('missing ' + id);
  let ch = addOnce(m, 'definition', 'Numerator = student-equivalents (sum over the unit\'s schools of enrolled students x the school share of teachers, as a fraction), denominator = enrolled students in the same schools, so 100 x numerator / denominator reproduces the value; it is a weighted sum, not a head count, so it must not be pooled across years or areas by adding numerators.');
  if (m.numerator_basis !== 'student_equivalents') { m.numerator_basis = 'student_equivalents'; ch = true; }
  if (m.poolable !== false) { m.poolable = false; ch = true; }
  if (ch) n5++;
}
log.push(`fix5 crdc exposure ids: ${n5} changed`);
const LB_YEARS = [2012, 2014, 2016];
const LB_COUNT = 'Race-specific counts for 2012, 2014 and 2016 are LOWER BOUNDS: the Department of Education replaced small cells with a reserve code (2011-12 text "<=2", 2013-14 and 2015-16 code -2; 2015-16 values were also rounded), and a school with a reserved cell is left out for that race, so the published count understates the true count.';
const LB_SHARE = 'Race-specific shares for 2012, 2014 and 2016 are approximate: a school with a reserved small cell (2011-12 "<=2", 2013-14 and 2015-16 code -2; 2015-16 also rounded) is left out of both numerator and denominator for that race.';
let nLbC = 0; let nLbS = 0; const lbIds = [];
for (const [id, m] of Object.entries(crdc.j)) {
  if (!Array.isArray(m.years) || !m.years.some((y) => LB_YEARS.includes(y))) continue;
  if (/no race detail/i.test(m.race_basis ?? '')) continue;
  if (m.unit === 'count') { if (addOnce(m, 'definition', LB_COUNT)) { nLbC++; lbIds.push(id); } }
  else if (isPctUnit(m.unit)) { if (addOnce(m, 'definition', LB_SHARE)) nLbS++; }
}
function isPctUnit(u) { return u === 'percent_0_100' || u === 'percent'; }
log.push(`crdc lower-bound sentence: ${nLbC} count ids, ${nLbS} share ids`); save(crdc);

// ------------------------------------------------------------------ assess / naep: low_n sentence
const LOWN = 'Percentages built on fewer than 100 students (denominator under 100) are suppressed (suppressed true, suppression_reason low_n, value null); the unsuppressed value is kept only in the raw_value_suppressed field and must not be displayed.';
let n2 = 0;
for (const name of ['education_assess_indicator_metadata.json', 'education_naep_indicator_metadata.json']) {
  const f = load(name);
  for (const m of Object.values(f.j)) if (isPctUnit(m.unit) && addOnce(m, 'reliability_note', LOWN)) n2++;
  save(f);
}
log.push(`fix2 low_n sentence: ${n2} ids`);

// ------------------------------------------------------------------ entity-file key
const KEY = 'indicator_id + geography_id + geography_level + race_group + year + period + measure';
const KEY_NOTE = 'Entity files carry a `measure` column that holds the extra dimension, so the row key is ' + KEY + '. measure is "grade=<code>" (EDFacts grade_edfacts, 99 = all grades; NDE grade), "student_group=<code>" (NAEP, with ";sample=<code>" where a second sample exists), and empty when the file has no extra dimension. Without measure the key repeats by design.';
let n3 = 0;
for (const name of ['education_assess.json', 'education_naep.json']) {
  const f = load(name);
  if (appendTop(f, { entity_file_key: KEY, entity_file_key_note: KEY_NOTE })) n3++;
}
log.push(`fix3 entity key documented in ${n3} manifests`);

console.log((APPLY ? 'APPLIED' : 'DRY RUN') + '\n' + log.join('\n'));
if (lbIds.length) console.log('lower-bound count ids (sample): ' + lbIds.slice(0, 5).join(', '));
