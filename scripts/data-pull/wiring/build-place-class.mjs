#!/usr/bin/env node
/**
 * build-place-class.mjs -- writes `place_class` ("city" | "village" | "CDP" | null) onto every `place` entry of
 * public/data/geo_crosswalk.json, so the Analyze app can say "city", "village" or "CDP" without a table in code
 * (lib/analyze-places.ts geoKind reads the field; the stopgap lib/analyze-place-class.ts is gone).
 *
 * SOURCE OF TRUTH: the Census class that the place-level pull outputs carry in `geography_name`'s suffix
 * ("McCook city", "Boys Town village", "Chalco CDP", also "...village, Nebraska" in the ACS-1 files). The raw files are
 * public/data/geo_indicators_*place*.json (rows with geo_type/geography_level "place"; ids "City:<Name>").
 *   - the crosswalk id of a raw id is  "city_" + lower-case name with spaces -> "_"   ("City:Fort Calhoun" -> city_fort_calhoun)
 *   - a name WITHOUT the lower-case suffix ("Mason City", "Bellwood") says nothing: only the Census suffix counts
 *   - one class per place per YEAR; across years the NEWEST year wins; a place whose class differs across years is reported
 *     (Preston, Seneca CDP) for the data owner
 *   - a crosswalk place with no row in any raw file gets "CDP" when its id ends "_cdp" (the twin "X CDP, NE" of "X, NE": its name
 *     says CDP), otherwise null (nothing in the files says what it is: Boys Town)
 *
 * R-2 (p2-integrate, item a13): the class is cross-checked against the Census API NAME suffix of the newest ACS 5-year vintage
 * (scripts/data-pull/manifests/census_place_names.json, written by read-census-place-names.mjs; place FIPS from geo_place_bridge.json): a
 * disagreement is an error. Preston changed village -> CDP between ACS 2018-2022 and 2019-2023 and Seneca is a CDP in every vintage, so the
 * newest-year rule is right for both. A place whose crosswalk `name` is not the Census name (only Boys Town: the pipeline's key is the truncated
 * "Boys", and the validator and the shard ids resolve places by that name, so `name` and the id must not change) gets `display_name`
 * ("Boys Town, NE") for readers; `name` stays the machine key.
 *
 * The crosswalk's place entries are the only thing edited: the field is appended after parent_cbsa, no entry is added, removed
 * or re-ordered, and every non-place entry is byte-for-byte unchanged (the file is compact JSON that round-trips through
 * JSON.stringify; the script refuses to run if it does not).
 *
 *   node scripts/data-pull/wiring/build-place-class.mjs             write geo_crosswalk.json (+ the report below)
 *   node scripts/data-pull/wiring/build-place-class.mjs --dry-run   print the summary, write nothing
 *   node scripts/data-pull/wiring/build-place-class.mjs --check     exit 1 when geo_crosswalk.json differs from what the sources give
 *   node scripts/data-pull/wiring/build-place-class.mjs --revert    remove the field again (exact inverse; the file is byte-identical to before)
 *
 * Idempotent. Report: scripts/data-quality/reports/place-class.json (counts, class changes across years, conflicts, ids with no class).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const DATA = path.join(ROOT, 'public', 'data');
const XW = path.join(DATA, 'geo_crosswalk.json');
const REPORT = path.join(ROOT, 'scripts', 'data-quality', 'reports', 'place-class.json');
const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const CHECK = argv.includes('--check');
const REVERT = argv.includes('--revert');

const CLASSES = ['city', 'village', 'CDP'];
const SUFFIX = /\s(city|village|CDP)(?:,\s*Nebraska)?$/;
const crosswalkId = (rawId) => 'city_' + rawId.replace(/^City:/, '').toLowerCase().replace(/\s+/g, '_');

// ── the crosswalk ────────────────────────────────────────────────────────────
const text = fs.readFileSync(XW, 'utf8');
if (text.charCodeAt(0) === 0xfeff) throw new Error('geo_crosswalk.json has a BOM: this generator expects the compact LF file');
const xw = JSON.parse(text);
if (JSON.stringify(xw) !== text) throw new Error('geo_crosswalk.json is not compact JSON that round-trips; refusing to rewrite it');
const places = xw.filter((r) => r.geography_type === 'place');

if (REVERT) {
  let n = 0;
  for (const r of places) if ('place_class' in r || 'display_name' in r) { delete r.place_class; delete r.display_name; n++; }
  console.log(`removed place_class from ${n} place entries`);
  if (!DRY) fs.writeFileSync(XW, JSON.stringify(xw));
  process.exit(0);
}

// ── the raw place files: class per place per year ─────────────────────────────
const byPlace = new Map(); // crosswalk id -> Map(year -> Set(class))
let files = 0;
for (const f of fs.readdirSync(DATA).sort()) {
  if (!/^geo_indicators_.*place.*\.json$/.test(f)) continue;
  const rows = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(rows)) continue;
  let used = false;
  for (const r of rows) {
    if ((r.geo_type ?? r.geography_level) !== 'place') continue;
    const id = String(r.geography_id ?? '');
    if (!id.startsWith('City:')) continue;
    used = true;
    const m = SUFFIX.exec(String(r.geography_name ?? ''));
    if (!m) continue;
    const y = Number(r.year);
    const years = byPlace.get(crosswalkId(id)) ?? new Map();
    const set = years.get(y) ?? new Set();
    set.add(m[1]);
    years.set(y, set);
    byPlace.set(crosswalkId(id), years);
  }
  if (used) files++;
}

const sourceClass = new Map(); // id -> class of the newest year
const changed = []; // class differs across years
const conflicts = []; // two classes in ONE year
for (const [id, years] of byPlace) {
  const ys = [...years.keys()].sort((a, b) => a - b);
  for (const y of ys) if (years.get(y).size > 1) conflicts.push({ id, year: y, classes: [...years.get(y)].sort() });
  const seq = ys.map((y) => ({ year: y, class: [...years.get(y)].sort().join('/') }));
  if (new Set(seq.map((s) => s.class)).size > 1) {
    const runs = [];
    for (const s of seq) if (!runs.length || runs[runs.length - 1].class !== s.class) runs.push({ class: s.class, from: s.year, to: s.year }); else runs[runs.length - 1].to = s.year;
    changed.push({ id, runs, used: seq[seq.length - 1].class });
  }
  // newest year; a year with two classes keeps the one the CDP/city/village order lists last (never the case in the newest year today)
  const last = [...years.get(ys[ys.length - 1])].sort((a, b) => CLASSES.indexOf(a) - CLASSES.indexOf(b));
  sourceClass.set(id, last[last.length - 1]);
}

const xwIds = new Set(places.map((r) => r.geography_id));
const orphans = [...sourceClass.keys()].filter((id) => !xwIds.has(id));
if (orphans.length) throw new Error(`raw place ids with no crosswalk entry (run build-place-bridge.mjs first): ${orphans.join(', ')}`);

// ── Census API NAME (newest vintage) per crosswalk place, via the place bridge ──
const CENSUS = path.join(ROOT, 'scripts', 'data-pull', 'manifests', 'census_place_names.json');
const BRIDGE = path.join(DATA, 'geo_place_bridge.json');
const censusById = new Map(); // crosswalk id -> { name (without ", Nebraska"), cls }
if (fs.existsSync(CENSUS) && fs.existsSync(BRIDGE)) {
  const cn = JSON.parse(fs.readFileSync(CENSUS, 'utf8')).places;
  const br = JSON.parse(fs.readFileSync(BRIDGE, 'utf8').replace(/^\uFEFF/, '')); const brRows = Array.isArray(br) ? br : Object.values(br).find(Array.isArray) ?? [];
  for (const e of brRows) {
    const byYear = cn[e.place_fips]; if (!byYear) continue;
    const full = byYear[Object.keys(byYear).sort().at(-1)].replace(/, Nebraska$/, ''); const m = SUFFIX.exec(full);
    censusById.set(e.crosswalk_id, { name: full, cls: m ? m[1] : null });
  }
}

// ── assign ────────────────────────────────────────────────────────────────────
const how = { source: 0, cdp_twin: 0, none: 0 };
const noClass = [];
const cdpNameDisagree = [];
const censusDisagree = [];
const displayNames = [];
const out = xw.map((r) => {
  if (r.geography_type !== 'place') return r;
  let cls = sourceClass.get(r.geography_id) ?? null;
  if (cls) how.source++;
  else if (/_cdp$/.test(r.geography_id)) { cls = 'CDP'; how.cdp_twin++; }
  else { how.none++; noClass.push(r.geography_id); }
  if (/\bCDP\b/.test(r.name) && cls !== 'CDP') cdpNameDisagree.push(r.geography_id);
  const { place_class: _old, display_name: _dn, ...rest } = r; // re-running replaces the fields in place (key order: after parent_cbsa)
  const cen = censusById.get(r.geography_id);
  if (cen && cen.cls && cls !== cen.cls) censusDisagree.push({ id: r.geography_id, assigned: cls, census: cen.name });
  // reader-facing name: the Census name when the crosswalk name is not it ("Boys, NE" -> "Boys Town, NE"); nothing is added for the 592 places whose names agree
  const stem = (n) => n.replace(/, NE$/, '').replace(/, Nebraska$/, '');
  const censusShort = cen ? stem(cen.name).replace(SUFFIX, '') : null;
  const dn = cen && censusShort && stem(r.name) !== censusShort && stem(r.name) !== stem(cen.name) ? `${censusShort}, NE` : null;
  if (dn) displayNames.push({ id: r.geography_id, name: r.name, display_name: dn, census: cen.name });
  return dn ? { ...rest, place_class: cls, display_name: dn } : { ...rest, place_class: cls };
});
if (censusDisagree.length) throw new Error(`place_class disagrees with the Census API NAME suffix (newest vintage): ${censusDisagree.map((d) => `${d.id} ${d.assigned} vs "${d.census}"`).join('; ')}`);
if (out.length !== xw.length) throw new Error('entry count changed');
if (cdpNameDisagree.length) throw new Error(`name says CDP but the sources say otherwise: ${cdpNameDisagree.join(', ')}`);

const tally = {};
for (const r of out) if (r.geography_type === 'place') tally[r.place_class ?? 'null'] = (tally[r.place_class ?? 'null'] ?? 0) + 1;
const report = {
  _doc: 'Generated by scripts/data-pull/wiring/build-place-class.mjs. place_class of every geo_crosswalk.json place entry; see the script header for the rules.',
  placeEntries: places.length,
  crosswalkEntries: xw.length,
  rawPlaceFilesRead: files,
  rawPlaceIds: sourceClass.size,
  assigned: how,
  byClass: tally,
  classChangedAcrossYears: changed,
  twoClassesInOneYear: conflicts,
  censusChecked: censusById.size,
  displayNames,
  noClass,
};
console.log(`raw place files ${files}, raw place ids ${sourceClass.size}; crosswalk place entries ${places.length} of ${xw.length}`);
console.log(`class from the files ${how.source}, from the _cdp name ${how.cdp_twin}, none ${how.none} (${noClass.join(', ')})`);
console.log('by class', tally);
console.log(`Census NAME check: ${censusById.size} places compared, 0 disagreements; display_name added to ${displayNames.length} (${displayNames.map((d) => `${d.id} -> ${d.display_name}`).join(', ') || 'none'})`);
console.log('class changed across years:', changed.map((c) => `${c.id} ${c.runs.map((x) => `${x.class} ${x.from}-${x.to}`).join(' -> ')}`).join(' | ') || 'none');

const next = JSON.stringify(out);
if (CHECK) {
  if (next !== text) { console.error('geo_crosswalk.json is NOT current: run node scripts/data-pull/wiring/build-place-class.mjs'); process.exit(1); }
  const rep = fs.existsSync(REPORT) ? fs.readFileSync(REPORT, 'utf8') : '';
  if (rep !== JSON.stringify(report, null, 1) + '\n') { console.error('scripts/data-quality/reports/place-class.json is NOT current'); process.exit(1); }
  console.log('geo_crosswalk.json place_class is current');
  process.exit(0);
}
if (DRY) process.exit(0);
if (next !== text) fs.writeFileSync(XW, next);
fs.writeFileSync(REPORT, JSON.stringify(report, null, 1) + '\n');
console.log(next === text ? 'geo_crosswalk.json already current' : `wrote geo_crosswalk.json (${text.length} -> ${next.length} bytes, +${next.length - text.length})`);
console.log('wrote scripts/data-quality/reports/place-class.json');
