#!/usr/bin/env node
/**
 * build-carry-numden-v2-crdc.mjs -- Wave 1D (item 2, precision missing). Folds numerator and denominator onto SERVED 2023-24 CRDC cells of the 22 legacy
 * school-discipline / course-enrollment series whose served rows dropped them, from the ORIGINAL staged CSV files of the pipeline that produced them
 * (C:\Users\meeha\Desktop\State of Black Nebraska\staging\race_data_pipeline: education_discipline_race_data.csv n_events/n_enrolled,
 * education_enrollment_race_data.csv n_numerator/n_denominator; same files copied as education/education_*_allrace_county.csv). Those files hold the
 * CRDC 2023-24 counts the percent was computed from; the served fold file kept the percent only.
 *   node scripts/data-pull/wiring/build-carry-numden-v2-crdc.mjs [--write]
 * A cell is folded only when (1) the served value equals the CSV estimate within half a unit of the served precision AND (2) 100*numerator/denominator
 * reproduces that value within the same tolerance AND (3) the served row carries no numerator/denominator yet. Anything else gets nothing and is listed.
 * Writes scripts/data-quality/fix-keys/carry-numden-v2.json (rows: [indicator_id, level, geo id, race, year, measure, {numerator, denominator}]) and prints the
 * per-series rule list for fixes.json. Never edits public/data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normRow } from '../../data-quality/lib.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const STAGING = process.env.CRDC_STAGING_DIR ?? path.resolve(ROOT, '..', 'staging', 'race_data_pipeline');
const SERVED = 'geo_indicators_fold_education.json';
const ID_MAP = { specialed_oos_suspension: 'education.specialed_oss_suspension' };   // the staged CSV spells the id "oos", the served id "oss"
const SERIES = ['iss_suspension', 'oos_suspension_1', 'oos_suspension_multiple', 'expulsion_rate', 'expulsion_no_ed', 'law_referral', 'school_arrest', 'restraint_seclusion', 'grade_retention',
  'specialed_removal_events', 'education.specialed_oss_suspension', 'sat_act', 'ap_enrollment', 'algebra1_enrollment', 'algebra2_enrollment', 'biology_enrollment', 'chemistry_enrollment',
  'physics_enrollment', 'calculus_enrollment', 'computer_science_enrollment', 'geometry_enrollment', 'gifted_talented', 'dual_enrollment'];
const FILES = [
  { file: 'education_discipline/education_discipline_race_data.csv', num: 'n_events', den: 'n_enrolled' },
  { file: 'education_enrollment/education_enrollment_race_data.csv', num: 'n_numerator', den: 'n_denominator' },
];
const decimalsOf = (v) => { const s = String(v); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const tol = (v) => Math.max(0.06, 0.5 * 10 ** -decimalsOf(v));
const parseCsv = (t) => { const [h, ...ls] = t.trim().split(/\r?\n/); const cols = h.split(','); return ls.map((l) => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return Object.fromEntries(cols.map((c, i) => [c, out[i]])); }); };

const want = new Set(SERIES);
const orig = new Map();
let csvRows = 0;
for (const { file, num, den } of FILES) {
  const p = path.join(STAGING, file);
  if (!fs.existsSync(p)) throw new Error('staged CSV not found: ' + p);
  for (const r of parseCsv(fs.readFileSync(p, 'utf8'))) {
    const id = ID_MAP[r.indicator_id] ?? r.indicator_id; if (!want.has(id)) continue; csvRows++;
    const n = Number(r[num]), d = Number(r[den]); if (!Number.isFinite(n) || !Number.isFinite(d)) continue;
    orig.set([id, r.geo_type, r.geo_id, r.raceth, r.vintage].join('|'), { v: Number(r.estimate), num: n, den: d });
  }
}
const out = new Map(); const per = new Map(); const skipped = [];
for (const raw of JSON.parse(fs.readFileSync(path.join(DATA, SERVED), 'utf8').replace(/^\uFEFF/, ''))) {
  const n = normRow(raw); if (!want.has(n.ind)) continue;
  const p = per.get(n.ind) ?? per.set(n.ind, { cells: 0, folded: 0, alreadyHad: 0, noOrig: 0, valueDiffers: 0, identity: 0 }).get(n.ind); p.cells++;
  if (typeof raw.numerator === 'number' && typeof raw.denominator === 'number') { p.alreadyHad++; continue; }
  const ck = [n.ind, n.geo.level, n.geo.id, n.race.race, String(n.yearRaw)].join('|');
  const o = orig.get(ck);
  if (!o) { p.noOrig++; skipped.push([ck, 'no original cell']); continue; }
  if (typeof n.value !== 'number' || Math.abs(n.value - o.v) > tol(n.value)) { p.valueDiffers++; skipped.push([ck, `served ${n.value} vs original ${o.v}`]); continue; }
  if (!(o.den > 0) || Math.abs(100 * o.num / o.den - n.value) > tol(n.value)) { p.identity++; skipped.push([ck, `value ${n.value} vs counts ${o.num}/${o.den}`]); continue; }
  p.folded++;
  out.set(ck, [n.ind, n.geo.level, n.geo.id, n.race.race, String(n.yearRaw), n.measure, { numerator: o.num, denominator: o.den }]);
}
console.log('staged csv rows read', csvRows, '| correction rows', out.size, '| skipped', skipped.length);
for (const [id, p] of per) console.log(JSON.stringify({ id, file: SERVED, ...p }));
if (process.argv.includes('--write')) {
  fs.writeFileSync(path.join(ROOT, 'scripts', 'data-quality', 'fix-keys', 'carry-numden-v2.json'), JSON.stringify({ _doc: 'Wave 1D: numerator and denominator of the 22 legacy CRDC 2023-24 series, from the original staged CSVs (n_events / n_enrolled, n_numerator / n_denominator); folded by apply_corrections onto served cells whose value equals the CSV estimate and reproduces from the counts. Row = [indicator_id, level, geo id, race, year, measure, {fields to set}].', rows: [...out.values()] }));
  fs.writeFileSync(path.join(process.env.TEMP ?? '.', 'carry-numden-v2-skipped.json'), JSON.stringify(skipped, null, 1));
}
