#!/usr/bin/env node
/**
 * Duplicate-fact scan restricted to the LIVE wired dataset: reads the real
 * ALL_DATA_FILES wiring out of components/results-client.tsx (via
 * extract-wiring.mjs), applies each entry's excludeIndicatorIds the same
 * way results-client.tsx does at render time, and only then clusters rows
 * by identity key.
 *
 * This answers "what does a user actually see duplicated right now" --
 * as opposed to duplicate-scan.mjs, which reports raw cross-file overlap
 * whether or not the overlapping file is even wired/excluded.
 *
 * Usage: node scripts/audits/duplicate-scan-live.mjs [--json out.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractWiring } from './extract-wiring.mjs';
import { identityKey, classifyCluster, sampleRow } from './dup-lib.mjs';
import { ROW_LEVEL_EXCLUDES } from './row-level-excludes.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');

function main() {
  const wiring = extractWiring();
  const groups = new Map();
  const fileStats = [];
  const wiringWarnings = [];

  for (const entry of wiring) {
    const full = path.join(PUBLIC_DIR, entry.url.replace(/^\//, ''));
    if (!fs.existsSync(full)) {
      fileStats.push({ file: entry.url, error: 'wired but missing on disk' });
      continue;
    }
    let data;
    try {
      data = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (e) {
      fileStats.push({ file: entry.url, error: `parse error: ${e.message}` });
      continue;
    }
    if (!Array.isArray(data)) {
      fileStats.push({ file: entry.url, error: 'wired entry is not an array' });
      continue;
    }
    const excludeSet = new Set(entry.excludeIndicatorIds);
    const rowLevel = ROW_LEVEL_EXCLUDES.get(entry.url);
    if (entry.hasExcludeRow && !rowLevel) {
      // results-client.tsx has an excludeRow this scanner doesn't know about yet -- without this
      // warning the scan would silently treat those rows as NOT excluded and over-report
      // duplicates for that file, the mirror having drifted out of sync unnoticed.
      wiringWarnings.push(`${entry.url} has excludeRow in results-client.tsx but no matching entry in row-level-excludes.mjs -- add one (this scan is now UNDER-excluding this file's rows).`);
    }
    let kept = 0;
    for (const row of data) {
      if (row == null || typeof row !== 'object') continue;
      if (excludeSet.has(row.indicator_id ?? '')) continue; // mirrors results-client.tsx's .filter(r => !entry.excludeIndicatorIds?.has(...))
      if (rowLevel?.excludeRow(row)) continue; // mirrors results-client.tsx's .filter(r => !entry.excludeRow?.(r))
      if (row.indicator_id == null && row.indicator == null) continue;
      kept++;
      const key = identityKey(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ file: entry.url, row });
    }
    fileStats.push({ file: entry.url, rowsKept: kept, excluded: entry.excludeIndicatorIds.length });
  }

  if (wiringWarnings.length) {
    for (const w of wiringWarnings) console.error(`WARNING: ${w}`);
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
    wiredFiles: wiring.length,
    fileStats,
    totalIdentityKeys: groups.size,
    liveCrossFileClusters: classified.length,
    summaryByBucket: summary,
    clusters: classified,
  };

  const jsonArgIdx = process.argv.indexOf('--json');
  if (jsonArgIdx !== -1 && process.argv[jsonArgIdx + 1]) {
    fs.writeFileSync(process.argv[jsonArgIdx + 1], JSON.stringify(out, null, 2));
    console.log(`Wrote ${classified.length} live clusters to ${process.argv[jsonArgIdx + 1]}`);
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(JSON.stringify({ ...out, clusters: `${classified.length} clusters -- use --json to dump` }, null, 2));
  }
}

main();
