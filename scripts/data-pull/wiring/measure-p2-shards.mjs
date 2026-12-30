#!/usr/bin/env node
/**
 * measure-p2-shards.mjs -- p2-integrate (R-2). Read-only. Counts, in the SERVED geography shards (every level, core + parts), the cells with a value of the 208 declared-missing
 * series (+ the p2-staged series) and how many carry the field the registry basis promises (moe -> moe; counts -> numerator and denominator; se -> se). This is the number that matters
 * for readers: the v1 shard build drops numerator, denominator and se unless the series is on carry-fields.json.
 *   node scripts/data-pull/wiring/measure-p2-shards.mjs [--shards <dir>] [--registry <file>] [--out <csv>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const P2 = 'C:/Users/meeha/AppData/Roaming/Claude/side-session-notes/local_777af78e-3253-4c02-b056-6f412ff4e574/fix-reports/moe-repull/p2';
const SH = arg('shards', path.join(ROOT, 'public', 'data', 'geo_shards'));
const REG = JSON.parse(fs.readFileSync(arg('registry', path.join(ROOT, 'public', 'data', 'indicator_registry.json')), 'utf8')).indicators;
const ids = new Set(JSON.parse(fs.readFileSync(path.join(P2, 'master-208.json'), 'utf8')).map((x) => x.series));
for (const f of fs.readdirSync(path.join(P2, 'inventory')).filter((x) => x.endsWith('.cells.json'))) ids.add(f.replace('.cells.json', ''));
const S = new Map([...ids].map((id) => [id, { id, basis: REG[id]?.precision_basis ?? 'unset', vc: 0, moe: 0, cnt: 0, se: 0 }]));
const num = (v) => typeof v === 'number' && Number.isFinite(v);
let files = 0;
for (const lvl of fs.readdirSync(SH, { withFileTypes: true }).filter((d) => d.isDirectory())) {
  for (const f of fs.readdirSync(path.join(SH, lvl.name)).filter((x) => x.endsWith('.json') && !/-parts\.json$/.test(x))) {
    const j = JSON.parse(fs.readFileSync(path.join(SH, lvl.name, f), 'utf8')); if (!Array.isArray(j.rows)) continue; files++;
    for (const row of j.rows) {
      const ind = j.ind[row[0]]; const s = S.get(ind[0]); if (!s) continue;
      if (row[3] === null || row[3] === undefined || row[4] > 0) continue; // a published value only
      s.vc++; const ex = row[6]; if (!ex) continue; if (num(ex.moe)) s.moe++; if (num(ex.numerator) && num(ex.denominator)) s.cnt++; if (num(ex.se)) s.se++;
    }
  }
}
const need = { moe: 'moe', counts: 'cnt', se: 'se' };
let T = { series: 0, vc: 0, has: 0, lack: 0 };
const rows = [...S.values()].map((s) => { const k = need[s.basis]; const has = k ? s[k] : null; const lack = k ? s.vc - has : 0; if (k) { T.series++; T.vc += s.vc; T.has += has; T.lack += lack; } return { ...s, has, lack }; });
console.log(JSON.stringify({ shardFiles: files, seriesWithDeclaredField: T.series, valueCells: T.vc, withDeclaredField: T.has, lacking: T.lack, share: +(T.has / T.vc * 100).toFixed(2) }));
if (arg('out')) fs.writeFileSync(arg('out'), ['series,basis,value_cells,with_moe,with_counts,with_se,with_declared_field,lacking_declared_field', ...rows.map((s) => [s.id, s.basis, s.vc, s.moe, s.cnt, s.se, s.has ?? '', s.lack].join(','))].join('\n') + '\n');
