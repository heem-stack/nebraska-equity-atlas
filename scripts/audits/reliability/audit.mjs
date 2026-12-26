#!/usr/bin/env node
/**
 * Reliability audit (session topic-reliability). Classifies EVERY row of every geography shard with lib/reliability.ts
 * (the single implementation: the TypeScript is bundled with esbuild at run time, never re-implemented here) and writes the ledgers.
 *
 *   node scripts/audits/reliability/audit.mjs [--out <dir>] [--sample <n shards per level>] [--levels county,place,...] [--gate | --write-baseline]
 *   --gate            exit 1 when a new series ships without MOE/counts, a series gets worse, or the unreliable share rises (baseline.json)
 *
 * Reads : public/data/geo_shards/<level>/<id>.json + the parts named in geo_shards/<level>-parts.json (core+parts merged by shard-loader.mjs via readGeoShardRows), indicator_registry.json
 * Writes: <out>/reliability-by-year.csv             level x data year x race class (all | black): shares reliable / unreliable / unknown (target range 2010-latest)
 *         <out>/reliability-by-domain.csv           level x domain (topic) x race class
 *         <out>/reliability-reasons.csv           level x family x race x status x reason code (why each value got its status)
 *         <out>/reliability-ledger.csv            one row per series (indicator id) x geography level x race
 *         <out>/reliability-ledger-family.csv     source family x geography level x race
 *         <out>/reliability-thin-population.csv   displayed values by group-population bucket (level x race x bucket)
 *         <out>/reliability-geographies.csv       per geography: group population and displayed values for Black residents
 *         <out>/reliability-evidence.json         totals, reason codes, worst series, pipeline conflicts
 * No network, no keys. Rows are counted as DISPLAYED when value is a number and the row is not flagged suppressed in the shard.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { acquireHeavyLock, md5, cacheGet, cacheSet, cacheSalt, perfLine, peakRssMB, loadBasisMap } from './run-support.mjs';
const BASIS = loadBasisMap(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..'));
import { auditReasonCode } from './audit-reason.mjs';
import { listGeographies, shardFiles, loadMergedShard } from './shard-loader.mjs';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const SHARDS = process.env.RELIABILITY_SHARDS ?? path.join(DATA, 'geo_shards'); // tests point this at a temp copy; split shards (core + parts) are read through shard-loader.mjs
const LEVELS = ['state', 'county', 'place', 'zcta', 'tract', ...(fs.existsSync(path.join(SHARDS, 'region')) ? ['region'] : [])]; // region = the rural pool geographies (frontier, micropolitan, ...)
const STATUSES = ['reliable', 'use_with_caution', 'unreliable', 'suppressed', 'unknown', 'modeled', 'not_applicable'];
const POP_ID = 'acs5_b01001_population';
const DEC_ID = 'dec_pl94171_population'; // exact 2020 Census counts (explicit zero cells exist at county level only; absence is NOT a zero)
const ZERO_PCT_MAX = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib', 'data-standard-constants.json'), 'utf8')).ZERO_PCT_MAX_MOE_PTS;
const BUCKETS = [['0', 0, 0], ['1-49', 1, 49], ['50-99', 50, 99], ['100-499', 100, 499], ['500-999', 500, 999], ['1000-4999', 1000, 4999], ['5000+', 5000, Infinity]];

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };

function loadReliability() {
  const esbuild = createRequire(import.meta.url)('esbuild');
  const out = path.join(os.tmpdir(), `reliability-bundle-${process.pid}.cjs`);
  esbuild.buildSync({ entryPoints: [path.join(ROOT, 'lib', 'reliability.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: out, logLevel: 'silent' });
  const mod = createRequire(import.meta.url)(out);
  try { fs.unlinkSync(out); } catch { /* ignore */ }
  return mod;
}

const bucketOf = (pop) => (pop == null ? 'no_population_row' : BUCKETS.find(([, lo, hi]) => pop >= lo && pop <= hi)[0]);
const blank = () => Object.fromEntries(STATUSES.map(s => [s, 0]));

function auditShard(sh, R, reg, famOf, level) {
  const ledger = new Map();       // `${id}|${race}` -> { fam, n, srcSupp, st{}, yearMax }
  const thin = new Map();         // `${race}|${bucket}` -> st{} + n
  const reasons = new Map();      // `${fam}|${race}|${status}|${code}` -> n
  const yearAgg = new Map();      // `${year}|${all|black}` -> st{}
  const domAgg = new Map();       // `${domain}|${all|black}` -> st{}
  const emptyGroup = { zero: 0, nonzero: 0, rate_or_amount_unreliable_or_na: 0, acs_zero_but_2020_census_positive: 0, acs_zero_and_2020_census_exact_zero: 0, acs_zero_no_decennial_cell: 0 };
  const conflict = { displayed_but_must_hide: new Map(), qualityflag_but_reliable: new Map(), unreliable_displayed: 0, na_with_value: 0 };
  let rows = 0; let g;
  {
    // group population by race and year (ACS B01001); a row uses the same year, else the nearest year
    // one indicator id can have several ind entries in a shard (one per source file / period: Douglas has three B01001 entries, 2009-2013, 2014-2018, 2019-2024): use ALL of them
    const popIdx = new Set(); sh.ind.forEach((x, k) => { if (x[0] === POP_ID) popIdx.add(k); });
    const popBy = new Map(); // race -> Map(year -> pop)
    if (popIdx.size) {
      for (const r of sh.rows) {
        if (!popIdx.has(r[0])) continue;
        const race = sh.race[r[1]][0]; const yr = Number(r[2]);
        let v = null;
        if (r[3] != null && r[4] === 0) v = r[3];
        else if (r[4] > 1 && sh.why[r[4] - 2] === 'zero_population') v = 0;
        if (v == null) continue;
        let m = popBy.get(race); if (!m) { m = new Map(); popBy.set(race, m); }
        m.set(yr, v);
      }
    }
    // exact decennial 2020 counts by race: >0 proves the group exists, an explicit 0 is an exact zero
    const decIdx = new Set(); sh.ind.forEach((x, k) => { if (x[0] === DEC_ID) decIdx.add(k); }); const dec2020 = new Map();
    if (decIdx.size) for (const r of sh.rows) { if (decIdx.has(r[0]) && Number(r[2]) === 2020 && r[3] != null && r[4] === 0) dec2020.set(sh.race[r[1]][0], r[3]); }
    const popFor = (race, year) => {
      const m = popBy.get(race); if (!m) return null;
      const y = Number(year); if (m.has(y)) return m.get(y);
      let best = null; let bd = Infinity;
      for (const [yy, vv] of m) { const d = Math.abs(yy - (Number.isFinite(y) ? y : 9999)); if (d < bd) { bd = d; best = vv; } }
      return best;
    };
    const pop = new Map(); for (const [race, m] of popBy) { const ys = [...m.keys()].sort((a, b) => b - a); pop.set(race, m.get(ys[0])); }
    g = { id: sh.gid ?? sh.id, level, popBlack: pop.get('black') ?? null, popAll: pop.get('all') ?? null, blackValues: 0, blackReliable: 0, blackCaution: 0, blackUnreliable: 0, blackSuppressedByRule: 0, blackUnknown: 0, blackModeled: 0, blackNA: 0 };
    for (let n = 0; n < sh.rows.length; n++) {
      const row = sh.rows[n]; const [i, ri, year, value, s, mi] = row; const extra = row[6];
      rows++;
      const [id, , , , ] = sh.ind[i]; const race = sh.race[ri][0];
      const e = reg[id]; const meas = mi > 0 ? sh.meas[mi] : '';
      const unit = (e?.measures?.[meas]?.unit) ?? e?.unit ?? null;
      const fam = famOf(id);
      const sourceSuppressed = s > 0;
      const reason = s > 1 ? sh.why[s - 2] : null;
      const groupPop = popFor(race, year);
      const key = `${id}|${race}`;
      let L = ledger.get(key);
      if (!L) { L = { fam, n: 0, srcSupp: 0, guard: 0, zero: 0, st: blank(), yearMax: 0, moe: 0, num: 0, den: 0 }; ledger.set(key, L); }
      if (sourceSuppressed || value == null || typeof value !== 'number') { if (sourceSuppressed) L.srcSupp++; continue; }
      const moe = (sh.moe ? sh.moe[n] : null) ?? extra?.moe ?? null;
      if (typeof moe === 'number') L.moe++; const nNum = (sh.num ? sh.num[n] : null) ?? extra?.numerator ?? null; const nDen = (sh.den ? sh.den[n] : null) ?? extra?.denominator ?? null; const nSe = (sh.se ? sh.se[n] : null) ?? extra?.se ?? null; // v1 shards carry numerator / denominator / se in the row extras, v2 in columns
      if (typeof nNum === 'number') L.num++; if (typeof nDen === 'number') L.den++; if (typeof nSe === 'number') L.se = (L.se || 0) + 1; if (extra?.moe_basis === 'quadrature_approx') L.approx = (L.approx || 0) + 1; // approximate margin (summed race tables), still a margin // what the shard row carries (evidence for precision_basis)
      // what lib/data-guards.ts publishedValue() already withholds at display: CV > 0.40 (SE = MOE/1.645) and a 0 percent with MOE > 9 points
      const pctUnit = unit === 'percent_0_100';
      const guardHidden = (typeof moe === 'number' && moe > 0 && value > 0 && moe / 1.645 / value > 0.4)
        || (typeof moe === 'number' && value === 0 && ((pctUnit && moe > ZERO_PCT_MAX) || (unit === 'proportion' && moe * 100 > ZERO_PCT_MAX)));
      if (guardHidden) { L.guard = (L.guard || 0) + 1; continue; }
      const res = R.classifyReliability({
        value, moe, unit, source_family: fam, geography_level: level, race, year,
        n_numerator: nNum, n_denominator: nDen, se: nSe,
        group_population: groupPop === 0 ? 0 : null, zero_is_exact: groupPop === 0 && dec2020.get(race) === 0, precision_basis: BASIS.get(id) ?? null, noCi: true,
      });
      const reasonCode = auditReasonCode(res, BASIS.get(id)); // exact_count rates without carried counts are not a data fault (main, 2026-12-25)
      L.n++; L.st[res.status]++; if (reasonCode === 'declared_precision_missing') L.dpm = (L.dpm || 0) + 1; if (res.status === 'use_with_caution' && (res.reason_code === 'zero_estimate' || res.reason_code === 'zero_events')) L.zero++; if (Number(year) > L.yearMax) L.yearMax = Number(year);
      { const rc = race === 'black' ? 'black' : 'all'; const yk = `${Number(year) || 0}|${rc}`; const dk = `${e?.domain ?? 'unregistered'}|${rc}`;
        let Y = yearAgg.get(yk); if (!Y) { Y = blank(); yearAgg.set(yk, Y); } Y[res.status]++;
        let D = domAgg.get(dk); if (!D) { D = blank(); domAgg.set(dk, D); } D[res.status]++; }
      const rk = `${fam}|${race}|${res.status}|${reasonCode}`; reasons.set(rk, (reasons.get(rk) || 0) + 1);
      if (race !== 'all') { /* thin-population table: every group */ }
      const bk = `${race}|${bucketOf(groupPop)}`;
      let T = thin.get(bk); if (!T) { T = { n: 0, st: blank() }; thin.set(bk, T); }
      T.n++; T.st[res.status]++;
      if (groupPop === 0) {
        if (res.status === 'not_applicable' || res.reason_code === 'zero_estimated_population') emptyGroup.rate_or_amount_unreliable_or_na++; else if (value === 0) emptyGroup.zero++; else emptyGroup.nonzero++;
        const d = dec2020.get(race); if (d > 0) emptyGroup.acs_zero_but_2020_census_positive++; else if (d === 0) emptyGroup.acs_zero_and_2020_census_exact_zero++; else emptyGroup.acs_zero_no_decennial_cell++;
      }
      if (res.status === 'suppressed') conflict.displayed_but_must_hide.set(fam, (conflict.displayed_but_must_hide.get(fam) || 0) + 1);
      if (res.status === 'unreliable') conflict.unreliable_displayed++;
      if (res.status === 'not_applicable') conflict.na_with_value++;
      if (extra?.quality_flag && res.status === 'reliable') conflict.qualityflag_but_reliable.set(extra.quality_flag, (conflict.qualityflag_but_reliable.get(extra.quality_flag) || 0) + 1);
      if (race === 'black') {
        g.blackValues++;
        if (res.status === 'reliable') g.blackReliable++; else if (res.status === 'use_with_caution') g.blackCaution++; else if (res.status === 'unreliable') g.blackUnreliable++;
        else if (res.status === 'suppressed') g.blackSuppressedByRule++; else if (res.status === 'unknown') g.blackUnknown++; else if (res.status === 'modeled') g.blackModeled++; else g.blackNA++;
      }
    }
  }
  return {
    rows, geo: g,
    ledger: [...ledger.entries()], thin: [...thin.entries()], reasons: [...reasons.entries()], yearAgg: [...yearAgg], domAgg: [...domAgg], emptyGroup,
    conflict: { displayed_but_must_hide: [...conflict.displayed_but_must_hide], qualityflag_but_reliable: [...conflict.qualityflag_but_reliable], unreliable_displayed: conflict.unreliable_displayed, na_with_value: conflict.na_with_value },
  };
}

const addSt = (t, v) => { for (const k of STATUSES) t[k] += v[k]; };
function auditLevel(level, sample) {
  const t0 = Date.now();
  const R = loadReliability();
  const regPath = path.join(DATA, 'indicator_registry.json');
  const reg = JSON.parse(fs.readFileSync(regPath, 'utf8')).indicators;
  // the registry changes constantly (new ids are registered every batch): the cache key holds a fingerprint of ONLY the entries a shard uses
  const salt = cacheSalt(ROOT, [__filename, path.join(path.dirname(__filename), 'audit-reason.mjs')]);
  const fpOf = new Map();
  const regFp = (id) => { let v = fpOf.get(id); if (v === undefined) { const e = reg[id]; v = e ? md5(Buffer.from(JSON.stringify([e.unit, e.source, e.domain, e.measures ? Object.fromEntries(Object.entries(e.measures).map(([k, m]) => [k, m?.unit])) : null, BASIS.get(id) ?? null]))) : 'none'; fpOf.set(id, v); } return v; };
  const regKey = (ids) => md5(Buffer.from(ids.map(regFp).join('')));
  const famCache = new Map();
  const famOf = (id) => { if (!famCache.has(id)) famCache.set(id, R.inferSourceFamily(reg[id]?.source ?? null)); return famCache.get(id); };
  let files = listGeographies(SHARDS, level); // geography ids: part files (county-parts.json / state-parts.json) are NOT geographies
  if (sample > 0) files = files.slice(0, sample);

  const ledger = new Map(); const thin = new Map(); const reasons = new Map(); const yearAgg = new Map(); const domAgg = new Map(); const geos = [];
  const emptyGroup = { zero: 0, nonzero: 0, rate_or_amount_unreliable_or_na: 0, acs_zero_but_2020_census_positive: 0, acs_zero_and_2020_census_exact_zero: 0, acs_zero_no_decennial_cell: 0 };
  const hide = new Map(); const qf = new Map(); let unreliableDisplayed = 0; let naWithValue = 0; let rows = 0; let cached = 0; let parsed = 0;
  for (const f of files) {
    const parts = shardFiles(SHARDS, level, f); // core + parts of this geography; the key hashes every file that feeds it
    const h = parts.map((p) => `${path.basename(p)}:${md5(fs.readFileSync(p))}`).join('|');
    const key = `${md5(Buffer.from(h))}:${salt}`;
    let r = cacheGet(`shards-${level}`, `${f}.json`, key);
    if (r && r.regKey === regKey(r.ids)) cached++; else { r = auditShard(loadMergedShard(SHARDS, level, f), R, reg, famOf, level); r.parts = parts.length; r.ids = [...new Set(r.ledger.map(([k]) => k.split('|')[0]))].sort(); r.regKey = regKey(r.ids); cacheSet(`shards-${level}`, `${f}.json`, key, r); parsed++; }
    rows += r.rows; geos.push(r.geo);
    for (const [k, v] of r.ledger) { let L = ledger.get(k); if (!L) { L = { fam: v.fam, n: 0, srcSupp: 0, guard: 0, zero: 0, st: blank(), yearMax: 0, moe: 0, num: 0, den: 0, se: 0, approx: 0, dpm: 0 }; ledger.set(k, L); } L.dpm += v.dpm || 0; L.approx += v.approx || 0; L.se += v.se || 0; L.moe += v.moe || 0; L.num += v.num || 0; L.den += v.den || 0; L.n += v.n; L.srcSupp += v.srcSupp; L.guard += v.guard || 0; L.zero += v.zero || 0; addSt(L.st, v.st); if (v.yearMax > L.yearMax) L.yearMax = v.yearMax; }
    for (const [k, v] of r.thin) { let T = thin.get(k); if (!T) { T = { n: 0, st: blank() }; thin.set(k, T); } T.n += v.n; addSt(T.st, v.st); }
    for (const [k, v] of r.yearAgg) { let Y = yearAgg.get(k); if (!Y) { Y = blank(); yearAgg.set(k, Y); } addSt(Y, v); }
    for (const [k, v] of r.domAgg) { let D = domAgg.get(k); if (!D) { D = blank(); domAgg.set(k, D); } addSt(D, v); }
    for (const [k, n] of r.reasons) reasons.set(k, (reasons.get(k) || 0) + n);
    for (const k of Object.keys(emptyGroup)) emptyGroup[k] += r.emptyGroup[k];
    for (const [k, n] of r.conflict.displayed_but_must_hide) hide.set(k, (hide.get(k) || 0) + n);
    for (const [k, n] of r.conflict.qualityflag_but_reliable) qf.set(k, (qf.get(k) || 0) + n);
    unreliableDisplayed += r.conflict.unreliable_displayed; naWithValue += r.conflict.na_with_value;
  }
  const seconds = (Date.now() - t0) / 1000;
  return {
    level, rows, geos, emptyGroup, ledger: [...ledger.entries()], thin: [...thin.entries()], yearAgg: [...yearAgg], domAgg: [...domAgg], reasons: [...reasons.entries()],
    conflict: { displayed_but_must_hide: [...hide], qualityflag_but_reliable: [...qf], unreliable_displayed: unreliableDisplayed, na_with_value: naWithValue },
    perf: { shards: files.length, cached, parsed, seconds, rssMB: peakRssMB(), line: perfLine(`${level} (${cached} shards from cache, ${parsed} classified)`, seconds, rows, peakRssMB()) },
  };
}

// ─── worker / main ─────────────────────────────────────────────────────────────────────

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (!isMain) { /* imported by a test: expose auditShard / auditLevel only */ }
else if (process.argv.includes('--worker')) {
  const level = arg('level'); const sample = Number(arg('sample', '0'));
  const res = auditLevel(level, sample);
  process.send(res, () => process.exit(0));
} else {
  const outDir = arg('out', path.join(ROOT, 'reports', 'reliability'));
  const sample = Number(arg('sample', '0'));
  const levels = (arg('levels', LEVELS.join(',')) || '').split(',').filter(Boolean);
  fs.mkdirSync(outDir, { recursive: true });
  const t0 = Date.now();
  // protocol: full runs are HEAVY (machine-wide lock, 2 workers, default heap, per-shard cache); --sample / --no-lock runs are light
  const heavy = !sample && !process.argv.includes('--no-lock');
  if (heavy) await acquireHeavyLock('reliability audit.mjs (full shard audit)');
  const nWorkers = Math.max(1, Number(arg('workers', '2')));
  const queue = [...levels]; const results = [];
  await Promise.all(Array.from({ length: Math.min(nWorkers, queue.length) }, async () => {
    while (queue.length) {
      const level = queue.shift();
      results.push(await new Promise((resolve, reject) => {
        const child = fork(__filename, ['--worker', '--level', level, '--sample', String(sample)]);
        child.on('message', resolve); child.on('error', reject);
        child.on('exit', code => { if (code) reject(new Error(`worker ${level} exited ${code}`)); });
      }));
    }
  }));
  results.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
  for (const r of results) console.error(r.perf.line);
  const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators;
  const csv = (rows) => rows.map(r => r.map(c => (typeof c === 'string' && /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n';
  const head = ['n_values', 'n_reliable', 'n_caution', 'n_unreliable', 'n_unknown', 'n_modeled', 'n_suppressed_by_standard', 'n_not_applicable', 'n_source_suppressed', 'n_hidden_by_data_guards', 'n_caution_zero_estimate'];
  const cols = (L) => [L.n, L.st.reliable, L.st.use_with_caution, L.st.unreliable, L.st.unknown, L.st.modeled, L.st.suppressed, L.st.not_applicable, L.srcSupp ?? 0, L.guard ?? 0, L.zero ?? 0];

  const led = [['series', 'source_family', 'geography_level', 'race', ...head, 'year_max', 'n_with_moe', 'n_with_numerator', 'n_with_denominator', 'n_with_se', 'n_moe_approx', 'n_declared_precision_missing']];
  const fam = new Map();
  const totals = { rows: 0, displayed: 0, byStatus: blank(), byLevel: {} };
  const reasons = new Map(); const hide = new Map(); const qf = new Map();
  const seriesBad = []; const emptyGroupByLevel = {};
  const reasonRows = [['geography_level', 'source_family', 'race', 'status', 'reason_code', 'n_values']];
  for (const r of results) {
    for (const [k, n] of r.reasons) { const [f, race, st, code] = k.split('|'); reasonRows.push([r.level, f, race, st, code, n]); }
    emptyGroupByLevel[r.level] = r.emptyGroup;
    totals.rows += r.rows; totals.byLevel[r.level] = { rows: r.rows, displayed: 0, byStatus: blank() };
    for (const [k, L] of r.ledger) {
      const [id, race] = k.split('|');
      if (L.n === 0 && L.srcSupp === 0 && !L.guard) continue;
      led.push([id, L.fam, r.level, race, ...cols(L), L.yearMax || '', L.moe || 0, L.num || 0, L.den || 0, L.se || 0, L.approx || 0, L.dpm || 0]);
      const fk = `${L.fam}|${r.level}|${race}`; let F = fam.get(fk); if (!F) { F = { n: 0, srcSupp: 0, guard: 0, zero: 0, st: blank() }; fam.set(fk, F); }
      F.n += L.n; F.srcSupp += L.srcSupp; F.guard += L.guard || 0; F.zero += L.zero || 0; for (const s of STATUSES) F.st[s] += L.st[s];
      totals.displayed += L.n; totals.byLevel[r.level].displayed += L.n;
      for (const s of STATUSES) { totals.byStatus[s] += L.st[s]; totals.byLevel[r.level].byStatus[s] += L.st[s]; }
      if (L.n >= 200) seriesBad.push({ series: id, family: L.fam, level: r.level, race, n: L.n, bad: L.st.unreliable + L.st.suppressed + L.st.unknown, share: (L.st.unreliable + L.st.suppressed + L.st.unknown) / L.n, label: reg[id]?.label ?? '' });
    }
    for (const [k, n] of r.reasons) { const kk = k.split('|'); const rk2 = `${kk[0]}|${kk[3]}`; reasons.set(rk2, (reasons.get(rk2) || 0) + n); }
    for (const [k, n] of r.conflict.displayed_but_must_hide) hide.set(k, (hide.get(k) || 0) + n);
    for (const [k, n] of r.conflict.qualityflag_but_reliable) qf.set(k, (qf.get(k) || 0) + n);
  }
  led.slice(1).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  fs.writeFileSync(path.join(outDir, 'reliability-ledger.csv'), csv(led));
  const famRows = [['source_family', 'geography_level', 'race', ...head]];
  for (const [k, F] of [...fam.entries()].sort()) { const [f, l, race] = k.split('|'); famRows.push([f, l, race, ...cols(F)]); }
  fs.writeFileSync(path.join(outDir, 'reliability-ledger-family.csv'), csv(famRows));
  fs.writeFileSync(path.join(outDir, 'reliability-reasons.csv'), csv(reasonRows));

  const thinRows = [['geography_level', 'race', 'group_population_bucket', 'n_values_displayed', 'n_reliable', 'n_caution', 'n_unreliable', 'n_suppressed_by_standard', 'n_unknown', 'n_modeled', 'n_not_applicable']];
  for (const r of results) {
    for (const [k, T] of r.thin.sort()) { const [race, b] = k.split('|'); thinRows.push([r.level, race, b, T.n, T.st.reliable, T.st.use_with_caution, T.st.unreliable, T.st.suppressed, T.st.unknown, T.st.modeled, T.st.not_applicable]); }
  }
  // merge duplicate keys from different shards of one level
  const merged = new Map();
  for (const row of thinRows.slice(1)) { const k = row.slice(0, 3).join('|'); const m = merged.get(k); if (!m) merged.set(k, row.slice()); else for (let i = 3; i < row.length; i++) m[i] += row[i]; }
  fs.writeFileSync(path.join(outDir, 'reliability-thin-population.csv'), csv([thinRows[0], ...[...merged.values()].sort((a, b) => a.slice(0, 3).join().localeCompare(b.slice(0, 3).join()))]));

  // shares by data year (2010 onward is the target range) and by domain (topic), per level
  const mergeAgg = (key) => { const m = new Map(); for (const r of results) for (const [k, v] of r[key]) { const kk = `${r.level}|${k}`; const t = m.get(kk) ?? blank(); for (const st of STATUSES) t[st] += v[st]; m.set(kk, t); } return m; };
  const aggRows = (m, name) => { const out = [['geography_level', name, 'race_class', 'n_shown', 'n_reliable', 'n_caution', 'n_unreliable', 'n_unknown', 'n_modeled', 'n_not_applicable', 'share_reliable', 'share_unreliable', 'share_unknown']];
    for (const [k, v] of [...m].sort()) { const [l, a, rc] = k.split('|'); const n = STATUSES.reduce((x, st) => x + v[st], 0); out.push([l, a, rc, n, v.reliable, v.use_with_caution, v.unreliable, v.unknown, v.modeled, v.not_applicable, (v.reliable / n).toFixed(4), (v.unreliable / n).toFixed(4), (v.unknown / n).toFixed(4)]); } return out; };
  fs.writeFileSync(path.join(outDir, 'reliability-by-year.csv'), csv(aggRows(mergeAgg('yearAgg'), 'year')));
  fs.writeFileSync(path.join(outDir, 'reliability-by-domain.csv'), csv(aggRows(mergeAgg('domAgg'), 'domain')));
  const geoRows = [['geography_level', 'geography_id', 'black_population', 'all_population', 'black_values_displayed', 'black_reliable', 'black_caution', 'black_unreliable', 'black_suppressed_by_standard', 'black_unknown', 'black_modeled', 'black_not_applicable']];
  for (const r of results) for (const g of r.geos) geoRows.push([g.level, g.id, g.popBlack ?? '', g.popAll ?? '', g.blackValues, g.blackReliable, g.blackCaution, g.blackUnreliable, g.blackSuppressedByRule, g.blackUnknown, g.blackModeled, g.blackNA]);
  fs.writeFileSync(path.join(outDir, 'reliability-geographies.csv'), csv(geoRows));

  seriesBad.sort((a, b) => b.share * Math.log(b.n) - a.share * Math.log(a.n));
  fs.writeFileSync(path.join(outDir, 'reliability-evidence.json'), JSON.stringify({
    generatedAt: new Date().toISOString(), perf: { totalSeconds: Math.round((Date.now() - t0) / 1000), workers: nWorkers, perLevel: Object.fromEntries(results.map(r => [r.level, r.perf])) }, valuesShownForGroupsWithZeroPopulation: emptyGroupByLevel, seconds: Math.round((Date.now() - t0) / 1000), sampleShardsPerLevel: sample || 'all', totals,
    reasons: Object.fromEntries([...reasons.entries()].sort((a, b) => b[1] - a[1])),
    displayedButStandardSaysHide: Object.fromEntries(hide), qualityFlagButClassifiedReliable: Object.fromEntries(qf),
    worstSeries: seriesBad.slice(0, 60),
  }, null, 1));
  // ── strict-gate mode (stat-datawriter runs `--gate` after data:validate): compare with scripts/audits/reliability/baseline.json ──
  const perSeries = new Map();
  for (const row of led.slice(1)) { const [id, , , , n, , , , unk] = row; const q = perSeries.get(id) ?? { n: 0, unknown: 0 }; q.n += n; q.unknown += unk; perSeries.set(id, q); }
  const BASELINE = arg('baseline', path.join(ROOT, 'scripts', 'audits', 'reliability', 'baseline.json'));
  if (process.argv.includes('--write-baseline')) {
    fs.writeFileSync(BASELINE, JSON.stringify({
      _doc: 'Reliability baseline for the strict gate (audit.mjs --gate). Regenerate with --write-baseline only after a reviewed improvement; the gate fails when a series gets worse.',
      generatedAt: new Date().toISOString(), totals: { displayed: totals.displayed, unreliable: totals.byStatus.unreliable, unknown: totals.byStatus.unknown, not_applicable: totals.byStatus.not_applicable },
      series: Object.fromEntries([...perSeries.entries()].sort().map(([k, v]) => [k, [v.n, v.unknown]])),
    }) + '\n');
    console.log('baseline written', BASELINE);
  }
  if (process.argv.includes('--gate')) {
    const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')); const fails = [];
    for (const [id, v] of perSeries) {
      const b = base.series[id];
      if (!b) { if (v.n >= 50 && v.unknown / v.n > 0.5) fails.push(`NEW series ${id}: ${v.unknown} of ${v.n} values have no margin of error or counts (reliability unknown): carry moe / numerator / denominator (reliability-standard section 4)`); }
      else if (v.unknown - b[1] > Math.max(200, 0.2 * b[1])) fails.push(`series ${id}: unknown-reliability values rose from ${b[1]} to ${v.unknown}`);
    }
    if (totals.byStatus.not_applicable > base.totals.not_applicable) fails.push(`shown values for exact-zero groups rose from ${base.totals.not_applicable} to ${totals.byStatus.not_applicable}`);
    const sh = (x, t) => x / Math.max(1, t);
    if (sh(totals.byStatus.unreliable, totals.displayed) - sh(base.totals.unreliable, base.totals.displayed) > 0.005) fails.push(`unreliable share rose from ${(sh(base.totals.unreliable, base.totals.displayed) * 100).toFixed(2)}% to ${(sh(totals.byStatus.unreliable, totals.displayed) * 100).toFixed(2)}%`);
    if (fails.length) { console.error('RELIABILITY GATE FAILED\n' + fails.slice(0, 40).join('\n') + (fails.length > 40 ? `\n... ${fails.length - 40} more` : '')); process.exitCode = 1; } else console.log('reliability gate passed');
  }
  console.log(JSON.stringify({ rows: totals.rows, displayed: totals.displayed, byStatus: totals.byStatus, outDir, seconds: Math.round((Date.now() - t0) / 1000) }));
}

export { auditShard, auditLevel, loadReliability };
