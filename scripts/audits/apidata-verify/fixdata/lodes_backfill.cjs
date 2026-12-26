'use strict';
/** Package lodes_2010_2014: LEHD LODES8 Nebraska jobs by worker race, RAC (residence) and WAC (workplace), S000 JT00, for county, tract, place, ZCTA, 2010-2014.
 *  Same transform as scripts/data-pull/economics/lodes_jobs_by_race.py (blocks -> geography through ne_xwalk.csv.gz; zero-fill for geographies with no jobs). */
const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const X = require('./census_bls_common.cjs');
const { http } = X;
const BASE = 'https://lehd.ces.census.gov/data/lodes/LODES8/ne';
const RACES = { all: 'C000', white: 'CR01', black: 'CR02', aian: 'CR03', asian: 'CR04', nhpi: 'CR05', multiracial: 'CR07', hispanic: 'CT02' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function dl(url, name) {
  const p = path.join(http.CACHE_DIR, name); if (fs.existsSync(p)) return fs.readFileSync(p);
  for (let a = 0; a < 6; a++) {
    try { await sleep(800); const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 120000);
      const res = await fetch(url, { headers: { 'User-Agent': 'stat-accuracy-audit/1.0' }, signal: ctrl.signal }); clearTimeout(t);
      if (res.status === 404) return null; if (res.status !== 200) throw new Error('HTTP ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer()); fs.writeFileSync(p, buf); return buf; } catch (e) { console.log('retry', name, e.message); await sleep(3000 * (a + 1)); }
  }
  throw new Error('download failed ' + name);
}
function parse(buf) { const lines = zlib.gunzipSync(buf).toString('utf8').split('\n'); const hdr = lines[0].replace(/"/g, '').split(','); return { hdr, lines: lines.slice(1).filter((l) => l.length > 5) }; }
(async () => {
  const YEARS = [2014, 2013, 2012, 2011, 2010];
  const csvSplit = (l) => { const o = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(cur); cur = ''; } else cur += ch; } o.push(cur); return o; };
  const xw = parse(await dl(`${BASE}/ne_xwalk.csv.gz`, 'lodes_ne_xwalk.csv.gz'));
  const xi = Object.fromEntries(['tabblk2020', 'cty', 'trct', 'zcta', 'stplc', 'ctyname'].map((c) => [c, xw.hdr.indexOf(c)]));
  const blk = new Map();
  for (const l of xw.lines) { const f = csvSplit(l); blk.set(f[xi.tabblk2020], { cty: f[xi.cty], trct: f[xi.trct], zcta: f[xi.zcta], stplc: f[xi.stplc] }); }
  const cw = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public/data/geo_crosswalk.json'), 'utf8').replace(/^\uFEFF/, ''));
  const bridge = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public/data/geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
  const names = { tract: {}, zcta: {}, place: {} }; const universe = { tract: new Set(), zcta: new Set(), place: new Set() };
  for (const r of cw) if (names[r.geography_type]) { names[r.geography_type][r.geography_id] = String(r.name).replace(/, NE$/, ', Nebraska'); universe[r.geography_type].add(r.geography_id); }
  const placeByFips = {}; for (const b of bridge) if (b.in_crosswalk) placeByFips[b.place_fips] = b;
  const out = { county: [], tract: [], zcta: [], place: [] }; const missing = [];
  for (const y of YEARS) for (const [kind, ind, geoCol] of [['rac', 'lodes_jobs_by_residence', 'h_geocode'], ['wac', 'lodes_jobs_by_workplace', 'w_geocode']]) {
    const buf = await dl(`${BASE}/${kind}/ne_${kind}_S000_JT00_${y}.csv.gz`, `lodes_ne_${kind}_${y}.csv.gz`);
    if (!buf) { missing.push(`${kind} ${y}`); continue; }
    const { hdr, lines } = parse(buf); const gi = hdr.indexOf(geoCol); const ci = Object.fromEntries(Object.entries(RACES).map(([r, c]) => [r, hdr.indexOf(c)]));
    const agg = { county: {}, tract: {}, zcta: {}, place: {} };
    const add = (lvl, key, f) => { if (!key) return; const a = (agg[lvl][key] ||= Object.fromEntries(Object.keys(RACES).map((r) => [r, 0]))); for (const [r, ix] of Object.entries(ci)) a[r] += Number(f[ix]); };
    for (const l of lines) { const f = l.split(','); const b = blk.get(f[gi]); if (!b) continue; add('county', b.cty, f); add('tract', b.trct, f); add('zcta', b.zcta, f); add('place', b.stplc, f); }
    const src = `Census LEHD LODES8 (lehd.ces.census.gov/data/lodes/LODES8/ne/${kind}, S000 JT00 ${y}), blocks aggregated via ne_xwalk`;
    const mkRows = (lvl, gid, a, gname, extra) => { for (const [race] of Object.entries(RACES)) { const r = X.mk(ind, lvl, gid, race, y, a ? a[race] : 0, { vintage: y, source: src,
      flag: 'lodes_noise_infused;white_alone_any_ethnicity;hispanic_any_race;zero_filled_when_no_jobs' }); r.geography_name = gname; if (extra) Object.assign(r, extra); out[lvl].push(r); } };
    for (const c of X.served.NE_COUNTIES) mkRows('county', c, agg.county[c], X.geoName('county', c));
    for (const t of [...universe.tract].sort()) mkRows('tract', t, agg.tract[t], names.tract[t]);
    for (const z of [...universe.zcta].sort()) mkRows('zcta', z, agg.zcta[z], names.zcta[z]);
    for (const b of Object.values(placeByFips)) mkRows('place', b.crosswalk_id, agg.place[b.place_fips], names.place[b.crosswalk_id], { place_fips: b.place_fips });
    console.log('lodes', kind, y, 'blocks', lines.length);
  }
  const ids = ['lodes_jobs_by_residence', 'lodes_jobs_by_workplace'];
  const dir = {};
  for (const lvl of ['county', 'tract', 'zcta', 'place']) {
    const rows = out[lvl].sort((a, b) => b.year - a.year || a.indicator_id.localeCompare(b.indicator_id) || String(a.geography_id).localeCompare(String(b.geography_id)) || a.race_group.localeCompare(b.race_group));
    dir[lvl === 'county' ? 'rows.json' : `rows_${lvl}.json`] = rows;
    console.log(lvl, rows.length, 'dups', X.dupCheck(rows), 'KB~', X.kbEstimate(rows));
  }
  // overlap with served (none expected: served 2015-2024)
  const have = X.servedKeys(ids); console.log('overlap with served (county):', out.county.filter((r) => have.has([r.indicator_id, r.geography_level, r.geography_id, r.race_group, r.year].join('|'))).length, 'missing files', missing);
  X.writePackage('lodes_2010_2014', dir);
})().catch((e) => { console.error(e); process.exit(1); });
