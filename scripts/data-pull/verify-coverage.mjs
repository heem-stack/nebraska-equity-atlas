#!/usr/bin/env node
/**
 * verify-coverage.mjs -- for every registered data file / indicator, report what the /results
 * page will actually be able to render, by geography level and race group.
 *
 *   node scripts/data-pull/verify-coverage.mjs                 # print summary + write report
 *   node scripts/data-pull/verify-coverage.mjs --files=health  # only files whose url contains 'health'
 *   node scripts/data-pull/verify-coverage.mjs --out=scripts/data-pull/reports/baseline.json
 *   node scripts/data-pull/verify-coverage.mjs --compare=scripts/data-pull/reports/baseline.json
 *   node scripts/data-pull/verify-coverage.mjs --strict        # exit 1 on hard failures
 *
 * Uses the app's real normalizers (see lib/results-path.mjs). Registry = ALL_DATA_FILES in
 * components/results-client.tsx (via scripts/audits/extract-wiring.mjs) + lib/data-registry.ts.
 *
 * Flags per indicator:
 *   NO_RENDER      no non-suppressed numeric value at a known geography level & canonical race
 *   NO_COMPARE     renders, but never has Black AND (White or Nebraska-all) at the same
 *                  geo/year/measure -> shows a number but no disparity ratio
 *   NO_STATE_ROW   no state-level row (cannot show statewide)
 *   UNLABELED_RACE rows whose race_group is not one of the 10 canonical slugs
 *   NO_LABEL       no human-readable label field on any row and an opaque id (renders as a code)
 *   ORPHAN_GEO     county ids not among the 93 NE FIPS
 *
 * Read-only. Writes only the JSON report (default scripts/data-pull/reports/coverage-latest.json).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { loadResultsPath, readJson, rowsOf, REPO_ROOT, CANONICAL_RACES } from './lib/results-path.mjs';
import { extractWiring } from '../audits/extract-wiring.mjs';
import { ROW_LEVEL_EXCLUDES } from '../audits/row-level-excludes.mjs';

const require = createRequire(import.meta.url);
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? true];
}));

const NE_COUNTY_FIPS = new Set(Array.from({ length: 93 }, (_, i) => '31' + String(1 + i * 2).padStart(3, '0')));
const LEVELS = ['us', 'state', 'cbsa', 'county', 'place', 'zcta', 'tract'];

async function loadAdditional() {
  const esbuild = require('esbuild');
  const out = await esbuild.build({
    entryPoints: [path.join(REPO_ROOT, 'lib/data-registry.ts')],
    bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
  });
  const tmp = path.join(os.tmpdir(), `neatlas-registry-${process.pid}.mjs`);
  fs.writeFileSync(tmp, out.outputFiles[0].text);
  const mod = await import(pathToFileURL(tmp).href);
  fs.unlinkSync(tmp);
  return mod.ADDITIONAL_DATA_FILES;
}

function isOpaqueId(id) {
  // ids like "DEM003"/"WF001" give cleanLabel() nothing to prettify
  return !/[_.]/.test(id);
}

async function main() {
  const rp = await loadResultsPath();
  if (args.zcta) {
    // ZCTA x race x indicator x vintage matrix (every NE ZIP area should have every race group)
    const { buildZctaMatrix, summarize } = await import('./lib/zcta-matrix.mjs');
    const matrix = buildZctaMatrix(rp, { include: typeof args.files === 'string' ? args.files : undefined });
    const out = path.resolve(REPO_ROOT, typeof args.out === 'string' ? args.out : 'scripts/data-pull/reports/zcta-race-matrix.json');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), ...matrix }, null, 1));
    console.log(summarize(matrix));
    console.log(`\nMatrix written: ${path.relative(REPO_ROOT, out)}`);
    return;
  }
  const wired = extractWiring().map((e) => ({ ...e, source: 'results-client' }));
  // extractWiring() already lists lib/data-registry.ts entries (as text); here we bundle the real
  // module to attach the executable excludeRow predicates and tag the source.
  const additionalRaw = await loadAdditional();
  const additional = additionalRaw.map((e) => ({
    url: e.url, domain: e.domain, excludeIndicatorIds: [...(e.excludeIndicatorIds ?? [])],
    hasExcludeRow: !!e.excludeRow, _excludeRow: e.excludeRow, source: 'data-registry',
  }));
  const registry = [];
  const seen = new Map();
  for (const e of [...wired, ...additional]) {
    if (seen.has(e.url)) { Object.assign(registry[seen.get(e.url)], e); continue; }
    seen.set(e.url, registry.length); registry.push({ ...e });
  }
  const filter = typeof args.files === 'string' ? args.files : null;

  const report = { generatedAt: new Date().toISOString(), files: {}, indicators: {}, unwired: [], totals: {} };
  const failures = [];

  for (const entry of registry) {
    if (filter && !entry.url.includes(filter)) continue;
    const file = path.join(REPO_ROOT, 'public', entry.url.replace(/^\//, ''));
    if (!fs.existsSync(file)) {
      failures.push(`MISSING_FILE ${entry.url}`);
      report.files[entry.url] = { missing: true, domain: entry.domain, source: entry.source };
      continue;
    }
    const raw = rowsOf(readJson(file));
    const excludeIds = new Set(entry.excludeIndicatorIds ?? []);
    const rowExclude = entry._excludeRow ?? ROW_LEVEL_EXCLUDES.get(entry.url)?.excludeRow;
    const f = { domain: entry.domain, source: entry.source, rawRows: raw.length, keptRows: 0, excludedRows: 0,
      byLevel: {}, byRace: {}, unlabeledRace: 0, unlabeledRaceSamples: {}, unknownLevelRows: 0, orphanCounty: 0 };

    for (const r of raw) {
      const id = r.indicator_id ?? r.indicator ?? '';
      if (excludeIds.has(id) || (rowExclude && rowExclude(r))) { f.excludedRows++; continue; }
      const m = rp.mapRow(r);
      f.keptRows++;
      f.byLevel[m.level] = (f.byLevel[m.level] ?? 0) + 1;
      f.byRace[m.race] = (f.byRace[m.race] ?? 0) + 1;
      if (m.level.startsWith('unknown')) f.unknownLevelRows++;
      const raceOk = CANONICAL_RACES.has(m.race);
      if (!raceOk) {
        f.unlabeledRace++;
        const k = JSON.stringify(m.race || '(empty)');
        if (Object.keys(f.unlabeledRaceSamples).length < 8 || k in f.unlabeledRaceSamples) f.unlabeledRaceSamples[k] = (f.unlabeledRaceSamples[k] ?? 0) + 1;
      }
      if (m.level === 'county' && !NE_COUNTY_FIPS.has(m.geoId)) f.orphanCounty++;

      const key = id;
      const ind = (report.indicators[key] ??= {
        id, domains: new Set(), files: new Set(), label: null, rows: 0, renderRows: 0,
        levels: {}, races: {}, levelRace: {}, years: new Set(), measures: new Set(), compareKeys: {},
        unlabeledRace: 0, orphanCounty: 0, hasState: false,
      });
      ind.domains.add(entry.domain); ind.files.add(entry.url);
      if (m.label && !ind.label) ind.label = m.label;
      ind.rows++;
      if (m.year) ind.years.add(m.year);
      if (m.measure) ind.measures.add(m.measure);
      if (!raceOk) ind.unlabeledRace++;
      if (m.level === 'county' && !NE_COUNTY_FIPS.has(m.geoId)) ind.orphanCounty++;
      const renders = !m.suppressed && typeof m.value === 'number' && !m.level.startsWith('unknown') && raceOk;
      if (renders) {
        ind.renderRows++;
        ind.levels[m.level] = (ind.levels[m.level] ?? 0) + 1;
        ind.races[m.race] = (ind.races[m.race] ?? 0) + 1;
        const lr = `${m.level}|${m.race}`;
        ind.levelRace[lr] = (ind.levelRace[lr] ?? 0) + 1;
        if (m.level === 'state') ind.hasState = true;
        const ck = `${m.level}|${m.geoId}|${m.year}|${m.measure}`;
        const set = (ind.compareKeys[ck] ??= new Set());
        set.add(m.race);
      }
    }
    report.files[entry.url] = f;
  }

  // indicator-level flags
  const rows = [];
  for (const ind of Object.values(report.indicators)) {
    let comparable = 0;
    for (const set of Object.values(ind.compareKeys)) if (set.has('black') && (set.has('white') || set.has('all'))) comparable++;
    const flags = [];
    if (ind.renderRows === 0) flags.push('NO_RENDER');
    else if (comparable === 0) flags.push('NO_COMPARE');
    if (ind.renderRows > 0 && !ind.hasState) flags.push('NO_STATE_ROW');
    if (ind.unlabeledRace > 0) flags.push('UNLABELED_RACE');
    if (!ind.label && isOpaqueId(ind.id)) flags.push('NO_LABEL');
    if (ind.orphanCounty > 0) flags.push('ORPHAN_GEO');
    ind.comparableCells = comparable;
    ind.flags = flags;
    ind.domains = [...ind.domains]; ind.files = [...ind.files]; ind.years = [...ind.years].sort();
    ind.measures = [...ind.measures]; delete ind.compareKeys;
    rows.push(ind);
  }

  // unwired = public/data/geo_*.json (and canonical_*) not in the registry
  const reg = new Set(registry.map((e) => e.url));
  for (const f of fs.readdirSync(path.join(REPO_ROOT, 'public/data'))) {
    if (!/\.json$/.test(f)) continue;
    if (!/^(geo_indicators_|geo_city_data|canonical_|health_zcta)/.test(f)) continue;
    if (!reg.has('/data/' + f)) report.unwired.push(f);
  }

  const lvlTot = {}, raceTot = {};
  let kept = 0;
  for (const f of Object.values(report.files)) {
    if (f.missing) continue;
    kept += f.keptRows;
    for (const [k, v] of Object.entries(f.byLevel)) lvlTot[k] = (lvlTot[k] ?? 0) + v;
    for (const [k, v] of Object.entries(f.byRace)) raceTot[k] = (raceTot[k] ?? 0) + v;
  }
  const unlabeledTotal = Object.values(report.files).reduce((a, f) => a + (f.unlabeledRace ?? 0), 0);
  const flagCounts = {};
  for (const i of rows) for (const fl of i.flags) flagCounts[fl] = (flagCounts[fl] ?? 0) + 1;
  report.totals = { registeredFiles: registry.length, indicators: rows.length, keptRows: kept, byLevel: lvlTot, byRace: raceTot,
    unlabeledRaceRows: unlabeledTotal, indicatorFlagCounts: flagCounts, unwiredFiles: report.unwired.length };

  // per-domain x level matrix of indicators that render at that level
  const matrix = {};
  for (const i of rows) for (const d of i.domains) {
    const row = (matrix[d] ??= { indicators: 0, ...Object.fromEntries(LEVELS.map((l) => [l, 0])) });
    row.indicators++;
    for (const l of LEVELS) if (i.levels[l]) row[l]++;
  }
  report.matrixIndicatorsRenderingByDomainAndLevel = matrix;
  report.indicators = Object.fromEntries(rows.map((i) => [i.id, i]));

  // ---- console summary
  console.log(`Registered files: ${registry.length} (${additionalRaw.length} from lib/data-registry.ts)`);
  console.log(`Indicators: ${rows.length}   rows kept after excludes: ${kept}`);
  console.log(`Rows by level:`, lvlTot);
  console.log(`Rows by race :`, raceTot);
  console.log(`Rows with non-canonical race: ${unlabeledTotal}`);
  console.log(`Indicator flags:`, flagCounts);
  console.log(`Unwired geo_*/canonical_* files: ${report.unwired.length}`, report.unwired);
  console.log('\nDomain x level (indicators that render):');
  console.table(matrix);
  const worstFiles = Object.entries(report.files).filter(([, f]) => f.unlabeledRace > 0).sort((a, b) => b[1].unlabeledRace - a[1].unlabeledRace).slice(0, 15);
  if (worstFiles.length) {
    console.log('\nFiles with most non-canonical-race rows:');
    for (const [u, f] of worstFiles) console.log(`  ${String(f.unlabeledRace).padStart(6)} / ${String(f.keptRows).padStart(6)}  ${u}  ${JSON.stringify(f.unlabeledRaceSamples)}`);
  }

  if (args.compare && typeof args.compare === 'string') {
    const base = JSON.parse(fs.readFileSync(path.resolve(REPO_ROOT, args.compare), 'utf8'));
    console.log(`\nDelta vs ${args.compare}:`);
    const d = (a, b) => `${a} -> ${b} (${b - a >= 0 ? '+' : ''}${b - a})`;
    console.log('  indicators      ', d(base.totals.indicators, report.totals.indicators));
    console.log('  kept rows       ', d(base.totals.keptRows, report.totals.keptRows));
    console.log('  non-canon race  ', d(base.totals.unlabeledRaceRows, report.totals.unlabeledRaceRows));
    for (const l of LEVELS) console.log(`  rows @ ${l.padEnd(7)}`, d(base.totals.byLevel[l] ?? 0, lvlTot[l] ?? 0));
    for (const r of ['black', 'white', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial'])
      console.log(`  rows race=${r.padEnd(11)}`, d(base.totals.byRace[r] ?? 0, raceTot[r] ?? 0));
  }

  for (const [u, f] of Object.entries(report.files)) if (f.orphanCounty > 0) failures.push(`ORPHAN_COUNTY ${u}: ${f.orphanCounty} rows`);
  const out = path.resolve(REPO_ROOT, typeof args.out === 'string' ? args.out : 'scripts/data-pull/reports/coverage-latest.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(report, (k, v) => (v instanceof Set ? [...v] : v), 1));
  console.log(`\nReport written: ${path.relative(REPO_ROOT, out)}`);
  if (failures.length) { console.log('\nHARD FAILURES:'); failures.forEach((x) => console.log('  ' + x)); }
  if (args.strict && failures.length) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(2); });
