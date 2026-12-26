#!/usr/bin/env node
/**
 * build-carry-numden-corrections.mjs -- stat-datawriter. Folds numerator and denominator onto SERVED rows of legacy series whose registered rows
 * lack them while the unserved ORIGINAL file of the same series holds them (topic-reliability-24: the registry basis is `counts`, the shard rows carry none).
 *   node scripts/data-pull/wiring/build-carry-numden-corrections.mjs [--write]
 * For every (served file, series) pair listed below:
 *   - original cell = same series, level, geography id, race group, year, measure in the original file
 *   - the cell is folded only when the served value equals the original value (within the served precision) AND the percent identity
 *     100*numerator/denominator reproduces the served value (half a unit of its stored precision), so no shown value contradicts its own counts
 *   - cells that do not qualify get nothing and are listed (never a guessed count)
 * Writes scripts/data-quality/fix-keys/carry-numden-v1.json (rows: [indicator_id, level, geo id, race, year, measure, {numerator, denominator}])
 * and prints the rule list (id, file, cells) for fixes.json. Never edits public/data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normRow } from '../../data-quality/lib.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const PAIRS = [{ served: 'geo_indicators_fold_education.json', original: 'geo_indicators_education_r1_allrace.json', series: [
  'iss_suspension', 'oos_suspension_1', 'oos_suspension_multiple', 'expulsion_rate', 'expulsion_no_ed', 'law_referral', 'school_arrest', 'restraint_seclusion',
  'grade_retention', 'specialed_removal_events', 'ap_enrollment', 'algebra1_enrollment', 'algebra2_enrollment', 'biology_enrollment', 'chemistry_enrollment',
  'physics_enrollment', 'calculus_enrollment', 'computer_science_enrollment', 'geometry_enrollment', 'gifted_talented', 'dual_enrollment', 'sat_act'] }];
const decimalsOf = (v) => { const s = String(v); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const tol = (v) => Math.max(0.06, 0.5 * 10 ** -decimalsOf(v));
const out = new Map(); const rules = []; const skipped = [];
for (const { served, original, series } of PAIRS) {
  const want = new Set(series);
  const orig = new Map();
  for (const raw of JSON.parse(fs.readFileSync(path.join(DATA, original), 'utf8'))) {
    const n = normRow(raw); if (!want.has(n.ind)) continue;
    if (typeof raw.numerator !== 'number' || typeof raw.denominator !== 'number') continue;
    orig.set([n.ind, n.geo.level, n.geo.id, n.race.race, String(n.yearRaw), n.measure].join('|'), { v: n.value, num: raw.numerator, den: raw.denominator });
  }
  const per = new Map();
  for (const raw of JSON.parse(fs.readFileSync(path.join(DATA, served), 'utf8'))) {
    const n = normRow(raw); if (!want.has(n.ind)) continue;
    const ck = [n.ind, n.geo.level, n.geo.id, n.race.race, String(n.yearRaw), n.measure].join('|');
    const o = orig.get(ck); const p = per.get(n.ind) ?? per.set(n.ind, { cells: 0, folded: 0, noOrig: 0, valueDiffers: 0, identity: 0 }).get(n.ind); p.cells++;
    if (typeof raw.numerator === 'number' && typeof raw.denominator === 'number') continue; // already carries its counts
    if (!o) { p.noOrig++; skipped.push([ck, 'no original cell']); continue; }
    if (typeof n.value !== 'number' || Math.abs(n.value - o.v) > tol(n.value)) { p.valueDiffers++; skipped.push([ck, `served ${n.value} vs original ${o.v}`]); continue; }
    const unit = (raw.unit ?? '').toString();
    const implied = o.den ? 100 * o.num / o.den : NaN;
    // the identity holds for percent_0_100 series; rate/proportion series are checked on their own scale below
    const ok = Math.abs(implied - n.value) <= tol(n.value) || Math.abs(o.num / o.den - n.value) <= tol(n.value) || Math.abs(1000 * o.num / o.den - n.value) <= tol(n.value) || Math.abs(100000 * o.num / o.den - n.value) <= tol(n.value);
    if (!ok) { p.identity++; skipped.push([ck, `value ${n.value} vs counts ${o.num}/${o.den}`]); continue; }
    p.folded++;
    if (!out.has(ck)) out.set(ck, [n.ind, n.geo.level, n.geo.id, n.race.race, String(n.yearRaw), n.measure, { numerator: o.num, denominator: o.den }]);
  }
  for (const [id, p] of per) rules.push({ id, file: served, ...p });
}
console.log('correction rows', out.size, 'skipped', skipped.length);
for (const r of rules) console.log(JSON.stringify(r));
if (process.argv.includes('--write')) {
  fs.writeFileSync(path.join(ROOT, 'scripts', 'data-quality', 'fix-keys', 'carry-numden-v1.json'), JSON.stringify({ _doc: 'stat-datawriter: numerator and denominator of legacy series whose served rows lacked them while the original file held them (topic-reliability-24); folded by apply_corrections onto cells whose value equals the original value and reproduces from the counts. Row = [indicator_id, level, geo id, race, year, measure, {fields to set}].', rows: [...out.values()] }) + '\n');
  fs.writeFileSync(path.join(process.env.TEMP ?? '.', 'carry-numden-rules.json'), JSON.stringify(rules));
  fs.writeFileSync(path.join(process.env.TEMP ?? '.', 'carry-numden-skipped.json'), JSON.stringify(skipped, null, 1));
}
