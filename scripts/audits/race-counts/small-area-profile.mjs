#!/usr/bin/env node
// Offline: how reliable are the served ACS race counts at each geography level (latest vintage)? CV = (MOE/1.645)/estimate (docs/data-standard.md CV rule, 0.40).
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { servedRows, OUT } from './lib/engine.mjs';
const YEAR = '2024';
const res = {};
for (const level of ['state', 'county', 'place', 'zcta', 'tract']) {
  const by = {};
  for await (const r of servedRows(level, YEAR, new Set(['acs5_b01001_population']))) {
    if (r.race === 'all') continue;
    const b = (by[r.race] ??= { n: 0, supp: 0, zero: 0, zero_with_moe: 0, cv_gt40: 0, cv_gt30: 0, reliable: 0, no_moe: 0, lt30: 0, lt50: 0 });
    b.n++;
    if (r.s > 0 || r.value === null) { b.supp++; continue; }
    if (r.moe === null) b.no_moe++;
    if (r.value === 0) { b.zero++; if (r.moe) b.zero_with_moe++; continue; }
    if (r.value < 30) b.lt30++; if (r.value < 50) b.lt50++;
    const cv = r.moe !== null ? r.moe / 1.645 / r.value : null;
    if (cv === null) continue;
    if (cv > 0.4) b.cv_gt40++; else if (cv > 0.3) b.cv_gt30++; else b.reliable++;
  }
  res[level] = by;
}
fs.writeFileSync(path.join(OUT, 'small-area-profile.json'), JSON.stringify(res, null, 1));
for (const [l, by] of Object.entries(res)) { console.log('##', l); for (const [rg, b] of Object.entries(by)) console.log(rg.padEnd(12), JSON.stringify(b)); }
