#!/usr/bin/env node
/**
 * Is the strict REI rule a subset of the reliability standard (lib/reliability.ts, fix-reports/reliability-standard.md)?
 * Every group value (and White reference) that actually feeds a RATED geography's score is classified with the standard's own
 * classifyReliability() (bundled from the TypeScript at run time, never re-implemented) and usagePolicy(...).derived is read.
 *   node scripts/audits/rei-verify/reliability_check.mjs [--out <file.json>]
 * Writes a JSON summary and prints it; exit code 1 when any used input has derived === false.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const req = createRequire(import.meta.url);
const outBundle = path.join(os.tmpdir(), `rei-rel-${process.pid}.cjs`);
req('esbuild').buildSync({ entryPoints: [path.join(ROOT, 'lib', 'reliability.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: outBundle, logLevel: 'silent' });
const R = req(outBundle); try { fs.unlinkSync(outBundle); } catch { /* ignore */ }
const reg = JSON.parse(fs.readFileSync(path.join(DATA, 'indicator_registry.json'), 'utf8')).indicators;
const inputs = JSON.parse(fs.readFileSync(path.join(DATA, 'rei_inputs.json'), 'utf8'));
const scores = JSON.parse(fs.readFileSync(path.join(DATA, 'rei_scores.json'), 'utf8'));

const tally = {}; const excluded = []; let used = 0;
const level = (t) => (t === 'city' ? 'place' : t);
for (const s of scores.filter((x) => x.status === 'rated')) {
  const g = inputs.geos[s.geo_id];
  for (const d of Object.values(s.domains)) for (const ind of d.indicators) {
    const cell = g.cells[ind.indicator_id]; const m = inputs.indicators[ind.indicator_id];
    const unit = reg[ind.indicator_id]?.unit ?? m.unit; const fam = R.inferSourceFamily(reg[ind.indicator_id]?.source ?? null);
    for (const [race, v] of [['white', cell.ref], ...Object.keys(ind.race_parity).map((r) => [r, cell.groups[r]])]) {
      used++;
      // same inputs as build-rei-inputs.mjs: an ACS shard value carries its margin of error (m) and the group population (n); a legacy value carries a denominator (n)
      const input = { value: v.v, moe: v.m ?? null, unit, source_family: fam, geography_level: level(g.type), race, year: cell.year, n_denominator: v.m != null ? null : (v.n ?? null), group_population: v.n ?? null, suppressed: !!v.s };
      const res = R.classifyReliability(input);
      const pol = R.usagePolicy(res, { level: level(g.type), unit, race });
      const key = `${g.type}|${res.status}|derived=${pol.derived}`;
      tally[key] = (tally[key] ?? 0) + 1;
      if (!pol.derived) excluded.push({ geo: s.geo_id, name: s.name, indicator: ind.indicator_id, race, year: cell.year, value: v.v, n: v.n ?? null, status: res.status, reason: res.reason_code });
    }
  }
}
const byInd = {}; for (const e of excluded) { const k = `${e.indicator}|${e.status}|${e.reason}`; byInd[k] = (byInd[k] ?? 0) + 1; }
const summary = { inputsUsedByRatedGeographies: used, classifications: tally, excludedByStandard: excluded.length, excludedByIndicatorStatusReason: byInd, examples: excluded.slice(0, 15) };
const outArg = process.argv.indexOf('--out'); if (outArg > -1) fs.writeFileSync(process.argv[outArg + 1], JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
process.exit(excluded.length ? 1 : 0);
