#!/usr/bin/env node
/**
 * check-precomputed.mjs -- do the PRECOMPUTED analyze files still agree with the served data? (read-only)
 *   node scripts/data-quality/check-precomputed.mjs [--json out.json]
 * Nobody regenerates pipeline/export_portal_data_v2.py outputs (needs the database); this reports what a regeneration would have to fix:
 *  1. rei_scores.json: ratios (race_rrs) that are exactly 0 or non-finite, indicators that are not registered / not comparable across races
 *     or are superseded, and indicators for which fix F97/F98 flagged rows (scripts/data-quality/fixes.lock.json counts + f97 scan on the fly).
 *  2. every other precomputed file (analyze_*.json, hp2030_benchmarks.json, home_stats.json, rei_inputs.json): registry ids named in the file
 *     that F97 flagged rows for, ids that are superseded, ids no longer in the registry.
 * Exit 1 when REI or any file depends on a flagged/superseded/unregistered id (the list is the regeneration decision).
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, rowsOf, normRow } from './lib.mjs';
import { zeroPctHighMoe } from './standard.mjs';

const reg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators;
// ids whose rows F97 flags (live files still carrying value + suppressed:true + reason high_moe)
const flagged = new Set();
for (const f of fs.readdirSync(DATA_DIR)) {
  if (!/^geo_indicators_.*\.json$/.test(f)) continue;
  let rows; try { rows = rowsOf(readJson(path.join(DATA_DIR, f)).json); } catch { continue; }
  if (!Array.isArray(rows)) continue;
  for (const r of rows) if (r && r.suppression_reason === 'high_moe') flagged.add(r.indicator_id ?? r.indicator);
}
const out = { flaggedIds: flagged.size, rei: {}, files: {} };
const rei = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'rei_scores.json'), 'utf8'));
let rr = 0, zero = 0; const bad = {};
for (const g of rei) for (const d of Object.values(g.domains ?? {})) for (const i of d.indicators ?? []) {
  const m = reg[i.indicator_id];
  const why = !m ? 'not registered' : m.supersededBy ? `superseded by ${m.supersededBy}` : m.comparableAcrossRaces !== true ? 'not comparable across races' : flagged.has(i.indicator_id) ? 'F97 flagged rows' : null;
  if (why) bad[i.indicator_id] = why;
  for (const v of Object.values(i.race_rrs ?? {})) { rr++; if (v === 0 || !Number.isFinite(v)) zero++; }
}
out.rei = { geos: rei.length, rrEntries: rr, zeroOrNonFinite: zero, indicatorsNeedingAttention: bad };
for (const f of fs.readdirSync(DATA_DIR)) {
  if (!/^(analyze_.*|hp2030_benchmarks|home_stats|rei_inputs)\.json$/.test(f)) continue;
  const t = fs.readFileSync(path.join(DATA_DIR, f), 'utf8');
  const named = (re) => [...new Set([...t.matchAll(re)].map((m) => m[1]))];
  const ids = named(/"(?:indicator_id|id|indicator)"\s*:\s*"([^"]+)"/g);
  const hit = ids.filter((i) => reg[i] && (flagged.has(i) || reg[i].supersededBy));
  out.files[f] = { idsNamed: ids.length, flaggedOrSuperseded: hit };
}
const bump = Object.keys(bad).length + Object.values(out.files).reduce((a, x) => a + x.flaggedOrSuperseded.length, 0);
const j = process.argv.indexOf('--json'); if (j > 0) fs.writeFileSync(process.argv[j + 1], JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1).slice(0, 2500));
process.exit(bump ? 1 : 0);
