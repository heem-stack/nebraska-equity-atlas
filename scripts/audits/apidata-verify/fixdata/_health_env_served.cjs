'use strict';
// Aggregates served coverage per indicator id: levels, races, years, geo counts. Read-only on public/data.
const fs = require('fs'); const path = require('path');
const served = require('../lib/served.cjs');
const OUT = process.argv[2];
const agg = {};
function add(level, gid, rows) {
  for (const r of rows) {
    const a = (agg[r.indicator_id] = agg[r.indicator_id] || { label: r.label, domain: r.domain, unit: r.unit, levels: {} });
    const L = (a.levels[level] = a.levels[level] || { geos: new Set(), years: {}, races: {} });
    L.geos.add(gid);
    const ys = (L.years[r.year] = L.years[r.year] || 0); L.years[r.year] = ys + 1;
    const rc = (L.races[r.race] = L.races[r.race] || { yrs: new Set(), n: 0, nv: 0 });
    rc.yrs.add(r.year); rc.n++; if (!r.suppressed && r.value !== null) rc.nv++;
  }
}
const lv = (l) => fs.readdirSync(path.join(served.SHARDS, l)).map((f) => f.replace('.json', ''));
for (const l of ['state', 'county']) for (const id of lv(l)) { const s = served.loadServed(l, id); if (s) add(l, id, s.rows); served.clearCache(); }
// sample of other levels
const rnd = served.sample;
for (const l of ['place', 'tract', 'zcta']) for (const id of rnd(lv(l), 40, 7)) { const s = served.loadServed(l, id); if (s) add(l, id, s.rows); served.clearCache(); }
const out = {};
for (const [k, a] of Object.entries(agg)) {
  out[k] = { label: a.label, domain: a.domain, unit: a.unit, levels: {} };
  for (const [l, L] of Object.entries(a.levels)) {
    out[k].levels[l] = { geos: L.geos.size, years: Object.keys(L.years).sort(), races: Object.fromEntries(Object.entries(L.races).map(([r, v]) => [r, { y: [...v.yrs].sort(), n: v.n, nv: v.nv }])) };
  }
}
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(Object.keys(out).length);
