#!/usr/bin/env node
/**
 * build-naep-precision-corrections.mjs -- stat-datawriter. Turns topic-education's staged NAEP precision cells
 * (public/data/geo_indicators_education_legacy_naep_precision_state_2024.json: the 4 registered legacy ids education.naep_grade{4,8}_{math,reading}_race,
 * Nebraska 2024, same keys and SAME values as the registered rows, plus se / moe / moe_level / denominator) into a keyed corrections file for the fix
 * engine (action apply_corrections on geo_indicators_fold_education.json). The staged file is NOT registered as a second source (same keys = duplicate keys).
 *   node scripts/data-pull/wiring/build-naep-precision-corrections.mjs   -> scripts/data-quality/fix-keys/naep-legacy-precision.json
 * Row = [indicator_id, level, geo id, race, year, measure, {fields to set}].
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_indicators_education_legacy_naep_precision_state_2024.json'), 'utf8'));
const rows = [];
for (const r of src) {
  const set = {};
  for (const k of ['se', 'moe', 'moe_level', 'denominator']) if (typeof r[k] === 'number' && Number.isFinite(r[k])) set[k] = r[k];
  if (!Object.keys(set).length) continue;
  rows.push([r.indicator_id, r.geography_level, String(r.geography_id), r.race_group, String(r.year), '', set]);
}
const out = { _doc: 'stat-datawriter: NAEP legacy series precision (se, moe = 1.96 x se at moe_level 0.95, denominator = NAEP cellN) folded onto the registered rows; source staged by topic-education (24 of 24 cells reconciled against a live NAEP re-pull). Applied by fix action apply_corrections. Row = [indicator_id, level, geo id, race, year, measure, {fields to set}].', rows };
fs.writeFileSync(path.join(ROOT, 'scripts', 'data-quality', 'fix-keys', 'naep-legacy-precision.json'), JSON.stringify(out) + '\n');
console.log('corrections', rows.length);
