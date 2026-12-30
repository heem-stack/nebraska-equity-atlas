// source-verify / lib / backends / misc-ssa.mjs   (Wave 2B: SSA Statistical Compendium county and ZIP tables, Nebraska)
// Re-derives the served dd.ssa.* cells from the ORIGINAL SSA workbooks / pages (https://www.ssa.gov/policy/docs/statcomps/<product>/<year>/ne.xlsx; ne.html for the editions that predate the workbooks),
// parsed here independently of the pull generator:
//   * ssi_sc  "SSI Recipients by State and County" Table 3 (workbooks 2003+; html 1998-2002): total, aged, blind and disabled, under 18, 18-64, 65 or older, also receiving OASDI, amount of payments (thousands).
//   * oasdi_sc "OASDI Beneficiaries by State and County" Table 4 (numbers) and Table 5 (amounts, thousands of dollars) (workbooks 2004+; html 1999-2003): Total, retired workers, spouses, children, survivors,
//     DISABILITY: disabled workers, spouses, children, aged 65+ men and women. County counts are controlled-rounded by SSA to multiples of 5; (X) / a / (1) mark a cell withheld by SSA.
//   * oasdi_zip "OASDI Beneficiaries by State and ZIP Code" (workbooks 2003-2024): one row per ZIP under its field office, columns total, retired workers, disabled workers, ...
// Derived series: share = 100 * disabled workers / total beneficiaries (4 decimals); state average SSI payment = amount (thousands) * 1000 / recipients; state average disabled-worker benefit = Table 5
// disabled-worker amount * 1000 / Table 4 disabled workers. SSA's own server answers 403 to automated clients (never retried): the local copies are the byte-identical downloads of the pull, fingerprinted here.
import fs from 'node:fs';
import path from 'node:path';
import { readXlsx, htmlTables } from './misc-xlsx.mjs';
import { fingerprint } from './wave2b-common.mjs';
import { atomicWrite } from '../paths.mjs';
import { pullGroup } from './acs.mjs';
import { setOffline, isOffline } from '../cache.mjs';

export const SYSTEM = 'ssa';
export const SSA_ID_RX = /^dd\.ssa\./;
export const XLSX_DIRS = [process.env.MISC_SSA_DIR, 'C:/Users/meeha/Desktop/State of Black Nebraska/nebraska-equity-atlas/scripts/data-pull/.cache/disability/raw/ssa'].filter(Boolean);
export const HTML_DIR = process.env.MISC_SSA_HTML_DIR || 'C:/Users/meeha/gate-scratch/source-cache/ssa-statcomps';
export const CACHE_FILE = path.join(process.env.MISC_CACHE_DIR || 'C:/Users/meeha/gate-scratch/source-verify/w2b-misc', 'ssa-compact.json');
export const PUB = 'https://www.ssa.gov/policy/docs/statcomps/';

const COUNTIES = 'Adams|Antelope|Arthur|Banner|Blaine|Boone|Box Butte|Boyd|Brown|Buffalo|Burt|Butler|Cass|Cedar|Chase|Cherry|Cheyenne|Clay|Colfax|Cuming|Custer|Dakota|Dawes|Dawson|Deuel|Dixon|Dodge|Douglas|Dundy|Fillmore|Franklin|Frontier|Furnas|Gage|Garden|Garfield|Gosper|Grant|Greeley|Hall|Hamilton|Harlan|Hayes|Hitchcock|Holt|Hooker|Howard|Jefferson|Johnson|Kearney|Keith|Keya Paha|Kimball|Knox|Lancaster|Lincoln|Logan|Loup|McPherson|Madison|Merrick|Morrill|Nance|Nemaha|Nuckolls|Otoe|Pawnee|Perkins|Phelps|Pierce|Platte|Polk|Red Willow|Richardson|Rock|Saline|Sarpy|Saunders|Scotts Bluff|Seward|Sheridan|Sherman|Sioux|Stanton|Thayer|Thomas|Thurston|Valley|Washington|Wayne|Webster|Wheeler|York'.split('|');
/** Nebraska county FIPS codes are the alphabetical order of the 93 county names, odd numbers 001..185 */
export const FIPS_BY_NAME = new Map(COUNTIES.map((n, i) => [norm(n), '31' + String(2 * i + 1).padStart(3, '0')]));
// SSA's pages up to 2004 print the county as 'Hitchock'
FIPS_BY_NAME.set('hitchock', FIPS_BY_NAME.get('hitchcock'));
function norm(s) { return String(s).toLowerCase().replace(/\bcounty\b/g, '').replace(/[^a-z]/g, ''); }

const num = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim().replace(/^\$/, '');
  return /^-?[\d,]+(\.\d+)?$/.test(s) ? Number(s.replace(/,/g, '')) : null;   // (X), a, (1), blank = withheld by SSA
};
const isState = (label) => /^(total,\s*)?nebraska\b/i.test(String(label).trim());

/** a county table (rows of cells) -> { state: number[], counties: { fips: number[] } }; `n` columns are read from the one named 'Total' (xlsx) or after the name (html) */
function countyRows(rows, n, how) {
  const state = []; const counties = {};
  let base = null;
  if (how === 'xlsx') {
    const hi = rows.findIndex((r) => typeof r[0] === 'string' && /^County/.test(r[0])); if (hi < 0) throw new Error('county table header not found');
    base = rows[hi].findIndex((c) => c === 'Total'); if (base < 0) throw new Error('Total column not found');
    rows = rows.slice(hi + 2);
  }
  let st = null;
  for (const r of rows) {
    const label = how === 'xlsx' ? (isState(r[1]) ? r[1] : r[0]) : r[0];
    if (label === null || label === undefined || label === '' || /^(NOTE|SOURCE|CONTACT|File available)/.test(String(label))) continue;
    const vals = Array.from({ length: n }, (_, i) => num(how === 'xlsx' ? r[base + i] : r[1 + i]));
    if (isState(label)) { st = vals; continue; }
    const f = FIPS_BY_NAME.get(norm(String(label).replace(/\s+[a-z]$/, ''))); if (f) counties[f] = vals;
  }
  return { state: st, counties };
}
const SSI_N = 8, OASDI_N = 11;
const PARSER_VERSION = 2;   // bump when a parser or the county-name map changes: the compact cache is rebuilt
/** SSI Table 3 -> { state, counties } of [total, aged, blindDisabled, under18, 18-64, 65plus, alsoOasdi, amountK] */
export function parseSsiXlsx(file) { const w = readXlsx(file); const s = w.sheets.find((x) => /^Table 3/.test(x.name)); if (!s) throw new Error('Table 3 not found'); return countyRows(s.rows, SSI_N, 'xlsx'); }
export function parseSsiHtml(text) { return countyRows(htmlTables(text, 50)[0], SSI_N, 'html'); }
/** OASDI Tables 4 (counts) and 5 (amounts) -> { state, counties } of [total, retWorkers, retSpouses, retChildren, survWidows, survChildren, disWorkers, disSpouses, disChildren, men65, women65] */
export function parseOasdiXlsx(file, table) { const w = readXlsx(file); const s = w.sheets.find((x) => x.name === `Table ${table}` || x.name === `Table ${table} - Nebraska`); if (!s) throw new Error(`Table ${table} not found`); return countyRows(s.rows, OASDI_N, 'xlsx'); }
export function parseOasdiHtml(text, table) { const t = htmlTables(text, 50); return countyRows(t[table === 4 ? 0 : 1], OASDI_N, 'html'); }
/** ZIP workbook -> { state: [..], zips: { zip5: [total, retired, disabled, ...][] } } (a ZIP printed twice keeps every row) */
export function parseZip(file) {
  const s = readXlsx(file).sheets[0]; const zips = {}; let state = null;
  for (const r of s.rows) {
    if (typeof r[2] === 'string' && /^Total,\s*Nebraska/.test(r[2])) { state = r.slice(3, 13).map(num); continue; }
    if (r[1] !== null && r[1] !== undefined && /^\d{5}$/.test(String(r[1]).trim()) && (r[0] === null || r[0] === undefined)) (zips[String(r[1]).trim()] ??= []).push(r.slice(3, 13).map(num));
  }
  return { state, zips };
}

function findFile(name) { for (const d of XLSX_DIRS) { const f = path.join(d, name); if (fs.existsSync(f)) return f; } return null; }
const LIST = { ssi_sc: [1998, 2025], oasdi_sc: [1999, 2025], oasdi_zip: [2003, 2024] };

/** reads every original once into a compact cache of RAW table values (fingerprints of the source files inside) */
export function loadSsa({ log }) {
  const files = [];
  for (const [prod, [y0, y1]] of Object.entries(LIST)) for (let y = y0; y <= y1; y++) {
    const x = findFile(`${prod}_${y}_ne.xlsx`); const h = path.join(HTML_DIR, String(y), `${prod}_${y}_ne.html`);
    if (x) files.push({ prod, year: y, kind: 'xlsx', file: x, url: `${PUB}${prod}/${y}/ne.xlsx` });
    else if (fs.existsSync(h)) files.push({ prod, year: y, kind: 'html', file: h, url: `${PUB}${prod}/${y}/ne.html` });
  }
  const fps = files.map((f) => ({ prod: f.prod, year: f.year, kind: f.kind, name: path.basename(f.file), url: f.url, ...fingerprint(f.file) }));
  try { const c = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); if (c.parser === PARSER_VERSION && JSON.stringify(c.files) === JSON.stringify(fps)) return { ...c, fromCache: true }; } catch { /* rebuild */ }
  log(`misc-ssa: reading ${files.length} original SSA files`);
  const data = { ssi: {}, oasdi4: {}, oasdi5: {}, zip: {} };
  for (const f of files) {
    if (f.prod === 'ssi_sc') data.ssi[f.year] = f.kind === 'xlsx' ? parseSsiXlsx(f.file) : parseSsiHtml(fs.readFileSync(f.file, 'latin1'));
    else if (f.prod === 'oasdi_sc') { data.oasdi4[f.year] = f.kind === 'xlsx' ? parseOasdiXlsx(f.file, 4) : parseOasdiHtml(fs.readFileSync(f.file, 'latin1'), 4); data.oasdi5[f.year] = f.kind === 'xlsx' ? parseOasdiXlsx(f.file, 5) : parseOasdiHtml(fs.readFileSync(f.file, 'latin1'), 5); }
    else data.zip[f.year] = parseZip(f.file);
  }
  atomicWrite(CACHE_FILE, JSON.stringify({ built: 'raw table values read from the original SSA files', parser: PARSER_VERSION, files: fps, data }));
  return { files: fps, data, fromCache: false };
}

const SSI_COL = { dd_ssa_ssi_recipients_total: 0, dd_ssa_ssi_recipients_aged: 1, dd_ssa_ssi_recipients_blind_disabled: 2, dd_ssa_ssi_recipients_under18: 3, dd_ssa_ssi_recipients_18_64: 4, dd_ssa_ssi_recipients_65plus: 5, dd_ssa_ssi_recipients_also_oasdi: 6 };
const key = (id) => id.replace(/\./g, '_');
const OASDI_COL = { dd_ssa_oasdi_disabled_workers: 6, dd_ssa_oasdi_disabled_worker_spouses: 7, dd_ssa_oasdi_disabled_worker_children: 8 };

// ACS 5-year B01001 (sex by age) lines: all residents 001; under 18 = male 003-006 + female 027-030; 18-64 = male 007-019 + female 031-043; 65 or older = male 020-025 + female 044-049
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const BANDS = { all: [1], under18: [...range(3, 6), ...range(27, 30)], a18_64: [...range(7, 19), ...range(31, 43)], a65: [...range(20, 25), ...range(44, 49)] };
/** the ACS 5-year population of one band: read from the verifier's ACS cache only (this backend never sends a Census key: the cache is the origin response of earlier runs) */
async function acsPop(src, year, level, gid, band) {
  const k = `${year}|${level}`; let g = src.acs.get(k);
  if (!g) { const was = isOffline(); setOffline(true); try { g = await pullGroup(year, 'acs5', 'B01001', level, src.rec); } finally { setOffline(was); } src.acs.set(k, g); }
  if (g.status !== 'ok') return { status: g.status };
  const row = g.rows.get(gid); if (!row) return { status: 'none' };
  let t = 0; for (const n of BANDS[band]) { const e = row.vars[n]?.E; if (typeof e !== 'number') return { status: 'none' }; t += e; }
  return { status: 'ok', pop: t };
}
const RATE = {
  dd_ssa_ssi_recipients_per_1000: ['ssi', 0, 'all'], dd_ssa_ssi_blind_disabled_per_1000: ['ssi', 2, 'all'], dd_ssa_ssi_children_per_1000_children: ['ssi', 3, 'under18'],
  dd_ssa_ssi_adults_18_64_per_1000: ['ssi', 4, 'a18_64'], dd_ssa_ssi_65plus_per_1000: ['ssi', 5, 'a65'], dd_ssa_oasdi_disabled_workers_per_1000: ['oasdi4', 6, 'a18_64'],
};

export function makeSsa({ rec, log }) {
  let L = null; const get = () => (L ??= loadSsa({ log }));
  return { get, rec, acs: new Map(), prov: { get files() { return L?.files ?? []; } } };
}

export async function deriveSsaCell({ r, src }) {
  const L = src.get(); const D = L.data; const y = r.year; const k = key(r.id);
  const pick = (T, id) => { const t = T[y]; if (!t) return { none: 'origin_not_published' }; return { v: r.level === 'state' ? t.state : t.counties[r.gid] }; };
  const req = (what) => `SSA statcomps ${what} ${y} Nebraska ${r.level} ${r.gid}`;
  const out = (value, request, transform, direct = true, why) => ({ origin: { found: value !== null && Number.isFinite(value), value, directlyPublished: direct, transform: direct ? null : transform, suppressByRule: null }, request, why });
  const withheld = (request) => ({ origin: { found: false, value: null }, request, why: 'cell_withheld_or_absent_in_origin' });
  if (k in SSI_COL) {
    if (r.level !== 'state' && r.level !== 'county') return { unver: 'no_origin_rule_for_cell' };
    const p = pick(D.ssi, r.id); if (p.none) return { unver: p.none }; const row = p.v; const request = req('SSI Table 3');
    const v = row ? row[SSI_COL[k]] : null; return v === null || v === undefined ? withheld(request) : out(v, request);
  }
  if (k in OASDI_COL) {
    if (r.level !== 'state' && r.level !== 'county') return { unver: 'no_origin_rule_for_cell' };
    const p = pick(D.oasdi4, r.id); if (p.none) return { unver: p.none }; const request = req('OASDI Table 4');
    const v = p.v ? p.v[OASDI_COL[k]] : null; return v === null || v === undefined ? withheld(request) : out(v, request);
  }
  if (k === 'dd_ssa_oasdi_disabled_worker_share') {
    if (r.level !== 'state' && r.level !== 'county') return { unver: 'no_origin_rule_for_cell' };
    const p = pick(D.oasdi4, r.id); if (p.none) return { unver: p.none }; const request = req('OASDI Table 4 disabled workers / total');
    const row = p.v; if (!row || row[6] === null || row[0] === null || !row[0]) return withheld(request);
    return out(100 * row[6] / row[0], request, 'share_pct', false);
  }
  if (k === 'dd_ssa_ssi_avg_monthly_payment') {
    if (r.level !== 'state') return { unver: 'no_origin_rule_for_cell' };
    const t = D.ssi[y]; if (!t) return { unver: 'origin_not_published' }; const row = t.state; const request = req('SSI Table 3 amount / recipients');
    if (!row || row[7] === null || !row[0]) return withheld(request);
    return out(row[7] * 1000 / row[0], request, 'ratio', false);
  }
  if (k === 'dd_ssa_oasdi_disabled_worker_avg_benefit') {
    if (r.level !== 'state') return { unver: 'no_origin_rule_for_cell' };
    const a = D.oasdi4[y], b = D.oasdi5[y]; if (!a || !b) return { unver: 'origin_not_published' }; const request = req('OASDI Table 5 disabled-worker amount / Table 4 disabled workers');
    if (!a.state || !b.state || !a.state[6] || b.state[6] === null) return withheld(request);
    return out(b.state[6] * 1000 / a.state[6], request, 'ratio', false);
  }
  if (k === 'dd_ssa_oasdi_zip_disabled_workers' || k === 'dd_ssa_oasdi_zip_disabled_worker_share') {
    if (r.level !== 'zcta') return { unver: 'no_origin_rule_for_cell' };
    const t = D.zip[y]; if (!t) return { unver: 'origin_not_published' }; const rows = t.zips[r.gid]; const request = `SSA statcomps oasdi_zip ${y} Nebraska ZIP ${r.gid}`;
    if (!rows) return withheld(request);
    if (rows.length > 1) return { unver: 'no_origin_rule_for_cell' };   // the ZIP is printed under two field offices: the table does not say which row belongs to the ZCTA
    const [total, , dis] = rows[0];
    if (k === 'dd_ssa_oasdi_zip_disabled_workers') return dis === null ? withheld(request) : out(dis, request);
    return dis === null || !total ? withheld(request) : out(100 * dis / total, request, 'share_pct', false);
  }
  if (k in RATE) {
    if (r.level !== 'state' && r.level !== 'county') return { unver: 'no_origin_rule_for_cell' };
    const [tab, col, band] = RATE[k]; const t = D[tab][y]; if (!t) return { unver: 'origin_not_published' };
    const request = `SSA statcomps ${tab} ${y} count / ACS 5-year B01001 ${band} population x 1000, Nebraska ${r.level} ${r.gid}`;
    const row = r.level === 'state' ? t.state : t.counties[r.gid]; const cnt = row ? row[col] : null;
    const P = await acsPop(src, Number(y), r.level, r.gid, band);
    if (P.status === 'missing') return { unver: 'cache_miss_offline' };
    if (P.status === 'unpublished') return { unver: 'origin_not_published' };
    if (cnt === null || cnt === undefined || P.status !== 'ok' || !P.pop) return withheld(request);
    return out(1000 * cnt / P.pop, request, 'per_1000', false);
  }
  return { unver: 'no_origin_rule_for_cell' };
}
