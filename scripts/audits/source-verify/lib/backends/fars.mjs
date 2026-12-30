// source-verify / lib / backends / fars.mjs   (Wave 3B)
// NHTSA Fatality Analysis Reporting System: nea_vital_fars_traffic_fatalities (count of people who died within 30 days of a fatal crash, by COUNTY OF CRASH, 2010-2024, state + 93 counties)
// and nea_vital_fars_traffic_fatality_rate (the same count / the Census PEP July-1 population the row carries x 100,000). Generator: scripts/data-pull/vital_deaths/pull_fars.py.
//
// ORIGIN. The only origin of these values is the FARS annual national CSV zip (static.nhtsa.gov/nhtsa/downloads/FARS/<year>/National/FARS<year>NationalCSV.zip, accident.csv,
// one row per fatal crash, FATALS = deaths). Checked on 2026-12-28: there is no keyless value API any more. The CrashAPI host (crashviewer.nhtsa.dot.gov/CrashAPI/...) answers the Crash Viewer
// web page (HTML, no JSON) for every FARS path (the generator recorded HTTP 403 from it earlier), the datahub.transportation.gov FARS entries are links (viewType href), and the BTS
// "Highway Fatalities" dataset (data.bts.gov nixb-9brz) is a non-tabular table (HTTP 403 "no row or column access"). So the check is a BULK-FILE check: standing rule, no download without a
// yes. The module is complete and tested; it reads the 15 zips from FARS_FILES_DIR (default <scratch>/../source-files/fars) and, while a year's zip is absent, reports that year's cells
// UNVERIFIABLE bulk_file_not_api. Nothing is fetched here: no network access at all. Generator's rule reproduced: counts by crash county from accident.csv STATE 31, a county without a
// fatal crash is 0, a rate is n / row denominator x 100,000 (the denominator is the PEP backend's, not re-derived here).
import fs from 'node:fs';
import path from 'node:path';
import { SCRATCH_DIR } from '../paths.mjs';
import { runFamilies, geoRefs } from './cdc-core.mjs';
import { zipIndex, zipRead, csvSplit } from './wave2b-common.mjs';

export const FARS_SYSTEM = 'nhtsa-fars';
export const FARS_YEARS = Array.from({ length: 15 }, (_, i) => 2010 + i);
export const FARS_DIR = () => process.env.FARS_FILES_DIR || path.join(SCRATCH_DIR, '..', 'source-files', 'fars');
export const FARS_ZIP = (y) => `FARS${y}NationalCSV.zip`;
export const FARS_URL = (y) => `https://static.nhtsa.gov/nhtsa/downloads/FARS/${y}/National/${FARS_ZIP(y)}`;
export const COUNT_ID = 'nea_vital_fars_traffic_fatalities';
export const RATE_ID = 'nea_vital_fars_traffic_fatality_rate';
export const FARS_IDS = [COUNT_ID, RATE_ID];
export const isFarsId = (id) => FARS_IDS.includes(id);

/** the Nebraska rows of an accident.csv text: [{ county, fatals, year }] (STATE 31 only; the generator keeps the same columns) */
export function parseAccidentCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const head = csvSplit(lines[0]).map((h) => h.trim().toUpperCase());
  const ix = Object.fromEntries(['STATE', 'COUNTY', 'FATALS', 'YEAR'].map((k) => [k, head.indexOf(k)]));
  if (Object.values(ix).some((i) => i < 0)) throw new Error('accident.csv: STATE / COUNTY / FATALS / YEAR column missing');
  const out = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const f = csvSplit(lines[i]);
    if (String(f[ix.STATE]).trim() !== '31') continue;
    out.push({ county: String(f[ix.COUNTY]).trim(), fatals: Number(f[ix.FATALS]), year: Number(f[ix.YEAR]) });
  }
  return out;
}

export function farsPlan(levels) {
  if (!levels.includes('state') && !levels.includes('county')) return [];
  return FARS_YEARS.map((y) => ({ key: `fars|${y}`, dataset: FARS_ZIP(y), year: y, kind: 'file' }));
}

/** reads one year's zip from FARS_DIR; a missing file is status 'nofile' (never a download) */
export async function fetchFarsItem(item, rec) {
  const file = path.join(FARS_DIR(), item.dataset);
  if (!fs.existsSync(file)) return { status: 'nofile', rows: [], requests: 0 };
  const idx = zipIndex(file);
  const ent = [...idx.entries.values()].find((e) => /(^|\/)accident\.csv$/i.test(e.name));
  if (!ent) return { status: 'nf', rows: [], requests: 0 };
  const rows = parseAccidentCsv(zipRead(idx, ent).toString('utf8'));
  rec?.noteOrigin(FARS_SYSTEM, item.dataset, item.year, fs.statSync(file).mtime.toISOString(), 'file');
  return { status: 'ok', rows, requests: 0, fetched_at: fs.statSync(file).mtime.toISOString() };
}

/**
 * index: Map(series -> Map(`${level}|${gid}|${year}|all` -> { level, n, rate, request })). Every year read yields the state total and all 93 counties (0 when the file has no crash there),
 * as the generator writes. A county code the generator would reject (0 or not a Nebraska county) is counted in index.skipped, not served.
 */
export function buildFarsIndex(raw, counties = new Set(geoRefs().counties.keys())) {
  const idx = new Map(); const skipped = {};
  const put = (series, key, e) => { const m = idx.get(series) ?? idx.set(series, new Map()).get(series); m.set(key, e); };
  for (const y of FARS_YEARS) {
    const rows = raw.get(`fars|${y}`); if (!rows?.length) continue;
    const by = new Map(); let total = 0;
    for (const r of rows) {
      const gid = '31' + r.county.padStart(3, '0');
      if (r.county === '0' || !counties.has(gid)) { skipped[`${y}_county_${r.county}`] = (skipped[`${y}_county_${r.county}`] || 0) + 1; continue; }
      if (!Number.isFinite(r.fatals)) { skipped[`${y}_bad_fatals`] = (skipped[`${y}_bad_fatals`] || 0) + 1; continue; }
      by.set(gid, (by.get(gid) || 0) + r.fatals); total += r.fatals;
    }
    const req = (g) => `${FARS_ZIP(y)} accident.csv STATE=31 ${g === '31' ? 'all counties' : 'COUNTY=' + g.slice(2)}: sum of FATALS`;
    for (const gid of ['31', ...counties]) {
      const level = gid === '31' ? 'state' : 'county'; const n = gid === '31' ? total : by.get(gid) || 0;
      put(COUNT_ID, `${level}|${gid}|${y}|all`, { level, n, rate: false, request: req(gid) });
      put(RATE_ID, `${level}|${gid}|${y}|all`, { level, n, rate: true, request: req(gid) });
    }
  }
  idx.skipped = skipped;
  return idx;
}

export function farsLookup(idx, status) {
  return (id, level, year, row) => {
    if (!isFarsId(id) || !FARS_YEARS.includes(Number(year)) || (row.race && row.race !== 'all')) return null;
    const st = status.get(`fars|${year}`) ?? 'not_run';
    if (st === 'nofile') return { unverifiable: 'bulk_file_not_api' };
    if (st !== 'ok') return { unverifiable: st === 'nf' ? 'origin_not_published' : 'not_run_in_scope' };
    const e = idx.get(id)?.get(`${level}|${row.gid}|${year}|all`);
    if (!e) return { found: false, value: null, request: `${id} ${level} ${row.gid} ${year}: no such geography in ${FARS_ZIP(year)}`, diag: 'value_without_origin_row' };
    e.seen = true;
    if (e.rate) {
      const den = row.ex && typeof row.ex.denominator === 'number' && row.ex.denominator > 0 ? row.ex.denominator : null;
      if (!den) return { unverifiable: 'bulk_file_not_api' };   // the shards do not keep numerator / denominator on these rows (extract field ex is null): the denominator is the generator's Census PEP co-est county CSV (bulk), so the rate cannot be re-derived through an API
      return { found: true, value: (e.n / den) * 1e5, transform: 'rate_per_100k_served_denominator', directlyPublished: false, request: `${e.request} / served PEP denominator ${den} x 100,000` };
    }
    return { found: true, value: e.n, request: e.request };
  };
}

export const FAMILIES = [{ name: 'fars', claims: isFarsId, plan: farsPlan, fetchItem: fetchFarsItem, build: (raw) => buildFarsIndex(raw), lookup: farsLookup }];

/** explicit claim, whatever system an older manifest files the series under (census-pep before the Wave 3B re-label); disjoint from pep.mjs (small-common NOT_PEP_ORIGIN_RX) */
export const ids = (manifest) => Object.keys(manifest).filter((id) => isFarsId(id));
/** ctx: { servedByLevel, ids, manifest, levels, years, rec, log, detail } */
export const run = (ctx) => runFamilies({ families: FAMILIES, tag: 'fars', ...ctx });

export function recipeFor(id, e) {
  if (!isFarsId(id)) return null;
  const rate = id === RATE_ID;
  return {
    kind: rate ? 'fars:rate' : 'fars:count',
    recipe: {
      source: { system: FARS_SYSTEM, api: 'static.nhtsa.gov/nhtsa/downloads/FARS/<year>/National/', dataset: 'FARS annual national CSV, accident.csv (one row per fatal crash)' },
      request: { template: 'https://static.nhtsa.gov/nhtsa/downloads/FARS/{vintage}/National/FARS{vintage}NationalCSV.zip', note: 'bulk file: the NHTSA CrashAPI no longer answers JSON (HTML Crash Viewer page for every path; the generator recorded HTTP 403), so no value API exists; 15 zips, about 365 MB in total' },
      vintage: { rule: 'served year = the FARS year of the file (2010-2024); one zip per year' },
      geography: { levels: ['state', 'county'], note: 'county of crash (COUNTY code, 31 + 3 digits); a county with no fatal crash is 0' },
      selection: { kind: 'bulk_file', file: 'accident.csv', filter: 'STATE = 31', field: 'FATALS', group_by: 'COUNTY', files: [] },
      transform: rate ? { id: 'other', formula: 'rate = sum(FATALS in county of crash) / Census PEP July-1 population (carried on the row) x 100,000' } : { id: 'other', formula: 'sum of FATALS over the fatal crashes (accident.csv rows) of the county of crash; state = sum of the counties' },
      rounding: { decimals: Number.isInteger(e?.decimals) ? e.decimals : rate ? 1 : 0, tolerance: 'half a unit of the larger of the registry decimals and the written decimals' },
      precision: { basis: 'published_margin_or_none', fields: [] },
      generator: ['scripts/data-pull/vital_deaths/pull_fars.py'],
    },
  };
}
