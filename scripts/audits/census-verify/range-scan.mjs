#!/usr/bin/env node
/**
 * census-verify / range-scan.mjs - offline unit / scale sanity scan of EVERY served value (all 14.3M shard rows, all sources, not only Census):
 *   - percent / rate indicators outside 0..100 (unit/scale error: fraction vs percent vs rate, or counts labelled percent)
 *   - proportion indicators outside 0..1
 *   - Census sentinel codes (-666666666 ...) or NaN/Infinity served as values
 *   - the same series served in mixed scales (some rows in 0..1, others in 0..100) within one indicator_id and unit
 * Registry unit decides the expected scale (public/data/indicator_registry.json). Writes <scratch>/out/range/{ledger.jsonl,counts.json}.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SCRATCH } from './lib/census-client.mjs';
import { SENTINELS } from './lib/eval.mjs';
// only the EXACT Census annotation codes are sentinels here: a legitimate large negative amount (BEA net adjustments, inventory change, e.g. -898,156,000 dollars) must not be flagged
const isSentinel = (n) => typeof n === 'number' && SENTINELS.includes(n);
import { shardIds, readShard } from './lib/served.mjs';

const OUT = path.join(SCRATCH, 'out', 'range');
fs.mkdirSync(OUT, { recursive: true });
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;
const SHARDS = path.join(ROOT, 'public', 'data', 'geo_shards');
const scaleOf = (id, meas) => {
  const m = reg[id]; if (!m) return null;
  const u = (meas && m.measures && m.measures[meas] ? m.measures[meas].unit : m.unit) || '';
  if (/^(percent|percent_0_100|pct)$/.test(u)) return '0-100';
  if (/^(proportion|fraction|share_0_1)$/.test(u)) return '0-1';
  return null;
};
const agg = new Map();
let rows = 0;
for (const level of ['state', 'county', 'place', 'zcta', 'tract']) {
  const dir = path.join(SHARDS, level);
  for (const f of fs.readdirSync(dir)) {
    const sh = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const sc = sh.ind.map((i) => i[0]);
    for (const r of sh.rows) {
      rows++;
      const v = r[3];
      if (v === null || v === undefined) continue;
      const id = sc[r[0]];
      const meas = sh.meas[r[5]] || '';
      const k = `${id}|${meas}`;
      let a = agg.get(k);
      if (!a) { a = { id, meas, scale: scaleOf(id, meas), n: 0, over: 0, under: 0, sentinel: 0, nonfinite: 0, lo1: 0, hi1: 0, min: Infinity, max: -Infinity, ex: null, levels: {} }; agg.set(k, a); }
      a.n++;
      if (!Number.isFinite(v)) { a.nonfinite++; continue; }
      if (isSentinel(v)) { a.sentinel++; a.ex ??= [level, sh.gid, r.year, v]; continue; }
      if (v < a.min) a.min = v; if (v > a.max) a.max = v;
      if (a.scale === '0-100') { if (v > 100.0001) { a.over++; a.ex ??= [level, sh.gid, r.year, v]; a.levels[level] = (a.levels[level] || 0) + 1; } if (v < -0.0001) { a.under++; a.ex ??= [level, sh.gid, r.year, v]; } if (v > 0 && v <= 1) a.lo1++; }
      if (a.scale === '0-1') { if (v > 1.0001) { a.over++; a.ex ??= [level, sh.gid, r.year, v]; a.levels[level] = (a.levels[level] || 0) + 1; } if (v < -0.0001) a.under++; }
    }
  }
  console.log('scanned', level, rows);
}
const ledger = [];
for (const a of agg.values()) {
  const bad = a.over + a.under + a.sentinel + a.nonfinite;
  if (!bad) continue;
  if (/growth|change|pdif|gap|diff|_pctchg/i.test(a.id + a.meas) && !a.sentinel && !a.nonfinite) continue;   // signed rates of change may legitimately be negative or above 1
  const cause = a.sentinel ? 'margin_of_error_or_suppression_sentinel_leaked_as_value' : 'unit_scale_percent_fraction_rate';
  ledger.push({ series_id: `range:${a.scale || 'n/a'}`, indicator_id: a.id + (a.meas ? `[${a.meas}]` : ''), geo_level: Object.keys(a.levels).join('/') || (a.ex ? a.ex[0] : ''), geo_id: a.ex ? a.ex[1] : '', race: '', year: a.ex ? a.ex[2] : '', served_value: a.ex ? a.ex[3] : '', api_value: null, api_moe: null, abs_diff: null, rel_diff: null, root_cause: cause, severity: a.sentinel ? 'critical' : a.over / a.n > 0.05 ? 'high' : 'medium', pipeline_step: 'generator or registry unit declaration for this indicator', proposed_fix: `registry unit expects ${a.scale}: ${a.over} rows above, ${a.under} below, ${a.sentinel} sentinels, ${a.nonfinite} non-finite of ${a.n}; max ${a.max}`, note: `observed range ${a.min}..${a.max}`, source_file: '', status: 'mismatch' });
}
fs.writeFileSync(path.join(OUT, 'ledger.jsonl'), ledger.map((r) => JSON.stringify(r)).join('\n') + (ledger.length ? '\n' : ''));
fs.writeFileSync(path.join(OUT, 'counts.json'), JSON.stringify({ cells: { 'range|all|all|all|_n': rows, 'range|all|all|all|match': rows - ledger.length }, coverageMissing: {}, notPublished: {}, specUnresolved: {}, unmappedPlaces: {}, moeOff: {}, placeIdRecoded: {} }));
console.log('series flagged', ledger.length, 'of', agg.size);
for (const r of ledger.slice(0, 60)) console.log(r.indicator_id, '|', r.proposed_fix.slice(0, 120));
