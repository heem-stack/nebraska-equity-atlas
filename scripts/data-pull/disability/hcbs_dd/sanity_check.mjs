#!/usr/bin/env node
/**
 * Intake sanity classes (scripts/data-quality/sanity.mjs functions, imported unchanged) applied to the four staged hcbs_dd files, which the repo
 * analyzers cannot scan until stat-datawriter registers them. Classes: VALUE_RANGE, NUM_EXCEEDS_DEN, DERIVED_MISMATCH, VINTAGE_MISMATCH, SENTINEL,
 * SUBGROUP_EXCEEDS_ALL (count ids), COUNT_NOT_INTEGER, DUP_KEY, plus YEAR_GAP listing (stat-datawriter must allow-list explained gaps).
 *   node scripts/data-pull/disability/hcbs_dd/sanity_check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rangeViolation, numExceedsDen, derivedMismatch, vintageYearMismatch, isSentinel, yearGaps, subgroupExceedsTotal } from '../../../data-quality/sanity.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'scripts/data-pull/manifests/disability_hcbs_dd_indicator_metadata.json'), 'utf8'));
const files = fs.readdirSync(path.join(root, 'public/data')).filter((f) => f.startsWith('geo_indicators_disability_hcbs_dd_'));
const hits = {}; const bump = (c, s) => { (hits[c] ??= []).push(s); };
const series = {}; const keys = new Set(); let n = 0;
for (const f of files) {
  const rows = JSON.parse(fs.readFileSync(path.join(root, 'public/data', f), 'utf8'));
  for (const r of rows) {
    n++; const m = meta[r.indicator_id]; const id = r.indicator_id;
    if (!m) { bump('META_NOT_IN_OWN_METADATA', id); continue; }
    if (r.unit !== m.unit) bump('UNIT_INCONSISTENT', `${id} ${r.unit} vs ${m.unit}`);
    const k = [id, r.geography_id, r.year, r.race_group].join('|'); if (keys.has(k)) bump('DUP_KEY', k); keys.add(k);
    (series[id] ??= new Set()).add(Number(r.year));
    if (r.suppressed) { if (r.value !== null || !r.suppression_reason) bump('SUPPRESSED_SHAPE', k); continue; }
    if (r.value === null) { bump('NULL_NOT_SUPPRESSED', k); continue; }
    if (isSentinel(r.value)) bump('SENTINEL_VALUE', k);
    const rv = rangeViolation(r.value, m.unit); if (rv) bump('VALUE_RANGE', `${k}: ${rv}`);
    if (m.unit === 'count' && !Number.isInteger(r.value)) bump('COUNT_NOT_INTEGER', k);
    if (r.numerator !== undefined && r.denominator !== undefined) {
      const ne = numExceedsDen(r.numerator, r.denominator, m.unit); if (ne) bump('NUM_EXCEEDS_DEN', `${k}: ${ne}`);
      const dm = derivedMismatch(r.value, r.numerator, r.denominator, m.unit, m.per); if (dm) bump('DERIVED_MISMATCH', `${k}: ${dm}`);
    }
    const vm = vintageYearMismatch(r.period, r.year); if (vm) bump('VINTAGE_MISMATCH', `${k}: ${vm}`);
  }
}
// subgroup count exceeding the all-race count of the same cell
const cell = {};
for (const f of files) for (const r of JSON.parse(fs.readFileSync(path.join(root, 'public/data', f), 'utf8'))) {
  if (r.unit !== 'count' || r.value === null) continue; (cell[`${r.indicator_id}|${r.year}`] ??= {})[r.race_group] = r.value;
}
for (const [c, g] of Object.entries(cell)) for (const [race, v] of Object.entries(g)) if (race !== 'all' && g.all !== undefined && subgroupExceedsTotal(v, g.all)) bump('SUBGROUP_EXCEEDS_ALL', `${c} ${race}=${v} > all=${g.all}`);
const gaps = {}; for (const [id, ys] of Object.entries(series)) { const g = yearGaps([...ys]); if (g.length) gaps[id] = g; }
console.log(`rows checked: ${n}; files: ${files.length}; indicator ids: ${Object.keys(series).length}`);
for (const [c, l] of Object.entries(hits)) console.log(c, l.length, l.slice(0, 5));
if (!Object.keys(hits).length) console.log('no violations in VALUE_RANGE / NUM_EXCEEDS_DEN / DERIVED_MISMATCH / VINTAGE_MISMATCH / SENTINEL / DUP_KEY / SUBGROUP_EXCEEDS_ALL / COUNT_NOT_INTEGER');
console.log('year gaps (need a sanity-allow.json explanation from stat-datawriter):', JSON.stringify(gaps));
process.exit(Object.keys(hits).length ? 1 : 0);
