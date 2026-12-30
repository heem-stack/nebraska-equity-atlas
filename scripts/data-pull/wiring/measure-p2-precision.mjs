#!/usr/bin/env node
/**
 * measure-p2-precision.mjs -- p2-integrate (R-2). Read-only. For the 208 declared-missing series (+ the series p2-pulls staged), reads the REGISTERED source rows
 * (files named by p2/inventory/<series>.cells.json) and counts, per series, cells with a published value that carry the field the registry basis promises:
 *   moe -> moe, counts -> numerator and denominator, se -> se (a cell with moe also counts for `se`; exact_count / source_publishes_none / modeled / unset need none).
 * Prints totals and writes a per-series CSV. Used before and after the fold to give the cells-with-precision counts.
 *   node scripts/data-pull/wiring/measure-p2-precision.mjs --out <csv> [--registry <indicator_registry.json>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normRow } from '../../data-quality/lib.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const P2 = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/moe-repull/p2';
const REG = JSON.parse(fs.readFileSync(arg('registry', path.join(ROOT, 'public', 'data', 'indicator_registry.json')), 'utf8')).indicators;
const ids = new Set(JSON.parse(fs.readFileSync(path.join(P2, 'master-208.json'), 'utf8')).map((x) => x.series));
for (const f of fs.readdirSync(path.join(P2, 'inventory')).filter((x) => x.endsWith('.cells.json'))) ids.add(f.replace('.cells.json', ''));
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const rows_ = []; const T = { series: 0, valueCells: 0, withField: 0, lacking: 0 };
for (const id of [...ids].sort()) {
  const cf = path.join(P2, 'inventory', `${id}.cells.json`); if (!fs.existsSync(cf)) continue;
  const files = JSON.parse(fs.readFileSync(cf, 'utf8')).files ?? []; const basis = REG[id]?.precision_basis ?? 'unset';
  const s = { id, basis, valueCells: 0, withMoe: 0, withCounts: 0, withSe: 0 };
  for (const fn of files) {
    const p = path.join(ROOT, 'public', 'data', fn); if (!fs.existsSync(p)) continue;
    const j = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); const rows = Array.isArray(j) ? j : (j.rows ?? j.data ?? j.records ?? []);
    for (const raw of rows) {
      const n = normRow(raw); if (n.ind !== id || !num(n.value) || raw.suppressed === true) continue;
      s.valueCells++; if (num(raw.moe)) s.withMoe++; if (num(raw.numerator) && num(raw.denominator)) s.withCounts++; if (num(raw.se)) s.withSe++;
    }
  }
  const need = { moe: 'withMoe', counts: 'withCounts', se: 'withSe' }[basis];
  s.withField = need ? s[need] : null; s.lacking = need ? s.valueCells - s[need] : 0;
  if (need) { T.series++; T.valueCells += s.valueCells; T.withField += s.withField; T.lacking += s.lacking; }
  rows_.push(s);
}
console.log(JSON.stringify({ seriesWithDeclaredField: T.series, valueCells: T.valueCells, withField: T.withField, lacking: T.lacking, allSeries: rows_.length }));
if (arg('out')) fs.writeFileSync(arg('out'), ['series,basis,value_cells,with_moe,with_counts,with_se,with_declared_field,lacking_declared_field', ...rows_.map((s) => [s.id, s.basis, s.valueCells, s.withMoe, s.withCounts, s.withSe, s.withField ?? '', s.lacking].join(','))].join('\n') + '\n');
