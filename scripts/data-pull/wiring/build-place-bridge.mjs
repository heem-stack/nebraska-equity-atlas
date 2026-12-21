#!/usr/bin/env node
/**
 * build-place-bridge.mjs -- reconciles Census place FIPS (7-digit, e.g. 3137000 = Omaha) with the
 * place id scheme the /results page can actually search by.
 *
 * WHY: the sidebar's City search sends `geo=City:<Name>&geoType=city`, and results-client.tsx's
 * row filter matches place rows on `geography_id === 'City:<Name>'` (or name/slug forms of it).
 * A row whose geography_id is a bare Census place FIPS ("3137000") is NEVER reachable from a
 * city search. Existing city files (geo_indicators_city.json, geo_city_data.json) use
 * `City:<Name>`; geo_crosswalk.json uses `city_<slug>`. This script writes the bridge so
 * pull scripts can emit `geography_id: 'City:<Name>'` (+ `place_fips`) deterministically.
 *
 * OUTPUTS (idempotent):
 *   public/data/geo_place_bridge.json   NEW file: [{place_fips, name, city_id, crosswalk_id, in_crosswalk}]
 *   public/data/geo_crosswalk.json      APPENDS place entries missing from it (never edits/removes
 *                                       an existing entry; preserves BOM, CRLF and indentation)
 *
 * INPUT: place FIPS -> name pairs from every public/data/geo_indicators_*_place_*.json (written by
 * the domain pull scripts from the Census API; geography_name is the Census NAME with the
 * " city"/" village"/" town" suffix already stripped, CDPs keep " CDP").
 *
 *   node scripts/data-pull/wiring/build-place-bridge.mjs            # write
 *   node scripts/data-pull/wiring/build-place-bridge.mjs --dry-run  # report only
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '..', '..', '..', 'public', 'data');
const dry = process.argv.includes('--dry-run');
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));

const norm = (s) => s.toLowerCase().replace(/, ne$/, '').replace(/ (city|village|town|cdp)$/, '').replace(/[^a-z0-9]/g, '');
const slug = (name) => 'city_' + name.toLowerCase().replace(/\s+/g, '_');

// 1. FIPS -> name from all place-level pull outputs
const fipsName = new Map();
for (const f of fs.readdirSync(DATA)) {
  if (!/^geo_indicators_.*_place_.*\.json$/.test(f)) continue;
  for (const r of readJson(f)) {
    const fips = String(r.place_fips ?? r.geo_code_long ?? r.geography_id ?? '');
    const name = r.geography_name;
    if (/^31\d{5}$/.test(fips) && name && !fipsName.has(fips)) fipsName.set(fips, name);
  }
}
if (fipsName.size === 0) { console.error('No place-level pull outputs found; nothing to bridge.'); process.exit(1); }

// 2. existing crosswalk places
const xwPath = path.join(DATA, 'geo_crosswalk.json');
const xwText = fs.readFileSync(xwPath, 'utf8');
const xw = JSON.parse(xwText.replace(/^\uFEFF/, ''));
const xwPlaces = xw.filter((r) => r.geography_type === 'place');
const byNorm = new Map();
for (const r of xwPlaces) { const k = norm(r.name); if (!byNorm.has(k)) byNorm.set(k, r); }

// 3. bridge
const bridge = [];
const toAdd = [];
for (const [fips, name] of [...fipsName].sort()) {
  const hit = byNorm.get(norm(name));
  let displayName = name;
  let crosswalkId;
  if (hit) {
    displayName = hit.name.replace(/, NE$/, '');
    crosswalkId = hit.geography_id;
  } else {
    crosswalkId = slug(name);
    toAdd.push({ geography_id: crosswalkId, name: `${name}, NE` });
  }
  bridge.push({ place_fips: fips, name: displayName, city_id: `City:${displayName}`, crosswalk_id: crosswalkId, in_crosswalk: !!hit });
}
// duplicate city_ids would make two places indistinguishable in search: fail loudly
const dup = bridge.map((b) => b.city_id).filter((c, i, a) => a.indexOf(c) !== i);
if (dup.length) console.warn('WARNING duplicate city_id (disambiguate by hand):', [...new Set(dup)]);

console.log(`place FIPS from pull outputs: ${fipsName.size}`);
console.log(`already in geo_crosswalk.json: ${bridge.filter((b) => b.in_crosswalk).length}`);
console.log(`missing from geo_crosswalk.json (to append): ${toAdd.length}`);
console.log(toAdd.map((t) => t.name).join('; '));
if (dry) process.exit(0);

// 4. write bridge (new file)
fs.writeFileSync(path.join(DATA, 'geo_place_bridge.json'), JSON.stringify(bridge, null, 1));

// 5. append missing places to crosswalk textually, matching its PowerShell-style formatting
if (toAdd.length) {
  const existing = new Set(xw.map((r) => r.geography_id));
  const fresh = toAdd.filter((t) => !existing.has(t.geography_id));
  const eol = xwText.includes('\r\n') ? '\r\n' : '\n';
  const block = fresh.map((t) => [
    '    {',
    `        "geography_id":  ${JSON.stringify(t.geography_id)},`,
    '        "geography_type":  "place",',
    `        "name":  ${JSON.stringify(t.name)},`,
    '        "parent_county":  "",',
    '        "parent_cbsa":  ""',
    '    }',
  ].join(eol)).join(',' + eol);
  const closeIdx = xwText.lastIndexOf(']');
  const head = xwText.slice(0, closeIdx).replace(/\s+$/, '');
  fs.writeFileSync(xwPath, head + ',' + eol + block + eol + ']' + (xwText.endsWith(eol) ? eol : ''));
  // verify it still parses and grew by exactly fresh.length
  const after = JSON.parse(fs.readFileSync(xwPath, 'utf8').replace(/^\uFEFF/, ''));
  if (after.length !== xw.length + fresh.length) throw new Error('crosswalk append verification failed');
  console.log(`appended ${fresh.length} places; crosswalk now ${after.length} entries`);
}
console.log('wrote public/data/geo_place_bridge.json');
