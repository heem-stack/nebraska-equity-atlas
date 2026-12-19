#!/usr/bin/env node
/**
 * Finds indicator_ids that are completely different strings (no shared
 * metricKey() prefix/suffix) but carry the SAME human-readable label --
 * the "Working Poor" / nea_working_poor_20221207 vs nea_economics_
 * working_poor pattern, which duplicate-scan-live.mjs's identity key
 * (keyed on the normalized metric, not the label) structurally cannot
 * catch, since it never compares ids that don't already look related.
 *
 * Output is a lead list for manual review, same as the main scanners --
 * two ids sharing a label can be a genuine duplicate (fix it) or two
 * distinct indicators that happen to be named the same by coincidence or
 * convention (leave it, note why). Not itself a verdict.
 *
 * Usage: node scripts/audits/label-collision-scan.mjs [--json out.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractWiring } from './extract-wiring.mjs';
import { ROW_LEVEL_EXCLUDES } from './row-level-excludes.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');

function normLabel(s) {
  return String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function main() {
  const wiring = extractWiring();
  const byLabel = new Map();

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
      if (excludeSet.has(id)) continue;
      if (rowLevel?.excludeRow(row)) continue;
      const label = row.indicator ?? row.indicator_label ?? '';
      if (!label) continue;
      const nl = normLabel(label);
      if (!byLabel.has(nl)) byLabel.set(nl, new Map());
      const idsMap = byLabel.get(nl);
      if (!idsMap.has(id)) idsMap.set(id, { files: new Set(), count: 0, displayLabel: label });
      const info = idsMap.get(id);
      info.files.add(entry.url);
      info.count++;
    }
  }

  const multiIdLabels = [];
  for (const [nl, idsMap] of byLabel) {
    if (idsMap.size >= 2) {
      multiIdLabels.push({
        label: nl,
        ids: [...idsMap.entries()].map(([id, info]) => ({ id, files: [...info.files], count: info.count, displayLabel: info.displayLabel })),
      });
    }
  }
  multiIdLabels.sort((a, b) => b.ids.length - a.ids.length);

  const out = { generated: new Date().toISOString(), distinctLabels: byLabel.size, labelsWithMultipleIds: multiIdLabels.length, multiIdLabels };
  const jsonArgIdx = process.argv.indexOf('--json');
  if (jsonArgIdx !== -1 && process.argv[jsonArgIdx + 1]) {
    fs.writeFileSync(process.argv[jsonArgIdx + 1], JSON.stringify(out, null, 2));
    console.log(`Wrote ${multiIdLabels.length} multi-id labels to ${process.argv[jsonArgIdx + 1]} (of ${byLabel.size} distinct labels)`);
  } else {
    console.log(JSON.stringify(out, null, 2));
  }
}

main();
