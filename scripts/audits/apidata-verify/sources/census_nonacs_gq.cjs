'use strict';
/**
 * Group quarters by race (incarceration proxy): 2010 SF1 PCT20/PCT20A-I and 2020 DHC PCT18A-I / PCT19, state + all counties + places.
 * Rate per 100,000 = GQ count / race population (P003/P005 in 2010, P8/P9 in 2020) * 100000.
 */
const fs = require('fs');
const path = require('path');
const L = require('./census_nonacs_lib.cjs');

const raceOfDesc = (d) => {
  const u = String(d).toUpperCase();
  if (u.includes('NOT HISPANIC') && u.includes('WHITE')) return 'white_nh';
  if (u.includes('HISPANIC')) return 'hispanic';
  for (const [k, v] of [['WHITE ALONE', 'white'], ['BLACK', 'black'], ['AMERICAN INDIAN', 'aian'], ['ASIAN', 'asian'], ['NATIVE HAWAIIAN', 'nhpi'], ['SOME OTHER', 'other'], ['TWO OR MORE', 'multiracial']]) if (u.includes(k)) return v;
  return null;
};
const POP = {
  2010: { path: '2010/dec/sf1', m: { white: 'P003002', black: 'P003003', aian: 'P003004', asian: 'P003005', nhpi: 'P003006', other: 'P003007', multiracial: 'P003008', hispanic: 'P005010', white_nh: 'P005003', all: 'P001001' } },
  2020: { path: '2020/dec/dhc', m: { white: 'P8_003N', black: 'P8_004N', aian: 'P8_005N', asian: 'P8_006N', nhpi: 'P8_007N', other: 'P8_008N', multiracial: 'P8_009N', hispanic: 'P9_002N', white_nh: 'P9_005N', all: 'P1_001N' } },
};

async function fetchVars(http, apiPath, vars, lvl) {
  const out = new Map();
  for (let i = 0; i < vars.length; i += 40) {
    const chunk = vars.slice(i, i + 40);
    const p = { get: `NAME,${chunk.join(',')}`, for: lvl === 'state' ? 'state:31' : lvl === 'county' ? 'county:*' : 'place:*' }; if (lvl !== 'state') p.in = 'state:31';
    for (const r of L.objs(await L.cget(http, `${L.BASE}/${apiPath}`, p))) {
      const id = lvl === 'state' ? '31' : lvl === 'county' ? '31' + r.county : '31' + r.place;
      const e = out.get(id) || {}; for (const c of chunk) e[c] = L.num(r[c]); out.set(id, e);
    }
  }
  return out;
}

async function run({ ledger, served, http, log }) {
  const bridge = JSON.parse(fs.readFileSync(path.join(http.ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
  const pl2cw = new Map(bridge.map((b) => [b.place_fips, b.crosswalk_id]));
  const cw2pl = new Map(bridge.map((b) => [b.crosswalk_id, b.place_fips]));
  const data = { state: {}, county: {}, place: {} }; // lvl -> id -> year -> race -> {gq,inst,corr,juv,pop}
  for (const yr of [2010, 2020]) {
    const api = yr === 2010 ? '2010/dec/sf1' : '2020/dec/dhc';
    const groups = Object.fromEntries((await http.get(`${L.BASE}/${api}/groups.json`)).groups.map((g) => [g.name, g.description]));
    const gp = yr === 2010 ? 'PCT20' : 'PCT18';
    const lmap = { '': 'all' }; for (const l of 'ABCDEFGHI') lmap[l] = raceOfDesc(groups[`${gp}${l}`]);
    log(yr, 'letter map', JSON.stringify(lmap));
    for (const lvl of ['state', 'county', 'place']) {
      const rec = (data[lvl] ||= {});
      for (const [letter, race] of Object.entries(lmap)) {
        const grp = yr === 2010 ? `PCT20${letter}` : (letter ? `PCT18${letter}` : 'PCT19');
        const vars = (await http.get(`${L.BASE}/${api}/groups/${grp}.json`)).variables;
        const lab = Object.entries(vars).filter(([k]) => (yr === 2010 ? /^PCT\d+[A-I]?\d+$/ : /^PCT\d+[A-I]?_\d+N$/).test(k) && !k.endsWith('A') && !/EA$|MA$/.test(k)).map(([k, v]) => [k, String(v.label).trim()]);
        let tot, corr, juv, inst;
        if (yr === 2010) {
          const f = (fn) => lab.filter(([, l]) => fn(l)).map(([k]) => k);
          tot = f((l) => l === 'Total'); inst = f((l) => l.startsWith('Total!!Institutionalized population') && l.split('!!').length === 2);
          corr = f((l) => l.startsWith('Total!!Institutionalized population') && l.includes('Correctional facilities for adults') && l.split('!!').length === 3);
          juv = f((l) => l.startsWith('Total!!Institutionalized population') && l.includes('Juvenile facilities') && l.split('!!').length === 3);
        } else {
          const segs = (l) => l.split('!!').filter(Boolean);
          const f = (fn) => lab.filter(([, l]) => fn(segs(l))).map(([k]) => k);
          tot = f((s) => s.length === 1 && s[0] === 'Total:'); inst = f((s) => s.length === 4 && s[3].startsWith('Institutionalized population'));
          corr = f((s) => s.length === 5 && s[4].startsWith('Correctional facilities for adults')); juv = f((s) => s.length === 5 && s[4].startsWith('Juvenile facilities'));
        }
        const all = [...new Set([...tot, ...inst, ...corr, ...juv])];
        const got = await fetchVars(http, api, all, lvl);
        for (const [id, row] of got) {
          const sum = (ks) => ks.reduce((a, k) => a + (row[k] ?? 0), 0);
          (((rec[id] ||= {})[yr] ||= {})[race] ||= {}).gq = { inst: sum(inst), corr: sum(corr), juv: sum(juv), tot: sum(tot) };
        }
      }
      const popVars = Object.values(POP[yr].m);
      const pg = await fetchVars(http, POP[yr].path, popVars, lvl);
      for (const [id, row] of pg) for (const [race, v] of Object.entries(POP[yr].m)) (((rec[id] ||= {})[yr] ||= {})[race] ||= {}).pop = row[v];
      log('gq', yr, lvl, Object.keys(rec).length);
    }
  }
  const IND = { nea_cj_gq_adult_correctional: 'corr', nea_cj_gq_juvenile_facility: 'juv', nea_cj_gq_institutionalized: 'inst' };
  const sets = (id, lvl, which, basis) => {
    const m = new Map(); const e = data[lvl][id]; if (!e) return m;
    for (const yr of [2010, 2020]) for (const [race, o] of Object.entries(e[yr] || {})) {
      const tgt = race === 'white_nh' ? (basis === 'nh' ? 'white' : null) : race === 'white' ? (basis === 'nh' ? null : 'white') : race;
      if (!tgt || !o.gq) continue;
      const cnt = o.gq[which];
      m.set(`${tgt}|${yr}`, { cnt, rate: o.pop > 0 ? 1e5 * cnt / o.pop : null, pop: o.pop });
    }
    return m;
  };
  let cells = 0;
  const ids = { state: ['31'], county: served.NE_COUNTIES, place: bridge.filter((b) => b.crosswalk_id && served.hasShard('place', b.crosswalk_id)).map((b) => b.crosswalk_id) };
  for (const lvl of ['state', 'county', 'place']) for (const sid of ids[lvl]) {
    const srcId = lvl === 'place' ? cw2pl.get(sid) : sid;
    for (const [ind, which] of Object.entries(IND)) for (const suffix of ['count', 'per100k']) {
      const indicatorId = `${ind}_${suffix}`;
      const rows = L.rowsOf(served, lvl, sid, indicatorId) || [];
      if (!rows.length) continue;
      const primary = sets(srcId, lvl, which, 'nh'); // site 'white' = White alone NOT Hispanic (PCT20I / PCT18I, P005003 / P9_005N)
      const nh = sets(srcId, lvl, which, 'alone');
      const key = (m) => new Map([...m].map(([k, v]) => [k, suffix === 'count' ? v.cnt : v.rate]));
      const srcMap = key(primary); const nhMap = key(nh);
      cells += L.compareCells({ ledger, family: 'Decennial GQ', indicatorId, level: lvl, geoId: sid, source: 'Census SF1 2010 PCT20* / DHC 2020 PCT18* PCT19', rows, srcMap, unit: suffix === 'count' ? 'count' : 'per_100k',
        cands: (k) => ({ hispanic_included: nhMap.get(k) }),
        pipeline_step: 'scripts/data-pull/justice/04_census_decennial_gq.py + 07_build_justice_files.py', proposed_fix: 'see root cause' }).compared;
    }
  }
  L.flushNotes(ledger, log);
  log('gq cells', cells);
}
module.exports = { run };
