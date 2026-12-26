#!/usr/bin/env node
// Post-step for the rural_sources staged files (idempotent; run after the source scripts, build-manifest.mjs runs it first):
//  1. ONE label per indicator id (gate LABEL_CONFLICT): per-race wording lives in race_group / raceth_label; the original per-row wording is kept
//     in the row field race_detail.
//  2. drops rural_ccd_enrollment_all_locales (an exact duplicate of the existing ccd_enrollment_students county series: 11,160 of 11,160 cells equal).
// Rows are rewritten only when something changes (atomic temp-then-rename).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const D = (f) => path.join(ROOT, 'public/data', f);
export const CANON = {
  rural_ers_population_2020: 'Population by race and ethnicity (2020 Census count, via USDA ERS Atlas)',
  rural_ers_veterans_race_share: 'Percent of veterans in the racial or ethnic group (ACS 2017-21 via USDA ERS Atlas; no margin of error published)',
  rural_ers_population_change_2010_2020: 'Population change rate 2010 to 2020 (percent, via USDA ERS Atlas)',
  rural_nass_ag_operators: 'Farm operators (Census of Agriculture, operators 2007-2012)',
  rural_nass_ag_producers: 'Farm producers (Census of Agriculture)',
};
const FILES = ['geo_indicators_rural_ers_atlas_county_2010_2021.json', 'geo_indicators_rural_nass_census_ag_2007_2022.json', 'geo_indicators_rural_nass_census_ag_2007_2022_suppressed.json', 'geo_indicators_rural_ccd_locale_county_2010_2024.json'];
export function normalize() {
  const out = {};
  for (const f of FILES) {
    if (!fs.existsSync(D(f))) continue;
    let rows = JSON.parse(fs.readFileSync(D(f), 'utf8')); let changed = 0, dropped = 0;
    const kept = [];
    for (const r of rows) {
      if (r.indicator_id === 'rural_ccd_enrollment_all_locales') { dropped++; continue; }
      const c = CANON[r.indicator_id];
      if (c) {
        const orig = r.indicator ?? r.label;
        if (orig !== c) { r.race_detail = r.race_detail ?? orig; if ('indicator' in r) r.indicator = c; else r.label = c; changed++; }
      }
      kept.push(r);
    }
    if (changed || dropped) { const tmp = D(f) + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(kept)); fs.renameSync(tmp, D(f)); }
    out[f] = { relabelled: changed, dropped, rows: kept.length };
  }
  return out;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(normalize(), null, 1));
