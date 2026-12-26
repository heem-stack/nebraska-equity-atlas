#!/usr/bin/env node
/**
 * census-verify / geo-check.mjs - geography identity checks against the Census API (ACS 5-year 2024 NAME):
 *   - every bridged place (public/data/geo_place_bridge.json): FIPS exists, API short name == bridge name, place class (city/village/town/CDP)
 *     in geo_crosswalk.json place_class == the suffix the Census gives the place
 *   - twin names (two Census places with the same short name, e.g. a village and a CDP): flagged, the bridge must pick the right one
 *   - tracts: every crosswalk tract exists in the 2024 tract list and sits in the county the crosswalk claims
 *   - ZCTAs: every crosswalk ZCTA exists in the 2024 ZCTA list (current ZCTA vs retired ZIP)
 * Output: <out>/geo-check.json (+ rows appended to ledger as root cause geography_id_mismatch).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SCRATCH, API, censusGet, table } from './lib/census-client.mjs';

const OUT = path.join(SCRATCH, 'out', 'geo');
fs.mkdirSync(OUT, { recursive: true });
const rd = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', f), 'utf8').replace(/^\uFEFF/, ''));
const bridge = rd('geo_place_bridge.json');
const cw = rd('geo_crosswalk.json');
const short = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');
const suffix = (n) => (n.replace(/, Nebraska$/, '').match(/ (city|village|town|CDP|borough|municipality)$/i) || [])[1] || '';

const places = table(await censusGet(`${API}/2024/acs/acs5?get=NAME,B01003_001E&for=place:*&in=state:31`));
const byFips = new Map(places.map((r) => ['31' + r.place, r]));
const byShort = new Map();
for (const r of places) { const k = short(r.NAME); (byShort.get(k) ?? byShort.set(k, []).get(k)).push(r); }
const classOf = new Map(cw.filter((r) => r.geography_type === 'place').map((r) => [r.geography_id, r.place_class]));

const issues = [];
const classNorm = (s) => ({ city: 'city', village: 'village', town: 'town', cdp: 'cdp', borough: 'borough', municipality: 'municipality' }[String(s || '').toLowerCase()] ?? String(s || '').toLowerCase());
for (const b of bridge) {
  const r = byFips.get(b.place_fips);
  if (!r) { issues.push({ kind: 'bridge_fips_not_in_2024', place: b.city_id, fips: b.place_fips, name: b.name, note: 'FIPS absent from ACS 2024 (recoded or dissolved); earlier vintages resolved by name' }); continue; }
  if (short(r.NAME) !== b.name && short(r.NAME) + ' CDP' !== b.name) issues.push({ kind: 'name_mismatch', place: b.city_id, fips: b.place_fips, bridge: b.name, api: r.NAME });
  const twins = byShort.get(b.name) || [];
  if (twins.length > 1) issues.push({ kind: 'twin_names', place: b.city_id, fips: b.place_fips, name: b.name, twins: twins.map((t) => `${t.NAME} (31${t.place})`) });
  const cls = classOf.get(b.crosswalk_id);
  if (cls !== undefined && classNorm(cls) !== classNorm(suffix(r.NAME))) issues.push({ kind: 'place_class_mismatch', place: b.crosswalk_id, fips: b.place_fips, crosswalk: cls, api: suffix(r.NAME), apiName: r.NAME });
}
const bridgedIds = new Set(bridge.map((b) => b.crosswalk_id));
const twinRows = [];
const unbridged0 = cw.filter((r) => r.geography_type === 'place' && !bridgedIds.has(r.geography_id)).map((r) => r.geography_id);
for (const id of unbridged0) {
  const twin = id.replace(/_cdp$/, '');
  const nm = cw.find((r) => r.geography_id === id)?.name ?? id;
  twinRows.push({ id, twin: bridgedIds.has(twin) ? twin : null, name: nm });
}
const unbridged = cw.filter((r) => r.geography_type === 'place' && !bridge.some((b) => b.crosswalk_id === r.geography_id)).map((r) => r.geography_id);

const tracts = table(await censusGet(`${API}/2024/acs/acs5?get=NAME,B01003_001E&for=tract:*&in=state:31&in=county:*`));
const tractSet = new Map(tracts.map((r) => ['31' + r.county + r.tract, r.county]));
const tractIssues = cw.filter((r) => r.geography_type === 'tract' && !tractSet.has(r.geography_id)).map((r) => r.geography_id);
const tractCounty = cw.filter((r) => r.geography_type === 'tract' && tractSet.has(r.geography_id) && r.parent_county && tractSet.get(r.geography_id) !== r.parent_county).map((r) => r.geography_id);
const zctas = table(await censusGet(`${API}/2024/acs/acs5?get=NAME,B01003_001E&for=zip%20code%20tabulation%20area:*`));
const zset = new Set(zctas.map((r) => r['zip code tabulation area']));
const zIssues = cw.filter((r) => r.geography_type === 'zcta' && !zset.has(r.geography_id)).map((r) => r.geography_id);
const countyNames = table(await censusGet(`${API}/2024/acs/acs5?get=NAME&for=county:*&in=state:31`));

const res = {
  generatedAt: new Date().toISOString(), places: { bridged: bridge.length, api2024: places.length, unbridgedCrosswalkPlaces: unbridged, issues, byKind: issues.reduce((a, i) => ((a[i.kind] = (a[i.kind] || 0) + 1), a), {}) },
  tracts: { crosswalk: cw.filter((r) => r.geography_type === 'tract').length, api2024: tracts.length, crosswalkNotInApi2024: tractIssues, wrongCounty: tractCounty },
  zcta: { crosswalk: cw.filter((r) => r.geography_type === 'zcta').length, crosswalkNotInApi2024: zIssues }, counties: { api: countyNames.length, crosswalk: cw.filter((r) => r.geography_type === 'county').length },
};
fs.writeFileSync(path.join(OUT, 'geo-check.json'), JSON.stringify(res, null, 1));
// ledger rows for identity problems (served-value comparison does not apply)
const rows = [];
for (const i of issues) if (i.kind !== 'bridge_fips_not_in_2024') rows.push({ series_id: `geo:${i.kind}`, indicator_id: '(geography identity)', geo_level: 'place', geo_id: i.place, race: '', year: 2024, served_value: i.bridge ?? i.crosswalk ?? i.name ?? '', api_value: i.api ?? (i.twins ? i.twins.join(' | ') : ''), api_moe: null, abs_diff: null, rel_diff: null, root_cause: 'geography_id_mismatch', severity: i.kind === 'twin_names' ? 'medium' : 'high', pipeline_step: 'scripts/data-pull/wiring/build-place-bridge.mjs / build-place-class.mjs', proposed_fix: 'correct the place id / class mapping; regenerate crosswalk', note: i.note || '', source_file: 'geo_place_bridge.json / geo_crosswalk.json', status: 'mismatch' });
for (const t of twinRows) rows.push({ series_id: 'geo:duplicate_place_twin', indicator_id: '(geography identity)', geo_level: 'place', geo_id: t.id, race: '', year: 2024, served_value: t.name, api_value: t.twin ? `ACS data is served under ${t.twin}` : 'ACS publishes this place but no ACS rows are served under any id', api_moe: null, abs_diff: null, rel_diff: null, root_cause: 'geography_id_mismatch', severity: 'high', pipeline_step: 'scripts/data-pull/wiring/build-place-bridge.mjs + geo_crosswalk.json (place ids)', proposed_fix: t.twin ? `drop or redirect ${t.id} to ${t.twin} (search/results land on an empty twin page)` : 'bridge the place id to its Census FIPS and serve its ACS rows (the name was truncated: Boys Town -> Boys)', note: 'crosswalk place without ACS rows in the shard tree', source_file: 'geo_crosswalk.json', status: 'mismatch' });
for (const t of tractIssues) rows.push({ series_id: 'geo:tract_not_in_api', indicator_id: '(geography identity)', geo_level: 'tract', geo_id: t, race: '', year: 2024, served_value: t, api_value: '', root_cause: 'geography_id_mismatch', severity: 'medium', pipeline_step: 'geo_crosswalk.json', proposed_fix: 'tract is not in ACS 2024 (2020 boundaries): label the geography vintage', note: '', source_file: 'geo_crosswalk.json', status: 'mismatch' });
for (const t of zIssues) rows.push({ series_id: 'geo:zcta_not_in_api', indicator_id: '(geography identity)', geo_level: 'zcta', geo_id: t, race: '', year: 2024, served_value: t, api_value: '', root_cause: 'geography_id_mismatch', severity: 'medium', pipeline_step: 'geo_crosswalk.json / geo_zip_crosswalk.json', proposed_fix: 'ZCTA absent from ACS 2024: retired/zip-only; flag on-site', note: '', source_file: 'geo_crosswalk.json', status: 'mismatch' });
fs.writeFileSync(path.join(OUT, 'ledger.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
fs.writeFileSync(path.join(OUT, 'counts.json'), JSON.stringify({ cells: { 'geo|places|place|2024|_n': bridge.length, 'geo|places|place|2024|match': bridge.length - rows.filter((r) => r.geo_level === 'place').length }, coverageMissing: {}, notPublished: {}, specUnresolved: {}, unmappedPlaces: {}, moeOff: {}, placeIdRecoded: {} }));
console.log(JSON.stringify({ placeIssuesByKind: res.places.byKind, unbridged: unbridged.length, tractNotInApi: tractIssues.length, tractWrongCounty: tractCounty.length, zctaNotInApi: zIssues.length }));
