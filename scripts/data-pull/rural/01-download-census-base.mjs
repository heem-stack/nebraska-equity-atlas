#!/usr/bin/env node
// Census Bureau base files for the classification layer: OMB CBSA delineation (list1 2023), 2020 Gazetteers (land area),
// ZCTA-county relationship, and 2020 Decennial DHC P1 (population) and P2 (urban/rural population) for NE at every level the site serves.
import fs from 'node:fs';
import path from 'node:path';
import { get, census, sha256, CACHE, RAW } from './lib/fetch.mjs';

const FILES = [
  ['cbsa_list1_2023.xlsx', 'https://www2.census.gov/programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/list1_2023.xlsx'],
  ['gaz2020_counties.zip', 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2020_Gazetteer/2020_Gaz_counties_national.zip'],
  ['gaz2020_place.zip', 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2020_Gazetteer/2020_Gaz_place_national.zip'],
  ['gaz2020_tracts.zip', 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2020_Gazetteer/2020_Gaz_tracts_national.zip'],
  ['gaz2020_zcta.zip', 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2020_Gazetteer/2020_Gaz_zcta_national.zip'],
  ['rel2020_zcta_county.txt', 'https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt'],
  ['rel2020_zcta_tract.txt', 'https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_tract20_natl.txt'],
];
const manifest = { files: {}, api: {} };
for (const [name, url] of FILES) {
  try { const b = await get(url, { cacheName: name }); manifest.files[name] = { url, bytes: b.length, sha256: sha256(b) }; console.log('ok', name, b.length); }
  catch (e) { manifest.files[name] = { url, error: e.message }; console.log('FAIL', name, e.message); }
}
// Decennial 2020 DHC: P1_001N total, P2_002N urban, P2_003N rural (exact counts). Tables confirmed per Census variables list.
const levels = {
  state: 'for=state:31',
  county: 'for=county:*&in=state:31',
  tract: 'for=tract:*&in=state:31&in=county:*',
  place: 'for=place:*&in=state:31',
  zcta: 'for=zip%20code%20tabulation%20area:*',
  county_us: 'for=county:*',
};
for (const [lvl, geo] of Object.entries(levels)) {
  try {
    const j = await census(`2020/dec/dhc?get=NAME,P1_001N,P2_002N,P2_003N&${geo}`, { cacheName: `dhc2020_p1p2_${lvl}.json` });
    manifest.api[lvl] = { rows: j.length - 1, header: j[0] };
    console.log('ok dhc', lvl, j.length - 1);
  } catch (e) { manifest.api[lvl] = { error: e.message }; console.log('FAIL dhc', lvl, e.message); }
}
fs.writeFileSync(path.join(CACHE, 'download-manifest-census-base.json'), JSON.stringify(manifest, null, 1));
