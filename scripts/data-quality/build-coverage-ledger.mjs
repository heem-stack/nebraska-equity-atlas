#!/usr/bin/env node
/** COVERAGE LEDGER from the registry + the profile of WIRED files: per indicator, geography levels, race groups and years that have data, and what is missing.
 *  Output: scripts/data-quality/COVERAGE_LEDGER.csv (+ summary printed). `missing` is relative to the standard levels (state, county, place, zcta) and the
 *  9 canonical groups; whether a gap is a source limitation or an unwired new file is stated in `note` (new files listed by the data-pull manifests). */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, __dirname } from './lib.mjs';
const writeRetry = (file, text) => { // temp file + rename, retrying while Windows has the target locked (a truncating write fails with UNKNOWN there)
  const tmp = `${file}.${process.pid}.tmp`;
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); return; }
    catch (e) { if (i >= 30 || !['EPERM', 'EBUSY', 'EACCES', 'UNKNOWN'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); }
  }
};
const prof = JSON.parse(fs.readFileSync(path.join(__dirname, 'reports', 'profile.json'), 'utf8'));
const reg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'indicator_registry.json'), 'utf8')).indicators;
const LEVELS = ['state', 'county', 'place', 'zcta'];
const RACES = ['all', 'white', 'black', 'hispanic', 'asian', 'aian', 'nhpi', 'multiracial', 'other'];
const by = new Map();
for (const g of prof.groups) {
  if (!g.wired || !g.nServed) continue;
  const e = by.get(g.ind) ?? { levels: new Set(), races: new Set(), y0: 9999, y1: 0, n: 0 };
  Object.keys(g.geoLevels ?? {}).forEach((l) => e.levels.add(l));
  Object.keys(g.races ?? {}).forEach((r) => e.races.add(r));
  if (Number.isFinite(g.yearMin)) e.y0 = Math.min(e.y0, g.yearMin);
  if (Number.isFinite(g.yearMax)) e.y1 = Math.max(e.y1, g.yearMax);
  e.n += g.nServed; by.set(g.ind, e);
}
const rows = [['indicator_id', 'label', 'domain', 'unit', 'wired_rows', 'levels_with_data', 'races_with_data', 'years', 'missing_levels', 'missing_races', 'note']];
let full = 0, tot = 0, unwired = 0;
for (const [id, m] of Object.entries(reg).sort(([a], [b]) => a.localeCompare(b))) {
  const e = by.get(id);
  if (!e) { unwired++; rows.push([id, m.label, m.domain, m.unit, 0, '', '', '', LEVELS.join('|'), RACES.join('|'), 'not wired yet (new data-pull file): coverage is in scripts/data-pull/reports/*coverage*']); continue; }
  tot++;
  const lv = LEVELS.filter((l) => l === 'place' ? (e.levels.has('place')) : e.levels.has(l));
  const ml = LEVELS.filter((l) => !lv.includes(l));
  const mr = RACES.filter((r) => !e.races.has(r));
  if (!ml.length && !mr.length) full++;
  const note = m.baseline === 'none' ? 'no source all-race total (do not synthesize an average)' : '';
  rows.push([id, m.label, m.domain, m.unit, e.n, [...e.levels].sort().join('|'), [...e.races].sort().join('|'), e.y0 === 9999 ? '' : `${e.y0}-${e.y1}`, ml.join('|'), mr.join('|'), note]);
}
writeRetry(path.join(__dirname, 'COVERAGE_LEDGER.csv'), rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n') + '\n');
console.log(`coverage ledger: ${tot} wired indicators (${full} with all 4 levels x 9 groups), ${unwired} registry ids not wired yet`);
