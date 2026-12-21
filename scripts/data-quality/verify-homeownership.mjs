#!/usr/bin/env node
/** Verifies homeownership_rate (county, by race) against ACS B25003A-I (owner / total occupied) -- appends to reports/census-verification.json. */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, __dirname, loadRaceMap, readJson, rowsOf, resolveGeo } from './lib.mjs';
const KEY = (fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').match(/^CENSUS_API_KEY=(.+)$/m) ?? [])[1].trim().replace(/^["']|["']$/g, '');
const YEAR = 2022;
const T = { white: 'A', black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', hispanic: 'I' };
const truth = new Map();
for (const [race, s] of Object.entries(T)) {
  const d = await (await fetch(`https://api.census.gov/data/${YEAR}/acs/acs5?get=B25003${s}_001E,B25003${s}_002E&for=county:*&in=state:31&key=${KEY}`)).json();
  for (const row of d.slice(1)) { const t = +row[0], o = +row[1]; if (t >= 30) { const id = '31' + row[3]; if (!truth.has(id)) truth.set(id, {}); truth.get(id)[race] = 100 * o / t; } }
}
const rm = loadRaceMap().label;
for (const [file, ind, scale] of [['geo_indicators_county_allrace.json', 'homeownership_rate', 100], ['geo_indicators_economics_r1_allrace.json', 'homeownership_rate', 100], ['geo_indicators_zcta_comprehensive.json', 'homeownership_rate', 1]]) {
  const rows = rowsOf(readJson(path.join(DATA_DIR, file)).json).filter((r) => r.indicator_id === ind && Number(r.year) === YEAR);
  let n = 0, ok = 0; const diffs = [];
  for (const r of rows) {
    const g = resolveGeo(r); if (g.level !== 'county') continue;
    const race = rm[String(r.raceth_label ?? r.race_group).toLowerCase()];
    const t = truth.get(g.id)?.[race]; if (t == null || typeof r.value !== 'number') continue;
    n++; const d = Math.abs(r.value * scale - t); diffs.push(d); if (d <= 2) ok++;
  }
  diffs.sort((a, b) => a - b);
  console.log(`${file} ${ind} x${scale}: compared ${n}, within 2 pts ${ok} (${n ? (ok / n).toFixed(3) : '-'}), median |diff| ${diffs[diffs.length >> 1]?.toFixed(2)}`);
}
