// source-verify / lib / backends / misc-hud.mjs   (Wave 2B: HUD USER "Picture of Subsidized Households", Nebraska)
// Re-derives the served dd.hud.* cells from the ORIGINAL HUD workbooks https://www.huduser.gov/portal/datasets/pictures/files/{STATE,COUNTY,PLACE,TRACT_MO_WY}_<year>[_2020census|_2010geography].xlsx,
// parsed here independently of the pull generator. Rules of the HUD data dictionary: one row per geography and program; program 1 'Summary of All HUD Programs' is the all-programs row;
// `code` = FIPS (state 31, county 5 digits, place 7 digits, tract 11 digits); the percent columns are published as whole percents (pct_disabled_head, pct_disabled_mbr 2025+, pct_disabled_lt62,
// pct_disabled_ge62, pct_disabled_all); -1 missing, -4 fewer than 11 reported households, -5 reporting rate under 50 percent, NA not applicable (those are not values).
// HUD's server answers a bot challenge (HTTP 202, AWS WAF) to automated clients: the challenge is never solved or worked around; the local copies (the project's own downloads) are fingerprinted instead.
import fs from 'node:fs';
import path from 'node:path';
import { xlsxRows } from './misc-xlsx.mjs';
import { fingerprint } from './wave2b-common.mjs';
import { atomicWrite, PUBLIC_DATA } from '../paths.mjs';

export const SYSTEM = 'hud-user';
export const HUD_ID_RX = /^dd\.hud\./;
export const HUD_DIRS = [process.env.MISC_HUD_DIR, 'C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas/scripts/data-pull/.cache/disability/raw/hud'].filter(Boolean);
export const CACHE_FILE = path.join(process.env.MISC_CACHE_DIR || 'C:/Users/meeha/gate-scratch/source-verify/w2b-misc', 'hud-compact.json');
export const PUB = 'https://www.huduser.gov/portal/datasets/pictures/files/';
const PARSER_VERSION = 1;
const COLS = ['pct_disabled_head', 'pct_disabled_mbr', 'pct_disabled_lt62', 'pct_disabled_ge62', 'pct_disabled_all'];
const ID_COL = { 'dd.hud.disabled_head_pct': 'pct_disabled_head', 'dd.hud.disabled_member_pct': 'pct_disabled_mbr', 'dd.hud.disabled_head_under62_pct': 'pct_disabled_lt62', 'dd.hud.disabled_head_62plus_pct': 'pct_disabled_ge62', 'dd.hud.disabled_persons_pct': 'pct_disabled_all' };
const LEVEL_OF = { STATE: 'state', COUNTY: 'county', PLACE: 'place', TRACT_MO_WY: 'tract' };

function listFiles() {
  const seen = new Map();
  for (const d of HUD_DIRS) { if (!fs.existsSync(d)) continue; for (const f of fs.readdirSync(d)) { const m = /^(STATE|COUNTY|PLACE|TRACT_MO_WY)_(\d{4})(_2020census|_2010geography)?\.xlsx$/.exec(f); if (m && !seen.has(f)) seen.set(f, { name: f, level: LEVEL_OF[m[1]], year: Number(m[2]), file: path.join(d, f), url: PUB + f }); } }
  return [...seen.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Nebraska program-1 rows of one workbook -> { code: { col: value } } */
export async function readHudFile(file) {
  let hdr = null; const out = {}; let dup = 0; let ix = null;
  for await (const r of xlsxRows(file, { codeColumn: 'code', codePrefix: '31' })) {
    if (!hdr) { hdr = r.map((x) => String(x ?? '').trim()); ix = Object.fromEntries(hdr.map((c, i) => [c, i])); for (const c of ['code', 'program_label']) if (!(c in ix)) throw new Error(`HUD header lacks ${c}: ${path.basename(file)}`); continue; }
    const code = String(r[ix.code] ?? '').trim(); if (!code.startsWith('31') || r[ix.program_label] !== 'Summary of All HUD Programs') continue;
    const row = Object.fromEntries(COLS.filter((c) => c in ix).map((c) => [c, r[ix[c]]]));
    if (code in out) { dup++; out[code].__dup = true; continue; }
    out[code] = row;
  }
  if (dup) out.__dups = dup;
  return out;
}

export async function loadHud({ log }) {
  const files = listFiles();
  const fps = files.map((f) => ({ name: f.name, level: f.level, year: f.year, url: f.url, ...fingerprint(f.file) }));
  try { const c = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); if (c.parser === PARSER_VERSION && JSON.stringify(c.files) === JSON.stringify(fps)) return { ...c, fromCache: true }; } catch { /* rebuild */ }
  log(`misc-hud: reading ${files.length} original HUD workbooks (heavy: run under the machine lock)`);
  const data = { state: {}, county: {}, place: {}, tract: {} };
  for (const f of files) { data[f.level][f.year] = await readHudFile(f.file); log(`  ${f.name}`); }
  atomicWrite(CACHE_FILE, JSON.stringify({ built: 'raw rows read from the original HUD workbooks (program 1, Nebraska)', parser: PARSER_VERSION, files: fps, data }));
  return { files: fps, data, fromCache: false };
}

export function makeHud({ log }) {
  let L = null; const mem = {};
  const get = async () => (L ??= await loadHud({ log }));
  const placeFips = () => (mem.pf ??= new Map(JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_place_bridge.json'), 'utf8')).map((p) => [p.city_id, p.place_fips])));
  return { get, placeFips, prov: { get files() { return L?.files ?? []; } } };
}

export async function deriveHudCell({ r, src }) {
  const col = ID_COL[r.id]; if (!col) return { unver: 'no_origin_rule_for_cell' };
  const L = await src.get(); const tab = L.data[r.level]; if (!tab) return { unver: 'no_origin_rule_for_cell' };
  const t = tab[r.year]; if (!t) return { unver: 'origin_not_published' };
  let code = r.gid; if (r.level === 'place') { code = src.placeFips().get(r.gid); if (!code) return { unver: 'no_origin_rule_for_cell' }; }
  const request = `HUD Picture of Subsidized Households ${r.level.toUpperCase()} ${r.year} program 1 code ${code} ${col}`;
  const row = t[code]; if (!row) return { origin: { found: false, value: null }, request, why: 'geography_not_in_origin_file' };
  if (row.__dup) return { unver: 'no_origin_rule_for_cell' };
  const v = row[col];
  if (typeof v !== 'number' || v < 0) return { origin: { found: false, value: null }, request, why: `origin_code_${v}` };
  return { origin: { found: true, value: v, directlyPublished: true, transform: null, suppressByRule: null }, request };
}
