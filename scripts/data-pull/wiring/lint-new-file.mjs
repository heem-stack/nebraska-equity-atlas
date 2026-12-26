#!/usr/bin/env node
/**
 * lint-new-file.mjs -- pre-wiring gate for a new public/data/geo_indicators_*.json file.
 *
 *   node scripts/data-pull/wiring/lint-new-file.mjs geo_indicators_housing_acs5_place_2019_2024.json [more files...]
 *
 * Checks (the validation gates from the data-gap brief, plus the rules in WIRING_CONVENTIONS.md):
 *   LABEL      every indicator_id has a human-readable label field
 *   LEVEL      every row has geography_level / geo_type recognised by classifyGeoLevel
 *   PLACE_ID   place rows use `City:<Name>` ids that exist in geo_place_bridge.json (reachable by city search)
 *   GEO_ID     county ids are real NE FIPS; zcta ids are in geo_crosswalk; tract ids are in geo_crosswalk
 *   RACE       race resolves to a canonical slug via the page's own mapRaw logic
 *   DUP_KEY    zero duplicate (indicator, geo, year, race, measure) keys
 *   SCALE      per indicator_id: unit/scale consistent (percent ids stay within 0-100; no id mixes units)
 *   RANGE      plausibility: negative values on count/rate ids, percent > 100, unemployment > 60
 *   COMPARE    share of (geo,year) cells that have black AND all/white (rate-ratio capable)
 * Exit code 1 if any hard gate (LABEL, LEVEL, PLACE_ID, GEO_ID, RACE, DUP_KEY, SCALE) fails.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadResultsPath, readJson, rowsOf, REPO_ROOT, CANONICAL_RACES } from '../lib/results-path.mjs';

const DATA = path.join(REPO_ROOT, 'public', 'data');
const files = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!files.length) { console.error('usage: lint-new-file.mjs <file.json> [...]'); process.exit(2); }

const NE_COUNTY = new Set(Array.from({ length: 93 }, (_, i) => '31' + String(1 + i * 2).padStart(3, '0')));
const xw = readJson(path.join(DATA, 'geo_crosswalk.json'));
const ZCTA = new Set(xw.filter((r) => r.geography_type === 'zcta').map((r) => r.geography_id));
const TRACT = new Set(xw.filter((r) => r.geography_type === 'tract').map((r) => r.geography_id));
const REGION = new Set(xw.filter((r) => r.geography_type === 'region').map((r) => r.geography_id)); // pooled rural/urban areas ('rural_pool:<key>')
const bridgePath = path.join(DATA, 'geo_place_bridge.json');
const CITY_IDS = new Set(fs.existsSync(bridgePath) ? readJson(bridgePath).map((b) => b.city_id) : []);
for (const r of xw.filter((r) => r.geography_type === 'place')) CITY_IDS.add('City:' + r.name.replace(/, NE$/, ''));

const rp = await loadResultsPath();
let hardFail = false;

for (const f of files) {
  const rows = rowsOf(readJson(path.join(DATA, f.replace(/^\/?(data\/)?/, ''))));
  const out = { file: f, rows: rows.length, fails: {}, warns: {}, indicators: 0 };
  const add = (bucket, k, n = 1) => { out[bucket][k] = (out[bucket][k] ?? 0) + n; };
  const labels = new Map();
  const keys = new Set();
  const unitsById = new Map();
  const statsById = new Map();
  const cells = new Map();
  const samples = {};
  const sample = (k, v) => { (samples[k] ??= []).length < 4 && samples[k].push(v); };

  for (const r of rows) {
    const id = r.indicator_id ?? r.indicator ?? '';
    const m = rp.mapRow(r);
    const label = r.indicator || r.indicator_label || r.indicator_name || r.label;
    if (!labels.get(id)) labels.set(id, label || null);

    if (!id) add('fails', 'EMPTY_INDICATOR_ID');
    if (m.level.startsWith('unknown')) { add('fails', 'LEVEL'); sample('LEVEL', `${id}|${r.geo_type ?? r.geography_level ?? '(none)'}`); }
    const gid = String(r.geography_id ?? r.geo_code_long ?? r.geo_id ?? '');
    if (m.level === 'place') {
      if (!gid.startsWith('City:')) { add('fails', 'PLACE_ID_NOT_CITY_FORMAT'); sample('PLACE_ID', gid); }
      else if (CITY_IDS.size && !CITY_IDS.has(gid)) { add('fails', 'PLACE_ID_UNKNOWN_CITY'); sample('PLACE_ID', gid); }
    } else if (m.level === 'county' && !NE_COUNTY.has(m.geoId)) { add('fails', 'GEO_ID_COUNTY'); sample('GEO_ID', gid); }
    else if (m.level === 'zcta' && !ZCTA.has(m.geoId)) { add('fails', 'GEO_ID_ZCTA'); sample('GEO_ID', gid); }
    else if (m.level === 'tract' && !TRACT.has(m.geoId)) { add('fails', 'GEO_ID_TRACT'); sample('GEO_ID', gid); }
    else if (m.level === 'region' && !REGION.has(m.geoId)) { add('fails', 'GEO_ID_REGION'); sample('GEO_ID', gid); }
    else if (m.level === 'state' && m.geoId !== '31') { add('fails', 'GEO_ID_STATE'); sample('GEO_ID', gid); }

    // 'Unknown'/'unreported' is data-integrity's accepted pseudo-group for agency data (FBI/BJS) whose
    // race field is not reported: it never maps to a real race column, so it is a warning, not a failure.
    const unreported = /^(unknown|unreported)$/i.test(String(r.race_group ?? '')) || /^(unknown|unreported)$/i.test(String(r.raceth_label ?? ''));
    if (!CANONICAL_RACES.has(m.race) && !unreported) { add('fails', 'RACE'); sample('RACE', `${r.race_group ?? ''}|${r.raceth_label ?? ''}|${r.raceth ?? ''}`); }
    else if (unreported) add('warns', 'UNREPORTED_RACE_PSEUDO_GROUP');

    const key = [id, gid, m.year, m.race, m.measure].join('\u0001');
    if (keys.has(key)) { add('fails', 'DUP_KEY'); sample('DUP_KEY', key.replace(/\u0001/g, '|')); } else keys.add(key);

    const unit = r.unit ?? r.value_unit ?? '';
    (unitsById.get(id) ?? unitsById.set(id, new Set()).get(id)).add(unit);
    if (typeof m.value === 'number' && !m.suppressed) {
      const s = statsById.get(id) ?? statsById.set(id, { min: Infinity, max: -Infinity, n: 0, unit }).get(id);
      s.min = Math.min(s.min, m.value); s.max = Math.max(s.max, m.value); s.n++;
      const ck = `${m.level}|${m.geoId}|${m.year}|${m.measure}`;
      (cells.get(ck) ?? cells.set(ck, new Set()).get(ck)).add(m.race);
    }
  }

  for (const [id, label] of labels) if (!label) { add('fails', 'LABEL'); sample('LABEL', id); }
  for (const [id, set] of unitsById) if (set.size > 1) { add('fails', 'SCALE_MIXED_UNITS'); sample('SCALE', `${id}: ${[...set].join(',')}`); }
  for (const [id, s] of statsById) {
    const pct = /percent|pct|rate/i.test(s.unit) && !/per_?100k|per_?1000|usd|dollar/i.test(s.unit);
    if (/percent|pct/i.test(s.unit) && !/change|growth|ratio|diff/i.test(id) && s.max > 100.0001) { add('fails', 'SCALE_PERCENT_OVER_100'); sample('SCALE', `${id} max=${s.max}`); }
    if (pct && s.max <= 1 && s.n > 20) { add('warns', 'POSSIBLE_FRACTION_SCALE'); sample('FRACTION', `${id} max=${s.max}`); }
    if (s.min < 0 && !/growth|change|diff|z_?score|gap/i.test(id)) { add('warns', 'NEGATIVE_VALUES'); sample('NEG', `${id} min=${s.min}`); }
    if (/unemploy/i.test(id) && s.max > 60) { add('warns', 'UNEMPLOYMENT_OVER_60'); sample('RANGE', `${id} max=${s.max}`); }
  }
  let cmp = 0;
  for (const set of cells.values()) if (set.has('black') && (set.has('all') || set.has('white'))) cmp++;
  out.indicators = labels.size;
  out.compareCapableCellShare = cells.size ? +(cmp / cells.size).toFixed(3) : 0;
  out.samples = samples;
  const failed = Object.keys(out.fails).length > 0;
  hardFail ||= failed;
  console.log(JSON.stringify(out, null, 1));
  console.log(failed ? `==> ${f}: FAIL` : `==> ${f}: PASS`);
}
process.exit(hardFail ? 1 : 0);
