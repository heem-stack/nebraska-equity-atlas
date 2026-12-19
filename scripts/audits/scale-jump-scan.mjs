#!/usr/bin/env node
/**
 * For each (indicator_id, geo, race, measure) series across years, flags a
 * suspiciously large year-over-year jump (ratio > 20x or < 1/20, both
 * values non-trivial) -- a signature of two different units/scales mixed
 * into what should be one comparable time series (confirmed pattern this
 * audit already found: DEM002 ratio-vs-percent-change, canonical_city_
 * rows.json's fraction-vs-percent). Built to answer "would grouping by
 * indicator_id alone produce a misleading single trend line."
 *
 * Output is a lead list, not a verdict -- a real jump (a program starting,
 * a policy change, COVID) looks the same as a unit-mixing bug from the
 * numbers alone; each hit needs a look at the actual two values.
 *
 * Usage: node scripts/audits/scale-jump-scan.mjs [--json out.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractWiring } from './extract-wiring.mjs';
import { ROW_LEVEL_EXCLUDES } from './row-level-excludes.mjs';
import { geoKey, geoTypeKey, raceKey, metricKey, num } from './dup-lib.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');

function main() {
  const wiring = extractWiring();
  const series = new Map(); // seriesKey -> [{year, value, file, measure, indicator_id}]

  for (const entry of wiring) {
    const full = path.join(PUBLIC_DIR, entry.url.replace(/^\//, ''));
    if (!fs.existsSync(full)) continue;
    let data;
    try {
      data = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch {
      continue;
    }
    if (!Array.isArray(data)) continue;
    const excludeSet = new Set(entry.excludeIndicatorIds);
    const rowLevel = ROW_LEVEL_EXCLUDES.get(entry.url);
    for (const row of data) {
      if (row == null || typeof row !== 'object') continue;
      const id = row.indicator_id ?? '';
      if (!id || excludeSet.has(id)) continue;
      if (rowLevel?.excludeRow(row)) continue;
      const v = num(row.value);
      if (v === null) continue;
      const year = parseInt(String(row.year).slice(0, 4), 10);
      if (!Number.isFinite(year)) continue;
      // Group by the SAME metric a "group by indicator_id" redesign would use, not metricKey --
      // the whole point is to test indicator_id itself as the key.
      const sk = [id, geoTypeKey(row), geoKey(row), raceKey(row), row.measure ?? 'nomeasure'].join('||');
      if (!series.has(sk)) series.set(sk, []);
      series.get(sk).push({ year, value: v, file: entry.url, indicator_id: id });
    }
  }

  const hits = [];
  for (const [sk, points] of series) {
    if (points.length < 2) continue;
    const byYear = points.sort((a, b) => a.year - b.year);
    for (let i = 1; i < byYear.length; i++) {
      const a = byYear[i - 1];
      const b = byYear[i];
      if (a.value === 0 || b.value === 0) continue;
      const ratio = Math.abs(b.value / a.value);
      if (ratio > 20 || ratio < 1 / 20) {
        hits.push({ seriesKey: sk, indicator_id: a.indicator_id, file: a.file, from: { year: a.year, value: a.value }, to: { year: b.year, value: b.value }, ratio: Number(ratio.toFixed(2)) });
      }
    }
  }

  // Group hits by indicator_id so one indicator's many geo/race series don't drown the list.
  const byIndicator = new Map();
  for (const h of hits) {
    if (!byIndicator.has(h.indicator_id)) byIndicator.set(h.indicator_id, []);
    byIndicator.get(h.indicator_id).push(h);
  }
  const summary = [...byIndicator.entries()].map(([id, hs]) => ({ indicator_id: id, file: hs[0].file, hitCount: hs.length, sample: hs.slice(0, 3) }));
  summary.sort((a, b) => b.hitCount - a.hitCount);

  const out = { generated: new Date().toISOString(), totalSeries: series.size, totalHits: hits.length, indicatorsAffected: summary.length, summary };
  const jsonArgIdx = process.argv.indexOf('--json');
  if (jsonArgIdx !== -1 && process.argv[jsonArgIdx + 1]) {
    fs.writeFileSync(process.argv[jsonArgIdx + 1], JSON.stringify(out, null, 2));
    console.log(`Wrote ${summary.length} affected indicator_ids (${hits.length} jump-hits) to ${process.argv[jsonArgIdx + 1]}`);
  } else {
    console.log(JSON.stringify(out, null, 2));
  }
}

main();
