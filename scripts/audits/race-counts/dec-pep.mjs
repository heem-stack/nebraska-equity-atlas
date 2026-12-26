#!/usr/bin/env node
/**
 * topic-race-counts / dec-pep.mjs
 * Exact-count series: Decennial PL 94-171 (2010, 2020) and PEP (vintage 2025) population by race, count and share, every geography the site serves.
 * Declared basis (registry): Decennial P2 = Hispanic origin by race (race groups are NON-Hispanic; Hispanic any race). We also pull P1 (race alone, any origin)
 * so the ledger can state how far a bare "Black" label is from "Black alone" for every geography.
 */
import './lib/boot.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { censusGet, table, API, ROOT, stats } from '../census-verify/lib/census-client.mjs';
import { Ledger, servedRows, near, OUT } from './lib/engine.mjs';

const LEVELS = ['state', 'county', 'place', 'tract'];
const GEOQ = { state: 'for=state:31', county: 'for=county:*&in=state:31', place: 'for=place:*&in=state:31', tract: 'for=tract:*&in=state:31&in=county:*' };
const gidOf = (level, rec) => (level === 'state' ? '31' : level === 'county' ? '31' + rec.county : level === 'place' ? '31' + rec.place : '31' + rec.county + rec.tract);
const num = (x) => { const n = Number(x); return x === null || x === '' || Number.isNaN(n) || n <= -100000000 ? null : n; };
const bridgeArr = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'geo_place_bridge.json'), 'utf8').replace(/^\uFEFF/, ''));
const bridge = new Map(bridgeArr.map((p) => [p.city_id, p.place_fips]));
const bridgeName = new Map(bridgeArr.map((p) => [p.city_id, p.name]));
const shortPlace = (n) => n.replace(/, Nebraska$/, '').replace(/ (city|village|town|CDP|borough|municipality)$/i, '');

const V = {
  2010: { P1: { all: 'P001001', white: 'P001003', black: 'P001004', aian: 'P001005', asian: 'P001006', nhpi: 'P001007', other: 'P001008', multiracial: 'P001009' },
          P2: { all: 'P002001', hispanic: 'P002002', white: 'P002005', black: 'P002006', aian: 'P002007', asian: 'P002008', nhpi: 'P002009', other: 'P002010', multiracial: 'P002011' }, ds: 'dec/pl' },
  2020: { P1: { all: 'P1_001N', white: 'P1_003N', black: 'P1_004N', aian: 'P1_005N', asian: 'P1_006N', nhpi: 'P1_007N', other: 'P1_008N', multiracial: 'P1_009N' },
          P2: { all: 'P2_001N', hispanic: 'P2_002N', white: 'P2_005N', black: 'P2_006N', aian: 'P2_007N', asian: 'P2_008N', nhpi: 'P2_009N', other: 'P2_010N', multiracial: 'P2_011N' }, ds: 'dec/pl' },
};
const GROUPS = ['white', 'black', 'aian', 'asian', 'nhpi', 'other', 'multiracial', 'hispanic'];

export async function decYear(level, year) {
  const v = V[year];
  const cols = [...new Set([...Object.values(v.P1), ...Object.values(v.P2)])];
  const raw = await censusGet(`${API}/${year}/${v.ds}?get=NAME,${cols.join(',')}&${GEOQ[level]}`);
  const m = new Map(); m.names = new Map();
  if (!raw) return m;
  for (const rec of table(raw)) {
    const o = { name: rec.NAME, P1: {}, P2: {} };
    for (const [k, c] of Object.entries(v.P1)) o.P1[k] = num(rec[c]);
    for (const [k, c] of Object.entries(v.P2)) o.P2[k] = num(rec[c]);
    const gid = gidOf(level, rec);
    m.set(gid, o);
    if (level === 'place') { const k = shortPlace(rec.NAME); (m.names.get(k) ?? m.names.set(k, []).get(k)).push(gid); }
  }
  return m;
}
export const apiPlaceId = (gid, T) => {
  const f = bridge.get(gid); if (!f) return null;
  if (T.has(f)) return f;
  const alt = T.names.get(bridgeName.get(gid));
  return alt && alt.length === 1 ? alt[0] : f;
};

const led = new Ledger('dec-pep');
const store = {}; // exported to scratch for the later analyses
for (const level of LEVELS) {
  for (const year of [2010, 2020]) {
    const T = await decYear(level, year);
    store[`${level}_${year}`] = Object.fromEntries([...T.entries()].map(([k, v]) => [k, { n: v.name, P1: v.P1, P2: v.P2 }]));
    const seen = new Set();
    for await (const r of servedRows(level, String(year), new Set(['dec_pl94171_population', 'dec_pl94171_population_share']))) {
      const key = `${r.id}|${level}|${year}`;
      const aid = level === 'place' ? apiPlaceId(r.gid, T) : r.gid;
      const rec = aid ? T.get(aid) : null;
      const base = { screen: 'results/analyze demographics (decennial)', geography_level: level, geography_id: r.gid, race: r.race, year, displayed: r.value };
      if (!rec) { led.count(key, 'no_api_geography'); led.row({ ...base, authoritative: null, cause: 'geography not found in the Census API for this vintage', severity: 'high', status: 'open' }); continue; }
      const g = r.race;
      const cnt = g === 'all' ? rec.P2.all : rec.P2[g];
      const apiV = r.id === 'dec_pl94171_population' ? cnt : (g === 'all' || !rec.P2.all ? null : (100 * cnt) / rec.P2.all);
      if (r.value === null) { led.count(key, apiV === null ? 'suppressed_ok' : 'dropped_valid'); continue; }
      if (apiV === null) { led.count(key, 'no_api_value'); led.row({ ...base, authoritative: null, cause: 'served value without API counterpart (race group not in P2)', severity: 'medium', status: 'open' }); continue; }
      const tol = r.id === 'dec_pl94171_population' ? 0.5 : 0.0051; // shares are stored rounded to 2 decimals (half unit 0.005)
      const ok = near(r.value, apiV, tol);
      led.count(key, ok ? 'match' : 'mismatch');
      if (!ok) led.row({ ...base, authoritative: apiV, difference: r.value - apiV, cause: 'served decennial value differs from PL 94-171 P2', severity: 'high', status: 'open' });
      // basis check: does the served 'black' (non-Hispanic) differ from alone-any-origin?  recorded in the basis report, not a mismatch
      seen.add(r.gid);
    }
    // share rows must sum to 100 within geography
    if (year) {
      const sums = new Map();
      for await (const r of servedRows(level, String(year), new Set(['dec_pl94171_population_share']))) { if (r.value !== null) sums.set(r.gid, (sums.get(r.gid) || 0) + r.value); }
      for (const [gid, s] of sums) { const bad = !near(s, 100, 0.05); led.count(`share_sum|${level}|${year}`, bad ? 'sum_not_100' : 'match'); if (bad) led.row({ screen: 'decennial share', geography_level: level, geography_id: gid, race: 'all groups', year, displayed: s, authoritative: 100, difference: s - 100, cause: 'race shares (NH groups + Hispanic) do not sum to 100', severity: 'medium', status: 'open' }); }
    }
    console.log('dec', level, year, JSON.stringify(stats));
  }
}
fs.writeFileSync(path.join(OUT, 'dec-store.json'), JSON.stringify(store));

// PEP vintage 2025 (state, county): POPGROUP/HISP combinations as declared by the pipeline (scripts/data-pull/demographics/pep_charv.mjs)
const PEP = [['all', '001', '0'], ['white', '002', '1'], ['black', '004', '0'], ['aian', '006', '0'], ['asian', '012', '0'], ['nhpi', '050', '0'], ['multiracial', '102', '0'], ['hispanic', '001', '2']];
for (const level of ['state', 'county']) {
  const raw = table(await censusGet(`${API}/2025/pep/charv?get=NAME,POP,YEAR,MONTH,POPGROUP,HISP,SEX,AGE&${GEOQ[level]}&MONTH=7&SEX=0&AGE=0000&UNIVERSE=R`));
  const idx = new Map();
  for (const r of raw) idx.set(`${gidOf(level, r)}|${r.YEAR}|${r.POPGROUP}|${r.HISP}`, num(r.POP));
  for (const year of ['2020', '2021', '2022', '2023', '2024', '2025']) {
    for await (const r of servedRows(level, year, new Set(['pep_v2025_population', 'pep_v2025_population_share']))) {
      const spec = PEP.find((p) => p[0] === r.race);
      const n = spec ? idx.get(`${r.gid}|${year}|${spec[1]}|${spec[2]}`) ?? null : null;
      const tot = idx.get(`${r.gid}|${year}|001|0`);
      const apiV = r.id === 'pep_v2025_population' ? n : n !== null && tot > 0 && r.race !== 'all' ? (100 * n) / tot : null;
      const key = `${r.id}|${level}|${year}`;
      const base = { screen: 'results/analyze demographics (PEP)', geography_level: level, geography_id: r.gid, race: r.race, year: Number(year), displayed: r.value };
      if (r.value === null || apiV === null) { led.count(key, r.value === null && apiV === null ? 'suppressed_ok' : 'no_api_value'); continue; }
      const ok = near(r.value, apiV, r.id === 'pep_v2025_population' ? 0.5 : 0.0051);
      led.count(key, ok ? 'match' : 'mismatch');
      if (!ok) led.row({ ...base, authoritative: apiV, difference: r.value - apiV, cause: 'served PEP value differs from the PEP charv API', severity: 'high', status: 'open' });
    }
    console.log('pep', level, year, JSON.stringify(stats));
  }
}
led.close();
console.log('DEC/PEP COMPLETE');
