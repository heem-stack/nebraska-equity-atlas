#!/usr/bin/env node
/**
 * Duplicate-data gate. Run via `npm run check-duplicates`, and as part of
 * `npm run build` (see package.json) so it runs on every local build AND
 * every Cloudflare Pages deploy build, not just when someone remembers to
 * run it by hand.
 *
 * What it does: recomputes the exact same live, post-exclusion row set
 * results-client.tsx renders (via duplicate-scan-live.mjs's machinery) and
 * fails the build if it finds a cross-file identity-key cluster that is
 * NOT already in KNOWN_CONFLICTS below.
 *
 * What "fixing" a failure looks like:
 *   1. Run `node scripts/audits/duplicate-scan-live.mjs --json /tmp/out.json`
 *      and find the new cluster(s) in its `clusters` array.
 *   2. Root-cause it (see docs/data-duplicate-protocol.md): is it the same
 *      real-world fact re-exported into two files (TRUE DUPLICATE -- add
 *      an excludeIndicatorIds entry in components/results-client.tsx's
 *      ALL_DATA_FILES to the non-canonical file, same pattern as every
 *      existing entry there), two genuinely different measurements that
 *      collide on a naive key (FALSE POSITIVE -- no code change, just add
 *      it to KNOWN_CONFLICTS below with a one-line reason so the check
 *      stops re-flagging it), or a real disagreement needing a source
 *      check you can't do from the JSON alone (CONFLICT -- add it to
 *      KNOWN_CONFLICTS with both values/sources noted, and open a ticket
 *      for whoever owns that data source).
 *   3. Never "fix" a failure by widening a tolerance or deleting rows
 *      without doing one of the three things above -- that's how the
 *      pre-2026-12-18 duplicates in this codebase went unnoticed for
 *      months.
 *
 * This is intentionally NOT trying to be a general data-quality engine.
 * It has one job: stop a NEW duplicate-rendering bug from shipping
 * silently, the way nea_neighborhood_poverty_20230105, DEM001-005, and the
 * geo_indicators_criminal_justice.json / geo_indicators_workforce.json
 * cases all did before this audit found them by hand.
 */
import { extractWiring } from './extract-wiring.mjs';
import { identityKey, classifyCluster, sampleRow } from './dup-lib.mjs';
import { ROW_LEVEL_EXCLUDES } from './row-level-excludes.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');

/**
 * Known, already-investigated cross-file overlaps that are NOT fixed by
 * excluding one side, because doing so would also discard each file's own
 * unique rows (the overlap is partial, not a full-file or full-id subset --
 * see this audit's report for the row counts). Keyed by a short label for
 * humans; `files` + `idsLike` narrow which clusters this covers so an
 * unrelated new duplicate between the same two files still fails the gate.
 * Review this list whenever one of these files changes meaningfully.
 */
const KNOWN_CONFLICTS = [
  {
    label:
      'health.json / health_r1_allrace.json / health_chronic_allrace.json / health_insurance_allrace.json -- several already-investigated overlaps between these 4 files ' +
      '(health_chronic_allrace vs health_r1_allrace: 457-row partial overlap across many id-spelling variants, both carry thousands of unique non-overlapping rows under the same ids; ' +
      'health.json vs health_r1_allrace: NOT just "a disagreement" -- health_r1_allrace.json\'s own single-year time series for health.diabetes and health.poor_mental_health (same state/race cell, year to year) shows a clean BIMODAL pattern, e.g. White diabetes: 2023=10.6%, 2022=10.6%, 2021=9.2% (plausible) vs 2024=87.52%, 2020=88%, 2017=87.8%, 2025=85.54% (implausible as a diabetes rate, but suspiciously consistent with EACH OTHER) -- too systematic to be random sampling noise; strongly suggests the pipeline mapped the wrong BRFSS source variable/question code onto this indicator_id for certain survey years specifically, not a one-off error. Needs the actual BRFSS variable-code mapping checked per year, which this audit cannot do from the JSON alone; flagged for pipeline-audit with this specific hypothesis, not a vague "pipeline error"; ' +
      'health_chronic_allrace vs health_insurance_allrace: uninsured_rate 99-row partial overlap, health_insurance_allrace has 6,299 total rows, and health_chronic_allrace has unique 2011-2014 years health_insurance_allrace lacks entirely -- excluding either side would discard real unique rows)',
    files: [
      '/data/geo_indicators_health.json',
      '/data/geo_indicators_health_r1_allrace.json',
      '/data/geo_indicators_health_chronic_allrace.json',
      '/data/geo_indicators_health_insurance_allrace.json',
      '/data/geo_indicators_fold_health.json', // Release 2: the rows of health.json etc. moved here unchanged; the same 4-file overlap, not a new one
    ],
    maxClusters: 600, // 2026-12-18 audit found ~580 across every variant of these 4 files' overlaps combined; headroom for minor data refreshes
  },
  {
    label: 'demographics_part1 vs part2 (112-row overlap at the file split boundary; nea_demographics_enrollment_2025 also has thousands of legitimate non-overlapping rows in each file)',
    files: ['/data/geo_indicators_demographics_part1.json', '/data/geo_indicators_demographics_part2.json'],
    maxClusters: 150,
  },
];

// A cluster is "known" when every file it touches is within one single
// known-conflict's file set (the cluster need not touch ALL of that set --
// e.g. a 2-file cluster between health.json and health_r1_allrace.json is
// still covered by the 4-file health group above).
function matchesKnown(cluster) {
  return KNOWN_CONFLICTS.find((k) => cluster.distinctFiles.every((f) => k.files.includes(f)));
}

/**
 * STREAMING implementation (2026-12-20, data-integrity): the previous version kept EVERY live row object in one Map, so heap grew with every
 * wave (4 GB at 5.8M rows, 12 GB at 12.7M). Now:
 *   pass 1: one file at a time; each row's identity key is reduced to a 96-bit digest and the Map stores only digest -> first file index
 *           (a second DISTINCT file for the same digest marks it as a duplicate-key candidate; the row itself is dropped immediately);
 *   pass 2: re-read the files and keep only the rows whose digest is a candidate (a few thousand) to build the clusters exactly as before.
 * Same clusters, same KNOWN_CONFLICTS logic and output; memory is bounded by the largest single file plus ~100 bytes per distinct key.
 */
import crypto from 'node:crypto';
const digest = (key) => crypto.createHash('sha1').update(key).digest('base64').slice(0, 16); // 96 bits

function* liveRows(wiring, state) {
  for (const entry of wiring) {
    const full = path.join(PUBLIC_DIR, entry.url.replace(/^\//, ''));
    if (!fs.existsSync(full)) continue; // reported separately by other tooling; not this gate's job
    let data;
    try { data = JSON.parse(fs.readFileSync(full, 'utf8')); } catch { continue; }
    if (!Array.isArray(data)) continue;
    const excludeSet = new Set(entry.excludeIndicatorIds);
    const rowLevel = ROW_LEVEL_EXCLUDES.get(entry.url);
    if (entry.hasExcludeRow && !rowLevel && state && !state.reported.has(entry.url)) {
      state.reported.add(entry.url);
      console.error(`FAIL: ${entry.url} has excludeRow in results-client.tsx with no matching entry in scripts/audits/row-level-excludes.mjs -- add one (copy the predicate verbatim) before this gate can be trusted for that file.`);
      state.drift = true;
    }
    for (const row of data) {
      if (row == null || typeof row !== 'object') continue;
      if (excludeSet.has(row.indicator_id ?? '')) continue;
      if (rowLevel?.excludeRow(row)) continue;
      if (row.indicator_id == null && row.indicator == null) continue;
      yield { file: entry.url, row };
    }
  }
}

function main() {
  const wiring = extractWiring();
  const state = { drift: false, reported: new Set() };

  // pass 1: digest -> first file index; -1 once a second distinct file is seen
  const fileIdx = new Map(wiring.map((w, i) => [w.url, i]));
  // a JS Map holds at most 2^24 entries and the served set passed 17M rows: sharded by the digest (number or string)
  class ShardedMap { constructor(n = 32) { this.n = n; this.m = Array.from({ length: n }, () => new Map()); } sh(k) { if (typeof k === 'number') return this.m[Math.abs(k) % this.n]; let h = 0; for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0; return this.m[Math.abs(h) % this.n]; } get(k) { return this.sh(k).get(k); } set(k, v) { this.sh(k).set(k, v); return this; } clear() { for (const m of this.m) m.clear(); } }
  const seen = new ShardedMap();
  const candidates = new Set();
  for (const { file, row } of liveRows(wiring, state)) {
    const d = digest(identityKey(row));
    const fi = fileIdx.get(file);
    const prev = seen.get(d);
    if (prev === undefined) seen.set(d, fi);
    else if (prev !== fi && prev !== -1) { seen.set(d, -1); candidates.add(d); }
  }
  seen.clear();

  // pass 2: only the candidate keys keep their rows
  const groups = new Map();
  if (candidates.size) {
    for (const { file, row } of liveRows(wiring, null)) {
      const key = identityKey(row);
      if (!candidates.has(digest(key))) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ file, row });
    }
  }
  let driftFailure = state.drift;

  const clusters = [];
  for (const [key, entries] of groups) {
    const distinctFiles = [...new Set(entries.map((e) => e.file))];
    if (distinctFiles.length < 2) continue;
    clusters.push({ key, entries, distinctFiles });
  }

  const byKnown = new Map();
  const unexplained = [];
  for (const c of clusters) {
    const known = matchesKnown(c);
    if (known) {
      byKnown.set(known.label, (byKnown.get(known.label) ?? 0) + 1);
    } else {
      const { bucket } = classifyCluster(c.entries);
      unexplained.push({ ...c, bucket });
    }
  }

  let failed = driftFailure;
  for (const known of KNOWN_CONFLICTS) {
    const count = byKnown.get(known.label) ?? 0;
    if (count > known.maxClusters) {
      failed = true;
      console.error(`FAIL: known conflict "${known.label}" grew from its documented baseline to ${count} clusters (max allowed ${known.maxClusters}).`);
      console.error('  This means the overlap between these files got bigger, not just unchanged -- re-investigate before raising the limit.');
    }
  }

  if (unexplained.length > 0) {
    failed = true;
    console.error(`FAIL: ${unexplained.length} NEW cross-file duplicate-fact cluster(s) found that are not in KNOWN_CONFLICTS.`);
    console.error('See scripts/audits/check-duplicate-data.mjs for what to do next. First 5:');
    for (const c of unexplained.slice(0, 5)) {
      console.error(`  [${c.bucket}] files: ${c.distinctFiles.join(', ')}`);
      console.error(`    sample: ${JSON.stringify(c.entries.slice(0, 2).map((e) => sampleRow(e.file, e.row)))}`);
    }
  }

  if (unexplained.length > 0) {
    // one line per (indicator ids, files) pair, so a wave of clusters is readable at a glance
    const pairs = new Map();
    for (const c of unexplained) {
      const k = `${[...new Set(c.entries.map((e) => e.row.indicator_id))].sort().join(' ~ ')}  [${c.distinctFiles.map((f) => f.replace('/data/', '')).join(' + ')}]  ${c.bucket}`;
      pairs.set(k, (pairs.get(k) ?? 0) + 1);
    }
    console.error(`  by indicator pair (${pairs.size}):`);
    for (const [k, n] of [...pairs].slice(0, 40)) console.error(`    ${n} x ${k}`);
  }

  if (failed) {
    process.exit(1);
  } else {
    console.log(`OK: no new duplicate-fact clusters (${clusters.length} total clusters, all within documented KNOWN_CONFLICTS baselines).`);
  }
}

main();
