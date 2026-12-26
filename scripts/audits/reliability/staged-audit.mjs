#!/usr/bin/env node
/**
 * Staged-file reliability audit (session topic-reliability). The shard audit (audit.mjs) only sees what stat-datawriter has already folded into
 * public/data/geo_shards. This script classifies the row files that are STAGED in public/data/geo_indicators_*.json but not yet in the shard index
 * (births, deaths, cancer, disability, providers, Medicaid, environment, rural pools, demographics back-fill ...), with the same library
 * (lib/reliability.ts bundled with esbuild: no second implementation).
 *
 *   node scripts/audits/reliability/staged-audit.mjs [--out <dir>] [--match <regex on file name>] [--workers 4]
 *
 * Writes: <out>/staged-reliability-by-topic-year.csv   topic x level x year x race class (all | black): counts per status
 *         <out>/staged-reliability-series.csv          one row per indicator id: counts per status, what precision fields the rows carry, diagnosis and exact ask
 *         <out>/staged-reliability-summary.json        per topic totals and shares
 * Row shapes differ by producer: level = geography_level | geo_type, race = race_group | raceth_label, unit percent -> percent_0_100, se from rse_percent,
 * 'modeled' estimate_type -> the modeled family. Rows from files already in the shard index are skipped (they are in audit.mjs).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { acquireHeavyLock, md5, cacheGet, cacheSet, cacheSalt, perfLine, peakRssMB, loadBasisMap } from './run-support.mjs';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const STATUSES = ['reliable', 'use_with_caution', 'unreliable', 'suppressed', 'unknown', 'modeled', 'not_applicable'];
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const blank = () => Object.fromEntries(STATUSES.map(s => [s, 0]));
const LEVELS = new Set(['state', 'county', 'place', 'zcta', 'tract', 'region', 'school', 'district']);
const LEVEL_CODE = { 1: 'state', 2: 'state', 3: 'county', 4: 'place', 7: 'tract' };

function loadReliability() {
  const esbuild = createRequire(import.meta.url)('esbuild');
  const out = path.join(os.tmpdir(), `reliability-staged-${process.pid}.cjs`);
  esbuild.buildSync({ entryPoints: [path.join(ROOT, 'lib', 'reliability.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent' });
  const mod = createRequire(import.meta.url)(out);
  try { fs.unlinkSync(out); } catch { /* ignore */ }
  return mod;
}
const topicOf = (file) => { const t = path.basename(file).replace(/^geo_indicators_/, '').split('_'); return (t[0] === 'vital' && t[1] ? `vital_${t[1]}` : t[0]).replace(/\.json$/, ''); };
const canonUnit = (u) => { const v = String(u ?? '').trim().toLowerCase(); return ({ percent: 'percent_0_100', '%': 'percent_0_100', pct: 'percent_0_100', per_100k: 'rate_per_100k', per100k: 'rate_per_100k' })[v] ?? v; };
const num = (x) => { const n = typeof x === 'string' ? parseFloat(x) : x; return typeof n === 'number' && Number.isFinite(n) ? n : null; };

// precision_basis per indicator id: manifests > registry > topic-reliability override (run-support.loadBasisMap)
const BASIS = loadBasisMap(ROOT);
// a cached file result stays valid while the basis of ITS OWN ids is unchanged (a basis edit for one series does not reclassify every file)
const basisKey = (ids) => crypto.createHash('md5').update(JSON.stringify(ids.map((i) => [i, BASIS.get(i) ?? null]))).digest('hex').slice(0, 8);

function classifyFile(buf, file, R) {
  const byTopicYear = new Map(); const series = new Map();
  let rows;
  try { const j = JSON.parse(buf.toString('utf8')); rows = Array.isArray(j) ? j : (j.rows ?? j.records ?? []); } catch (e) { return { error: `${path.basename(file)}: ${e.message}`, byTopicYear: [], series: [], n: 0 }; }
    const topic = topicOf(file);
    for (const r of rows) {
      const id = r.indicator_id; if (!id) continue;
      let level = r.geography_level ?? r.geo_type; if (typeof level === 'number' || /^\d$/.test(String(level))) level = LEVEL_CODE[Number(level)] ?? 'other';
      level = LEVELS.has(level) ? level : (level ? String(level) : 'unknown');
      const race = String(r.race_group ?? r.raceth_label ?? 'all').toLowerCase().startsWith('black') ? 'black' : String(r.race_group ?? 'all').toLowerCase();
      const yr = parseInt(String(r.year ?? '').slice(0, 4), 10); const year = Number.isFinite(yr) ? yr : 0;
      const unit = canonUnit(r.unit);
      let fam = R.inferSourceFamily(`${r.source ?? ''} ${r.table ?? ''}`);
      if (r.estimate_type === 'modeled' || /modeled/.test(String(r.quality_flag ?? ''))) fam = /PLACES|500Cities/i.test(String(r.source)) ? 'places' : (fam === 'generic' ? 'places' : fam);
      if (/500Cities|PLACES/i.test(String(r.source ?? ''))) fam = 'places';
      const value = num(r.value); const moe = num(r.moe ?? r.margin_of_error);
      const rse = num(r.rse_percent); const se = rse != null && value != null ? Math.abs(value) * rse / 100 : null;
      const sup = r.suppressed === true || r.suppressed === 1 || r.suppressed === 'true';
      const res = R.classifyReliability({ value: sup ? null : value, moe, moe_level: num(r.moe_level), se, unit, source_family: fam, geography_level: level, race, year,
        n_numerator: num(r.numerator), n_denominator: num(r.denominator), group_population: num(r.group_population), precision_basis: r.precision_basis ?? BASIS.get(id) ?? null, suppressed: sup, suppression_reason: r.suppression_reason ?? null, noCi: true });
      const yk = `${topic}|${level}|${year}|${race === 'black' ? 'black' : 'all'}`;
      let Y = byTopicYear.get(yk); if (!Y) { Y = blank(); byTopicYear.set(yk, Y); } Y[res.status]++;
      let S = series.get(id);
      if (!S) { S = { topic, label: r.indicator ?? r.label ?? r.indicator_label ?? '', source: String(r.source ?? '').slice(0, 60), unit, fam, n: 0, st: blank(), y0: 9999, y1: 0, levels: {}, moe: 0, num: 0, den: 0, ci: 0, lowflag: 0, reasons: {}, files: new Set() }; series.set(id, S); }
      S.n++; S.st[res.status]++; if (year && year < S.y0) S.y0 = year; if (year > S.y1) S.y1 = year; S.levels[level] = (S.levels[level] || 0) + 1;
      if (moe != null) S.moe++; if (num(r.numerator) != null) S.num++; if (num(r.denominator) != null) S.den++; if (r.ci_low != null || se != null) S.ci++;
      if (r.low_reliability) S.lowflag++; S.reasons[res.reason_code] = (S.reasons[res.reason_code] || 0) + 1; S.files.add(path.basename(file));
    }
  return { byTopicYear: [...byTopicYear], series: [...series].map(([k, v]) => [k, { ...v, files: [...v.files] }]), n: rows.length };
}

function workerRun(files) {
  const t0 = Date.now(); const R = loadReliability(); const salt = cacheSalt(ROOT, [__filename]);
  const out = []; const errors = []; let cached = 0; let parsed = 0; let n = 0;
  for (const file of files) {
    let buf; try { buf = fs.readFileSync(file); } catch (e) { errors.push(`${path.basename(file)}: ${e.message}`); continue; }
    const key = `${md5(buf)}:${salt}`; const name = path.basename(file);
    let r = cacheGet('staged', name, key);
    if (r && r.basisKey === basisKey(r.ids ?? [])) cached++; else { r = classifyFile(buf, file, R); if (!r.error) { r.ids = r.series.map(([k]) => k); r.basisKey = basisKey(r.ids); cacheSet('staged', name, key, r); } parsed++; }
    if (r.error) errors.push(r.error); else { out.push(r); n += r.n; }
  }
  const seconds = (Date.now() - t0) / 1000;
  return { files: out, errors, perf: { files: files.length, cached, parsed, seconds, rssMB: peakRssMB(), line: perfLine(`staged worker (${cached} files from cache, ${parsed} classified)`, seconds, n, peakRssMB()) } };
}

if (process.argv.includes('--worker')) {
  const files = JSON.parse(fs.readFileSync(arg('list'), 'utf8'));
  process.send(workerRun(files), () => process.exit(0));
} else {
  const outDir = arg('out', path.join(ROOT, 'reports', 'reliability')); fs.mkdirSync(outDir, { recursive: true });
  const heavyRun = !process.argv.includes('--no-lock') && !arg('match', null);
  if (heavyRun) await acquireHeavyLock('reliability staged-audit.mjs (all staged files)');
  const nWorkers = Number(arg('workers', '2')); const match = new RegExp(arg('match', '.'));
  const inShards = new Set(JSON.parse(fs.readFileSync(path.join(DATA, 'geo_shards', 'index.json'), 'utf8')).sources);
  const files = fs.readdirSync(DATA).filter(f => /^geo_indicators_.*\.json$/.test(f) && !inShards.has(f) && match.test(f)).map(f => path.join(DATA, f));
  files.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  const buckets = Array.from({ length: nWorkers }, () => ({ files: [], size: 0 }));
  for (const f of files) { const b = buckets.reduce((m, x) => (x.size < m.size ? x : m)); b.files.push(f); b.size += fs.statSync(f).size; }
  const t0 = Date.now();
  const results = await Promise.all(buckets.filter(b => b.files.length).map((b, i) => new Promise((resolve, reject) => {
    const list = path.join(os.tmpdir(), `staged-list-${process.pid}-${i}.json`); fs.writeFileSync(list, JSON.stringify(b.files));
    const child = fork(__filename, ['--worker', '--list', list]);
    child.on('message', m => { try { fs.unlinkSync(list); } catch { /* ignore */ } resolve(m); }); child.on('error', reject);
    child.on('exit', code => { if (code) reject(new Error(`worker ${i} exited ${code}`)); });
  })));
  const csv = (rows) => rows.map(r => r.map(c => (typeof c === 'string' && /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n';
  const yt = new Map(); const ser = new Map(); const errors = [];
  for (const w of results) console.error(w.perf.line);
  for (const r of results.flatMap(w => { errors.push(...w.errors); return w.files; })) {
    for (const [k, v] of r.byTopicYear) { const t = yt.get(k) ?? blank(); for (const s of STATUSES) t[s] += v[s]; yt.set(k, t); }
    for (const [id, v] of r.series) {
      const t = ser.get(id);
      if (!t) { ser.set(id, { ...v, files: new Set(v.files) }); continue; }
      t.n += v.n; for (const s of STATUSES) t.st[s] += v.st[s]; t.y0 = Math.min(t.y0, v.y0); t.y1 = Math.max(t.y1, v.y1);
      for (const [l, n] of Object.entries(v.levels)) t.levels[l] = (t.levels[l] || 0) + n;
      t.moe += v.moe; t.num += v.num; t.den += v.den; t.ci += v.ci; t.lowflag += v.lowflag; for (const [c, n] of Object.entries(v.reasons)) t.reasons[c] = (t.reasons[c] || 0) + n; v.files.forEach(f => t.files.add(f));
    }
  }
  const head = ['n_reliable', 'n_caution', 'n_unreliable', 'n_suppressed', 'n_unknown', 'n_modeled', 'n_not_applicable'];
  const cols = (s) => [s.reliable, s.use_with_caution, s.unreliable, s.suppressed, s.unknown, s.modeled, s.not_applicable];
  const rowsYT = [['topic', 'geography_level', 'year', 'race_class', ...head, 'n_total']];
  for (const [k, v] of [...yt].sort()) { const [t, l, y, rc] = k.split('|'); rowsYT.push([t, l, y, rc, ...cols(v), STATUSES.reduce((a, s) => a + v[s], 0)]); }
  fs.writeFileSync(path.join(outDir, 'staged-reliability-by-topic-year.csv'), csv(rowsYT));

  // diagnosis of every series that is mostly unknown / unreliable: what is missing and the exact ask
  const diagnose = (id, S) => {
    const unk = S.st.unknown / Math.max(1, S.n); const unrel = S.st.unreliable / Math.max(1, S.n);
    const isRate = /rate|percent|share|proportion/.test(S.unit);
    if (unk > 0.5) {
      if (S.fam === 'qwi') return ['source publishes no precision (noise-infused QWI)', 'ui', 'flag honestly: badge "Reliability not reported" with the QWI note; no data ask'];
      if (isRate && S.num === 0 && S.den === 0) return ['rate or percent without MOE, SE, numerator or denominator', 'datawriter/topic', `carry numerator and denominator (or moe) for ${id} from the source file; source: ${S.source}`];
      if (isRate && (S.num === 0 || S.den === 0)) return ['rate with only one of numerator/denominator', 'datawriter/topic', `carry the missing ${S.num === 0 ? 'numerator' : 'denominator'} for ${id}`];
      if (!isRate && S.unit === 'count' && S.fam !== 'acs') return ['count of a sampled source without precision', 'datawriter/topic', `carry moe or se for ${id} (source ${S.source})`];
      if (S.fam === 'acs') return ['ACS-derived value without MOE', 'datawriter/topic', `carry the ACS moe for ${id}`];
      return ['no precision fields', 'datawriter/topic', `carry moe/se or counts for ${id}`];
    }
    if (unrel > 0.3) return ['thin local data: many cells unreliable', 'ui', 'show with the unreliable badge; offer the county/rural-pool/state fallback'];
    return ['', '', ''];
  };
  const rowsS = [['series', 'topic', 'label', 'source', 'unit', 'family', 'first_year', 'last_year', 'n_values', ...head, 'share_unreliable', 'share_unknown', 'rows_with_moe', 'rows_with_numerator', 'rows_with_denominator', 'rows_flagged_low_reliability_by_source', 'diagnosis', 'owner', 'exact_ask']];
  const summary = {};
  for (const [id, S] of [...ser].sort((a, b) => b[1].n - a[1].n)) {
    const [d, o, a] = diagnose(id, S);
    rowsS.push([id, S.topic, S.label, S.source, S.unit, S.fam, S.y0 === 9999 ? '' : S.y0, S.y1 || '', S.n, ...cols(S.st), (S.st.unreliable / S.n).toFixed(4), (S.st.unknown / S.n).toFixed(4), S.moe, S.num, S.den, S.lowflag, d, o, a]);
    const T = summary[S.topic] ?? (summary[S.topic] = { series: 0, n: 0, ...blank(), series_mostly_unknown: 0, years: [9999, 0] });
    T.series++; T.n += S.n; for (const s of STATUSES) T[s] += S.st[s]; if (S.st.unknown / S.n > 0.5) T.series_mostly_unknown++; if (S.y0 < T.years[0]) T.years[0] = S.y0; if (S.y1 > T.years[1]) T.years[1] = S.y1;
  }
  fs.writeFileSync(path.join(outDir, 'staged-reliability-series.csv'), csv(rowsS));
  fs.writeFileSync(path.join(outDir, 'staged-reliability-summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), perf: results.map(w => w.perf), files: files.length, errors, topics: summary }, null, 1));
  console.log(JSON.stringify({ files: files.length, series: ser.size, topics: Object.keys(summary).length, errors: errors.length, seconds: Math.round((Date.now() - t0) / 1000), outDir }));
}
