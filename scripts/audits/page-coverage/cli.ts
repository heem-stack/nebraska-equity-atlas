/**
 * CLI of the page-coverage harness. Run through run.mjs:
 *   node scripts/audits/page-coverage/run.mjs [--per-level N] [--out DIR] [--check] [--update-baseline]
 * Exhaustive by default (all 2,038 shards, ~2-3 min). --per-level N samples N shards per level (seeded, anchors always in): CI mode.
 * --check compares the metrics with scripts/audits/page-coverage/baseline.json and exits 1 on any regression.
 * --update-baseline records the current metrics as the new floor (only when coverage improved; the gate test refuses to lower it).
 * Writes page-coverage-gaps.csv, page-coverage-summary.json and page-coverage-generated.md to --out.
 */
import fs from 'fs';
import path from 'path';
import { openData, runAll, gapKey, GATED, DEFAULT_CACHE_DIR, type Gap, type Level } from './harness';

function arg(name: string, def?: string): string | undefined { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def; }
const OUT = arg('out', path.join(process.env.APPDATA ?? '.', 'Claude', 'side-session-notes', 'local_777af78e-3253-4c02-b056-6f412ff4e574', 'fix-reports'))!;
const perLevel = arg('per-level') ? Number(arg('per-level')) : undefined;
const LOCK = path.join(OUT, 'heavy.lock'); // machine-efficiency-protocol Rule 1: one heavy job at a time
let lockHeld = false;
function sleepSync(ms: number): void { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
/** taken lazily, only when the cache misses enough shards that this run really is heavy (a fully cached run never takes it) */
function acquireHeavyLock(): void {
  if (lockHeld || process.argv.includes('--no-lock')) return;
  for (let waited = 0; ; waited += 30) {
    try { fs.mkdirSync(LOCK); break; } catch {
      try { // stale lock: owner.txt older than 3 hours and its pid gone
        const ow = path.join(LOCK, 'owner.txt'); const age = Date.now() - fs.statSync(ow).mtimeMs; const pid = Number(/pid (\d+)/.exec(fs.readFileSync(ow, 'utf8'))?.[1]);
        let alive = true; try { process.kill(pid, 0); } catch { alive = false; }
        if (age > 3 * 3600_000 && !alive) { console.error(`page-coverage: removing stale heavy.lock (${fs.readFileSync(ow, 'utf8').trim()})`); fs.rmSync(LOCK, { recursive: true, force: true }); continue; }
      } catch { /* lock without owner.txt yet: wait */ }
      if (waited % 300 === 0) console.error(`page-coverage: waiting for heavy.lock (${waited}s)`);
      sleepSync(30_000);
    }
  }
  lockHeld = true; fs.writeFileSync(path.join(LOCK, 'owner.txt'), `topic-page-coverage | node scripts/audits/page-coverage/run.mjs ${process.argv.slice(2).join(' ')} | pid ${process.pid} | ${new Date().toISOString()}\n`);
  process.on('exit', () => { try { fs.rmSync(LOCK, { recursive: true, force: true }); } catch { /* ignore */ } });
}
const BASE = path.join(process.cwd(), 'scripts', 'audits', 'page-coverage', 'baseline.json');
const t0 = Date.now();
const data = openData(process.cwd());
const anchors = [
  { level: 'state' as Level, id: '31' }, { level: 'county' as Level, id: '31055' }, { level: 'county' as Level, id: '31109' }, { level: 'county' as Level, id: '31005' },
  { level: 'place' as Level, id: 'city_omaha' }, { level: 'place' as Level, id: 'city_lincoln' }, { level: 'zcta' as Level, id: '68104' },
];
const noCache = process.argv.includes('--no-cache'); const cacheDir = arg('cache-dir', DEFAULT_CACHE_DIR);
const res = runAll(data, { perLevel, anchors, maxSeoPages: perLevel ? 60 : undefined }, (l, i, n) => { if (i % 200 === 0) process.stderr.write(`[${l} ${i}/${n}] ${((Date.now() - t0) / 1000).toFixed(0)}s\n`); },
  { dir: cacheDir, verify: noCache || process.argv.includes('--verify-cache'), onHeavy: acquireHeavyLock, heavyAfter: 150 });
const peakRssMB = Math.round((process.resourceUsage().maxRSS ?? 0) / 1024);
console.error(`stage timings (peak RSS ${peakRssMB} MB, total ${((Date.now() - t0) / 1000).toFixed(1)} s):\n` + res.timings.map((x) => `  ${String(x.ms).padStart(7)} ms  rss ${String(x.rssMB).padStart(5)} MB  ${x.stage}`).join('\n'));

const q = (s: unknown) => `"${String(s ?? '').replace(/"/g, '""')}"`;
const cols: Array<keyof Gap> = ['page_type', 'page', 'geography_level', 'geography_id', 'domain', 'indicator', 'race', 'year', 'exists_in_data', 'shown_on_page', 'reason', 'klass', 'owner'];
const csv = [cols.map((c) => (c === 'klass' ? 'class' : c)).join(','), ...res.gaps.map((g) => cols.map((c) => q(g[c])).join(','))].join('\n');
fs.mkdirSync(OUT, { recursive: true });
const tag = perLevel ? `-sample${perLevel}` : '';
fs.writeFileSync(path.join(OUT, `page-coverage-gaps${tag}.csv`), csv + '\n');

const ycols = ['indicator', 'domain', 'level', 'race', 'first', 'last', 'present', 'expected', 'missing', 'suppressedOnly', 'reaches2010', 'reason', 'pages'] as const;
const sampled = !!perLevel;
if (!sampled) fs.writeFileSync(path.join(OUT, 'page-coverage-year-depth.csv'), [ycols.join(','), ...res.yearRows.map((r) => ycols.map((c) => q((r as unknown as Record<string, unknown>)[c])).join(','))].join('\n') + '\n');
// summary by page type
const byType: Record<string, { gaps: number; byClass: Record<string, number> }> = {};
for (const g of res.gaps) { const b = (byType[g.page_type] ??= { gaps: 0, byClass: {} }); b.gaps++; b.byClass[g.klass] = (b.byClass[g.klass] ?? 0) + 1; }
const metrics = Object.fromEntries(res.metrics.map((m) => [m.key, { value: m.value, of: m.of ?? null, pct: m.of ? Math.round((m.value / m.of) * 10000) / 100 : null, higherIsBetter: m.higherIsBetter }]));
const summary = { timings: res.timings, peakRssMB, cache: res.scan.stats, generatedAt: new Date().toISOString(), mode: perLevel ? `sample:${perLevel}/level` : 'exhaustive', seconds: Math.round((Date.now() - t0) / 1000), geosScanned: res.scan.geosScanned, byType, metrics, facts: res.facts };
fs.writeFileSync(path.join(OUT, `page-coverage-summary${tag}.json`), JSON.stringify(summary, null, 1));

const lines: string[] = [`# page-coverage generated summary (${summary.mode}, ${summary.generatedAt})`, '', '| metric | value | of | percent |', '|---|---:|---:|---:|'];
for (const [k, m] of Object.entries(metrics)) lines.push(`| ${k} | ${m.value} | ${m.of ?? ''} | ${m.pct ?? ''} |`);
lines.push('', '## gaps by page type and class', '', '| page type | gaps | by class |', '|---|---:|---|');
for (const [k, b] of Object.entries(byType)) lines.push(`| ${k} | ${b.gaps} | ${Object.entries(b.byClass).map(([c, n]) => `${c} ${n}`).join(', ')} |`);
fs.writeFileSync(path.join(OUT, `page-coverage-generated${tag}.md`), lines.join('\n') + '\n');

/** condition of the main session for --reset-metrics: save the old baseline and write old vs new for EVERY metric; a lower-is-better metric that rose is flagged.
 *  --reset-preview writes the same table (as page-coverage-baseline-reset-preview.md) from any run, sampled or not, without touching baseline.json. */
function writeResetTable(prevMetrics: Record<string, { value: number; higherIsBetter: boolean }>, final: boolean): void {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (final) {
    fs.copyFileSync(BASE, path.join(path.dirname(BASE), `baseline.before-reset-${stamp}.json`));
    fs.copyFileSync(BASE, path.join(OUT, `page-coverage-baseline-before-reset-${stamp}.json`));
  }
  const L = [`# page-coverage baseline reset${final ? '' : ' (PREVIEW, baseline untouched)'}: old vs new`, '', `Reason: ${arg('reset-reason', 'scan changed')}. Run ${summary.generatedAt} (${summary.mode}).${final ? ` Old file saved as baseline.before-reset-${stamp}.json.` : ''}`, '',
    'Flag rules: for a lower-is-better metric (missing year cells, back-fill gaps, non-canonical keys) a rise is REVIEW when it is more than 10 percent and more than 5 units; the state-undercount fix can raise them (more state years lengthen the cross-level expected years), but a rise of that size could also hide a real regression, so every REVIEW row needs an owner decision. A fall of a higher-is-better metric is REGRESSION.', '',
    '| metric | old | new | change | direction | flag |', '|---|---:|---:|---:|---|---|'];
  let review = 0, regress = 0;
  for (const k of [...new Set([...Object.keys(prevMetrics), ...Object.keys(metrics)])].sort()) {
    const o = prevMetrics?.[k]?.value as number | undefined; const n = metrics[k]?.value as number | undefined; const hib = (metrics[k]?.higherIsBetter ?? prevMetrics?.[k]?.higherIsBetter) as boolean;
    let flag = ''; if (o == null) flag = 'new'; else if (n == null) flag = 'dropped'; else if (!hib && n > o && n - o > 5 && (n - o) / Math.max(o, 1) > 0.1) { flag = 'REVIEW (lower-is-better rose)'; review++; } else if (hib && n < o) { flag = 'REGRESSION'; regress++; } else if (n !== o) flag = hib ? 'improved' : (n < o ? 'improved' : 'small rise');
    L.push(`| ${k} | ${o ?? ''} | ${n ?? ''} | ${o != null && n != null ? (n - o > 0 ? '+' : '') + (n - o) : ''} | ${hib ? 'higher is better' : 'lower is better'} | ${flag} |`);
  }
  L.push('', `REVIEW rows: ${review}; REGRESSION rows: ${regress}. Sampled runs compare sample-dependent metrics against the exhaustive floors, so only an exhaustive run is meaningful for the final table.`);
  fs.writeFileSync(path.join(OUT, final ? 'page-coverage-baseline-reset.md' : 'page-coverage-baseline-reset-preview.md'), L.join('\n') + '\n');
  console.error(`baseline reset table written (REVIEW ${review}, REGRESSION ${regress})`);
}
if (process.argv.includes('--reset-preview') && fs.existsSync(BASE)) writeResetTable(JSON.parse(fs.readFileSync(BASE, 'utf8')).metrics, false);

if (process.argv.includes('--update-baseline') && !perLevel) {
  const prev = fs.existsSync(BASE) ? JSON.parse(fs.readFileSync(BASE, 'utf8')) : { metrics: {} };
  // --reset-metrics: replace EVERY recorded floor with this run (use only after the scan itself changed, e.g. the split-shard fix; the reason is stored)
  const reset = process.argv.includes('--reset-metrics');
  const next: Record<string, { value: number; of: number | null; higherIsBetter: boolean }> = reset ? {} : { ...prev.metrics };
  if (reset) writeResetTable(prev.metrics ?? {}, true);
  for (const [k, m] of Object.entries(metrics)) {
    const p = next[k];
    if (!p || (m.higherIsBetter ? m.value > p.value : m.value < p.value)) next[k] = { value: m.value, of: m.of, higherIsBetter: m.higherIsBetter };
  }
  const cur = res.gaps.filter((g) => GATED.has(g.klass)).map(gapKey);
  const prevKnown: string[] | undefined = prev.knownGaps;
  const accept = process.argv.includes('--accept-gaps');
  const knownGaps = !prevKnown || accept ? [...new Set(cur)].sort() : prevKnown.filter((k) => cur.includes(k)); // without --accept-gaps the known list can only shrink
  const added = cur.filter((k) => prevKnown && !prevKnown.includes(k));
  // --accept-reason TEXT: why the gaps accepted by THIS run are known (stored per gap key in knownGapNotes; earlier notes are kept, a note whose gap is gone is dropped)
  const notes: Record<string, string> = Object.fromEntries(Object.entries((prev.knownGapNotes ?? {}) as Record<string, string>).filter(([k]) => knownGaps.includes(k)));
  if (accept) for (const k of cur.filter((x) => prevKnown && !prevKnown.includes(x))) notes[k] = arg('accept-reason') ?? 'accepted without a stated reason'; // arg() is string | undefined: the fallback must be applied here, not as arg's default
  if (added.length && !accept) console.error(`NEW gated gaps not recorded (pass --accept-gaps to record them): ${added.length}\n  ${added.slice(0, 10).join('\n  ')}`);
  fs.writeFileSync(BASE, JSON.stringify({ knownGaps, note: 'recorded floor: the gate fails when a metric drops below (or, for lower-is-better, rises above) these values. Raise only via run.mjs --update-baseline after a full exhaustive run.', recordedAt: summary.generatedAt, ...(reset ? { metricsResetReason: arg('reset-reason', 'scan changed') } : prev.metricsResetReason ? { metricsResetReason: prev.metricsResetReason } : {}), ...(Object.keys(notes).length ? { knownGapNotes: notes } : {}), metrics: next }, null, 1));
}
let failed = 0;
if (process.argv.includes('--check')) {
  const baseDoc = JSON.parse(fs.readFileSync(BASE, 'utf8'));
  const base = baseDoc.metrics as Record<string, { value: number; higherIsBetter: boolean }>;
  if (!perLevel) for (const g of res.gaps) if (GATED.has(g.klass) && !(baseDoc.knownGaps ?? []).includes(gapKey(g))) { console.error(`NEW GAP ${g.klass} ${g.page_type} ${g.page} ${g.indicator}: ${g.reason}`); failed++; }
  for (const [k, b] of Object.entries(base)) {
    const m = metrics[k]; if (!m) { console.error(`MISSING metric ${k}`); failed++; continue; }
    if (perLevel && !/^(sitemap|analyze|search|race|downloads|seo_geo\.counties)/.test(k)) continue; // sampled runs only gate sample-independent metrics
    if (b.higherIsBetter ? m.value < b.value : m.value > b.value) { console.error(`REGRESSION ${k}: ${m.value} vs recorded ${b.value}`); failed++; }
  }
}
console.log(JSON.stringify({ mode: summary.mode, seconds: summary.seconds, gaps: res.gaps.length, byType: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, v.gaps])), failed }, null, 1));
process.exitCode = failed ? 1 : 0;
