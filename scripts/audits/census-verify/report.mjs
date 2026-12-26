#!/usr/bin/env node
/**
 * census-verify / report.mjs - turns <out>/ledger.jsonl + counts.json + provenance.json into the deliverables:
 *   <reports>/stat-census-mismatches.csv        the mismatch ledger (required columns first; no keys)
 *   <reports>/stat-census-summary.json          root-cause summary + agreement-rate table + coverage table (machine readable)
 *   <reports>/stat-census-coverage.csv          what was compared (per family x level x year)
 *   <reports>/stat-census-provenance.json       per-series provenance (table, race mode, variable labels per vintage)
 *
 *   node scripts/audits/census-verify/report.mjs [--out=<run out dir>] [--reports=<dir>] [--tag=<suffix for post-fix runs>]
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { SCRATCH } from './lib/census-client.mjs';
import { summarize } from './lib/classify.mjs';

const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const OUT_ROOT = arg('out', path.join(SCRATCH, 'out'));
const PHASES = fs.readdirSync(OUT_ROOT, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.endsWith('-delta') && fs.existsSync(path.join(OUT_ROOT, d.name, 'counts.json'))).map((d) => path.join(OUT_ROOT, d.name));
const REPORTS = arg('reports', 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports');
const TAG = arg('tag', '');
fs.mkdirSync(REPORTS, { recursive: true });

const COLS = ['series_id', 'indicator_id', 'geo_level', 'geo_id', 'race', 'year', 'served_value', 'api_value', 'api_moe', 'abs_diff', 'rel_diff', 'root_cause', 'severity', 'pipeline_step', 'proposed_fix', 'note', 'source_file'];
const esc = (v) => { if (v === null || v === undefined) return ''; const s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

const ledger = [];
for (const ph of PHASES) {
  const lf = path.join(ph, 'ledger.jsonl');
  if (!fs.existsSync(lf)) continue;
  const rl = readline.createInterface({ input: fs.createReadStream(lf, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) if (line) ledger.push(JSON.parse(line));
}
ledger.sort((a, b) => (SEV_RANK[a.severity] - SEV_RANK[b.severity]) || a.root_cause.localeCompare(b.root_cause) || a.indicator_id.localeCompare(b.indicator_id));

const csvName = `stat-census-mismatches${TAG}.csv`;
const ws = fs.createWriteStream(path.join(REPORTS, csvName));
ws.write(COLS.join(',') + '\n');
for (const r of ledger) ws.write(COLS.map((c) => esc(r[c])).join(',') + '\n');
await new Promise((res) => ws.end(res));

const counts = { coverageByRace: {}, cells: {}, coverageMissing: {}, notPublished: {}, specUnresolved: {}, unmappedPlaces: {}, moeOff: {}, placeIdRecoded: {} };
const prov = { letters: {}, specs: {}, hintFailures: [] };
for (const ph of PHASES) {
  const c = JSON.parse(fs.readFileSync(path.join(ph, 'counts.json'), 'utf8'));
  for (const k of Object.keys(counts)) for (const [kk, v] of Object.entries(c[k] || {})) counts[k][kk] = (counts[k][kk] || 0) + v;
  Object.assign((counts.coverageSamples ??= {}), c.coverageSamples || {});
  const pf = path.join(ph, 'provenance.json');
  if (fs.existsSync(pf)) {
    const p = JSON.parse(fs.readFileSync(pf, 'utf8'));
    Object.assign(prov.letters, p.letters);
    prov.hintFailures.push(...p.hintFailures);
    for (const [k, v] of Object.entries(p.specs)) { const t = (prov.specs[k] ??= { ...v, years: {} }); Object.assign(t.years, v.years); }
  }
}

// agreement table: family x level x year
const agree = {};
const byInd = {};
for (const [k, n] of Object.entries(counts.cells)) {
  const [family, id, level, year, status] = k.split('|');
  const g = (agree[`${family}|${level}|${year}`] ??= { family, level, year, n: 0, match: 0, rounding: 0, suppressed_ok: 0, mismatch: 0, coverage_gap: 0, duplicate_key: 0, served_but_spec_unresolved: 0 });
  const b = (byInd[`${family}|${id}`] ??= { family, indicator_id: id, n: 0, match: 0, rounding: 0, suppressed_ok: 0, mismatch: 0, coverage_gap: 0 });
  if (status === '_n') { g.n += n; b.n += n; }
  else if (status in g) { g[status] += n; if (status in b) b[status] += n; }
}
const rate = (g) => (g.n ? +(((g.match + g.rounding + g.suppressed_ok) / g.n) * 100).toFixed(4) : null);
const agreeRows = Object.values(agree).map((g) => ({ ...g, agreement_pct: rate(g) })).sort((a, b) => (a.family + a.level + a.year).localeCompare(b.family + b.level + b.year));
const indRows = Object.values(byInd).map((g) => ({ ...g, agreement_pct: rate(g) })).sort((a, b) => (a.agreement_pct ?? 101) - (b.agreement_pct ?? 101));
const fam = {};
for (const g of agreeRows) { const f = (fam[g.family] ??= { family: g.family, n: 0, ok: 0, mismatch: 0, coverage_gap: 0 }); f.n += g.n; f.ok += g.match + g.rounding + g.suppressed_ok; f.mismatch += g.mismatch; f.coverage_gap += g.coverage_gap; }
for (const f of Object.values(fam)) f.agreement_pct = f.n ? +((f.ok / f.n) * 100).toFixed(4) : null;

const summary = {
  generatedAt: new Date().toISOString(), totalComparisons: agreeRows.reduce((s, g) => s + g.n, 0), ledgerRows: ledger.length,
  byFamily: Object.values(fam), rootCauses: summarize(ledger).sort((a, b) => b.count - a.count),
  agreement: agreeRows, byIndicator: indRows,
  coverageMissing: counts.coverageMissing, coverageByRace: counts.coverageByRace, coverageSamples: counts.coverageSamples, notPublished: counts.notPublished, specUnresolved: counts.specUnresolved,
  unmappedPlaces: Object.keys(counts.unmappedPlaces || {}).length, placeIdRecoded: Object.keys(counts.placeIdRecoded || {}).length, moeOff: Object.keys(counts.moeOff || {}).length,
  hintFailures: prov.hintFailures.length,
};
fs.writeFileSync(path.join(REPORTS, `stat-census-summary${TAG}.json`), JSON.stringify(summary, null, 1));
fs.writeFileSync(path.join(REPORTS, `stat-census-provenance${TAG}.json`), JSON.stringify({ letters: prov.letters, hintFailures: prov.hintFailures, specs: Object.values(prov.specs) }, null, 1));
// per-phase performance (time, peak RSS, API live/cached) from <phase>/perf.json, plus a regression budget (protocol rule 6)
const perf = [];
for (const d of fs.readdirSync(OUT_ROOT, { withFileTypes: true })) { const f = path.join(OUT_ROOT, d.name, 'perf.json'); if (d.isDirectory() && fs.existsSync(f)) perf.push(JSON.parse(fs.readFileSync(f, 'utf8'))); }
const BUDGET = { peakRssMB: 3072, secondsCachedPhase: 1800 };
fs.writeFileSync(path.join(REPORTS, `stat-census-perf${TAG}.csv`), ['phase,at,seconds,peakRssMB,heapLimitMB,apiLive,apiCached,over_budget', ...perf.map((p) => [p.phase, p.at, p.seconds, p.peakRssMB, p.heapLimitMB, p.apiLive, p.apiCached, p.peakRssMB > BUDGET.peakRssMB || (p.apiLive === 0 && p.seconds > BUDGET.secondsCachedPhase) ? 'YES' : ''].join(','))].join('\n') + '\n');
const cov = ['family,level,year,compared,match,rounding,suppressed_ok,mismatch,coverage_gap,agreement_pct', ...agreeRows.map((g) => [g.family, g.level, g.year, g.n, g.match, g.rounding, g.suppressed_ok, g.mismatch, g.coverage_gap, g.agreement_pct].join(','))];
fs.writeFileSync(path.join(REPORTS, `stat-census-coverage${TAG}.csv`), cov.join('\n') + '\n');
console.log(`ledger rows ${ledger.length}; comparisons ${summary.totalComparisons}; families ${JSON.stringify(summary.byFamily)}`);
console.log(summary.rootCauses.map((r) => `${r.root_cause}: ${r.count} (${JSON.stringify(r.severity)}) series=${r.series} geos=${r.geos}`).join('\n'));
