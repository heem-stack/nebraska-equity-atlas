#!/usr/bin/env node
/**
 * build-zip-crosswalk.mjs -- makes every Nebraska ZIP / ZCTA resolvable.
 *
 *   node --env-file=.env.local scripts/data-pull/wiring/build-zip-crosswalk.mjs [--dry-run]
 *
 * Sources
 *   - Census Data API (ACS 5-year B01003, geography "zip code tabulation area") for vintages
 *     2019 (2010 ZCTAs), 2022 and 2024 (2020 ZCTAs). Nebraska ZCTAs = codes starting 68 or 69.
 *     The key is read from CENSUS_API_KEY in the environment and is never printed or written.
 *   - every ZIP/ZCTA id found in the zcta-level rows of public/data (data-bearing ZIPs).
 *
 * Outputs (idempotent)
 *   public/data/geo_zip_crosswalk.json   NEW: one record per ZIP/ZCTA (see `rule` in the file)
 *   public/data/geo_crosswalk.json       APPENDS every ZCTA that has data or is a current ZCTA but
 *                                        is missing there (never edits/removes an entry)
 *
 * RULE for ZIPs that are not ZCTAs (PO-box-only and unique-organisation ZIPs): the Census Bureau
 * publishes no ACS data for them, and a ZIP -> ZCTA assignment needs USPS/HUD delivery data we do
 * not have (HUD's USPS crosswalk needs a separate token), so this file does NOT guess a parent.
 * Such ZIPs get status 'non_zcta' and `nearest_zcta` (numerically closest current ZCTA, advisory
 * only). The UI should say "ZIP <z> is not a Census ZCTA (PO box / unique ZIP); showing nothing"
 * or offer `nearest_zcta` as a suggestion, never silently substitute its numbers.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, '..', '..', '..', 'public', 'data');
const dry = process.argv.includes('--dry-run');
const KEY = process.env.CENSUS_API_KEY;
if (!KEY) { console.error('CENSUS_API_KEY is not set (run with node --env-file=.env.local). Not asking for it in chat.'); process.exit(2); }

const readJson = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8').replace(/^\uFEFF/, ''));
const isNE = (z) => /^(68|69)\d{3}$/.test(z);

async function zctas(vintage) {
  const url = `https://api.census.gov/data/${vintage}/acs/acs5?get=B01003_001E&for=zip%20code%20tabulation%20area:*&key=${KEY}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Census API ${vintage}: HTTP ${res.status}`); // body may echo the URL; do not print it
  const rows = await res.json();
  const out = new Map();
  for (const r of rows.slice(1)) { const z = r[r.length - 1]; if (isNE(z)) out.set(z, Number(r[0])); }
  return out;
}

const vintages = {};
for (const v of [2019, 2022, 2024]) { vintages[v] = await zctas(v); console.log(`ACS ${v}: ${vintages[v].size} NE ZCTAs`); }

// data-bearing ZIP ids from zcta-level rows
const dataZips = new Map(); // zip -> Set(files)
const zctaFiles = fs.readdirSync(DATA).filter((f) => /^geo_indicators_.*zcta.*\.json$|^health_zcta\.json$|^equity_gap_by_zcta\.json$/.test(f));
for (const f of zctaFiles) {
  let j; try { j = readJson(f); } catch { continue; }
  const ids = new Set();
  if (!Array.isArray(j)) { Object.keys(j).filter((k) => /^\d{5}$/.test(k)).forEach((k) => ids.add(k)); }
  else for (const r of j) {
    const lvl = String(r.geography_level ?? r.geo_type ?? '').toLowerCase();
    const raw = String(r.geography_id ?? r.geo_code_long ?? '');
    const z = raw.slice(-5);
    if ((lvl === 'zcta' || lvl === '7' || lvl === '07' || /zip|zcta/i.test(String(r.GEO_NAME ?? r.geography_name ?? ''))) && /^\d{5}$/.test(z)) ids.add(z);
  }
  for (const z of ids) (dataZips.get(z) ?? dataZips.set(z, new Set()).get(z)).add(f);
}
console.log(`ZIP/ZCTA ids with data rows: ${dataZips.size} (from ${zctaFiles.length} files)`);

const xwPath = path.join(DATA, 'geo_crosswalk.json');
const xwText = fs.readFileSync(xwPath, 'utf8');
const xw = JSON.parse(xwText.replace(/^\uFEFF/, ''));
const xwZcta = new Set(xw.filter((r) => r.geography_type === 'zcta').map((r) => r.geography_id));

const all = new Set([...vintages[2019].keys(), ...vintages[2022].keys(), ...vintages[2024].keys(), ...xwZcta, ...[...dataZips.keys()].filter(isNE)]);
const current = [...vintages[2024].keys()].map(Number).sort((a, b) => a - b);
const nearest = (z) => { const n = Number(z); let best = null; for (const c of current) if (best === null || Math.abs(c - n) < Math.abs(best - n)) best = c; return String(best); };

const records = [];
for (const z of [...all].sort()) {
  const in2019 = vintages[2019].has(z), in2022 = vintages[2022].has(z), in2024 = vintages[2024].has(z);
  const status = in2024 || in2022 ? 'zcta_current' : in2019 ? 'zcta_retired_2010_only' : 'non_zcta';
  const rec = {
    zip: z, status,
    acs_vintages: [in2019 && 2019, in2022 && 2022, in2024 && 2024].filter(Boolean),
    population_2024: vintages[2024].get(z) ?? null,
    in_geo_crosswalk: xwZcta.has(z),
    has_data_rows: dataZips.has(z),
    data_files: [...(dataZips.get(z) ?? [])].sort(),
  };
  if (status === 'non_zcta') { rec.nearest_zcta = nearest(z); rec.note = 'Not a Census ZCTA: no ACS data exists for it; nearest_zcta is advisory only.'; }
  if (status === 'zcta_retired_2010_only') rec.note = 'ZCTA existed in the 2010 geography only; no 2020-boundary data.';
  records.push(rec);
}
const summary = records.reduce((a, r) => (a[r.status] = (a[r.status] ?? 0) + 1, a), {});
console.log('status counts', summary);
const toAppend = records.filter((r) => !r.in_geo_crosswalk && r.status !== 'non_zcta').map((r) => r.zip);
const nonZctaWithData = records.filter((r) => r.status === 'non_zcta' && r.has_data_rows).map((r) => r.zip);
console.log(`ZCTAs to append to geo_crosswalk.json: ${toAppend.length}`, toAppend.join(' '));
console.log(`non-ZCTA ZIPs that have legacy data rows: ${nonZctaWithData.length}`, nonZctaWithData.join(' '));
if (dry) process.exit(0);

fs.writeFileSync(path.join(DATA, 'geo_zip_crosswalk.json'), JSON.stringify({
  generated_from: 'Census ACS5 B01003 zip code tabulation area lists (2019, 2022, 2024) + zcta-level rows in public/data',
  rule: 'status zcta_current = has a 2020-boundary ZCTA (ACS 2022/2024); zcta_retired_2010_only = 2010 ZCTA only; non_zcta = ZIP with no Census ZCTA (PO box / unique ZIP). Non-ZCTA ZIPs are never mapped to a parent automatically; nearest_zcta is a numerically-closest suggestion only. Coverage of non-ZCTA ZIPs is limited to ZIPs seen in the atlas data: a full USPS list needs a HUD USPS-crosswalk token.',
  counts: summary,
  zips: records,
}, null, 1));

if (toAppend.length) {
  const eol = xwText.includes('\r\n') ? '\r\n' : '\n';
  const block = toAppend.map((i) => ['    {', `        "geography_id":  "${i}",`, '        "geography_type":  "zcta",', `        "name":  "ZCTA5 ${i}",`, '        "parent_county":  "",', '        "parent_cbsa":  ""', '    }'].join(eol)).join(',' + eol);
  const head = xwText.slice(0, xwText.lastIndexOf(']')).replace(/\s+$/, '');
  fs.writeFileSync(xwPath, head + ',' + eol + block + eol + ']' + (xwText.endsWith(eol) ? eol : ''));
  const after = JSON.parse(fs.readFileSync(xwPath, 'utf8').replace(/^\uFEFF/, ''));
  if (after.length !== xw.length + toAppend.length) throw new Error('crosswalk append verification failed');
  console.log(`appended ${toAppend.length} ZCTAs; geo_crosswalk.json now ${after.length} entries`);
}
console.log('wrote public/data/geo_zip_crosswalk.json');
