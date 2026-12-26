'use strict';
// Scan a shard for (indicator,year) cells whose 'all' value equals the unweighted mean of >=3 group rows (R4 signature).
const served = require('../lib/served.cjs');
const level = process.argv[2] || 'state', id = process.argv[3] || '31';
const s = served.loadServed(level, id);
const cells = {};
for (const r of s.rows) { if (r.value === null || r.suppressed) continue; const k = r.indicator_id + '|' + r.year; (cells[k] = cells[k] || { all: null, groups: [], label: r.label }); if (r.race === 'all') cells[k].all = r.value; else if (['white', 'black', 'asian', 'aian', 'nhpi', 'multiracial', 'hispanic', 'other'].includes(r.race)) cells[k].groups.push(r.value); }
let tested = 0; const hits = [];
for (const [k, c] of Object.entries(cells)) {
  if (c.all === null || c.groups.length < 3) continue; tested++;
  const m = c.groups.reduce((a, b) => a + b, 0) / c.groups.length;
  if (Math.abs(c.all - m) <= Math.max(Number(process.env.TOL_ABS||1e-6), Math.abs(m) * 1e-6)) hits.push({ k, all: c.all, mean: m, n: c.groups.length, label: c.label });
}
console.log(`${level}/${id}: tested ${tested} cells, hits ${hits.length}`);
for (const h of hits) console.log(JSON.stringify(h));
