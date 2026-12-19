#!/usr/bin/env node
/**
 * Cross-file duplicate-fact scanner for public/data/*.json.
 *
 * Builds an identity key per row — (normalized metric, geography, year,
 * race group, measure) — and reports every case where 2+ DISTINCT files
 * claim the same fact, REGARDLESS of whether either file is actually wired
 * into the live site (see duplicate-scan-live.mjs for that narrower,
 * user-facing view). Does not fix anything.
 *
 * Usage: node scripts/audits/duplicate-scan.mjs [--json out.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { identityKey, classifyCluster, sampleRow } from './dup-lib.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(REPO_ROOT, 'public', 'data');

// Files whose top-level shape is not an array of indicator rows at all
// (config/metadata/crosswalks/supplemental), confirmed by inspection --
// skip them rather than mis-flag their shape as a "0 rows" problem.
const NON_INDICATOR_FILES = new Set([
  'analyze_geo_options.json',
  'analyze_indicator_options.json',
  'analyze_tools_config.json',
  'analyze_tools_data.json',
  'domains_meta.json',
  'downloads_meta.json',
  'geo_crosswalk.json',
  'geo_qct_crosswalk.json',
  'geo_summary.json',
  'hp2030_benchmarks.json',
  'rei_scores.json',
  'equity_gap_by_zcta.json',
  'home_stats.json',
  'race_coverage.json',
  'analyze_supplemental_data.json',
]);

function loadRows(file) {
  const raw = fs.readFileSync(file, 'utf8');
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return { error: `JSON parse error: ${e.message}` };
  }
  if (Array.isArray(data)) return { rows: data };
  for (const key of ['rows', 'data', 'indicators', 'bills']) {
    if (Array.isArray(data?.[key])) return { rows: data[key] };
  }
  return { rows: [], notArray: true };
}

function main() {
  const files = fs
    .readdirSync(DATA_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();

  const groups = new Map();
  const fileStats = [];
  const skipped = [];

  for (const file of files) {
    if (NON_INDICATOR_FILES.has(file)) {
      skipped.push(file);
      continue;
    }
    const full = path.join(DATA_DIR, file);
    const { rows, error, notArray } = loadRows(full);
    if (error) {
      fileStats.push({ file, error });
      continue;
    }
    if (notArray) {
      skipped.push(file + ' (not an array — not scanned, verify manually)');
      continue;
    }
    fileStats.push({ file, rowCount: rows.length });
    for (const row of rows) {
      if (row == null || typeof row !== 'object') continue;
      if (row.indicator_id == null && row.indicator == null) continue;
      const key = identityKey(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ file, row });
    }
  }

  const clusters = [];
  for (const [key, entries] of groups) {
    const distinctFiles = new Set(entries.map((e) => e.file));
    if (distinctFiles.size < 2) continue;
    clusters.push({ key, entries });
  }

  const classified = clusters.map(({ key, entries }) => {
    const { bucket, distinctRawIds, maxAbsDiff, maxRelDiff } = classifyCluster(entries);
    return {
      key,
      bucket,
      distinctFiles: [...new Set(entries.map((e) => e.file))],
      distinctRawIds,
      maxAbsDiff: Number(maxAbsDiff.toFixed(6)),
      maxRelDiffPct: Number((maxRelDiff * 100).toFixed(3)),
      sample: entries.map((e) => sampleRow(e.file, e.row)),
    };
  });

  classified.sort((a, b) => a.bucket.localeCompare(b.bucket) || b.distinctFiles.length - a.distinctFiles.length);

  const summary = classified.reduce((acc, c) => {
    acc[c.bucket] = (acc[c.bucket] || 0) + 1;
    return acc;
  }, {});

  const out = {
    generated: new Date().toISOString(),
    filesScanned: fileStats.length,
    filesSkipped: skipped,
    totalIdentityKeys: groups.size,
    crossFileClusters: classified.length,
    summaryByBucket: summary,
    clusters: classified,
  };

  const jsonArgIdx = process.argv.indexOf('--json');
  if (jsonArgIdx !== -1 && process.argv[jsonArgIdx + 1]) {
    fs.writeFileSync(process.argv[jsonArgIdx + 1], JSON.stringify(out, null, 2));
    console.log(`Wrote ${classified.length} clusters to ${process.argv[jsonArgIdx + 1]}`);
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(JSON.stringify({ ...out, clusters: `${classified.length} clusters -- use --json to dump` }, null, 2));
  }
}

main();
