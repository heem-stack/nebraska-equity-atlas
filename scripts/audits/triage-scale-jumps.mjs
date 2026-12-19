#!/usr/bin/env node
/**
 * For each indicator_id scale-jump-scan.mjs flagged, finds every extra
 * field present on its rows beyond the 10 "base" fields every file has,
 * and reports whether adding ALL of them to the key eliminates every
 * same-(geo/year/race/measure) collision in that file for that id --
 * i.e. whether the "jump" is explained by a real, present-but-unread
 * dimension (the wages_median.json pattern) vs a genuinely missing one
 * (the occupational_segregation.json pattern) vs something else (no
 * extra fields, no collision once measure is accounted for -- a
 * legitimate year-over-year change).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractWiring } from './extract-wiring.mjs';
import { ROW_LEVEL_EXCLUDES } from './row-level-excludes.mjs';
import { geoKey, geoTypeKey, raceKey } from './dup-lib.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');

const BASE_FIELDS = new Set(['indicator', 'indicator_id', 'year', 'raceth', 'raceth_label', 'geo_type', 'GEO_NAME', 'geo_code_long', 'measure', 'value', 'domain', 'source']);

const targets = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const wiring = extractWiring();

function liveRowsFor(fileUrl) {
  const entry = wiring.find((e) => e.url === fileUrl);
  if (!entry) return null;
  const full = path.join(PUBLIC_DIR, entry.url.replace(/^\//, ''));
  if (!fs.existsSync(full)) return null;
  const data = JSON.parse(fs.readFileSync(full, 'utf8'));
  const excludeSet = new Set(entry.excludeIndicatorIds);
  const rowLevel = ROW_LEVEL_EXCLUDES.get(entry.url);
  return data.filter((r) => !excludeSet.has(r.indicator_id ?? '') && !(rowLevel && rowLevel.excludeRow(r)));
}

const results = [];
for (const t of targets.summary) {
  const id = t.indicator_id;
  const fileUrl = t.file;
  const rows = liveRowsFor(fileUrl);
  if (!rows) {
    results.push({ id, fileUrl, status: 'FILE_NOT_LIVE' });
    continue;
  }
  const idRows = rows.filter((r) => r.indicator_id === id);
  const extraFields = new Set();
  for (const r of idRows) {
    for (const k of Object.keys(r)) {
      if (!BASE_FIELDS.has(k)) extraFields.add(k);
    }
  }
  // Check collisions with base key only (measure included)
  function countCollisions(fields) {
    const counts = new Map();
    for (const r of idRows) {
      const extra = [...fields].filter((f) => r[f] != null).map((f) => `${f}:${r[f]}`).join('|');
      const key = [geoTypeKey(r), geoKey(r), String(r.year), raceKey(r), r.measure ?? 'nomeasure', extra].join('||');
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    let collisions = 0;
    let maxGroup = 0;
    for (const c of counts.values()) {
      if (c > 1) collisions++;
      if (c > maxGroup) maxGroup = c;
    }
    return { distinctKeys: counts.size, collisions, maxGroup };
  }
  const withoutExtra = countCollisions([]);
  const withExtra = countCollisions(extraFields);
  results.push({
    id,
    fileUrl,
    rowCount: idRows.length,
    extraFields: [...extraFields],
    withoutExtra,
    withExtra,
    explained: withExtra.collisions === 0,
  });
}

fs.writeFileSync(process.argv[3] || 'triage-out.json', JSON.stringify(results, null, 2));
for (const r of results) {
  console.log(
    r.id, '|', (r.fileUrl || '').split('/').pop(),
    '| extra:', (r.extraFields || []).join(',') || '(none)',
    '| collisions w/o extra:', r.withoutExtra ? r.withoutExtra.collisions : '?',
    '| collisions w/ extra:', r.withExtra ? r.withExtra.collisions : '?',
    '| EXPLAINED:', r.explained,
  );
}
