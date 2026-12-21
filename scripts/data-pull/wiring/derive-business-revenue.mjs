#!/usr/bin/env node
/**
 * derive-business-revenue.mjs -- turns the legacy, deliberately-unwired
 * geo_indicators_economics__business_revenue.json (16,686 rows, measure "recperfirm": receipts per firm)
 * into a clean ADDITIVE file the site can show.
 *
 * WHY it was unwired: every (geo, race, year) cell carried ~40-50 rows (19 NAICS sectors x firm-type 0/1/2
 * x detailed race codes) with nothing marking which is "the" value, so the page rendered an arbitrary one.
 * HOW it is resolved here, deterministically: keep ONLY the all-industries (industry '00'), all-firm-types
 * (firm_type01 '0'), all-sexes (sex '0'), all-nativity (immig '0') slice, and only the broad race groups
 * (racethd == raceth + '00'). That leaves exactly one row per (geography, year, race group): verified, 0
 * duplicate keys. Nothing else in the legacy file is changed or deleted.
 *
 *   node scripts/data-pull/wiring/derive-business-revenue.mjs
 * Output: public/data/geo_indicators_economics_business_revenue_allfirms.json
 *   indicator_id nea_business_revenue_per_firm_all, unit usd (dollars of receipts per firm)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'data');
const rd = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));
const src = rd('geo_indicators_economics__business_revenue.json');
const bridge = new Map(rd('geo_place_bridge.json').map((b) => [b.place_fips, b]));
const RACE = { '00': ['all', 'All'], '01': ['white', 'White'], '02': ['black', 'Black'], '03': ['hispanic', 'Latino'], '05': ['aian', 'Native American'], '06': ['multiracial', 'Mixed/other'], '07': ['people_of_color', 'People of color'], '08': ['asian', 'Asian American'], '09': ['nhpi', 'Pacific Islander'] };
const NE_COUNTY = new Set(Array.from({ length: 93 }, (_, i) => '31' + String(1 + i * 2).padStart(3, '0')));

const out = []; const seen = new Set(); const stat = { kept: 0, dropGeo: 0, dropDup: 0, dropRace: 0 };
for (const r of src) {
  if (r.industry !== '00' || r.firm_type01 !== '0' || r.sex !== '0' || r.immig !== '0') continue;
  if (r.racethd !== r.raceth + '00' || !RACE[r.raceth]) { stat.dropRace++; continue; }
  const gt = String(r.geo_type); const code = String(r.geo_code_long);
  let level, id, name = r.GEO_NAME;
  // 'us' and 'cbsa' rows are not geographies the atlas serves (no shard level): verify-shards fails on them
  if (gt === '01') { stat.dropGeo++; continue; }
  else if (gt === '02') { level = 'state'; id = '31'; }
  else if (gt === '04') { id = code.slice(-5); level = 'county'; if (!NE_COUNTY.has(id)) { stat.dropGeo++; continue; } }
  else if (gt === '07') { const b = bridge.get(code.slice(-7)); if (!b) { stat.dropGeo++; continue; } level = 'place'; id = b.city_id; name = b.name; }
  else if (gt === '03') { stat.dropGeo++; continue; }
  else { stat.dropGeo++; continue; }
  const v = Number(r.value);
  if (!Number.isFinite(v)) continue;
  const key = [id, r.year, r.raceth].join('|');
  if (seen.has(key)) { stat.dropDup++; continue; }
  seen.add(key);
  const [race_group, raceth_label] = RACE[r.raceth];
  // an exact 0 receipts-per-firm is the Census 'not published' placeholder (every 2017-2022 cell), not a value
  const zero = v === 0;
  const row = { indicator_id: 'nea_business_revenue_per_firm_all', indicator: 'Average business revenue per firm', domain: 'economics', geography_id: id, geography_level: level, geography_name: name, race_group, raceth_label, value: zero ? null : Math.round(v * 100) / 100, unit: 'usd', year: Number(r.year), suppressed: zero, source: 'Census Survey of Business Owners / Annual Business Survey (legacy export)' };
  if (zero) row.suppression_reason = 'not_published';
  out.push(row);
  stat.kept++;
}
const byYear = {};
for (const r of out) if (r.value !== null) (byYear[r.year] ??= []).push(r.value);
for (const [y, a] of Object.entries(byYear)) { a.sort((p, q) => p - q); console.log(`  ${y}: ${a.length} rows, median $${a[Math.floor(a.length / 2)].toLocaleString()}`); }
console.log('kept', stat.kept, 'dropped (non-NE geo)', stat.dropGeo, 'dup', stat.dropDup, 'non-broad race', stat.dropRace);
fs.writeFileSync(path.join(DATA, 'geo_indicators_economics_business_revenue_allfirms.json'), JSON.stringify(out, null, 1));
console.log('wrote public/data/geo_indicators_economics_business_revenue_allfirms.json');
