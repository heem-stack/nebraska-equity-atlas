#!/usr/bin/env node
/**
 * build-aian-place-inserts.mjs -- stat-datawriter (stat-census follow-up to stat-census-5): 29 AIAN place-2022 cells that the Census API publishes (iteration C) but that had NO row
 * in the legacy city files (apply_corrections only replaces). They are INSERTED by the fix action append_rows from scripts/data-quality/fix-keys/aian-place-2022-inserts.json.
 * Input: stat-census's exact list (fix-reports/stat-census-aian-missing-cells.csv: indicator, place, year, api value / numerator / denominator). Values are the API's own;
 * a denominator under 100 or an exact 0 / 100 rate is inserted as a suppressed cell with a reason (the site rule), numerator and denominator kept.
 *   node scripts/data-pull/wiring/build-aian-place-inserts.mjs <csv>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const ORIG = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/dq-originals/';
const SPEC = {
  bachelor_degree_rate: { file: 'geo_indicators_fold_education.json', table: 'C15002', level: 'place', label: "Bachelor's Degree or Higher (%)" },
  owner_occupancy_rate: { file: 'geo_indicators_fold_housing.json', table: 'B25003', level: 'place', label: 'Owner-Occupied Housing Rate (%)' },
  unemployment_rate: { file: 'geo_indicators_city.json', table: 'C23002', level: 'City', label: 'Unemployment Rate (%)' },
};
const parseCsv = (t) => { const out = []; for (const line of t.split(/\r?\n/).filter(Boolean)) { const cells = []; let cur = '', q = false; for (const ch of line) { if (ch === '"') q = !q; else if (ch === ',' && !q) { cells.push(cur); cur = ''; } else cur += ch; } cells.push(cur); out.push(cells); } return out; };
const [head, ...rows] = parseCsv(fs.readFileSync(process.argv[2], 'utf8')); const ix = Object.fromEntries(head.map((h, i) => [h, i]));
const templates = {}; for (const [ind, s] of Object.entries(SPEC)) { const j = JSON.parse(fs.readFileSync(ORIG + s.file, 'utf8').replace(/^\uFEFF/, '')); templates[ind] = j.find((r) => r.indicator_id === ind && r.race_group === 'aian'); if (!templates[ind]) throw new Error(`no template for ${ind}`); }
const XW = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_crosswalk.json'), 'utf8')).filter((e) => e.geography_type === 'place').map((e) => e.name.replace(/, NE$/, '')));
const out = [];
for (const r of rows) {
  const ind = r[ix.indicator_id]; const s = SPEC[ind]; if (!s) continue;
  const full = r[ix.place_name].replace(/, Nebraska$/, '').replace(/ (city|village|town|borough|municipality)$/i, '');
  const name = full.replace(/ CDP$/, '') !== full && XW.has(full.replace(/ CDP$/, '')) ? full.replace(/ CDP$/, '') : full; // a CDP takes its sibling's spelling only when the sibling exists in the crosswalk (Seneca CDP has none)
  const value = Number(r[ix.api_value]), num = Number(r[ix.api_numerator]), den = Number(r[ix.api_denominator]);
  const t = templates[ind]; const small = den < 100 || value === 0 || value === 100;
  const row = { ...t, geography_id: `City:${name}`, geography_name: name, year: Number(r[ix.year]), value: small ? null : value, numerator: num, denominator: den, suppressed: small,
    source: `acs5_2022_${s.table}C`, raceth_label: 'American Indian/Alaska Native' };
  if (small) row.suppression_reason = value === 0 || value === 100 ? 'exact 0/100 rate in a small geography/group (small-cell artifact)' : `denominator ${den} < 100 (small base)`; else delete row.suppression_reason;
  if (t.geography_level !== undefined) row.geography_level = s.level;
  out.push({ file: s.file, row });
}
fs.writeFileSync(path.join(ROOT, 'scripts', 'data-quality', 'fix-keys', 'aian-place-2022-inserts.json'), JSON.stringify({ _doc: 'AIAN place 2022 cells published by the Census API (iteration C) with no served row; inserted by fix action append_rows (stat-census-aian-missing-cells.csv).', rows: out }));
const by = {}; for (const o of out) by[o.file + '|' + o.row.indicator_id] = (by[o.file + '|' + o.row.indicator_id] ?? 0) + 1;
console.log(by);
