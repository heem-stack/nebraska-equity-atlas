#!/usr/bin/env node
/** census-verify / aian-missing.mjs - list place 2022 AIAN (iteration C) cells that the API publishes with an estimate (base >= 100 for rates) but the site serves NO row for.
 *  node scripts/audits/census-verify/aian-missing.mjs --tag=race5 --id=bachelor_degree_rate [--race=aian] */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/census-client.mjs';
import { loadAllSpecs, RACE_TO_LETTER } from './lib/specs.mjs';
import { pullGroup } from './lib/api.mjs';
import { evaluate } from './lib/eval.mjs';
import { loadExtract } from './lib/served.mjs';
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const ID = arg('id'); const TAG = arg('tag'); const RACE = arg('race', 'aian'); const YEAR = Number(arg('year', 2022));
const bridge = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
const byFips = new Map(bridge.map((p) => [p.place_fips, p]));
const spec = (await loadAllSpecs()).find((s) => s.id === ID && s.mode !== 'all');
const L = (spec.raceLetters && spec.raceLetters[RACE]) || RACE_TO_LETTER[RACE];
const g = await pullGroup(YEAR, spec.survey || 'acs5', spec.table + L, 'place');
const served = new Map(((await loadExtract('place', String(YEAR), TAG)).get(ID) || []).filter((r) => r.race === RACE).map((r) => [r.gid, r]));
const out = [];
for (const [fips, rec] of g.rows) {
  const res = evaluate(spec, rec.vars);
  if (!res || res.zeroDen || res.value === null) continue;
  const p = byFips.get(fips);
  const gid = p ? p.city_id : null;
  if (gid && served.has(gid)) continue;
  out.push({ fips, name: rec.name, inBridge: !!p, value: Math.round(res.value * 100) / 100, num: res.num, den: res.den });
}
console.log(JSON.stringify({ id: ID, race: RACE, letter: L, year: YEAR, apiCellsWithEstimateButNoServedRow: out.length, usable_den_ge_100: out.filter((o) => o.den >= 100).length, cells: out }, null, 0));
