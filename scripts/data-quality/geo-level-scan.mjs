#!/usr/bin/env node
/**
 * geo-level-scan.mjs -- read-only scan for GEOGRAPHY LEVEL MISMATCHES in every geo_indicators_* row file.
 * A row's level is declared in up to three places: `geo_type` / `geography_level` (declared), the name (`GEO_NAME` / `geography_name`: "<X> County", city/village/town/CDP,
 * "ZIP Code ...", "Census Tract ...") and the code (`geo_code_long`/`geography_id`: 17-digit Census GEOID "<SL 3 digits>00000US..." style or short FIPS).
 * Reports counts by file, indicator, and (declared, name-level, code-level) combination; samples per combination.
 *   node scripts/data-quality/geo-level-scan.mjs [--json out.json]
 * Used by validate.mjs (GEO_LEVEL_MISMATCH) through `levelMismatch(rawRow)`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, rowsOf } from './lib.mjs';

// Legacy (National-Equity-Atlas style) files declare the level as a 1-2 digit geo_type and embed it as the first two digits of a 17-digit code:
// 02 state, 04 county, 05 county subdivision, 07 city/place (e.g. '04000000000031055' = Douglas County). Newer files use words in geography_level.
const DECL = { county: 'county', counties: 'county', '4': 'county', '04': 'county', city: 'place', place: 'place', '7': 'place', '07': 'place', zcta: 'zcta', zip: 'zcta', tract: 'tract', state: 'state', '2': 'state', '02': 'state', '5': 'cousub', '05': 'cousub', national: 'us', us: 'us', '1': 'us', '01': 'us', cbsa: 'cbsa' };
const norm = (s) => String(s ?? '').trim().toLowerCase();
export function nameLevel(name) {
  const n = String(name ?? '').trim();
  if (!n || /^County FIPS\b/i.test(n)) return null;              // county-proxy label on city rows, not a geography name
  if (/\bCensus Tract\b/i.test(n) || /^Tract\b/i.test(n)) return 'tract'; // "Census Tract 9559, Cherry County, Nebraska" is a tract
  if (/^(ZIP|ZCTA)\b/i.test(n) || /^\d{5}$/.test(n)) return 'zcta';
  if (/\bCounty\b/i.test(n) && !/\b(city|village|town)\b/i.test(n.replace(/\bCounty\b/gi, ''))) return 'county';
  if (/\b(city|village|town|CDP)\b/i.test(n)) return 'place';
  return null;
}
const NEA_PREFIX = { '01': 'us', '02': 'state', '04': 'county', '05': 'cousub', '07': 'place' };
export function codeLevel(code) {
  const c = String(code ?? '').trim();
  if (/^\d{17}$/.test(c)) return NEA_PREFIX[c.slice(0, 2)] ?? null; // anything else (e.g. state-FIPS-first codes) is not judged
  if (/^City:/i.test(c)) return 'place';
  if (/^\d{11}$/.test(c)) return 'tract';
  return null; // 2-, 5- and 7-digit FIPS are ambiguous between levels: not judged
}
/** returns a mismatch description or null */
export function levelMismatch(r) {
  if (r.is_proxy === true || r.proxy_source) return null; // city rows that carry a county estimate are labelled as proxies on purpose
  const declaredRaw = r.geography_level ?? r.geo_type;
  const declared = DECL[norm(declaredRaw)] ?? null;
  const nl = nameLevel(r.GEO_NAME ?? r.geography_name);
  const cl = codeLevel(r.geo_code_long ?? r.geography_id ?? r.place_fips);
  const names = new Set([nl, cl].filter(Boolean));
  // county declared by '5' is the observed mislabel (geo_type 5 on county-name rows with a county GEOID)
  if (declared && nl && nl !== declared) return `declared ${declared} but name says ${nl}`;
  if (declared && cl && cl !== declared) return `declared ${declared} but code is a ${cl} code`;
  if (nl && cl && nl !== cl) return `name says ${nl} but code is a ${cl} code`;
  return null;
}
if (process.argv[1] && process.argv[1].endsWith('geo-level-scan.mjs')) {
  const byFile = {}, byInd = {}, combos = {}; let total = 0, bad = 0; const samples = {};
  for (const f of fs.readdirSync(DATA_DIR)) {
    if (!/^geo_indicators_.*\.json$/.test(f)) continue;
    let rows; try { rows = rowsOf(readJson(path.join(DATA_DIR, f)).json); } catch { continue; }
    if (!Array.isArray(rows)) continue;
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      total++;
      const m = levelMismatch(r); if (!m) continue;
      bad++; byFile[f] = (byFile[f] ?? 0) + 1;
      const id = r.indicator_id ?? r.indicator; byInd[id] = (byInd[id] ?? 0) + 1;
      combos[m] = (combos[m] ?? 0) + 1;
      if (!samples[m]) samples[m] = { file: f, row: { indicator_id: id, geo_type: r.geo_type, geography_level: r.geography_level, name: r.GEO_NAME ?? r.geography_name, code: r.geo_code_long ?? r.geography_id } };
    }
  }
  const out = { rowsScanned: total, mismatches: bad, byFile, byIndicator: byInd, kinds: combos, samples };
  const j = process.argv.indexOf('--json'); if (j > 0) fs.writeFileSync(process.argv[j + 1], JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ rowsScanned: total, mismatches: bad, filesAffected: Object.keys(byFile).length, kinds: combos }, null, 1));
}
