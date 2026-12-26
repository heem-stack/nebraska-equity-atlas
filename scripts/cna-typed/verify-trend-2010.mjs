#!/usr/bin/env node
/**
 * verify-trend-2010.mjs -- stat-grant-cna, user directive 2026-12-24 ("verify ... every trend year back to 2010").
 *
 * For every Census-derived series behind the Grant Builder and CNA (poverty, homeownership, median household income, bachelor's+, unemployment,
 * uninsured, median home value, renter cost burden) and every ACS 5-year vintage 2010-latest, recompute the Nebraska value for the Black,
 * White non-Hispanic and all-races groups from api.census.gov and compare it with the value the site serves in
 * public/data/geo_shards/state/31.json for the same year. Writes a ledger (no key in it):
 *   series, race, year, api_value, served_value, abs_diff, status
 * status: match | mismatch | api_only (the API has it, the site does not serve that year: a coverage gap) | served_only (the site serves a value the API
 *         table does not provide: unverifiable) | neither (neither has it: the source does not publish it)
 *
 * Usage: node scripts/cna-typed/verify-trend-2010.mjs [--from 2010] [--to 2024] [--out <csv>]
 * Light job: network-bound, at most 3 requests a second, raw responses cached key-free in the shared source cache.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMergedShard } from './merged-shard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const FROM = Number(arg('--from', 2010));
const TO = Number(arg('--to', 2024));
const OUT = arg('--out', path.join(process.env.TEMP ?? '.', 'stat-grant-cna-trend-ledger.csv'));
const CACHE = 'C:/Users/meeha/gate-scratch/source-cache/census-api/stat-grant-cna-trend';
const KEY = (fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').match(/^CENSUS_API_KEY=(.*)$/m) ?? [])[1]?.trim().replace(/^["']|["']$/g, '');
if (!KEY) throw new Error('CENSUS_API_KEY missing from .env.local');
// the state shard as served: the core plus every part of geo_shards/state-parts.json
const SHARD = readMergedShard(path.join(ROOT, 'public', 'data'), 'state', '31');

let last = 0;
async function acs(year, vars) {
  const file = path.join(CACHE, `${year}_${vars.join('_')}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = 350 - (Date.now() - last);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    try {
      const res = await fetch(`https://api.census.gov/data/${year}/acs/acs5?get=${vars.join(',')}&for=state:31&key=${KEY}`);
      if (res.status === 404 || res.status === 400) { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(file, 'null'); return null; } // table or variable not published that year
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const out = Object.fromEntries(j[0].map((h, i) => [h, Number(j[1][i])]));
      fs.mkdirSync(CACHE, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(out));
      return out;
    } catch (e) {
      if (attempt === 3) throw new Error(String(e.message).replaceAll(KEY, '***'));
      await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
    }
  }
}

function shardValue(id, race, year) {
  const iis = new Set(SHARD.ind.map((x, i) => (x[0] === id ? i : -1)).filter((i) => i >= 0));
  const ris = new Set(SHARD.race.map((x, i) => (x[0] === race ? i : -1)).filter((i) => i >= 0));
  const row = SHARD.rows.find((r) => iis.has(r[0]) && ris.has(r[1]) && Number(String(r[2]).match(/(?:19|20)\d{2}$/)?.[0] ?? r[2]) === year && r[3] != null && r[4] === 0);
  return row ? row[3] : null;
}
const r2 = (x) => Math.round(x * 100) / 100;
const share = (a, b) => (b > 0 ? r2((100 * a) / b) : null);

// series: id of the served shard indicator, tolerance, and per race the Census variables + the formula
const RACES = { black: 'B', white: 'H', all: '' };
const SERIES = [
  { name: 'poverty_rate', shard: 'acs_poverty_rate_v2', tol: 0.06, fn: (y, sfx) => ({ v: [`B17001${sfx}_001E`, `B17001${sfx}_002E`], f: (d) => share(d[`B17001${sfx}_002E`], d[`B17001${sfx}_001E`]) }) },
  { name: 'homeownership_rate', shard: 'acs5_b25003_homeownership_rate', tol: 0.06, fn: (y, sfx) => ({ v: [`B25003${sfx}_001E`, `B25003${sfx}_002E`], f: (d) => share(d[`B25003${sfx}_002E`], d[`B25003${sfx}_001E`]) }) },
  { name: 'median_household_income', shard: 'acs_median_household_income_v2', tol: 1, fn: (y, sfx) => ({ v: [`B19013${sfx}_001E`], f: (d) => (d[`B19013${sfx}_001E`] > 0 ? d[`B19013${sfx}_001E`] : null) }) },
  { name: 'bachelors_or_higher_25plus', shard: 'acs5_c15002_bachelors_or_higher_rate', tol: 0.06, races: ['black', 'white'], fn: (y, sfx) => ({ v: [`C15002${sfx}_001E`, `C15002${sfx}_006E`, `C15002${sfx}_011E`], f: (d) => share(d[`C15002${sfx}_006E`] + d[`C15002${sfx}_011E`], d[`C15002${sfx}_001E`]) }) },
  { name: 'unemployment_rate', shard: 'acs_unemployment_rate_v2', tol: 0.06, races: ['all'], fn: () => ({ v: ['B23025_003E', 'B23025_005E'], f: (d) => share(d.B23025_005E, d.B23025_003E) }) },
  { name: 'uninsured_all_ages', shard: 'acs5_c27001_uninsured_pct', tol: 0.06, races: ['black', 'white'], fn: (y, sfx) => ({ v: [`C27001${sfx}_001E`, `C27001${sfx}_004E`, `C27001${sfx}_007E`, `C27001${sfx}_010E`], f: (d) => share(d[`C27001${sfx}_004E`] + d[`C27001${sfx}_007E`] + d[`C27001${sfx}_010E`], d[`C27001${sfx}_001E`]) }) },
  { name: 'median_home_value', shard: 'acs5_b25077_median_home_value', tol: 1, fn: (y, sfx) => ({ v: [`B25077${sfx}_001E`], f: (d) => (d[`B25077${sfx}_001E`] > 0 ? d[`B25077${sfx}_001E`] : null) }) },
  { name: 'renter_cost_burden_30plus', shard: 'acs5_b25140_renter_cost_burdened_rate', tol: 0.06, fn: (y, sfx) => ({ v: [`B25140${sfx}_010E`, `B25140${sfx}_011E`, `B25140${sfx}_013E`], f: (d) => share(d[`B25140${sfx}_011E`], d[`B25140${sfx}_010E`] - d[`B25140${sfx}_013E`]) }) },
];

const rows = [['series', 'race', 'year', 'api_value', 'served_value', 'abs_diff', 'status']];
const tally = {};
for (const s of SERIES) {
  for (const race of s.races ?? Object.keys(RACES)) {
    const sfx = RACES[race];
    for (let year = FROM; year <= TO; year++) {
      const { v, f } = s.fn(year, sfx);
      const d = await acs(year, v);
      const api = d && v.every((k) => Number.isFinite(d[k])) ? f(d) : null;
      const served = shardValue(s.shard, race, year);
      let status;
      if (api != null && served != null) status = Math.abs(api - served) <= s.tol ? 'match' : 'mismatch';
      else if (api != null) status = 'api_only';
      else if (served != null) status = 'served_only';
      else status = 'neither';
      rows.push([s.name, race, year, api ?? '', served ?? '', api != null && served != null ? r2(Math.abs(api - served)) : '', status]);
      tally[status] = (tally[status] ?? 0) + 1;
    }
  }
}
fs.writeFileSync(OUT, rows.map((r) => r.join(',')).join('\n') + '\n');
console.log(JSON.stringify(tally), '->', OUT);
