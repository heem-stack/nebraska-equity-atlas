#!/usr/bin/env node
/**
 * Independent re-verification of apply_audit_fixes.mjs (read-only; takes heavy.lock).
 *
 *   node scripts/data-pull/education/fixups/verify_fixups.mjs [seed]
 *
 * Population checks over EVERY staged education row file (untracked files of the six families):
 *   P1  no percent row with denominator < 100 left unsuppressed
 *   P2  no suppressed row holds a value
 *   P3  no duplicate key (indicator_id, geography_id, level, race, year, period, measure) in any entity file
 *   P4  no row of the two ccd ratio ids with unit rate; every such row has unit ratio
 *   P5  every row of the two crdc exposure ids with numerator and value reproduces 100 * numerator / denominator (+-0.06)
 * Seeded sample (default seed 20261224, 600 row pairs per touched file group, >= 300 cells): each touched file is compared with the backup of the original;
 *   only the fields the fix-ups may change are allowed to differ, and low_n rows must keep the old value in raw_value_suppressed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const DATA = path.join(REPO, 'public', 'data'); const ENT = path.join(DATA, 'education_entities');
const LOCK = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/heavy.lock';
const BACKUP = 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/fixup-backup';
const REPORT = JSON.parse(fs.readFileSync('C:/Users/meeha/gate-scratch/stat-verify/topic-education/fixups-report.json', 'utf8'));
const SEED = Number(process.argv[2] ?? 20261224);
const RATIO_IDS = new Set(['nea_edu_ccd_student_teacher_ratio', 'nea_edu_ccd_lea_students_per_counselor']);
const EXPO_IDS = new Set(['nea_edu_crdc_teachers_certified_exposure_pct', 'nea_edu_crdc_teachers_inexperienced_exposure_pct']);
const isPct = (u) => u === 'percent_0_100' || u === 'percent';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function rng(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

async function takeLock() {
  const t0 = Date.now();
  for (;;) {
    try { fs.mkdirSync(LOCK); fs.writeFileSync(path.join(LOCK, 'owner.txt'), `topic-education | verify_fixups | pid ${process.pid} | ${new Date().toISOString()}\n`); return; }
    catch (e) { if (e.code !== 'EEXIST') throw e; if (Date.now() - t0 > 25 * 60e3) throw new Error('heavy.lock busy for 25 minutes'); await sleep(15000); }
  }
}

const FAM = /^geo_indicators_education_(assess|ccd|census|crdc_ext|highered|naep)/;
const files = fs.readdirSync(DATA).filter((f) => FAM.test(f)).map((f) => path.join(DATA, f))
  .concat(fs.readdirSync(ENT).filter((f) => /^(assess|ccd|census|crdc_ext|highered|naep)/.test(f) && f.endsWith('.json')).map((f) => path.join(ENT, f)));
const tracked = new Set(execFileSync('git', ['ls-files', 'public/data'], { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n'));
const own = files.filter((f) => !tracked.has(path.relative(REPO, f).replace(/\\/g, '/')));

const res = { seed: SEED, files: own.length, rows: 0, P1: 0, P2: 0, P3: 0, P4: 0, P4_ratio_rows: 0, P5: 0, P5_rows: 0, sample: { pairs: 0, cells: 0, bad: [] } };
await takeLock();
try {
  for (const f of own) {
    const rows = JSON.parse(fs.readFileSync(f, 'utf8'));
    const isEnt = f.startsWith(ENT); const keys = new Set();
    for (const r of rows) {
      if (!r || !r.indicator_id) continue;
      res.rows++;
      if (isPct(r.unit) && typeof r.denominator === 'number' && r.denominator < 100 && r.suppressed !== true && typeof r.value === 'number') res.P1++;
      if (r.suppressed === true && r.value !== null && r.value !== undefined) res.P2++;
      if (isEnt) { const k = [r.indicator_id, r.geography_id, r.geography_level, r.race_group, r.year, r.period, r.measure ?? ''].join('|'); if (keys.has(k)) res.P3++; else keys.add(k); }
      if (RATIO_IDS.has(r.indicator_id)) { res.P4_ratio_rows++; if (r.unit !== 'ratio') res.P4++; }
      if (EXPO_IDS.has(r.indicator_id) && typeof r.numerator === 'number' && typeof r.value === 'number' && r.denominator) { res.P5_rows++; if (Math.abs(100 * r.numerator / r.denominator - r.value) > 0.06) res.P5++; }
    }
  }
  // seeded sample of original vs fixed
  const rand = rng(SEED);
  const ALLOWED = new Set(['value', 'range_low', 'range_high', 'se', 'moe', 'moe_level', 'suppressed', 'suppression_reason', 'quality_flag', 'raw_value_suppressed', 'raw_range_low', 'raw_range_high', 'unit', 'numerator', 'measure']);
  for (const t of REPORT.touched) {
    const nf = fs.existsSync(path.join(ENT, t.file)) ? path.join(ENT, t.file) : path.join(DATA, t.file);
    const bk = path.join(BACKUP, t.file);
    if (!fs.existsSync(bk)) continue;                // only rewritten files have a backup
    const a = JSON.parse(fs.readFileSync(bk, 'utf8')); const b = JSON.parse(fs.readFileSync(nf, 'utf8'));
    if (a.length !== b.length) { res.sample.bad.push(`${t.file}: row count ${a.length} -> ${b.length}`); continue; }
    const n = Math.min(600, a.length);
    for (let q = 0; q < n; q++) {
      const i = Math.floor(rand() * a.length); const x = a[i]; const y = b[i]; res.sample.pairs++;
      for (const c of new Set([...Object.keys(x), ...Object.keys(y)])) {
        res.sample.cells++;
        if (String(x[c]) === String(y[c])) continue;
        if (!ALLOWED.has(c)) { res.sample.bad.push(`${t.file}[${i}] ${c}: ${x[c]} -> ${y[c]}`); continue; }
        if (c === 'value' && y.suppression_reason === 'low_n' && y.raw_value_suppressed !== x.value) res.sample.bad.push(`${t.file}[${i}] low_n raw value lost`);
        if (c === 'unit' && !(x.unit === 'rate' && y.unit === 'ratio')) res.sample.bad.push(`${t.file}[${i}] unit ${x.unit} -> ${y.unit}`);
      }
    }
  }
} finally { fs.rmSync(LOCK, { recursive: true, force: true }); }
res.sample.bad = res.sample.bad.slice(0, 20);
fs.writeFileSync('C:/Users/meeha/gate-scratch/stat-verify/topic-education/fixups-verify.json', JSON.stringify(res, null, 1));
const ok = res.P1 === 0 && res.P2 === 0 && res.P3 === 0 && res.P4 === 0 && res.P5 === 0 && res.sample.bad.length === 0 && res.sample.cells >= 300;
console.log(JSON.stringify({ ok, ...res }));
process.exit(ok ? 0 : 1);
