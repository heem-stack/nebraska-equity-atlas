#!/usr/bin/env node
// Offline (uses dec-store.json from dec-pep.mjs + extracts): (1) the many "Black population of Nebraska" numbers by source and basis; (2) ACS zeros vs exact decennial counts for small places.
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { servedRows, OUT, BRIDGE_FIPS, BRIDGE_NAME, shortPlace } from './lib/engine.mjs';
const dec = JSON.parse(fs.readFileSync(path.join(OUT, 'dec-store.json'), 'utf8'));
const out = { statewide_black: [], places: {} };
const val = async (id, level, year, gid, race) => { for await (const r of servedRows(level, year, new Set([id]))) if (r.gid === gid && r.race === race) return r.value; return null; };
const s20 = dec.state_2020['31'], s10 = dec.state_2010['31'];
out.statewide_black.push(['Decennial 2020 PL P1: Black alone, any origin', s20.P1.black], ['Decennial 2020 PL P2: Black alone, not Hispanic (site series dec_pl94171_population)', s20.P2.black]);
out.statewide_black.push(['Decennial 2010 PL P1: Black alone, any origin', s10.P1.black], ['Decennial 2010 PL P2: Black alone, not Hispanic', s10.P2.black]);
for (const [lab, id, y] of [['ACS 5-yr 2020 (2016-2020) Black alone any origin, acs5_b01001_population', 'acs5_b01001_population', '2020'], ['ACS 5-yr 2024 (2020-2024) Black alone any origin', 'acs5_b01001_population', '2024'], ['PEP vintage 2025, July 1 2020: Black alone any origin, modified race (pep_v2025_population)', 'pep_v2025_population', '2020'], ['PEP vintage 2025, July 1 2025: Black alone any origin, modified race (pep_v2025_population)', 'pep_v2025_population', '2025'], ['Decennial series as served 2020 (dec_pl94171_population black)', 'dec_pl94171_population', '2020']])
  out.statewide_black.push([lab, await val(id, 'state', y, '31', 'black')]);
for (const [lab, id, y] of [['PEP-based demographics.pep_population_total 2020 (Black, not Hispanic?)', 'demographics.pep_population_total', '2020'], ['demographics.pep_population_total 2025', 'demographics.pep_population_total', '2025']]) out.statewide_black.push([lab, await val(id, 'state', y, '31', 'black')]);
// places: ACS 2024 Black alone vs decennial 2020 exact
const bridgeName = (cid) => BRIDGE_NAME.get(cid);
const names20 = new Map(); for (const [gid, r] of Object.entries(dec.place_2020)) { const k = shortPlace(r.n); (names20.get(k) ?? names20.set(k, []).get(k)).push(gid); }
const resolve = (cid) => { const f = BRIDGE_FIPS.get(cid); if (f && dec.place_2020[f]) return f; const a = names20.get(bridgeName(cid)); return a && a.length === 1 ? a[0] : null; };
let n = 0, zeroAcs = 0, zeroAcsDecPos = 0, decZeroAcsPos = 0, nonzeroBoth = 0, rows = [], cdp = 0;
const acs = new Map();
for await (const r of servedRows('place', '2024', new Set(['acs5_b01001_population']))) if (r.race === 'black') acs.set(r.gid, r);
for (const [cid, r] of acs) {
  const f = resolve(cid); if (!f) continue; const d = dec.place_2020[f]; n++;
  const decAlone = d.P1.black, decNH = d.P2.black, decTot = d.P1.all;
  if (r.value === 0) { zeroAcs++; if (decAlone > 0) { zeroAcsDecPos++; rows.push({ cid, acs: 0, acs_moe: r.moe, dec2020_alone: decAlone, dec2020_total: decTot }); } }
  else if (decAlone === 0) decZeroAcsPos++;
  else nonzeroBoth++;
}
rows.sort((a, b) => b.dec2020_alone - a.dec2020_alone);
out.places = { places_compared: n, acs_zero: zeroAcs, acs_zero_but_decennial_positive: zeroAcsDecPos, acs_positive_but_decennial_zero: decZeroAcsPos, both_positive: nonzeroBoth, examples_top10: rows.slice(0, 10) };
// within-block comparison for places with >=1 Black in 2020: ACS 2024 vs Dec 2020 differences of more than 3 MOE are flagged separately in the report
fs.writeFileSync(path.join(OUT, 'basis-and-zero.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
