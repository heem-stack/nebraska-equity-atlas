/**
 * CLI of the gb-cna-coverage harness. Run through run.mjs (bundles this file with esbuild):
 *   node scripts/audits/gb-cna-coverage/run.mjs [--per-level N] [--levels state,county,...] [--out DIR] [--tools gb,cna] [--no-drops]
 *        [--no-ranking] [--cna-years all|default] [--tag NAME]
 * Writes stat-coverage-harness.json, stat-coverage-harness-generated.md and stat-coverage-harness-dropped.csv to --out.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Counter, LEVELS, componentWiring, curatedCnaTrace, liveIdsWithoutShardRows, loaderChecks, openData, registryMeasureLabelCollisions, run, shardLoaderContract, staleSourceChecks, supersededCycles, supersededToNowhere, type DropSeries, type Level, type Status, type Tool } from './harness';

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
}

const OUT = arg('out', path.join(process.env.APPDATA ?? '.', 'Claude', 'side-session-notes', 'local_777af78e-3253-4c02-b056-6f412ff4e574', 'fix-reports'))!;
const perLevel = arg('per-level') ? Number(arg('per-level')) : undefined;
const levels = (arg('levels') ? arg('levels')!.split(',') : LEVELS) as Level[];
const tools = (arg('tools') ? arg('tools')!.split(',') : ['gb', 'cna']) as Tool[];
const collect = !process.argv.includes('--no-drops');
const rankingChecks = !process.argv.includes('--no-ranking');
const cnaTableYears = (arg('cna-years', 'default') as 'all' | 'default');
const t0 = Date.now();
// per-stage timings of this process (the observability record: one entry per pipeline stage with wall time, rows where known and resident memory)
const stages: { stage: string; ms: number; rssMB: number }[] = [];
let stageStart = Date.now();
const mark = (stage: string) => { const now = Date.now(); stages.push({ stage, ms: now - stageStart, rssMB: Math.round(process.memoryUsage().rss / 1048576) }); stageStart = Date.now(); };

const data = openData(process.cwd());
const sha = (b: string | Buffer) => crypto.createHash('sha256').update(b).digest('hex');
// everything a geography's result depends on besides its own shard: the code under test (this bundle contains every lib file it calls) and the registry
const salt = sha([sha(fs.readFileSync(__filename)), sha(fs.readFileSync(path.join(process.cwd(), 'public', 'data', 'indicator_registry.json')))].join('|')).slice(0, 24);
const cacheDir = arg('cache-dir', path.join('C:', 'Users', 'meeha', 'gate-scratch', 'stat-coverage', 'cache'))!;
const useCache = !process.argv.includes('--no-cache') && !arg('from-raw');
mark('open data + salt');
const anchors = [
  { level: 'state' as Level, id: '31' }, { level: 'county' as Level, id: '31055' }, { level: 'county' as Level, id: '31109' },
  { level: 'place' as Level, id: 'city_omaha' }, { level: 'place' as Level, id: 'city_lincoln' }, { level: 'zcta' as Level, id: '68104' },
];
const fromRaw = arg('from-raw');
const rawOut = arg('raw-out');
let result: ReturnType<typeof run>;
if (fromRaw) {
  // merge the raw results of several partial runs (for example one run per level, executed in parallel)
  result = { counts: new Counter(), drops: [], accuracy: [], accuracyChecked: new Counter(), geosEvaluated: [], seenIds: new Set<string>(), shardVersions: {}, domainPresence: {}, completeness: { gbSeries: 0, gbIncompleteSeries: 0, gbCellsWithoutReason: 0, cnaRaceRows: 0, cnaRowsWithoutReason: 0 }, timings: {}, cacheHits: 0, cacheMisses: 0, peakRssMB: 0, options: { tools, levels } };
  for (const f of fromRaw.split(',')) {
    const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const [k, v] of raw.counts) result.counts.add(k, v);
    for (const [k, v] of raw.checked) result.accuracyChecked.add(k, v);
    for (const d of raw.drops) result.drops.push(d);
    for (const a of raw.accuracy) result.accuracy.push(a);
    for (const g of raw.geos) result.geosEvaluated.push(g);
    for (const id of raw.seenIds) result.seenIds.add(id);
    for (const [k, v] of Object.entries(raw.shardVersions ?? {})) result.shardVersions[k] = (result.shardVersions[k] ?? 0) + (v as number);
    for (const [lv, m] of Object.entries(raw.domainPresence ?? {})) for (const [d, n] of Object.entries(m as Record<string, number>)) { const t = (result.domainPresence[lv] ??= {}); t[d] = (t[d] ?? 0) + n; }
    for (const [k, v] of Object.entries(raw.completeness ?? {})) (result.completeness as Record<string, number>)[k] += v as number;
    for (const [k, v] of Object.entries(raw.timings ?? {})) { const tt = (result.timings[k] ??= { ms: 0, n: 0 }); tt.ms += (v as { ms: number }).ms; tt.n += (v as { n: number }).n; }
    result.cacheHits += raw.cacheHits ?? 0; result.cacheMisses += raw.cacheMisses ?? 0; result.peakRssMB = Math.max(result.peakRssMB, raw.peakRssMB ?? 0);
  }
} else {
  result = run(data, {
    levels, perLevel, anchors, tools, collectDrops: collect, rankingChecks, cnaTableYears, deepAccuracy: process.argv.includes('--deep'),
    cache: useCache ? { dir: cacheDir, salt } : undefined,
    onGeo: (level, id, i, n) => { if (i % 50 === 0) process.stderr.write(`[${i}/${n}] ${level}:${id} ${((Date.now() - t0) / 1000).toFixed(0)}s\n`); },
  });
  if (rawOut) fs.writeFileSync(rawOut, JSON.stringify({ counts: [...result.counts.map], checked: [...result.accuracyChecked.map], drops: result.drops, accuracy: result.accuracy, geos: result.geosEvaluated, seenIds: [...result.seenIds], shardVersions: result.shardVersions, domainPresence: result.domainPresence, completeness: result.completeness, timings: result.timings, cacheHits: result.cacheHits, cacheMisses: result.cacheMisses, peakRssMB: result.peakRssMB }));
}
mark(fromRaw ? 'merge raw results' : 'per-geography evaluation');
const curated = tools.includes('cna') ? curatedCnaTrace(data) : null;
if (curated) {
  result.accuracy.push(...curated.accuracy);
  for (const [k, v] of curated.checked.map) result.accuracyChecked.add(k, v);
}
mark('curated CNA trace');
const loader = loaderChecks(data);
const staleIds = liveIdsWithoutShardRows(data, result.seenIds);
const measureCollisions = registryMeasureLabelCollisions(data);
const wiring = componentWiring(process.cwd());
mark('loader, registry, wiring checks');
// the source-file sample was the slowest stage (it parses ~80 large JSON files, peak 2.6 GB): cached PER FILE on size/mtime/shard build/code
const staleSources = staleSourceChecks(data, 80, useCache ? { dir: cacheDir, salt } : undefined);
mark('unsharded source files sample');
const loaderContract = shardLoaderContract(process.cwd(), result.shardVersions);
const cycles = supersededCycles(data);
const nowhere = supersededToNowhere(data);

// ─── aggregate ───
type Row = { tool: Tool; cls: 'P' | 'F'; status: Status; why: string; domain: string; level: Level; race: string; year: number; n: number };
const rows: Row[] = [];
for (const [k, n] of result.counts.map) {
  const [tool, cls, status, why, domain, level, race, year] = k.split('|');
  rows.push({ tool: tool as Tool, cls: cls as 'P' | 'F', status: status as Status, why, domain, level: level as Level, race, year: Number(year), n });
}
function summarize(tool: Tool, cls: 'P' | 'F') {
  const mine = rows.filter((r) => r.tool === tool && r.cls === cls);
  const sum = (f: (r: Row) => boolean) => mine.filter(f).reduce((a, r) => a + r.n, 0);
  const by = (dim: keyof Row) => {
    const out: Record<string, Record<string, number>> = {};
    for (const r of mine) {
      const key = String(r[dim]);
      out[key] ??= { universe: 0, carried: 0, excluded: 0, dropped: 0 };
      out[key].universe += r.n; out[key][r.status] += r.n;
    }
    return out;
  };
  const reasons: Record<string, number> = {};
  const layers: Record<string, number> = {};
  const carriedHow: Record<string, number> = {};
  for (const r of mine) {
    if (r.status === 'excluded') reasons[r.why] = (reasons[r.why] ?? 0) + r.n;
    if (r.status === 'dropped') layers[r.why] = (layers[r.why] ?? 0) + r.n;
    if (r.status === 'carried') carriedHow[r.why] = (carriedHow[r.why] ?? 0) + r.n;
  }
  return {
    universe: sum(() => true), carried: sum((r) => r.status === 'carried'), excluded: sum((r) => r.status === 'excluded'), dropped: sum((r) => r.status === 'dropped'),
    unexplained: sum((r) => r.why === 'unexplained'),
    carried_how: carriedHow, excluded_by_reason: reasons, dropped_by_layer: layers,
    by_domain: by('domain'), by_level: by('level'), by_race: by('race'), by_year: by('year'),
  };
}
const summary: Record<string, { published: ReturnType<typeof summarize>; flagged: ReturnType<typeof summarize> }> = {};
for (const t of tools) summary[t] = { published: summarize(t, 'P'), flagged: summarize(t, 'F') };

const accByCheck: Record<string, number> = {};
for (const a of result.accuracy) accByCheck[`${a.tool}:${a.check}`] = (accByCheck[`${a.tool}:${a.check}`] ?? 0) + 1;

const report = {
  generated_at: new Date().toISOString(),
  tag: arg('tag', ''),
  performance: {
    stages,
    per_geography_stage_ms: Object.fromEntries(Object.entries(result.timings).map(([k, v]) => [k, { total_ms: Math.round(v.ms), calls: v.n, mean_ms: v.n ? Math.round(v.ms / v.n) : 0 }])),
    geographies: result.geosEvaluated.length,
    cache: { enabled: useCache, hits: result.cacheHits, misses: result.cacheMisses },
    peak_rss_mb_of_evaluation: result.peakRssMB,
    process_max_rss_mb: Math.round(process.resourceUsage().maxRSS / 1024),
    rows_per_second: Math.round(result.geosEvaluated.reduce((a, g) => a + g.universeCells, 0) / Math.max(1, (stages.find((x) => x.stage === 'per-geography evaluation')?.ms ?? 1) / 1000)),
  },
  scope: { levels, per_level: perLevel ?? 'all', geographies_evaluated: result.geosEvaluated.length, anchors: anchors.map((a) => `${a.level}:${a.id}`), ranking_checks: rankingChecks, cna_table_years: cnaTableYears },
  seconds: Math.round((Date.now() - t0) / 1000),
  universe: {
    cells: result.geosEvaluated.reduce((a, g) => a + g.universeCells, 0),
    published: result.geosEvaluated.reduce((a, g) => a + g.publishedCells, 0),
    flagged: result.geosEvaluated.reduce((a, g) => a + g.flaggedCells, 0),
    conflicting_duplicate_cells: result.geosEvaluated.reduce((a, g) => a + g.conflicts, 0),
  },
  summary,
  accuracy: { checked: Object.fromEntries(result.accuracyChecked.map), failures_by_check: accByCheck, failures_total: result.accuracy.length, failures_sample: result.accuracy.slice(0, 300) },
  loader: {
    crosswalk_geos_without_shard: loader.loaderGaps.filter((g) => g.kind === 'crosswalk_geo_without_shard').length,
    shards_without_crosswalk_entry: loader.loaderGaps.filter((g) => g.kind === 'shard_without_crosswalk_entry').length,
    crosswalk_entries_without_shard_reference: loader.loaderGaps.filter((g) => g.kind === 'crosswalk_entry_without_shard_reference').length,
    gaps_sample: loader.loaderGaps.slice(0, 100),
  },
  stale_files: loader.staleFiles,
  unsharded_source_files_with_rows: staleSources,
  unsharded_source_files_with_unserved_live_cells: staleSources.filter((x) => x.not_in_shard > 0).map((x) => `${x.file}: ${x.not_in_shard}/${x.sampled} sampled rows not in any shard`),
  live_registry_ids_without_any_row_in_evaluated_shards: staleIds.length,
  live_registry_ids_without_rows_sample: staleIds.slice(0, 300),
  registry_measure_label_collisions: { ids: measureCollisions.length, measures: measureCollisions.reduce((a, c) => a + c.measures.length, 0), list: measureCollisions },
  shard_loader_contract: loaderContract,
  completeness: result.completeness,
  domain_presence_by_level: result.domainPresence,
  registry_supersession_cycles: cycles,
  registry_superseded_to_nowhere: nowhere,
  component_wiring: wiring,
  cna_curated_indicators: curated?.indicators ?? [],
};
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'stat-coverage-harness.json'), JSON.stringify(report, null, 1));

// ─── CSV of dropped series (one row per tool/geo/indicator/race/layer; every dropped period listed) ───
const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
if (collect) {
  const lines = ['tool,cell_class,layer,detail,level,geography,indicator_id,measure,domain,race_group,n_cells,periods'];
  const sorted = [...result.drops].sort((a: DropSeries, b: DropSeries) => a.tool.localeCompare(b.tool) || a.layer.localeCompare(b.layer) || a.level.localeCompare(b.level) || a.geo.localeCompare(b.geo) || a.indicator_id.localeCompare(b.indicator_id));
  for (const d of sorted) lines.push([d.tool, d.cls, d.layer, d.detail, d.level, d.geo, d.indicator_id, d.measure, d.domain, d.race, d.years.length, [...new Set(d.years)].sort().join(' ')].map(esc).join(','));
  fs.writeFileSync(path.join(OUT, 'stat-coverage-harness-dropped.csv'), lines.join('\n') + '\n');
}

// ─── markdown tables ───
const fmt = (n: number) => n.toLocaleString('en-US');
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(2)}%` : 'n/a');
const md: string[] = [];
md.push(`# Coverage harness results (generated ${report.generated_at}${report.tag ? `, ${report.tag}` : ''})`, '');
md.push(`Performance: ${JSON.stringify(report.performance.stages)}; cache ${JSON.stringify(report.performance.cache)}; process max RSS ${report.performance.process_max_rss_mb} MB; per-geography stages ${JSON.stringify(report.performance.per_geography_stage_ms)}.`, '');
md.push(`Geographies evaluated: ${report.scope.geographies_evaluated} (levels ${levels.join(', ')}; per level ${report.scope.per_level}). Run time ${report.seconds}s.`, '');
md.push(`Universe: ${fmt(report.universe.cells)} cells = ${fmt(report.universe.published)} published values + ${fmt(report.universe.flagged)} flagged cells (suppressed / unreliable / empty); ${fmt(report.universe.conflicting_duplicate_cells)} cells have two source rows that disagree.`, '');
for (const t of tools) {
  for (const cls of ['published', 'flagged'] as const) {
    const s = summary[t][cls];
    md.push(`## ${t === 'gb' ? 'Grant Builder needs statement' : 'CNA tool'}: ${cls === 'published' ? 'published values' : 'flagged cells (must be carried with their flag)'}`, '');
    md.push(`| universe | carried | excluded (reasoned) | dropped (silent) | of which unexplained |`, `|---:|---:|---:|---:|---:|`);
    md.push(`| ${fmt(s.universe)} | ${fmt(s.carried)} (${pct(s.carried, s.universe)}) | ${fmt(s.excluded)} (${pct(s.excluded, s.universe)}) | ${fmt(s.dropped)} (${pct(s.dropped, s.universe)}) | ${fmt(s.unexplained)} |`, '');
    md.push('Excluded by reason:', '', '| reason | cells |', '|---|---:|');
    for (const [k, v] of Object.entries(s.excluded_by_reason).sort((a, b) => b[1] - a[1])) md.push(`| ${k} | ${fmt(v)} |`);
    md.push('', 'Dropped by layer:', '', '| layer | cells |', '|---|---:|');
    for (const [k, v] of Object.entries(s.dropped_by_layer).sort((a, b) => b[1] - a[1])) md.push(`| ${k} | ${fmt(v)} |`);
    if (cls === 'published') {
      for (const dim of ['by_level', 'by_domain', 'by_race', 'by_year'] as const) {
        md.push('', `By ${dim.slice(3)}:`, '', '| ' + dim.slice(3) + ' | universe | carried | excluded | dropped |', '|---|---:|---:|---:|---:|');
        const entries = Object.entries(s[dim]).sort((a, b) => (dim === 'by_year' ? a[0].localeCompare(b[0]) : b[1].universe - a[1].universe));
        for (const [k, v] of entries) md.push(`| ${k} | ${fmt(v.universe)} | ${fmt(v.carried)} | ${fmt(v.excluded)} | ${fmt(v.dropped)} |`);
      }
    }
    md.push('');
  }
}
md.push('## Statistical cross-checks', '', `Checked: ${JSON.stringify(report.accuracy.checked)}`, '', `Failures: ${report.accuracy.failures_total} ${JSON.stringify(accByCheck)}`, '');
md.push('## Loader and stale-file layer', '', `Crosswalk geographies without a shard: ${report.loader.crosswalk_geos_without_shard}; shards without a crosswalk entry: ${report.loader.shards_without_crosswalk_entry}.`, '');
md.push(`Source files that are not listed in the shard index: ${loader.staleFiles.length} (${staleSources.length} hold rows). Sampled rows of those files whose live-indicator cell is in no shard:`, '');
for (const x of staleSources.filter((q) => q.not_in_shard > 0)) md.push(`- ${x.file}: ${x.not_in_shard} of ${x.sampled} sampled rows (${x.rows} rows in file) not in any shard, e.g. ${x.sample.join('; ')}`);
md.push('', `Live registry ids with no row in any evaluated shard: ${staleIds.length}.`, '');
md.push(`Registry indicators whose measures share one label: ${measureCollisions.length} ids / ${measureCollisions.reduce((a, c) => a + c.measures.length, 0)} measures (the Grant Builder leaves them out; CNA blocks get identical titles).`, '', `Registry supersession cycles (every member excluded by every tool, none carried): ${cycles.length} ${JSON.stringify(cycles.slice(0, 12))}; superseded by a missing or hidden id: ${nowhere.length}.`, '', `Shard loader contract: versions ${JSON.stringify(loaderContract.versions)}; Grant Builder decoder ${loaderContract.gbDecoder}; CNA decoder ${loaderContract.cnaDecoder}; state shard files ${(loaderContract.stateBytes / 1e6).toFixed(2)} MB in total; levels split into core + parts (read by readGeoShardRows, rows checked against geo_shards/index.json): ${loaderContract.splitLevels.join(', ') || 'none'}; non-standard files ${loaderContract.nonStandardFiles.length}; risks: ${loaderContract.risks.join(' | ') || 'none'}.`, '', `Series completeness (every period of an indicator has a cell for every race group; every non-number cell says why): ${JSON.stringify(result.completeness)}.`, '', '## Component wiring (static)', '');
for (const [k, v] of Object.entries(wiring)) md.push(`- ${k}: ${v ? 'yes' : 'NO'}`);
md.push('');
fs.writeFileSync(path.join(OUT, 'stat-coverage-harness-generated.md'), md.join('\n'));
process.stdout.write(`done in ${report.seconds}s -> ${OUT}\n`);
