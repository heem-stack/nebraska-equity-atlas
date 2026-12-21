#!/usr/bin/env node
/** Verifies that an OLD indicator id may be removed because a NEW id supersedes it: per (geo, year, race) cell compares values and counts old cells
 *  with a value that have NO non-null new counterpart. Output per pair: overlap, agree (within tol), oldOnly (coverage lost), examples of disagreement.
 *  node scripts/data-quality/check-supersession.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, rowsOf, normRow } from './lib.mjs';
const PAIRS = [
  ['acs_poverty_rate', 'acs_poverty_rate_v2', { abs: 1.5 }],
  ['acs_median_household_income', 'acs_median_household_income_v2', { rel: 0.02 }],
  ['acs_homeownership_rate', 'acs5_b25003_homeownership_rate', { abs: 1.5 }],
  ['acs_bachelors_or_higher', 'acs5_c15002_bachelors_or_higher_rate', { abs: 1.5 }],
  ['acs_total_population', 'acs5_b01001_population', { rel: 0.02 }],
];
const files = fs.readdirSync(DATA_DIR).filter((f) => /^geo_indicators_.*\.json$/.test(f));
const oldFiles = files.filter((f) => /^geo_indicators_acs_allrace_(county|zcta_\d{4})\.json$/.test(f));
const newFiles = files.filter((f) => /(acs5_|statecounty|zcta_\d{4})/.test(f) && !oldFiles.includes(f) && /^geo_indicators_(economics|housing|education|demographics)_/.test(f));
const key = (n) => `${n.geo.level}:${n.geo.id}|${n.year}|${n.race.race}`;
const want = new Map(PAIRS.map(([o, n, t]) => [n, { old: o, tol: t, cells: new Map() }]));
for (const f of newFiles) {
  const rows = rowsOf(readJson(path.join(DATA_DIR, f)).json) ?? [];
  for (const r of rows) { const w = want.get(r.indicator_id); if (!w) continue; const n = normRow(r); if (n.value !== null && !r.suppressed && (n.geo.level === 'zcta' || n.geo.level === 'county')) w.cells.set(key(n), n.value); }
}
const res = {};
for (const f of oldFiles) {
  const rows = rowsOf(readJson(path.join(DATA_DIR, f)).json) ?? [];
  for (const r of rows) {
    const pair = PAIRS.find((p) => p[0] === (r.indicator_id));
    if (!pair) continue;
    const n = normRow(r); if (n.value === null || r.suppressed) continue;
    const w = want.get(pair[1]); const nv = w.cells.get(key(n));
    const e = (res[pair[0]] ??= { newId: pair[1], oldCells: 0, overlap: 0, agree: 0, oldOnly: 0, newCells: w.cells.size, samples: [] });
    e.oldCells++;
    if (nv === undefined) { e.oldOnly++; continue; }
    e.overlap++;
    const d = pair[2].rel ? Math.abs(n.value - nv) / Math.max(Math.abs(nv), 1) : Math.abs(n.value - nv);
    if (d <= (pair[2].rel ?? pair[2].abs)) e.agree++; else if (e.samples.length < 4) e.samples.push(`${key(n)} old ${n.value} new ${nv}`);
  }
}
console.log(JSON.stringify(res, null, 1));
