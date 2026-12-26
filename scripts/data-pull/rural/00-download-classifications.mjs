#!/usr/bin/env node
// Downloads the OFFICIAL public classification files into the key-free cache and writes a checksum manifest.
// All are open federal downloads (USDA ERS, Census Bureau, NCHS, HRSA, OMB via Census). Re-run is idempotent (cache).
import fs from 'node:fs';
import path from 'node:path';
import { get, sha256, RAW, CACHE } from './lib/fetch.mjs';

export const SOURCES = [
  ['rucc2023.csv', 'https://www.ers.usda.gov/media/5768/2023-rural-urban-continuum-codes.csv', 'USDA ERS Rural-Urban Continuum Codes 2023'],
  ['rucc2013.xls', 'https://www.ers.usda.gov/media/5769/2013-rural-urban-continuum-codes.xls', 'USDA ERS RUCC 2013 (cross-check, prior vintage)'],
  ['uic2024.csv', 'https://www.ers.usda.gov/media/6182/2024-urban-influence-codes.csv', 'USDA ERS Urban Influence Codes 2024'],
  ['ruca2020_tract.csv', 'https://www.ers.usda.gov/media/5443/2020-rural-urban-commuting-area-codes-census-tracts.csv', 'USDA ERS RUCA 2020 census tracts'],
  ['ruca2020_zip.csv', 'https://www.ers.usda.gov/media/5444/2020-rural-urban-commuting-area-codes-zip-codes.csv', 'USDA ERS RUCA 2020 ZIP codes'],
  ['ruca2010_tract.xlsx', 'https://www.ers.usda.gov/media/5438/2010-rural-urban-commuting-area-codes-revised-732019.xlsx', 'USDA ERS RUCA 2010 census tracts (revised 7/3/2019): the classification for ACS vintages built on 2010 tracts'],
  ['far2020_tract.xlsx', 'https://www.ers.usda.gov/media/7070/2020-far-codes-census-tracts.xlsx', 'USDA ERS FAR 2020 census tracts'],
  ['far2020_zip.xlsx', 'https://www.ers.usda.gov/media/7072/2020-far-codes-zip-codes.xlsx', 'USDA ERS FAR 2020 ZIP codes'],
];
const manifest = {};
for (const [name, url, label] of SOURCES) {
  try {
    const b = await get(url, { cacheName: name });
    manifest[name] = { url, label, bytes: b.length, sha256: sha256(b) };
    console.log('ok', name, b.length);
  } catch (e) { manifest[name] = { url, label, error: e.message }; console.log('FAIL', name, e.message); }
}
fs.writeFileSync(path.join(CACHE, 'download-manifest-ers.json'), JSON.stringify(manifest, null, 1));
