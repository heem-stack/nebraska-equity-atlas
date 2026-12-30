// source-verify / lib / backends / lodes.mjs   (Wave 2B: Census LEHD LODES8, Nebraska)
// Re-derives every served LODES cell from the ORIGINAL official files (https://lehd.ces.census.gov/data/lodes/LODES8/ne/{rac,wac}/ne_<rac|wac>_<SEG>_JT00_<year>.csv.gz and
// ne_xwalk.csv.gz), independently of the project's staging code: block rows are joined to the block crosswalk (tabblk2020 -> county, tract, ZCTA, place) and summed.
// Rules documented by the publisher (LODES8 format v8.x) and by the generator's README (workforce_jobs/lehd/README.md):
//   * RAC = jobs by RESIDENCE block (h_geocode), WAC = jobs by WORKPLACE block (w_geocode); JT00 = all jobs; every year is tabulated on 2020 blocks.
//   * race columns of the segment/total files: C000 all, CR01 white alone, CR02 Black, CR03 AIAN, CR04 Asian, CR05 NHPI, CR07 two or more, CT02 Hispanic or Latino (any race).
//   * S000 total file carries industry CNS01-20 (NAICS sector groups), education CD01-04, sex CS01-02; SA/SE/SI segment files carry age / earnings / industry class.
//   * place = xwalk stplc ('9999999' = outside any place); a ZCTA / place is served only when the site serves that geography (geo_zip_crosswalk, geo_place_bridge).
//   * counts carry synthetic-data noise infusion; there is no suppression and a zero means no jobs.
// The served value of a cell is the sum of the block values of that geography. Only the geography references (which place ids / ZCTAs the site serves) come from the project.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { compareCell, STATUS } from '../compare.mjs';
import { streamServed, fingerprint, csvSplit } from './wave2b-common.mjs';
import { PUBLIC_DATA } from '../paths.mjs';

export const SYSTEM = 'census-lehd-lodes';
export const LODES_DIR = process.env.LODES_DIR || 'C:/Users/meeha/gate-scratch/source-cache/lehd-lodes8-ne';
export const PUBLISHER = 'https://lehd.ces.census.gov/data/lodes/LODES8/ne/';

export const RACE_COL = { all: 'C000', white: 'CR01', black: 'CR02', aian: 'CR03', asian: 'CR04', nhpi: 'CR05', multiracial: 'CR07', hispanic: 'CT02' };
// documented code -> label tables (LODES8 organization schema); the labels are the ones the site serves, so a label the table does not know is left unverifiable
export const CNS = { CNS01: 'Agriculture, forestry, fishing and hunting', CNS02: 'Mining, quarrying, and oil and gas extraction', CNS03: 'Utilities', CNS04: 'Construction', CNS05: 'Manufacturing', CNS06: 'Wholesale trade', CNS07: 'Retail trade', CNS08: 'Transportation and warehousing', CNS09: 'Information', CNS10: 'Finance and insurance', CNS11: 'Real estate and rental and leasing', CNS12: 'Professional, scientific, and technical services', CNS13: 'Management of companies and enterprises', CNS14: 'Administrative support and waste management', CNS15: 'Educational services', CNS16: 'Health care and social assistance', CNS17: 'Arts, entertainment, and recreation', CNS18: 'Accommodation and food services', CNS19: 'Other services (except public administration)', CNS20: 'Public administration' };
export const CD = { CD01: 'Less than high school', CD02: 'High school or equivalent, no college', CD03: 'Some college or associate degree', CD04: "Bachelor's degree or advanced degree" };
export const CS = { CS01: 'Male', CS02: 'Female' };
export const SEG = { age: { SA01: 'Age 29 or younger', SA02: 'Age 30 to 54', SA03: 'Age 55 or older' }, earnings: { SE01: '$1,250 a month or less', SE02: '$1,251 to $3,333 a month', SE03: 'More than $3,333 a month' }, industry_class: { SI01: 'Goods-producing industries', SI02: 'Trade, transportation and utilities', SI03: 'All other services' } };
const invert = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));

/** series id -> how it is derived */
export function seriesPlan(id) {
  let m;
  if (id === 'lodes_jobs_by_residence') return { kind: 'rac', mode: 'backfill' };
  if (id === 'lodes_jobs_by_workplace') return { kind: 'wac', mode: 'backfill' };
  if ((m = /^lodes_(res|wrk)_jobs_by_(industry|education|sex)$/.exec(id))) return { kind: m[1] === 'res' ? 'rac' : 'wac', mode: 'compose', labels: invert({ industry: CNS, education: CD, sex: CS }[m[2]]) };
  if ((m = /^lodes_(res|wrk)_jobs_by_(age|earnings|industry_class)_and_race$/.exec(id))) return { kind: m[1] === 'res' ? 'rac' : 'wac', mode: 'segment', labels: invert(SEG[m[2]]) };
  return null;
}
export const LODES_ID_RX = /^lodes_/;

// ---------- origin: block files -> geography sums ----------
const gunzipLines = (file) => zlib.gunzipSync(fs.readFileSync(file)).toString('latin1').split('\n');

/** block crosswalk (original ne_xwalk.csv.gz): blk -> [cty, trct, zcta, stplc] */
export function loadXwalk(dir = LODES_DIR) {
  const lines = gunzipLines(path.join(dir, 'all', 'ne_xwalk.csv.gz'));
  const head = csvSplit(lines[0]);
  const ix = (n) => head.indexOf(n);
  const [ib, ic, it, iz, ip] = [ix('tabblk2020'), ix('cty'), ix('trct'), ix('zcta'), ix('stplc')];
  if ([ib, ic, it, iz, ip].some((i) => i < 0)) throw new Error('unexpected xwalk header: ' + lines[0]);
  const m = new Map();
  for (let i = 1; i < lines.length; i++) { const l = lines[i]; if (!l) continue; const f = csvSplit(l); m.set(f[ib], [f[ic], f[it], f[iz], f[ip] === '9999999' ? '' : f[ip]]); }
  return m;
}

/**
 * sums of `cols` of one original file per geography -> { state: Map('31' -> number[]), county, tract, zcta, place } (place key = 7-digit place FIPS)
 * `universe` collects every geography id the crosswalk carries (so a geography without jobs is a true 0, not an absent one).
 */
export function aggregateFile(file, cols, xw) {
  const lines = gunzipLines(file);
  const head = lines[0].split(',');
  const geoCol = head[0];
  if (geoCol !== 'h_geocode' && geoCol !== 'w_geocode') throw new Error(`unexpected first column ${geoCol} in ${file}`);
  const idx = cols.map((c) => { const i = head.indexOf(c); if (i < 0) throw new Error(`column ${c} missing in ${file}`); return i; });
  const out = { state: new Map([['31', new Array(cols.length).fill(0)]]), county: new Map(), tract: new Map(), zcta: new Map(), place: new Map() };
  const add = (map, k, vals) => { if (!k) return; let a = map.get(k); if (!a) { a = new Array(cols.length).fill(0); map.set(k, a); } for (let j = 0; j < vals.length; j++) a[j] += vals[j]; };
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i]; if (!l) continue;
    const f = l.split(',');
    const vals = idx.map((j) => Number(f[j]));
    const s = out.state.get('31'); for (let j = 0; j < vals.length; j++) s[j] += vals[j];
    const g = xw.get(f[0]); if (!g) continue;
    add(out.county, g[0], vals); add(out.tract, g[1], vals); add(out.zcta, g[2], vals); add(out.place, g[3], vals);
  }
  return out;
}

/** every geography id of the crosswalk per level (the universe the generator zero-fills) */
export function universeOf(xw) {
  const u = { state: new Set(['31']), county: new Set(), tract: new Set(), zcta: new Set(), place: new Set() };
  for (const [c, t, z, p] of xw.values()) { if (c) u.county.add(c); if (t) u.tract.add(t); if (z) u.zcta.add(z); if (p) u.place.add(p); }
  return u;
}

const stripBom = (t) => t.replace(/^\uFEFF/, '');
function siteGeo() {
  const bridge = JSON.parse(stripBom(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_place_bridge.json'), 'utf8')));
  const zips = JSON.parse(stripBom(fs.readFileSync(path.join(PUBLIC_DATA, 'geo_zip_crosswalk.json'), 'utf8'))).zips;
  return { placeByCityId: new Map(bridge.map((b) => [b.city_id, b.place_fips])), zctas: new Set(zips.filter((z) => z.status === 'zcta_current').map((z) => z.zip)) };
}
/** served gid -> origin key of the level (null when the served id cannot be a LODES geography) */
export function originKey(level, gid, geo) {
  if (level === 'state') return gid === '31' ? '31' : null;
  if (level === 'county') return /^31\d{3}$/.test(gid) ? gid : null;
  if (level === 'place') return geo.placeByCityId.get(gid) ?? null;
  if (level === 'zcta') return /^\d{5}$/.test(gid) ? gid : null;
  if (level === 'tract') return /^\d{11}$/.test(gid) ? gid : null;
  return null;
}

const TRANSFORM = 'sum_of_census_blocks';
const fileOf = (kind, seg, year) => path.join(LODES_DIR, String(year), `ne_${kind}_${seg}_JT00_${year}.csv.gz`);
const S000_COLS = ['C000', 'CR01', 'CR02', 'CR03', 'CR04', 'CR05', 'CR07', 'CT02', ...Object.keys(CNS), ...Object.keys(CD), ...Object.keys(CS)];
const SEG_COLS = ['C000', 'CR01', 'CR02', 'CR03', 'CR04', 'CR05', 'CR07', 'CT02'];

/** every original file a run reads, with its fingerprint (size + sha256 of the gz as stored); the recipe and the report carry it */
export function filesRead(years) {
  const out = [];
  const xw = path.join(LODES_DIR, 'all', 'ne_xwalk.csv.gz'); out.push({ name: 'ne_xwalk.csv.gz', path: xw, publisher_url: PUBLISHER + 'ne_xwalk.csv.gz', ...fingerprint(xw) });
  for (const y of years) for (const kind of ['rac', 'wac']) for (const seg of ['S000', ...Object.values(SEG).flatMap((o) => Object.keys(o))]) {
    const f = fileOf(kind, seg, y); if (!fs.existsSync(f)) continue;
    out.push({ name: path.basename(f), path: f, publisher_url: `${PUBLISHER}${kind}/${path.basename(f)}`, ...fingerprint(f) });
  }
  return out;
}

/**
 * served = array of rows of ONE year { level, id, gid, race, meas, value, s, why }; returns per-cell results through rec. `getAgg(kind, seg)` is memoised per year.
 */
export function verifyYear({ year, rows, xw, uni, geo, rec, decimalsOf, aggs, detail }) {
  const agg = (kind, seg) => { const k = kind + seg; if (!aggs.has(k)) aggs.set(k, aggregateFile(fileOf(kind, seg, year), seg === 'S000' ? S000_COLS : SEG_COLS, xw)); return aggs.get(k); };
  const colIdx = (seg, col) => (seg === 'S000' ? S000_COLS : SEG_COLS).indexOf(col);
  for (const r of rows) {
    const plan = seriesPlan(r.id);
    const served = { value: typeof r.value === 'number' ? r.value : null, suppressed: r.s > 0, reason: r.why, decimals: decimalsOf(r.id) };
    const unver = (reason) => rec.unverifiableCell({ id: r.id, level: r.level, year, served: { ...served, gid: r.gid, race: r.race }, reason });
    if (!plan) { unver('no_origin_rule_for_cell'); continue; }
    const key = originKey(r.level, r.gid, geo);
    if (key === null) { unver('no_origin_rule_for_cell'); continue; }
    let seg, col;
    if (plan.mode === 'backfill') { seg = 'S000'; col = RACE_COL[r.race]; }
    else if (plan.mode === 'compose') { seg = 'S000'; col = plan.labels[r.meas]; if (r.race !== 'all') col = undefined; }
    else { seg = plan.labels[r.meas]; col = RACE_COL[r.race]; }
    if (!col || !seg) { unver('no_origin_rule_for_cell'); continue; }
    const file = fileOf(plan.kind, seg, year);
    if (!fs.existsSync(file)) { unver('origin_not_published'); continue; }
    const A = agg(plan.kind, seg)[r.level];
    const ci = colIdx(seg, col);
    let v = A.get(key)?.[ci];
    let found = v !== undefined;
    if (!found && uni[r.level].has(key)) { v = 0; found = true; }   // a geography of the crosswalk with no job rows: zero jobs (the origin publishes no row for it)
    const origin = { found, value: found ? v : null, moe: null, directlyPublished: false, transform: TRANSFORM, suppressByRule: null };
    const res = compareCell({ served, origin, backend: 'lodes' });
    const request = `LODES8 ${path.basename(file)} xwalk=ne_xwalk.csv.gz level=${r.level} geo=${r.gid} col=${col}`;
    rec.cell({ id: r.id, level: r.level, year, gid: r.gid, race: r.race, served: { ...served, gid: r.gid, race: r.race }, res, origin, request, diag: res.status === STATUS.MISMATCH ? { root_cause: found ? res.sub : 'geography_not_in_block_crosswalk', severity: null, note: r.meas ? `measure=${r.meas}` : '' } : null });
    if (detail) { const d = (detail.bySeries[r.id] ??= { cells: 0, files: new Set() }); d.cells++; d.files.add(path.basename(file)); }
  }
}

/** ctx: { manifest, levels, years, only, rec, log, outDir } */
export async function run(ctx) {
  const { manifest, levels, years, only, rec, log } = ctx;
  const ids = new Set(Object.keys(manifest).filter((id) => LODES_ID_RX.test(id) && manifest[id].origin?.system === SYSTEM && (!only || only.includes(id))));
  if (!ids.size) { log('lodes: no series in scope'); return; }
  const geo = siteGeo(); const xw = loadXwalk(); const uni = universeOf(xw);
  const byYear = new Map();
  for await (const r of streamServed({ want: (id) => ids.has(id), levels })) {
    if (years && !years.includes(r.year)) continue;
    (byYear.get(r.year) ?? byYear.set(r.year, []).get(r.year)).push(r);
  }
  const decimalsOf = (id) => manifest[id].decimals;
  const detail = { bySeries: {} };
  const used = new Set();
  for (const year of [...byYear.keys()].sort()) {
    const aggs = new Map();
    verifyYear({ year, rows: byYear.get(year), xw, uni, geo, rec, decimalsOf, aggs, detail });
    used.add(year);
    log(`lodes ${year} done (${byYear.get(year).length} served cells)`);
  }
  const files = filesRead([...used]);
  rec.noteOrigin(SYSTEM, 'LODES8 NE files', 'LODES8 (vintage per ne_version.txt)', null, 'file');
  ctx.lodesFiles = files;
  log(`lodes: ${files.length} original files fingerprinted (${files.reduce((a, f) => a + f.size, 0)} bytes)`);
}
