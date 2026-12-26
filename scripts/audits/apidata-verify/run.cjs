'use strict';
/**
 * Runner:  node scripts/audits/apidata-verify/run.cjs <module> [<module> ...]   (modules live in ./sources/<name>.cjs)
 *          node scripts/audits/apidata-verify/run.cjs --merge                   (merge parts into the final ledger + report data)
 *
 * Each module exports: async run(ctx) where ctx = { ledger, http, served, classify, log }.
 * A run writes parts/<module>.csv and parts/<module>.json under the shared fix-reports folder
 * (C:\Users\meeha\AppData\Roaming\Claude\side-session-notes\local_777af78e-3253-4c02-b056-6f412ff4e574\fix-reports\stat-apidata-parts).
 * No keys are ever written: every string passes through redact().
 */
const fs = require('fs');
const path = require('path');
const http = require('./lib/http.cjs');
const served = require('./lib/served.cjs');
const classify = require('./lib/classify.cjs');
const ledger = require('./lib/ledger.cjs');

const REPORTS = process.env.APIDATA_REPORT_DIR || 'C:\\Users\\meeha\\AppData\\Roaming\\Claude\\side-session-notes\\local_777af78e-3253-4c02-b056-6f412ff4e574\\fix-reports';
const PARTS = path.join(REPORTS, 'stat-apidata-parts');
const log = (...a) => console.log(http.redact(a.join(' ')));

function parseCsv(text) {
  const lines = []; let cur = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { cur.push(cell); cell = ''; }
    else if (ch === '\n') { cur.push(cell); lines.push(cur); cur = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || cur.length) { cur.push(cell); lines.push(cur); }
  return lines;
}

// ---- efficiency protocol: heavy lock, incremental fingerprints, per-module time and peak RSS
const crypto = require('crypto');
const LOCK = path.join(REPORTS, 'heavy.lock');
function takeHeavyLock(label) {
  for (;;) {
    try { fs.mkdirSync(LOCK); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let own = ''; try { own = fs.readFileSync(path.join(LOCK, 'owner.txt'), 'utf8'); } catch (_) { /* ignore */ }
      log('heavy.lock held by:', own.trim() || '(unknown)', '; waiting 30 s');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
    }
  }
  fs.writeFileSync(path.join(LOCK, 'owner.txt'), `stat-apidata | ${label} | pid ${process.pid} | ${new Date().toISOString()}\n`);
  const rel = () => { try { fs.rmSync(LOCK, { recursive: true, force: true }); } catch (_) { /* ignore */ } };
  process.on('exit', rel); process.on('SIGINT', () => { rel(); process.exit(130); });
}
let _shardFp = null;
function shardFingerprint() { // per-level hash of geo_shards/index.json entries (rows/sum/supp per shard): changes whenever any shipped shard's content changes
  if (_shardFp) return _shardFp;
  const idx = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'geo_shards', 'index.json'), 'utf8'));
  _shardFp = {}; for (const [lvl, ents] of Object.entries(idx.levels)) _shardFp[lvl] = crypto.createHash('sha1').update(JSON.stringify(ents)).digest('hex');
  return _shardFp;
}
function moduleFingerprint(name, mod) {
  const src = fs.readFileSync(path.join(__dirname, 'sources', `${name}.cjs`), 'utf8') + fs.readFileSync(path.join(__dirname, 'lib', 'classify.cjs'), 'utf8');
  const fp = shardFingerprint(); const lv = mod.levels || Object.keys(fp);
  return crypto.createHash('sha1').update(src + lv.map((l) => `${l}:${fp[l]}`).join('|') + (process.env.APIDATA_FORCE_SALT || '')).digest('hex');
}
const FP_FILE = path.join(PARTS, '_fingerprints.json');
const TIMINGS = path.join(PARTS, '_timings.json');

async function runModule(name, changedOnly) {
  const mod = require(path.join(__dirname, 'sources', `${name}.cjs`));
  const fpAll = fs.existsSync(FP_FILE) ? JSON.parse(fs.readFileSync(FP_FILE, 'utf8')) : {};
  const fp = moduleFingerprint(name, mod);
  if (changedOnly && fpAll[name] === fp && fs.existsSync(path.join(PARTS, `${name}.json`))) { log(`== ${name}: skipped (inputs unchanged since the last green run)`); return { name, skipped: true }; }
  ledger.rows.length = 0; ledger.tallies.clear(); ledger.unverified.length = 0;
  const t0 = Date.now();
  log(`== ${name}: start`);
  await mod.run({ ledger, http, served, classify, log });
  fs.mkdirSync(PARTS, { recursive: true });
  ledger.write(path.join(PARTS, `${name}.csv`), path.join(PARTS, `${name}.json`));
  const t = [...ledger.tallies.entries()].map(([k, v]) => `${k}: ${v.match}/${v.compared} match`).join('; ');
  const secs = Math.round((Date.now() - t0) / 100) / 10;
  log(`== ${name}: done in ${secs}s; mismatches=${ledger.rows.length}; ${t}`);
  fpAll[name] = fp; fs.writeFileSync(FP_FILE, JSON.stringify(fpAll, null, 1));
  const ru = process.resourceUsage();
  const tm = fs.existsSync(TIMINGS) ? JSON.parse(fs.readFileSync(TIMINGS, 'utf8')) : [];
  tm.push({ at: new Date().toISOString(), module: name, seconds: secs, peakRssMB: Math.round(ru.maxRSS / 1024), cpuUserS: Math.round(ru.userCPUTime / 1e5) / 10, cpuSysS: Math.round(ru.systemCPUTime / 1e5) / 10 });
  fs.writeFileSync(TIMINGS, JSON.stringify(tm.slice(-400), null, 1));
  log(`   timing: ${secs}s wall, process peak RSS ${Math.round(ru.maxRSS / 1024)} MB`);
  return { name, secs };
}

function merge() {
  const COLS = ledger.COLS; const all = []; const tallies = {}; const unverified = [];
  for (const f of fs.readdirSync(PARTS).filter((x) => x.endsWith('.csv'))) {
    const lines = parseCsv(fs.readFileSync(path.join(PARTS, f), 'utf8'));
    const hdr = lines[0];
    for (const l of lines.slice(1)) { if (l.length < 2) continue; const o = {}; hdr.forEach((h, i) => (o[h] = l[i])); all.push(o); }
    const j = JSON.parse(fs.readFileSync(path.join(PARTS, f.replace(/\.csv$/, '.json')), 'utf8'));
    for (const [k, v] of Object.entries(j.tallies || {})) { const t = tallies[k] || (tallies[k] = { compared: 0, match: 0, mismatch: 0 }); t.compared += v.compared; t.match += v.match; t.mismatch += v.mismatch; }
    unverified.push(...(j.unverified || []));
  }
  // Evidence-based reclassification of rows the numeric classifier could not name. Each rule cites the findings note that established the cause.
  const RULES = [
    [/fetch_budget_data\.py build_records_from_api\(\): count/i, 'wrong_denominator_statewide_awards_rescaled_into_counties'], // budget-findings.md B1/B2
    [/fetch_cfda_breakdown\(\): count|state_award_count/i, 'placeholder_count_not_award_count'], // budget-findings.md B3
    [/USAspending county layer excludes awards/i, 'county_layer_excludes_awards_without_county_of_performance'], // budget-findings.md B1
    [/fetch_state_budget\.py: DOMAIN_BASE/i, 'modeled_not_sourced_state_appropriations'], // budget-findings.md B4
    [/fetch_cfda_breakdown \+ cfda_to|build_records_from_api\(\) domain/i, 'source_revision_drift_since_pull'], // budget-findings.md B5
    [/21_crdc_discipline\.py/i, 'source_version_difference_small_cells_crdc'], // cdc_health/education findings: 83 of 3,888 cells within 0.4%
    [/generator of legislation_legislator_demographics/i, 'mixed_basis_population_column_unreproducible'], // legislation-findings.md
  ];
  for (const r of all) {
    if (r.root_cause !== 'unclassified_value_disagreement') continue;
    if (r.pipeline_step === 'typed') { r.root_cause = 'typed_value_stale_or_wrong'; continue; }
    for (const [re, cause] of RULES) { if (re.test(`${r.source} ${r.pipeline_step}`)) { r.root_cause = cause; break; } }
  }
  const sev = { critical: 0, high: 1, medium: 2, low: 3, none: 4 };
  all.sort((a, b) => (sev[a.severity] ?? 9) - (sev[b.severity] ?? 9) || String(a.root_cause).localeCompare(b.root_cause));
  const csv = [COLS.join(','), ...all.map((r) => COLS.map((c) => { let s = http.redact(r[c] ?? ''); if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"'; return s; }).join(','))].join('\n') + '\n';
  fs.writeFileSync(path.join(REPORTS, 'stat-apidata-mismatches.csv'), csv);
  fs.writeFileSync(path.join(REPORTS, 'stat-apidata-summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(), tallies, ledgerRows: all.length, unverified, summary: ledger.summarize(all.map((r) => ({ ...r }))) }, null, 1));
  log(`merged ${all.length} mismatch rows; families: ${Object.keys(tallies).length}; unverified entries: ${unverified.length}`);
}

(async () => {
  let args = process.argv.slice(2);
  if (args[0] === '--merge') return merge();
  const changedOnly = args.includes('--changed-only'); const full = args.includes('--full');
  args = args.filter((a) => !a.startsWith('--'));
  if (!args.length) args = fs.readdirSync(path.join(__dirname, 'sources')).filter((f) => f.endsWith('.cjs') && !/_lib\.cjs$|^census_nonacs_lib/.test(f)).map((f) => f.replace(/\.cjs$/, ''));
  if (full || args.length > 4) takeHeavyLock(`run.cjs ${args.slice(0, 3).join(' ')}${args.length > 3 ? ' ...' : ''}`);
  const t0 = Date.now(); let skipped = 0;
  for (const a of args) { const r = await runModule(a, changedOnly); if (r && r.skipped) skipped++; }
  if (args.length > 1) log(`== total ${Math.round((Date.now() - t0) / 1000)}s for ${args.length} modules (${skipped} skipped as unchanged); process peak RSS ${Math.round(process.resourceUsage().maxRSS / 1024)} MB`);
})().catch((e) => { console.error(http.redact(e.stack || e.message)); process.exit(1); });
