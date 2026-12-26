#!/usr/bin/env node
/**
 * census-verify / stat-census-13-year.mjs - re-key the year of legacy economics R1 codes 08 (Asian American) and 09 (Pacific Islander): the rows carry the string year
 * "2019-2023" (ACS 5-year vintage 2023); the fix engine reads it as 2019. For every such cell: (a) does the value equal the Census table of the labelled group at vintage 2023
 * (and not at 2019)? (b) does a row already exist at the new key (same file; keeper in the shard tree)? Writes the corrections key file only for cells that pass (a) and (b-same-file).
 *   node scripts/audits/census-verify/stat-census-13-year.mjs --out=<fix-reports dir>
 */
import fs from 'node:fs'; import path from 'node:path';
import { ROOT } from './lib/census-client.mjs';
import { loadAllSpecs } from './lib/specs.mjs';
import { pullGroup, groupLabels, resolveSpec } from './lib/api.mjs';
import { evaluate } from './lib/eval.mjs';
import { shardIds, readShard } from './lib/served.mjs';
const OUT = process.argv.find((a) => a.startsWith('--out='))?.slice(6); if (!OUT) process.exit(2);
const FILE = 'geo_indicators_economics_r1_allrace.json';
const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', FILE), 'utf8')); const rows = Array.isArray(j) ? j : j.rows;
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'indicator_registry.json'), 'utf8')).indicators;
const specs = await loadAllSpecs(); const specOf = (id) => specs.find((s) => s.id === id && s.mode === 'iter' && (s.survey || 'acs5') === 'acs5');
const eq = (a, b) => b != null && Math.abs(a - b) <= 0.5 * Math.pow(10, -(String(a).split('.')[1] || '').length) * 1.0001 + 1e-9;
const LET = { '08': ['D', 'asian'], '09': ['E', 'nhpi'] };
async function val(id, y, gid, L) { const sp = specOf(id); if (!sp) return null; const g = await pullGroup(y, 'acs5', sp.table + L, 'county'); if (g.status !== 'ok') return null; const lab = (await groupLabels(y, 'acs5', sp.table + 'H')) || (await groupLabels(y, 'acs5', sp.table)); const s = lab && resolveSpec(sp, lab); const rec = g.rows.get(gid); const e = rec && s ? evaluate(s, rec.vars) : null; return e && e.value != null ? e.value : null; }
const existing = new Set(); for (const r of rows) existing.add([r.indicator_id, r.geography_level, String(r.geography_id), r.raceth, String(r.year), r.measure ?? ''].join('|'));
const keeperIds = new Set(); for (const r of rows) { const k = reg[r.indicator_id]?.supersededBy; if (k) keeperIds.add(k); }
const keeperCells = new Set();
for (const sid of shardIds('county')) { const { gid, rows: rr } = readShard('county', sid); for (const r of rr) if (keeperIds.has(r.id) && (r.year === '2019' || r.year === '2023' || r.year === 2019 || r.year === 2023)) keeperCells.add(`${r.id}|${gid}|${r.year}|${r.race}`); }
const res = { total: 0, pass: 0, failValue: 0, notTestable: 0, collisionSameFile: 0, displayedBefore2019: 0, displayedAfter2023: 0, shown: 0, byId: {} };
const keys = [];
for (const r of rows) {
  if (!LET[r.raceth] || r.value == null || r.geography_level !== 'county' || String(r.year) !== '2019-2023') continue;
  res.total++; const [L, race] = LET[r.raceth]; const id = r.indicator_id; res.byId[id] ??= { pass: 0, total: 0 }; res.byId[id].total++;
  const v23 = await val(id, 2023, String(r.geography_id), L);
  if (v23 === null) { res.notTestable++; continue; }
  if (!eq(r.value, v23)) { res.failValue++; continue; }
  const newKey = [id, 'county', String(r.geography_id), r.raceth, '2023', r.measure ?? ''].join('|');
  if (existing.has(newKey)) { res.collisionSameFile++; continue; }
  res.pass++; res.byId[id].pass++;
  keys.push([id, 'county', String(r.geography_id), race, '2019-2023', r.measure ?? '', { year: 2023, period: '2019-2023' }]);
  const k = reg[id]?.supersededBy; const hidden = reg[id]?.hidden;
  const before = !hidden && (!k || !keeperCells.has(`${k}|${r.geography_id}|2019|${race}`)); const after = !hidden && (!k || !keeperCells.has(`${k}|${r.geography_id}|2023|${race}`));
  if (before) res.displayedBefore2019++; if (after) res.displayedAfter2023++;
}
console.log(JSON.stringify(res));
fs.writeFileSync(path.join(OUT, 'stat-census-13-year-corrections.json'), JSON.stringify({ _doc: 'stat-census-13: re-key the year of geo_indicators_economics_r1_allrace.json race codes 08 (Asian American) and 09 (Pacific Islander) from the string 2019-2023 (read as 2019) to 2023 and set period 2019-2023. Only cells whose value equals the Census table of the labelled group (iteration D / E) at vintage 2023 and where no row exists at the new key in the same file. Key = [indicator, level, geoId, race, original year string, measure].', report: res, rows: keys }, null, 1));
