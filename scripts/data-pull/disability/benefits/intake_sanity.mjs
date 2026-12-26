/**
 * intake_sanity.mjs -- row-level sanity classes (SENTINEL, VALUE_RANGE, MOE, NUM_EXCEEDS_DEN, DERIVED_MISMATCH, COUNT_NOT_INTEGER, DUP_KEY, SUPPRESSED_HAS_VALUE)
 * for the staged disability-benefit files, using the exported functions of scripts/data-quality/sanity.mjs and this topic's own metadata.
 * Needed because validate.mjs --file / sanity-scan.mjs only judge files that are already wired into lib/data-registry.ts and indicator_registry.json
 * (owned by stat-datawriter); until integration they report "rows served 0" and META_MISSING.
 *   node scripts/data-pull/disability/benefits/intake_sanity.mjs   -> intake_sanity.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rangeViolation, moeViolation, numExceedsDen, derivedMismatch, perOf, isSentinel } from '../../../data-quality/sanity.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'scripts/data-pull/manifests/disability_benefits_indicator_metadata.json'), 'utf8'));
const files = fs.readdirSync(path.join(root, 'public/data')).filter((f) => /^geo_indicators_disability_benefits_.*\.json$/.test(f));
const hits = {}; const samples = {}; let rows = 0;
const bump = (k, s) => { hits[k] = (hits[k] ?? 0) + 1; (samples[k] ??= []).length < 5 && samples[k].push(s); };
const seen = new Set();
for (const f of files) {
  const arr = JSON.parse(fs.readFileSync(path.join(root, 'public/data', f), 'utf8'));
  for (const r of arr) {
    rows++;
    const m = meta[r.indicator_id];
    if (!m) { bump('NO_META', r.indicator_id); continue; }
    const key = [r.indicator_id, r.geography_id, r.year, r.race_group].join('|');
    if (seen.has(key)) bump('DUP_KEY', key); else seen.add(key);
    if (r.unit !== m.unit) bump('UNIT_MISMATCH', `${r.indicator_id} row ${r.unit} meta ${m.unit}`);
    if (r.suppressed) { if (r.value !== null || !r.suppression_reason) bump('SUPPRESSED_BAD', key); continue; }
    if (typeof r.value !== 'number') { bump('VALUE_NOT_NUMBER', key); continue; }
    if (isSentinel(r.value)) bump('SENTINEL_VALUE', key);
    const per = m.unit === 'rate' ? perOf(m.per) : null;
    const rv = rangeViolation(r.value, m.unit, { per }); if (rv) bump('VALUE_RANGE', `${key}: ${rv}`);
    const mv = moeViolation(r.moe); if (mv) bump('MOE', `${key}: ${mv}`);
    const ne = numExceedsDen(r.numerator, r.denominator, m.unit); if (ne) bump('NUM_EXCEEDS_DEN', `${key}: ${ne}`);
    const dm = derivedMismatch(r.value, r.numerator, r.denominator, m.unit, per); if (dm) bump('DERIVED_MISMATCH', `${key}: ${dm}`);
    if (m.unit === 'count' && !Number.isInteger(r.value)) bump('COUNT_NOT_INTEGER', key);
    if (!['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other'].includes(r.race_group)) bump('RACE', key);
  }
}
const out = { files, rows, classes: hits, samples };
fs.writeFileSync(path.join(here, 'intake_sanity.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ rows, classes: hits }, null, 1));
