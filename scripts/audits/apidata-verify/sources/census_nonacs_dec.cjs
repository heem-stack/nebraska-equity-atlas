'use strict';
/**
 * Decennial census products: PL 94-171 (2010 P002, 2020 P2), 2020 DHC tenure (H4 race iterations).
 * Levels: state, all counties, every served place / tract (and ZCTA for DHC). Geography ids come from the served shard files.
 */
const fs = require('fs');
const path = require('path');
const L = require('./census_nonacs_lib.cjs');

const PL = {
  2010: { path: '2010/dec/pl', v: { all: 'P002001', hispanic: 'P002002', white: 'P002005', black: 'P002006', aian: 'P002007', asian: 'P002008', nhpi: 'P002009', other: 'P002010', multiracial: 'P002011' } },
  2020: { path: '2020/dec/pl', v: { all: 'P2_001N', hispanic: 'P2_002N', white: 'P2_005N', black: 'P2_006N', aian: 'P2_007N', asian: 'P2_008N', nhpi: 'P2_009N', other: 'P2_010N', multiracial: 'P2_011N' } },
};
const GEOQ = { state: { for: 'state:31' }, county: { for: 'county:*', in: 'state:31' }, place: { for: 'place:*', in: 'state:31' }, tract: { for: 'tract:*', in: 'state:31 county:*' } };

function shardIds(served, level) {
  return fs.readdirSync(path.join(served.SHARDS, level)).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', ''));
}
function bridge(root) {
  const b = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
  const m = new Map(); for (const x of b) m.set(x.place_fips, x.crosswalk_id || null); return m;
}
const idOf = (lvl, r) => (lvl === 'state' ? '31' : lvl === 'county' ? '31' + r.county : lvl === 'place' ? '31' + r.place : '31' + r.county + r.tract);

async function getGeo(http, base, vars, lvl) {
  const p = { get: `NAME,${vars.join(',')}`, for: GEOQ[lvl].for }; if (GEOQ[lvl].in) p.in = GEOQ[lvl].in;
  return L.objs(await L.cget(http, `${L.BASE}/${base}`, p));
}

async function run({ ledger, served, http, log }) {
  const root = http.ROOT;
  const pb = bridge(root); const pfips2cw = pb;
  const cwOf = (fips) => pfips2cw.get(fips) || null;
  const sourceData = { 2010: {}, 2020: {} }; // lvl -> id -> {grp: n}
  for (const yr of [2010, 2020]) for (const lvl of ['state', 'county', 'place', 'tract']) {
    const spec = PL[yr]; const vars = Object.values(spec.v);
    const rows = await getGeo(http, spec.path, vars, lvl);
    const m = (sourceData[yr][lvl] = new Map());
    for (const r of rows) { const o = {}; for (const [g, v] of Object.entries(spec.v)) o[g] = L.num(r[v]); m.set(idOf(lvl, r), o); }
    log('PL', yr, lvl, m.size);
  }
  const shardKey = (lvl, id) => (lvl === 'place' ? cwOf(id) : id);
  let cells = 0;
  const GR = ['all', 'white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial', 'hispanic'];
  for (const lvl of ['state', 'county', 'place', 'tract']) {
    const ids = lvl === 'state' ? ['31'] : lvl === 'county' ? served.NE_COUNTIES : shardIds(served, lvl);
    // map shard id -> source id
    const rev = new Map();
    if (lvl === 'place') { for (const [f, cw] of pb) if (cw) rev.set(cw, '31' + f.slice(2)); } // place_fips '3100205' already 7 digits ('31'+'00205')
    for (const sid of ids) {
      const srcId = lvl === 'place' ? (rev.get(sid) || null) : sid;
      if (!served.hasShard(lvl, sid)) continue;
      const srcMapPop = new Map(), srcMapShare = new Map(), srcMapChg = new Map();
      for (const yr of [2010, 2020]) {
        const d = srcId && sourceData[yr][lvl].get(srcId); if (!d) continue;
        for (const g of GR) {
          const n = d[g]; if (n === null || n === undefined) continue;
          if (n === 0 && lvl !== 'state' && lvl !== 'county') continue;
          srcMapPop.set(`${g}|${yr}`, n);
          if (g !== 'all' && d.all > 0) srcMapShare.set(`${g}|${yr}`, L.r2(100 * n / d.all));
        }
      }
      if (lvl !== 'tract' && srcId) {
        const a0 = sourceData[2010][lvl].get(srcId), b0 = sourceData[2020][lvl].get(srcId);
        if (a0 && b0) for (const g of GR) { const a = a0[g], b = b0[g]; if (!(a > 0)) continue; if (a < 50) { if (lvl !== 'place') srcMapChg.set(`${g}|2020`, null); continue; } srcMapChg.set(`${g}|2020`, L.r2(100 * (b - a) / a)); }
      }
      const step = 'scripts/data-pull/demographics/dec_pl.mjs';
      cells += L.compareCells({ ledger, family: 'Decennial PL94171', indicatorId: 'dec_pl94171_population', level: lvl, geoId: sid, source: 'Census dec/pl P002 (2010) P2 (2020)', rows: L.rowsOf(served, lvl, sid, 'dec_pl94171_population') || [], srcMap: srcMapPop, unit: 'count', pipeline_step: step, proposed_fix: 'n/a' }).compared;
      cells += L.compareCells({ ledger, family: 'Decennial PL94171', indicatorId: 'dec_pl94171_population_share', level: lvl, geoId: sid, source: 'Census dec/pl share of total', rows: L.rowsOf(served, lvl, sid, 'dec_pl94171_population_share') || [], srcMap: srcMapShare, unit: 'percent', pipeline_step: step, proposed_fix: 'n/a' }).compared;
      if (lvl !== 'tract') cells += L.compareCells({ ledger, family: 'Decennial PL94171', indicatorId: 'dec_pl94171_population_change_2010_2020_pct', level: lvl, geoId: sid, source: 'Census dec/pl 2010->2020 change', rows: L.rowsOf(served, lvl, sid, 'dec_pl94171_population_change_2010_2020_pct') || [], srcMap: srcMapChg, unit: 'percent', pipeline_step: step, proposed_fix: 'n/a' }).compared;
    }
  }
  log('PL cells', cells);

  // ---- DHC 2020 tenure H4 (race iterations). Letter -> race resolved from the dataset's own group descriptions.
  const groups = await http.get(`${L.BASE}/2020/dec/dhc/groups.json`);
  const desc = Object.fromEntries(groups.groups.map((g) => [g.name, g.description]));
  // the NON-Hispanic race-alone iterations (H4I..H4O) + Hispanic (H4H); H4A-G are race alone ANY ethnicity (a different basis)
  const raceOfDesc = (d) => { const u = String(d).toUpperCase(); if (/^TENURE \(HISPANIC OR LATINO HOUSEHOLDER\)/.test(u)) return 'hispanic'; if (!u.includes('NOT HISPANIC')) return null;
    for (const [k, v] of [['WHITE ALONE', 'white'], ['BLACK', 'black'], ['AMERICAN INDIAN', 'aian'], ['ASIAN', 'asian'], ['NATIVE HAWAIIAN', 'nhpi'], ['SOME OTHER', 'other'], ['TWO OR MORE', 'multiracial']]) if (u.includes(k)) return v; return null; };
  const H = { all: 'H4' }; const hmap = {};
  for (const l of 'ABCDEFGHIJKLMNO') { const r = raceOfDesc(desc[`H4${l}`]); hmap[l] = r; if (r) H[r] = `H4${l}`; }
  log('H4 letter map', JSON.stringify(hmap));
  const dhc = {}; // lvl -> id -> race -> {t,o1,o2}
  const levels = ['state', 'county', 'place', 'tract', 'zcta'];
  for (const lvl of levels) {
    const m = (dhc[lvl] = new Map());
    for (const [race, g] of Object.entries(H)) {
      let rows;
      if (lvl === 'zcta') {
        rows = [];
        const zs = shardIds(served, 'zcta');
        for (let i = 0; i < zs.length; i += 120) rows.push(...L.objs(await L.cget(http, `${L.BASE}/2020/dec/dhc`, { get: `NAME,${g}_001N,${g}_002N,${g}_003N`, for: `zip code tabulation area:${zs.slice(i, i + 120).join(',')}` })));
      } else rows = await getGeo(http, '2020/dec/dhc', [`${g}_001N`, `${g}_002N`, `${g}_003N`], lvl);
      for (const r of rows) {
        const id = lvl === 'zcta' ? r['zip code tabulation area'] : idOf(lvl, r);
        const e = m.get(id) || {}; e[race] = { t: L.num(r[`${g}_001N`]), o1: L.num(r[`${g}_002N`]), o2: L.num(r[`${g}_003N`]) }; m.set(id, e);
      }
    }
    log('DHC', lvl, m.size);
  }
  let dcells = 0;
  for (const lvl of levels) {
    const ids = lvl === 'state' ? ['31'] : lvl === 'county' ? served.NE_COUNTIES : shardIds(served, lvl);
    const rev = new Map(); if (lvl === 'place') for (const [f, cw] of pb) if (cw) rev.set(cw, f);
    for (const sid of ids) {
      if (!served.hasShard(lvl, sid)) continue;
      const srcId = lvl === 'place' ? (rev.get(sid) || null) : sid;
      const e = srcId && dhc[lvl].get(srcId); if (!e) continue;
      const hh = new Map(), own = new Map();
      for (const [race, v] of Object.entries(e)) {
        const rk = race; if (!rk || v.t === null) continue;
        hh.set(`${rk}|2020`, v.t);
        if (v.t > 0) own.set(`${rk}|2020`, v.t < 100 ? null : L.r2(100 * (v.o1 + v.o2) / v.t));
      }
      dcells += L.compareCells({ ledger, family: 'Decennial DHC', indicatorId: 'dec_dhc2020_households', level: lvl, geoId: sid, source: 'Census 2020 dec/dhc H4*', rows: L.rowsOf(served, lvl, sid, 'dec_dhc2020_households') || [], srcMap: hh, unit: 'count', pipeline_step: 'scripts/data-pull/housing/dhc_tenure.mjs', proposed_fix: 'n/a' }).compared;
      dcells += L.compareCells({ ledger, family: 'Decennial DHC', indicatorId: 'dec_dhc2020_homeownership_rate', level: lvl, geoId: sid, source: 'Census 2020 dec/dhc H4* (owned/total)', rows: L.rowsOf(served, lvl, sid, 'dec_dhc2020_homeownership_rate') || [], srcMap: own, unit: 'percent', pipeline_step: 'scripts/data-pull/housing/dhc_tenure.mjs', proposed_fix: 'n/a' }).compared;
    }
  }
  L.flushNotes(ledger, log);
  log('decennial cells', cells, dcells);
}
module.exports = { run };
