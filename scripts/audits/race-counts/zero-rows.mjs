#!/usr/bin/env node
// Zero-population handling: for every decennial geography x race where the EXACT count is 0, is a row served (value 0) or is the row absent (screen shows blank/"no data")?
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { servedRows, OUT, BRIDGE_FIPS, BRIDGE_NAME, shortPlace } from './lib/engine.mjs';
const dec = JSON.parse(fs.readFileSync(path.join(OUT, 'dec-store.json'), 'utf8'));
const G = ['white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial', 'hispanic'];
const res = {};
for (const level of ['state', 'county', 'place', 'tract']) for (const year of [2010, 2020]) {
  const T = dec[`${level}_${year}`]; const have = new Set(); const nameIdx = new Map();
  if (level === 'place') for (const [g, r] of Object.entries(T)) { const k = shortPlace(r.n); (nameIdx.get(k) ?? nameIdx.set(k, []).get(k)).push(g); }
  const toApi = (gid) => { if (level !== 'place') return gid; const f = BRIDGE_FIPS.get(gid); if (f && T[f]) return f; const a = nameIdx.get(BRIDGE_NAME.get(gid)); return a && a.length === 1 ? a[0] : f; };
  const servedGeos = new Set();
  for await (const r of servedRows(level, String(year), new Set(['dec_pl94171_population']))) { const a = toApi(r.gid); have.add(a + '|' + r.race); servedGeos.add(a); }
  const o = (res[`${level}|${year}`] = { geos_served: servedGeos.size, exact_zero_cells: 0, zero_cells_with_row: 0, zero_cells_missing: 0, by_race_missing: {}, black_zero_missing: 0 });
  for (const a of servedGeos) { const r = T[a]; if (!r) continue; for (const g of G) { if (r.P2[g] === 0) { o.exact_zero_cells++; if (have.has(a + '|' + g)) o.zero_cells_with_row++; else { o.zero_cells_missing++; o.by_race_missing[g] = (o.by_race_missing[g] || 0) + 1; } } } }
}
fs.writeFileSync(path.join(OUT, 'zero-rows.json'), JSON.stringify(res, null, 1));
console.log(JSON.stringify(res));
