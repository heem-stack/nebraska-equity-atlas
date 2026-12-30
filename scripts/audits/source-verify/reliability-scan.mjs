#!/usr/bin/env node
/**
 * source-verify / reliability-scan.mjs  -  RELIABILITY of every series (no network, no key, read-only).
 * Classifies every PUBLISHED cell (a number that is not suppressed) with the site's own lib/reliability.ts classifyReliability (bundled with esbuild at run
 * time, never re-implemented; the group-population rule and the precision basis are the ones scripts/audits/reliability/audit.mjs uses) and records, per
 * series x level, WHY each unreliable cell is unreliable. Output: <SCRATCH>/reliability-by-series.json, cached by shard-tree signature + the hash of
 * lib/reliability.ts, lib/data-standard-constants.json and this file.
 *   node scripts/audits/source-verify/reliability-scan.mjs [--force] [--levels=state,county,...]          (heavy: run under the machine lock)
 *
 * Unreliable cell, mutually exclusive causes in this priority order:
 *   guard_hidden     CV above 0.40 (or an exact zero percent with a margin above the data-standard bound): the site already withholds it at display (lib/data-guards.ts rule)
 *   source_flag      the SOURCE flags it Unreliable (quality_flag chr_unreliable_flag / unreliable, classifyReliability reason source_flag_unreliable)
 *   cv_unreliable    classifyReliability status 'unreliable' for any other reason (CV band above 30%, events below 20, zero estimates ...)
 *   precision_missing the series is registered with a precision basis (moe / se / counts) but the row carries none (reason declared_precision_missing)
 *   small_count_token a ';'-separated token of the row's own quality_flag marks an unstable small count / denominator (SMALL_COUNT_TOKENS), still shown as a plain number
 * Also recorded (not unreliable in the primary metric): use_with_caution, unknown ('reliability not reported'), modeled, not_applicable.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fork } from 'node:child_process';
import { loadReliability } from '../reliability/audit.mjs';
import { listGeographies, loadMergedShard } from '../reliability/shard-loader.mjs';
import { loadBasisMap } from '../reliability/run-support.mjs';
import { auditReasonCode } from '../reliability/audit-reason.mjs';
import { SCRATCH_DIR, ROOT, atomicWrite } from './lib/paths.mjs';
import { treeSignature } from './lib/served.mjs';

export const RELIABILITY_FILE = path.join(SCRATCH_DIR, 'reliability-by-series.json');
const SHARDS = path.join(ROOT, 'public', 'data', 'geo_shards');
const LEVELS = ['state', 'county', 'place', 'zcta', 'tract'];
const POP_ID = 'acs5_b01001_population';
const DEC_ID = 'dec_pl94171_population';
const STATUSES = ['reliable', 'use_with_caution', 'unreliable', 'suppressed', 'unknown', 'modeled', 'not_applicable'];
/** quality_flag tokens (written by the pipeline) that mark an unstable small count / denominator but leave the value as a plain number */
export const SMALL_COUNT_TOKENS = ['small_count_lt5_unstable', 'small_count_lt20_unstable', 'small_count_lt5', 'small_denominator', 'numerator_below_20', 'denominator_below_100',
  'low_reliability_cv_gt40pct', 'small_sample_n_lt100_moe_approx', 'small_n_1_to_4_loans', 'reliability_low'];
const TOKEN_SET = new Set(SMALL_COUNT_TOKENS);
/** quality_flag is a ';'-separated list of notes; the tokens that mark an unstable small count / denominator */
export const smallTokensOf = (flag) => (typeof flag === 'string' ? flag.split(';').map((t) => t.trim()).filter((t) => TOKEN_SET.has(t)) : []);
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };

const hashFiles = (files) => { const h = crypto.createHash('sha1'); for (const f of files) h.update(fs.readFileSync(f)); return h.digest('hex').slice(0, 16); };
export const scanSalt = () => hashFiles([path.join(ROOT, 'lib', 'reliability.ts'), path.join(ROOT, 'lib', 'data-standard-constants.json'), fileURLToPath(import.meta.url), path.join(ROOT, 'scripts', 'audits', 'reliability', 'audit-reason.mjs'), path.join(ROOT, 'scripts', 'audits', 'reliability', 'precision-basis.generated.json')]);

const newRec = () => ({ pub: 0, supp: 0, guard: 0, srcflag: 0, cv: 0, dpm: 0, token: 0, caution: 0, unknown: 0, modeled: 0, na: 0, reliable: 0, zeroEst: 0, flags: {}, codes: {} });

function scanLevel(level) {
  const R = loadReliability();
  const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8').replace(/^\uFEFF/, '')).indicators;
  const BASIS = loadBasisMap(ROOT);
  const ZERO_PCT_MAX = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib', 'data-standard-constants.json'), 'utf8')).ZERO_PCT_MAX_MOE_PTS;
  const famCache = new Map();
  const famOf = (id) => { if (!famCache.has(id)) famCache.set(id, R.inferSourceFamily(reg[id]?.source ?? null)); return famCache.get(id); };
  const out = new Map();   // id -> rec
  let rows = 0;
  for (const f of listGeographies(SHARDS, level)) {
    const sh = loadMergedShard(SHARDS, level, f);
    const popIdx = new Set(); sh.ind.forEach((x, k) => { if (x[0] === POP_ID) popIdx.add(k); });
    const popBy = new Map();
    if (popIdx.size) for (const r of sh.rows) {
      if (!popIdx.has(r[0])) continue;
      const race = sh.race[r[1]][0]; const yr = Number(r[2]); let v = null;
      if (r[3] != null && r[4] === 0) v = r[3]; else if (r[4] > 1 && sh.why[r[4] - 2] === 'zero_population') v = 0;
      if (v == null) continue;
      let m = popBy.get(race); if (!m) { m = new Map(); popBy.set(race, m); } m.set(yr, v);
    }
    const decIdx = new Set(); sh.ind.forEach((x, k) => { if (x[0] === DEC_ID) decIdx.add(k); });
    const dec2020 = new Map();
    if (decIdx.size) for (const r of sh.rows) if (decIdx.has(r[0]) && Number(r[2]) === 2020 && r[3] != null && r[4] === 0) dec2020.set(sh.race[r[1]][0], r[3]);
    const popFor = (race, year) => {
      const m = popBy.get(race); if (!m) return null;
      const y = Number(year); if (m.has(y)) return m.get(y);
      let best = null, bd = Infinity;
      for (const [yy, vv] of m) { const d = Math.abs(yy - (Number.isFinite(y) ? y : 9999)); if (d < bd) { bd = d; best = vv; } }
      return best;
    };
    for (let n = 0; n < sh.rows.length; n++) {
      const row = sh.rows[n]; const [i, ri, year, value, s, mi] = row; const extra = row[6];
      rows++;
      const id = sh.ind[i][0]; const race = sh.race[ri][0];
      let L = out.get(id); if (!L) { L = newRec(); out.set(id, L); }
      if (s > 0 || value == null || typeof value !== 'number') { if (s > 0) L.supp++; continue; }
      L.pub++;
      const e = reg[id]; const meas = mi > 0 ? sh.meas[mi] : '';
      const unit = (e?.measures?.[meas]?.unit) ?? e?.unit ?? null;
      const moe = (sh.moe ? sh.moe[n] : null) ?? extra?.moe ?? null;
      const nNum = (sh.num ? sh.num[n] : null) ?? extra?.numerator ?? null;
      const nDen = (sh.den ? sh.den[n] : null) ?? extra?.denominator ?? null;
      const nSe = (sh.se ? sh.se[n] : null) ?? extra?.se ?? null;
      const flag = extra?.quality_flag ?? null;
      const toks = smallTokensOf(flag);
      for (const t of toks) L.flags[t] = (L.flags[t] || 0) + 1;
      const pctUnit = unit === 'percent_0_100';
      const guardHidden = (typeof moe === 'number' && moe > 0 && value > 0 && moe / 1.645 / value > 0.4)
        || (typeof moe === 'number' && value === 0 && ((pctUnit && moe > ZERO_PCT_MAX) || (unit === 'proportion' && moe * 100 > ZERO_PCT_MAX)));
      if (guardHidden) { L.guard++; continue; }
      const groupPop = popFor(race, year);
      const res = R.classifyReliability({
        value, moe, unit, source_family: famOf(id), geography_level: level, race, year, n_numerator: nNum, n_denominator: nDen, se: nSe,
        group_population: groupPop === 0 ? 0 : null, zero_is_exact: groupPop === 0 && dec2020.get(race) === 0, precision_basis: BASIS.get(id) ?? null, quality_flag: flag, noCi: true,
      });
      const code = auditReasonCode(res, BASIS.get(id));
      if (res.status === 'unreliable') { if (res.reason_code === 'source_flag_unreliable') L.srcflag++; else { L.cv++; L.codes[res.reason_code] = (L.codes[res.reason_code] || 0) + 1; } }
      else if (code === 'declared_precision_missing') L.dpm++;
      else if (toks.length) L.token++;
      else if (res.status === 'use_with_caution') { L.caution++; if (res.reason_code === 'zero_estimate' || res.reason_code === 'zero_events') L.zeroEst++; }
      else if (res.status === 'unknown') { L.unknown++; L.codes[code] = (L.codes[code] || 0) + 1; }
      else if (res.status === 'modeled') L.modeled++;
      else if (res.status === 'not_applicable') L.na++;
      else if (res.status === 'reliable') L.reliable++;
      else if (res.status === 'suppressed') { L.cv++; L.codes['standard_says_suppress:' + res.reason_code] = (L.codes['standard_says_suppress:' + res.reason_code] || 0) + 1; }
    }
  }
  return { level, rows, series: [...out.entries()] };
}

export async function runScan({ levels = LEVELS, force = false, log = () => {} } = {}) {
  const sig = treeSignature(); const salt = scanSalt();
  if (!force && fs.existsSync(RELIABILITY_FILE)) {
    const j = JSON.parse(fs.readFileSync(RELIABILITY_FILE, 'utf8'));
    if (j.tree_signature === sig && j.salt === salt && levels.every((l) => j.levels.includes(l))) { log('reliability scan reused'); return j; }
  }
  const t0 = Date.now();
  const queue = [...levels]; const results = [];
  await Promise.all(Array.from({ length: Math.min(2, queue.length) }, async () => {
    while (queue.length) {
      const level = queue.shift();
      results.push(await new Promise((resolve, reject) => {
        const child = fork(fileURLToPath(import.meta.url), ['--worker', `--level=${level}`], { execArgv: ['--max-old-space-size=3072'] });
        child.on('message', resolve); child.on('error', reject);
        child.on('exit', (c) => { if (c) reject(new Error(`reliability worker ${level} exited ${c}`)); });
      }));
      log(`reliability scan ${level} done`);
    }
  }));
  const series = {};
  let rows = 0;
  for (const r of results) {
    rows += r.rows;
    for (const [id, L] of r.series) {
      const S = (series[id] ??= { levels: {} });
      S.levels[r.level] = L;
    }
  }
  const out = { generated_at: new Date().toISOString(), tree_signature: sig, salt, levels, rows, seconds: Math.round((Date.now() - t0) / 1000), small_count_tokens: SMALL_COUNT_TOKENS, series };
  atomicWrite(RELIABILITY_FILE, JSON.stringify(out));
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain && process.argv.includes('--worker')) {
  const res = scanLevel(arg('level'));
  process.send(res, () => process.exit(0));
} else if (isMain) {
  const r = await runScan({ levels: (arg('levels', '') || '').split(',').filter(Boolean).length ? arg('levels').split(',') : LEVELS, force: process.argv.includes('--force'), log: console.log });
  console.log('rows', r.rows, 'series', Object.keys(r.series).length, 'seconds', r.seconds, '->', RELIABILITY_FILE);
}
export { STATUSES };
