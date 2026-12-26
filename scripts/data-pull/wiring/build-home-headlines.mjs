#!/usr/bin/env node
/**
 * build-home-headlines.mjs -- regenerates the curated headline tiles of public/data/home_stats.json (headline_indicators + topEquityGaps)
 * from the SERVED state shard at its latest year, so the home tiles, the Community Needs Assessment and the Grant Builder can never quote a
 * hand-typed number that contradicts Analyze/Results (stat-ui UI-09, stat-grant-cna: "home_stats still ACS 2019-2023 while the site is 2020-2024").
 *
 *   node scripts/data-pull/wiring/build-home-headlines.mjs [--check|--write]
 *
 * Source ids (state level, latest year with an all-race value):
 *   acs_poverty_rate         <- acs_poverty_rate_v2               (ACS 5-year B17001/S1701 race iterations)
 *   acs_unemployment_rate    <- acs_unemployment_rate_v2          (ACS 5-year S2301 by race; this is NOT BLS: the tile used to say 'BLS 2023')
 *   health.uninsured         <- acs5_c27001_uninsured_pct         (ACS 5-year C27001 race iterations, all ages)
 *   acs_homeownership_rate   <- acs5_b25003_homeownership_rate    (ACS 5-year B25003 race iterations)
 *   acs_median_household_income <- acs_median_household_income_v2 (ACS 5-year B19013 race iterations)
 * The headline ids stay as before (consumers key on them). Race basis: White = White alone not Hispanic, other groups = race alone any origin
 * (ACS iteration tables), stated by each source id's registry race_basis.
 * rr = group rate / statewide rate; rate_ratio = Black / White (2 decimals, display derivatives).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCodec } from './build-geo-shards.mjs';
import { readStateShardRows } from './lib/state-parts.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const HS = path.join(DATA, 'home_stats.json');
const argv = process.argv.slice(2);

const TILES = [
  { id: 'acs_unemployment_rate', src: 'acs_unemployment_rate_v2', domain: 'workforce', label: 'Unemployment Rate', unit: 'percent_0_100' },
  { id: 'acs_poverty_rate', src: 'acs_poverty_rate_v2', domain: 'economics', label: 'Poverty Rate', unit: 'percent_0_100' },
  { id: 'health.uninsured', src: 'acs5_c27001_uninsured_pct', domain: 'health', label: 'Uninsured Rate', unit: 'percent_0_100' },
  { id: 'acs_homeownership_rate', src: 'acs5_b25003_homeownership_rate', domain: 'housing', label: 'Homeownership Rate', unit: 'percent_0_100' },
  { id: 'acs_median_household_income', src: 'acs_median_household_income_v2', domain: 'economics', label: 'Median Household Income', unit: 'usd' },
];
const GROUPS = [['white', 'White'], ['black', 'Black'], ['hispanic', 'Hispanic'], ['asian', 'Asian'], ['aian', 'AIAN'], ['nhpi', 'NHPI'], ['multiracial', 'Multiracial']];
const r2 = (x) => Math.round(x * 100) / 100;

const codec = await loadCodec();
const rows = readStateShardRows(path.join(DATA, 'geo_shards'), codec.decodeShard); // core + parts (the state shard is split)
const old = JSON.parse(fs.readFileSync(HS, 'utf8'));
const oldBy = Object.fromEntries(old.headline_indicators.map((h) => [h.id ?? h.indicator_id, h]));

const headline = []; const gaps = [];
for (const t of TILES) {
  const r = rows.filter((x) => x.indicator_id === t.src && !x.measure && typeof x.value === 'number' && !x.suppressed);
  const years = [...new Set(r.filter((x) => x.race_group === 'all').map((x) => +x.year))].sort((a, b) => a - b);
  if (!years.length) { console.error(`no all-race state value for ${t.src}`); process.exit(1); }
  const y = years[years.length - 1];
  const at = (race) => r.find((x) => x.race_group === race && +x.year === y)?.value;
  const all = at('all'), white = at('white'), black = at('black');
  if (![all, white, black].every(Number.isFinite)) { console.error(`${t.src} ${y}: missing all/white/black`); process.exit(1); }
  const rates = { ne_state_avg: { label: 'NE State Avg', rate: all, rr: 1 } };
  for (const [k, lab] of GROUPS) { const v = at(k); if (Number.isFinite(v)) rates[k] = { label: lab, rate: v, rr: r2(v / all) }; }
  headline.push({ indicator_id: t.id, domain: t.domain, label: t.label, unit: t.unit, black, white, rate_ratio: r2(black / white), vintage: `ACS 5-year ${y - 4}\u2013${y}`, source_indicator_id: t.src, rates_by_race: rates });
  gaps.push({ indicator_id: t.id, indicator_label: t.label, domain: t.domain, black_rate: black, white_rate: white, rate_ratio: r2(black / white), unit: t.unit });
}
const next = { ...old, headline_indicators: headline, topEquityGaps: gaps };
const same = JSON.stringify(old.headline_indicators) === JSON.stringify(headline) && JSON.stringify(old.topEquityGaps) === JSON.stringify(gaps);
if (argv.includes('--check')) { console.log(same ? 'home_stats headlines are current' : 'home_stats headlines are STALE (run without --check)'); for (const h of headline) { const o = oldBy[h.indicator_id]; console.log(`${h.indicator_id}: black ${o?.black} -> ${h.black}, white ${o?.white} -> ${h.white}, ${o?.vintage} -> ${h.vintage}`); } process.exit(same ? 0 : 1); }
if (!same) { fs.writeFileSync(HS + '.tmp', JSON.stringify(next, null, 2) + '\n'); fs.renameSync(HS + '.tmp', HS); }
for (const h of headline) console.log(`${h.indicator_id}: black ${oldBy[h.indicator_id]?.black} -> ${h.black}, white ${oldBy[h.indicator_id]?.white} -> ${h.white}, ${oldBy[h.indicator_id]?.vintage} -> ${h.vintage}`);
console.log(same ? 'unchanged' : 'home_stats.json headlines rewritten');
