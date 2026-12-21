#!/usr/bin/env node
/**
 * gen-registry-entries.mjs -- prints literal ADDITIONAL_DATA_FILES entries for new files, so
 * lib/data-registry.ts stays a list of plain object literals (scripts/audits/extract-wiring.mjs
 * reads it as text; computed entries would be invisible to check-duplicates).
 *
 *   node scripts/data-pull/wiring/gen-registry-entries.mjs '<filename regex>' <manifest path> [--source "..."]
 *   e.g. node scripts/data-pull/wiring/gen-registry-entries.mjs '^geo_indicators_(housing|demographics|education)_(acs5|dec|pep|hud)' scripts/data-pull/manifests/housing_demographics_education.json
 *
 * domain  = token after geo_indicators_ in the filename
 * geoLevels = from the filename: statecounty -> state,county ; place ; zcta ; tract ; dec/pep -> state,county(,place,tract) read from the rows
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, rowsOf } from '../lib/results-path.mjs';

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'data');
const [, , rx, manifest] = process.argv;
if (!rx || !manifest) { console.error('usage: gen-registry-entries.mjs <regex> <manifest>'); process.exit(2); }
const re = new RegExp(rx);
const out = [];
for (const f of fs.readdirSync(DATA).filter((x) => re.test(x) && x.endsWith('.json')).sort()) {
  const domain = f.match(/^geo_indicators_(criminal_justice|social_justice|social_services|[a-z]+)_/)?.[1];
  const levels = new Set();
  for (const r of rowsOf(readJson(path.join(DATA, f)))) levels.add(String(r.geography_level ?? r.geo_type ?? '').toLowerCase());
  const geoLevels = ['us', 'state', 'cbsa', 'county', 'place', 'zcta', 'tract'].filter((l) => levels.has(l));
  out.push(`  { url: '/data/${f}', domain: '${domain}', shard: true, geoLevels: [${geoLevels.map((l) => `'${l}'`).join(', ')}], provenance: { source: 'Census API / HUD (see manifest)', vintage: '${(f.match(/(\d{4}(?:_\d{4})?)\.json$/) ?? [])[1] ?? ''}', manifest: '${manifest}' } },`);
}
console.log(out.join('\n'));
console.error(`${out.length} entries`);
