// Sidecar mapping for place-level rows: 7-digit Census place FIPS -> short name, Census full name, existing "City:<name>" key
// (geo_indicators_city.json scheme) and geo_crosswalk.json place id (city_<slug>) when one exists. For data-gap-wiring (single writer of crosswalks).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, OUT_DIR } from './_shared-hde/census.mjs';
const rd = (f) => JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), 'utf8').replace(/^\uFEFF/, ''));
const rows = rd('geo_indicators_housing_acs5_place_2019_2024.json');
const places = new Map();
for (const r of rows) places.set(r.geography_id, r.geography_name);
const city = new Set(rd('geo_indicators_city.json').map((r) => r.geography_id)); // "City:<name>"
const cw = rd('geo_crosswalk.json').filter((r) => r.geography_type === 'place');
const cwByName = new Map(cw.map((r) => [r.name.replace(/, NE$/, ''), r.geography_id]));
const out = [];
let inCity = 0, inCw = 0;
for (const [id, name] of [...places].sort()) {
  const cityKey = 'City:' + name;
  const hasCity = city.has(cityKey);
  const cwId = cwByName.get(name) ?? null;
  if (hasCity) inCity++;
  if (cwId) inCw++;
  out.push({ place_fips: id, name, city_key: hasCity ? cityKey : null, crosswalk_place_id: cwId });
}
fs.writeFileSync(path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'housing_demographics_education_place_ids.json'), JSON.stringify({ places: out.length, matched_existing_city_key: inCity, matched_crosswalk_place_id: inCw, map: out }, null, 1));
console.log({ places: out.length, inCity, inCw, existing_city_keys: city.size, crosswalk_places: cw.length });
