#!/usr/bin/env node
// Builds scripts/data-pull/rural/reports/crosswalk-merge-proposal.json: for every geo_crosswalk.json entry, the exact rural fields stat-datawriter
// should append (after place_class, as build-place-class.mjs does). Does NOT touch geo_crosswalk.json (stat-datawriter owns that merge).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/fetch.mjs';
const C = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/geo_rural_classification.json'), 'utf8'));
const xw = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/geo_crosswalk.json'), 'utf8'));
const out = {}; const missing = [];
for (const e of xw) {
  const id = e.geography_id; let src = null, f = null;
  if (e.geography_type === 'county') { src = C.counties[id]; if (src) f = { rural_primary: src.flags.rural_primary, rucc2023: src.rucc2023, omb2023: src.omb2023, nchs2023: src.nchs2023, census_class: src.census_class, frontier_ne: src.flags.frontier_ne, size_class: src.size_class }; }
  else if (e.geography_type === 'place') { src = C.places[id]; if (src?.flags) f = { rural_primary: src.flags.rural_primary, rucc2023: src.county_rucc2023, omb2023: src.county_omb2023, census_class: src.census_class ?? null, size_class: src.size_class ?? null, county_frontier_ne: src.flags.county_frontier_ne ?? null, ...(e.parent_county ? {} : { parent_county: src.primary_county }) }; }
  else if (e.geography_type === 'zcta') { src = C.zctas[id]; if (src?.flags && src.dominant_county) f = { rural_primary: src.flags.rural_primary, rucc2023: src.county_rucc2023, omb2023: src.county_omb2023, ruca2020: src.ruca2020_zip_primary, census_class: src.census_class, size_class: src.size_class, county_frontier_ne: src.flags.county_frontier_ne, ...(e.parent_county ? {} : { parent_county: src.dominant_county }) }; else if (src) f = { ruca2020: src.ruca2020_zip_primary ?? null, note: 'no 2020 ZCTA' }; }
  else if (e.geography_type === 'tract') { src = e.legacy ? C.legacy_tracts[id] : C.tracts[id]; if (src) f = e.legacy ? { rural_primary: src.flags.rural_primary, rucc2023: src.county_rucc2023, omb2023: src.county_omb2023 } : { rural_primary: src.flags.rural_primary, rucc2023: src.county_rucc2023, omb2023: src.county_omb2023, ruca2020: src.ruca2020_primary, census_class: src.census_class, far_level4: src.flags.frontier_far_level4 }; }
  if (f) out[`${e.geography_type}:${id}`] = f; else missing.push(`${e.geography_type}:${id}`);
}
fs.writeFileSync(path.join(ROOT, 'scripts/data-pull/rural/reports/crosswalk-merge-proposal.json'), JSON.stringify({ note: 'Proposed fields per crosswalk entry (key geography_type:geography_id). Append in this order after place_class; do not re-derive codes. Entries without a Census-based code are listed in `missing`.', entries: Object.keys(out).length, missing, fields: out }));
console.log('entries', Object.keys(out).length, 'missing', missing.length);
