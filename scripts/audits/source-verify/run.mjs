#!/usr/bin/env node
/**
 * source-verify / run.mjs  -  re-check what the site SERVES against the ORIGIN of every API-obtainable series.
 *
 *   node scripts/audits/source-verify/run.mjs [--check [--strict]] [--report] [--write-baseline] [--offline]
 *        [--levels=state,county,place,zcta,tract] [--tier=A|B|all] [--years=2010,2024] [--series=id,id] [--backend=<names> (default: every backend of lib/backend-registry.mjs: acs censusds urban bea qwi decennial business cdc cms fbi bls fcc sahie pep hud hmda uscs naep usaspending j2j cps lodes crdc qcew ipeds epa sba edfacts ccd misc research)] [--dump-cells=id,id] [--extract-only] [--no-reliability]
 *   --dump-cells  writes one JSONL line per served cell of the named series (status, sub-reason, served, origin) to <out>/cells/<id>.jsonl
 *
 *   --offline   cache-only: never touches the network, never needs a key; a cache miss makes the cell UNVERIFIABLE (cache_miss_offline).
 *               The default is read-through: cache first, a live request (key read in-process from .env.local by name) only on a miss.
 *   --report    write reports/summary.json, series.csv, levels.csv, mismatches.csv, unverifiable-series.csv, origins.json, candidate-fix-rules.json
 *   --check     compare with baseline.json: fails (exit 1) on new/growing mismatches, any verified-coverage regression, more unclassified rows.
 *               --strict additionally fails on any mismatch not triaged (owner + reason) in known-mismatches.json.
 *   --write-baseline  store this run as the new baseline (do it only after a reviewed run)
 *   Tier A = state + county (every vintage). Tier B = place + zcta + tract (exhaustive; one call per table, vintage and level).
 * Never writes public/data, never applies a fix. Mismatches only produce a report and candidate fix-rule suggestions.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { arg, flag, list } from './lib/args.mjs';
import { setOffline, stats as cacheStats, missingRequests } from './lib/cache.mjs';
import { redact } from './lib/redact.mjs';
import { REPORT_DIR, MANIFEST_DIR, BASELINE_FILE, SCRATCH_DIR, atomicWrite } from './lib/paths.mjs';
import { Recorder } from './lib/recorder.mjs';
import { ALL_BACKENDS } from './lib/backend-registry.mjs';
import { loadInventory, extract, loadExtract, extractedYears } from './lib/served.mjs';
import { buildReport, csv, seriesRows, levelRows, SERIES_COLS, LEVEL_COLS } from './lib/report.mjs';
import { checkAgainstBaseline, summarizeForBaseline } from './lib/baseline.mjs';
import { checkRecipeRatchet } from './lib/recipe.mjs';
import { loadRecipeFiles } from './lib/recipe-io.mjs';
import { loadRecovered, cellReasonRemap } from './lib/recovered.mjs';
import { buildQuality, rollup, evaluateGate, proposeExceptions, THRESHOLDS, DEFINITIONS } from './lib/quality.mjs';
import { runScan } from './reliability-scan.mjs';
import { verifyLevelYear } from './lib/backends/acs.mjs';
import { verifyLevelYear as verifyCensusDs } from './lib/backends/censusds.mjs';
import { verifyLevelYear as verifyBea } from './lib/backends/bea.mjs';
import { verifyLevelYear as verifyUrban, SYSTEM as URBAN_SYSTEM, writeDetail as writeUrbanDetail } from './lib/backends/urban.mjs';

const t0 = Date.now();
const log = (...a) => console.log(redact(a.join(' ')));
const OFFLINE = flag('offline') || process.env.SOURCE_VERIFY_OFFLINE === '1';
setOffline(OFFLINE);
const TIER = arg('tier', 'all');
const LEVELS = list(arg('levels', null)) || (TIER === 'A' ? ['state', 'county'] : TIER === 'B' ? ['place', 'zcta', 'tract'] : ['state', 'county', 'place', 'zcta', 'tract']);
const YEARS = list(arg('years', null));
const ONLY = list(arg('series', null));
const BACKENDS = list(arg('backend', ALL_BACKENDS));
const OUT = arg('out', REPORT_DIR);
const EXTRACT_ONLY = flag('extract-only');   // prepare the served-row extracts (the heavy shard scan) and stop: run this step under the machine lock, the network fill after it without
const TAG_BASE = arg('extract-tag', 'sv-acs');

const manifest = JSON.parse(fs.readFileSync(path.join(MANIFEST_DIR, 'source-manifest.json'), 'utf8')).entries;
log(`manifest ${Object.keys(manifest).length} series; mode ${OFFLINE ? 'OFFLINE (cache only)' : 'read-through (live on cache miss)'}; levels ${LEVELS.join(',')}`);
const inventory = loadInventory({ log });

const DUMP = list(arg('dump-cells', null));
if (DUMP) for (const id of DUMP) fs.rmSync(path.join(OUT, 'cells', id + '.jsonl'), { force: true });
// the mismatch file belongs to THIS run: the report folder when one is written, else a per-run folder in scratch (concurrent runs never share or truncate it)
const RUN_DIR = (flag('report') || flag('write-baseline')) ? OUT : path.join(SCRATCH_DIR, 'out', `run-${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}-${process.pid}`);
const rec = new Recorder({ outDir: RUN_DIR, dumpIds: DUMP, dumpDir: path.join(OUT, 'cells') });
rec.reasonRemap = cellReasonRemap(loadRecovered());   // Wave 1D recovered-origins.json: cells reported no_origin_rule_for_cell that the origin does not publish, or only as a bulk file

// ---- backend: ACS ----
if (BACKENDS.includes('acs')) {
  rec.tag = 'acs';
  const specIdx = new Map(); const meta = new Map();
  for (const [id, e] of Object.entries(manifest)) {
    if (e.origin?.backend !== 'acs') continue;
    if (ONLY && !ONLY.includes(id)) continue;
    specIdx.set(id, e.origin.specs); meta.set(id, { decimals: e.decimals });
  }
  log(`acs backend: ${specIdx.size} series`);
  // one extract directory per (series set, levels): concurrent runs with different scopes never share or rebuild each other's files
  const TAG = `${TAG_BASE}-${crypto.createHash('sha1').update([...specIdx.keys()].sort().join(',') + '|' + LEVELS.join(',')).digest('hex').slice(0, 8)}`;
  const ex = extract(new Set(specIdx.keys()), { levels: LEVELS, tag: TAG });
  log('extract:', JSON.stringify(ex));
  const hints = [];
  for (const level of EXTRACT_ONLY ? [] : LEVELS) {
    const have = extractedYears(level, TAG);
    for (const year of have) {
      if (YEARS && !YEARS.includes(year)) continue;
      const served = await loadExtract(level, year, TAG);
      for (const id of [...served.keys()]) if (!specIdx.has(id)) served.delete(id);
      if (!served.size) continue;
      try { await verifyLevelYear({ level, year, served, specIdx, meta, rec, hintsOut: hints }); }
      catch (e) { log(`ERROR ${level} ${year}: ${redact(e.message)}`); throw e; }
      log(`done ${level} ${year}  cache=${cacheStats.verifyHit + cacheStats.legacyHit} live=${cacheStats.live} miss=${cacheStats.miss}  ${Math.round((Date.now() - t0) / 1000)}s`);
    }
  }
  if (hints.length) fs.writeFileSync(path.join(SCRATCH_DIR, 'out', 'hint-failures.json'), JSON.stringify(hints));
}
// ---- backend: Census non-ACS datasets (hand-written specs) ----
if (BACKENDS.includes('censusds')) {
  rec.tag = 'censusds';
  const entries = new Map(); const meta = new Map();
  for (const [id, e] of Object.entries(manifest)) { if (e.origin?.backend !== 'censusds') continue; if (ONLY && !ONLY.includes(id)) continue; entries.set(id, e.origin.hand); meta.set(id, { decimals: e.decimals }); }
  log(`censusds backend: ${entries.size} series`);
  if (entries.size) {
    const TAG = `sv-ds-${crypto.createHash('sha1').update([...entries.keys()].sort().join(',') + '|' + LEVELS.join(',')).digest('hex').slice(0, 8)}`;
    log('extract:', JSON.stringify(extract(new Set(entries.keys()), { levels: LEVELS, tag: TAG })));
    const memo = new Map();
    for (const level of EXTRACT_ONLY ? [] : LEVELS) for (const year of extractedYears(level, TAG)) {
      if (YEARS && !YEARS.includes(year)) continue;
      const served = await loadExtract(level, year, TAG);
      await verifyCensusDs({ level, year, served, entries, meta, rec, memo });
      if (year === '2024' || year === '2020') log(`censusds done ${level} ${year}  cache=${cacheStats.verifyHit + cacheStats.legacyHit} live=${cacheStats.live} miss=${cacheStats.miss}`);
    }
  }
}
// ---- backend: BEA Regional API (CAINC / CAGDP / SAINC / SAGDP / SAPCE / SARPP / SQ* ...; per-series spec in manifest/bea-specs.json; lib/backends/bea.mjs) ----
if (BACKENDS.includes('bea')) {
  rec.tag = 'bea';
  const entries = new Map(); const meta = new Map();
  for (const [id, e] of Object.entries(manifest)) { if (e.origin?.backend !== 'bea') continue; if (ONLY && !ONLY.includes(id)) continue; entries.set(id, e.origin.bea); meta.set(id, { decimals: e.decimals }); }
  log(`bea backend: ${entries.size} series`);
  if (entries.size) {
    const TAG = `sv-bea-${crypto.createHash('sha1').update([...entries.keys()].sort().join(',') + '|' + LEVELS.join(',')).digest('hex').slice(0, 8)}`;
    log('extract:', JSON.stringify(extract(new Set(entries.keys()), { levels: LEVELS, tag: TAG })));
    const memo = new Map();
    for (const level of EXTRACT_ONLY ? [] : LEVELS) for (const year of extractedYears(level, TAG)) {
      if (YEARS && !YEARS.includes(year)) continue;
      await verifyBea({ level, year, served: await loadExtract(level, year, TAG), entries, meta, rec, memo });
    }
    log(`bea done  cache=${cacheStats.verifyHit} live=${cacheStats.live} miss=${cacheStats.miss}`);
  }
}
// ---- backend: Urban Institute Education Data API (CCD, EDFacts, MEPS, locale; lib/backends/urban.mjs) ----
if (BACKENDS.includes('urban')) {
  rec.tag = 'urban';
  const entries = new Map(); const meta = new Map();
  for (const [id, e] of Object.entries(manifest)) { if (e.origin?.system !== URBAN_SYSTEM) continue; if (ONLY && !ONLY.includes(id)) continue; entries.set(id, e); meta.set(id, { decimals: e.decimals }); }
  log(`urban backend: ${entries.size} series`);
  if (entries.size) {
    const TAG = `sv-urban-${crypto.createHash('sha1').update([...entries.keys()].sort().join(',') + '|' + LEVELS.join(',')).digest('hex').slice(0, 8)}`;
    log('extract:', JSON.stringify(extract(new Set(entries.keys()), { levels: LEVELS, tag: TAG })));
    const memo = new Map();
    for (const level of EXTRACT_ONLY ? [] : LEVELS) for (const year of extractedYears(level, TAG)) {
      if (YEARS && !YEARS.includes(year)) continue;
      await verifyUrban({ level, year, served: await loadExtract(level, year, TAG), entries, meta, rec, memo });
    }
    log(`urban done  cache=${cacheStats.verifyHit} live=${cacheStats.live} miss=${cacheStats.miss}`);
    if (flag('report') || flag('write-baseline')) { fs.mkdirSync(OUT, { recursive: true }); writeUrbanDetail(OUT); }
  }
}
// ---- backends: Wave 1C API sources (QWI, ...; lib/backends/wave1c.mjs selects its own series from the manifest) ----
{ const w1c = await import('./lib/backends/wave1c.mjs'); const names = BACKENDS.filter((b) => w1c.WAVE1C_BACKENDS.includes(b)); if (names.length) await w1c.runWave1c({ names, manifest, levels: LEVELS, years: YEARS, only: ONLY, rec, log, extractOnly: EXTRACT_ONLY }); }
// ---- backends: Wave 2A API sources (CDC Socrata, CMS open data, FBI CDE; lib/backends/wave2a.mjs selects its own series from the manifest) ----
{ const w2a = await import('./lib/backends/wave2a.mjs'); const names = BACKENDS.filter((b) => w2a.WAVE2A_BACKENDS.includes(b)); if (names.length) await w2a.runWave2a({ names, manifest, levels: LEVELS, years: YEARS, only: ONLY, rec, log, extractOnly: EXTRACT_ONLY, outDir: flag('report') ? OUT : null }); }
// ---- backends: Wave 2C small API sources (BLS, FCC, SAHIE, PEP, HUD, HMDA, USCS, NAEP, USAspending, J2J, CPS; lib/backends/small.mjs selects its own series from the manifest) ----
{ const sm = await import('./lib/backends/small.mjs'); const names = BACKENDS.filter((x) => sm.SMALL_BACKENDS.includes(x)); if (names.length) await sm.runSmall({ names, manifest, levels: LEVELS, years: YEARS, only: ONLY, rec, log, extractOnly: EXTRACT_ONLY, out: OUT }); }
// ---- backends: Wave 2B bulk-file sources re-derived from the ORIGINAL official files (LODES, CRDC, QCEW, ...; lib/backends/wave2b.mjs selects its own series from the manifest) ----
// ---- backends: Wave 3B API sources (cdc2 = CDC Socrata + EPHT, cms2 = CMS facility counts, fbi2 = FBI CDE county / SHR / hate, fars = NHTSA FARS; lib/backends/wave3b.mjs selects its own series from the manifest) ----
{ const w3b = await import('./lib/backends/wave3b.mjs'); const names = BACKENDS.filter((b) => w3b.WAVE3B_BACKENDS.includes(b)); if (names.length) await w3b.runWave3b({ names, manifest, levels: LEVELS, years: YEARS, only: ONLY, rec, log, extractOnly: EXTRACT_ONLY, outDir: flag('report') ? OUT : null }); }
// ---- backends: Wave 3A API sources (abs = Census ABS / SBO / ASE, scorecard = College Scorecard API; lib/backends/wave3a.mjs selects its own series from the manifest) ----
{ const w3a = await import('./lib/backends/wave3a.mjs'); const names = BACKENDS.filter((b) => w3a.WAVE3A_BACKENDS.includes(b)); if (names.length) await w3a.runWave3a({ names, manifest, levels: LEVELS, years: YEARS, only: ONLY, rec, log, extractOnly: EXTRACT_ONLY, outDir: flag('report') ? OUT : null }); }
{ const w2b = await import('./lib/backends/wave2b.mjs'); const names = BACKENDS.filter((b) => w2b.W2B_BACKENDS.includes(b)); if (names.length) await w2b.runWave2b({ names, manifest, levels: LEVELS, years: YEARS, only: ONLY, rec, log, extractOnly: EXTRACT_ONLY, outDir: flag('report') ? OUT : null }); }
rec.close();
if (EXTRACT_ONLY) { log('extract-only: done'); process.exit(0); }

const manifestEntries = manifest;
const scope = { levels: LEVELS, years: YEARS || 'all served', backends: BACKENDS, series: ONLY || 'all', offline: OFFLINE };
const report = buildReport({ manifest: manifestEntries, inventory, rec, levelsRun: LEVELS, scope });
report.runtime_seconds = Math.round((Date.now() - t0) / 1000);
report.api_calls = { live_requests: cacheStats.live, cache_hits_verify: cacheStats.verifyHit, cache_hits_legacy_read_through: cacheStats.legacyHit, offline_misses: cacheStats.miss, not_found: cacheStats.notFound, blocked_403: cacheStats.blocked, retries: cacheStats.retries, by_source: cacheStats.bySource };

// ---- quality: accuracy and reliability against the 97% thresholds ----
let quality = null, gate = null;
if (!flag('no-reliability')) {
  const rel = await runScan({ log });
  const rows = buildQuality({ series: report.series, reliability: rel.series, patterns: report.mismatch_patterns, manifest });
  quality = { rows, overall: rollup(rows).all, bySystem: rollup(rows, (r) => r.system), byDomain: rollup(rows, (r) => r.domain || 'unknown'), reliabilityRows: rel.rows, reliabilityGeneratedAt: rel.generated_at };
  let exDoc = { exceptions: [] };
  try { exDoc = JSON.parse(fs.readFileSync(path.join(path.dirname(BASELINE_FILE), 'exceptions.json'), 'utf8')); } catch { /* none */ }
  gate = evaluateGate({ rows, exceptionsDoc: exDoc });
  quality.gate = { below: gate.below.length, excepted: gate.excepted.length, failing: gate.failing.length, expired: gate.expired.length, stale: gate.stale.length, errors: gate.errors };
}
if (flag('report') || flag('write-baseline')) {
  fs.mkdirSync(OUT, { recursive: true });
  atomicWrite(path.join(OUT, 'cache-misses.txt'), [...missingRequests].sort().join('\n') + '\n');
  atomicWrite(path.join(OUT, 'summary.json'), JSON.stringify({ ...report, series: undefined, mismatch_samples: undefined, moe_off_samples: undefined, suppressed_rule_not_reproduced_samples: undefined }, null, 1));
  atomicWrite(path.join(OUT, 'moe-off-samples.json'), JSON.stringify(report.moe_off_samples, null, 1));
  atomicWrite(path.join(OUT, 'suppressed-rule-not-reproduced-samples.json'), JSON.stringify(report.suppressed_rule_not_reproduced_samples, null, 1));
  atomicWrite(path.join(OUT, 'series.csv'), csv(seriesRows(report), SERIES_COLS));
  atomicWrite(path.join(OUT, 'levels.csv'), csv(levelRows(report), LEVEL_COLS));
  atomicWrite(path.join(OUT, 'origins.json'), JSON.stringify(report.origins, null, 1));
  const mm = [];
  for (const [id, a] of Object.entries(report.mismatch_samples)) for (const r of a) mm.push({ series_id: id, level: r.level, geo_id: r.gid, race: r.race, year: r.year, served_value: r.served, origin_value: r.origin, origin_moe: r.origin_moe, abs_diff: r.absDiff, sub: r.sub, root_cause_guess: r.root_cause || '', severity: r.severity || '', request: r.request });
  atomicWrite(path.join(OUT, 'mismatches.csv'), csv(mm, ['series_id', 'level', 'geo_id', 'race', 'year', 'served_value', 'origin_value', 'origin_moe', 'abs_diff', 'sub', 'root_cause_guess', 'severity', 'request']));
  const un = Object.values(report.series).filter((s) => s.tally.UNVERIFIABLE > 0).map((s) => ({ series_id: s.id, domain: s.domain, system: s.system, unverifiable_cells: s.tally.UNVERIFIABLE, total_cells: s.total, reasons: Object.entries(s.unverifiableByReason).map(([k, v]) => `${k}:${v}`).join(' '), rule: s.rule || '' })).sort((a, b) => b.unverifiable_cells - a.unverifiable_cells);
  atomicWrite(path.join(OUT, 'unverifiable-series.csv'), csv(un, ['series_id', 'domain', 'system', 'unverifiable_cells', 'total_cells', 'reasons', 'rule']));
  atomicWrite(path.join(OUT, 'series.json'), JSON.stringify(Object.values(report.series).map((x) => ({ id: x.id, domain: x.domain, system: x.system, backend: x.backend, rule: x.rule, total: x.total, verified: x.verified, coverage_pct: x.coverage_pct, tally: x.tally, unverifiableByReason: x.unverifiableByReason, levels: Object.fromEntries(Object.entries(x.levels).map(([l, v]) => [l, { total: v.total, tally: v.tally, unverifiableByReason: v.unverifiableByReason, years: v.years }])) }))));
  // candidate fix rules: suggestions only (never applied). One line per series x root cause.
  const OWNER = { 'scripts/data-pull/_shared-hde/catalog.mjs': 'hde pull (housing / demographics / education) then stat-datawriter', 'scripts/data-pull/health_social_infra/specs.py': 'health_social_infra pull then stat-datawriter', 'scripts/data-pull/justice/05_census_acs_civic.py': 'justice civic pull (07c grid) then stat-datawriter', 'scripts/data-pull/demographics/specs/acs_specs.mjs': 'demographics pull then stat-datawriter' };
  const ownerOf = (id) => { const g = manifest[id]?.origin?.generator?.[0]; return OWNER[g] || (g && g.startsWith('scripts/data-pull/economics') ? 'economics pull then stat-datawriter' : manifest[id]?.origin?.backend === 'censusds' ? 'owner of the series pull script named in manifest/hand-origins.json' : 'stat-datawriter (generator unknown)'); };
  const cand = {};
  for (const [id, a] of Object.entries(report.mismatch_samples)) for (const r of a) { const k = `${id}|${r.root_cause || r.sub}`; (cand[k] ??= { series: id, root_cause: r.root_cause || r.sub, severity: r.severity || null, generator: manifest[id]?.origin?.generator || null, proposed_owner: ownerOf(id), proposed_rule: 'investigate at the generator; if the value is wrong add a reversible entry to scripts/data-quality/fixes.json (nothing is applied by this stage)', examples: [] }).examples.push({ level: r.level, geo: r.gid, race: r.race, year: r.year, served: r.served, origin: r.origin }); }
  atomicWrite(path.join(OUT, 'candidate-fix-rules.json'), JSON.stringify({ note: 'SUGGESTIONS ONLY. Nothing here is applied; fixes go through scripts/data-quality/fixes.json or the generator, owned by the data writer.', candidates: Object.values(cand) }, null, 1));
  rec.ensureMismatchFile();   // already in this run's own folder (RUN_DIR = OUT): nothing is copied from a shared scratch file any more
  atomicWrite(path.join(OUT, 'claim-overlaps.json'), JSON.stringify({ note: 'series|level|year keys in which more than one backend tallied cells: rows per backend. A key whose rows exceed the served total is a double claim.', overlaps: rec.claimOverlaps() }, null, 1));
  if (quality) {
    const pc = (x) => (x === null || x === undefined ? '' : (100 * x).toFixed(3));
    const qrows = quality.rows.map((r) => ({ series: r.series, system: r.system, domain: r.domain, total_cells: r.total_cells, verified: r.verified, mismatch: r.mismatch, unverifiable: r.unverifiable, accuracy_pct: pc(r.accuracy), accuracy_strict_pct: pc(r.accuracy_strict), verified_share_pct: pc(r.verified_share), published: r.published, unreliable: r.unreliable, guard_hidden: r.guard_hidden, source_flag: r.source_flag, cv_unreliable: r.cv_unreliable, precision_missing: r.precision_missing, small_count_token: r.small_count_token, unknown: r.unknown, reliability_pct: pc(r.reliability), reliability_displayed_pct: pc(r.reliability_displayed), reliability_strict_pct: pc(r.reliability_strict), needs_update: r.metric || '' })).sort((a, b) => b.total_cells - a.total_cells);
    atomicWrite(path.join(OUT, 'quality-series.csv'), csv(qrows, Object.keys(qrows[0])));
    const nrows = gate.below.map((r) => ({ series: r.series, system: r.system, domain: r.domain, needs_update: r.metric, cells_affected: r.cells_affected, accuracy_pct: pc(r.accuracy), reliability_pct: pc(r.reliability), mismatch: r.mismatch, unreliable: r.unreliable, precision_missing: r.precision_missing, small_count_token: r.small_count_token, cv_unreliable: r.cv_unreliable, guard_hidden: r.guard_hidden, source_flag: r.source_flag, published: r.published, remedy_a_pull_precision_cells: r.remedy_a_cells, remedy_b_small_population_cells: r.remedy_b_cells, cause: r.cause, remedy: r.remedy, proposed_owner: r.owner_proposed, exception: r.exception ? `${r.exception.owner} ${r.exception.date}: ${r.exception.reason}` : '' })).sort((a, b) => b.cells_affected - a.cells_affected);
    atomicWrite(path.join(OUT, 'needs-update.csv'), nrows.length ? csv(nrows, Object.keys(nrows[0])) : 'series\n');
    atomicWrite(path.join(OUT, 'needs-update.json'), JSON.stringify({ thresholds: THRESHOLDS, definitions: DEFINITIONS, count: gate.below.length, excepted: gate.excepted.map((r) => ({ series: r.series, metric: r.metric, exception: r.exception })), series: gate.below }, null, 1));
    atomicWrite(path.join(OUT, 'quality-summary.json'), JSON.stringify({ thresholds: THRESHOLDS, definitions: DEFINITIONS, overall: quality.overall, by_system: quality.bySystem, by_domain: quality.byDomain, gate: quality.gate, reliability_rows_scanned: quality.reliabilityRows, reliability_scan_generated_at: quality.reliabilityGeneratedAt }, null, 1));
    atomicWrite(path.join(OUT, 'exceptions-proposed.json'), JSON.stringify(proposeExceptions(gate.below), null, 1));
  }
  log('reports written to', OUT);
}

const o = report.overall;
log(`\nOVERALL: ${o.verified} verified of ${o.total} served cells (${o.coverage_pct}%), of ${o.valueRows} with a value (${o.verified_of_value_rows_pct}%)`);
log(`  MATCH ${o.MATCH}  TRANSFORM_EXPLAINED ${o.TRANSFORM_EXPLAINED}  MISMATCH ${o.MISMATCH}  SUPPRESSED_BY_POLICY ${o.SUPPRESSED_BY_POLICY}  NULL_CONFIRMED ${o.NULL_CONFIRMED}  UNVERIFIABLE ${o.UNVERIFIABLE}  (rounded ${o.rounded}, moe checked ${o.moeChecked} off ${o.moeOff})`);
if (quality) { const q = quality.overall; const p = (x) => (x === null ? 'n/a' : (100 * x).toFixed(2) + '%'); log(`  ACCURACY (threshold 97%): where checkable ${q.accuracy === null ? 'n/a' : (100 * q.accuracy).toFixed(4) + '%'} (${q.verified} of ${q.verified + q.mismatch} comparable cells); counting UNVERIFIABLE as not verified ${p(q.accuracy_strict)}; verified share of all cells ${p(q.verified_share)}`); log(`  RELIABILITY (threshold 97%): ${p(q.reliability)} (${q.published - q.unreliable} of ${q.published} published cells); displayed basis ${p(q.reliability_displayed)}; strict (unknown counted unreliable) ${p(q.reliability_strict)}`); log(`  series below 97%: accuracy ${q.below_accuracy}, reliability ${q.below_reliability} (of ${q.series} series)`); }
log(`  api: ${JSON.stringify(report.api_calls)}  runtime ${report.runtime_seconds}s`);

if (flag('write-baseline')) {
  const b = summarizeForBaseline(report, quality);
  atomicWrite(BASELINE_FILE, JSON.stringify(b, null, 1) + '\n');
  log('baseline written:', BASELINE_FILE);
}
if (flag('check')) {
  let baseline = null, known = {};
  try { baseline = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')); } catch { /* none */ }
  try { known = JSON.parse(fs.readFileSync(path.join(path.dirname(BASELINE_FILE), 'known-mismatches.json'), 'utf8')).series || {}; } catch { /* none */ }
  const r = checkAgainstBaseline({ report, baseline, known, strict: flag('strict'), scopeLevelsRun: LEVELS, gate });
  // breadcrumb contract ratchet (lib/recipe.mjs): every served series has a recipe or a declared exemption, or is a known gap; new gaps fail, the count only goes down
  const rg = checkRecipeRatchet({ servedIds: Object.keys(inventory.series), ...loadRecipeFiles({ entries: manifest }) });
  log(`recipe contract: ${rg.counts.served} served series, ${rg.counts.recipe} with a recipe, ${rg.counts.exempt} exempt, ${rg.counts.gap} known gaps`);
  for (const f of rg.failures) { r.failures.push('RECIPE CONTRACT: ' + f); r.ok = false; }
  for (const w of rg.warnings) r.warnings.push(w);
  if (gate) { log(`quality gate: ${gate.below.length} series below 97% on accuracy or reliability; ${gate.excepted.length} covered by a reviewed exception; ${gate.failing.length} failing`); for (const e of gate.excepted.slice(0, 50)) log(`  EXCEPTED ${e.series} (${e.metric}): ${e.exception.owner} ${e.exception.date}: ${e.exception.reason}`); }
  for (const w of r.warnings) log('WARN', w);
  if (r.ok) log('source-verify --check: PASS');
  else { for (const f of r.failures.slice(0, 60)) log('FAIL', f); if (r.failures.length > 60) log(`... ${r.failures.length - 60} more`); log('source-verify --check: FAIL'); process.exitCode = 1; }
}
