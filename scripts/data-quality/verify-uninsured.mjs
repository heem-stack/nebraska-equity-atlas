#!/usr/bin/env node
/** Verifies uninsured_rate (county, by race, period 2019-2023) in geo_indicators_health_chronic_allrace.json against ACS C27001A-I (2023 5-year). Evidence for fix F52. */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, loadRaceMap, readJson, rowsOf, resolveGeo } from './lib.mjs';
const KEY = (fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').match(/^CENSUS_API_KEY=(.+)$/m) ?? [])[1].trim().replace(/^["']|["']$/g, '');
const T = { white: 'A', black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', hispanic: 'I' };
const truth = new Map();
for (const [race, s] of Object.entries(T)) {
  const d = await (await fetch(`https://api.census.gov/data/2023/acs/acs5?get=C27001${s}_001E,C27001${s}_004E,C27001${s}_007E,C27001${s}_010E&for=county:*&in=state:31&key=${KEY}`)).json();
  for (const r of d.slice(1)) { const tot = +r[0]; if (tot >= 100) { const id = '31' + r[4]; if (!truth.has(id)) truth.set(id, {}); truth.get(id)[race] = 100 * (+r[1] + +r[2] + +r[3]) / tot; } }
}
const rm = loadRaceMap().label;
const rows = rowsOf(readJson(path.join(DATA_DIR, 'geo_indicators_health_chronic_allrace.json')).json).filter((r) => r.indicator_id === 'uninsured_rate' && r.year === '2019-2023');
for (const scale of [1, 100]) {
  let n = 0, ok = 0; const d = [];
  for (const r of rows) {
    const g = resolveGeo(r); if (g.level !== 'county') continue;
    const race = rm[String(r.raceth_label).toLowerCase()]; const t = truth.get(g.id)?.[race]; if (t == null || typeof r.value !== 'number') continue;
    n++; const diff = Math.abs(r.value * scale - t); d.push(diff); if (diff <= 3) ok++;
  }
  d.sort((a, b) => a - b);
  console.log(`x${scale}: compared ${n}, within 3 pts ${ok} (${n ? (ok / n).toFixed(3) : '-'}), median |diff| ${d[d.length >> 1]?.toFixed(2)}`);
}
