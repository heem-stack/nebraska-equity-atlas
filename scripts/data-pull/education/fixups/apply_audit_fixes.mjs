#!/usr/bin/env node
/**
 * topic-education audit fix-ups (post-processing of the STAGED education files and their metadata).
 * Idempotent: running it twice changes nothing the second time.
 *
 *   node scripts/data-pull/education/fixups/apply_audit_fixes.mjs            dry run (counts only, writes nothing)
 *   node scripts/data-pull/education/fixups/apply_audit_fixes.mjs --apply    rewrite the changed files atomically
 *
 * Fixes (findings topic-education-1..5):
 *   2  rows with denominator < 100 on a percent unit that are not suppressed -> suppressed, reason low_n,
 *      value and range nulled (raw kept in raw_value_suppressed / raw_range_low / raw_range_high), same shape as the CRDC rows
 *   3  entity files: a `measure` column carries the distinguishing dimension (grade / student group / sample) so the key
 *      (indicator_id, geography_id, year, race, measure) is unique, which is what lint-new-file and validate use
 *   4  unit `rate` -> `ratio` for nea_edu_ccd_student_teacher_ratio and nea_edu_ccd_lea_students_per_counselor
 *   5  nea_edu_crdc_teachers_{certified,inexperienced}_exposure_pct: numerator is rescaled to student-equivalents
 *      (sum of students x school share) so 100 * numerator / denominator reproduces the value
 *   1  (labels) only checked: the staged labels are unique and do not clash with the registry
 * The metadata edits (definitions, units, lower-bound sentences) are done by apply_metadata_fixes.mjs.
 *
 * Writes only to this task's staged files (public/data/geo_indicators_education_<family>* and public/data/education_entities/*).
 * Takes fix-reports/heavy.lock (mkdir lock + owner.txt) because it parses ~2.5 GB of JSON.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const DATA = path.join(REPO, 'public', 'data');
const ENT = path.join(DATA, 'education_entities');
const APPLY = process.argv.includes('--apply');
const LOCK = process.env.HEAVY_LOCK || 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/heavy.lock';
const BACKUP = process.env.FIXUP_BACKUP || 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/fixup-backup';
const REPORT = process.env.FIXUP_REPORT || 'C:/Users/meeha/gate-scratch/stat-verify/topic-education/fixups-report.json';

const FAM = /^geo_indicators_education_(assess|ccd|census|crdc_ext|highered|naep)/;
const ENT_FAM = /^(assess|ccd|census|crdc_ext|highered|naep)/;
const RATIO_IDS = new Set(['nea_edu_ccd_student_teacher_ratio', 'nea_edu_ccd_lea_students_per_counselor']);
const EXPO_IDS = new Set(['nea_edu_crdc_teachers_certified_exposure_pct', 'nea_edu_crdc_teachers_inexperienced_exposure_pct']);

// ---------------------------------------------------------------- heavy.lock
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function takeLock() {
  const t0 = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(LOCK);
      fs.writeFileSync(path.join(LOCK, 'owner.txt'), `session=topic-education task=apply_audit_fixes pid=${process.pid} started=${new Date().toISOString()}\n`);
      return;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const of = path.join(LOCK, 'owner.txt');
      let stale = false;
      try {
        const st = fs.statSync(of); const txt = fs.readFileSync(of, 'utf8'); const m = /pid=(\d+)/.exec(txt);
        stale = Date.now() - st.mtimeMs > 3 * 3600e3 && !(m && pidAlive(+m[1]));
      } catch { stale = false; }
      if (stale) { fs.rmSync(LOCK, { recursive: true, force: true }); continue; }
      if (Date.now() - t0 > 25 * 60e3) throw new Error('heavy.lock still held after 25 minutes; not proceeding');
      await sleep(15000);
    }
  }
}
const releaseLock = () => { try { fs.rmSync(LOCK, { recursive: true, force: true }); } catch { /* ignore */ } };

// ---------------------------------------------------------------- JSON layout preserved per file
function detectStyle(text, rows) {
  const cands = [
    { name: 'compact', enc: (r) => JSON.stringify(r) },
    { name: 'lf-lines', enc: (r) => '[\n' + r.map((x) => JSON.stringify(x)).join(',\n') + '\n]' },
    { name: 'lf-lines-nl', enc: (r) => '[\n' + r.map((x) => JSON.stringify(x)).join(',\n') + '\n]\n' },
    { name: 'crlf-lines', enc: (r) => '[\r\n' + r.map((x) => JSON.stringify(x)).join(',\r\n') + '\r\n]' },
    { name: 'crlf-lines-nl', enc: (r) => '[\r\n' + r.map((x) => JSON.stringify(x)).join(',\r\n') + '\r\n]\r\n' },
  ];
  for (const c of cands) if (c.enc(rows) === text) return c;
  return null;
}

// ---------------------------------------------------------------- the row rules
const isPct = (u) => u === 'percent_0_100' || u === 'percent';
const stats = { lowN: {}, expo: 0, expoBad: 0, ratio: 0, measure: {}, dupAfter: {}, unstyled: [], touched: [], rewritten: 0 };
const bump = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };

function lowN(r, fam) {
  if (!isPct(r.unit) || typeof r.denominator !== 'number' || r.denominator >= 100) return false;
  if (r.suppressed === true || typeof r.value !== 'number') return false;
  r.raw_value_suppressed = r.value;
  r.value = null;
  if ('range_low' in r || 'range_high' in r) { r.raw_range_low = r.range_low ?? null; r.raw_range_high = r.range_high ?? null; r.range_low = null; r.range_high = null; }
  for (const k of ['se', 'moe', 'moe_level']) if (k in r) r[k] = null;
  r.suppressed = true;
  r.suppression_reason = 'low_n';
  r.quality_flag = 'suppressed_low_n (denominator under 100)' + (r.quality_flag ? '; was: ' + r.quality_flag : '');
  bump(stats.lowN, fam);
  return true;
}

function expo(r) {
  if (!EXPO_IDS.has(r.indicator_id) || typeof r.numerator !== 'number' || typeof r.denominator !== 'number' || !r.denominator) return false;
  // reference value: the published value, or the value kept under suppression (CRDC low_n rows); null when neither exists
  const ref = typeof r.value === 'number' ? r.value : (typeof r.raw_value_suppressed === 'number' ? r.raw_value_suppressed : null);
  const reproduces = (n) => Math.abs(100 * n / r.denominator - ref) <= 0.06;
  // old scale = percentage points x students (numerator can reach 100 x denominator); new scale = student-equivalents (never above the denominator)
  const old = ref !== null ? !reproduces(r.numerator) : r.numerator > r.denominator * 1.0001;
  if (!old) return false;
  r.numerator = Math.round(r.numerator / 100 * 1e4) / 1e4;
  if (ref !== null && !reproduces(r.numerator)) stats.expoBad++;
  stats.expo++;
  return true;
}

function ratio(r) { if (RATIO_IDS.has(r.indicator_id) && r.unit === 'rate') { r.unit = 'ratio'; stats.ratio++; return true; } return false; }

function measureOf(r) {
  if (r.grade_edfacts !== undefined) return `grade=${r.grade_edfacts}`;
  if (r.grade !== undefined && r.grade !== null && String(r.indicator_id).startsWith('nea_edu_nde_')) return `grade=${r.grade}`;
  if (String(r.indicator_id).startsWith('nea_edu_naep_')) {
    const parts = [];
    if (r.student_group_code !== undefined && r.student_group_code !== null) parts.push(`student_group=${r.student_group_code}`);
    if (r.sample) parts.push(`sample=${r.sample}`);
    return parts.length ? parts.join(';') : null;
  }
  return null;
}

// ---------------------------------------------------------------- run
const files = fs.readdirSync(DATA).filter((f) => FAM.test(f)).map((f) => path.join(DATA, f))
  .concat(fs.readdirSync(ENT).filter((f) => ENT_FAM.test(f) && f.endsWith('.json')).map((f) => path.join(ENT, f)));
const tracked = new Set(execFileSync('git', ['ls-files', 'public/data'], { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n'));
const own = files.filter((f) => !tracked.has(path.relative(REPO, f).replace(/\\/g, '/')));
const skippedTracked = files.length - own.length;

function processFile(f, write) {
  const isEnt = f.startsWith(ENT);
  const text = fs.readFileSync(f, 'utf8');
  let rows; try { rows = JSON.parse(text); } catch { stats.unstyled.push(path.basename(f) + ' (parse)'); return 0; }
  if (!Array.isArray(rows)) { stats.unstyled.push(path.basename(f) + ' (not an array)'); return 0; }
  const fam = path.basename(f).replace(/^geo_indicators_education_/, '').split('_')[0];
  let changed = 0; const keys = new Set(); let dup = 0; let meas = 0;
  for (const r of rows) {
    if (!r || typeof r !== 'object' || !r.indicator_id) continue;
    if (lowN(r, fam)) changed++;
    if (expo(r)) changed++;
    if (ratio(r)) changed++;
    if (isEnt) {
      const m = measureOf(r);
      if (m !== null && r.measure !== m) { r.measure = m; changed++; meas++; }
      const k = [r.indicator_id, r.geography_id, r.geography_level, r.race_group, r.year, r.period, r.measure ?? ''].join('|');
      if (keys.has(k)) dup++; else keys.add(k);
    }
  }
  if (meas) bump(stats.measure, path.basename(f), meas);
  if (isEnt && dup) stats.dupAfter[path.basename(f)] = dup;
  if (!changed || !write) return changed;
  const style = detectStyle(text, JSON.parse(text));
  if (!style) { stats.unstyled.push(path.basename(f) + ' (layout not reproducible, left unchanged)'); return changed; }
  fs.mkdirSync(BACKUP, { recursive: true });
  const bk = path.join(BACKUP, path.basename(f));
  if (!fs.existsSync(bk)) fs.copyFileSync(f, bk);            // original kept outside the repo so the rewrite is reversible
  const tmp = f + '.tmp-fixup';
  fs.writeFileSync(tmp, style.enc(rows));
  const back = JSON.parse(fs.readFileSync(tmp, 'utf8'));
  if (back.length !== rows.length) { fs.rmSync(tmp); throw new Error('row count changed in ' + f); }
  fs.renameSync(tmp, f);
  stats.rewritten++;
  return changed;
}

await takeLock();
const t0 = Date.now();
let verdict = 'dry-run';
try {
  // pass 1: count only, check the invariants
  const touched = [];
  for (const f of own) { const c = processFile(f, false); if (c) { touched.push(f); stats.touched.push({ file: path.basename(f), changed: c }); } }
  const lowTotal = Object.values(stats.lowN).reduce((a, b) => a + b, 0);
  const famOk = Object.keys(stats.lowN).every((k) => k === 'assess' || k === 'naep');
  const lowOk = lowTotal === 0 || (famOk && stats.lowN.assess === 101287 && stats.lowN.naep === 834);
  const inv = { noDupAfter: Object.keys(stats.dupAfter).length === 0, expoExact: stats.expoBad === 0, lowNExpected: lowOk, allStyled: stats.unstyled.length === 0 };
  stats.invariants = inv;
  if (APPLY && Object.values(inv).every(Boolean)) {
    const snap = JSON.stringify({ lowN: stats.lowN, expo: stats.expo, expoBad: stats.expoBad, ratio: stats.ratio, measure: stats.measure, dupAfter: stats.dupAfter });
    for (const f of touched) processFile(f, true);          // pass 2: write
    Object.assign(stats, JSON.parse(snap));
    verdict = 'applied';
  } else if (APPLY) verdict = 'REFUSED: an invariant failed, nothing written';
} finally { releaseLock(); }

const out = { mode: verdict, seconds: (Date.now() - t0) / 1000, filesScanned: own.length, skippedTracked, ...stats };
fs.mkdirSync(path.dirname(REPORT), { recursive: true });
fs.writeFileSync(REPORT, JSON.stringify(out, null, 1));
console.log(JSON.stringify({ mode: out.mode, seconds: out.seconds, filesScanned: own.length, skippedTracked, lowN: stats.lowN, expo: stats.expo, expoBad: stats.expoBad, ratio: stats.ratio, measureFiles: Object.keys(stats.measure).length, measureRows: Object.values(stats.measure).reduce((a, b) => a + b, 0), invariants: stats.invariants, dupAfter: stats.dupAfter, unstyled: stats.unstyled, touched: stats.touched.length, rewritten: stats.rewritten }));
