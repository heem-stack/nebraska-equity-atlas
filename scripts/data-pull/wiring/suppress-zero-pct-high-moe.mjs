#!/usr/bin/env node
/**
 * suppress-zero-pct-high-moe.mjs -- stat-datawriter: applies the data standard's rule to staged/registered shard-bound files: a percent-type estimate of
 * exactly 0 whose published MOE exceeds STATS.ZERO_PCT_MAX_MOE_PTS points is not an estimate, it is "0 +- a lot": value -> null, suppressed true,
 * suppression_reason 'high_moe' (moe kept). Same rule the validator enforces (ZERO_PCT_HIGH_MOE) and topic-vital-births applies in its generator.
 *   node scripts/data-pull/wiring/suppress-zero-pct-high-moe.mjs '<regex on file names>' [--dry-run]
 * Idempotent; only rows that violate the rule change. Run split-suppressed.mjs afterwards (the new suppressed-only rows leave the shards).
 * Part of integrate-batch.mjs (--split), so a later batch cannot bring the problem back.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zeroPctHighMoe } from '../../data-quality/standard.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const rx = new RegExp(process.argv[2] ?? '^$'); const dry = process.argv.includes('--dry-run');
const registry = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators;
const unitOf = (r) => { const e = registry[r.indicator_id ?? r.indicator]; if (!e) return null; const m = r.measure ? e.measures?.[r.measure] : null; return (m?.unit ?? e.unit) || null; };
let files = 0, rowsChanged = 0;
for (const f of fs.readdirSync(DATA).filter((n) => rx.test(n) && n.endsWith('.json') && !/_suppressed|_unpublished/.test(n))) {
  const p = path.join(DATA, f); const text = fs.readFileSync(p, 'utf8');
  const bom = text.charCodeAt(0) === 0xfeff; let rows; try { rows = JSON.parse(bom ? text.slice(1) : text); } catch { continue; }
  if (!Array.isArray(rows)) continue;
  let n = 0;
  for (let i = 0; i < rows.length; i++) { const r = rows[i]; if (r.suppressed === true || r.value !== 0) continue; const u = unitOf(r); if (zeroPctHighMoe(0, r.moe, u)) { rows[i] = { ...r, value: null, suppressed: true, suppression_reason: 'high_moe' }; n++; } }
  if (!n) continue;
  files++; rowsChanged += n;
  if (!dry) {
    const pretty = /^\s*\[\s*\n\s+\{/.test(text);
    const out = (bom ? '\ufeff' : '') + JSON.stringify(rows, null, pretty ? 2 : undefined) + (/\n$/.test(text) ? '\n' : '');
    fs.writeFileSync(p + '.tmp', out); fs.renameSync(p + '.tmp', p);
  }
}
console.log(`${dry ? 'would suppress' : 'suppressed'} ${rowsChanged} zero-percent high-MOE rows in ${files} file(s)`);
