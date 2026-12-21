#!/usr/bin/env node
/**
 * Pulls the Census sample UNIVERSE (denominator population) per county x race group so small-sample rates can be suppressed with
 * evidence instead of heuristics (docs/data-standard.md section 6: denominator < 100 => suppressed).
 *   poverty tables  B17001A-I: n=_001E (persons for whom poverty status is determined), e=_002E (below poverty), m=_002M (90% MOE)
 *   tenure tables   B25003A-I: n=_001E (occupied units), e=_002E (owner-occupied), m=_002M
 * Output: scripts/data-quality/universe/{poverty,tenure}-<year>.json  { "31055": { white: 12345, black: ... } }
 * Key comes from .env.local (never printed). Usage: node scripts/data-quality/pull-universes.mjs [--years=2022,2023]
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, __dirname } from './lib.mjs';
const YEARS = ((process.argv.find((a) => a.startsWith('--years=')) ?? '--years=2022,2023').split('=')[1]).split(',').map(Number);
const KEY = (fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').match(/^CENSUS_API_KEY=(.+)$/m) ?? [])[1].trim().replace(/^["']|["']$/g, '');
const T = { white: 'A', black: 'B', aian: 'C', asian: 'D', nhpi: 'E', other: 'F', multiracial: 'G', hispanic: 'I', white_nh: 'H' };
for (const YEAR of YEARS) for (const [name, table] of [['poverty', 'B17001'], ['tenure', 'B25003']]) {
  const out = {};
  for (const [race, s] of Object.entries(T)) {
    const d = await (await fetch(`https://api.census.gov/data/${YEAR}/acs/acs5?get=${table}${s}_001E,${table}${s}_002E,${table}${s}_002M&for=county:*&in=state:31&key=${KEY}`)).json();
    for (const r of d.slice(1)) { const id = '31' + r[4]; (out[id] = out[id] ?? {})[race] = { n: Number(r[0]), e: Number(r[1]), m: Number(r[2]) }; }
  }
  fs.mkdirSync(path.join(__dirname, 'universe'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'universe', `${name}-${YEAR}.json`), JSON.stringify(out));
  console.log(`${name}-${YEAR}.json: ${Object.keys(out).length} counties`);
}
